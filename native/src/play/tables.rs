//! The tables of a copied database, as the rows the import asks for. Only a table and a column
//! asked for by name are read, and only while the database has them.

use std::path::Path;

use rusqlite::limits::Limit;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, ErrorCode, OpenFlags, Row};
use serde_json::{Map, Value};

use crate::reading::{Fail, Outcome, Reading};

const MAX_TABLES: usize = 16;
/// More sessions than an import takes.
const MAX_ROWS: usize = 50_000;
const MAX_CELL: i32 = 64 * 1024;
pub const MAX_TEXT: usize = 16 * 1024 * 1024;
/// How many of SQLite's instructions go by between two looks at the reading's end.
const INSTRUCTIONS: i32 = 10_000;

/// The tables asked for, each with its columns, in the order asked.
pub type Tables = Vec<(String, Vec<String>)>;

fn is_name(part: &Value) -> bool {
    let Some(text) = part.as_str() else {
        return false;
    };
    let mut chars = text.chars();
    let first = chars.next().is_some_and(|c| c.is_ascii_lowercase());
    first
        && text.len() <= 64
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

fn table_of(name: &str, columns: &Value) -> Option<(String, Vec<String>)> {
    let list = columns.as_array().filter(|l| !l.is_empty())?;
    if !is_name(&Value::from(name)) || !list.iter().all(is_name) {
        return None;
    }
    let columns = list
        .iter()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect();
    Some((name.to_owned(), columns))
}

/// The tables of a request, or a malformed request.
pub fn checked(tables: Option<&Value>) -> Outcome<Tables> {
    let map = tables.and_then(Value::as_object).ok_or(Fail::Malformed)?;
    if map.is_empty() || map.len() > MAX_TABLES {
        return Err(Fail::Malformed);
    }
    map.iter()
        .map(|(name, columns)| table_of(name, columns).ok_or(Fail::Malformed))
        .collect()
}

/// A text, a number or nothing: what else a cell may hold has no place in JSON.
fn cell(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Integer(n) => Value::from(n),
        ValueRef::Real(x) => serde_json::Number::from_f64(x).map_or(Value::Null, Value::Number),
        ValueRef::Text(bytes) => Value::from(String::from_utf8_lossy(bytes).into_owned()),
        _ => Value::Null,
    }
}

struct Database<'a> {
    link: &'a Connection,
    reading: &'a Reading,
    room: i64,
}

impl Database<'_> {
    /// The columns asked for that the table has; none where there is no such table, or where a
    /// view or a virtual table, which run what the file says, has its name.
    fn columns(&self, table: &str, wanted: &[String]) -> rusqlite::Result<Vec<String>> {
        let kept = "SELECT 1 FROM sqlite_master WHERE name = ? AND sql LIKE 'CREATE TABLE%'";
        if !self.link.prepare(kept)?.exists([table])? {
            return Ok(Vec::new());
        }
        let mut listed = self.link.prepare("SELECT name FROM pragma_table_info(?)")?;
        let has: Vec<String> = listed
            .query_map([table], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(wanted.iter().filter(|c| has.contains(c)).cloned().collect())
    }

    fn row(&mut self, columns: &[String], row: &Row<'_>) -> Outcome<Value> {
        self.reading.check()?;
        let mut out = Map::new();
        for (at, column) in columns.iter().enumerate() {
            let value = cell(row.get_ref(at).map_err(|e| failed(self.reading, e))?);
            self.room -= value.as_str().map_or(0, |t| t.chars().count() as i64);
            out.insert(column.clone(), value);
        }
        if self.room < 0 {
            return Err(Fail::Refused("too-large"));
        }
        Ok(Value::Object(out))
    }

    fn rows(&mut self, table: &str, columns: &[String]) -> Outcome<Vec<Value>> {
        let names: Vec<String> = columns.iter().map(|c| format!("\"{c}\"")).collect();
        let query = format!(
            "SELECT {} FROM \"{table}\" LIMIT {}",
            names.join(", "),
            MAX_ROWS + 1
        );
        let mut statement = self
            .link
            .prepare(&query)
            .map_err(|e| failed(self.reading, e))?;
        let mut found = statement.query([]).map_err(|e| failed(self.reading, e))?;
        let mut rows = Vec::new();
        while let Some(row) = found.next().map_err(|e| failed(self.reading, e))? {
            rows.push(self.row(columns, row)?);
        }
        if rows.len() > MAX_ROWS {
            return Err(Fail::Refused("too-many"));
        }
        Ok(rows)
    }

    fn read(&mut self, wanted: &Tables) -> Outcome<Map<String, Value>> {
        let mut had = Vec::new();
        for (table, columns) in wanted {
            let has = self.columns(table, columns);
            had.push((table, has.map_err(|e| failed(self.reading, e))?));
        }
        let mut out = Map::new();
        for (table, columns) in had.into_iter().filter(|(_, c)| !c.is_empty()) {
            out.insert(table.clone(), Value::Array(self.rows(table, &columns)?));
        }
        Ok(out)
    }
}

/// Why SQLite gave up: the reading's end when it came, else SQLite's own code.
fn failed(reading: &Reading, error: rusqlite::Error) -> Fail {
    if let Err(ended) = reading.check() {
        return ended;
    }
    match error.sqlite_error_code() {
        Some(ErrorCode::TooBig) => Fail::Refused("too-large"),
        _ => Fail::Refused("damaged"),
    }
}

fn opened(path: &Path, reading: &Reading) -> rusqlite::Result<Connection> {
    // Read only, but never as immutable: SQLite would then pass over the -wal.
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let mut link = Connection::open_with_flags(path, flags)?;
    link.set_limit(Limit::SQLITE_LIMIT_LENGTH, MAX_CELL)?;
    // What SQLite advises for a file nobody vouches for.
    link.pragma_update(None, "trusted_schema", false)?;
    link.pragma_update(None, "cell_size_check", true)?;
    link.pragma_update(None, "mmap_size", 0)?;
    let this_reading = reading.clone();
    link.progress_handler(INSTRUCTIONS, Some(move || this_reading.over()))?;
    Ok(link)
}

/// Every table asked for that the database has, with the columns it has of those asked for.
pub fn tables_in(path: &Path, wanted: &Tables, reading: &Reading) -> Outcome<Map<String, Value>> {
    let link = opened(path, reading).map_err(|e| failed(reading, e))?;
    let mut database = Database {
        link: &link,
        reading,
        room: MAX_TEXT as i64,
    };
    database.read(wanted)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn opens_with_the_guards_on() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("play.db");
        Connection::open(&path).unwrap();
        let link = opened(&path, &Reading::new(Duration::from_secs(5))).unwrap();
        let pragma = |name| link.pragma_query_value(None, name, |row| row.get::<_, i64>(0));
        let guards = ["trusted_schema", "cell_size_check", "mmap_size"].map(|n| pragma(n).unwrap());
        assert_eq!(guards, [0, 1, 0]);
    }
}

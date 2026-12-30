//! The play history other programs keep on this device, for the user's import: where each
//! account's database is, told without opening any, and one database read from a copy of ours.
//! Nothing is made or changed in the other program's folder.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::os::fd::OwnedFd;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use nix::sys::stat::FileStat;
use serde_json::{Map, Value, json};

use super::tables::{self, MAX_TEXT, Tables};
use crate::json_text;
use crate::paths::{folder_in, is_regular, look, names_in, open_in};
use crate::reading::{Fail, Outcome, Reading};

/// The places the core's importers name, from the folder that holds each plugin's data;
/// `{account}` is a folder named by the account's number.
const PLACES: [&str; 2] = [
    "Decky-Metadata/playtime/users/{account}/playtime.db",
    "SDH-PlayTime/users/{account}/storage.db",
];
/// The database, and the two files that hold what was written to it last.
const SIDES: [&str; 3] = ["", "-wal", "-shm"];
/// The most names read in a folder that holds one folder per account.
const MAX_NAMES: usize = 1000;
/// Far more than years of play take; for the database and for each file beside it.
pub const MAX_DATABASE: usize = 64 * 1024 * 1024;
const COPIES: &str = "play-history-";
/// Copies taken before a database that keeps changing is left for later.
const TRIES: usize = 3;

/// The folders down to the accounts' ones, and the database's name in each.
fn parts_of(place: &str) -> Option<(Vec<&str>, &str)> {
    let place = PLACES.into_iter().find(|known| *known == place)?;
    let (folders, name) = place.split_once("/{account}/")?;
    Some((folders.split('/').collect(), name))
}

/// Whether the text is an account's number.
pub fn is_account(text: &str) -> bool {
    text.len() == 17 && text.starts_with("7656119") && text.bytes().all(|b| b.is_ascii_digit())
}

fn side(name: &str, end: &str) -> String {
    format!("{name}{end}")
}

fn os(text: &str) -> &OsStr {
    OsStr::new(text)
}

/// A database's size and last change, those of the files beside it counted.
fn database_in(folder: &OwnedFd, name: &str) -> std::io::Result<Option<(i64, i64)>> {
    if look(folder, os(name))?.is_none() {
        return Ok(None);
    }
    let mut found = Vec::new();
    for end in SIDES {
        found.extend(look(folder, os(&side(name, end)))?);
    }
    let size = found.iter().map(|f| f.st_size).sum();
    let modified = found.iter().map(changed_ns).max().unwrap_or(0) / 1_000_000;
    Ok(Some((size, modified)))
}

fn changed_ns(found: &FileStat) -> i64 {
    found.st_mtime * 1_000_000_000 + found.st_mtime_nsec
}

fn account_in(users: &OwnedFd, account: &str, name: &str) -> Option<Value> {
    let folder = crate::paths::folder_in_fd(users, os(account)).ok()?;
    let (size, modified) = database_in(&folder, name).ok()??;
    Some(json!({"account": account, "size": size, "modified": modified}))
}

/// The accounts with a database in one place: the account's number, the size in bytes and the
/// last change in milliseconds.
pub fn found_at(data: &Path, place: &str) -> Vec<Value> {
    let Some((folders, name)) = parts_of(place) else {
        return Vec::new();
    };
    let parts: Vec<&OsStr> = folders.into_iter().map(os).collect();
    let Ok(users) = folder_in(data, &parts) else {
        return Vec::new();
    };
    let Ok(names) = names_in(&users, MAX_NAMES) else {
        return Vec::new();
    };
    let mut accounts: Vec<String> = names.into_iter().filter(|n| is_account(n)).collect();
    accounts.sort();
    accounts
        .iter()
        .filter_map(|a| account_in(&users, a, name))
        .collect()
}

/// Removes the copies a reading cut short left, by a power loss for one.
pub fn clear_copies(scratch: &Path) {
    let Ok(found) = fs::read_dir(scratch) else {
        return;
    };
    for left in found.filter_map(Result::ok) {
        if left.file_name().to_string_lossy().starts_with(COPIES) {
            let _ = fs::remove_dir_all(left.path());
        }
    }
}

/// A folder of our own for one reading's copies, gone with it.
pub fn copies_in(scratch: &Path) -> Outcome<tempfile::TempDir> {
    fs::create_dir_all(scratch)?;
    clear_copies(scratch);
    Ok(tempfile::Builder::new()
        .prefix(COPIES)
        .tempdir_in(scratch)?)
}

/// A file of the folder opened to be read; a link, a pipe or a device is refused.
pub fn regular_file(folder: &OwnedFd, name: &str) -> Outcome<File> {
    let file = open_in(folder, os(name))?;
    if !is_regular(&file) {
        return Err(Fail::Refused("unreadable"));
    }
    Ok(file)
}

type Mark = Option<(u64, i64, i64)>;

/// What tells whether the database changed. The -shm is left out: a program that only reads
/// changes it too, and SQLite makes it again from the -wal.
fn marks(folder: &OwnedFd, name: &str) -> Outcome<Vec<Mark>> {
    let mut out = Vec::new();
    for end in ["", "-wal"] {
        let found = look(folder, os(&side(name, end)))?;
        out.push(found.map(|f| (f.st_ino, f.st_size, changed_ns(&f))));
    }
    Ok(out)
}

/// Whether a journal lies beside a database that keeps no -wal: a change is under way, or was
/// cut and left its pages partly the old ones and partly the new. SQLite may also be told to keep
/// the journal once done, which is not told apart, so no later try is promised to go better.
fn has_journal(folder: &OwnedFd, name: &str) -> Outcome<bool> {
    let journal = look(folder, os(&side(name, "-journal")))?;
    Ok(journal.is_some_and(|j| j.st_size > 0))
}

fn copy_sides(folder: &OwnedFd, name: &str, copy: &Path, reading: &Reading) -> Outcome<()> {
    for end in SIDES {
        let Some(found) = look(folder, os(&side(name, end)))? else {
            continue;
        };
        if found.st_size as u64 > MAX_DATABASE as u64 {
            return Err(Fail::Refused("too-large"));
        }
        let source = regular_file(folder, &side(name, end))?;
        let target = File::create(format!("{}{end}", copy.display()))?;
        reading.pour(source, target, MAX_DATABASE)?;
    }
    Ok(())
}

fn is_gone(fail: &Fail) -> bool {
    matches!(fail, Fail::Io(e) if e.kind() == std::io::ErrorKind::NotFound)
}

/// Copies the database with the files beside it; false when one changed meanwhile.
fn copied_whole(folder: &OwnedFd, name: &str, copy: &Path, reading: &Reading) -> Outcome<bool> {
    let before = marks(folder, name)?;
    if before[0].is_none() {
        return Err(Fail::Refused("missing"));
    }
    match copy_sides(folder, name, copy, reading) {
        Err(fail) if is_gone(&fail) => return Ok(false),
        other => other?,
    }
    if marks(folder, name)? != before {
        return Ok(false);
    }
    if has_journal(folder, name)? {
        return Err(Fail::Refused("unsettled"));
    }
    Ok(true)
}

fn copy_database(
    folder: &OwnedFd,
    name: &str,
    copies: &Path,
    reading: &Reading,
) -> Outcome<PathBuf> {
    for number in 0..TRIES {
        let place = copies.join(number.to_string());
        fs::create_dir(&place)?;
        if copied_whole(folder, name, &place.join("copy.db"), reading)? {
            return Ok(place.join("copy.db"));
        }
        fs::remove_dir_all(&place)?;
    }
    Err(Fail::Refused("in-use"))
}

/// The document as the text the import takes; one too large for it is refused.
pub fn as_text(document: &Value) -> Outcome<String> {
    let text = json_text::plain(document);
    if text.chars().count() > MAX_TEXT {
        return Err(Fail::Refused("too-large"));
    }
    Ok(text)
}

/// The format the request names, written as Python writes a value.
pub fn format_of(given: &Map<String, Value>) -> Outcome<String> {
    match given.get("format").ok_or(Fail::Malformed)? {
        Value::String(text) => Ok(text.clone()),
        Value::Null => Ok("None".into()),
        Value::Bool(true) => Ok("True".into()),
        Value::Bool(false) => Ok("False".into()),
        Value::Number(n) => Ok(n
            .as_f64()
            .filter(|_| n.is_f64())
            .map_or(n.to_string(), json_text::float_text)),
        _ => Err(Fail::Malformed),
    }
}

/// Now, as an instant to the second in UTC.
pub fn copied_at(now: SystemTime) -> String {
    let seconds = now
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs()) as i64;
    let (days, rest) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    let (year, month, day) = civil(days);
    let (hour, minute, second) = (rest / 3600, rest % 3600 / 60, rest % 60);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

/// The calendar day of a count of days since 1970-01-01.
// Howard Hinnant's public domain `civil_from_days` ("chrono-Compatible Low-Level Date Algorithms").
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

/// The tables and columns asked for of one database, and when it was copied.
pub fn read_database(
    folder: &OwnedFd,
    name: &str,
    scratch: &Path,
    given: &Map<String, Value>,
    reading: &Reading,
) -> Outcome<Map<String, Value>> {
    let wanted: Tables = tables::checked(given.get("tables"))?;
    let copies = copies_in(scratch)?;
    let copy = copy_database(folder, name, copies.path(), reading)?;
    let at = copied_at(SystemTime::now());
    let read = tables::tables_in(&copy, &wanted, reading)?;
    let mut document = Map::new();
    document.insert("format".into(), Value::from(format_of(given)?));
    document.insert("copied_at".into(), Value::from(at));
    document.insert("tables".into(), Value::Object(read));
    Ok(document)
}

fn text_field<'a>(given: &'a Map<String, Value>, key: &str) -> Outcome<&'a str> {
    given
        .get(key)
        .and_then(Value::as_str)
        .ok_or(Fail::Malformed)
}

/// One account's database as the text the import takes, with the account's number.
pub fn read_kept(
    data: &Path,
    scratch: &Path,
    given: &Map<String, Value>,
    reading: &Reading,
) -> Outcome<String> {
    let (folders, name) = parts_of(text_field(given, "place")?).ok_or(Fail::Malformed)?;
    let account = text_field(given, "account").map_err(|_| Fail::Malformed)?;
    if !is_account(account) {
        return Err(Fail::Malformed);
    }
    let mut parts: Vec<&OsStr> = folders.into_iter().map(os).collect();
    parts.push(os(account));
    let folder = folder_in(data, &parts)?;
    let mut document = read_database(&folder, name, scratch, given, reading)?;
    document.insert("account".into(), Value::from(account));
    as_text(&Value::Object(document))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_a_copy_to_the_second_in_utc() {
        let at = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_792_069_200);
        assert_eq!(copied_at(at), "2026-10-15T13:00:00Z");
        assert_eq!(copied_at(SystemTime::UNIX_EPOCH), "1970-01-01T00:00:00Z");
        let leap = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(951_782_399);
        assert_eq!(copied_at(leap), "2000-02-28T23:59:59Z");
    }

    #[test]
    fn knows_only_the_places_named() {
        assert_eq!(
            parts_of(PLACES[1]),
            Some((vec!["SDH-PlayTime", "users"], "storage.db"))
        );
        assert_eq!(parts_of("SDH-PlayTime/users/../storage.db"), None);
    }
}

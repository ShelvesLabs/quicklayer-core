//! The plugin's values as JSON, one file a name, in its own folder; and the account's id, derived
//! with a secret of this install's that never leaves this module.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;
use tempfile::NamedTempFile;

use crate::folder::{is_regular, open_file};
use crate::json_text;
use crate::paths::{is_within, resolve};

/// The largest history or backup file read, and the largest value or export written; all of them
/// keep themselves far below it.
pub const MAX_READ: usize = 16 * 1024 * 1024;

const SECRET: &str = "secret";

/// Why a value or a file was refused; the text only tells it, the code acts on the kind.
#[derive(Debug)]
pub enum Refusal {
    /// A request that is not one: a bad name, a value too large, a file of another kind.
    Bad(String),
    /// A place outside the folders allowed.
    Outside(String),
    Io(io::Error),
}

impl From<io::Error> for Refusal {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Bad(text) | Self::Outside(text) => f.write_str(text),
            Self::Io(error) => write!(f, "{error}"),
        }
    }
}

fn is_word(part: &str) -> bool {
    let mut chars = part.chars();
    let first = chars.next().is_some_and(|c| c.is_ascii_lowercase());
    let rest = chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    first && rest && part.len() <= 32
}

/// A folder, a slash and a key: `history/raw`, `settings/values`.
fn is_value_name(name: &str) -> bool {
    name.split_once('/')
        .is_some_and(|(folder, key)| is_word(folder) && is_word(key))
}

/// Writes beside the file and moves the copy into place, so a reader sees the old file or the
/// new one, never a part of it.
pub fn write_atomically(path: &Path, text: &str) -> io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(folder)?;
    let prefix = format!(".{}.", crate::paths::name_of(path));
    let mut part = tempfile::Builder::new()
        .prefix(&prefix)
        .tempfile_in(folder)?;
    part.write_all(text.as_bytes())?;
    part.as_file().sync_all()?;
    replace(part, path)
}

const REPLACE_TRIES: usize = 20;
const REPLACE_AGAIN: Duration = Duration::from_millis(50);

/// Windows refuses to replace a file another program has open; the old one then stays whole.
fn is_held(error: &io::Error) -> bool {
    const ACCESS_DENIED: i32 = 5;
    const SHARING_VIOLATION: i32 = 32;
    cfg!(windows)
        && matches!(
            error.raw_os_error(),
            Some(ACCESS_DENIED | SHARING_VIOLATION)
        )
}

fn replace(mut part: NamedTempFile, path: &Path) -> io::Result<()> {
    for _ in 1..REPLACE_TRIES {
        match part.persist(path) {
            Err(refused) if is_held(&refused.error) => part = refused.file,
            done => return done.map(|_| ()).map_err(|e| e.error),
        }
        std::thread::sleep(REPLACE_AGAIN);
    }
    part.persist(path).map(|_| ()).map_err(|e| e.error)
}

fn copy_aside(path: &Path) -> io::Result<String> {
    let folder = path.parent().unwrap_or(Path::new("."));
    let key = path.file_stem().unwrap_or_default().to_string_lossy();
    let mut part = NamedTempFile::new_in(folder)?;
    io::copy(&mut File::open(path)?, &mut part)?;
    part.as_file().sync_all()?;
    for number in 1.. {
        let name = format!("{key}.damaged-{number}.json");
        match part.persist_noclobber(folder.join(&name)) {
            Err(taken) if taken.error.kind() == io::ErrorKind::AlreadyExists => part = taken.file,
            done => return done.map(|_| name).map_err(|e| e.error),
        }
    }
    unreachable!("the numbers never end")
}

/// The text, refused when it is larger than any history.
pub fn checked_size(text: &str) -> Result<&str, Refusal> {
    if text.len() > MAX_READ {
        return Err(Refusal::Bad("the text is larger than any history".into()));
    }
    Ok(text)
}

/// The text of an open regular file, read only up to [`MAX_READ`].
pub fn read_open(file: File) -> Result<String, Refusal> {
    if !is_regular(&file) {
        return Err(Refusal::Bad("not a regular file".into()));
    }
    let mut body = Vec::new();
    file.take(MAX_READ as u64 + 1).read_to_end(&mut body)?;
    if body.len() > MAX_READ {
        return Err(Refusal::Bad("the file is larger than any history".into()));
    }
    String::from_utf8(body).map_err(|_| Refusal::Bad("not UTF-8 text".into()))
}

/// A regular file's text: a link put in its place, a pipe or a device is refused.
pub fn read_bounded(path: &Path) -> Result<String, Refusal> {
    read_open(open_file(path)?)
}

/// The plugin's values under its folder.
pub struct Values {
    pub folder: PathBuf,
}

impl Values {
    pub fn new(folder: impl Into<PathBuf>) -> Self {
        Self {
            folder: folder.into(),
        }
    }

    /// The value's file, while it stays inside the folder once links are followed.
    fn path(&self, name: &str) -> Result<PathBuf, Refusal> {
        if !is_value_name(name) {
            return Err(Refusal::Bad(format!("not a value's name: {name:?}")));
        }
        let path = self.folder.join(format!("{name}.json"));
        if !is_within(&resolve(&path), &resolve(&self.folder)) {
            return Err(Refusal::Outside("outside the plugin's folder".into()));
        }
        Ok(path)
    }

    pub fn read(&self, name: &str) -> Result<Value, Refusal> {
        let path = self.path(name)?;
        if !path.is_file() {
            return Ok(Value::Null);
        }
        let text = read_bounded(&path)?;
        serde_json::from_str(&text).map_err(|e| Refusal::Bad(e.to_string()))
    }

    pub fn write(&self, name: &str, value: &Value) -> Result<(), Refusal> {
        let text = json_text::ascii(value);
        write_atomically(&self.path(name)?, checked_size(&text)?)?;
        Ok(())
    }

    pub fn is_damaged(&self, name: &str) -> Result<bool, Refusal> {
        self.path(name)?;
        match self.read(name) {
            Ok(_) => Ok(false),
            Err(Refusal::Bad(_)) => Ok(true),
            Err(other) => Err(other),
        }
    }

    /// Leaves `next` in the value's place, or nothing, and answers the name of the copy kept.
    pub fn set_aside(&self, name: &str, next: Option<&Value>) -> Result<Option<String>, Refusal> {
        let path = self.path(name)?;
        let copy = path.is_file().then(|| copy_aside(&path)).transpose()?;
        match next {
            Some(value) => self.write(name, value)?,
            None => self.remove(name)?,
        }
        Ok(copy)
    }

    pub fn remove(&self, name: &str) -> Result<(), Refusal> {
        match fs::remove_file(self.path(name)?) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    /// 32 hex characters that stay the same for one account on this install and lead nowhere
    /// else.
    pub fn account_id(&self, steam_id: &str) -> Result<String, Refusal> {
        if !is_steam_id(steam_id) {
            return Err(Refusal::Bad("not a Steam account id".into()));
        }
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.secret()?)
            .map_err(|_| Refusal::Bad("no secret".into()))?;
        mac.update(steam_id.as_bytes());
        let digest = mac.finalize().into_bytes();
        Ok(hex(&digest)[..32].to_owned())
    }

    /// The install's secret, made once: two first calls at the same time keep the same one.
    fn secret(&self) -> io::Result<Vec<u8>> {
        let path = self.folder.join(SECRET);
        if !path.is_file() {
            keep_first(&path, &new_secret()?)?;
        }
        Ok(fs::read_to_string(&path)?.trim().as_bytes().to_vec())
    }
}

fn is_steam_id(text: &str) -> bool {
    text.len() == 17 && text.starts_with("7656119") && text.bytes().all(|b| b.is_ascii_digit())
}

/// Lowercase hex of the bytes.
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn new_secret() -> io::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(hex(&bytes))
}

/// Writes the file whole beside its place and links it there only while none is there yet.
fn keep_first(path: &Path, text: &str) -> io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(folder)?;
    let prefix = format!(".{}.", crate::paths::name_of(path));
    let mut part = tempfile::Builder::new()
        .prefix(&prefix)
        .tempfile_in(folder)?;
    part.write_all(text.as_bytes())?;
    part.as_file().sync_all()?;
    match fs::hard_link(part.path(), path) {
        Err(e) if e.kind() != io::ErrorKind::AlreadyExists => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_a_folder_and_a_key_as_a_name() {
        let good = ["history/raw", "settings/values", "a/b", "a1-x/k-2"];
        assert!(good.iter().all(|name| is_value_name(name)));
        let long = format!("{}/k", "a".repeat(33));
        let bad = [
            "",
            "history",
            "History/raw",
            "a/b/c",
            "../x",
            "a/",
            "1a/b",
            "a/b.json",
            &long,
        ];
        assert!(!bad.iter().any(|name| is_value_name(name)));
    }

    fn setting_aside(text: &str, next: Option<&Value>) -> (String, Value) {
        let folder = tempfile::tempdir().unwrap();
        let values = Values::new(folder.path());
        let file = folder.path().join("settings/values.json");
        values.write("settings/values", &Value::from(1)).unwrap();
        fs::write(file.with_file_name("values.damaged-1.json"), "older").unwrap();
        fs::write(&file, text).unwrap();
        assert!(values.is_damaged("settings/values").unwrap());
        let copy = values.set_aside("settings/values", next).unwrap().unwrap();
        let kept = fs::read_to_string(file.with_file_name(&copy)).unwrap();
        assert_eq!(
            (copy.as_str(), kept.as_str()),
            ("values.damaged-2.json", text)
        );
        let older = fs::read_to_string(file.with_file_name("values.damaged-1.json"));
        (older.unwrap(), values.read("settings/values").unwrap())
    }

    #[test]
    fn keeps_a_damaged_file_beside_the_value_that_replaces_it() {
        let next = Value::from(2);
        let (older, left) = setting_aside("{\"cut\":", Some(&next));
        assert_eq!((older.as_str(), left), ("older", next));
        assert_eq!(setting_aside("", None).1, Value::Null);
    }

    #[test]
    fn knows_a_steam_account_id() {
        assert!(is_steam_id("76561197960287930"));
        assert!(!is_steam_id("7656119796028793"));
        assert!(!is_steam_id("86561197960287930"));
        assert!(!is_steam_id("7656119796028793x"));
    }

    #[cfg(windows)]
    mod held_by_another_program {
        use super::*;
        use std::fs::OpenOptions;
        use std::os::windows::fs::OpenOptionsExt;

        fn held(path: &Path) -> File {
            OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(path)
                .unwrap()
        }

        #[test]
        fn takes_the_new_value_once_the_file_is_free() {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("raw.json");
            write_atomically(&path, "1").unwrap();
            let file = held(&path);
            let free = std::thread::spawn(move || {
                std::thread::sleep(REPLACE_AGAIN * 4);
                drop(file);
            });
            write_atomically(&path, "2").unwrap();
            free.join().unwrap();
            assert_eq!(fs::read_to_string(&path).unwrap(), "2");
        }

        #[test]
        fn keeps_the_old_value_while_the_file_stays_open() {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("raw.json");
            write_atomically(&path, "1").unwrap();
            let file = held(&path);
            assert!(write_atomically(&path, "2").is_err());
            drop(file);
            assert_eq!(fs::read_to_string(&path).unwrap(), "1");
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }
}

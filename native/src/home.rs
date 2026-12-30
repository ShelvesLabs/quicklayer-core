//! The history's export and import, only inside the user's home folder.

use std::fs::{self, OpenOptions};
use std::io;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::paths::{is_within, name_of, resolve, suffix_of};
use crate::values::{Refusal, checked_size, read_bounded, write_atomically};

const OPENED: [&str; 2] = [".json", ".slvault"];
/// Files that hold a key of the user's or of this install's, never read as an import whoever
/// asks: another program's cloud credential, kept beside its play history, and the account id's
/// secret.
const NEVER_READ: [&str; 2] = ["r2.json", "secret"];
/// The most entries a folder's listing gives the picker.
const MAX_ENTRIES: usize = 500;

fn expand(home: &str, path: &str) -> PathBuf {
    match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => {
            PathBuf::from(format!("{home}{rest}"))
        }
        _ => PathBuf::from(path),
    }
}

/// The path, resolved, when it lies inside the home folder.
pub fn inside(home: &str, path: &str) -> Result<PathBuf, Refusal> {
    let resolved = resolve(&expand(home, path));
    if !is_within(&resolved, &resolve(Path::new(home))) {
        return Err(Refusal::Outside("outside the home folder".into()));
    }
    Ok(resolved)
}

/// Whether one of the paths, in a folder or in an archive, names a file never read.
pub fn names_secret(paths: &[&Path]) -> bool {
    paths
        .iter()
        .any(|path| NEVER_READ.contains(&name_of(path).to_lowercase().as_str()))
}

fn is_file_name(name: &str) -> bool {
    let Some((stem, ending)) = name.rsplit_once('.') else {
        return false;
    };
    let mut chars = stem.chars();
    let first = chars.next().is_some_and(|c| c.is_ascii_alphanumeric());
    let rest = chars.all(|c| c.is_ascii_alphanumeric() || " ._-".contains(c));
    first && rest && stem.len() <= 128 && matches!(ending, "json" | "slvault")
}

/// Claims the first of the name, then `<stem>-2<ending>` and on, that no file in the folder
/// holds.
pub fn free_path(folder: &Path, name: &str) -> io::Result<PathBuf> {
    let ending = suffix_of(name);
    let stem = &name[..name.len() - ending.len()];
    let names =
        std::iter::once(name.to_owned()).chain((2..100).map(|n| format!("{stem}-{n}{ending}")));
    for candidate in names {
        let path = folder.join(candidate);
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "no free name for the file",
    ))
}

/// Saves the export in the folder picked under a name no file there holds, never over another
/// file; answers the name used.
pub fn save_text(home: &str, folder: &str, name: &str, text: &str) -> Result<String, Refusal> {
    if !is_file_name(name) {
        return Err(Refusal::Bad(format!(
            "not a file name for the export: {name:?}"
        )));
    }
    let place = inside(home, folder)?;
    if !place.is_dir() {
        return Err(Refusal::Io(io::Error::from(io::ErrorKind::NotADirectory)));
    }
    let target = free_path(&place, name)?;
    let written = checked_size(text).and_then(|t| Ok(write_atomically(&target, t)?));
    if let Err(error) = written {
        let _ = fs::remove_file(&target);
        return Err(error);
    }
    Ok(name_of(&target))
}

/// A history or backup file's text: a regular file inside the home folder with one of their
/// endings, no larger than any history, and none of those never read.
pub fn open_text(home: &str, path: &str) -> Result<String, Refusal> {
    let target = inside(home, path)?;
    if names_secret(&[Path::new(path), &target]) {
        return Err(Refusal::Outside("a file never read".into()));
    }
    if !OPENED.contains(&suffix_of(&name_of(&target)).to_lowercase().as_str()) {
        return Err(Refusal::Bad("not a history or backup file".into()));
    }
    read_bounded(&target)
}

/// The folder a picker starts in: the one asked for while it is there, else the home.
pub fn start_folder(home: &str, path: &str) -> String {
    let folder = inside(home, path).ok().filter(|f| f.is_dir());
    folder
        .unwrap_or_else(|| resolve(Path::new(home)))
        .to_string_lossy()
        .into_owned()
}

fn entry(path: &Path) -> Value {
    json!({"name": name_of(path), "path": path.to_string_lossy(), "folder": path.is_dir()})
}

/// A folder inside the home folder for the picker: its folders, then its files, by name, without
/// the hidden ones.
pub fn list_folder(home: &str, path: &str) -> Result<Value, Refusal> {
    let folder = inside(home, path)?;
    let mut shown: Vec<(bool, String, PathBuf)> = Vec::new();
    for found in fs::read_dir(&folder)? {
        let found = found?;
        let name = found.file_name().to_string_lossy().into_owned();
        if !name.starts_with('.') {
            let path = found.path();
            shown.push((!path.is_dir(), name.to_lowercase(), path));
        }
    }
    shown.sort();
    let top = folder == resolve(Path::new(home));
    let parent = folder.parent().map(|p| p.to_string_lossy().into_owned());
    Ok(json!({
        "path": folder.to_string_lossy(),
        "parent": if top { None } else { parent },
        "entries": shown.iter().take(MAX_ENTRIES).map(|(_, _, p)| entry(p)).collect::<Vec<_>>(),
        "truncated": shown.len() > MAX_ENTRIES,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_a_plain_history_or_backup_name() {
        let good = [
            "a.json",
            "QuickLayer history 2026-12-29.json",
            "b.slvault",
            "x_1-2.JSON.json",
        ];
        assert!(good.iter().all(|name| is_file_name(name)));
        let long = format!("{}.json", "a".repeat(129));
        let bad = [
            ".json",
            "a.JSON",
            "../a.json",
            "a/b.json",
            "a.txt",
            "-a.json",
            "a",
            &long,
        ];
        assert!(!bad.iter().any(|name| is_file_name(name)));
    }

    #[test]
    fn expands_the_home_only_at_the_start() {
        assert_eq!(expand("/h", "~"), PathBuf::from("/h"));
        assert_eq!(expand("/h", "~/x"), PathBuf::from("/h/x"));
        assert_eq!(expand("/h", "~x"), PathBuf::from("~x"));
        assert_eq!(expand("/h", "/a/~"), PathBuf::from("/a/~"));
    }
}

//! A play history file the user picked for the import: another program's export, its database,
//! or an archive that packs the database. Only read, and only inside the home folder.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};
use zip::{CompressionMethod, ZipArchive};

use super::places::{MAX_DATABASE, as_text, copies_in, format_of, read_database, regular_file};
use super::tables;
use crate::folder::Folder;
use crate::home::{inside, names_secret};
use crate::paths::{is_within, name_of, resolve, suffix_of};
use crate::reading::{Fail, Outcome, Reading};
use crate::values::MAX_READ;

const MAX_MANIFEST: usize = 1024 * 1024;
/// An archive may carry pictures too, which are never read.
const MAX_ARCHIVE: u64 = 512 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
const MAX_LISTING: usize = 2 * 1024 * 1024;
/// The dates and sizes an entry may add take some tens of bytes; more is refused before the
/// archive is opened.
const MAX_EXTRA: usize = 256;

// An archive ends in a record of 22 bytes and a comment, which tells the size of the listing just
// before it; one for larger archives, told by a locator of 20 bytes between the two, would stand
// in for it.
const END: &[u8] = b"PK\x05\x06";
const END_SIZE: usize = 22;
const LARGER: &[u8] = b"PK\x06\x07";
const LARGER_SIZE: usize = 20;
const TAIL: usize = LARGER_SIZE + END_SIZE + 0xFFFF;
// An entry of the listing: 46 bytes, the sizes of the three texts that follow among them.
const ENTRY: &[u8] = b"PK\x01\x02";
const ENTRY_SIZE: usize = 46;

const DAMAGED: Fail = Fail::Refused("damaged");
const TOO_LARGE: Fail = Fail::Refused("too-large");

fn u16_at(bytes: &[u8], at: usize) -> usize {
    usize::from(u16::from_le_bytes([bytes[at], bytes[at + 1]]))
}

fn u32_at(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
}

fn read_at(source: &mut File, at: u64, most: usize) -> io::Result<Vec<u8>> {
    source.seek(SeekFrom::Start(at))?;
    let mut out = Vec::new();
    source.take(most as u64).read_to_end(&mut out)?;
    Ok(out)
}

/// Where the end record sits in the tail, and what it tells: the listing's size and the
/// comment's.
fn end_of(tail: &[u8]) -> Outcome<(usize, usize)> {
    let at = tail
        .windows(END.len())
        .rposition(|w| w == END)
        .ok_or(DAMAGED)?;
    if tail.len() - at < END_SIZE {
        return Err(DAMAGED);
    }
    let (length, comment) = (u32_at(tail, at + 12) as usize, u16_at(tail, at + 20));
    // A reader may take what comes after the end and see a record the tail cuts.
    if tail.len() - at != END_SIZE + comment {
        return Err(DAMAGED);
    }
    Ok((at, length))
}

/// An archive's listing, as it is in the file; refused by its size before it is read.
fn listing_of(source: &mut File) -> Outcome<Vec<u8>> {
    let size = source.metadata()?.len();
    let start = size.saturating_sub(TAIL as u64);
    let tail = read_at(source, start, TAIL)?;
    let (at, length) = end_of(&tail)?;
    let larger = tail[at.saturating_sub(LARGER_SIZE)..at].starts_with(LARGER);
    if larger || length > MAX_LISTING || size > MAX_ARCHIVE {
        return Err(TOO_LARGE);
    }
    Ok(read_at(
        source,
        (start + at as u64).saturating_sub(length as u64),
        length,
    )?)
}

/// An entry as the listing tells it: its name and the mode kept in its attributes.
type Entry = (Vec<u8>, u32);

/// The archive's entries, refused when there are too many, counted before any is opened.
fn check_listing(source: &mut File, reading: &Reading) -> Outcome<Vec<Entry>> {
    let listing = listing_of(source)?;
    let mut entries = Vec::new();
    let mut at = 0;
    while at < listing.len() {
        reading.check()?;
        if entries.len() == MAX_ENTRIES {
            return Err(TOO_LARGE);
        }
        at = next_entry(&listing, at, &mut entries)?;
    }
    Ok(entries)
}

fn next_entry(listing: &[u8], at: usize, entries: &mut Vec<Entry>) -> Outcome<usize> {
    if !listing[at..].starts_with(ENTRY) || listing.len() - at < ENTRY_SIZE {
        return Err(DAMAGED);
    }
    let (name, extra, comment) = (
        u16_at(listing, at + 28),
        u16_at(listing, at + 30),
        u16_at(listing, at + 32),
    );
    if extra > MAX_EXTRA {
        return Err(TOO_LARGE);
    }
    let start = (at + ENTRY_SIZE).min(listing.len());
    let named = &listing[start..(start + name).min(listing.len())];
    entries.push((named.to_vec(), u32_at(listing, at + 38) >> 16));
    Ok(at + ENTRY_SIZE + name + extra + comment)
}

/// Whether an entry is a link or names a place outside the archive's own folder.
fn leaves((name, mode): &Entry) -> bool {
    if name.contains(&b'\\') || name.contains(&0) || name.starts_with(b"/") {
        return true;
    }
    name.split(|b| *b == b'/').any(|part| part == b"..") || mode & 0o170_000 == 0o120_000
}

fn is_unsafe(entries: &[Entry]) -> bool {
    let names: std::collections::HashSet<&[u8]> =
        entries.iter().map(|(n, _)| n.as_slice()).collect();
    entries.iter().any(leaves) || names.len() < entries.len()
}

/// A failure of the archive's own bytes is a damage; one of the disk stays what it is.
fn broken(fail: Fail) -> Fail {
    match fail {
        Fail::Io(e)
            if matches!(
                e.kind(),
                io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof | io::ErrorKind::Other
            ) =>
        {
            DAMAGED
        }
        other => other,
    }
}

/// Copies one entry out, up to `limit` bytes whatever size it is said to have.
fn take(
    archive: &mut ZipArchive<&mut File>,
    name: &str,
    target: impl io::Write,
    limit: usize,
    reading: &Reading,
) -> Outcome<()> {
    if archive.index_for_name(name).is_none() {
        return Err(Fail::Refused("not-this-source"));
    }
    let entry = archive.by_name(name).map_err(|_| DAMAGED)?;
    if !matches!(
        entry.compression(),
        CompressionMethod::Stored | CompressionMethod::Deflated
    ) {
        return Err(DAMAGED);
    }
    reading.pour(entry, target, limit).map_err(broken)
}

/// Copies the archive's database out and gives its manifest, by the names of the two.
fn unpack(
    source: &mut File,
    entries: &[Entry],
    names: (&str, &str),
    copy: &Path,
    reading: &Reading,
) -> Outcome<Value> {
    let unsafe_ = Fail::Refused("unsafe");
    let mut archive = match ZipArchive::new(source) {
        Ok(archive) => archive,
        Err(_) => return Err(if is_unsafe(entries) { unsafe_ } else { DAMAGED }),
    };
    let mut manifest = Vec::new();
    let target = File::create(copy)?;
    reading.check()?;
    if is_unsafe(entries) {
        return Err(unsafe_);
    }
    take(&mut archive, names.0, &mut manifest, MAX_MANIFEST, reading)?;
    take(&mut archive, names.1, target, MAX_DATABASE, reading)?;
    serde_json::from_slice(&manifest).map_err(|_| DAMAGED)
}

fn texts_of(value: Option<&Value>) -> Outcome<Vec<&str>> {
    let list = value.and_then(Value::as_array).ok_or(Fail::Malformed)?;
    Ok(list.iter().filter_map(Value::as_str).collect())
}

/// Refuses the names never read, to which the caller only adds.
fn check_names(given: &Map<String, Value>, paths: &[&Path]) -> Outcome<()> {
    let never = texts_of(given.get("never"))?;
    let added = paths
        .iter()
        .any(|p| never.contains(&name_of(p).to_lowercase().as_str()));
    if names_secret(paths) || added {
        return Err(Fail::Refused("not-this-source"));
    }
    Ok(())
}

fn archive_names(given: &Map<String, Value>) -> Outcome<(&str, &str)> {
    let archive = given
        .get("archive")
        .and_then(Value::as_object)
        .ok_or(Fail::Malformed)?;
    let name = |key| {
        archive
            .get(key)
            .and_then(Value::as_str)
            .ok_or(Fail::Malformed)
    };
    Ok((name("manifest")?, name("database")?))
}

fn read_archive(
    folder: &Folder,
    name: &str,
    scratch: &Path,
    given: &Map<String, Value>,
    reading: &Reading,
) -> Outcome<String> {
    let wanted = tables::checked(given.get("tables"))?;
    let names = archive_names(given)?;
    check_names(given, &[Path::new(names.0), Path::new(names.1)])?;
    let mut source = regular_file(folder, name)?;
    let copies = copies_in(scratch)?;
    let entries = check_listing(&mut source, reading)?;
    let copy = copies.path().join("copy.db");
    let manifest = unpack(&mut source, &entries, names, &copy, reading)?;
    let read = tables::tables_in(&copy, &wanted, reading)?;
    let mut document = Map::new();
    document.insert("format".into(), Value::from(format_of(given)?));
    document.insert("manifest".into(), manifest);
    document.insert("tables".into(), Value::Object(read));
    as_text(&Value::Object(document))
}

fn read_picked_database(
    folder: &Folder,
    name: &str,
    scratch: &Path,
    given: &Map<String, Value>,
    reading: &Reading,
) -> Outcome<String> {
    as_text(&Value::Object(read_database(
        folder, name, scratch, given, reading,
    )?))
}

fn read_export(
    folder: &Folder,
    name: &str,
    _: &Path,
    _: &Map<String, Value>,
    reading: &Reading,
) -> Outcome<String> {
    let mut export = Vec::new();
    reading.pour(regular_file(folder, name)?, &mut export, MAX_READ)?;
    String::from_utf8(export).map_err(|_| DAMAGED)
}

type Reader = fn(&Folder, &str, &Path, &Map<String, Value>, &Reading) -> Outcome<String>;

fn reader_for(ending: &str) -> Option<Reader> {
    match ending {
        ".json" => Some(read_export),
        ".db" => Some(read_picked_database),
        ".zip" => Some(read_archive),
        _ => None,
    }
}

/// Refuses a file in the folders that keep each plugin's data and settings: play history is
/// read there only at the places known.
fn check_place(target: &Path, plugins: &[PathBuf]) -> Outcome<()> {
    if plugins
        .iter()
        .any(|folder| is_within(target, &resolve(folder)))
    {
        return Err(Fail::Refused("unreadable"));
    }
    Ok(())
}

fn chosen_reader(target: &Path, given: &Map<String, Value>) -> Outcome<Reader> {
    let endings = texts_of(given.get("endings"))?;
    let ending = suffix_of(&name_of(target)).to_lowercase();
    let reader = reader_for(&ending).filter(|_| endings.contains(&ending.as_str()));
    reader.ok_or(Fail::Refused("not-this-source"))
}

/// What a picked file is read with: the user's home, the plugins' folders and our scratch one.
pub struct Picked<'a> {
    pub home: &'a str,
    pub plugins: &'a [PathBuf],
    pub scratch: &'a Path,
}

/// The text of the file picked. The path is resolved and checked, then opened from the home
/// folder with no link followed, so what is read is what was checked.
pub fn read_chosen(
    picked: &Picked<'_>,
    given: &Map<String, Value>,
    reading: &Reading,
) -> Outcome<String> {
    let path = given
        .get("path")
        .and_then(Value::as_str)
        .ok_or(Fail::Malformed)?;
    let target = inside(picked.home, path)?;
    check_place(&target, picked.plugins)?;
    check_names(given, &[Path::new(path), &target])?;
    let read = chosen_reader(&target, given)?;
    let top = resolve(Path::new(picked.home));
    let within = target
        .parent()
        .and_then(|p| p.strip_prefix(&top).ok())
        .unwrap_or(Path::new(""));
    let parts: Option<Vec<&str>> = within.iter().map(|part| part.to_str()).collect();
    let folder = Folder::below(&top, &parts.ok_or(Fail::Refused("unreadable"))?)?;
    read(&folder, &name_of(&target), picked.scratch, given, reading)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_an_entry_that_leaves_the_archive() {
        let names = [&b"../a"[..], b"a/../b", b"/a", b"a\\b", b"a\0b"];
        assert!(names.iter().all(|name| leaves(&(name.to_vec(), 0))));
        assert!(leaves(&(b"a".to_vec(), 0o120_777)));
        assert!(!leaves(&(b"a/b..c".to_vec(), 0o100_644)));
        assert!(is_unsafe(&[(b"a".to_vec(), 0), (b"a".to_vec(), 0)]));
    }
}

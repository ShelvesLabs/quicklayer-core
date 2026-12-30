//! Paths as the checks read them: resolved through the links that are there, and folders opened
//! part by part with no link followed, so what is read is what was checked.

use std::ffi::OsStr;
use std::fs::File;
use std::io;
use std::os::fd::{AsFd, OwnedFd};
use std::path::{Component, Path, PathBuf};

use nix::fcntl::{AtFlags, OFlag, openat};
use nix::sys::stat::{FileStat, Mode, SFlag, fstatat};

/// The path made absolute, its links followed as far as it exists, the rest taken as written.
pub fn resolve(path: &Path) -> PathBuf {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(path)
    };
    let mut done = PathBuf::from("/");
    for part in absolute.components() {
        done = joined(done, part);
    }
    done
}

fn joined(done: PathBuf, part: Component<'_>) -> PathBuf {
    match part {
        Component::ParentDir => done.parent().map_or(done.clone(), Path::to_path_buf),
        Component::Normal(name) => {
            let next = done.join(name);
            std::fs::canonicalize(&next).unwrap_or(next)
        }
        _ => done,
    }
}

/// Whether `path` lies in `folder` or is it.
pub fn is_within(path: &Path, folder: &Path) -> bool {
    path.starts_with(folder)
}

/// The last part of a path, as text; empty for none.
pub fn name_of(path: &Path) -> String {
    path.file_name()
        .map(OsStr::to_string_lossy)
        .map(Into::into)
        .unwrap_or_default()
}

/// The ending of a name from its last dot on, when the dot neither starts nor ends it.
pub fn suffix_of(name: &str) -> &str {
    match name.rfind('.') {
        Some(at) if at > 0 && at < name.len() - 1 => &name[at..],
        _ => "",
    }
}

const FOLDER: OFlag = OFlag::O_RDONLY.union(OFlag::O_DIRECTORY);

fn opened_in(folder: impl AsFd, name: &OsStr, flags: OFlag) -> io::Result<OwnedFd> {
    openat(folder, name, flags | OFlag::O_CLOEXEC, Mode::empty()).map_err(io::Error::from)
}

/// A folder of an open folder, refused when it is a link.
pub fn folder_in_fd(folder: &OwnedFd, name: &OsStr) -> io::Result<OwnedFd> {
    opened_in(folder, name, FOLDER | OFlag::O_NOFOLLOW)
}

/// A folder below `top`, opened part by part: a link on the way is refused.
pub fn folder_in(top: &Path, parts: &[&OsStr]) -> io::Result<OwnedFd> {
    let mut folder = File::open(top)?.into();
    for part in parts {
        folder = opened_in(&folder, part, FOLDER | OFlag::O_NOFOLLOW)?;
    }
    if !is_folder(&folder) {
        return Err(io::Error::from(io::ErrorKind::NotADirectory));
    }
    Ok(folder)
}

fn is_folder(fd: &OwnedFd) -> bool {
    nix::sys::stat::fstat(fd).is_ok_and(|s| kind(&s) == SFlag::S_IFDIR)
}

fn kind(found: &FileStat) -> SFlag {
    SFlag::from_bits_truncate(found.st_mode as _) & SFlag::S_IFMT
}

/// What a regular file of the folder is; none for a link, another kind or nothing there.
pub fn look(folder: &OwnedFd, name: &OsStr) -> io::Result<Option<FileStat>> {
    match fstatat(folder, name, AtFlags::AT_SYMLINK_NOFOLLOW) {
        Ok(found) => Ok((kind(&found) == SFlag::S_IFREG).then_some(found)),
        Err(nix::errno::Errno::ENOENT) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// A file of the folder opened to be read, with no link followed and nothing waited on.
pub fn open_in(folder: &OwnedFd, name: &OsStr) -> io::Result<File> {
    let flags = OFlag::O_RDONLY | OFlag::O_NONBLOCK | OFlag::O_NOFOLLOW;
    Ok(File::from(opened_in(folder, name, flags)?))
}

/// Whether an open file is a regular one.
pub fn is_regular(file: &File) -> bool {
    file.metadata().is_ok_and(|m| m.file_type().is_file())
}

/// The names in a folder, without `.` and `..`, the first `most` of them.
pub fn names_in(folder: &OwnedFd, most: usize) -> io::Result<Vec<String>> {
    let mut dir = nix::dir::Dir::from_fd(folder.try_clone()?)?;
    let names = dir
        .iter()
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name != "." && name != "..")
        .take(most)
        .collect();
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_ending_after_the_last_dot_inside_the_name() {
        let names = ["a.JSON", "a.tar.gz", ".json", "a.", "none"];
        let endings: Vec<&str> = names.iter().map(|name| suffix_of(name)).collect();
        assert_eq!(endings, [".JSON", ".gz", "", "", ""]);
    }

    #[test]
    fn resolves_what_is_there_and_keeps_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let real = std::fs::canonicalize(dir.path()).unwrap();
        std::os::unix::fs::symlink(&real, real.join("link")).unwrap();
        assert_eq!(resolve(&real.join("link/missing/../x")), real.join("x"));
    }
}

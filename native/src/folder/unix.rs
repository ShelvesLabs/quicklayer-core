use std::fs::{File, OpenOptions};
use std::io;
use std::os::fd::OwnedFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use nix::fcntl::{AtFlags, OFlag, openat};
use nix::sys::stat::{FileStat, Mode, SFlag, fstatat};

use super::{Found, unless_missing};

const FOLDER: OFlag = OFlag::O_RDONLY.union(OFlag::O_DIRECTORY);
const FILE: OFlag = OFlag::O_NONBLOCK.union(OFlag::O_NOFOLLOW);

pub struct Folder(OwnedFd);

impl Folder {
    pub(super) fn open(path: &Path) -> io::Result<Self> {
        let folder = File::open(path)?;
        if !folder.metadata()?.is_dir() {
            return Err(io::ErrorKind::NotADirectory.into());
        }
        Ok(Self(folder.into()))
    }

    fn open_in(&self, name: &str, flags: OFlag) -> io::Result<OwnedFd> {
        openat(&self.0, name, flags | OFlag::O_CLOEXEC, Mode::empty()).map_err(io::Error::from)
    }

    pub fn child(&self, name: &str) -> io::Result<Self> {
        Ok(Self(self.open_in(name, FOLDER | OFlag::O_NOFOLLOW)?))
    }

    pub fn look(&self, name: &str) -> io::Result<Option<Found>> {
        let stat = fstatat(&self.0, name, AtFlags::AT_SYMLINK_NOFOLLOW).map_err(io::Error::from);
        let file = unless_missing(stat)?.filter(is_regular_kind);
        Ok(file.map(|stat| Found {
            id: stat.st_ino,
            size: u64::try_from(stat.st_size).unwrap_or_default(),
            modified_ns: stat.st_mtime * 1_000_000_000 + stat.st_mtime_nsec,
        }))
    }

    pub fn open_file(&self, name: &str) -> io::Result<File> {
        Ok(self.open_in(name, OFlag::O_RDONLY | FILE)?.into())
    }

    pub fn names(&self, most: usize) -> io::Result<Vec<String>> {
        let mut dir = nix::dir::Dir::from_fd(self.0.try_clone()?)?;
        let names = dir
            .iter()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name != "." && name != "..")
            .take(most)
            .collect();
        Ok(names)
    }
}

fn is_regular_kind(stat: &FileStat) -> bool {
    SFlag::from_bits_truncate(stat.st_mode as _) & SFlag::S_IFMT == SFlag::S_IFREG
}

pub fn open_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(FILE.bits())
        .open(path)
}

pub fn create_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

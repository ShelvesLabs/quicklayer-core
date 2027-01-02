use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, ErrorKind};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

use super::{Found, unless_missing};

const SHARE_READ: u32 = 0x1;
const SHARE_WRITE: u32 = 0x2;
const BACKUP_SEMANTICS: u32 = 0x0200_0000;
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const EPOCH_100NS: i64 = 116_444_736_000_000_000;

pub struct Folder {
    path: PathBuf,
    // Open without the delete share, so no program moves or replaces the folder meanwhile.
    _held: File,
}

impl Folder {
    pub(super) fn open(path: &Path) -> io::Result<Self> {
        let held = OpenOptions::new()
            .read(true)
            .share_mode(SHARE_READ | SHARE_WRITE)
            .custom_flags(BACKUP_SEMANTICS | OPEN_REPARSE_POINT)
            .open(path)?;
        if !held.metadata()?.is_dir() {
            return Err(ErrorKind::NotADirectory.into());
        }
        Ok(Self {
            path: path.to_path_buf(),
            _held: held,
        })
    }

    fn path_of(&self, name: &str) -> io::Result<PathBuf> {
        if name.is_empty() || name == ".." || name.contains(['/', '\\', ':']) {
            return Err(ErrorKind::InvalidInput.into());
        }
        Ok(self.path.join(name))
    }

    pub fn child(&self, name: &str) -> io::Result<Self> {
        Self::open(&self.path_of(name)?)
    }

    pub fn look(&self, name: &str) -> io::Result<Option<Found>> {
        let about = unless_missing(fs::symlink_metadata(self.path_of(name)?))?;
        Ok(about.filter(Metadata::is_file).map(|about| Found {
            id: about.creation_time(),
            size: about.file_size(),
            modified_ns: unix_ns(about.last_write_time()),
        }))
    }

    pub fn open_file(&self, name: &str) -> io::Result<File> {
        open_file(&self.path_of(name)?)
    }

    pub fn names(&self, most: usize) -> io::Result<Vec<String>> {
        let names = fs::read_dir(&self.path)?
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .take(most)
            .collect();
        Ok(names)
    }
}

fn unix_ns(filetime: u64) -> i64 {
    i64::try_from(filetime)
        .unwrap_or(i64::MAX)
        .saturating_sub(EPOCH_100NS)
        .saturating_mul(100)
}

pub fn open_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(path)
}

pub fn create_file(path: &Path) -> io::Result<File> {
    OpenOptions::new().write(true).create_new(true).open(path)
}

#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

#[cfg(unix)]
pub use unix::{Folder, create_file, open_file};
#[cfg(windows)]
pub use windows::{Folder, create_file, open_file};

use std::fs::File;
use std::io::{self, ErrorKind};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Found {
    pub id: u64,
    pub size: u64,
    pub modified_ns: i64,
}

impl Folder {
    pub fn below(top: &Path, parts: &[&str]) -> io::Result<Self> {
        let mut folder = Self::open(top)?;
        for part in parts {
            folder = folder.child(part)?;
        }
        Ok(folder)
    }
}

fn unless_missing<T>(result: io::Result<T>) -> io::Result<Option<T>> {
    match result {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        other => other.map(Some),
    }
}

pub fn is_regular(file: &File) -> bool {
    file.metadata().is_ok_and(|m| m.file_type().is_file())
}

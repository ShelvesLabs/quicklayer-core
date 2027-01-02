//! Paths as the checks read them: resolved through the links that are there.

use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

/// The path made absolute, its links followed as far as it exists, the rest taken as written.
pub fn resolve(path: &Path) -> PathBuf {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(path)
    };
    let mut done = PathBuf::new();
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
            std::fs::canonicalize(&next).map_or(next, without_verbatim)
        }
        Component::CurDir => done,
        root => done.join(root),
    }
}

/// Windows resolves `C:\a` to `\\?\C:\a`, which no path the user or the client names starts with.
fn without_verbatim(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{share}"));
    }
    text.strip_prefix(r"\\?\")
        .map(PathBuf::from)
        .unwrap_or(path)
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
    fn names_a_resolved_path_as_the_user_does() {
        let plain = |path: &str| without_verbatim(path.into()).to_string_lossy().into_owned();
        assert_eq!(plain(r"\\?\C:\Users\a"), r"C:\Users\a");
        assert_eq!(plain(r"\\?\UNC\nas\a"), r"\\nas\a");
        assert_eq!(plain("/home/a"), "/home/a");
    }

    #[cfg(unix)]
    #[test]
    fn resolves_what_is_there_and_keeps_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let real = std::fs::canonicalize(dir.path()).unwrap();
        std::os::unix::fs::symlink(&real, real.join("link")).unwrap();
        assert_eq!(resolve(&real.join("link/missing/../x")), real.join("x"));
    }
}

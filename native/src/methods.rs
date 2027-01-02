//! The methods, by the names both editions call them. Arguments are named; one missing, or of
//! another kind, is an error reply.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use game_progress::{GameProgress, protocol};
use serde_json::{Map, Value};
use shps_backend::{Backend, Context};

use crate::last_input::LastInput;
use crate::play::chosen::{Picked, read_chosen};
use crate::play::places::{clear_copies, found_at, read_kept};
use crate::reading::{Outcome, Reading, Turn};
use crate::values::Values;
use crate::{activity, home};

/// Makes the engine that reads the games' saves, anew for each call.
pub type Progress = Box<dyn Fn() -> GameProgress + Send + Sync>;

/// Where the methods read and write.
pub struct Place {
    /// The plugin's own folder for its values, and for the copies a reading takes.
    pub values: Values,
    /// The user's home folder.
    pub home: String,
    /// The folder that holds each plugin's data, the other programs' play history among it.
    pub plugins_data: PathBuf,
    /// The folders that hold each plugin's data and settings, never read as a picked file.
    pub plugins: Vec<PathBuf>,
    /// The games' saves.
    pub progress: Progress,
}

/// Where every plugin's data and settings are, when the host keeps them elsewhere than beside the
/// plugin's own.
const PLUGINS_DATA: &str = "QUICKLAYER_PLUGINS_DATA";
const PLUGINS_SETTINGS: &str = "QUICKLAYER_PLUGINS_SETTINGS";

/// The plugin's own folder for the sessions that run, so what another program erases leaves them.
const SAVE_SESSIONS: &str = "save-sessions";

fn folder(variable: &str, own: &Path) -> PathBuf {
    std::env::var_os(variable)
        .filter(|v| !v.is_empty())
        .map_or_else(|| own.parent().unwrap_or(own).to_path_buf(), PathBuf::from)
}

/// The place an edition's host gives through the standard's variables.
pub fn place_of(context: &Context) -> Place {
    let data = folder(PLUGINS_DATA, &context.runtime_dir);
    let settings = folder(PLUGINS_SETTINGS, &context.settings_dir);
    let user = std::env::home_dir().unwrap_or_default();
    let sessions = context.runtime_dir.join(SAVE_SESSIONS);
    Place {
        values: Values::new(&context.settings_dir),
        home: user.to_string_lossy().into_owned(),
        plugins_data: data.clone(),
        plugins: vec![data, settings],
        progress: Box::new(move || GameProgress {
            sessions: Some(sessions.clone()),
            ..GameProgress::new(&user)
        }),
    }
}

struct Shared {
    place: Place,
    turn: Turn,
}

type Answer = Result<Value, String>;

fn text<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing text argument {key:?}"))
}

fn given(args: &Value) -> Map<String, Value> {
    args.as_object().cloned().unwrap_or_default()
}

fn said<T, E: std::fmt::Display>(result: Result<T, E>) -> Result<T, String> {
    result.map_err(|e| e.to_string())
}

/// Now, in ms since the epoch.
pub fn wall_ms() -> u64 {
    let since = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
}

impl Shared {
    fn read_value(&self, args: &Value) -> Answer {
        said(self.place.values.read(text(args, "name")?))
    }

    fn write_value(&self, args: &Value) -> Answer {
        let value = args.get("value").ok_or("missing argument \"value\"")?;
        said(self.place.values.write(text(args, "name")?, value)).map(|()| Value::Null)
    }

    fn remove_value(&self, args: &Value) -> Answer {
        said(self.place.values.remove(text(args, "name")?)).map(|()| Value::Null)
    }

    fn is_value_damaged(&self, args: &Value) -> Answer {
        said(self.place.values.is_damaged(text(args, "name")?)).map(Value::from)
    }

    fn set_value_aside(&self, args: &Value) -> Answer {
        let next = args.get("value");
        said(self.place.values.set_aside(text(args, "name")?, next)).map(Value::from)
    }

    fn account_id(&self, args: &Value) -> Answer {
        said(self.place.values.account_id(text(args, "steam_id")?)).map(Value::from)
    }

    fn start_folder(&self, args: &Value) -> Answer {
        Ok(home::start_folder(&self.place.home, text(args, "path")?).into())
    }

    fn list_folder(&self, args: &Value) -> Answer {
        said(home::list_folder(&self.place.home, text(args, "path")?))
    }

    fn save_text(&self, args: &Value) -> Answer {
        let (folder, name) = (text(args, "folder")?, text(args, "name")?);
        said(home::save_text(
            &self.place.home,
            folder,
            name,
            text(args, "text")?,
        ))
        .map(Value::from)
    }

    fn open_text(&self, args: &Value) -> Answer {
        said(home::open_text(&self.place.home, text(args, "path")?)).map(Value::from)
    }

    fn find_play_history(&self, args: &Value) -> Answer {
        let place = args
            .get("place")
            .and_then(Value::as_str)
            .unwrap_or_default();
        Ok(Value::Array(found_at(&self.place.plugins_data, place)))
    }

    fn reading(&self, read: impl FnOnce(&Reading) -> Outcome<String>) -> Answer {
        Ok(self.turn.take(read))
    }

    fn read_play_history(&self, args: &Value) -> Answer {
        let (data, scratch) = (&self.place.plugins_data, &self.place.values.folder);
        self.reading(|reading| read_kept(data, scratch, &given(args), reading))
    }

    fn read_chosen_play(&self, args: &Value) -> Answer {
        let picked = Picked {
            home: &self.place.home,
            plugins: &self.place.plugins,
            scratch: &self.place.values.folder,
        };
        self.reading(|reading| read_chosen(&picked, &given(args), reading))
    }

    fn stop_play_reading(&self, _: &Value) -> Answer {
        self.turn.stop();
        Ok(Value::Null)
    }
}

type Method = fn(&Shared, &Value) -> Answer;

const BY_NAME: [(&str, Method); 14] = [
    ("read_value", Shared::read_value),
    ("write_value", Shared::write_value),
    ("remove_value", Shared::remove_value),
    ("is_value_damaged", Shared::is_value_damaged),
    ("set_value_aside", Shared::set_value_aside),
    ("account_id", Shared::account_id),
    ("start_folder", Shared::start_folder),
    ("list_folder", Shared::list_folder),
    ("save_text", Shared::save_text),
    ("open_text", Shared::open_text),
    ("find_play_history", Shared::find_play_history),
    ("read_play_history", Shared::read_play_history),
    ("read_chosen_play", Shared::read_chosen_play),
    ("stop_play_reading", Shared::stop_play_reading),
];

/// The names of the methods [`register`] adds, `quicklayer_input_status` and those of the games'
/// saves among them.
pub fn names() -> Vec<&'static str> {
    let mut all: Vec<&str> = BY_NAME.iter().map(|(name, _)| *name).collect();
    all.push("quicklayer_input_status");
    all.extend(protocol::METHODS);
    all
}

/// Adds the methods over `place` and `input` to the backend; a reading cut short by the last
/// stop leaves no copy behind once it starts again.
pub fn register(
    backend: &mut Backend,
    place: Place,
    input: impl LastInput + Send + Sync + 'static,
) {
    let scratch = place.values.folder.clone();
    backend.on_start(move || clear_copies(&scratch));
    let shared = Arc::new(Shared {
        place,
        turn: Turn::default(),
    });
    for (name, method) in BY_NAME {
        let shared = shared.clone();
        backend.method(name, move |args: Value| method(&shared, &args));
    }
    for name in protocol::METHODS {
        let shared = shared.clone();
        backend.method(name, move |args: Value| {
            protocol::call(&(shared.place.progress)(), name, &args)
        });
    }
    let stopping = shared.clone();
    backend.on_stop(move || stopping.turn.stop());
    backend.method("quicklayer_input_status", move |_: Value| {
        Ok::<_, String>(activity::at(wall_ms(), input.idle_for()).to_json())
    });
}

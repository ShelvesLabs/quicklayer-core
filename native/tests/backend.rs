use std::fs;
use std::path::{Path, PathBuf};

use game_progress::GameProgress;
use game_progress::manifest::{Answer, Fetch};
use quicklayer_backend::last_input::LastInput;
use quicklayer_backend::methods::{Place, names, place_of, register};
use quicklayer_backend::values::Values;
use rusqlite::Connection;
use serde_json::{Value, json};
use shps_backend::testing::TestRun;
use shps_backend::{Backend, Context};
use tempfile::TempDir;

const ACCOUNT: &str = "76561197960287930";
const PLACE: &str = "SDH-PlayTime/users/{account}/storage.db";

struct IdleFor(Option<u64>);

impl LastInput for IdleFor {
    fn idle_for(&self) -> Option<u64> {
        self.0
    }
}

const PLACES: &str = "Low Orbit:
  files:
    <home>/.config/loworbit/*.sav:
      tags:
        - save
  steam:
    id: 620
";

/// Answers with a made-up list of save places.
struct List;

impl Fetch for List {
    fn fetch(&self, _: &str, _: Option<&str>) -> Answer {
        Answer::Body {
            etag: None,
            body: Box::new(PLACES.as_bytes()),
        }
    }
}

fn progress_of(home: &Path) -> GameProgress {
    let mut engine = GameProgress::new(home);
    engine.folder = home.join("progress");
    engine.sessions = Some(home.join("sessions"));
    engine.fetch = Box::new(List);
    engine
}

struct Run {
    run: TestRun,
    root: PathBuf,
    _folder: TempDir,
}

fn started(idle_for: Option<u64>, ready: impl FnOnce(&Path)) -> Run {
    let folder = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(folder.path()).unwrap();
    fs::create_dir_all(root.join("home/plugins/data")).unwrap();
    ready(&root);
    let data = root.join("home/plugins/data");
    let home = root.join("home");
    let place = Place {
        values: Values::new(root.join("settings")),
        home: root.join("home").to_string_lossy().into_owned(),
        plugins_data: data.clone(),
        plugins: vec![data],
        progress: Box::new(move || progress_of(&home)),
    };
    let mut backend = Backend::new();
    register(&mut backend, place, IdleFor(idle_for));
    let run = TestRun::new(backend);
    Run {
        run,
        root,
        _folder: folder,
    }
}

fn result(run: &mut Run, method: &str, args: Value) -> Value {
    let reply = run.run.call(method, args);
    assert_eq!(reply["ok"], true, "{method}: {reply}");
    reply["result"].clone()
}

#[test]
fn makes_the_secret_once_and_keeps_it() {
    let mut run = started(None, |_| {});
    let first = result(&mut run, "account_id", json!({ "steam_id": ACCOUNT }));
    let secret = fs::read_to_string(run.root.join("settings/secret")).unwrap();
    let again = result(&mut run, "account_id", json!({ "steam_id": ACCOUNT }));
    assert_eq!(first, again);
    assert_eq!(first.as_str().unwrap().len(), 32);
    assert!(secret.len() == 64 && secret.bytes().all(|b| b.is_ascii_hexdigit()));
}

#[test]
fn refuses_a_value_too_large_to_keep() {
    let mut run = started(None, |root| {
        fs::create_dir_all(root.join("settings")).unwrap();
        fs::write(root.join("settings/big.json"), " ".repeat(17 << 20)).unwrap();
    });
    let large = "x".repeat(17 << 20);
    let written = run
        .run
        .call("write_value", json!({ "name": "a", "value": large }));
    let read = run.run.call("read_value", json!({ "name": "big" }));
    assert_eq!(
        (written["ok"].clone(), read["ok"].clone()),
        (json!(false), json!(false))
    );
    assert!(!run.root.join("settings/a.json").exists());
}

fn kept_in_wal(root: &Path) -> Connection {
    let folder = root.join(format!("home/plugins/data/SDH-PlayTime/users/{ACCOUNT}"));
    fs::create_dir_all(&folder).unwrap();
    let link = Connection::open(folder.join("storage.db")).unwrap();
    link.pragma_update(None, "journal_mode", "wal").unwrap();
    link.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
    link.execute("CREATE TABLE sessions (id)", []).unwrap();
    link.execute("INSERT INTO sessions VALUES (7)", []).unwrap();
    link
}

#[test]
fn reads_what_is_still_in_the_write_ahead_log() {
    let mut link = None;
    let mut run = started(None, |root| link = Some(kept_in_wal(root)));
    let asked = json!({
        "format": "f1", "place": PLACE, "account": ACCOUNT, "tables": { "sessions": ["id"] }
    });
    let reply = result(&mut run, "read_play_history", asked);
    let text: Value = serde_json::from_str(reply["text"].as_str().unwrap()).unwrap();
    assert_eq!(text["tables"]["sessions"], json!([{ "id": 7 }]));
    drop(link);
}

#[test]
fn clears_the_copies_left_by_the_last_run() {
    let run = started(None, |root| {
        fs::create_dir_all(root.join("settings/play-history-old")).unwrap();
        fs::write(root.join("settings/play-history-old/copy.db"), "x").unwrap();
        fs::write(root.join("settings/values.json"), "{}").unwrap();
    });
    assert!(!run.root.join("settings/play-history-old").exists());
    assert!(run.root.join("settings/values.json").exists());
}

#[test]
fn lists_a_long_folder_up_to_its_limit() {
    let mut run = started(None, |root| {
        let folder = root.join("home/many");
        fs::create_dir_all(&folder).unwrap();
        (0..520).for_each(|i| fs::write(folder.join(format!("{i:03}.json")), "1").unwrap());
    });
    let path = run.root.join("home/many").to_string_lossy().into_owned();
    let listed = result(&mut run, "list_folder", json!({ "path": path }));
    assert_eq!(listed["entries"].as_array().unwrap().len(), 500);
    assert_eq!(listed["truncated"], true);
}

#[test]
fn tells_the_activity_from_the_last_input() {
    let mut active = started(Some(1_000), |_| {});
    let mut unknown = started(None, |_| {});
    let seen = result(&mut active, "quicklayer_input_status", Value::Null);
    assert_eq!(seen["state"], "active");
    assert!(seen["since"].as_u64().unwrap() > 0);
    let none = result(&mut unknown, "quicklayer_input_status", Value::Null);
    assert_eq!(none, json!({ "state": "unavailable", "since": null }));
}

#[test]
fn answers_every_method_it_names() {
    let mut run = started(None, |_| {});
    for name in names() {
        let reply = run.run.call(name, json!({}));
        let error = reply["error"].as_str().unwrap_or_default();
        assert!(!error.starts_with("unknown method"), "{name}");
    }
}

fn install(root: &Path) {
    let apps = root.join("home/.local/share/Steam/steamapps");
    fs::create_dir_all(apps.join("common/Low Orbit")).unwrap();
    let library = format!(
        r#""libraryfolders" {{ "0" {{ "path" "{}" "apps" {{ "620" "1" }} }} }}"#,
        root.join("home/.local/share/Steam").to_string_lossy()
    );
    fs::write(apps.join("libraryfolders.vdf"), library).unwrap();
    let app = r#""AppState" { "appid" "620" "name" "Low Orbit" "installdir" "Low Orbit" }"#;
    fs::write(apps.join("appmanifest_620.acf"), app).unwrap();
}

fn tracked() -> Run {
    let mut run = started(None, install);
    let list = result(&mut run, "game_progress_refresh", json!({ "force": true }));
    assert_eq!(list["known"], 1);
    let look = result(
        &mut run,
        "game_progress_session_start",
        json!({ "app_id": 620 }),
    );
    assert_eq!(look["tracking"], true);
    run
}

fn save(run: &Run) {
    let saves = run.root.join("home/.config/loworbit");
    fs::create_dir_all(&saves).unwrap();
    fs::write(saves.join("slot.sav"), "1").unwrap();
}

#[test]
fn tells_a_save_made_during_the_session() {
    let mut run = tracked();
    save(&run);
    let game = json!({ "app_id": 620 });
    let changed = result(&mut run, "game_progress_session_check", game);
    assert_eq!(changed["saved"], true);
}

#[test]
fn stops_following_the_saves_when_the_session_ends() {
    let mut run = tracked();
    save(&run);
    let game = json!({ "app_id": 620 });
    let ended = result(&mut run, "game_progress_session_end", game.clone());
    assert_eq!(ended["addedFiles"], 1);
    let after = result(&mut run, "game_progress_session_check", game);
    assert_eq!(after["tracking"], false);
}

#[test]
fn erases_the_list_and_only_its_own_sessions() {
    let mut run = tracked();
    let others = run.root.join("home/progress/sessions");
    fs::create_dir_all(&others).unwrap();
    fs::write(others.join("620.json"), "{}").unwrap();
    let left = result(&mut run, "game_progress_clear", json!({}));
    assert_eq!(left["cleared"], true);
    assert!(!run.root.join("home/sessions").exists());
    assert!(others.join("620.json").exists());
}

#[test]
fn erases_nothing_of_the_settings_or_the_history() {
    let folder = tempfile::tempdir().unwrap();
    let at = |name: &str| folder.path().join(name);
    let kept = [
        at("settings/values.json"),
        at("runtime/history.json"),
        at("runtime/left.part"),
    ];
    for path in &kept {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "{}").unwrap();
    }
    let vars = [
        ("SHPS_PLUGIN_ID", PathBuf::from("test")),
        ("SHPS_PLUGIN_DIR", at("plugin")),
        ("SHPS_PLUGIN_SETTINGS_DIR", at("settings")),
        ("SHPS_PLUGIN_RUNTIME_DIR", at("runtime")),
        ("SHPS_PLUGIN_LOG_DIR", at("log")),
    ];
    let vars = vars.map(|(name, path)| (name.into(), path.to_string_lossy().into_owned()));
    let context = Context::from_vars(vars).unwrap();
    let mut engine = (place_of(&context).progress)();
    engine.folder = at("shared");
    let sessions = engine.sessions.clone().unwrap();
    fs::create_dir_all(&sessions).unwrap();
    let look = json!({ "startedAt": 1, "files": {}, "saves": 0, "seenNs": 0 });
    fs::write(sessions.join("620.json"), look.to_string()).unwrap();
    assert_eq!(engine.clear()["cleared"], true);
    assert!(!sessions.exists());
    assert!(kept.iter().all(|path| path.exists()));
}

#[test]
fn refuses_arguments_that_are_not_named() {
    let mut run = started(None, |_| {});
    let reply = run.run.call("read_value", json!(["settings/values"]));
    assert_eq!(reply["ok"], false);
}

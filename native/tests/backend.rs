use std::fs;
use std::path::{Path, PathBuf};

use quicklayer_backend::last_input::LastInput;
use quicklayer_backend::methods::{Place, names, register};
use quicklayer_backend::values::Values;
use rusqlite::Connection;
use serde_json::{Value, json};
use shps_backend::Backend;
use shps_backend::testing::TestRun;
use tempfile::TempDir;

const ACCOUNT: &str = "76561197960287930";
const PLACE: &str = "SDH-PlayTime/users/{account}/storage.db";

struct IdleFor(Option<u64>);

impl LastInput for IdleFor {
    fn idle_for(&self) -> Option<u64> {
        self.0
    }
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
    let place = Place {
        values: Values::new(root.join("settings")),
        home: root.join("home").to_string_lossy().into_owned(),
        plugins_data: data.clone(),
        plugins: vec![data],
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

#[test]
fn refuses_arguments_that_are_not_named() {
    let mut run = started(None, |_| {});
    let reply = run.run.call("read_value", json!(["settings/values"]));
    assert_eq!(reply["ok"], false);
}

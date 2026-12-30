//! The answers of the edition's Python backend, scenario by scenario: every call gives the same
//! reply, and the disk holds the same files after.

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::Path;

use quicklayer_backend::last_input::LastInput;
use quicklayer_backend::methods::{Place, register};
use quicklayer_backend::values::{Values, hex};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use shps_backend::Backend;
use shps_backend::testing::TestRun;

const GOLDEN: &str = include_str!("golden/backend.json");
const DATA: &str = "home/plugins/data";

struct Still;

impl LastInput for Still {
    fn idle_for(&self) -> Option<u64> {
        None
    }
}

fn bytes_of(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

fn build(root: &Path, spec: &Value) {
    let path = root.join(spec["path"].as_str().unwrap());
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    if let Some(target) = spec["link"].as_str() {
        symlink(target, &path).unwrap();
    } else if spec["dir"] == true {
        fs::create_dir_all(&path).unwrap();
    } else if let Some(body) = spec["hex"].as_str() {
        fs::write(&path, bytes_of(body)).unwrap();
    } else {
        fs::write(&path, spec["text"].as_str().unwrap()).unwrap();
    }
}

fn placed(value: &Value, root: &str) -> Value {
    match value {
        Value::String(s) => s.replace("{root}", root).into(),
        Value::Array(all) => all.iter().map(|v| placed(v, root)).collect(),
        Value::Object(map) => entries(map, |v| placed(v, root)),
        _ => value.clone(),
    }
}

fn entries(map: &Map<String, Value>, each: impl Fn(&Value) -> Value) -> Value {
    map.iter().map(|(k, v)| (k.clone(), each(v))).collect()
}

fn read_text(map: &mut Map<String, Value>, root: &str) {
    let parsed = map
        .get("text")
        .and_then(Value::as_str)
        .map(serde_json::from_str::<Value>);
    if let (Some(Ok(json)), Some(true)) = (parsed, map.get("ok").and_then(Value::as_bool)) {
        map.insert(
            "text".into(),
            serde_json::json!({ "json": normal(&json, root) }),
        );
    }
}

fn normal_map(map: &Map<String, Value>, root: &str) -> Value {
    let Value::Object(mut out) = entries(map, |v| normal(v, root)) else {
        unreachable!()
    };
    for (key, mark) in [("modified", "<ms>"), ("copied_at", "<at>")] {
        if out.contains_key(key) {
            out.insert(key.into(), mark.into());
        }
    }
    read_text(&mut out, root);
    Value::Object(out)
}

/// As the recording kept it: the root as `{root}`, a copy's times left out, a read text as the
/// value it holds.
fn normal(value: &Value, root: &str) -> Value {
    match value {
        Value::String(s) => s.replace(root, "{root}").into(),
        Value::Array(all) => all.iter().map(|v| normal(v, root)).collect(),
        Value::Object(map) => normal_map(map, root),
        _ => value.clone(),
    }
}

fn reply_of(answer: &Value, root: &str) -> Value {
    if answer["ok"] == true {
        serde_json::json!({ "ok": true, "result": normal(&answer["result"], root) })
    } else {
        serde_json::json!({ "ok": false })
    }
}

fn body_of(body: &[u8]) -> Value {
    match std::str::from_utf8(body) {
        Ok(text) if body.len() < 2048 && body.is_ascii() => text.into(),
        _ => hex(&Sha256::digest(body)).into(),
    }
}

fn walk(root: &Path, folder: &Path, out: &mut BTreeMap<String, Value>) {
    for entry in fs::read_dir(folder).unwrap().map(Result::unwrap) {
        let (path, kind) = (entry.path(), entry.file_type().unwrap());
        let name = path
            .strip_prefix(root)
            .unwrap()
            .to_string_lossy()
            .into_owned();
        if kind.is_dir() {
            walk(root, &path, out);
        } else if kind.is_file() {
            out.insert(name, body_of(&fs::read(&path).unwrap()));
        }
    }
}

fn tree(root: &Path) -> Value {
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out.into_iter().collect()
}

fn backend_at(root: &Path) -> TestRun {
    let home = root.join("home");
    let data = root.join(DATA);
    let place = Place {
        values: Values::new(root.join("settings")),
        home: home.to_string_lossy().into_owned(),
        plugins_data: data.clone(),
        plugins: vec![data, root.join("home/plugins/settings")],
    };
    let mut backend = Backend::new();
    register(&mut backend, place, Still);
    TestRun::new(backend)
}

fn check(scenario: &Value) {
    let folder = tempfile::tempdir().unwrap();
    let root = fs::canonicalize(folder.path()).unwrap();
    let shown = root.to_string_lossy().into_owned();
    scenario["files"]
        .as_array()
        .unwrap()
        .iter()
        .for_each(|f| build(&root, f));
    let mut run = backend_at(&root);
    let name = &scenario["name"];
    for call in scenario["calls"].as_array().unwrap() {
        let answer = run.call(
            call["method"].as_str().unwrap(),
            placed(&call["args"], &shown),
        );
        assert_eq!(
            reply_of(&answer, &shown),
            call["reply"],
            "{name}: {}",
            call["args"]
        );
    }
    run.stop();
    assert_eq!(tree(&root), scenario["after"], "{name}: files after");
}

#[test]
fn answers_as_recorded() {
    let scenarios: Vec<Value> = serde_json::from_str(GOLDEN).unwrap();
    assert_eq!(scenarios.len(), 10);
    scenarios.iter().for_each(check);
}

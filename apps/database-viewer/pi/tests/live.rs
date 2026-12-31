//! Runs the real program beside apps that write. scripts/test-pi database-viewer does that on Linux, with its users pi and anna.
#![cfg(target_os = "linux")]

use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, PermissionsExt, chown};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let at = PathBuf::from(format!("/tmp/database-test-{name}-{}", std::process::id()));
        fs::create_dir_all(&at).unwrap();
        fs::set_permissions(&at, fs::Permissions::from_mode(0o755)).unwrap();
        Folder(at)
    }
    fn file(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    fn database(&self, name: &str, mode: &str, sql: &str) -> (PathBuf, Connection) {
        let file = self.file(name);
        let c = Connection::open(&file).unwrap();
        c.query_row(&format!("PRAGMA journal_mode = {mode}"), [], |_| Ok(())).unwrap();
        c.execute_batch(sql).unwrap();
        (file, c)
    }
    /// Each file with its size, its times and its owner.
    fn all(&self) -> BTreeMap<String, [i64; 4]> {
        let about = |e: fs::DirEntry| { let m = e.metadata().unwrap(); (e.file_name().into_string().unwrap(), [m.size() as i64, m.mtime(), m.mtime_nsec(), m.uid() as i64]) };
        fs::read_dir(&self.0).unwrap().map(|e| about(e.unwrap())).collect()
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn program() -> String {
    std::env::var("DATABASE_VIEWER_BIN").expect("run this with scripts/test-pi database-viewer")
}

fn ask_as(user: Option<u32>, file: &Path, question: Value) -> Value {
    let mut command = Command::new(program());
    if let Some(user) = user {
        command.uid(user).gid(user);
    }
    let mut child = command.arg(file).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    writeln!(child.stdin.take().unwrap(), "{question}").unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "{question}: {}", out.status);
    serde_json::from_slice(&out.stdout).unwrap()
}
fn ask(file: &Path, question: Value) -> Value {
    let mut says = ask_as(None, file, question.clone());
    assert!(says["error"].is_null(), "{question}: {says}");
    says["ok"].take()
}
/// The most memory that a question took, in MB. The answer has to be longer than the pipe here. Then the program waits with
/// all of its work done, and can be looked at. What the system says at its end would count this test too.
fn memory_of(file: &Path, question: Value) -> f64 {
    let mut child = Command::new(program()).arg(file).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut says = child.stdout.take().unwrap();
    // SAFETY: it only makes our own pipe smaller.
    assert_eq!(unsafe { libc::fcntl(says.as_raw_fd(), libc::F_SETPIPE_SZ, 4096) }, 4096);
    writeln!(child.stdin.take().unwrap(), "{question}").unwrap();
    let mut text = vec![0];
    says.read_exact(&mut text).unwrap();
    let about = fs::read_to_string(format!("/proc/{}/status", child.id())).unwrap();
    says.read_to_end(&mut text).unwrap();
    assert!(child.wait().unwrap().success() && text.len() > 8192, "{question}: {}", text.len());
    let most = about.lines().find_map(|l| l.strip_prefix("VmHWM:")).unwrap();
    most.trim().trim_end_matches(" kB").parse::<f64>().unwrap() / 1024.0
}
fn trouble(file: &Path, question: Value) -> (String, String) {
    let says = ask_as(None, file, question);
    let part = |name: &str| says["error"][name].as_str().unwrap_or_else(|| panic!("{says}")).to_string();
    (part("kind"), part("message"))
}
fn user(name: &str) -> u32 {
    let out = Command::new("id").args(["-u", name]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}
fn first(rows: &Value) -> Vec<Value> {
    rows["rows"].as_array().unwrap().iter().map(|r| r[0].clone()).collect()
}

const SAMPLE: &str = "
    CREATE TABLE plants (id INTEGER PRIMARY KEY, name TEXT NOT NULL, height REAL, photo BLOB, note);
    INSERT INTO plants VALUES (1, 'Fern', 30.5, x'89504e47', NULL), (2, 'Öl tree', NULL, NULL, 9007199254740993), (3, 'Cactus', 12, NULL, 'dry'), (7, 'fern, small', 4, NULL, 1e999);
    CREATE TABLE tags (word TEXT, plant INT, PRIMARY KEY (word, plant)) WITHOUT ROWID;
    INSERT INTO tags VALUES ('green', 1), ('green', 3), ('old', 2);
    CREATE VIEW tall AS SELECT name, height FROM plants WHERE height > 10;
    CREATE TABLE \"odd \"\"name\" (\"a \"\"b\" TEXT, rowid TEXT);
    INSERT INTO \"odd \"\"name\" VALUES ('x', 'mine');";

#[test]
fn reads_tables_and_rows() {
    let f = Folder::new("reads");
    let (file, c) = f.database("a b%20?#ö.db", "DELETE", SAMPLE);
    drop(c);
    let says = ask(&file, json!({ "do": "tables" }));
    let tables: Vec<_> = says["tables"].as_array().unwrap().iter().map(|t| (t["name"].as_str().unwrap(), t["kind"].as_str().unwrap(), t["rows"].as_i64())).collect();
    assert_eq!(tables, [("odd \"name", "table", Some(1)), ("plants", "table", Some(4)), ("tags", "table", Some(3)), ("tall", "view", None)]);
    assert_eq!(says["tables"][1]["columns"][1], json!({ "name": "name", "type": "TEXT", "key": false, "needed": true }));

    let rows = ask(&file, json!({ "do": "rows", "table": "plants" }));
    assert_eq!(rows["rows"][0], json!([1, "Fern", 30.5, { "blob": 4 }, null]));
    assert_eq!(rows["rows"][1], json!([2, "Öl tree", null, null, { "number": "9007199254740993" }]));
    assert_eq!(rows["rows"][3][4], json!({ "number": "inf" }));
    assert_eq!((&rows["keys"], &rows["next"]), (&json!(["1", "2", "3", "7"]), &Value::Null));

    // One page after the other, in each order.
    for (more, all) in [(json!({}), [1, 2, 3, 7]), (json!({ "down": true }), [7, 3, 2, 1]), (json!({ "sort": "name" }), [3, 1, 7, 2]), (json!({ "sort": "height", "down": true }), [1, 3, 7, 2])] {
        let (mut seen, mut from) = (Vec::new(), Value::Null);
        loop {
            let mut wish = json!({ "do": "rows", "table": "plants", "limit": 3, "from": from });
            wish.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            let page = ask(&file, wish);
            seen.extend(first(&page));
            from = page["next"].clone();
            if from.is_null() { break }
        }
        assert_eq!(json!(seen), json!(all), "{more}");
    }
    // Search knows no large and small letters, also beyond a to z, and looks into numbers.
    for (word, all) in [("FERN", json!([1, 7])), ("öL", json!([2])), ("30.5", json!([1])), ("99254740993", json!([2])), ("%", json!([])), ("'", json!([]))] {
        assert_eq!(json!(first(&ask(&file, json!({ "do": "rows", "table": "plants", "search": word })))), all, "{word}");
        assert_eq!(first(&ask(&file, json!({ "do": "rows", "table": "plants", "search": word, "sort": "id" }))).len(), all.as_array().unwrap().len(), "{word}");
    }
    // Those without a number for each row.
    let page = ask(&file, json!({ "do": "rows", "table": "tags", "limit": 2 }));
    assert_eq!((&page["rows"], &page["next"]), (&json!([["green", 1], ["green", 3]]), &json!({ "skip": 2 })));
    assert_eq!(ask(&file, json!({ "do": "rows", "table": "tags", "from": { "skip": 2 } }))["rows"], json!([["old", 2]]));
    assert_eq!(ask(&file, json!({ "do": "rows", "table": "tall", "sort": "height", "search": "a" }))["rows"], json!([["Cactus", 12.0]]));
    assert_eq!(ask(&file, json!({ "do": "rows", "table": "odd \"name", "sort": "a \"b" }))["rows"], json!([["x", "mine"]]));
    assert_eq!(ask(&file, json!({ "do": "count", "table": "tall" }))["rows"], 2);
    // One cell, and what is not there.
    assert_eq!(ask(&file, json!({ "do": "cell", "table": "plants", "row": "1", "column": "photo" })), json!({ "value": { "blob": 4 }, "hex": "89504E47" }));
    assert_eq!(ask(&file, json!({ "do": "cell", "table": "tags", "column": "word", "from": { "skip": 2 } }))["value"], "old");
    assert_eq!(trouble(&file, json!({ "do": "rows", "table": "nothing" })).0, "missing");
    assert_eq!(trouble(&file, json!({ "do": "rows", "table": "plants", "sort": "x\" --" })).0, "missing");
    assert_eq!(trouble(&file, json!({ "do": "cell", "table": "plants", "row": "99", "column": "name" })).0, "missing");
    assert_eq!(trouble(&file, json!({ "do": "drop" })).0, "invalid");
}

#[test]
fn keeps_answers_small() {
    let f = Folder::new("small");
    let (file, c) = f.database("a.db", "DELETE", "CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b BLOB);
        INSERT INTO t VALUES (1, replace(hex(zeroblob(5000)), '0', 'ö'), NULL), (2, replace(hex(zeroblob(1500000)), '0', 'x'), zeroblob(20000000));");
    let wide = (0..150).map(|i| format!("c{i} TEXT")).collect::<Vec<_>>().join(", ");
    c.execute_batch(&format!("CREATE TABLE wide ({wide}); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100) INSERT INTO wide SELECT {} FROM n;", vec!["hex(zeroblob(200))"; 150].join(", "))).unwrap();
    drop(c);
    let rows = ask(&file, json!({ "do": "rows", "table": "t" }));
    assert_eq!((rows["rows"][0][1]["text"].as_str().unwrap().chars().count(), &rows["rows"][0][1]["bytes"]), (300, &json!(20000)));
    assert_eq!((&rows["rows"][1][1], &rows["rows"][1][2]), (&json!({ "text": "", "bytes": 3000000 }), &json!({ "blob": 20000000 })));
    assert_eq!(ask(&file, json!({ "do": "cell", "table": "t", "row": "1", "column": "a" }))["value"].as_str().unwrap().chars().count(), 10000);
    assert_eq!(ask(&file, json!({ "do": "cell", "table": "t", "row": "2", "column": "a" }))["value"]["text"].as_str().unwrap().len(), 200_000);
    for more in [json!({}), json!({ "sort": "c1" }), json!({ "search": "00" })] {
        let (mut count, mut from, mut pages) = (0, Value::Null, 0);
        loop {
            let mut wish = json!({ "do": "rows", "table": "wide", "from": from });
            wish.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            let page = ask(&file, wish);
            assert!(page.to_string().len() < 1_000_000);
            count += first(&page).len();
            pages += 1;
            from = page["next"].clone();
            if from.is_null() { break }
        }
        assert_eq!(count, 100, "{more}");
        assert!(pages > 3);
    }
}

#[test]
fn sees_new_rows_beside_the_file() {
    let f = Folder::new("wal");
    let (file, c) = f.database("a.db", "WAL", SAMPLE);
    c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO plants (id, name) VALUES (8, 'new')").unwrap();
    assert!(!String::from_utf8_lossy(&fs::read(&file).unwrap()).contains("new"), "the row is not in the file itself yet");
    let before = f.all();
    for who in [None, Some(user("anna"))] {
        assert_eq!(ask_as(who, &file, json!({ "do": "rows", "table": "plants", "down": true, "limit": 1 }))["ok"]["rows"][0][1], "new");
    }
    assert_eq!(f.all(), before);
}

/// An app that has no patience: the smallest lock of ours would fail its change. Each change gives all rows the same number,
/// so an answer with two numbers was read in the middle of one.
fn beside_a_writer(name: &str, mode: &str, more: &str, pause: u64) {
    let f = Folder::new(name);
    let (file, mut c) = f.database("a.db", mode, &format!("CREATE TABLE t (id INTEGER PRIMARY KEY, n INT, fill TEXT); {more};
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150) INSERT INTO t SELECT i, 0, hex(zeroblob(1000)) FROM n;"));
    c.busy_timeout(Duration::ZERO).unwrap();
    let over = Arc::new(AtomicBool::new(false));
    let writer = std::thread::spawn({
        let over = over.clone();
        move || {
            let mut n = 0;
            while !over.load(Ordering::Relaxed) {
                n += 1;
                let change = c.transaction().unwrap();
                change.execute("UPDATE t SET n = ?", [n]).unwrap_or_else(|e| panic!("held up at {n}: {e}"));
                change.commit().unwrap_or_else(|e| panic!("held up at {n}: {e}"));
                std::thread::sleep(Duration::from_millis(pause));
            }
            n
        }
    });
    let start = Instant::now();
    let (mut asked, mut slowest, mut seen) = (0, Duration::ZERO, std::collections::BTreeSet::new());
    while start.elapsed() < Duration::from_secs(4) {
        for more in [json!({}), json!({ "sort": "n" }), json!({ "search": "0" })] {
            let mut wish = json!({ "do": "rows", "table": "t" });
            wish.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            let begun = Instant::now();
            let page = ask(&file, wish);
            slowest = slowest.max(begun.elapsed());
            let rows = page["rows"].as_array().unwrap();
            assert_eq!(rows.len(), 150, "{more}");
            assert!(rows.iter().all(|r| r[1] == rows[0][1]), "{more}: read in the middle of a change");
            seen.insert(rows[0][1].as_i64().unwrap());
            asked += 1;
        }
    }
    over.store(true, Ordering::Relaxed);
    let wrote = writer.join().unwrap();
    println!("{name}: {asked} answers beside {wrote} changes, the slowest after {slowest:?}");
    assert!(wrote > 20 && seen.len() > 5, "{wrote} {seen:?}");
}

#[test]
fn never_holds_up_wal() { beside_a_writer("busy-wal", "WAL", "PRAGMA wal_autocheckpoint = 50", 2) }
#[test]
fn never_holds_up_delete() { beside_a_writer("busy-delete", "DELETE", "", 40) }
#[test]
fn never_holds_up_truncate() { beside_a_writer("busy-truncate", "TRUNCATE", "", 40) }
#[test]
fn never_holds_up_persist() { beside_a_writer("busy-persist", "PERSIST", "", 40) }
#[test]
fn never_holds_up_memory() { beside_a_writer("busy-memory", "MEMORY", "", 40) }

#[test]
fn reads_while_a_change_waits() {
    let f = Folder::new("waits");
    for mode in ["DELETE", "WAL"] {
        let (file, c) = f.database(&format!("{mode}.db"), mode, SAMPLE);
        // It has changed a row, but only for itself so far.
        c.execute_batch("BEGIN IMMEDIATE; UPDATE plants SET name = 'later'").unwrap();
        assert_eq!(ask(&file, json!({ "do": "rows", "table": "plants" }))["rows"][0][1], "Fern", "{mode}");
        c.execute_batch("COMMIT").unwrap();
        assert_eq!(ask(&file, json!({ "do": "rows", "table": "plants" }))["rows"][0][1], "later", "{mode}");
    }
}

#[test]
fn leaves_nothing_behind() {
    let f = Folder::new("nothing");
    drop(f.database("a.db", "DELETE", SAMPLE));
    drop(f.database("b.db", "WAL", SAMPLE));
    let before = f.all();
    assert_eq!(before.len(), 2);
    for name in ["a.db", "b.db"] {
        for question in [json!({ "do": "tables" }), json!({ "do": "rows", "table": "plants", "sort": "name", "search": "e" })] {
            ask(&f.file(name), question);
        }
    }
    assert_eq!(f.all(), before);
}

/// Copies the files of an app at work. That is what is there after the power went.
fn after_a_power_cut(f: &Folder, from: &str, to: &str, ends: &[&str]) -> PathBuf {
    for end in ends {
        fs::copy(f.file(&format!("{from}{end}")), f.file(&format!("{to}{end}"))).unwrap();
    }
    f.file(to)
}

#[test]
fn reads_after_a_power_cut() {
    let f = Folder::new("power");
    let (_, wal) = f.database("w.db", "WAL", SAMPLE);
    wal.execute_batch("UPDATE plants SET name = 'saved'").unwrap();
    let (anna, last) = (user("anna"), json!({ "do": "rows", "table": "plants" }));
    // All three files are there, but no app.
    let file = after_a_power_cut(&f, "w.db", "x.db", &["", "-wal", "-shm"]);
    let before = f.all();
    for who in [None, Some(anna)] {
        let says = ask_as(who, &file, last.clone());
        assert_eq!(says["ok"]["rows"][0][1], "saved", "{says}");
    }
    assert_eq!(f.all(), before);
    // Without the third one, only the owner may make it.
    let file = after_a_power_cut(&f, "w.db", "y.db", &["", "-wal"]);
    fs::set_permissions(&f.0, fs::Permissions::from_mode(0o777)).unwrap();
    let says = ask_as(Some(anna), &file, last.clone());
    assert_eq!(says["error"]["kind"], "denied", "{says}");
    assert!(!f.file("y.db-shm").exists());
    chown(&file, Some(user("pi")), None).unwrap();
    assert_eq!(ask(&file, last.clone())["rows"][0][1], "saved");
    assert_eq!(fs::metadata(f.file("y.db-shm")).unwrap().uid(), user("pi"), "the app can still use it");

    // A change that never ended, with the old pages still beside the file.
    let (_, old) = f.database("j.db", "DELETE", SAMPLE);
    old.execute_batch("PRAGMA cache_size = 2; PRAGMA cache_spill = 1; CREATE TABLE big (a); INSERT INTO big SELECT hex(zeroblob(2000)) FROM plants, plants, plants; BEGIN; UPDATE big SET a = a || 'x'").unwrap();
    let file = after_a_power_cut(&f, "j.db", "k.db", &["", "-journal"]);
    let (kind, says) = trouble(&file, last);
    assert_eq!(kind, "other");
    assert!(says.contains("middle of a change"), "{says}");
}

#[test]
fn says_what_is_wrong() {
    let f = Folder::new("wrong");
    let is = |name: &str, bytes: &[u8]| { let file = f.file(name); fs::write(&file, bytes).unwrap(); file };
    let all = json!({ "do": "tables" });
    assert_eq!(trouble(&f.file("none.db"), all.clone()).0, "missing");
    assert!(trouble(&is("empty.db", b""), all.clone()).1.contains("empty"));
    assert!(trouble(&is("text.db", b"just a text, and long enough for all"), all.clone()).1.contains("not an SQLite"));
    assert_eq!(trouble(&f.0, all.clone()).0, "invalid");
    let pipe = f.file("pipe.db");
    assert!(Command::new("mkfifo").arg(&pipe).status().unwrap().success());
    assert_eq!(trouble(&pipe, all.clone()).0, "invalid");

    let (file, c) = f.database("good.db", "DELETE", SAMPLE);
    drop(c);
    let mut bytes = fs::read(&file).unwrap();
    bytes[100..].fill(0xa5);
    assert!(trouble(&is("bad.db", &bytes), all.clone()).1.contains("damaged"));
    let cut = is("cut.db", &fs::read(&file).unwrap()[..5000]);
    assert!(["invalid", "other"].contains(&trouble(&cut, json!({ "do": "rows", "table": "plants" })).0.as_str()));

    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(ask_as(Some(user("anna")), &file, all.clone())["error"]["kind"], "denied");
    // One broken view does not hide the rest.
    let (file, c) = f.database("view.db", "DELETE", &format!("{SAMPLE} CREATE TABLE gone (a); CREATE VIEW lost AS SELECT a FROM gone; DROP TABLE gone;"));
    drop(c);
    let says = ask(&file, all);
    assert_eq!(says["tables"].as_array().unwrap().len(), 5);
    // An app that lets nobody else in.
    let (file, c) = f.database("own.db", "DELETE", &format!("PRAGMA locking_mode = EXCLUSIVE; {SAMPLE}"));
    let begun = Instant::now();
    assert_eq!(trouble(&file, json!({ "do": "rows", "table": "plants" })).0, "other");
    assert!(begun.elapsed() < Duration::from_secs(12));
    drop(c);
}

#[test]
fn stops_in_time_and_stays_small() {
    let f = Folder::new("large");
    let (file, c) = f.database("a.db", "DELETE", "CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b REAL); CREATE VIEW endless AS WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT i FROM n WHERE i < 0;
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400000) INSERT INTO t SELECT i, hex(randomblob(60)) || iif(i % 4000 = 0, ' needle', ''), random() / 1e9 FROM n;");
    drop(c);
    let begun = Instant::now();
    assert_eq!(trouble(&file, json!({ "do": "rows", "table": "endless" })).0, "stopped");
    assert!((9..12).contains(&begun.elapsed().as_secs()), "{:?}", begun.elapsed());
    assert!(trouble(&file, json!({ "do": "rows", "table": "t", "sort": "a", "from": { "skip": 20_001 } })).1.contains("Search"));
    for (name, wish) in [("first page", json!({})), ("last page", json!({ "down": true })), ("sorted", json!({ "sort": "b" })), ("sorted, far on", json!({ "sort": "a", "from": { "skip": 20_000 } })), ("search", json!({ "search": "Needle" }))] {
        let mut question = json!({ "do": "rows", "table": "t" });
        question.as_object_mut().unwrap().extend(wish.as_object().unwrap().clone());
        let begun = Instant::now();
        let most = memory_of(&file, question);
        println!("{name}: {:?}, {most:.1} MB with this question", begun.elapsed());
        assert!(most < 5.0, "{name} takes {most} MB");
    }
}

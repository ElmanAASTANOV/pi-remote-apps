//! Runs the real program on Linux, as root. scripts/test-pi stoker does that on the mock Pi, with its users pi and anna.
#![cfg(target_os = "linux")]

use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::PathBuf;
use std::process::{Child, Command, Output, Stdio};
use std::time::{Duration, Instant};

struct Bench {
    root: PathBuf,
    daemon: Child,
}

fn program() -> String {
    std::env::var("STOKER_BIN").expect("run this with scripts/test-pi stoker")
}

fn until(what: &str, mut is: impl FnMut() -> bool) {
    let start = Instant::now();
    while !is() {
        assert!(start.elapsed() < Duration::from_secs(20), "never happened: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

impl Bench {
    fn new(name: &str) -> Self {
        let root = PathBuf::from(format!("/tmp/stoker-test-{name}-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
        let daemon = Self::launch(&root);
        Bench { root, daemon }
    }

    fn launch(root: &PathBuf) -> Child {
        let daemon = Command::new(program()).arg("daemon").env("STOKER_ROOT", root).env("STOKER_FIRST_PAUSE_MS", "5").spawn().unwrap();
        until("Stoker answers", || Command::new(program()).arg("list").env("STOKER_ROOT", root).output().unwrap().status.success());
        daemon
    }

    fn run(&self, args: &[&str], input: &str) -> Output {
        let mut child = Command::new(program()).args(args).env("STOKER_ROOT", &self.root)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        child.wait_with_output().unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        let out = self.run(args, "");
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    }

    fn call(&self, request: Value) -> Value {
        serde_json::from_slice(&self.run(&["call"], &request.to_string()).stdout).unwrap()
    }

    /// The same as another user.
    fn call_as(&self, user: &str, request: Value) -> Value {
        let line = format!("STOKER_ROOT={} {} call", self.root.display(), program());
        let mut child = Command::new("su").args([user, "-s", "/bin/sh", "-c", &line]).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        child.stdin.take().unwrap().write_all(format!("{request}\n").as_bytes()).unwrap();
        serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap()
    }

    /// Adds a service whose program is a shell script, without starting it.
    fn add(&self, name: &str, script: &str, more: Value) {
        let mut config = json!({ "name": name, "runner": "program", "entry": "run.sh", "user": "pi" });
        config.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        let saved = self.call(json!({ "do": "save", "config": config, "new": true }));
        assert!(saved["ok"].is_object(), "{saved}");
        self.script(name, script);
    }

    fn script(&self, name: &str, script: &str) {
        let file = self.app(name).join("run.sh");
        fs::write(&file, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn app(&self, name: &str) -> PathBuf {
        self.root.join("var/lib/stoker/apps").join(name)
    }

    fn status(&self, name: &str) -> Value {
        let list = self.call(json!({ "do": "list" }));
        list["ok"]["services"].as_array().unwrap().iter().find(|s| s["name"] == name).cloned().unwrap_or(Value::Null)
    }

    fn kind(&self, request: Value) -> String {
        self.call(request)["error"]["kind"].as_str().unwrap_or("none").into()
    }
}

impl Drop for Bench {
    fn drop(&mut self) {
        unsafe { libc::kill(self.daemon.id() as i32, libc::SIGTERM) };
        let _ = self.daemon.wait();
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn free_port() -> u16 {
    TcpListener::bind("[::]:0").unwrap().local_addr().unwrap().port()
}

fn alive(pid: i64) -> bool {
    fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|s| !s.contains(") Z "))
}

fn number(path: PathBuf) -> i64 {
    let mut n = None;
    until("a number in the file", || {
        n = fs::read_to_string(&path).ok().and_then(|t| t.trim().parse().ok());
        n.is_some()
    });
    n.unwrap()
}

#[test]
fn runs_as_its_user_with_what_it_was_given() {
    let b = Bench::new("run");
    b.add("web", r#"id -un; id -G; pwd; echo "$PORT|$CITY|$HOME"; for a do echo "<$a>"; done; exec sleep 100"#, json!({
        "args": ["--name", "it's \"odd\" $HOME", ""], "env": { "CITY": "New York" }, "ports": [free_port()],
    }));
    assert!(b.ok(&["start", "web"]).contains("is running"));
    let log = b.ok(&["logs", "web"]);
    for line in ["pi", &b.app("web").display().to_string(), "|New York|/home/pi", "<it's \"odd\" $HOME>", "<>"] {
        assert!(log.lines().any(|l| l.ends_with(line)), "{line} is missing in\n{log}");
    }
    assert!(!log.contains(" 0\n") && !log.contains(" 0 "), "it must not keep root's groups: {log}");
    assert_eq!(fs::metadata(b.app("web")).unwrap().uid(), 1000);
    // New arguments stay for later starts.
    b.ok(&["restart", "web", "--", "--fresh"]);
    b.ok(&["stop", "web"]);
    b.ok(&["start", "web"]);
    assert_eq!(b.ok(&["logs", "web"]).matches("<--fresh>").count(), 2);
    assert_eq!(fs::metadata(b.root.join("etc/stoker/services/web.toml")).unwrap().mode() & 0o777, 0o600);
}

#[test]
fn starts_again_after_a_crash_and_gives_up_in_the_end() {
    let b = Bench::new("crash");
    b.add("shaky", "[ -f ok ] && exec sleep 100; exit 3", json!({}));
    b.run(&["start", "shaky"], "");
    fs::write(b.app("shaky").join("ok"), "").unwrap();
    until("it runs after all", || b.status("shaky")["phase"] == "running");
    let before = b.status("shaky");
    assert!(before["restarts"].as_u64().unwrap() >= 1);
    unsafe { libc::kill(before["pid"].as_i64().unwrap() as i32, libc::SIGKILL) };
    until("it runs again", || b.status("shaky")["phase"] == "running" && b.status("shaky")["pid"] != before["pid"]);

    b.add("hopeless", "echo try; exit 3", json!({}));
    let out = b.run(&["start", "hopeless"], "");
    assert!(!out.status.success() && String::from_utf8_lossy(&out.stderr).contains("error code 3"));
    until("it gives up", || b.status("hopeless")["phase"] == "failed");
    assert_eq!(b.ok(&["logs", "hopeless"]).matches(" try").count(), 10);

    b.add("once", "exit 0", json!({ "restart": "on-failure" }));
    b.run(&["start", "once"], "");
    until("it rests", || b.status("once")["phase"] == "stopped");
}

#[test]
fn stopping_leaves_no_process_behind() {
    let b = Bench::new("stop");
    b.add("family", "trap '' TERM; (trap '' TERM; sleep 100 & echo $! > child; wait) & echo $$ > me; while :; do sleep 0.2; done", json!({ "stop_seconds": 1 }));
    b.ok(&["start", "family"]);
    let (me, child) = (number(b.app("family").join("me")), number(b.app("family").join("child")));
    let start = Instant::now();
    b.ok(&["stop", "family"]);
    assert!(start.elapsed() < Duration::from_secs(4));
    assert!(!alive(me) && !alive(child));

    b.add("polite", "trap 'echo bye; exit 0' TERM; while :; do sleep 0.1; done", json!({}));
    b.ok(&["start", "polite"]);
    b.ok(&["stop", "polite"]);
    assert_eq!(b.status("polite")["phase"], "stopped");
    assert!(b.ok(&["logs", "polite"]).contains(" bye"));
}

#[test]
fn forwards_and_names_who_holds_a_port() {
    let b = Bench::new("ports");
    // The test is the service here, it answers on `to`.
    let service = TcpListener::bind("127.0.0.1:0").unwrap();
    let (from, to, taken) = (free_port(), service.local_addr().unwrap().port(), TcpListener::bind("[::]:0").unwrap());
    std::thread::spawn(move || service.incoming().flatten().for_each(|mut s| drop(s.write_all(b"hello"))));
    b.add("web", "exec sleep 100", json!({ "forward": [{ "from": from, "to": to }] }));
    b.ok(&["start", "web"]);
    let mut got = String::new();
    TcpStream::connect(("127.0.0.1", from)).unwrap().read_to_string(&mut got).unwrap();
    assert_eq!(got, "hello");
    b.ok(&["stop", "web"]);
    assert!(TcpStream::connect(("127.0.0.1", from)).is_err());

    let port = taken.local_addr().unwrap().port();
    b.add("late", "exec sleep 100", json!({ "ports": [port] }));
    let out = b.run(&["start", "late"], "");
    let why = String::from_utf8_lossy(&out.stderr).into_owned();
    assert!(why.contains(&format!("Port {port} is taken by live")), "{why}");
    // The form asks before it saves anything.
    let ask = |ports: Value, name: &str| b.call(json!({ "do": "ports", "ports": ports, "name": name }))["ok"].clone();
    let held = ask(json!([port, 1]), "");
    assert_eq!(held.as_array().unwrap().len(), 1, "{held}");
    assert!(held[0]["by"] == "late" && held[0]["service"] == true, "{held}");
    let held = ask(json!([port]), "late");
    assert!(held[0]["by"].as_str().unwrap().starts_with("live") && held[0]["service"] == false, "{held}");
    let free = held[0]["free"].as_u64().unwrap() as u16;
    assert!(free > port && TcpListener::bind(("127.0.0.1", free)).is_ok(), "{held}");
    let two = ask(json!([80, 8080, port]), "none");
    let offers: Vec<&Value> = two.as_array().unwrap().iter().map(|t| &t["free"]).collect();
    assert!((1..offers.len()).all(|i| !offers[..i].contains(&offers[i])), "each gets another one: {two}");
    b.ok(&["start", "web"]);
    assert_eq!(ask(json!([from]), "web"), json!([]), "its own port is no trouble");
    assert_eq!(ask(json!([from]), "")[0]["by"], "web");
    b.ok(&["stop", "web"]);

    drop(taken);
    until("it runs once the port is free", || b.status("late")["phase"] == "running");
    let clash = json!({ "name": "clash", "runner": "node", "entry": "x.js", "user": "pi", "forward": [{ "from": port, "to": 9 }] });
    assert_eq!(b.kind(json!({ "do": "save", "config": clash })), "exists");
}

#[test]
fn changes_forwards_while_it_runs() {
    let b = Bench::new("live-ports");
    let service = TcpListener::bind("127.0.0.1:0").unwrap();
    let to = service.local_addr().unwrap().port();
    std::thread::spawn(move || service.incoming().flatten().for_each(|mut s| drop(s.write_all(b"hello"))));
    let hello = |port: u16| {
        let mut got = String::new();
        let _ = TcpStream::connect(("127.0.0.1", port)).and_then(|mut s| s.read_to_string(&mut got));
        got == "hello"
    };
    let (one, two) = (free_port(), free_port());
    let config = |forward: Value| json!({ "name": "web", "runner": "program", "entry": "run.sh", "user": "pi", "forward": forward });
    let save = |forward: Value| b.call(json!({ "do": "save", "config": config(forward) }));
    b.add("web", "exec sleep 100", json!({ "forward": [{ "from": one, "to": to }] }));
    b.ok(&["start", "web"]);
    let pid = b.status("web")["pid"].clone();
    assert!(hello(one) && !hello(two));
    assert!(save(json!([{ "from": one, "to": to }, { "from": two, "to": to }]))["ok"].is_object());
    assert!(hello(one) && hello(two));
    // One that is taken changes nothing at all.
    let taken = TcpListener::bind("[::]:0").unwrap();
    let port = taken.local_addr().unwrap().port();
    let no = save(json!([{ "from": one, "to": 9 }, { "from": port, "to": to }]));
    assert!(no["error"]["message"].as_str().unwrap().contains("is taken by"), "{no}");
    assert!(hello(one) && hello(two));
    assert!(save(json!([]))["ok"].is_object());
    assert!(!hello(one) && !hello(two));
    let now = b.status("web");
    assert_eq!((&now["pid"], &now["changed"]), (&pid, &json!(false)), "it never started over");
}

#[test]
fn runs_an_app_in_several_copies() {
    let b = Bench::new("copies");
    let ports: Vec<u16> = (0..4).map(|_| free_port()).collect();
    let config = |copies: &[u16]| json!({ "name": "web", "runner": "program", "entry": "run.sh", "user": "pi", "ports": [ports[0]], "copies": copies });
    let save = |copies: &[u16]| b.call(json!({ "do": "save", "config": config(copies) }));
    let copies = || b.status("web")["copies"].as_array().cloned().unwrap_or_default();
    let running = || copies().iter().filter(|c| c["phase"] == "running").count();
    b.add("web", "echo \"copy $PORT\"; exec sleep 100", json!({ "ports": [ports[0]], "copies": [ports[1], ports[2]] }));
    b.ok(&["start", "web"]);
    until("all three run", || running() == 3);
    assert!(b.ok(&["logs", &format!("web.{}", ports[2])]).contains(&format!("copy {}", ports[2])));
    assert_eq!(b.call(json!({ "do": "list" }))["ok"]["services"].as_array().unwrap().len(), 1, "it is still one service");
    // Each copy has all its numbers, and those of the service are their sum.
    let all = b.status("web");
    for key in ["memory", "cpu_ms", "disk_read", "disk_write", "net_in", "net_out"] {
        let each: Option<Vec<u64>> = all["copies"].as_array().unwrap().iter().map(|c| c.get(key).expect(key).as_u64()).collect();
        assert_eq!(all[key].as_u64(), each.map(|e| e.iter().sum()), "{key}: {all}");
    }
    // Another one comes and one goes, and nobody else notices.
    let pid = b.status("web")["pid"].clone();
    assert!(save(&[ports[1], ports[3]])["ok"].is_object());
    let at_work = || copies().iter().filter(|c| c["phase"] == "running").map(|c| c["port"].as_u64().unwrap() as u16).collect::<std::collections::BTreeSet<_>>();
    until("the new one runs", || at_work() == [ports[0], ports[1], ports[3]].into()); // in any order, as the ports are random
    assert_eq!((&b.status("web")["pid"], &b.status("web")["changed"]), (&pid, &json!(false)));
    until("the log of the old one is gone", || !b.root.join(format!("var/log/stoker/web.{}.log", ports[2])).exists());
    // Somebody else can't take the port of a copy.
    let clash = json!({ "name": "clash", "runner": "node", "entry": "x.js", "user": "pi", "ports": [ports[1]] });
    assert_eq!(b.kind(json!({ "do": "save", "config": clash })), "exists");
    assert_eq!(b.kind(json!({ "do": "remove", "name": format!("web.{}", ports[1]) })), "invalid");

    // Starting over goes one by one, so somebody is always there.
    let pids = || copies().iter().map(|c| c["pid"].as_i64().unwrap_or(0)).collect::<Vec<_>>();
    let before = pids();
    b.ok(&["restart", "web"]);
    until("all are new", || {
        assert!(running() >= 2, "{:?}", copies());
        pids().iter().zip(&before).all(|(a, b)| a != b && *a != 0)
    });
    // A new version that does not start leaves the others alone.
    std::thread::sleep(Duration::from_millis(1200));
    let before = pids();
    b.script("web", "exit 1");
    b.run(&["restart", "web"], "");
    std::thread::sleep(Duration::from_secs(3));
    assert_eq!(pids()[1..], before[1..], "the old ones still serve");
    b.ok(&["stop", "web"]);
    assert_eq!(running(), 0);
    b.ok(&["remove", "web", "--files"]);
    assert!(!b.app("web").exists());
    assert_eq!(fs::read_dir(b.root.join("var/log/stoker")).unwrap().count(), 0);
}

#[test]
fn gives_the_right_to_low_ports_and_no_other() {
    let b = Bench::new("low");
    let rights = "grep -E '^Cap(Eff|Prm|Amb)' /proc/self/status; id -u; exec sleep 100";
    let config = |name: &str, low: bool| json!({ "name": name, "runner": "program", "entry": "run.sh", "user": "pi", "low_ports": low });
    assert_eq!(b.call_as("pi", json!({ "do": "save", "config": config("mine", true) }))["error"]["kind"], "denied");
    b.add("low", rights, json!({ "low_ports": true }));
    b.add("usual", rights, json!({}));
    for (name, set) in [("low", "0000000000000400"), ("usual", "0000000000000000")] {
        b.ok(&["start", name]);
        let log = b.ok(&["logs", name]);
        assert_eq!(log.matches(set).count(), 3, "{name}:\n{log}");
        assert!(log.lines().any(|l| l.ends_with(" 1000")), "{log}");
    }
}

#[test]
fn users_manage_only_their_own() {
    let b = Bench::new("rights");
    let config = |user: &str, forward: u16| json!({ "name": format!("x{forward}"), "runner": "program", "entry": "run.sh", "user": user, "forward": [{ "from": forward, "to": 3999 }] });
    let save = |c: Value| b.call_as("pi", json!({ "do": "save", "config": c }));
    assert_eq!(save(config("root", 8081))["error"]["kind"], "denied");
    assert_eq!(save(config("anna", 8081))["error"]["kind"], "denied");
    assert_eq!(save(config("pi", 80))["error"]["kind"], "denied");
    assert_eq!(save(config("", 8081))["ok"]["user"], "pi");
    // What root allowed stays when the owner changes something else.
    assert!(b.call(json!({ "do": "save", "config": config("pi", 81) }))["ok"].is_object());
    assert!(save(config("pi", 81))["ok"].is_object());
    // Its title is for people, so a running service need not start again for it.
    b.add("t", "exec sleep 100", json!({ "title": "My Töö 1" }));
    b.ok(&["start", "t"]);
    let titled = json!({ "name": "t", "title": "Other", "runner": "program", "entry": "run.sh", "user": "pi" });
    assert!(b.call(json!({ "do": "save", "config": titled }))["ok"].is_object());
    assert!(b.status("t")["title"] == "Other" && b.status("t")["changed"] == false);
    b.add("hers", "exec sleep 100", json!({ "user": "anna", "env": { "SECRET": "x" } }));
    for what in ["get", "start", "stop", "restart", "remove", "logs"] {
        assert_eq!(b.call_as("pi", json!({ "do": what, "name": "hers" }))["error"]["kind"], "denied", "{what}");
    }
    assert!(!b.call_as("pi", json!({ "do": "list" })).to_string().contains("SECRET"));
    assert_eq!(b.call_as("anna", json!({ "do": "start", "name": "hers" }))["ok"]["phase"], "running");
}

#[test]
fn survives_its_own_restart_and_broken_files() {
    let mut b = Bench::new("again");
    b.add("auto", "exec sleep 100", json!({}));
    b.add("manual", "exec sleep 100", json!({ "autostart": false }));
    b.ok(&["start", "auto"]);
    let pid = b.status("auto")["pid"].as_i64().unwrap();
    assert!(!Command::new(program()).arg("daemon").env("STOKER_ROOT", &b.root).output().unwrap().status.success(), "only one may run");
    unsafe { libc::kill(b.daemon.id() as i32, libc::SIGTERM) };
    assert!(b.daemon.wait().unwrap().success());
    assert!(!alive(pid));
    fs::write(b.root.join("etc/stoker/services/typo.toml"), "name = \"typo\"\nruner = \"node\"\n").unwrap();
    b.daemon = Bench::launch(&b.root);
    until("it starts by itself", || b.status("auto")["phase"] == "running");
    assert_eq!(b.status("manual")["phase"], "stopped");
    assert!(b.ok(&["list"]).contains("typo.toml can't be used"));

    // An update notes what ran, and only that starts. The next time all is as usual.
    for on in ["manual", "auto"] {
        unsafe { libc::kill(b.daemon.id() as i32, libc::SIGTERM) };
        b.daemon.wait().unwrap();
        if on == "manual" {
            fs::write(b.root.join("run/stoker.resume"), "manual\ngone").unwrap();
        }
        b.daemon = Bench::launch(&b.root);
        until("one runs", || b.status(on)["phase"] == "running");
        assert_eq!(b.status(if on == "auto" { "manual" } else { "auto" })["phase"], "stopped");
    }
}

#[test]
fn starts_one_after_the_other() {
    let mut b = Bench::new("line");
    // The first takes the whole core for a while, as Node does when it loads. The second can't start at all.
    b.add("a-heavy", "end=$(($(date +%s) + 4)); while [ $(date +%s) -lt $end ]; do :; done; echo up; exec sleep 100", json!({}));
    b.add("b-broken", "exit 1", json!({}));
    for name in ["c-light", "d-unwanted", "e-last"] {
        b.add(name, "exec sleep 100", json!({}));
    }
    unsafe { libc::kill(b.daemon.id() as i32, libc::SIGTERM) };
    b.daemon.wait().unwrap();
    b.daemon = Bench::launch(&b.root);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(b.status("a-heavy")["phase"], "running");
    let next = b.status("c-light");
    assert_eq!((&next["phase"], &next["retry_in_s"]), (&json!("waiting"), &Value::Null), "{next}");
    // Nobody has to wait in line for what they ask for by hand.
    b.ok(&["stop", "d-unwanted"]);
    b.ok(&["start", "e-last"]);
    assert_eq!(b.status("c-light")["phase"], "waiting");
    until("the line moves on", || b.status("c-light")["phase"] == "running");
    assert!(b.ok(&["logs", "a-heavy"]).contains("up"));
    assert_eq!(b.status("d-unwanted")["phase"], "stopped");
}

#[test]
fn removes_only_what_it_made() {
    let b = Bench::new("remove");
    let own = b.root.join("mine");
    fs::create_dir(&own).unwrap();
    b.add("made", "exec sleep 100", json!({}));
    let chosen = json!({ "name": "chosen", "runner": "program", "entry": "run.sh", "user": "pi", "dir": own });
    assert!(b.call(json!({ "do": "save", "config": chosen }))["ok"].is_object());
    b.ok(&["start", "made"]);
    b.ok(&["remove", "made", "--files"]);
    b.ok(&["remove", "chosen", "--files"]);
    assert!(!b.app("made").exists() && own.exists());
    assert_eq!(b.kind(json!({ "do": "start", "name": "made" })), "missing");
    assert_eq!(fs::read_dir(b.root.join("var/log/stoker")).unwrap().count(), 0);
}

/// Writes `bytes` times "x" while somebody reads along. Gives back how many arrived and how long it took.
fn write_and_follow(b: &Bench, name: &str, bytes: u32) -> (u32, Duration) {
    b.add(name, &format!("while ! [ -f go ]; do sleep 0.05; done; head -c {bytes} /dev/zero | tr '\\0' x; echo; echo last; exec sleep 100"), json!({}));
    b.ok(&["start", name]);
    let mut follow = Command::new(program()).args(["logs", name, "-f"]).env("STOKER_ROOT", &b.root).stdout(Stdio::piped()).spawn().unwrap();
    let mut out = follow.stdout.take().unwrap();
    let start = Instant::now();
    fs::write(b.app(name).join("go"), "").unwrap();
    let (mut end, mut x, mut buffer) = (Vec::new(), 0, [0u8; 65536]);
    while !end.ends_with(b"last\n") {
        let n = out.read(&mut buffer).unwrap();
        assert!(n > 0);
        x += buffer[..n].iter().filter(|c| **c == b'x').count() as u32;
        end.extend_from_slice(&buffer[n.saturating_sub(5)..n]);
    }
    follow.kill().unwrap();
    follow.wait().unwrap();
    (x, start.elapsed())
}

#[test]
fn follows_output_and_keeps_up_with_a_lot_of_it() {
    let b = Bench::new("logs");
    assert_eq!(write_and_follow(&b, "some", 4_000_000).0, 4_000_000);
    // Far more than the log holds. A slow reader may miss a part, but the service is never held up.
    let (_, time) = write_and_follow(&b, "flood", 20_000_000);
    println!("20 MB of output in {time:?}");
    assert!(time < Duration::from_secs(10));
    let size: u64 = fs::read_dir(b.root.join("var/log/stoker")).unwrap().map(|e| e.unwrap().metadata().unwrap().len()).sum();
    assert!(size < 16_000_000, "{size}");
}

#[test]
fn starts_over_when_it_uses_too_much_memory() {
    let b = Bench::new("memory");
    b.add("hungry", "head -c 60000000 /dev/zero | tail", json!({ "memory_limit_mb": 30 }));
    b.script("hungry", "sleep 100 | { head -c 60000000 /dev/zero; cat; } | tail");
    b.ok(&["start", "hungry"]);
    until("it started over", || b.ok(&["logs", "hungry"]).contains("may use 30"));
}

#[test]
fn does_nothing_at_all_when_there_is_nothing_to_do() {
    let b = Bench::new("idle");
    for i in 0..10 {
        b.add(&format!("calm-{i}"), "exec sleep 100", json!({ "forward": [{ "from": 20100 + i, "to": 9 }] }));
        b.ok(&["start", &format!("calm-{i}")]);
    }
    std::thread::sleep(Duration::from_secs(1));
    let wakes = || -> u64 {
        fs::read_dir(format!("/proc/{}/task", b.daemon.id())).unwrap().flatten()
            .flat_map(|t| fs::read_to_string(t.path().join("status")).unwrap().lines().filter(|l| l.contains("ctxt")).map(String::from).collect::<Vec<_>>())
            .map(|l| l.split_whitespace().last().unwrap().parse::<u64>().unwrap()).sum()
    };
    let before = wakes();
    std::thread::sleep(Duration::from_secs(5));
    assert_eq!(wakes(), before, "it woke up without a reason");
}

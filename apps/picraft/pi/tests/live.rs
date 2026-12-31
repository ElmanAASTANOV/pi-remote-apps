//! Runs the real program as anna, as Stoker does with a user of its own, and plays in it. scripts/test-pi picraft does that on Linux.
#![cfg(target_os = "linux")]
use serde_json::{Value, json};
use std::{fs, io::{Read, Write}, net::TcpStream, os::unix::{fs::chown, process::CommandExt}, path::PathBuf, process::{Child, Command, Stdio}, time::{Duration, Instant}};

fn program() -> String { std::env::var("PICRAFT_BIN").expect("run this with scripts/test-pi picraft") }
fn anna() -> u32 { String::from_utf8_lossy(&Command::new("id").args(["-u", "anna"]).output().unwrap().stdout).trim().parse().unwrap() }
fn until(what: &str, mut is: impl FnMut() -> bool) {
    let start = Instant::now();
    while !is() { assert!(start.elapsed() < Duration::from_secs(40), "never happened: {what}"); std::thread::sleep(Duration::from_millis(30)) }
}

struct Picraft { child: Child, port: u16, dir: PathBuf }
impl Drop for Picraft { fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); let _ = fs::remove_dir_all(&self.dir); } }
impl Picraft {
    fn start(name: &str) -> Picraft {
        let dir = PathBuf::from(format!("/tmp/picraft-live-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        chown(&dir, Some(anna()), Some(anna())).unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let p = Picraft { child: Self::launch(&dir, port), port, dir };
        p.wait();
        p
    }
    fn launch(dir: &PathBuf, port: u16) -> Child { Command::new(program()).env_clear().env("PORT", port.to_string()).env("DATA", dir).uid(anna()).gid(anna()).stdout(Stdio::null()).spawn().unwrap() }
    fn wait(&self) { until("it listens", || TcpStream::connect(("127.0.0.1", self.port)).is_ok()) }
    /// Ends it as Stoker does, and starts it again.
    fn again(&mut self) {
        // SAFETY: this is our own child, and it still runs.
        unsafe { libc::kill(self.child.id() as i32, libc::SIGTERM) };
        assert!(self.child.wait().unwrap().success());
        self.child = Self::launch(&self.dir, self.port);
        self.wait();
    }
    fn send(&self, method: &str, path: &str, body: &str, origin: &str) -> (String, Vec<u8>) {
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        write!(s, "{method} {path} HTTP/1.1\r\nHost: pi.local\r\nOrigin: http://{origin}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut all = Vec::new();
        s.read_to_end(&mut all).unwrap();
        let at = all.windows(4).position(|w| w == b"\r\n\r\n").expect("an answer with a head") + 4;
        (String::from_utf8(all[..at].to_vec()).unwrap(), all[at..].to_vec())
    }
    fn world(&self, name: &str) -> String {
        let (head, body) = self.send("POST", "/api/worlds", &json!({ "name": name }).to_string(), "pi.local");
        assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
        serde_json::from_slice::<Value>(&body).unwrap()["id"].as_str().unwrap().to_string()
    }
    fn join(&self, world: &str, name: &str) -> Line {
        let mut l = Line::open(self.port, "pi.local");
        l.say(1, json!({ "world": world, "name": name }).to_string().as_bytes());
        l
    }
}

/// One player's line, as a browser has it.
struct Line { to: TcpStream, early: Vec<u8> }
impl Line {
    fn open(port: u16, origin: &str) -> Line {
        let mut to = TcpStream::connect(("127.0.0.1", port)).unwrap();
        to.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        write!(to, "GET /play HTTP/1.1\r\nHost: pi.local\r\nOrigin: http://{origin}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n").unwrap();
        let mut early = Vec::new();
        while !early.ends_with(b"\r\n\r\n") { let mut b = [0]; if to.read(&mut b).unwrap() == 0 { break } early.push(b[0]) }
        Line { to, early }
    }
    fn say(&mut self, kind: u8, what: &[u8]) {
        assert!(what.len() < 126);
        let mask = [7, 11, 13, 17];
        let mut all = vec![0x80 | kind, 0x80 | what.len() as u8]; all.extend(mask);
        all.extend(what.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
        self.to.write_all(&all).unwrap();
    }
    fn hear(&mut self) -> (u8, Vec<u8>) {
        let mut h = [0; 2]; self.to.read_exact(&mut h).unwrap();
        let n = match h[1] & 127 { 126 => { let mut b = [0; 2]; self.to.read_exact(&mut b).unwrap(); u16::from_be_bytes(b) as usize } 127 => { let mut b = [0; 8]; self.to.read_exact(&mut b).unwrap(); u64::from_be_bytes(b) as usize } n => n as usize };
        let mut body = vec![0; n]; self.to.read_exact(&mut body).unwrap();
        (h[0] & 15, body)
    }
    /// Waits for a message that has this in it.
    fn news(&mut self, key: &str) -> Value {
        let start = Instant::now();
        loop {
            assert!(start.elapsed() < Duration::from_secs(30), "nothing about {key}");
            let (kind, body) = self.hear();
            if kind == 1 && let Ok(mut v) = serde_json::from_slice::<Value>(&body) && !v[key].is_null() { return v[key].take() }
        }
    }
    fn block(&mut self, [x, y, z]: [i16; 3], b: u8) { let mut m = vec![2]; m.extend(x.to_be_bytes()); m.push(y as u8); m.extend(z.to_be_bytes()); m.push(b); self.say(2, &m) }
}
fn feet(hello: &Value) -> [i16; 3] { [0, 1, 2].map(|i| hello["at"][i].as_f64().unwrap().floor() as i16) }

#[test]
fn serves_the_page_and_all_its_files() {
    let p = Picraft::start("page");
    let (head, body) = p.send("GET", "/", "", "pi.local");
    assert!(head.starts_with("HTTP/1.1 200 ") && head.contains("Content-Security-Policy: default-src 'none'"), "{head}");
    let mut c = Command::new("gzip").arg("-dc").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    c.stdin.take().unwrap().write_all(&body).unwrap();
    let page = String::from_utf8(c.wait_with_output().unwrap().stdout).unwrap();
    let files: Vec<_> = page.split('"').filter(|u| u.starts_with("/a/")).collect();
    assert!(files.len() > 8 && !page.contains("{{"));
    for f in files { assert!(p.send("GET", f, "", "pi.local").0.starts_with("HTTP/1.1 200 "), "{f}") }
    assert!(p.send("GET", "/a/../../etc/passwd", "", "pi.local").0.starts_with("HTTP/1.1 404 "));
}

#[test]
fn plays_together_in_one_world() {
    let p = Picraft::start("together");
    let w = p.world("Home");
    let (mut a, mut b) = (p.join(&w, "Anna"), p.join(&w, "Ben"));
    let (hello, _) = (a.news("hello"), b.news("hello"));
    a.say(1, br#"{"say":"Good evening"}"#);
    assert_eq!(b.news("says")[1], "Good evening");
    let [x, y, z] = feet(&hello);
    a.block([x, y - 1, z], 0);
    loop { let (kind, m) = b.hear(); if kind == 2 && m[0] == 2 { assert_eq!((i16::from_be_bytes([m[1], m[2]]), m[3] as i16, i16::from_be_bytes([m[4], m[5]]), m[6]), (x, y - 1, z, 0)); break } }
    assert!(!a.news("bag").as_object().unwrap().is_empty(), "what somebody digs is theirs");
}

#[test]
fn keeps_worlds_and_bags_over_a_restart() {
    let mut p = Picraft::start("keeps");
    let w = p.world("Home");
    let mut a = p.join(&w, "Anna");
    let [x, y, z] = feet(&a.news("hello"));
    a.block([x, y - 1, z], 0);
    let bag = a.news("bag");
    assert!(!bag.as_object().unwrap().is_empty());
    p.again();
    let list: Value = serde_json::from_slice(&p.send("GET", "/api/worlds", "", "pi.local").1).unwrap();
    assert_eq!((&list["worlds"][0]["name"], &list["worlds"][0]["people"][0]), (&json!("Home"), &json!("Anna")));
    assert_eq!(p.join(&w, "Anna").news("hello")["bag"], bag);
}

#[test]
fn refuses_other_pages_and_a_name_that_plays() {
    let p = Picraft::start("refuses");
    let w = p.world("Home");
    assert!(!p.send("POST", "/api/worlds", r#"{"name":"Bad"}"#, "bad.example").0.starts_with("HTTP/1.1 200 "));
    assert!(!Line::open(p.port, "bad.example").early.starts_with(b"HTTP/1.1 101 "));
    let mut a = p.join(&w, "Anna");
    a.news("hello");
    assert!(p.join(&w, "anna").news("no").as_str().unwrap().contains("plays right now"));
    assert!(p.join("../../etc", "Ben").news("no").is_string());
}

#[test]
fn stays_small_with_many_players_and_after_them() {
    let p = Picraft::start("small");
    let w = p.world("Home");
    let mb = || { let s = fs::read_to_string(format!("/proc/{}/status", p.child.id())).unwrap(); s.lines().find_map(|l| l.strip_prefix("VmRSS:")).unwrap().trim().trim_end_matches(" kB").parse::<f64>().unwrap() / 1024.0 };
    let before = mb();
    let mut all: Vec<_> = (0..20).map(|i| p.join(&w, &format!("Player {i}"))).collect();
    for l in &mut all { l.news("hello"); }
    let full = mb();
    drop(all);
    for _ in 0..1000 { p.send("GET", "/api/worlds", "", "pi.local"); }
    until("all have left", || !String::from_utf8_lossy(&p.send("GET", "/api/worlds", "", "pi.local").1).contains("\"players\":[\""));
    let after = mb();
    println!("{before:.1} MB alone, {full:.1} MB with 20 players, {after:.1} MB after them and 1000 visits");
    assert!(full < 12.0 && after < 5.0);
}

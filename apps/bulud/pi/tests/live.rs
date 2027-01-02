//! Runs the finished program and talks to it like Pi Remote, a browser and a computer with the drive do.
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    os::unix::fs::symlink,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU32, Ordering},
    time::{Duration, Instant},
};

const MB: i64 = 1_000_000;
fn bin() -> String { std::env::var("BULUD_BIN").unwrap_or_else(|_| env!("CARGO_BIN_EXE_bulud").into()) }
static N: AtomicU32 = AtomicU32::new(0);

struct Bulud { child: Child, port: u16, room: PathBuf, /** One more beside the first. */ more: bool }
impl Drop for Bulud { fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); if !self.more { let _ = fs::remove_dir_all(&self.room); } } }
struct Said { status: u16, head: String, body: Vec<u8> }
impl Said {
    fn json(&self) -> Value { serde_json::from_slice(&self.body).unwrap_or_else(|e| panic!("{e}: {} {}", self.status, String::from_utf8_lossy(&self.body))) }
    fn ok(self) -> Value { assert_eq!(self.status, 200, "{}", String::from_utf8_lossy(&self.body)); self.json() }
    fn no(&self, status: u16, word: &str) { assert_eq!((self.status, self.json()["error"].as_str().unwrap()), (status, word), "{}", String::from_utf8_lossy(&self.body)) }
    fn header(&self, name: &str) -> Option<&str> { self.head.lines().find_map(|l| l.split_once(": ").filter(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v)) }
}
fn start_in(room: PathBuf) -> Bulud {
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let child = Command::new(bin()).env("DATA", room.join("data")).env("PORT", port.to_string()).env("OWNER", unsafe { libc::geteuid() }.to_string()).stdout(Stdio::null()).spawn().unwrap();
    let begun = Instant::now();
    while TcpStream::connect(("127.0.0.1", port)).is_err() { assert!(begun.elapsed() < Duration::from_secs(20), "it does not start"); std::thread::sleep(Duration::from_millis(20)) }
    Bulud { child, port, room, more: false }
}
/// With a folder, and people who have a password.
fn start(people: &[(&str, i64)]) -> (Bulud, Vec<User>) {
    let room = std::env::temp_dir().join(format!("bulud-live-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir_all(room.join("data")).unwrap();
    fs::create_dir_all(room.join("home")).unwrap();
    let room = fs::canonicalize(room).unwrap();
    let b = start_in(room);
    b.ask(json!({ "do": "folder", "folder": b.files() })).unwrap();
    let users = people.iter().map(|(name, most)| {
        let new = b.ask(json!({ "do": "create", "username": name, "most": most })).unwrap()["new"].clone();
        let s = b.send("POST", &format!("/api/start/{}", new["link"].as_str().unwrap()), "", json!({ "password": format!("{name}-secret") }).to_string().as_bytes());
        assert_eq!(s.status, 200, "{}", String::from_utf8_lossy(&s.body));
        User { id: new["id"].as_i64().unwrap(), cookie: s.header("set-cookie").unwrap().split(';').next().unwrap().into() }
    }).collect();
    (b, users)
}
struct User { id: i64, cookie: String }
impl Bulud {
    /// Another instance on the same data, as Stoker starts it.
    fn another(&self) -> Bulud { { let mut b = start_in(self.room.clone()); b.more = true; b } }
    fn files(&self) -> PathBuf { self.room.join("home/Bulud") }
    /// What the window does.
    fn ask(&self, question: Value) -> Result<Value, String> {
        let mut c = Command::new(bin()).arg("window").env("DATA", self.room.join("data")).env("HOME", self.room.join("home")).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        c.stdin.take().unwrap().write_all(format!("{question}\n").as_bytes()).unwrap();
        let v: Value = serde_json::from_slice(&c.wait_with_output().unwrap().stdout).unwrap();
        if v["error"].is_object() { Err(format!("{}: {}", v["error"]["kind"].as_str().unwrap(), v["error"]["message"].as_str().unwrap())) } else { Ok(v["ok"].clone()) }
    }
    fn raw(&self, text: &[u8]) -> Said {
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(60))).unwrap();
        let _ = s.write_all(text);
        said(&mut BufReader::new(s))
    }
    fn send(&self, method: &str, path: &str, more: &str, body: &[u8]) -> Said {
        let mut text = format!("{method} {path} HTTP/1.1\r\nHost: x\r\nX-Bulud: 1\r\nConnection: close\r\nContent-Length: {}\r\n{more}\r\n", body.len()).into_bytes();
        text.extend(body);
        self.raw(&text)
    }
    fn get(&self, u: &User, path: &str) -> Said { self.send("GET", path, &format!("Cookie: {}\r\n", u.cookie), b"") }
    fn post(&self, u: &User, path: &str, v: Value) -> Said { self.send("POST", path, &format!("Cookie: {}\r\n", u.cookie), v.to_string().as_bytes()) }
    fn put(&self, u: &User, path: &str, b: &[u8]) -> Said { self.send("PUT", path, &format!("Cookie: {}\r\n", u.cookie), b) }
    fn add(&self, u: &User, parent: i64, name: &str, b: &[u8]) -> i64 { self.put(u, &format!("/api/new?parent={parent}&name={name}"), b).ok()["id"].as_i64().unwrap() }
    fn folder(&self, u: &User, parent: i64, name: &str) -> i64 { self.post(u, "/api/folder", json!({ "parent": parent, "name": name })).ok()["id"].as_i64().unwrap() }
    fn names(&self, u: &User, folder: i64) -> Vec<String> { let mut n: Vec<String> = self.get(u, &format!("/api/folder/{folder}")).ok()["items"].as_array().unwrap().iter().map(|i| i["name"].as_str().unwrap().into()).collect(); n.sort(); n }
    fn used(&self, u: &User) -> i64 { self.get(u, "/api/me").ok()["used"].as_i64().unwrap() }
    fn drive(&self, key: &Value, args: &[&str], path: &str) -> (String, Vec<u8>) {
        let out = Command::new("curl").args(["-sS", "--digest", "-w", "\n%{http_code}", "-u", &format!("{}:{}", key["username"].as_str().unwrap(), key["password"].as_str().unwrap())]).args(args).arg(format!("http://127.0.0.1:{}{path}", self.port)).output().unwrap();
        let at = out.stdout.iter().rposition(|b| *b == b'\n').unwrap_or_else(|| panic!("{}", String::from_utf8_lossy(&out.stderr)));
        (String::from_utf8_lossy(&out.stdout[at + 1..]).into(), out.stdout[..at].to_vec())
    }
}
fn said(s: &mut impl BufRead) -> Said {
    let (mut head, mut line) = (String::new(), String::new());
    loop { line.clear(); if s.read_line(&mut line).unwrap() == 0 || line == "\r\n" { break } head += &line.replace('\r', "") }
    let status = head.split(' ').nth(1).unwrap_or_else(|| panic!("no answer: {head}")).parse().unwrap();
    let length = head.lines().find_map(|l| l.strip_prefix("Content-Length: ")).map_or(0, |n| n.parse().unwrap());
    let mut body = vec![0; length];
    s.read_exact(&mut body).unwrap();
    Said { status, head, body }
}

#[test]
fn keeps_plain_files() {
    let (b, u) = start(&[("leyla", 50 * MB)]);
    let u = &u[0];
    let trips = b.folder(u, 0, "Trips");
    let id = b.add(u, trips, "G%C9%99d%C9%99b%C9%99y.txt", b"Hello, hills");
    assert_eq!(fs::read(b.files().join("leyla/Trips/Gədəbəy.txt")).unwrap(), b"Hello, hills", "a plain file with its real name");
    let got = b.get(u, &format!("/api/items/{id}/content?save=1"));
    assert_eq!((got.status, got.body.as_slice()), (200, &b"Hello, hills"[..]));
    assert!(got.header("content-disposition").unwrap().starts_with("attachment; filename*=UTF-8''G%C9%99d"));
    let part = b.send("GET", &format!("/api/items/{id}/content"), &format!("Cookie: {}\r\nRange: bytes=7-\r\n", u.cookie), b"");
    assert_eq!((part.status, part.body.as_slice()), (206, &b"hills"[..]));
    // the same name again: it asks, keeps both, or replaces
    b.put(u, &format!("/api/new?parent={trips}&name=G%C9%99d%C9%99b%C9%99y.txt"), b"x").no(409, "exists");
    assert_eq!(b.put(u, &format!("/api/new?parent={trips}&name=g%C9%99d%C9%99b%C9%99y.txt&choice=both"), b"x").ok()["name"], "gədəbəy (2).txt");
    assert_eq!(b.put(u, &format!("/api/new?parent={trips}&name=G%C9%99d%C9%99b%C9%99y.txt&choice=replace"), b"New words").ok()["id"], id);
    let old = b.get(u, &format!("/api/items/{id}/versions")).ok();
    assert_eq!(b.get(u, &format!("/api/items/{id}/versions/{}", old[0]["id"])).body, b"Hello, hills");
    b.post(u, &format!("/api/items/{id}/versions/{}", old[0]["id"]), json!({})).ok();
    assert_eq!(fs::read(b.files().join("leyla/Trips/Gədəbəy.txt")).unwrap(), b"Hello, hills");
    // somebody else saved meanwhile
    b.put(u, &format!("/api/items/{id}/content?was=5"), b"y").no(409, "changed");
    // what somebody does on the disk shows as soon as the folder opens
    fs::write(b.files().join("leyla/Trips/from disk.md"), "#").unwrap();
    fs::remove_file(b.files().join("leyla/Trips/gədəbəy (2).txt")).unwrap();
    symlink("/etc/passwd", b.files().join("leyla/Trips/link.txt")).unwrap();
    assert_eq!(b.names(u, trips), ["Gədəbəy.txt", "from disk.md"], "and a link leads nowhere");
    // packed into one file
    let zip = b.get(u, &format!("/api/zip?ids={trips}"));
    assert!(zip.status == 200 && zip.body.starts_with(b"PK") && zip.body.windows(12).any(|w| w == b"Hello, hills"));
    assert_eq!(b.get(u, "/api/search?q=G%C6%8FD%C6%8F").ok()[0]["way"], "Trips");
}

#[test]
fn moves_and_throws_away() {
    let (b, u) = start(&[("leyla", 50 * MB)]);
    let u = &u[0];
    let (a, c) = (b.folder(u, 0, "A"), b.folder(u, 0, "C"));
    let inner = b.folder(u, a, "Inner");
    let f = b.add(u, inner, "f.txt", b"1234");
    let act = |v: Value| b.post(u, "/api/items", v);
    act(json!({ "do": "move", "ids": [a], "to": inner })).no(400, "invalid");
    act(json!({ "do": "move", "ids": [inner], "to": c })).ok();
    act(json!({ "do": "rename", "id": f, "name": "../up.txt" })).no(400, "invalid");
    act(json!({ "do": "rename", "id": f, "name": "g.txt" })).ok();
    assert_eq!(fs::read(b.files().join("leyla/C/Inner/g.txt")).unwrap(), b"1234");
    act(json!({ "do": "copy", "ids": [inner], "to": 0 })).ok();
    act(json!({ "do": "copy", "ids": [inner], "to": inner })).no(400, "invalid");
    assert_eq!(fs::read(b.files().join("leyla/Inner/g.txt")).unwrap(), b"1234");
    assert_eq!(b.used(u), 8);
    // what goes into the trash by itself before its folder comes back by itself too
    act(json!({ "do": "trash", "ids": [f] })).ok();
    act(json!({ "do": "trash", "ids": [c] })).ok();
    assert_eq!((b.names(u, 0), b.used(u)), (vec!["A".to_string(), "Inner".into()], 8), "the trash counts");
    assert!(!b.files().join("leyla/C").exists());
    assert_eq!(b.get(u, "/api/trash").ok().as_array().unwrap().len(), 2);
    b.get(u, &format!("/api/folder/{c}")).no(404, "missing");
    act(json!({ "do": "restore", "ids": [f] })).ok();
    assert_eq!(fs::read(b.files().join("leyla/g.txt")).unwrap(), b"1234", "its folder is gone, so it is at the top");
    act(json!({ "do": "restore", "ids": [c] })).ok();
    assert_eq!(b.names(u, c), ["Inner"]);
    act(json!({ "do": "delete", "ids": [c] })).no(404, "missing");
    act(json!({ "do": "trash", "ids": [c, f] })).ok();
    act(json!({ "do": "empty" })).ok();
    assert_eq!((b.used(u), fs::read_dir(b.files().join(".bulud/trash")).unwrap().count()), (4, 0));
    // a folder and what lies in it, chosen together, as the filter allows
    let (d, e) = (b.folder(u, 0, "D"), b.folder(u, 0, "E"));
    let g = b.folder(u, d, "Deep");
    let h = b.add(u, g, "h.txt", b"1");
    let mut all: Vec<i64> = b.get(u, "/api/folder/0/under").ok().as_array().unwrap().iter().map(|i| i["id"].as_i64().unwrap()).collect();
    all.retain(|i| [g, h].contains(i));
    assert_eq!(all.len(), 2);
    assert_eq!(b.get(u, &format!("/api/folder/{d}/under")).ok().as_array().unwrap().len(), 1);
    assert_eq!(act(json!({ "do": "move", "ids": [h, d, g], "to": e })).ok()["ids"], json!([d]));
    assert!(b.files().join("leyla/E/D/Deep/h.txt").exists());
    assert_eq!(act(json!({ "do": "trash", "ids": [d, h] })).ok()["ids"], json!([d]));
    act(json!({ "do": "restore", "ids": [d] })).ok();
    assert_eq!(b.get(u, &format!("/api/folder/{e}/under")).ok().as_array().unwrap().len(), 2);
    act(json!({ "do": "star", "ids": [a], "on": true })).ok();
    assert_eq!(b.get(u, "/api/starred").ok()[0]["name"], "A");
}

#[test]
fn holds_the_limit() {
    let (b, u) = start(&[("leyla", 100 * MB)]);
    let u = &u[0];
    b.ask(json!({ "do": "limit", "id": u.id, "most": 1 })).unwrap_err();
    let big = vec![7u8; 30_000_000];
    let f = b.add(u, 0, "a.bin", &big);
    b.add(u, 0, "b.bin", &big);
    // a new version keeps the old one, as long as there is room
    b.put(u, &format!("/api/items/{f}/content"), &big).ok();
    assert_eq!(b.used(u), 90 * MB);
    // for more, the old version goes first
    b.add(u, 0, "c.bin", &big);
    assert_eq!((b.used(u), b.get(u, &format!("/api/items/{f}/versions")).ok()), (90 * MB, json!([])));
    b.put(u, "/api/new?parent=0&name=d.bin", &big).no(507, "full");
    b.post(u, "/api/uploads", json!({ "parent": 0, "name": "d.bin", "size": 11 * MB })).no(507, "full");
    b.post(u, "/api/items", json!({ "do": "copy", "ids": [f], "to": 0 })).no(507, "full");
    b.ask(json!({ "do": "limit", "id": u.id, "most": 200 * MB })).unwrap();
    b.put(u, "/api/new?parent=0&name=d.bin", &big).ok();
    let said = b.ask(json!({ "do": "look" })).unwrap();
    assert_eq!((&said["now"]["people"][0]["used"], &said["now"]["people"][0]["most"]), (&json!(120 * MB), &json!(200 * MB)));
    assert!(fs::read_dir(b.files().join(".bulud/parts")).unwrap().next().is_none(), "nothing is left behind");
}

#[test]
fn takes_large_files_in_parts() {
    let (b, u) = start(&[("leyla", 100 * MB)]);
    let u = &u[0];
    let all: Vec<u8> = (0..20_000_000u32).map(|i| (i % 251) as u8).collect();
    let ask = json!({ "parent": 0, "name": "film.mp4", "size": all.len(), "changed": 1_700_000_000_123i64 });
    let id = b.post(u, "/api/uploads", ask.clone()).ok()["id"].as_i64().unwrap();
    assert_eq!(b.put(u, &format!("/api/uploads/{id}?at=0"), &all[..8_000_000]).ok()["have"], 8_000_000);
    // the connection breaks in the middle of a part
    let mut s = TcpStream::connect(("127.0.0.1", b.port)).unwrap();
    s.write_all(format!("PUT /api/uploads/{id}?at=8000000 HTTP/1.1\r\nX-Bulud: 1\r\nCookie: {}\r\nContent-Length: 8000000\r\n\r\n", u.cookie).as_bytes()).unwrap();
    s.write_all(&all[8_000_000..11_000_000]).unwrap();
    drop(s);
    std::thread::sleep(Duration::from_millis(300));
    b.put(u, &format!("/api/uploads/{id}?at=19000000"), &all[19_000_000..]).no(409, "gap");
    // the page was closed, and somebody takes the same file again
    let again = b.post(u, "/api/uploads", ask).ok();
    let have = again["have"].as_u64().unwrap() as usize;
    assert!(again["id"] == id && have > 8_000_000 && have <= 11_000_000, "{again}");
    let done = b.put(u, &format!("/api/uploads/{id}?at={have}"), &all[have..]).ok();
    assert_eq!(done["item"]["changed"], 1_700_000_000_123i64);
    assert!(fs::read(b.files().join("leyla/film.mp4")).unwrap() == all, "every byte");
    assert_eq!(b.get(u, "/api/photos").ok()[0]["name"], "film.mp4");
    assert!(b.add(u, 0, "empty.txt", b"") > 0);
}

#[test]
fn shares_with_others() {
    let (b, u) = start(&[("leyla", 50 * MB), ("kamran", 50 * MB), ("aysel", 50 * MB)]);
    let [l, k, a] = &u[..] else { panic!() };
    let trip = b.folder(l, 0, "Trip");
    let inner = b.folder(l, trip, "Inner");
    let f = b.add(l, inner, "f.txt", b"ours");
    let secret = b.add(l, 0, "secret.txt", b"mine");
    for path in [format!("/api/items/{f}/content"), format!("/api/folder/{trip}"), format!("/api/items/{f}/versions"), format!("/api/small/{f}"), format!("/api/zip?ids={f}"), format!("/api/items/{f}")] { b.get(k, &path).no(404, "missing") }
    b.post(k, "/api/items", json!({ "do": "trash", "ids": [f] })).no(404, "missing");
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "give", "person": k.id, "change": false })).ok();
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "give", "person": a.id, "change": true })).ok();
    assert_eq!(b.get(k, "/api/shared").ok()[0]["owner"]["username"], "leyla");
    let seen = b.get(k, &format!("/api/folder/{inner}")).ok();
    assert_eq!((&seen["change"], seen["path"].as_array().unwrap().len()), (&json!(false), 2));
    assert_eq!(b.get(k, &format!("/api/items/{f}/content")).body, b"ours");
    b.get(k, &format!("/api/items/{secret}")).no(404, "missing");
    b.put(k, &format!("/api/items/{f}/content"), b"theirs").no(403, "denied");
    b.put(k, &format!("/api/new?parent={trip}&name=x.txt"), b"x").no(403, "denied");
    b.post(k, &format!("/api/items/{trip}/sharing"), json!({ "do": "give", "person": a.id, "change": true })).no(403, "denied");
    // who may change saves into the space of the owner
    b.put(a, &format!("/api/items/{f}/content"), b"by Aysel").ok();
    b.add(a, trip, "new.txt", b"12345");
    assert_eq!((b.used(a), fs::read(b.files().join("leyla/Trip/new.txt")).unwrap().len()), (0, 5));
    assert_eq!(b.get(l, &format!("/api/items/{f}/versions")).ok()[0]["username"], "aysel");
    b.post(a, "/api/items", json!({ "do": "move", "ids": [f], "to": 0 })).no(400, "invalid");
    b.post(a, "/api/items", json!({ "do": "delete", "ids": [f] })).no(403, "denied");
    b.post(k, "/api/items", json!({ "do": "copy", "ids": [inner], "to": 0 })).ok();
    assert_eq!(fs::read(b.files().join("kamran/Inner/f.txt")).unwrap(), b"by Aysel");
    assert_eq!(b.get(k, "/api/search?q=f.txt").ok().as_array().unwrap().len(), 2);
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "take", "person": k.id })).ok();
    b.get(k, &format!("/api/items/{f}/content")).no(404, "missing");
}

#[test]
fn gives_links_to_anybody() {
    let (b, u) = start(&[("leyla", 50 * MB)]);
    let u = &u[0];
    let (trip, other) = (b.folder(u, 0, "Trip"), b.add(u, 0, "other.txt", b"no"));
    let f = b.add(u, trip, "page.html", b"<script>alert(1)</script>");
    let link = b.post(u, &format!("/api/items/{trip}/sharing"), json!({ "do": "link", "days": 7, "password": "dunes" })).ok()["link"].clone();
    let t = link["token"].as_str().unwrap().to_string();
    let look = |path: &str| b.send("GET", &format!("/api/s/{path}"), "", b"");
    assert_eq!(look(&t).ok(), json!({ "locked": true }));
    look(&format!("{t}/folder/{trip}")).no(403, "denied");
    b.send("POST", &format!("/api/s/{t}"), "", br#"{"password":"no"}"#).no(403, "wrong-link");
    let key = b.send("POST", &format!("/api/s/{t}"), "", br#"{"password":"dunes"}"#).ok()["key"].as_str().unwrap().to_string();
    assert_eq!(look(&format!("{t}?key={key}")).ok()["by"], "leyla");
    assert_eq!(look(&format!("{t}/folder/{trip}?key={key}")).ok()["items"][0]["name"], "page.html");
    look(&format!("{t}/content/{other}?key={key}")).no(404, "missing");
    let page = look(&format!("{t}/content/{f}?key={key}"));
    assert!(page.header("content-type").unwrap().starts_with("text/plain") && page.header("content-security-policy").unwrap().starts_with("sandbox"), "a page of somebody never runs here");
    assert!(look(&format!("{t}/zip?key={key}")).body.starts_with(b"PK"));
    b.post(u, &format!("/api/items/{trip}/sharing"), json!({ "do": "link", "days": 0, "password": "" })).ok();
    assert_eq!(look(&t).ok()["name"], "Trip");
    b.ask(json!({ "do": "turn", "id": u.id, "on": false })).unwrap();
    look(&t).no(404, "used");
    b.ask(json!({ "do": "turn", "id": u.id, "on": true })).unwrap();
    assert_eq!(look(&t).ok()["name"], "Trip");
}

#[test]
fn looks_after_accounts() {
    let (b, u) = start(&[("leyla", 50 * MB)]);
    let u = &u[0];
    b.add(u, 0, "a.txt", b"a");
    for bad in ["Leyla", "x", "../etc", "a b"] { b.ask(json!({ "do": "create", "username": bad, "most": 50 * MB })).unwrap_err(); }
    let login = |name: &str, word: &str| b.send("POST", "/api/login", "", json!({ "username": name, "password": word }).to_string().as_bytes());
    login("leyla", "wrong").no(403, "wrong");
    login("nobody", "wrong").no(403, "wrong");
    assert_eq!(login(" LEYLA ", "leyla-secret").status, 200);
    // the link works once
    let new = b.ask(json!({ "do": "create", "username": "nigar", "name": "Nigar", "most": 50 * MB })).unwrap()["new"].clone();
    let at = format!("/api/start/{}", new["link"].as_str().unwrap());
    assert_eq!(b.send("GET", &at, "", b"").ok()["username"], "nigar");
    b.send("POST", &at, "", br#"{"password":"short"}"#).no(400, "invalid");
    assert_eq!(b.send("POST", &at, "", br#"{"password":"long enough"}"#).status, 200);
    b.send("POST", &at, "", br#"{"password":"long enough"}"#).no(404, "used");
    // a first password has to go at once
    let word = b.ask(json!({ "do": "word", "id": new["id"] })).unwrap()["new"]["word"].as_str().unwrap().to_string();
    login("nigar", "long enough").no(403, "wrong");
    let n = User { id: 0, cookie: login("nigar", &word).header("set-cookie").unwrap().split(';').next().unwrap().into() };
    b.post(&n, "/api/folder", json!({ "parent": 0, "name": "x" })).no(403, "must");
    b.post(&n, "/api/me/password", json!({ "old": word, "new": "my own words" })).ok();
    b.post(&n, "/api/folder", json!({ "parent": 0, "name": "x" })).ok();
    let me = b.post(&n, "/api/me", json!({ "name": "Nigar", "surname": "Aliyeva" })).ok();
    assert_eq!((&me["surname"], &me["username"]), (&json!("Aliyeva"), &json!("nigar")));
    assert_eq!(b.put(&n, "/api/me/photo", b"\xff\xd8\xffphoto").status, 200);
    let seen = b.ask(json!({ "do": "state" })).unwrap();
    assert!(!seen.to_string().contains("Aliyeva") && !seen.to_string().contains("photo"), "Pi Remote sees only usernames");
    // deactivated: out at once, and the files stay
    b.ask(json!({ "do": "turn", "id": u.id, "on": false })).unwrap();
    b.get(u, "/api/me").no(401, "out");
    login("leyla", "leyla-secret").no(403, "off");
    assert!(b.files().join("leyla/a.txt").is_file());
    b.ask(json!({ "do": "turn", "id": u.id, "on": true })).unwrap();
    assert_eq!(login("leyla", "leyla-secret").status, 200);
    b.ask(json!({ "do": "remove", "id": u.id })).unwrap();
    assert!(!b.files().join("leyla").exists());
    login("leyla", "leyla-secret").no(403, "wrong");
}

#[test]
fn works_as_a_drive() {
    let (b, u) = start(&[("leyla", 50 * MB), ("kamran", 50 * MB)]);
    let key = b.post(&u[0], "/api/drives", json!({ "label": "MacBook" })).ok();
    let d = |args: &[&str], path: &str| b.drive(&key, args, path);
    assert_eq!(b.send("PROPFIND", "/dav/", "", b"").status, 401);
    assert_eq!(b.drive(&json!({ "username": "leyla", "password": "leyla-secret" }), &["-X", "PROPFIND"], "/dav/").0, "401", "only with the password of the drive");
    assert_eq!(d(&["-X", "MKCOL"], "/dav/My%20work").0, "201");
    fs::write(b.room.join("up"), vec![b'x'; 300_000]).unwrap();
    let up = b.room.join("up").display().to_string();
    assert_eq!(d(&["-T", &up], "/dav/My%20work/report.docx").0, "201");
    // Finder doesn't say how long it is
    assert_eq!(d(&["-T", &up, "-H", "Transfer-Encoding: chunked"], "/dav/My%20work/chunks.bin").0, "201");
    assert_eq!(fs::read(b.files().join("leyla/My work/chunks.bin")).unwrap().len(), 300_000);
    let (code, list) = d(&["-X", "PROPFIND", "-H", "Depth: 1"], "/dav/My%20work/");
    let list = String::from_utf8(list).unwrap();
    assert!(code == "207" && list.contains("<D:href>/dav/My%20work/report.docx</D:href>") && list.contains("<D:getcontentlength>300000<") && list.contains("quota-available-bytes"), "{list}");
    // a program saves beside the file and puts it over the old one
    let (_, before) = d(&["-X", "PROPFIND", "-H", "Depth: 0"], "/dav/My%20work/report.docx");
    let id = b.get(&u[0], "/api/search?q=report").ok()[0]["id"].as_i64().unwrap();
    fs::write(b.room.join("up"), b"newer").unwrap();
    assert_eq!(d(&["-T", &up], "/dav/My%20work/save.tmp").0, "201");
    let to = format!("Destination: http://127.0.0.1:{}/dav/My%20work/report.docx", b.port);
    assert_eq!(d(&["-X", "MOVE", "-H", &to, "-H", "Overwrite: F"], "/dav/My%20work/save.tmp").0, "412");
    assert_eq!(d(&["-X", "MOVE", "-H", &to], "/dav/My%20work/save.tmp").0, "204");
    assert_eq!((d(&[], "/dav/My%20work/report.docx").1, b.get(&u[0], &format!("/api/items/{id}/versions")).ok().as_array().unwrap().len()), (b"newer".to_vec(), 1), "the same file, with its earlier version");
    assert!(!before.is_empty());
    let copy = "Destination: /dav/copy.docx".to_string();
    assert_eq!(d(&["-X", "COPY", "-H", &copy], "/dav/My%20work/report.docx").0, "201");
    assert_eq!(fs::read(b.files().join("leyla/copy.docx")).unwrap(), b"newer");
    assert_eq!(d(&["-X", "LOCK"], "/dav/copy.docx").0, "200");
    assert_eq!(d(&["-X", "DELETE"], "/dav/copy.docx").0, "204");
    assert_eq!(b.get(&u[0], "/api/trash").ok()[0]["name"], "copy.docx", "it can come back");
    assert_eq!(d(&[], "/dav/../../data/bulud.db").0, "404");
    assert_eq!(d(&["--path-as-is"], "/dav/../kamran/").0, "404");
    for bad in ["/dav/%2e%2e/kamran/", "/dav/%2Fetc%2Fpasswd", "/dav/x%00y"] { assert_eq!(d(&["--path-as-is"], bad).0, "404", "{bad}") }
    b.send("DELETE", &format!("/api/drives/{}", key["id"]), &format!("Cookie: {}\r\n", u[0].cookie), b"").ok();
    assert_eq!(d(&["-X", "PROPFIND"], "/dav/").0, "401");
}

#[test]
fn lets_nobody_in() {
    let (b, u) = start(&[("leyla", 50 * MB)]);
    for path in ["/api/me", "/api/home", "/api/folder/0", "/api/people", "/api/photo/1", "/api/zip?ids=1"] { b.send("GET", path, "", b"").no(401, "out") }
    assert_eq!(b.raw(format!("POST /api/folder HTTP/1.1\r\nCookie: {}\r\nContent-Length: 2\r\n\r\n{{}}", u[0].cookie).as_bytes()).status, 403, "a page from elsewhere");
    for path in ["/a/../../etc/passwd", "/../data/bulud.db", "/settings.json", "/a/x/app.js"] { assert_eq!(b.send("GET", path, "", b"").status, 404, "{path}") }
    let page = b.send("GET", "/folder/3", "", b"");
    assert!(page.status == 200 && page.header("content-security-policy").unwrap().contains("script-src 'self' 'wasm-unsafe-eval';"));
    assert_eq!(b.send("GET", "/", &format!("If-None-Match: {}\r\n", page.header("etag").unwrap()), b"").status, 304);
    assert_eq!(b.raw(b"GET / HTTP/1.1\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n").status, 400);
    b.ask(json!({ "do": "nonsense" })).unwrap_err();
}

#[test]
fn remembers_after_a_restart() {
    let (mut b, u) = start(&[("leyla", 50 * MB)]);
    b.add(&u[0], 0, "a.txt", b"a");
    let _ = b.child.kill();
    let _ = b.child.wait();
    fs::create_dir(b.files().join("leyla/Deep")).unwrap();
    fs::write(b.files().join("leyla/Deep/found.txt"), "x").unwrap();
    let room = std::mem::take(&mut b.room);
    drop(b);
    let b = start_in(room);
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(b.get(&u[0], "/api/search?q=found").ok()[0]["way"], "Deep", "it finds what came while it was off");
    assert_eq!(b.names(&u[0], 0), ["Deep", "a.txt"]);
}

#[test]
fn remembers_what_happened() {
    let (b, u) = start(&[("leyla", 50 * MB), ("kamran", 50 * MB), ("aysel", 50 * MB)]);
    let [l, k, a] = &u[..] else { panic!() };
    let said = |u: &User, q: &str| -> Vec<String> { b.get(u, &format!("/api/activity{q}")).ok()["acts"].as_array().unwrap().iter().map(|a| format!("{} {} {} {}{}", a["who"]["username"].as_str().unwrap_or("?"), a["what"].as_str().unwrap(), a["name"].as_str().unwrap(), a["many"], a["more"].as_str().filter(|m| !m.is_empty()).map(|m| format!(" {m}")).unwrap_or_default())).collect() };
    let act = |u: &User, j: Value| b.post(u, "/api/items", j);
    let trip = b.folder(l, 0, "Trip");
    let files: Vec<i64> = (0..5).map(|n| b.add(l, trip, &format!("{n}.txt"), b"x")).collect();
    let own = b.add(l, 0, "own.txt", b"x");
    b.put(l, &format!("/api/items/{own}/content"), b"y").ok();
    assert_eq!(said(l, ""), ["leyla add own.txt 1", "leyla add 4.txt 5", "leyla folder Trip 1"], "many files in a row are one line, and saving a new file is none");
    act(l, json!({ "do": "rename", "id": own, "name": "b.txt" })).ok();
    act(l, json!({ "do": "rename", "id": own, "name": "c.txt" })).ok();
    act(l, json!({ "do": "move", "ids": [own], "to": trip })).ok();
    assert_eq!(said(l, "")[..2], ["leyla move c.txt 1 Trip", "leyla rename c.txt 1 own.txt"]);
    // others see what happens since something is shared, and nothing of the rest
    assert!(said(k, "").is_empty() && b.get(k, "/api/me").ok()["news"] == 0);
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "give", "person": k.id, "change": true })).ok();
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "give", "person": a.id, "change": false })).ok();
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "link", "days": 1 })).ok();
    b.add(l, 0, "secret.txt", b"x");
    assert_eq!((said(k, ""), b.get(k, "/api/me").ok()["news"].as_i64()), (vec!["leyla share Trip 1".to_string()], Some(1)));
    b.post(k, "/api/me/looked", json!({})).ok();
    b.put(k, &format!("/api/items/{}/content", files[0]), b"by Kamran").ok();
    act(k, json!({ "do": "trash", "ids": [files[1], files[2]] })).ok();
    assert_eq!((b.get(k, "/api/me").ok()["news"].as_i64(), b.get(l, "/api/me").ok()["news"].as_i64()), (Some(0), Some(2)));
    assert_eq!(said(a, ""), ["kamran trash 2.txt 2", "kamran change 0.txt 1", "leyla share Trip 1"]);
    assert_eq!(said(l, "?others=1"), ["kamran trash 2.txt 2", "kamran change 0.txt 1"]);
    let first = b.get(l, "/api/activity").ok()["acts"][0]["made"].as_i64().unwrap();
    assert_eq!(said(l, &format!("?before={first}"))[0], said(l, "")[1]);
    act(l, json!({ "do": "empty" })).ok();
    assert_eq!(said(l, "")[0], "leyla delete 1.txt 2".replace("1.txt", said(l, "")[0].split(' ').nth(2).unwrap()));
    b.post(l, &format!("/api/items/{trip}/sharing"), json!({ "do": "take", "person": a.id })).ok();
    assert!(said(a, "").is_empty());
}

#[test]
fn makes_small_pictures() {
    let (b, u) = start(&[("leyla", 50 * MB)]);
    let im = image::RgbImage::from_fn(2400, 1600, |x, y| image::Rgb([(x / 10) as u8, (y / 7) as u8, 90]));
    let mut jpg = vec![];
    im.write_to(&mut std::io::Cursor::new(&mut jpg), image::ImageFormat::Jpeg).unwrap();
    let id = b.add(&u[0], 0, "photo.jpg", &jpg);
    let small = b.get(&u[0], &format!("/api/small/{id}"));
    let im = image::load_from_memory(&small.body).unwrap();
    assert_eq!((im.width(), im.height()), (400, 267));
    // the picture on the first page is for its owner only
    assert!(b.get(&u[0], "/api/me").ok()["back"].is_null());
    b.post(&u[0], "/api/me/back?x=1", json!({})).ok();
    assert!(b.get(&u[0], "/api/me").ok()["back"].is_null(), "there is nothing to move");
    b.put(&u[0], "/api/me/back?x=20&y=300&dark=1", &small.body).ok();
    let back = b.get(&u[0], "/api/me").ok()["back"].clone();
    assert_eq!((&back["x"], &back["y"], &back["dark"]), (&json!(20), &json!(100), &json!(true)));
    assert_eq!(b.get(&u[0], "/api/back").body, small.body);
    assert_eq!(b.post(&u[0], "/api/me/back?x=70&y=30", json!({})).ok()["back"]["made"], back["made"]);
    b.put(&u[0], "/api/me/back", b"<svg>").no(400, "invalid");
    assert!(b.send("DELETE", "/api/me/back", &format!("Cookie: {}\r\n", u[0].cookie), b"").ok()["back"].is_null());
    b.get(&u[0], "/api/back").no(404, "missing");
    // the browser brings its own
    let other = b.add(&u[0], 0, "photo.heic", b"not for us");
    b.get(&u[0], &format!("/api/small/{other}")).no(404, "missing");
    b.put(&u[0], &format!("/api/small/{other}"), &small.body).ok();
    assert_eq!(b.get(&u[0], &format!("/api/small/{other}")).body, small.body);
    b.put(&u[0], &format!("/api/small/{other}"), b"<script>").no(400, "invalid");
    b.put(&u[0], &format!("/api/small/{other}?was=5"), &small.body).no(409, "changed");
    let broken = b.add(&u[0], 0, "broken.png", b"\x89PNG....");
    b.get(&u[0], &format!("/api/small/{broken}")).no(404, "missing");
}

#[test]
fn several_know_the_same() {
    let (a, u) = start(&[("leyla", 50 * MB), ("orxan", 50 * MB)]);
    let (b, c) = (a.another(), a.another());
    let all = [&a, &b, &c];
    let u0 = &u[0];
    let id = a.add(u0, 0, "one.txt", b"One");
    b.post(u0, "/api/items", json!({ "do": "star", "ids": [id], "on": true })).ok();
    for x in all { assert_eq!((x.names(u0, 0), x.get(u0, "/api/starred").ok().as_array().unwrap().len()), (vec!["one.txt".to_string()], 1)) }
    // what somebody changes in the window counts for all
    a.ask(json!({ "do": "limit", "id": u0.id, "most": 20 * MB })).unwrap();
    for x in all { assert_eq!(x.get(u0, "/api/me").ok()["most"], 20 * MB) }
    a.ask(json!({ "do": "turn", "id": u[1].id, "on": false })).unwrap();
    for x in all { assert_eq!(x.get(&u[1], "/api/me").status, 401) }
    // also another folder, and nobody forgets what was in it
    let new = a.room.join("home/Other");
    a.ask(json!({ "do": "folder", "folder": new })).unwrap_err();
    fs::rename(a.files(), &new).unwrap();
    a.ask(json!({ "do": "folder", "folder": new })).unwrap();
    for (n, x) in all.iter().enumerate() {
        assert_eq!(x.get(u0, &format!("/api/items/{id}/content")).body, b"One");
        x.add(u0, 0, &format!("new {n}.txt").replace(' ', "%20"), b"x");
        assert!(new.join(format!("leyla/new {n}.txt")).exists());
    }
    for x in all { assert_eq!((x.names(u0, 0).len(), x.get(u0, "/api/starred").ok().as_array().unwrap().len()), (4, 1)) }
    assert!(!a.files().exists());
    // a drive signs in once, whichever one it comes to next
    let key = a.post(u0, "/api/drives", json!({ "label": "Mac" })).ok();
    let (name, word) = (key["username"].as_str().unwrap(), key["password"].as_str().unwrap());
    let asks = a.send("PROPFIND", "/dav/", "Depth: 0\r\n", b"");
    let nonce = asks.header("www-authenticate").unwrap().split("nonce=\"").nth(1).unwrap().split('"').next().unwrap();
    let md5 = |text: String| { use md5::{Digest, Md5}; Md5::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>() };
    let says = md5(format!("{}:{nonce}:00000001:abc:auth:{}", md5(format!("{name}:Bulud:{word}")), md5("PROPFIND:/dav/".into())));
    let signs = format!("Depth: 0\r\nAuthorization: Digest username=\"{name}\", realm=\"Bulud\", nonce=\"{nonce}\", uri=\"/dav/\", qop=auth, nc=00000001, cnonce=\"abc\", response=\"{says}\"\r\n");
    for x in all { assert_eq!(x.send("PROPFIND", "/dav/", &signs, b"").status, 207) }
    // the window needs only one of them, whichever that is
    let data = a.room.join("data");
    let mut all = vec![b, c, a];
    while all.len() > 1 {
        let mut gone = all.remove(0);
        gone.child.kill().unwrap();
        gone.child.wait().unwrap();
        for _ in 0..3 { assert_eq!(all.last().unwrap().ask(json!({ "do": "look" })).unwrap()["now"]["people"].as_array().unwrap().len(), 2) }
    }
    let again = all[0].another();
    assert_eq!(again.names(u0, 0).len(), 4);
    let mut doors: Vec<String> = fs::read_dir(data.join("doors")).unwrap().map(|d| d.unwrap().file_name().into_string().unwrap()).collect();
    let mut ports = vec![all[0].port.to_string(), again.port.to_string()];
    doors.sort();
    ports.sort();
    assert_eq!(doors, ports, "what the others left behind is gone");
}

#[test]
fn several_work_at_once() {
    let (a, u) = start(&[("leyla", 12 * MB)]);
    let (b, c) = (a.another(), a.another());
    let (all, u) = ([&a, &b, &c], &u[0]);
    // the same name to all of them at once: each file stays, with a name of its own
    std::thread::scope(|s| for x in all { for n in 0..2 { s.spawn(move || for i in 0..10 { x.put(u, "/api/new?parent=0&name=same.txt&choice=both", format!("{}-{n}-{i}", x.port).as_bytes()).ok(); }); } });
    let names = a.names(u, 0);
    let mut inside: Vec<Vec<u8>> = names.iter().map(|n| fs::read(a.files().join("leyla").join(n)).unwrap()).collect();
    inside.sort();
    inside.dedup();
    assert_eq!((names.len(), inside.len(), fs::read_dir(a.files().join("leyla")).unwrap().count()), (60, 60, 60));
    // and nobody gets more room than there is
    let big = vec![7; 2 * MB as usize];
    let fit = AtomicU32::new(0);
    std::thread::scope(|s| for x in all { for n in 0..3 { let (big, fit) = (&big, &fit); s.spawn(move || match x.put(u, &format!("/api/new?parent=0&name=big-{}-{n}", x.port), big).status { 200 => { fit.fetch_add(1, Ordering::Relaxed); } s => assert_eq!(s, 507) }); } });
    assert_eq!(fit.into_inner(), 5);
    for x in all { assert!(x.used(u) <= 12 * MB && x.names(u, 0).len() == 65) }
    // a guess at one of them holds up those at the others
    let begun = Instant::now();
    std::thread::scope(|s| for x in all { s.spawn(move || x.send("POST", "/api/login", "", br#"{"username":"leyla","password":"wrong"}"#).no(403, "wrong")); });
    assert!(begun.elapsed() >= Duration::from_secs(3), "{:?}", begun.elapsed());
}

#[test]
fn several_take_one_upload() {
    let (a, u) = start(&[("leyla", 50 * MB)]);
    let (mut b, u) = (a.another(), &u[0]);
    let all: Vec<u8> = (0..6_000_000u32).map(|i| (i % 251) as u8).collect();
    let ask = json!({ "parent": 0, "name": "film.bin", "size": all.len() });
    let id = a.post(u, "/api/uploads", ask.clone()).ok()["id"].as_i64().unwrap();
    let begin = |x: &Bulud, at: usize| {
        let mut s = TcpStream::connect(("127.0.0.1", x.port)).unwrap();
        s.write_all(format!("PUT /api/uploads/{id}?at={at} HTTP/1.1\r\nX-Bulud: 1\r\nCookie: {}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", u.cookie, all.len() - at).as_bytes()).unwrap();
        s
    };
    let have = |x: &Bulud| x.get(u, &format!("/api/uploads/{id}")).ok()["have"].as_u64().unwrap() as usize;
    let until = |x: &Bulud, n: usize| { let begun = Instant::now(); while have(x) < n { assert!(begun.elapsed() < Duration::from_secs(20)); std::thread::sleep(Duration::from_millis(20)) } };
    // one instance stops in the middle, and another one goes on
    let mut first = begin(&b, 0);
    first.write_all(&all[..1_000_000]).unwrap();
    until(&a, 1_000_000);
    b.child.kill().unwrap();
    b.child.wait().unwrap();
    assert_eq!(a.post(u, "/api/uploads", ask).ok()["id"], id);
    // a connection that hangs at one of them can't spoil what goes on at the other
    let b = a.another();
    let mut hangs = begin(&b, 1_000_000);
    hangs.write_all(&all[1_000_000..2_000_000]).unwrap();
    until(&a, 2_000_000);
    assert_eq!(a.put(u, &format!("/api/uploads/{id}?at=2000000"), &all[2_000_000..4_000_000]).ok()["have"], 4_000_000);
    let _ = hangs.write_all(&vec![0; 3_000_000]);
    said(&mut BufReader::new(hangs)).no(409, "taken");
    let done = b.put(u, &format!("/api/uploads/{id}?at=4000000"), &all[4_000_000..]).ok();
    assert!(a.get(u, &format!("/api/items/{}/content", done["item"]["id"])).body == all);
    assert!(!fs::read_dir(a.room.join("data/turns")).unwrap().any(|f| f.unwrap().file_name().to_string_lossy().starts_with("upload-")));
}

/// Kilobytes that it has written itself. The program's code is not in it: how much of that counts as its own depends on
/// how many other tests run the same program right now.
#[cfg(target_os = "linux")]
fn kb(b: &Bulud) -> u64 {
    let all = fs::read_to_string(format!("/proc/{}/smaps_rollup", b.child.id())).unwrap();
    all.lines().find_map(|l| l.strip_prefix("Anonymous:")?.split_whitespace().next()?.parse().ok()).unwrap()
}
#[test]
fn gives_phones_what_they_need() {
    let (b, u) = start(&[("leyla", 50 * MB), ("emin", 50 * MB)]);
    let (l, e) = (&u[0], &u[1]);
    // anybody may ask who is there. The proof is only for whoever has the ticket already
    let hello = b.raw(b"GET /api/hello HTTP/1.1\r\nConnection: close\r\n\r\n").ok();
    assert_eq!((hello["set"].as_bool(), hello["id"].as_str().map(str::len), hello.get("proof")), (Some(true), Some(20), None));
    assert_eq!(hello["bulud"], env!("CARGO_PKG_VERSION"));
    // the QR code leads here, before anybody signs in
    let page = b.raw(b"GET /app HTTP/1.1\r\nConnection: close\r\n\r\n");
    assert_eq!((page.status, page.header("Content-Type")), (200, Some("text/html; charset=utf-8")));
    let sha = |text: &str| { use sha2::Digest; sha2::Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>() };
    let kept = sha(l.cookie.strip_prefix("bulud=").unwrap());
    let ask = |session: &str| b.raw(format!("GET /api/hello?session={session}&nonce=0123456789abcdef HTTP/1.1\r\nConnection: close\r\n\r\n").as_bytes()).ok();
    assert_eq!(ask(&kept[..16])["proof"], sha(&format!("0123456789abcdef:{kept}")));
    assert!(ask("0000000000000000")["proof"].is_null());
    assert_eq!(ask(&kept[..16])["id"], hello["id"], "it stays the same");

    // everything in one list, and nothing at all while it is the same
    let trips = b.folder(l, 0, "Trips");
    let a = b.add(l, trips, "a.txt", b"one");
    b.add(l, 0, "top.txt", b"top");
    b.add(l, 0, ".hidden", b"no");
    let all = |tag: &str, more: &str| b.send("GET", &format!("/api/all{more}"), &format!("Cookie: {}\r\nIf-None-Match: {tag}\r\n", l.cookie), b"");
    let names = |s: &Said| { let mut n: Vec<String> = s.json().as_array().unwrap().iter().map(|i| format!("{}/{}", i["parent"], i["name"].as_str().unwrap())).collect(); n.sort(); n };
    let first = all("-", "");
    assert_eq!(names(&first), ["0/Trips".to_string(), "0/top.txt".into(), format!("{trips}/a.txt")]);
    let mut tag = first.header("etag").unwrap().to_string();
    let same = all(&tag, "");
    assert_eq!((same.status, same.body.len()), (304, 0));
    let mut differs = |what: &str| { let s = all(&tag, ""); assert_eq!(s.status, 200, "{what}"); tag = s.header("etag").unwrap().into(); assert_eq!(all(&tag, "").status, 304, "{what}"); };
    b.post(l, "/api/items", json!({ "do": "rename", "id": a, "name": "b.txt" })).ok();
    differs("a new name");
    b.post(l, "/api/items", json!({ "do": "rename", "id": a, "name": "a.txt" })).ok();
    differs("the old name again");
    b.post(l, "/api/items", json!({ "do": "move", "ids": [a], "to": 0 })).ok();
    differs("another folder");
    b.put(l, &format!("/api/items/{a}/content"), b"two").ok();
    differs("the same size, but new");
    b.post(l, "/api/items", json!({ "do": "trash", "ids": [a] })).ok();
    differs("in the trash");
    b.post(l, "/api/items", json!({ "do": "restore", "ids": [a] })).ok();
    differs("back again");
    // somebody put a file into a folder on the disk. It finds it once it looks there
    fs::write(b.files().join("leyla/Trips/disk.txt"), b"from the disk").unwrap();
    assert_eq!(all(&tag, "").status, 304);
    assert!(names(&all(&tag, "?look=1")).contains(&format!("{trips}/disk.txt")));
    assert_eq!(b.get(e, "/api/all").ok(), json!([]), "only what is one's own");

    // whether one may change what others share
    b.post(l, &format!("/api/items/{a}/sharing"), json!({ "do": "give", "person": e.id, "change": false })).ok();
    assert_eq!(b.get(e, "/api/shared").ok()[0]["change"], false);
    b.post(l, &format!("/api/items/{a}/sharing"), json!({ "do": "give", "person": e.id, "change": true })).ok();
    let shared = b.get(e, "/api/shared").ok()[0].clone();
    assert_eq!(shared["change"], true);

    // a new version in parts, also of a file that was shared without its folder, and only if nobody was quicker
    let whole = vec![7u8; 3_000_000];
    let id = b.post(e, "/api/uploads", json!({ "item": a, "was": shared["changed"], "size": whole.len() })).ok()["id"].as_i64().unwrap();
    assert_eq!(b.put(e, &format!("/api/uploads/{id}?at=0"), &whole[..1_000_000]).ok()["have"], 1_000_000);
    let done = b.put(e, &format!("/api/uploads/{id}?at=1000000"), &whole[1_000_000..]).ok()["item"].clone();
    assert_eq!((done["id"].as_i64(), done["size"].as_i64()), (Some(a), Some(3_000_000)));
    b.post(e, "/api/uploads", json!({ "item": a, "was": shared["changed"], "size": 5 })).no(409, "changed");
    b.post(e, "/api/uploads", json!({ "item": trips, "size": 5 })).no(404, "missing");

    // one earlier version goes, and only its owner may say so
    let versions = b.get(l, &format!("/api/items/{a}/versions")).ok();
    let v = versions[0]["id"].as_i64().unwrap();
    assert_eq!(b.send("DELETE", &format!("/api/items/{a}/versions/{v}"), &format!("Cookie: {}\r\n", e.cookie), b"").status, 403);
    b.send("DELETE", &format!("/api/items/{a}/versions/{v}"), &format!("Cookie: {}\r\n", l.cookie), b"").ok();
    assert_eq!(b.get(l, &format!("/api/items/{a}/versions")).ok().as_array().unwrap().len(), versions.as_array().unwrap().len() - 1);
    assert!(!b.files().join(format!(".bulud/versions/{v}")).exists());
}

#[cfg(target_os = "linux")]
#[test]
fn stays_small() {
    let (b, u) = start(&[("leyla", 500 * MB)]);
    let u = &u[0];
    let idle = kb(&b);
    for n in 0..300 { b.add(u, 0, &format!("file%20{n}.txt"), b"some words"); }
    let big = vec![1u8; 100_000_000];
    let f = b.add(u, 0, "big.bin", &big);
    assert_eq!(b.get(u, &format!("/api/items/{f}/content")).body.len(), big.len());
    let after_files = kb(&b);
    // the same visits before and after, so that only what it forgets to give back makes a difference
    for _ in 0..2500 { assert_eq!(b.get(u, "/api/folder/0").status, 200); }
    let middle = kb(&b);
    for _ in 0..2500 { assert_eq!(b.get(u, "/api/folder/0").status, 200); }
    std::thread::sleep(Duration::from_millis(300));
    let end = kb(&b);
    println!("{:.1} MB with nothing to do, {:.1} MB after a file of 100 MB, {:.1} MB with 2500 and {:.1} MB with 5000 visits", idle as f64 / 1e3, after_files as f64 / 1e3, middle as f64 / 1e3, end as f64 / 1e3);
    assert!(idle < 6000 && end < 12_000 && end < middle + 1500, "it grows: {idle} {after_files} {middle} {end}");
}

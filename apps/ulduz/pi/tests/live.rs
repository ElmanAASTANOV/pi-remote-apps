//! Runs the real program: the service as anna, and the window as pi, who got the app. The home of pi is closed to anna, as it
//! is on a Pi. scripts/test-pi ulduz does that on Linux.
#![cfg(target_os = "linux")]
use serde_json::{Value, json};
use std::{fs, io::{Read, Write}, net::TcpStream, os::unix::{fs::{MetadataExt, PermissionsExt, chown}, process::CommandExt}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, time::{Duration, Instant}};

fn program() -> String { std::env::var("ULDUZ_BIN").expect("run this with scripts/test-pi ulduz") }
fn user(name: &str) -> u32 {
    let out = Command::new("id").args(["-u", name]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}
fn until(what: &str, mut is: impl FnMut() -> bool) {
    let start = Instant::now();
    while !is() { assert!(start.elapsed() < Duration::from_secs(40), "never happened: {what}"); std::thread::sleep(Duration::from_millis(40)) }
}
fn folder(at: &Path, who: &str, mode: u32) {
    fs::create_dir_all(at).unwrap();
    chown(at, Some(user(who)), Some(user(who))).unwrap();
    fs::set_permissions(at, fs::Permissions::from_mode(mode)).unwrap();
}
/// What `who` gets from a small script, or None if it fails.
fn sh(who: &str, script: &str) -> Option<String> {
    let out = Command::new("sh").args(["-c", script]).uid(user(who)).gid(user(who)).stderr(Stdio::null()).output().unwrap();
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

struct Ulduz { child: Child, port: u16, dir: PathBuf, /** One more beside the first. */ more: bool }
impl Drop for Ulduz { fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); if !self.more { let _ = fs::remove_dir_all(&self.dir); } } }

fn boxed(kind: &[u8; 4], body: &[u8]) -> Vec<u8> { [&(body.len() as u32 + 8).to_be_bytes()[..], kind, body].concat() }
fn movie(bytes: usize) -> Vec<u8> {
    let mvhd = [&[0; 12][..], &1000u32.to_be_bytes(), &60_000u32.to_be_bytes()].concat();
    let data: Vec<u8> = (0..bytes).map(|i| (i % 251) as u8).collect();
    [boxed(b"ftyp", b"isom0000"), boxed(b"moov", &boxed(b"mvhd", &mvhd)), boxed(b"mdat", &data)].concat()
}

impl Ulduz {
    /// It runs, and nobody has chosen anything yet.
    fn bare(name: &str) -> Ulduz {
        let dir = PathBuf::from(format!("/tmp/ulduz-{name}-{}", std::process::id()));
        folder(&dir, "root", 0o755);
        folder(&dir.join("home"), "pi", 0o700);
        folder(&dir.join("data"), "anna", 0o711);
        fs::write(dir.join("secret.txt"), "secret").unwrap();
        Self::on(dir, false)
    }
    fn on(dir: PathBuf, more: bool) -> Ulduz {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let k = Ulduz { child: Self::launch(&dir, port), port, dir, more };
        k.wait();
        k
    }
    /// Another instance on the same data, as Stoker starts it.
    fn another(&self) -> Ulduz { Self::on(self.dir.clone(), true) }
    fn launch(dir: &Path, port: u16) -> Child {
        Command::new(program()).env_clear().env("PORT", port.to_string()).env("DATA", dir.join("data")).env("OWNER", user("pi").to_string()).uid(user("anna")).gid(user("anna")).stdout(Stdio::null()).spawn().unwrap()
    }
    fn wait(&self) { until("it listens", || TcpStream::connect(("127.0.0.1", self.port)).is_ok()) }
    fn again(&mut self) {
        self.child.kill().unwrap();
        self.child.wait().unwrap();
        self.child = Self::launch(&self.dir, self.port);
        self.wait();
    }
    fn start(name: &str) -> Ulduz {
        let k = Ulduz::bare(name);
        folder(&k.dir.join("home/Films"), "pi", 0o755);
        fs::write(k.dir.join("home/Films/First (2001).mp4"), movie(300_000)).unwrap();
        fs::write(k.dir.join("home/Films/First (2001).en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHello\n").unwrap();
        k.ask(json!({ "do": "setup", "password": "open sesame", "folder": "~/Films" }));
        until("the first film shows", || k.list().len() == 1);
        k
    }
    fn ask_as(&self, who: &str, question: Value) -> Value {
        let mut child = Command::new(program()).arg("window").env_clear().env("DATA", self.dir.join("data")).env("HOME", self.dir.join("home")).uid(user(who)).gid(user(who)).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let mut to = child.stdin.take().unwrap();
        writeln!(to, "{question}").unwrap();
        serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap()
    }
    fn ask(&self, question: Value) -> Value {
        let mut says = self.ask_as("pi", question.clone());
        assert!(says["error"].is_null(), "{question}: {says}");
        says["ok"].take()
    }
    fn refused(&self, question: Value) -> String { self.ask_as("pi", question)["error"]["kind"].as_str().unwrap_or("nothing wrong").into() }
    fn put(&self, cookie: &str, name: &str, title: &str, bytes: &[u8]) -> (String, Value) {
        let (status, up) = self.send("POST", "/api/uploads", cookie, json!({ "name": name, "size": bytes.len() }).to_string().as_bytes());
        if status != "200" { return (status, up) }
        self.send("PUT", &format!("/api/uploads/{}?at=0", up["id"]), cookie, bytes);
        self.send("POST", &format!("/api/uploads/{}/details", up["id"]), cookie, json!({ "title": title }).to_string().as_bytes())
    }
    fn raw(&self, request: &str) -> (String, Vec<u8>) { self.bytes(request.as_bytes()) }
    fn send(&self, method: &str, path: &str, cookie: &str, body: &[u8]) -> (String, serde_json::Value) {
        let head = format!("{method} {path} HTTP/1.1\r\nX-Ulduz: 1\r\nCookie: {cookie}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", body.len());
        let (head, body) = self.bytes(&[head.as_bytes(), body].concat());
        (head.split(' ').nth(1).unwrap().to_string(), serde_json::from_slice(&body).unwrap_or_default())
    }
    fn login(&self) -> String {
        let body = r#"{"password":"open sesame"}"#;
        let (head, _) = self.raw(&format!("POST /api/login HTTP/1.1\r\nX-Ulduz: 1\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()));
        let cookie = header(&head, "Set-Cookie").expect("a cookie");
        assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"));
        cookie.split(';').next().unwrap().to_string()
    }
    fn bytes(&self, request: &[u8]) -> (String, Vec<u8>) {
        let mut s = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        s.write_all(request).unwrap();
        let mut all = Vec::new();
        s.read_to_end(&mut all).unwrap();
        let at = all.windows(4).position(|w| w == b"\r\n\r\n").expect("an answer with a head") + 4;
        (String::from_utf8(all[..at].to_vec()).unwrap(), all[at..].to_vec())
    }
    fn get(&self, path: &str, more: &str) -> (String, Vec<u8>) { self.raw(&format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n{more}\r\n")) }
    fn list(&self) -> Vec<serde_json::Value> { serde_json::from_slice(&self.get("/api/movies", "").1).unwrap() }
}
fn header<'a>(head: &'a str, name: &str) -> Option<&'a str> { head.lines().find_map(|l| l.strip_prefix(name)?.strip_prefix(": ")) }

#[test]
fn sends_exactly_the_part_that_was_asked_for() {
    let k = Ulduz::start("parts");
    let id = k.list()[0]["id"].as_i64().unwrap();
    let (url, whole) = (format!("/video/{id}"), movie(300_000));
    let (head, body) = k.get(&url, "");
    assert!(head.starts_with("HTTP/1.1 200 ") && body == whole, "{head}");
    assert_eq!((header(&head, "Accept-Ranges"), header(&head, "Content-Type")), (Some("bytes"), Some("video/mp4")));
    let tag = header(&head, "ETag").unwrap().to_string();

    let (head, body) = k.get(&url, "Range: bytes=1000-200999\r\n");
    assert!(head.starts_with("HTTP/1.1 206 ") && body == whole[1000..201_000], "{head}");
    assert_eq!(header(&head, "Content-Range").unwrap(), format!("bytes 1000-200999/{}", whole.len()));
    assert_eq!(k.get(&url, "Range: bytes=-7\r\n").1, whole[whole.len() - 7..]);
    let (head, _) = k.get(&url, "Range: bytes=99999999-\r\n");
    assert!(head.starts_with("HTTP/1.1 416 ") && header(&head, "Content-Range").unwrap() == format!("bytes */{}", whole.len()), "{head}");

    // the file behind an old tag is another one, so the browser gets all of it
    assert!(k.get(&url, "Range: bytes=5-\r\nIf-Range: \"old\"\r\n").0.starts_with("HTTP/1.1 200 "));
    assert!(k.get(&url, &format!("Range: bytes=5-\r\nIf-Range: {tag}\r\n")).0.starts_with("HTTP/1.1 206 "));

    let (head, body) = k.raw(&format!("HEAD {url} HTTP/1.1\r\nConnection: close\r\n\r\n"));
    assert!(body.is_empty() && header(&head, "Content-Length").unwrap() == whole.len().to_string());
}

#[test]
fn keeps_the_connection_and_answers_in_order() {
    let k = Ulduz::start("order");
    let (all, _) = (k.raw("GET /api/me HTTP/1.1\r\n\r\nGET /nothing HTTP/1.1\r\n\r\nGET / HTTP/1.1\r\nConnection: close\r\nAccept-Encoding: gzip\r\n\r\n"), ());
    let rest = String::from_utf8_lossy(&all.1).to_string();
    assert!(all.0.starts_with("HTTP/1.1 200 "));
    assert!(rest.find("HTTP/1.1 404 ").unwrap() < rest.find("Content-Encoding: gzip").unwrap());
}

#[test]
fn gives_away_nothing_but_movies() {
    let k = Ulduz::start("closed");
    let id = k.list()[0]["id"].as_i64().unwrap();
    for path in ["/../secret.txt", "/video/../../secret.txt", "/video/%2e%2e%2fsecret.txt", "/video/999", "/video/-1", "/video/x", "/a/../../secret.txt", "/a/0/app.js", &format!("/subtitles/{id}/9"), &format!("/picture/{id}/..%2f/360"), "/picture/1/cover/99999999999", "/ulduz.db", "/settings.json", "/a/../settings.json", "//etc/passwd"] {
        let (head, body) = k.get(path, "");
        assert!(head.starts_with("HTTP/1.1 404 ") && !String::from_utf8_lossy(&body).contains("secret"), "{path}: {head}");
    }
    assert!(k.raw("POST / HTTP/1.1\r\nContent-Length: 3\r\n\r\nabc").0.starts_with("HTTP/1.1 405 "));
    assert!(k.raw("rubbish\r\n\r\n").0.starts_with("HTTP/1.1 400 "));
    assert!(k.raw(&format!("GET / HTTP/1.1\r\nX: {}", "a".repeat(20_000))).0.starts_with("HTTP/1.1 431 "));
    assert!(String::from_utf8(k.get(&format!("/subtitles/{id}/0"), "").1).unwrap().contains("Hello"));
}

#[test]
fn notices_what_happens_in_the_folder() {
    let k = Ulduz::start("folder");
    let (head, _) = k.get("/api/movies", "");
    let first = &k.list()[0];
    assert_eq!((first["title"].as_str(), first["year"].as_i64(), first["seconds"].as_f64()), (Some("First"), Some(2001), Some(60.0)));
    assert!(k.get("/api/movies", &format!("If-None-Match: {}\r\n", header(&head, "ETag").unwrap())).0.starts_with("HTTP/1.1 304 "));

    let movies = k.dir.join("home/Films");
    let whole = movie(50_000);
    fs::write(movies.join("Second.mp4"), &whole[..20_000]).unwrap();
    fs::rename(movies.join("First (2001).mp4"), k.dir.join("away.mp4")).unwrap();
    std::thread::sleep(Duration::from_millis(4200));
    assert_eq!(k.list().len(), 0, "one is gone and the other is still being copied");

    fs::write(movies.join("Second.mp4"), &whole).unwrap();
    fs::rename(k.dir.join("away.mp4"), movies.join("First (2001).mp4")).unwrap();
    std::thread::sleep(Duration::from_millis(4200));
    let list = k.list();
    assert_eq!(list.len(), 2);
    assert!(list.iter().any(|m| m["id"] == first["id"] && m["added"] == first["added"]), "a movie that comes back is the same one");
}

#[test]
fn nobody_uploads_without_the_password() {
    let k = Ulduz::start("door");
    for (method, path) in [("POST", "/api/uploads"), ("PUT", "/api/uploads/1?at=0"), ("PUT", "/api/uploads/1/cover"), ("POST", "/api/uploads/1/details"), ("DELETE", "/api/uploads/1"), ("POST", "/api/movies/1/details"), ("PUT", "/api/movies/1/cover"), ("DELETE", "/api/movies/1")] {
        for cookie in ["", "ulduz=", "ulduz=0000"] { assert_eq!(k.send(method, path, cookie, b"{}").0, "401", "{method} {path}") }
    }
    assert_eq!(k.send("POST", "/api/login", "", br#"{"password":"guess"}"#).0, "403");
    let cookie = k.login();
    // a page from another site can bring the cookie, but not the header
    let (head, _) = k.raw(&format!("POST /api/uploads HTTP/1.1\r\nCookie: {cookie}\r\nConnection: close\r\nContent-Length: 2\r\n\r\n{{}}"));
    assert!(head.starts_with("HTTP/1.1 405 "), "{head}");
    let me: serde_json::Value = serde_json::from_slice(&k.get("/api/me", "").1).unwrap();
    assert_eq!(me, serde_json::json!({ "on": true, "in": false }));
}

#[test]
fn an_upload_goes_on_after_a_break() {
    let k = Ulduz::start("upload");
    let c = k.login();
    let whole = movie(200_000);
    let start = serde_json::json!({ "name": "C:\\films\\Second.Film.2003.1080p.mp4", "size": whole.len(), "stamp": "7" }).to_string();
    let (status, up) = k.send("POST", "/api/uploads", &c, start.as_bytes());
    assert_eq!((status.as_str(), up["at"].as_u64(), up["title"].as_str(), up["year"].as_i64()), ("200", Some(0), Some("Second Film"), Some(2003)));
    let url = format!("/api/uploads/{}", up["id"]);

    // the connection breaks in the middle of a part: what arrived counts
    let mut s = TcpStream::connect(("127.0.0.1", k.port)).unwrap();
    s.write_all(format!("PUT {url}?at=0 HTTP/1.1\r\nX-Ulduz: 1\r\nCookie: {c}\r\nContent-Length: 150000\r\n\r\n").as_bytes()).unwrap();
    s.write_all(&whole[..100_000]).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    drop(s);
    let (_, again) = k.send("POST", "/api/uploads", &c, start.as_bytes());
    assert_eq!((&again["id"], again["at"].as_u64()), (&up["id"], Some(100_000)));

    let details = br#"{"title":"Second: Film","year":2003,"genres":["Drama"],"story":"A & B"}"#;
    assert_eq!(k.send("POST", &format!("{url}/details"), &c, details).0, "409", "not complete");
    assert_eq!(k.send("PUT", &format!("{url}?at=150000"), &c, &whole[150_000..]).0, "409", "a hole");
    assert_eq!(k.send("PUT", &format!("{url}?at=100000"), &c, &[&whole[100_000..], &[0; 9]].concat()).0, "400", "too much");
    assert_eq!(k.list().len(), 1, "unfinished uploads are not shown");
    assert_eq!(k.send("PUT", &format!("{url}?at=100000"), &c, &whole[100_000..]).1["at"].as_u64(), Some(whole.len() as u64));
    assert_eq!(k.send("PUT", &format!("{url}/cover"), &c, b"<svg>").0, "415");

    let (status, done) = k.send("POST", &format!("{url}/details"), &c, details);
    assert_eq!(status, "200", "{done}");
    assert_eq!(fs::read(k.dir.join("home/Films/Second Film (2003).mp4")).unwrap(), whole);
    let list = k.list();
    let m = list.iter().find(|m| m["id"] == done["movie"]).expect("the new movie is in the list");
    assert_eq!((m["title"].as_str(), m["story"].as_str(), m["genres"][0].as_str()), (Some("Second: Film"), Some("A & B"), Some("Drama")));

    assert_eq!(k.send("POST", "/api/uploads", &c, start.as_bytes()).0, "409", "the same movie again");
    assert_eq!(k.send("DELETE", &url, &c, b"").0, "409", "a finished movie can't be thrown away");
    assert!(k.dir.join("home/Films/Second Film (2003).mp4").exists());
}

#[test]
fn an_upload_never_overwrites_and_never_leaves_the_folder() {
    let k = Ulduz::start("names");
    let c = k.login();
    let put = |name: &str, title: &str, bytes: &[u8]| {
        let up = k.send("POST", "/api/uploads", &c, serde_json::json!({ "name": name, "size": bytes.len() }).to_string().as_bytes()).1;
        let url = format!("/api/uploads/{}", up["id"]);
        k.send("PUT", &format!("{url}?at=0"), &c, bytes);
        (k.send("POST", &format!("{url}/details"), &c, serde_json::json!({ "title": title, "year": 2001 }).to_string().as_bytes()), url)
    };
    let before = fs::read(k.dir.join("home/Films/First (2001).mp4")).unwrap();
    assert_eq!(put("x.mp4", "First", &movie(1000)).0.0, "200");
    assert_eq!(fs::read(k.dir.join("home/Films/First (2001).mp4")).unwrap(), before);
    assert_eq!(fs::read(k.dir.join("home/Films/First (2001) [2].mp4")).unwrap(), movie(1000));
    assert_eq!(put("../../y.mp4", "../../../outside", &movie(1001)).0.0, "200");
    assert!(k.dir.join("home/Films/outside (2001).mp4").exists());
    let ((status, _), url) = put("broken.mp4", "Broken", b"this is no movie at all");
    assert_eq!(status, "422");
    assert_eq!(k.send("DELETE", &url, &c, b"").0, "200");
    assert_eq!(fs::read_dir(k.dir.join("home/Films/.ulduz-uploads")).unwrap().count(), 0, "nothing is left behind");
    assert_eq!(k.send("POST", "/api/uploads", &c, br#"{"name":"a.exe","size":5}"#).0, "415");
    assert_eq!(k.send("POST", "/api/uploads", &c, br#"{"name":"a.mp4","size":9000000000000000}"#).0, "507");
}

#[test]
fn movies_can_be_connected_to_a_series() {
    let k = Ulduz::start("series");
    let c = k.login();
    let id = k.list()[0]["id"].clone();
    let nfo = k.dir.join("home/Films/First (2001).nfo");
    fs::write(&nfo, "<movie><title>First</title><actor><name>Somebody</name></actor></movie>").unwrap();
    let save = |body: serde_json::Value| k.send("POST", &format!("/api/movies/{id}/details"), &c, body.to_string().as_bytes()).0;
    // twice at once and with files of the same length: the second change must show too
    for part in [1, 2] {
        assert_eq!(save(serde_json::json!({ "title": "First", "year": 2001, "genres": ["Action"], "directors": ["Christopher Nolan"], "series": "Batman", "part": part })), "200");
        let m = &k.list()[0];
        assert_eq!((&m["id"], m["series"].as_str(), m["part"].as_i64(), m["directors"][0].as_str()), (&id, Some("Batman"), Some(part), Some("Christopher Nolan")));
    }
    assert!(fs::read_to_string(&nfo).unwrap().contains("<actor><name>Somebody</name></actor>"), "what others wrote stays");
    assert_eq!(save(serde_json::json!({ "title": "First" })), "200");
    assert!(k.list()[0].get("series").is_none() && k.list()[0].get("part").is_none());
    assert_eq!(k.send("POST", "/api/movies/999/details", &c, b"{}").0, "404");

    // a file that can't be understood is kept under another name
    fs::write(&nfo, b"\xff\xfe my own notes").unwrap();
    assert_eq!(save(serde_json::json!({ "title": "Again" })), "200");
    assert_eq!(fs::read(k.dir.join("home/Films/First (2001).nfo.old")).unwrap(), b"\xff\xfe my own notes");
    assert_eq!(k.list()[0]["title"].as_str(), Some("Again"));
}

#[test]
fn deleting_a_movie_touches_nothing_else() {
    let k = Ulduz::start("delete");
    let c = k.login();
    let at = |n: &str| k.dir.join("home/Films").join(n);
    for n in ["Alien.mp4", "Alien.Covenant.mp4", "Alien 3.mp4", "Twin.mp4", "Twin.mov"] { fs::write(at(n), movie(1000)).unwrap(); }
    let mine = ["Alien.nfo", "Alien.jpg", "Alien-fanart.jpg", "Alien.en.srt", "Alien.srt"];
    let others = ["Alien.Covenant.en.srt", "Alien.Covenant.nfo", "Alien 3.jpg", "Alien.txt", "Alien-notes.jpg", "Twin.nfo"];
    for n in mine.iter().chain(&others) { fs::write(at(n), "x").unwrap(); }
    // the first look was a moment ago, and the next one comes only after some seconds
    std::thread::sleep(Duration::from_secs(5));
    k.list();
    std::thread::sleep(Duration::from_millis(500));
    let ids: Vec<(String, i64)> = k.list().iter().map(|m| (format!("{}{}", m["title"].as_str().unwrap(), m["size"]), m["id"].as_i64().unwrap())).collect();
    assert_eq!(ids.len(), 6, "{ids:?}");
    let find = |t: &str| ids.iter().find(|i| i.0.starts_with(t) && i.0[t.len()..].parse::<u32>().is_ok()).unwrap().1;

    let alien = find("Alien");
    assert_eq!(k.send("DELETE", &format!("/api/movies/{alien}"), &c, b"").0, "200");
    assert!(!at("Alien.mp4").exists());
    for n in mine { assert!(!at(n).exists(), "{n} belongs to it") }
    for n in others.iter().chain(&["Alien.Covenant.mp4", "Alien 3.mp4"]) { assert!(at(n).exists(), "{n} must stay") }
    assert!(!k.list().iter().any(|m| m["id"] == alien));
    assert_eq!(k.send("DELETE", &format!("/api/movies/{alien}"), &c, b"").0, "404");
    assert_eq!(k.send("DELETE", &format!("/api/movies/{}", find("Twin")), &c, b"").0, "200");
    assert!(at("Twin.nfo").exists(), "the other file of the same name still needs it");
}

#[test]
fn chooses_the_password_only_in_the_window() {
    let k = Ulduz::bare("chooses");
    k.ask(json!({ "do": "state" })); // it waits until the service is ready, and "look" does not
    let look = k.ask(json!({ "do": "look" }));
    assert_eq!((&look["set"], &look["places"][0]["path"], &look["places"][0]["open"], &look["now"]["there"]), (&json!(false), &json!(k.dir.join("home/Films")), &json!(true), &json!(false)));
    // nobody in the network can get in or be the first to choose
    assert_eq!(serde_json::from_slice::<Value>(&k.get("/api/me", "").1).unwrap(), json!({ "on": false, "in": false }));
    for body in [r#"{"password":""}"#, r#"{"password":"open sesame"}"#] { assert_eq!(k.send("POST", "/api/login", "", body.as_bytes()).0, "403") }
    for path in ["/api/setup", "/api/password", "/api/uploads"] { assert_eq!(k.send("POST", path, "ulduz=", b"{}").0, "401") }
    // nor can another person on the device
    let setup = |password: &str, folder: &str| json!({ "do": "setup", "password": password, "folder": folder });
    for question in [json!({ "do": "state" }), json!({ "do": "look" }), json!({ "do": "password", "password": "open sesame" })] { assert_eq!(k.ask_as("daemon", question)["error"]["kind"], "denied") }
    for (password, folder) in [("short", "~/Films"), ("open sesame", "~"), ("open sesame", "/etc"), ("open sesame", "~/.ssh"), ("open sesame", "")] { assert_eq!(k.refused(setup(password, folder)), "invalid", "{password} {folder}") }
    assert_eq!(k.refused(setup("open sesame", "/mnt/gone/Films")), "missing");
    assert_eq!(k.ask(json!({ "do": "look" }))["set"], false);

    let now = k.ask(setup("open sesame", "~/Films"));
    assert_eq!((&now["folder"], &now["there"], &now["adds"], &now["films"]), (&json!(k.dir.join("home/Films")), &json!(true), &json!(true), &json!(0)));
    assert_eq!(k.ask(json!({ "do": "look" }))["set"], true);
    k.login();
    let kept = fs::read_to_string(k.dir.join("data/settings.json")).unwrap();
    assert!(!kept.contains("sesame") && fs::metadata(k.dir.join("data/settings.json")).unwrap().mode() & 0o777 == 0o600, "{kept}");
}

#[test]
fn speaks_the_language_of_the_window() {
    let mut k = Ulduz::start("speaks");
    let page = |k: &Ulduz| String::from_utf8(k.get("/", "").1).unwrap();
    assert!(page(&k).contains("<html lang=\"en\">"));
    let old = header(&k.get("/", "").0, "ETag").unwrap().to_string();
    k.ask(json!({ "do": "look", "language": "de" }));
    assert!(page(&k).contains("<html lang=\"de\">"));
    // a browser that kept the page gets the new one
    assert!(k.get("/", &format!("If-None-Match: {old}\r\n")).0.starts_with("HTTP/1.1 200"));
    // an old Pi Remote says none, and one that nobody knows changes nothing
    k.ask(json!({ "do": "state" }));
    k.ask(json!({ "do": "state", "language": "xx" }));
    k.again();
    assert!(page(&k).contains("<html lang=\"de\">"), "it still knows after a restart");
    // nor can another person on the device choose it
    k.ask_as("daemon", json!({ "do": "state", "language": "az" }));
    assert!(page(&k).contains("<html lang=\"de\">"));
    k.login();
}

#[test]
fn opens_one_folder_and_nothing_else() {
    let k = Ulduz::bare("rights");
    let home = k.dir.join("home");
    let at = |p: &str| home.join(p).display().to_string();
    fs::write(home.join("letter.txt"), "private").unwrap();
    folder(&home.join("Films"), "pi", 0o700);
    folder(&home.join("Films/Series"), "pi", 0o700);
    folder(&home.join("Photos"), "pi", 0o700);
    fs::write(home.join("Films/Series/Old.mp4"), movie(900)).unwrap();
    k.ask(json!({ "do": "setup", "password": "open sesame", "folder": at("Films") }));
    until("it finds the film below", || k.list().len() == 1);
    let c = k.login();
    assert_eq!(k.put(&c, "New.mp4", "New", &movie(1000)).0, "200");
    // the service can't look around in the home, and other people still can't get in at all
    for closed in [format!("ls {}", at("")), format!("ls {}", at("Photos")), format!("touch {}", at("x"))] { assert_eq!(sh("anna", &closed), None, "{closed}") }
    assert_eq!(sh("daemon", &format!("cat '{}'", at("Films/New.mp4"))), None);
    // what it made belongs to the films of pi: they can change it, delete it, and copy more into the folder
    assert!(sh("pi", &format!("cd {} && echo more >> New.nfo && mv New.mp4 Mine.mp4 && rm New.nfo && cp Mine.mp4 Series/Two.mp4 && chmod 700 {}", at("Films"), at(""))).is_some());
    k.ask(json!({ "do": "folder", "folder": "~/Films" }));
    std::thread::sleep(Duration::from_millis(4200));
    until("it shows what pi did", || { let mut t: Vec<_> = k.list().iter().map(|m| m["title"].as_str().unwrap().to_string()).collect(); t.sort(); t == ["Mine", "Old", "Two"] });
}

#[test]
fn leads_through_the_folders() {
    let k = Ulduz::bare("folders");
    let home = k.dir.join("home");
    for f in ["Films", "Music", "Music/Live", ".hidden", "zebra"] { folder(&home.join(f), "pi", 0o755) }
    folder(&home.join("shut"), "root", 0o700);
    fs::write(home.join("file.txt"), "x").unwrap();
    let see = |path: &Path| k.ask(json!({ "do": "folders", "path": path }));
    let first = k.ask(json!({ "do": "folders", "path": "" }));
    assert_eq!((&first["path"], &first["folders"]), (&json!(home), &json!(["Films", "Music", "shut", "zebra"])), "it begins at home");
    assert!(first["wrong"].as_str().unwrap().contains("more than films"), "the whole home is too much");
    let music = see(&home.join("Music"));
    assert_eq!((&music["up"], &music["folders"], &music["wrong"], &music["adds"]), (&json!(home), &json!(["Live"]), &Value::Null, &json!(true)));
    // films that are there already count, also in folders below, and nothing else does
    for f in ["a.mp4", "b.MKV", "b.nfo", ".c.mp4", "Live/d.webm"] { fs::write(home.join("Music").join(f), "x").unwrap() }
    let music = see(&home.join("Music"));
    assert_eq!((&music["films"], &music["more"]), (&json!(3), &json!(false)));
    let top = see(Path::new("/"));
    assert!(top["up"].is_null() && top["folders"].as_array().unwrap().contains(&json!("mnt")) && !top["folders"].as_array().unwrap().contains(&json!("etc")), "{top}");
    assert_eq!(k.refused(json!({ "do": "folders", "path": home.join("shut") })), "denied");
    assert_eq!(k.refused(json!({ "do": "folders", "path": home.join("gone") })), "missing");
    // a new one is made only when it is taken
    let new = home.join("Music/My films");
    assert_eq!(k.ask(json!({ "do": "setup", "password": "open sesame", "folder": new }))["adds"], true);
    assert!(new.is_dir());
}

#[test]
fn moves_to_another_folder_and_back() {
    let mut k = Ulduz::start("moves");
    let first = k.list()[0].clone();
    let c = k.login();
    folder(&k.dir.join("disk"), "pi", 0o755);
    let disk = k.dir.join("disk/Films");
    // /tmp belongs to the system, so a person can't choose it, but the way there is the same
    assert_eq!(k.refused(json!({ "do": "folder", "folder": disk })), "invalid");
    let other = k.dir.join("home/Other");
    assert_eq!(k.ask(json!({ "do": "folder", "folder": "~/Other" }))["films"], 0);
    assert!(other.is_dir() && k.list().is_empty());
    assert_eq!(k.put(&c, "Second.mp4", "Second", &movie(2000)).0, "200", "the login goes on");
    assert!(other.join("Second.mp4").exists());
    k.ask(json!({ "do": "folder", "folder": "~/Films" }));
    until("the first film is back", || k.list().len() == 1);
    assert_eq!((&k.list()[0]["id"], &k.list()[0]["added"]), (&first["id"], &first["added"]), "it is the same one");

    // a new start changes nothing, and a new password ends the login
    k.again();
    assert_eq!((k.list().len(), k.send("DELETE", "/api/movies/999", &c, b"").0.as_str()), (1, "404"));
    k.ask(json!({ "do": "password", "password": "another one" }));
    assert_eq!(k.send("DELETE", "/api/movies/999", &c, b"").0, "401");
    assert_eq!(k.send("POST", "/api/login", "", br#"{"password":"open sesame"}"#).0, "403");
    assert_eq!(k.send("POST", "/api/login", "", br#"{"password":"another one"}"#).0, "200");
}

#[test]
fn knows_a_missing_disk_from_an_empty_one() {
    let k = Ulduz::start("unplugged");
    let c = k.login();
    let films = k.dir.join("home/Films");
    fs::rename(&films, k.dir.join("home/away")).unwrap();
    let now = k.ask(json!({ "do": "state" }));
    assert_eq!((&now["there"], &now["adds"]), (&json!(false), &json!(false)));
    assert_eq!(k.put(&c, "a.mp4", "A", &movie(10)).0, "500");
    assert!(!films.exists(), "a new folder would fill the memory card instead");
    fs::rename(k.dir.join("home/away"), &films).unwrap();
    assert_eq!(k.put(&c, "a.mp4", "A", &movie(10)).0, "200");
}

#[test]
fn only_shows_films_where_it_may_not_write() {
    let k = Ulduz::start("reads");
    let c = k.login();
    // as a stick with exFAT is: pi can't open it for others
    let stick = k.dir.join("home/Stick");
    folder(&stick, "root", 0o755);
    fs::write(stick.join("There.mp4"), movie(500)).unwrap();
    let now = k.ask(json!({ "do": "folder", "folder": "~/Stick" }));
    assert_eq!((&now["there"], &now["adds"]), (&json!(true), &json!(false)));
    until("it shows them", || k.list().len() == 1);
    let (status, says) = k.put(&c, "a.mp4", "A", &movie(10));
    assert!(status == "500" && says["error"].as_str().unwrap().contains("may not write"), "{says}");
    folder(&stick, "root", 0o700);
    assert_eq!(k.refused(json!({ "do": "folder", "folder": "~/Stick" })), "denied");
}

#[test]
fn makes_small_pictures_of_a_cover() {
    let k = Ulduz::start("covers");
    let mut jpeg = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(1000, 500, image::Rgb([200, 40, 90])).write_to(&mut jpeg, image::ImageFormat::Jpeg).unwrap();
    let id = k.list()[0]["id"].clone();
    assert_eq!(k.send("PUT", &format!("/api/movies/{id}/cover"), &k.login(), jpeg.get_ref()).0, "200");
    std::thread::sleep(Duration::from_millis(4200));
    until("the cover shows", || k.list()[0]["cover"].is_object());
    let cover = k.list()[0]["cover"].clone();
    assert_eq!((&cover["w"], &cover["h"]), (&json!(1000), &json!(500)));
    let (head, small) = k.get(&format!("/picture/{id}/cover/360"), "");
    assert!(head.contains("image/webp") && small.starts_with(b"RIFF") && small.len() < 5000, "{head}");
}

/// Each visitor gets a thread. zig links in a memory manager that keeps 5 KB of every thread that ends, see .cargo/config.toml.
#[test]
fn several_know_the_same() {
    let a = Ulduz::start("several");
    let (b, c) = (a.another(), a.another());
    let all = [&a, &b, &c];
    let same = |n: usize| until("all show the same list", || { let tags: Vec<_> = all.iter().map(|x| header(&x.get("/api/movies", "").0, "ETag").unwrap().to_string()).collect(); tags.iter().all(|t| *t == tags[0]) && all.iter().all(|x| x.list().len() == n) });
    same(1);
    // a login, the language and a new password count for all
    let key = a.login();
    for x in all { assert_eq!(x.send("DELETE", "/api/movies/999", &key, b"").0, "404") }
    a.ask(json!({ "do": "state", "language": "az" }));
    for x in all { assert!(String::from_utf8(x.get("/", "").1).unwrap().contains("<html lang=\"az\">")) }
    a.ask(json!({ "do": "password", "password": "another one" }));
    for x in all { assert_eq!(x.send("DELETE", "/api/movies/999", &key, b"").0, "401") }
    let login = br#"{"password":"another one"}"#;
    let (head, _) = b.raw(&format!("POST /api/login HTTP/1.1\r\nX-Ulduz: 1\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}", login.len(), String::from_utf8_lossy(login)));
    let key = header(&head, "Set-Cookie").unwrap().split(';').next().unwrap().to_string();
    // another folder too: the films of the old one hide everywhere, and come back
    a.ask(json!({ "do": "folder", "folder": "~/Other" }));
    for x in all { assert!(x.list().is_empty()) }
    for (n, x) in all.iter().enumerate() { assert_eq!(x.put(&key, &format!("{n}.mp4"), &format!("Number {n}"), &movie(1000 + n)).0, "200") }
    same(3);
    assert!((0..3).all(|n| a.dir.join(format!("home/Other/Number {n}.mp4")).exists()));
    a.ask(json!({ "do": "folder", "folder": "~/Films" }));
    same(1);
    let id = a.list()[0]["id"].clone();
    for x in all { assert!(x.get(&format!("/video/{id}"), "").0.starts_with("HTTP/1.1 200 ")) }
    // the window needs only one of them, whichever that is
    let mut all = vec![b, c, a];
    while all.len() > 1 {
        let mut gone = all.remove(0);
        gone.child.kill().unwrap();
        gone.child.wait().unwrap();
        for _ in 0..3 { assert_eq!(all.last().unwrap().ask(json!({ "do": "look" }))["now"]["films"], 1) }
    }
    let again = all[0].another();
    assert_eq!(again.list().len(), 1);
    let doors = fs::read_dir(again.dir.join("data/doors")).unwrap().count();
    assert_eq!(doors, 2, "what the others left behind is gone");
}

#[test]
fn several_take_films_at_once() {
    let a = Ulduz::start("busy");
    let (b, c) = (a.another(), a.another());
    let (all, key) = ([&a, &b, &c], &a.login());
    // the same title to all of them at once: each film stays, with a name of its own
    std::thread::scope(|s| for (n, x) in all.into_iter().enumerate() { s.spawn(move || for i in 0..4 { let (status, says) = x.put(key, "same.mp4", "Same", &movie(5000 + 10 * n + i)); assert_eq!(status, "200", "{says}") }); });
    let files = fs::read_dir(a.dir.join("home/Films")).unwrap().filter(|f| f.as_ref().unwrap().file_name().to_string_lossy().ends_with(".mp4")).count();
    assert_eq!(files, 13);
    for x in all { until("all films show", || x.list().len() == 13) }
    // one guess at a time, wherever it comes in
    let says: Vec<String> = std::thread::scope(|s| { let all: Vec<_> = all.into_iter().map(|x| s.spawn(move || x.send("POST", "/api/login", "", br#"{"password":"wrong one"}"#).0)).collect(); all.into_iter().map(|t| t.join().unwrap()).collect() });
    assert!(says.iter().filter(|s| *s == "403").count() == 1 && says.iter().filter(|s| *s == "429").count() == 2, "{says:?}");

    // a connection that hangs at one of them can't spoil what goes on at the other
    let whole = movie(310_000);
    let (_, up) = a.send("POST", "/api/uploads", key, json!({ "name": "Long.mp4", "size": whole.len() }).to_string().as_bytes());
    let url = format!("/api/uploads/{}", up["id"]);
    let mut hangs = TcpStream::connect(("127.0.0.1", b.port)).unwrap();
    hangs.write_all(format!("PUT {url}?at=0 HTTP/1.1\r\nX-Ulduz: 1\r\nCookie: {key}\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", whole.len()).as_bytes()).unwrap();
    hangs.write_all(&whole[..100_000]).unwrap();
    std::thread::sleep(Duration::from_millis(400));
    assert_eq!(c.send("GET", &url, key, b"").1["at"], 100_000);
    assert_eq!(c.send("PUT", &format!("{url}?at=100000"), key, &whole[100_000..200_000]).0, "200");
    let _ = hangs.write_all(&vec![0; 150_000]);
    let mut says = String::new();
    let _ = hangs.read_to_string(&mut says);
    assert!(says.starts_with("HTTP/1.1 409 "), "{says}");
    assert_eq!(a.send("PUT", &format!("{url}?at=200000"), key, &whole[200_000..]).0, "200");
    assert_eq!(b.send("POST", &format!("{url}/details"), key, br#"{"title":"Long"}"#).0, "200");
    assert!(fs::read(a.dir.join("home/Films/Long.mp4")).unwrap() == whole);
}

#[test]
fn forgets_its_visitors() {
    let k = Ulduz::start("visitors");
    let now = || fs::read_to_string(format!("/proc/{}/status", k.child.id())).unwrap().lines().find_map(|l| l.strip_prefix("VmRSS:")?.trim().strip_suffix(" kB")?.parse::<u32>().ok()).unwrap();
    let visit = |n: u32| for _ in 0..n { assert!(k.get("/api/movies", "").0.starts_with("HTTP/1.1 200 ")) };
    visit(200);
    let before = now();
    visit(3000);
    let after = now();
    println!("  {before} kB after 200 visitors, {after} kB after 3200");
    assert!(after < before + 1500, "it keeps something of each visitor");
}

#[test]
fn needs_little_memory() {
    let k = Ulduz::start("memory");
    let films = k.dir.join("home/Films");
    for i in 0..400 { fs::write(films.join(format!("Film number {i} (1999).mp4")), movie(2000)).unwrap() }
    std::thread::sleep(Duration::from_millis(4200));
    until("all of them show", || k.list().len() == 401);
    let id = k.list()[0]["id"].clone();
    for _ in 0..50 { k.get(&format!("/video/{id}"), ""); k.get("/", ""); }
    let about = fs::read_to_string(format!("/proc/{}/status", k.child.id())).unwrap();
    let mb = |name: &str| about.lines().find_map(|l| l.strip_prefix(name)).unwrap().trim().trim_end_matches(" kB").parse::<f64>().unwrap() / 1024.0;
    println!("  {:.1} MB with 401 films, {:.1} MB at most", mb("VmRSS:"), mb("VmHWM:"));
    assert!(mb("VmHWM:") < 40.0);
}

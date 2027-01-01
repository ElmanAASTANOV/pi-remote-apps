//! Runs the real program against real servers. scripts/test-pi karvan does that on Linux.
#![cfg(target_os = "linux")]

use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn program() -> String {
    std::env::var("KARVAN_BIN").expect("run this with scripts/test-pi karvan")
}

/// A web server that remembers what it was asked.
struct Site {
    port: u16,
    asked: Arc<Mutex<Vec<Vec<u8>>>>,
}
impl Site {
    fn new() -> Self {
        let door = TcpListener::bind("127.0.0.1:0").unwrap();
        let site = Site { port: door.local_addr().unwrap().port(), asked: Arc::default() };
        let asked = Arc::clone(&site.asked);
        std::thread::spawn(move || {
            for stream in door.incoming() {
                let (stream, asked) = (stream.unwrap(), Arc::clone(&asked));
                std::thread::spawn(move || drop(serve(stream, &asked)));
            }
        });
        site
    }
    fn at(&self, path: &str) -> String {
        format!("http://localhost:{}{path}", self.port)
    }
    fn last(&self) -> String {
        String::from_utf8_lossy(self.asked.lock().unwrap().last().unwrap()).into_owned()
    }
}
fn serve(mut to: TcpStream, asked: &Mutex<Vec<Vec<u8>>>) -> std::io::Result<()> {
    let mut from = BufReader::new(to.try_clone()?);
    let (mut all, mut length) = (String::new(), 0);
    loop {
        let mut line = String::new();
        if from.read_line(&mut line)? == 0 {
            return Ok(());
        }
        if let Some(n) = line.strip_prefix("Content-Length: ") {
            length = n.trim().parse().unwrap();
        }
        all += &line;
        if line == "\r\n" {
            break;
        }
    }
    let path = all.split(' ').nth(1).unwrap().to_string();
    if path == "/full" {
        // It does not even look at the body.
        return to.write_all(b"HTTP/1.1 413 Too Large\r\nContent-Length: 3\r\n\r\nno!");
    }
    let mut body = vec![0; length];
    from.read_exact(&mut body)?;
    asked.lock().unwrap().push([all.as_bytes(), &body].concat());
    let answer = |more: &str, body: &str| format!("HTTP/1.1 200 OK\r\n{more}\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    match path.as_str() {
        "/json" => to.write_all(answer("Content-Type: application/json\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2", "{\"grün\":[1,true]}").as_bytes()),
        "/moved" => to.write_all(b"HTTP/1.1 301 Moved\r\nLocation: /json\r\nContent-Length: 0\r\n\r\n"),
        "/none" => to.write_all(b"HTTP/1.1 204 No Content\r\n\r\n"),
        "/bad" => to.write_all(b"HTTP/1.1 500 Oh\r\nContent-Length: 4\r\n\r\noops"),
        "/early" => to.write_all(b"HTTP/1.1 103 Early Hints\r\nLink: x\r\n\r\nHTTP/1.1 200 OK\r\n\r\nuntil the end"),
        "/image" => { to.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 4\r\n\r\n\x89PNG") }
        "/pieces" => {
            to.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: text/plain\r\n\r\n6\r\nall is\r\n")?;
            std::thread::sleep(Duration::from_millis(300));
            to.write_all(b"5\r\n well\r\n0\r\n\r\n")
        }
        "/broken" => to.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 50\r\n\r\nonly this"),
        "/endless" => {
            to.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n")?;
            for n in 0..400 {
                write!(to, "data: {n}\n\n")?;
                std::thread::sleep(Duration::from_millis(100));
            }
            Ok(())
        }
        "/quiet" => { std::thread::sleep(Duration::from_secs(40)); Ok(()) }
        "/large" | "/film" => {
            let kind = if path == "/large" { "text/plain" } else { "video/mp4" };
            write!(to, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: 50000000\r\n\r\n")?;
            let some = b"\"a line\"\n".repeat(10_000);
            let mut left = 50_000_000;
            while left > 0 {
                let n = some.len().min(left);
                to.write_all(&some[..n])?;
                left -= n;
            }
            Ok(())
        }
        "/ssh" => to.write_all(b"SSH-2.0-OpenSSH_10\r\n"),
        _ => to.write_all(answer("Server: test", "hello").as_bytes()),
    }
}

/// A folder where Stoker and Flue would keep their things.
struct World(PathBuf);
impl World {
    fn new(name: &str) -> Self {
        let root = PathBuf::from(format!("/tmp/karvan-{name}-{}", std::process::id()));
        fs::create_dir_all(root.join("run")).unwrap();
        fs::create_dir_all(root.join("var/lib/flue")).unwrap();
        World(root)
    }
    fn flue(&self, says: &Value) {
        fs::write(self.0.join("var/lib/flue/addresses.json"), says.to_string()).unwrap();
    }
    fn stoker(&self, says: Value) {
        let door = UnixListener::bind(self.0.join("run/stoker.sock")).unwrap();
        std::thread::spawn(move || {
            for stream in door.incoming() {
                let mut stream = stream.unwrap();
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).unwrap();
                assert_eq!(line, "{\"do\":\"list\"}\n");
                writeln!(stream, "{}", json!({ "ok": { "services": says, "broken": [] } })).unwrap();
            }
        });
    }
    fn run(&self, question: &Value, file: Option<&Path>) -> Output {
        let mut child = Command::new(program()).args(file).env("STOKER_ROOT", &self.0).env("FLUE_ROOT", &self.0).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        writeln!(child.stdin.take().unwrap(), "{question}").unwrap();
        child.wait_with_output().unwrap()
    }
    fn ask(&self, question: &Value, file: Option<&Path>) -> Value {
        let out = self.run(question, file);
        assert!(out.status.success() && out.stderr.is_empty() && out.stdout.ends_with(b"\n") && out.stdout.len() < 2_000_000, "{question}: {} bytes, {}", out.stdout.len(), String::from_utf8_lossy(&out.stderr));
        serde_json::from_slice::<Value>(&out.stdout).unwrap()["ok"].take()
    }
    fn send(&self, method: &str, url: &str, more: Value) -> Value {
        let mut wish = json!({ "do": "send", "method": method, "url": url });
        wish.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        self.ask(&wish, None)
    }
    fn get(&self, url: &str) -> Value {
        let mut says = self.send("GET", url, json!({}));
        assert!(says["failed"].is_null(), "{url}: {says}");
        says["answer"].take()
    }
    fn fails(&self, url: &str, more: Value) -> (String, String) {
        let says = self.send("GET", url, more);
        let part = |name: &str| says["failed"][name].as_str().unwrap_or_else(|| panic!("{url} did not fail: {says}")).to_string();
        (part("kind"), part("message"))
    }
}
impl Drop for World {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn sends_what_the_window_says() {
    let (site, world) = (Site::new(), World::new("sends"));
    let says = world.send("POST", &site.at("/orders?a=b c"), json!({ "headers": [["X-Key", "s3cret"], ["Content-Type", "application/json"]], "body": "{\"grün\":1}" }));
    assert_eq!((says["answer"]["status"].as_u64(), says["answer"]["text"].as_str()), (Some(200), Some("hello")));
    let asked = site.last();
    assert!(asked.starts_with(&format!("POST /orders?a=b%20c HTTP/1.1\r\nHost: localhost:{}\r\nUser-Agent: Karvan/", site.port)), "{asked}");
    assert!(asked.contains("X-Key: s3cret\r\n") && asked.contains("Content-Length: 11\r\n") && asked.ends_with("\r\n\r\n{\"grün\":1}"), "{asked}");
    world.get(&site.at("/"));
    assert!(!site.last().contains("Content-Length"), "{}", site.last());
    world.send("PURGE", &format!("http://127.0.0.1:{}", site.port), json!({}));
    assert!(site.last().starts_with("PURGE / HTTP/1.1\r\n"));
}

#[test]
fn shows_each_kind_of_answer() {
    let (site, world) = (Site::new(), World::new("shows"));
    let json = world.get(&site.at("/json"));
    assert_eq!((json["text"].as_str(), json["bytes"].as_u64(), json["cut"].as_bool()), (Some("{\"grün\":[1,true]}"), Some(18), Some(false)));
    assert_eq!(json["headers"], json!([["Content-Type", "application/json"], ["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"], ["Content-Length", "18"]]));
    assert!(json["times"]["find"] == 0.0 && json["times"]["safe"] == 0.0 && json["times"]["wait"].as_f64().unwrap() > 0.0, "{}", json["times"]);
    let image = world.get(&site.at("/image"));
    assert_eq!((image["image"].as_str(), &image["text"]), (Some("data:image/png;base64,iVBORw=="), &Value::Null));
    let pieces = world.get(&site.at("/pieces"));
    assert_eq!(pieces["text"], "all is well");
    assert!(pieces["times"]["load"].as_f64().unwrap() > 250.0, "{}", pieces["times"]);
    let moved = world.get(&site.at("/moved"));
    assert_eq!((moved["status"].as_u64(), moved["bytes"].as_u64()), (Some(301), Some(0)), "it goes nowhere by itself");
    assert_eq!((world.get(&site.at("/none"))["status"].as_u64(), world.get(&site.at("/bad"))["text"].as_str()), (Some(204), Some("oops")));
    assert_eq!(world.get(&site.at("/early"))["text"], "until the end");
    let head = world.send("HEAD", &site.at("/json"), json!({}));
    assert_eq!((head["answer"]["status"].as_u64(), head["answer"]["bytes"].as_u64()), (Some(200), Some(0)));
}

#[test]
fn keeps_what_came_before_it_broke() {
    let (site, world) = (Site::new(), World::new("breaks"));
    let broken = world.get(&site.at("/broken"));
    assert_eq!((broken["text"].as_str(), broken["cut"].as_bool(), broken["bytes"].as_u64()), (Some("only this"), Some(true), Some(50)));
    assert!(broken["broke"].as_str().unwrap().contains("broke off"));
    let begun = Instant::now();
    let endless = world.get(&site.at("/endless"));
    assert!(endless["text"].as_str().unwrap().starts_with("data: 0\n\ndata: 1") && endless["broke"].as_str().unwrap().contains("30 seconds"), "{}", endless["broke"]);
    assert!((29..34).contains(&begun.elapsed().as_secs()));
}

#[test]
fn stays_small_with_large_answers() {
    let (site, world) = (Site::new(), World::new("large"));
    // It is all quotes and new lines, which take two letters each in JSON.
    let large = world.get(&site.at("/large"));
    assert!(large["cut"] == true && large["bytes"] == 50_000_000 && large["text"].as_str().unwrap().len() > 400_000);
    let film = world.get(&site.at("/film"));
    assert_eq!((&film["text"], film["cut"].as_bool(), film["bytes"].as_u64()), (&Value::Null, Some(true), Some(50_000_000)));
    // While it waits for more, or for somebody to take the large answer, all of its memory is in use.
    let mb = |path: &str| {
        let mut child = Command::new(program()).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        writeln!(child.stdin.take().unwrap(), "{}", json!({ "do": "send", "method": "GET", "url": site.at(path) })).unwrap();
        std::thread::sleep(Duration::from_millis(1500));
        let about = fs::read_to_string(format!("/proc/{}/status", child.id())).unwrap();
        child.kill().unwrap();
        child.wait().unwrap();
        about.lines().find_map(|l| l.strip_prefix("VmHWM:")).unwrap().trim().trim_end_matches(" kB").parse::<f64>().unwrap() / 1000.0
    };
    let (small, large) = (mb("/endless"), mb("/large"));
    println!("{small:.1} MB with a small answer, {large:.1} MB with a large one");
    assert!(small > 0.5 && large > 1.0, "it did not measure");
    assert!(std::env::var("KARVAN_BIN").unwrap().ends_with("played") || (small < 5.0 && large < 12.0));
}

#[test]
fn says_why_it_did_not_arrive() {
    let (site, world) = (Site::new(), World::new("fails"));
    let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let is = |url: &str, kind: &str, words: &str| {
        let (k, message) = world.fails(url, json!({}));
        assert!(k == kind && message.contains(words), "{url}: {k}, {message}");
    };
    is(&format!("http://localhost:{free}/"), "missing", &format!("Nothing listens on port {free}"));
    is("http://no-such-name.invalid/", "missing", "No server has the name no-such-name.invalid");
    is(&site.at("/ssh"), "other", "not as a web server");
    is("ftp://x/", "invalid", "no web address");
    is("http://me:key@x/", "invalid", "Authorization");
    is(&format!("https://localhost:{}/", site.port), "other", "");
    assert_eq!(world.fails(&site.at("/"), json!({ "headers": [["X", "a\r\nY: b"]] })).0, "invalid");
    let begun = Instant::now();
    is(&site.at("/quiet"), "other", "did not answer in time");
    assert!((29..34).contains(&begun.elapsed().as_secs()));
}

#[test]
fn takes_a_file_as_the_body() {
    let (site, world) = (Site::new(), World::new("file"));
    let file = world.0.join("door.bin");
    let bytes: Vec<u8> = (0..300_000u32).map(|n| n as u8).collect();
    fs::write(&file, &bytes).unwrap();
    let wish = |path: &str| json!({ "do": "send", "method": "PUT", "url": site.at(path), "headers": [["Content-Type", "image/jpeg"]] });
    assert_eq!(world.ask(&wish("/door"), Some(&file))["answer"]["status"], 200);
    assert!(site.asked.lock().unwrap().last().unwrap().ends_with(&[b"\r\n\r\n", &bytes[..]].concat()));
    let full = world.ask(&wish("/full"), Some(&file));
    assert!(full["answer"]["status"] == 413 || full["failed"]["message"].as_str().unwrap().contains("hung up"), "{full}");
    assert_eq!(world.ask(&wish("/"), Some(&world.0.join("gone")))["failed"]["kind"], "missing");
    assert_eq!(world.ask(&wish("/"), Some(&world.0))["failed"]["kind"], "invalid");
}

#[test]
fn exports_all_of_an_answer() {
    let (site, world) = (Site::new(), World::new("saves"));
    let save = |method: &str, path: &str| world.run(&json!({ "do": "save", "method": method, "url": site.at(path) }), None);
    let film = save("GET", "/film");
    assert!(film.status.success() && film.stdout.len() == 50_000_000 && film.stderr.is_empty());
    for (method, path, words) in [("GET", "/bad", "was 500"), ("POST", "/", "Only the answer to a GET"), ("GET", "/broken", "Not all of it")] {
        let out = save(method, path);
        let says: Value = serde_json::from_slice(&out.stderr).unwrap();
        assert!(!out.status.success() && says["error"]["message"].as_str().unwrap().contains(words), "{path}: {says}");
    }
}

#[test]
fn knows_the_apps_of_this_device() {
    let (site, world) = (Site::new(), World::new("apps"));
    let empty = world.ask(&json!({ "do": "apps" }), None);
    assert!(empty["apps"] == json!([]) && empty["ports"].as_array().unwrap().contains(&site.port.into()), "{empty}");
    let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    world.stoker(json!([
        { "name": "shop", "title": "Shop", "phase": "running", "ports": [site.port] },
        { "name": "blog", "title": null, "phase": "stopped", "ports": [free] },
    ]));
    world.flue(&json!({ "http": site.port, "https": null, "site": [{ "host": "shop.local", "app": "shop", "certificate": null, "route": [] }], "forward": [] }));
    let all = world.ask(&json!({ "do": "apps" }), None);
    assert_eq!(all["apps"], json!([
        { "name": "shop", "title": "Shop", "port": site.port, "running": true, "address": format!("http://shop.local:{}", site.port) },
        { "name": "blog", "title": "blog", "port": free, "running": false, "address": null },
    ]));
    assert!(!all["ports"].as_array().unwrap().contains(&site.port.into()));
    // No server in the network knows this name, but Flue does.
    world.get(&format!("http://shop.local:{}/x", site.port));
    assert!(site.last().contains(&format!("Host: shop.local:{}\r\n", site.port)));
    // The app went to another port since the request was saved.
    let moved = world.send("GET", &format!("http://localhost:{free}/"), json!({ "app": { "name": "shop", "title": "Shop" } }));
    assert_eq!((moved["answer"]["status"].as_u64(), moved["answer"]["port"].as_u64()), (Some(200), Some(site.port.into())), "{moved}");
    let (kind, message) = world.fails(&format!("http://localhost:{free}/"), json!({ "app": { "name": "blog", "title": "Blog" } }));
    assert_eq!((kind.as_str(), message.as_str()), ("missing", "Blog does not run. Start it in the Service Manager"));
}

struct Safe(Child, u16);
impl Safe {
    /// A server with a certificate that it made itself.
    fn new(root: &Path) -> Self {
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let run = |args: &str| { let mut c = Command::new("openssl"); c.args(args.split(' ')).current_dir(root).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()); c };
        assert!(run("req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout key.pem -out cert.pem -days 30 -subj /CN=safe.local -addext subjectAltName=DNS:safe.local,DNS:localhost").status().unwrap().success());
        let child = run(&format!("s_server -accept 127.0.0.1:{port} -key key.pem -cert cert.pem -www")).spawn().unwrap();
        let begun = Instant::now();
        while TcpStream::connect(("127.0.0.1", port)).is_err() {
            assert!(begun.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(50));
        }
        Safe(child, port)
    }
}
impl Drop for Safe {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn speaks_https_and_looks_at_the_certificate() {
    let world = World::new("https");
    let safe = Safe::new(&world.0);
    let url = format!("https://localhost:{}/", safe.1);
    let (kind, message) = world.fails(&url, json!({}));
    assert!(kind == "denied" && message.contains("Nobody this device trusts"), "{message}");
    let took = world.send("GET", &url, json!({ "any_certificate": true }));
    assert!(took["answer"]["status"] == 200 && took["answer"]["times"]["safe"].as_f64().unwrap() > 0.0, "{took}");
    // One that Flue made for a name of this device needs no question.
    world.flue(&json!({ "http": 80, "https": safe.1, "site": [{ "host": "safe.local", "app": null, "certificate": "home", "route": [] }] }));
    assert_eq!(world.get(&format!("https://safe.local:{}/", safe.1))["status"], 200);
    // One that somebody put there has to be right.
    world.flue(&json!({ "http": 80, "https": safe.1, "site": [{ "host": "safe.local", "app": null, "certificate": "mine", "route": [] }] }));
    assert_eq!(world.fails(&format!("https://safe.local:{}/", safe.1), json!({})).0, "denied");
}

#[test]
fn guards_the_file_with_the_keys() {
    let world = World::new("guard");
    let file = world.0.join("Requests.json");
    let guard = |file: &Path| world.run(&json!({ "do": "guard" }), Some(file)).stdout;
    assert_eq!(guard(&file), b"{\"ok\":null}\n", "no file is no harm");
    fs::write(&file, "{}").unwrap();
    fs::set_permissions(&file, PermissionsExt::from_mode(0o644)).unwrap();
    assert_eq!(guard(&file), b"{\"ok\":null}\n");
    assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
}

#[test]
fn answers_odd_questions() {
    let world = World::new("odd");
    for odd in ["", "{", "{\"do\":\"dance\"}", "{\"do\":\"send\"}"] {
        let mut child = Command::new(program()).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        child.stdin.take().unwrap().write_all(odd.as_bytes()).unwrap();
        let says: Value = serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap();
        assert_eq!(says["error"]["kind"], "invalid", "{odd}");
    }
    let version = Command::new(program()).arg("version").output().unwrap();
    assert_eq!(String::from_utf8(version.stdout).unwrap(), format!("{}\n", env!("CARGO_PKG_VERSION")));
    assert!(!Command::new(program()).args(["a", "b"]).status().unwrap().success());
    drop(world);
}

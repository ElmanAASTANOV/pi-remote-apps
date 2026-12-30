//! Runs the real program, with small apps behind it and visitors in front.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Output, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::time::{Duration, Instant};

static NUMBER: AtomicUsize = AtomicUsize::new(0);

fn free_port() -> u16 {
    TcpListener::bind("[::]:0").unwrap().local_addr().unwrap().port()
}

fn until(what: &str, mut is: impl FnMut() -> bool) {
    let start = Instant::now();
    while !is() {
        assert!(start.elapsed() < Duration::from_secs(15), "never happened: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn program() -> String {
    std::env::var("FLUE_BIN").unwrap_or(env!("CARGO_BIN_EXE_flue").into())
}

struct Bench {
    root: PathBuf,
    http: u16,
    https: u16,
    flue: Child,
}

impl Bench {
    /// `settings` comes after the ports. HTTP and HTTPS inside it become the numbers.
    fn new(settings: &str) -> Bench {
        let root = std::env::temp_dir().join(format!("flue-test-{}-{}", std::process::id(), NUMBER.fetch_add(1, Relaxed)));
        fs::create_dir_all(root.join("etc/flue/certificates")).unwrap();
        fs::create_dir_all(root.join("var/lib/flue")).unwrap();
        let (http, https) = (free_port(), free_port());
        let b = Bench { flue: Command::new("true").spawn().unwrap(), root, http, https };
        b.write(settings);
        let flue = Command::new(program()).arg("serve").env("FLUE_ROOT", &b.root).spawn().unwrap();
        let mut b = b;
        b.flue = flue;
        until("Flue answers", || b.run(&["status"], "").status.success());
        b
    }

    fn write(&self, settings: &str) {
        let top = if settings.contains("http = ") { String::new() } else { format!("http = {}\nhttps = {}\nnames = false\n", self.http, self.https) };
        fs::write(self.root.join("etc/flue/flue.toml"), format!("{top}{settings}")).unwrap();
    }

    fn run(&self, args: &[&str], input: &str) -> Output {
        let mut child = Command::new(program()).args(args).env("FLUE_ROOT", &self.root).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let _ = child.stdin.take().unwrap().write_all(input.as_bytes());
        child.wait_with_output().unwrap()
    }
    fn ok(&self, args: &[&str], input: &str) -> String {
        let out = self.run(args, input);
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap().trim().into()
    }
    fn fails(&self, args: &[&str], input: &str) -> String {
        let out = self.run(args, input);
        assert!(!out.status.success(), "{args:?} should fail");
        String::from_utf8(out.stderr).unwrap().trim().into()
    }
    fn status(&self) -> Value {
        serde_json::from_str(&self.ok(&["status", "--json"], "")).unwrap()
    }
    fn site(&self, host: &str) -> Value {
        self.status()["sites"].as_array().unwrap().iter().find(|s| s["host"] == host).unwrap()["count"].clone()
    }

    fn visit(&self) -> Visitor {
        Visitor::new(TcpStream::connect(("127.0.0.1", self.http)).unwrap())
    }
    /// One request on a connection of its own.
    fn get(&self, host: &str, path: &str, headers: &str) -> Answer {
        self.visit().ask("GET", host, path, headers, b"")
    }
    fn code(&self, host: &str, path: &str, headers: &str) -> u16 {
        self.get(host, path, headers).code
    }
}

impl Drop for Bench {
    fn drop(&mut self) {
        unsafe { libc::kill(self.flue.id() as i32, libc::SIGTERM) };
        let _ = self.flue.wait();
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[derive(Debug)]
struct Answer {
    code: u16,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

impl Answer {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into()
    }
    fn header(&self, name: &str) -> &str {
        self.headers.get(name).map_or("", String::as_str)
    }
}

/// Reads and writes HTTP by hand, so that nothing smooths over our mistakes.
struct Visitor<S: Read + Write = TcpStream>(BufReader<S>);

impl<S: Read + Write> Visitor<S> {
    fn new(line: S) -> Self {
        Visitor(BufReader::new(line))
    }
    fn send(&mut self, method: &str, host: &str, path: &str, headers: &str, body: &[u8]) {
        let size = if body.is_empty() { String::new() } else { format!("Content-Length: {}\r\n", body.len()) };
        self.0.get_mut().write_all(format!("{method} {path} HTTP/1.1\r\nHost: {host}\r\n{size}{headers}\r\n").as_bytes()).unwrap();
        self.0.get_mut().write_all(body).unwrap();
    }
    fn ask(&mut self, method: &str, host: &str, path: &str, headers: &str, body: &[u8]) -> Answer {
        self.send(method, host, path, headers, body);
        self.answer(method == "HEAD")
    }
    fn line(&mut self) -> String {
        let mut line = String::new();
        self.0.read_line(&mut line).unwrap();
        line.trim_end().into()
    }
    fn head(&mut self) -> Answer {
        let first = self.line();
        let code = first.split(' ').nth(1).unwrap_or_else(|| panic!("no answer: {first:?}")).parse().unwrap();
        let mut headers = HashMap::new();
        loop {
            let line = self.line();
            let Some((k, v)) = line.split_once(": ") else { break };
            headers.insert(k.to_lowercase(), v.to_string());
        }
        Answer { code, headers, body: Vec::new() }
    }
    fn chunk(&mut self) -> Vec<u8> {
        let size = usize::from_str_radix(&self.line(), 16).unwrap();
        let mut piece = vec![0; size + 2];
        self.0.read_exact(&mut piece).unwrap();
        piece.truncate(size);
        piece
    }
    fn answer(&mut self, head: bool) -> Answer {
        let mut a = self.head();
        if head || matches!(a.code, 101 | 204 | 304) {
            return a;
        }
        if a.header("transfer-encoding") == "chunked" {
            loop {
                let piece = self.chunk();
                if piece.is_empty() {
                    return a;
                }
                a.body.extend(piece);
            }
        }
        a.body = vec![0; a.header("content-length").parse().unwrap()];
        self.0.read_exact(&mut a.body).unwrap();
        a
    }
}

struct Asked {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

/// An app behind Flue. It hangs up and frees its port when it is dropped.
struct App {
    port: u16,
    asked: Arc<AtomicUsize>,
    lines: Arc<AtomicUsize>,
    over: Arc<AtomicBool>,
}

impl App {
    fn new(answer: impl Fn(&Asked, &mut TcpStream) + Send + Sync + 'static) -> App {
        App::at(0, answer)
    }
    fn at(port: u16, answer: impl Fn(&Asked, &mut TcpStream) + Send + Sync + 'static) -> App {
        let listener = TcpListener::bind(("127.0.0.1", port)).unwrap();
        let app = App { port: listener.local_addr().unwrap().port(), asked: Arc::default(), lines: Arc::default(), over: Arc::default() };
        let (asked, lines, over, answer) = (app.asked.clone(), app.lines.clone(), app.over.clone(), Arc::new(answer));
        std::thread::spawn(move || {
            for line in listener.incoming().flatten() {
                if over.load(Relaxed) {
                    return;
                }
                lines.fetch_add(1, Relaxed);
                let (asked, answer, over) = (asked.clone(), answer.clone(), over.clone());
                std::thread::spawn(move || {
                    let mut read = BufReader::new(line.try_clone().unwrap());
                    let mut line = line;
                    let mut next = || {
                        let mut l = String::new();
                        read.read_line(&mut l).ok().filter(|n| *n > 0)?;
                        let mut first = l.split(' ').map(String::from);
                        let mut a = Asked { method: first.next()?, path: first.next()?, headers: HashMap::new(), body: Vec::new() };
                        loop {
                            let mut l = String::new();
                            read.read_line(&mut l).ok()?;
                            let Some((k, v)) = l.trim_end().split_once(": ") else { break };
                            assert!(a.headers.insert(k.to_lowercase(), v.into()).is_none(), "{k} is there twice");
                        }
                        a.body = vec![0; a.headers.get("content-length").map_or(0, |n| n.parse().unwrap())];
                        read.read_exact(&mut a.body).ok()?;
                        Some(a)
                    };
                    while let Some(a) = next() {
                        if over.load(Relaxed) {
                            return;
                        }
                        asked.fetch_add(1, Relaxed);
                        answer(&a, &mut line);
                    }
                });
            }
        });
        app
    }
    /// Says its name, and what it was asked.
    fn named(name: &'static str) -> App {
        App::new(move |a, to| say(to, "Content-Type: text/plain\r\n", format!("{name} {} {}", a.method, a.path).as_bytes()))
    }
    fn count(&self) -> usize {
        self.asked.load(Relaxed)
    }
}

impl Drop for App {
    fn drop(&mut self) {
        self.over.store(true, Relaxed);
        let _ = TcpStream::connect(("127.0.0.1", self.port));
        std::thread::sleep(Duration::from_millis(30));
    }
}

fn say(to: &mut TcpStream, headers: &str, body: &[u8]) {
    let _ = to.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n{headers}\r\n", body.len()).as_bytes()).and_then(|()| to.write_all(body));
}

fn site(host: &str, app: &App, more: &str) -> String {
    format!("[[site]]\nhost = \"{host}\"\n[[site.route]]\nto = [\"127.0.0.1:{}\"]\n{more}\n", app.port)
}

fn unzip(data: &[u8]) -> Vec<u8> {
    let mut child = Command::new("gzip").arg("-dc").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let (mut to, data) = (child.stdin.take().unwrap(), data.to_vec());
    std::thread::spawn(move || to.write_all(&data).unwrap());
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success());
    out.stdout
}

#[test]
fn passes_requests_on_and_tells_the_truth_about_the_visitor() {
    let app = App::new(|a, to| {
        if a.method == "HEAD" {
            return to.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 77\r\n\r\n").unwrap();
        }
        let mut lines: Vec<String> = a.headers.iter().map(|(k, v)| format!("{k}: {v}")).collect();
        lines.sort();
        say(to, "X-Hop: 1\r\nConnection: x-hop\r\nKeep-Alive: timeout=5\r\nX-Own: yes\r\n", format!("{} {}\n{}\n{}", a.method, a.path, lines.join("\n"), a.body.len()).as_bytes());
    });
    let b = Bench::new(&site("app.local", &app, ""));
    let mut v = b.visit();
    let lie = "X-Forwarded-For: 1.2.3.4\r\nX-Real-IP: 1.2.3.4\r\nX-Forwarded-Proto: https\r\nForwarded: for=1.2.3.4\r\nX-API-Client: root\r\nConnection: x-secret\r\nX-Secret: 1\r\nCookie: a=b\r\n";
    let a = v.ask("GET", &format!("APP.local:{}", b.http), "/some/page?x=%2F&y", lie, b"");
    assert_eq!(a.code, 200);
    let text = a.text();
    assert!(text.starts_with("GET /some/page?x=%2F&y\n"), "{text}");
    for line in ["x-forwarded-for: 127.0.0.1", "x-real-ip: 127.0.0.1", "x-forwarded-proto: http", "cookie: a=b", &format!("host: APP.local:{}", b.http)] {
        assert!(text.lines().any(|l| l == line), "{line} is missing in\n{text}");
    }
    assert!(!text.contains("1.2.3.4") && !text.contains("x-secret") && !text.contains("x-api-client"), "{text}");
    assert_eq!((a.header("x-own"), a.header("x-hop"), a.header("keep-alive")), ("yes", "", ""));
    // The same connection goes on, on both sides.
    let large = vec![7u8; 3_000_000];
    assert!(v.ask("POST", "app.local", "/up", "", &large).text().ends_with("\n3000000"));
    assert_eq!(v.ask("HEAD", "app.local", "/", "", b"").header("content-length"), "77");
    assert_eq!(app.lines.load(Relaxed), 1, "it should keep its connection to the app");
    assert_eq!(b.code("other.local", "/", ""), 404);
    assert_eq!(b.site("app.local")["requests"], 3);
}

#[test]
fn shares_visitors_between_copies_and_skips_one_that_is_down() {
    let (one, two) = (App::named("one"), App::named("two"));
    let b = Bench::new(&format!("[[site]]\nhost = \"*\"\n[[site.route]]\nto = [\"127.0.0.1:{}\", \"127.0.0.1:{}\"]\n", one.port, two.port));
    let ask = || b.get("x", "/", "").text().split(' ').next().unwrap().to_string();
    assert_eq!([ask(), ask(), ask(), ask()], ["one", "two", "one", "two"]);
    let port = two.port;
    drop(two);
    std::thread::sleep(Duration::from_millis(50));
    assert!((0..10).all(|_| ask() == "one"), "nobody may notice");
    let down = || b.status()["targets"].as_array().unwrap().iter().filter(|t| t["down"] == true).count();
    assert_eq!(down(), 1);
    let two = App::at(port, |_, to| say(to, "", b"two is back"));
    until("the second one gets visitors again", || ask() == "two");
    assert_eq!(down(), 0);
    drop((one, two));
    let a = b.get("x", "/", "");
    assert_eq!(a.code, 502);
    assert!(a.text().contains("does not answer"));
}

#[test]
fn tells_which_copy_got_which_request() {
    let (one, two) = (App::named("one"), App::named("two"));
    let b = Bench::new(&format!("[[site]]\nhost = \"*\"\n[[site.route]]\nto = [\"127.0.0.1:{}\", \"127.0.0.1:{}\"]\n[[site]]\nhost = \"keys\"\n[[site.route]]\nto = [\"127.0.0.1:{}\"]\napi_key = true\n", one.port, two.port, one.port));
    // The bench has asked for the status already. Requests from before a new look at it count too.
    b.get("x", "/first?token=secret", "");
    b.visit().ask("POST", "x", "/second", "", b"hello");
    b.get("keys", "/third", "");
    let seen = b.status()["visits"].clone();
    let short: Vec<_> = seen.as_array().unwrap().iter().map(|v| (v["at"].as_str().unwrap(), v["method"].as_str().unwrap(), v["path"].as_str().unwrap(), v["to"].as_str().unwrap_or("Flue"), v["status"].as_u64().unwrap())).collect();
    let to = |a: &App| format!("127.0.0.1:{}", a.port);
    assert_eq!(short, [("*", "GET", "/first", to(&one).as_str(), 200), ("*", "POST", "/second", to(&two).as_str(), 200), ("keys", "GET", "/third", "Flue", 401)]);
    assert!(!seen.to_string().contains("secret"));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
    assert!(seen.as_array().unwrap().iter().all(|v| now - v["time"].as_u64().unwrap() < 60_000));
    (0..90).for_each(|i| drop(b.get("x", &format!("/{i}"), "")));
    let seen = b.status()["visits"].as_array().unwrap().clone();
    assert_eq!((seen.len(), seen[59]["path"].as_str(), seen[59]["n"].as_u64()), (60, Some("/89"), Some(93)));
}

#[test]
fn tells_everybody_the_addresses_but_no_more() {
    use std::os::unix::fs::PermissionsExt;
    let app = App::named("app");
    let b = Bench::new(&format!("{}\n[[forward]]\nport = {}\nto = [\"127.0.0.1:{}\"]\n", site("one.local", &app, "api_key = true\n"), free_port(), app.port));
    let file = b.root.join("var/lib/flue/addresses.json");
    let read = || serde_json::from_str::<Value>(&fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(read()["site"], json!([{ "host": "one.local", "app": null, "certificate": null, "route": [{ "path": "/", "to": [format!("127.0.0.1:{}", app.port)] }] }]));
    assert_eq!((read()["http"].as_u64(), read()["forward"].as_array().unwrap().len()), (Some(b.http.into()), 1));
    let mode = |p: &std::path::Path| fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!((mode(&file), mode(file.parent().unwrap())), (0o644, 0o711));
    b.write(&site("two.local", &app, ""));
    b.ok(&["reload"], "");
    assert_eq!(read()["site"][0]["host"], "two.local");
}

#[test]
fn asks_a_page_how_the_app_is() {
    let well = Arc::new(AtomicBool::new(true));
    let is = well.clone();
    let sick = App::new(move |a, to| if a.path == "/health" && !is.load(Relaxed) { to.write_all(b"HTTP/1.1 503 No\r\nContent-Length: 0\r\n\r\n").unwrap() } else { say(to, "", b"sick") });
    let fine = App::new(|_, to| say(to, "", b"fine"));
    let b = Bench::new(&format!("[[site]]\nhost = \"*\"\n[[site.route]]\nto = [\"127.0.0.1:{}\", \"127.0.0.1:{}\"]\nhealth = \"/health\"\n", sick.port, fine.port));
    until("it gets visitors while it is well", || b.get("x", "/", "").text() == "sick");
    well.store(false, Relaxed);
    until("it is found to be sick", || b.status()["targets"].as_array().unwrap().iter().any(|t| t["down"] == true));
    assert!((0..6).all(|_| b.get("x", "/", "").text() == "fine"));
    well.store(true, Relaxed);
    until("it is well again", || b.get("x", "/", "").text() == "sick");
}

#[test]
fn a_restart_of_the_app_goes_unnoticed_on_old_connections() {
    let app = App::named("first");
    let b = Bench::new(&site("*", &app, ""));
    let mut v = b.visit();
    assert_eq!(v.ask("GET", "x", "/", "", b"").code, 200);
    let port = app.port;
    drop(app);
    let _new = App::at(port, |_, to| say(to, "", b"second"));
    assert_eq!(v.ask("GET", "x", "/", "", b"").text(), "second");
}

#[test]
fn carries_websockets_and_streams() {
    let app = App::new(|a, to| {
        if a.headers.get("upgrade").is_some_and(|u| u == "websocket") {
            to.write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: x\r\n\r\nhello").unwrap();
            let mut piece = [0; 4];
            to.read_exact(&mut piece).unwrap();
            piece.reverse();
            to.write_all(&piece).unwrap();
            return to.shutdown(Shutdown::Both).unwrap();
        }
        assert!(!a.headers.contains_key("upgrade"));
        to.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n").unwrap();
        std::thread::sleep(Duration::from_millis(600));
        to.write_all(b"6\r\nsecond\r\n0\r\n\r\n").unwrap();
    });
    let b = Bench::new(&site("*", &app, ""));
    let mut v = b.visit();
    let a = v.ask("GET", "x", "/chat", "Connection: Upgrade\r\nUpgrade: websocket\r\n", b"");
    assert_eq!((a.code, a.header("sec-websocket-accept"), a.header("upgrade")), (101, "x", "websocket"));
    let mut got = [0; 5];
    v.0.read_exact(&mut got).unwrap();
    assert_eq!(&got, b"hello");
    v.0.get_mut().write_all(b"abcd").unwrap();
    let mut rest = String::new();
    v.0.read_to_string(&mut rest).unwrap();
    assert_eq!(rest, "dcba");
    // What the app has so far comes at once, also when it is made smaller on the way.
    for headers in ["", "Accept-Encoding: gzip\r\n"] {
        let (mut v, start) = (b.visit(), Instant::now());
        v.send("GET", "x", "/", headers, b"");
        assert_eq!(v.head().header("content-encoding"), if headers.is_empty() { "" } else { "gzip" });
        let mut all = v.chunk();
        assert!(start.elapsed() < Duration::from_millis(400), "{:?}", start.elapsed());
        loop {
            let more = v.chunk();
            if more.is_empty() { break }
            all.extend(more);
        }
        assert_eq!(if headers.is_empty() { all } else { unzip(&all) }, b"firstsecond");
    }
    until("the visitors have left", || b.status()["connections"] == 0);
}

/// A visitor who trusts Flue's own certificate, and nothing else.
fn trusting(b: &Bench, versions: &[&'static rustls::SupportedProtocolVersion]) -> Arc<rustls::ClientConfig> {
    use rustls::pki_types::{CertificateDer, pem::PemObject};
    let mut roots = rustls::RootCertStore::empty();
    roots.add(CertificateDer::from_pem_slice(b.ok(&["home-certificate"], "").as_bytes()).unwrap()).unwrap();
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    Arc::new(rustls::ClientConfig::builder_with_provider(provider).with_protocol_versions(versions).unwrap().with_root_certificates(roots).with_no_client_auth())
}

fn secure(b: &Bench, config: &Arc<rustls::ClientConfig>, name: &str) -> std::io::Result<Visitor<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>> {
    let line = TcpStream::connect(("127.0.0.1", b.https))?;
    let mut s = rustls::StreamOwned::new(rustls::ClientConnection::new(config.clone(), name.to_string().try_into().unwrap()).unwrap(), line);
    while s.conn.is_handshaking() {
        s.conn.complete_io(&mut s.sock)?;
    }
    Ok(Visitor::new(s))
}

#[test]
fn speaks_https_with_certificates_of_its_own_and_others() {
    let app = App::new(|a, to| say(to, "", a.headers["x-forwarded-proto"].as_bytes()));
    let secure_site = |host: &str, name: &str| site(host, &app, "").replace("[[site.route]]", &format!("certificate = \"{name}\"\n[[site.route]]"));
    let b = Bench::new(&(secure_site("app.local", "home") + &site("plain.local", &app, "")));
    for version in [&rustls::version::TLS13, &rustls::version::TLS12] {
        let config = trusting(&b, &[version]);
        let mut v = secure(&b, &config, "app.local").unwrap();
        assert_eq!(v.ask("GET", "app.local", "/", "", b"").text(), "https");
        assert_eq!(v.ask("GET", "plain.local", "/", "", b"").code, 421);
        drop(v);
        // Who comes back has an easier start.
        let v = secure(&b, &config, "app.local").unwrap();
        assert_eq!(v.0.get_ref().conn.handshake_kind(), Some(rustls::HandshakeKind::Resumed), "{version:?}");
        assert!(secure(&b, &config, "other.local").is_err(), "nobody may get a certificate for another name");
    }
    let a = b.get("app.local", "/a?b=c", "");
    assert_eq!((a.code, a.header("location")), (308, format!("https://app.local:{}/a?b=c", b.https).as_str()));
    let list: Value = serde_json::from_str(&b.ok(&["certificates"], "")).unwrap();
    assert_eq!((list.as_array().unwrap().len(), &list[0]["hosts"], &list[0]["home"]), (1, &json!(["app.local"]), &json!(true)));
    // Under any name, even the bare address, a device at home learns how to trust it.
    let page = b.get("127.0.0.1", "/.flue/trust", "");
    assert_eq!((page.code, page.header("content-type")), (200, "text/html; charset=utf-8"));
    assert!(page.text().contains(&format!("https://app.local:{}/.flue/ok", b.https)) && !page.text().contains("%HOST") && !page.text().contains("%NAME"));
    let file = b.get("app.local", "/.flue/flue-home.crt", "");
    assert_eq!((file.header("content-type"), file.text().trim()), ("application/x-x509-ca-cert", b.ok(&["home-certificate"], "").as_str()));
    assert_eq!(secure(&b, &trusting(&b, &[&rustls::version::TLS13]), "app.local").unwrap().ask("GET", "app.local", "/.flue/ok", "", b"").code, 200);
    assert_ne!(b.code("127.0.0.1", "/.flue/ok", ""), 200, "only a safe visit proves anything");
    assert!(page.text().contains("sure=''") && !page.text().contains("%CHECK"), "without names, nobody finds a new name");
    // With names, the page asks for one that no browser ever met. Only real trust opens that.
    let own = format!("http = {}\nhttps = {}\nnames = true\n", b.http, b.https);
    b.write(&(own + &secure_site("app.local", "home")));
    b.ok(&["reload"], "");
    assert!(b.get("127.0.0.1", "/.flue/trust", "").text().contains(&format!("https://*.flue-check.local:{}/.flue/ok", b.https)));
    let new = "c123.flue-check.local";
    assert_eq!(secure(&b, &trusting(&b, &[&rustls::version::TLS13]), new).unwrap().ask("GET", new, "/.flue/ok", "", b"").code, 200);
    b.write(&secure_site("app.local", "home"));
    b.ok(&["reload"], "");
    // A certificate from somewhere else. Flue's own will do, under another name.
    let read = |end| fs::read_to_string(b.root.join(format!("var/lib/flue/app.local.{end}"))).unwrap();
    let both = read("pem") + &read("key");
    let about: Value = serde_json::from_str(&b.ok(&["certificate", "add", "mine"], &both)).unwrap();
    assert_eq!(about["hosts"], json!(["app.local"]));
    assert!(b.fails(&["certificate", "add", "bad"], &read("pem")).contains("no key"));
    assert!(b.fails(&["certificate", "add", "../x"], &both).contains("not a name"));
    b.write(&secure_site("app.local", "mine"));
    b.ok(&["reload"], "");
    let config = trusting(&b, &[&rustls::version::TLS13]);
    assert_eq!(secure(&b, &config, "app.local").unwrap().ask("GET", "app.local", "/", "", b"").code, 200);
    assert!(b.fails(&["certificate", "remove", "mine"], "").contains("still uses"));
    let list: Value = serde_json::from_str(&b.ok(&["certificates"], "")).unwrap();
    assert_eq!(list[0]["name"], "mine");
    assert_eq!(b.code("127.0.0.1", "/.flue/trust", ""), 404, "there is nothing left to trust");
}

#[test]
fn serves_files() {
    let b = Bench::new("");
    let www = b.root.join("www");
    fs::create_dir_all(www.join("docs")).unwrap();
    let page = "<h1>Hello</h1>".repeat(500);
    fs::write(www.join("index.html"), &page).unwrap();
    fs::write(www.join("docs/index.html"), "docs").unwrap();
    fs::write(www.join(".git"), "secret").unwrap();
    let film: Vec<u8> = (0..700_000u32).map(|i| ((i * 31) >> 3) as u8).collect();
    fs::write(www.join("a film.mp4"), &film).unwrap();
    let app = App::named("api");
    b.write(&format!("[[site]]\nhost = \"www.local\"\nfiles = \"{}\"\n[[site.route]]\npath = \"/api\"\nto = [\"127.0.0.1:{}\"]\nstrip = true\n", www.display(), app.port));
    b.ok(&["reload"], "");
    let get = |path: &str, headers: &str| b.get("www.local", path, headers);
    let a = get("/", "");
    assert_eq!((a.code, a.header("content-type"), a.text() == page), (200, "text/html; charset=utf-8", true));
    let z = get("/", "Accept-Encoding: gzip, br\r\n");
    assert_eq!((z.header("content-encoding"), unzip(&z.body) == page.as_bytes()), ("gzip", true));
    assert!(z.body.len() < 500, "{}", z.body.len());
    assert_eq!(get("/", &format!("If-None-Match: {}\r\n", z.header("etag"))).code, 304);
    assert_eq!(get("/", &format!("If-Modified-Since: {}\r\n", a.header("last-modified"))).code, 304);
    let f = get("/a%20film.mp4", "Accept-Encoding: gzip\r\n");
    assert_eq!((f.header("content-type"), f.header("content-encoding"), f.body == film), ("video/mp4", "", true));
    let part = get("/a%20film.mp4", "Range: bytes=100000-299999\r\n");
    assert_eq!((part.code, part.header("content-range"), part.body == film[100_000..300_000]), (206, "bytes 100000-299999/700000", true));
    assert_eq!(get("/a%20film.mp4", "Range: bytes=700000-\r\n").code, 416);
    assert_eq!(get("/a%20film.mp4", "Range: bytes=0-1\r\nIf-Range: \"old\"\r\n").code, 200);
    assert_eq!((get("/docs", "").header("location").to_string(), get("/docs/", "").text()), ("/docs/".into(), "docs".into()));
    assert_eq!(get("//docs", "").header("location"), "/docs/", "never to a site called docs");
    for no in ["/.git", "/nothing", "/docs/../.git", "/%2e%2e/etc/passwd"] {
        assert!(matches!(get(no, "").code, 400 | 404), "{no}");
    }
    assert_eq!(b.visit().ask("POST", "www.local", "/", "", b"x").code, 405);
    assert_eq!(get("/api/x?y", "").text(), "api GET /x?y");
    assert_eq!(get("/api", "").text(), "api GET /");
}

#[test]
fn keeps_answers_that_may_be_kept() {
    let app = App::new(|a, to| {
        let control = if a.path.starts_with("/private") { "private, max-age=60" } else { "max-age=60" };
        say(to, &format!("Content-Type: text/html\r\nETag: \"1\"\r\nCache-Control: {control}\r\n"), "text ".repeat(1000).as_bytes());
    });
    let b = Bench::new(&site("*", &app, "cache = true"));
    let asked = |path: &str, headers: &str| {
        let before = app.count();
        assert_eq!(b.code("x", path, headers), 200);
        app.count() - before
    };
    assert_eq!([asked("/", ""), asked("/", ""), asked("/", "")], [1, 0, 0]);
    let a = b.get("x", "/", "");
    assert_eq!((a.header("age"), a.body.len()), ("0", 5000));
    assert_eq!([asked("/", "Accept-Encoding: gzip\r\n"), asked("/", "Accept-Encoding: gzip\r\n")], [1, 0]);
    assert_eq!(unzip(&b.get("x", "/", "Accept-Encoding: gzip\r\n").body).len(), 5000);
    assert_eq!(b.code("x", "/", "If-None-Match: \"1\"\r\n"), 304);
    let head = b.visit().ask("HEAD", "x", "/", "", b"");
    assert_eq!(head.header("content-length"), "5000");
    // Another page, another site, a login or a reload in the browser each ask the app.
    assert_eq!([asked("/?a", ""), asked("/", "Cookie: a=b\r\n"), asked("/", "Authorization: x\r\n"), asked("/", "Cache-Control: no-cache\r\n")], [1, 1, 1, 1]);
    assert_eq!([asked("/private", ""), asked("/private", "")], [1, 1]);
    assert_eq!(b.visit().ask("POST", "x", "/", "", b"new").code, 200);
    assert_eq!([asked("/", ""), asked("/", "")], [1, 0]);
    assert!(b.site("*")["cached"].as_u64().unwrap() >= 7);
}

#[test]
fn asks_for_keys_and_holds_back_the_greedy() {
    let app = App::new(|a, to| say(to, "", format!("{} {:?} {:?}", a.path, a.headers.get("x-api-client"), a.headers.get("x-api-key").or(a.headers.get("authorization"))).as_bytes()));
    let route = |path: &str, more: &str| format!("[[site.route]]\npath = \"{path}\"\nto = [\"127.0.0.1:{}\"]\n{more}\n", app.port);
    let b = Bench::new(&format!("[[site]]\nhost = \"*\"\n{}{}{}{}", route("/", ""), route("/v1", "api_key = true\nrequests_per_minute = 5"), route("/slow", "requests_per_minute = 3"), route("/small", "max_body_mb = 1")));
    let key = b.ok(&["key", "add", "phone"], "");
    let other = b.ok(&["key", "add", "tablet"], "");
    assert!(b.fails(&["key", "add", "phone"], "").contains("already"));
    assert!(!fs::read_to_string(b.root.join("etc/flue/keys.toml")).unwrap().contains(&key), "keys are never kept");
    assert_eq!(b.code("x", "/v1/x", ""), 401);
    assert_eq!(b.code("x", "/v1/x", "X-API-Key: flue_wrong\r\n"), 401);
    // None of these ways may lead around the key.
    for path in ["/V1/x", "//v1/x", "/%761/x", "/a/../v1/x", "/a%2f..%2fv1/x", "/v1", "/./v1/x", "/v%31//x"] {
        assert!(matches!(b.code("x", path, ""), 400 | 401), "{path}");
    }
    let with = |k: &str| format!("Authorization: Bearer {k}\r\n");
    assert_eq!(b.get("x", "/v1/x", &format!("X-API-Key: {key}\r\n")).text(), "/v1/x Some(\"phone\") None");
    assert_eq!(b.get("x", "/v1/x", &with(&key)).text(), "/v1/x Some(\"phone\") None");
    let codes: Vec<u16> = (0..5).map(|_| b.code("x", "/v1", &with(&key))).collect();
    assert_eq!(codes, [200, 200, 200, 429, 429]);
    assert_eq!(b.code("x", "/v1", &with(&other)), 200, "each key has its own limit");
    b.ok(&["key", "remove", "tablet"], "");
    assert_eq!(b.code("x", "/v1", &with(&other)), 401);
    assert_eq!((0..4).map(|_| b.code("x", "/slow", "")).collect::<Vec<_>>(), [200, 200, 200, 429]);
    assert!(b.get("x", "/slow", "").header("retry-after").parse::<u64>().unwrap() > 0);
    assert_eq!(b.visit().ask("POST", "x", "/small", "", &[1; 500_000]).code, 200);
    let mut v = b.visit();
    v.0.get_mut().write_all(b"POST /small HTTP/1.1\r\nHost: x\r\nContent-Length: 2000000\r\n\r\n").unwrap();
    assert_eq!(v.head().code, 413);
    assert!(b.site("*")["refused"].as_u64().unwrap() >= 10);
}

#[test]
fn takes_new_settings_without_cutting_anybody_off() {
    let app = App::new(|_, to| {
        to.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 40\r\n\r\n").unwrap();
        for _ in 0..40 {
            to.write_all(b"x").unwrap();
            std::thread::sleep(Duration::from_millis(25));
        }
    });
    let new = App::named("new");
    let b = Bench::new(&site("*", &app, ""));
    let mut v = b.visit();
    v.send("GET", "x", "/", "", b"");
    assert_eq!(v.head().code, 200);
    let port = free_port();
    b.write(&format!("[[forward]]\nport = {port}\nto = [\"127.0.0.1:{}\"]\n{}", new.port, site("*", &new, "")));
    b.ok(&["reload"], "");
    assert!(b.get("x", "/", "").text().starts_with("new"));
    assert!(Visitor::new(TcpStream::connect(("127.0.0.1", port)).unwrap()).ask("GET", "x", "/", "", b"").text().starts_with("new"));
    let mut all = vec![0; 40];
    v.0.read_exact(&mut all).unwrap();
    assert_eq!(all, [b'x'; 40], "the old download goes on");
    // Wrong ones change nothing, whatever is wrong with them.
    let taken = TcpListener::bind("[::]:0").unwrap();
    let taken_port = taken.local_addr().unwrap().port();
    for (wrong, why) in [
        ("nonsense".to_string(), "Line 4"),
        (format!("[[forward]]\nport = {taken_port}\nto = [\"127.0.0.1:1\"]\n"), "is taken"),
        ("[[site]]\nhost = \"x.local\"\nfiles = \"/nothing/here\"\n".into(), "can't open the folder"),
        ("[[site]]\nhost = \"x.local\"\nfiles = \"/\"\ncertificate = \"lost\"\n".into(), "certificate for x.local"),
    ] {
        b.write(&wrong);
        let e = b.fails(&["reload"], "");
        assert!(e.contains(why), "{e}");
        assert!(b.get("x", "/", "").text().starts_with("new"));
    }
    // A name may be there before what it opens.
    b.write("[[site]]\nhost = \"x.local\"\n");
    b.ok(&["reload"], "");
    let empty = b.get("x.local", "/any", "");
    assert_eq!((empty.code, empty.text().contains("Nothing is connected")), (404, true));
    b.write("");
    b.ok(&["reload"], "");
    until("the port is free again", || TcpStream::connect(("127.0.0.1", port)).is_err());
}

#[test]
fn saves_settings_from_other_programs() {
    let app = App::named("app");
    let b = Bench::new(&site("*", &app, ""));
    let mut now: Value = serde_json::from_str(&b.ok(&["settings"], "")).unwrap();
    now["settings"]["site"].as_array_mut().unwrap().push(json!({ "host": "new.local", "route": [{ "path": "/", "to": [format!("127.0.0.1:{}", app.port)] }] }));
    let answer: Value = serde_json::from_str(&b.ok(&["save"], &now.to_string())).unwrap();
    assert_eq!(answer["restart"], false);
    b.site("new.local");
    assert!(b.fails(&["save"], &now.to_string()).contains("Somebody else"), "it changed meanwhile");
    // What Flue can't use never stays in the file.
    let file = b.root.join("etc/flue/flue.toml");
    let before = fs::read_to_string(&file).unwrap();
    now["was"] = answer["was"].clone();
    now["settings"]["site"][1]["certificate"] = "lost".into();
    assert!(b.fails(&["save"], &now.to_string()).contains("can't be used"));
    assert_eq!(fs::read_to_string(&file).unwrap(), before);
    assert_eq!(b.ok(&["check"], ""), "All fine");
}

#[test]
fn passes_on_any_port() {
    // Not a web server at all: it sends everything back, once the sender is done.
    let echo = TcpListener::bind("127.0.0.1:0").unwrap();
    let to = echo.local_addr().unwrap().port();
    std::thread::spawn(move || for mut s in echo.incoming().flatten() {
        std::thread::spawn(move || {
            let mut all = Vec::new();
            s.read_to_end(&mut all).unwrap();
            s.write_all(&all).unwrap();
        });
    });
    let port = free_port();
    let b = Bench::new(&format!("[[forward]]\nport = {port}\nto = [\"127.0.0.1:{}\", \"127.0.0.1:{to}\"]\n", free_port()));
    let threads: Vec<_> = (0..6u8).map(|n| std::thread::spawn(move || {
        let sent: Vec<u8> = (0..1_000_000u32).map(|i| (i as u8).wrapping_mul(31) ^ n).collect();
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(&sent).unwrap();
        s.shutdown(Shutdown::Write).unwrap();
        let mut got = Vec::new();
        s.read_to_end(&mut got).unwrap();
        assert!(got == sent);
    })).collect();
    threads.into_iter().for_each(|t| t.join().unwrap());
    let now = b.status();
    assert_eq!(now["forwards"][0]["count"]["requests"], 6);
    assert_eq!((now["visits"].as_array().unwrap().len(), &now["visits"][0]["at"]), (6, &json!(format!(":{port}"))));
}

#[test]
fn stays_small_and_open_in_a_flood() {
    let app = App::new(|_, to| say(to, "Content-Type: text/plain\r\n", &[b'a'; 200_000]));
    let b = Bench::new(&("max_connections = 64\n".to_string() + &site("*", &app, "")));
    // Many who come and say nothing, or who ask and then take nothing.
    let crowd: Vec<TcpStream> = (0..if cfg!(target_os = "linux") { 300 } else { 150 }).map(|i| { // a Mac lets 128 wait
        let mut s = TcpStream::connect(("127.0.0.1", b.http)).unwrap();
        if i % 2 == 0 {
            s.write_all(b"GET / HTTP/1.1\r\nHost: x\r\nAccept-Encoding: gzip\r\n\r\n").unwrap();
        }
        s
    }).collect();
    std::thread::sleep(Duration::from_secs(1));
    let s = b.status();
    assert!(s["connections"].as_u64().unwrap() <= 66, "{s}");
    let memory = s["memory"].as_u64().unwrap() as f64 / 1048576.0;
    println!("{memory:.1} MB with {} connections", s["connections"]);
    if cfg!(all(target_os = "linux", not(debug_assertions))) {
        assert!(memory < 25.0);
    }
    drop(crowd);
    until("there is room again", || b.code("x", "/", "") == 200);
}

#[test]
fn works_with_more_threads_and_leaves_in_peace() {
    let app = App::new(|_, to| { std::thread::sleep(Duration::from_millis(500)); say(to, "", b"done") });
    let mut b = Bench::new(&("threads = 3\n".to_string() + &site("*", &app, "")));
    assert_eq!(b.status()["threads"], 3);
    let mut all: Vec<Visitor> = (0..12).map(|_| b.visit()).collect();
    all.iter_mut().for_each(|v| v.send("GET", "x", "/", "", b""));
    std::thread::sleep(Duration::from_millis(200));
    unsafe { libc::kill(b.flue.id() as i32, libc::SIGTERM) };
    assert!(all.iter_mut().all(|v| v.answer(false).text() == "done"), "answers on their way still arrive");
    drop(all);
    assert!(b.flue.wait().unwrap().success());
}

/// A new version takes over: the same process, the same ports, and nobody hears a no.
#[test]
fn a_new_program_takes_over_without_a_gap() {
    let slow = App::new(|_, to| { std::thread::sleep(Duration::from_millis(700)); say(to, "", b"late") });
    let app = App::named("app");
    let port = free_port();
    let b = Bench::new(&format!("threads = 2\n[[forward]]\nport = {port}\nto = [\"127.0.0.1:{}\"]\n{}{}", app.port, site("*", &app, ""), site("slow", &slow, "")));
    // One that stays for long, one on its way, and many that come and go meanwhile.
    let mut stays = Visitor::new(TcpStream::connect(("127.0.0.1", port)).unwrap());
    assert_eq!(stays.ask("GET", "x", "/", "", b"").code, 200);
    let mut waits = b.visit();
    waits.send("GET", "slow", "/", "", b"");
    std::thread::sleep(Duration::from_millis(100));
    let done = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|scope| {
        let many: Vec<_> = [b.http, port].map(|to| {
            let done = &done;
            scope.spawn(move || {
                let mut n = 0;
                while !done.load(Relaxed) {
                    assert!(Visitor::new(TcpStream::connect(("127.0.0.1", to)).expect("the door is open")).ask("GET", "x", "/", "", b"").text().starts_with("app"));
                    n += 1;
                    std::thread::sleep(Duration::from_millis(5));
                }
                n
            })
        }).into_iter().collect();
        std::thread::sleep(Duration::from_millis(200));
        let start = Instant::now();
        let out = b.run(&["handover"], "");
        println!("took over in {:?}", start.elapsed());
        std::thread::sleep(Duration::from_millis(300));
        done.store(true, Relaxed);
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        many.into_iter().for_each(|t| assert!(t.join().unwrap() > 10));
    });
    assert_eq!(waits.answer(false).text(), "late");
    assert!(b.status()["uptime_s"].as_u64().unwrap() < 2);
    // It works like any other from here on: again, with a port less, and to the end.
    b.ok(&["handover"], "");
    b.write(&format!("threads = 2\n{}", site("*", &app, "")));
    b.ok(&["reload"], "");
    until("the port is free", || TcpStream::connect(("127.0.0.1", port)).is_err());
    assert_eq!(b.code("x", "/", ""), 200);
}

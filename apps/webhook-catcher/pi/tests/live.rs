//! Runs the real program: the part that catches as anna, and the window as pi, who added the app. scripts/test-pi webhook-catcher
//! does that on Linux.
#![cfg(target_os = "linux")]

use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::{PermissionsExt, chown};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

fn program() -> String {
    std::env::var("WEBHOOK_CATCHER_BIN").expect("run this with scripts/test-pi webhook-catcher")
}
fn user(name: &str) -> u32 {
    let out = Command::new("id").args(["-u", name]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}
fn until(what: &str, mut is: impl FnMut() -> bool) {
    let start = Instant::now();
    while !is() {
        assert!(start.elapsed() < Duration::from_secs(20), "never happened: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

struct Bench {
    data: PathBuf,
    port: u16,
    child: Child,
}

impl Bench {
    fn new(name: &str) -> Self {
        Self::lasting(name, "8")
    }
    fn lasting(name: &str, hours: &str) -> Self {
        let data = PathBuf::from(format!("/tmp/webhook-test-{name}-{}", std::process::id()));
        fs::create_dir_all(&data).unwrap();
        chown(&data, Some(user("anna")), Some(user("anna"))).unwrap();
        fs::set_permissions(&data, fs::Permissions::from_mode(0o711)).unwrap();
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Self::launch(&data, port, hours);
        let b = Bench { data, port, child };
        until("it catches", || TcpStream::connect(("127.0.0.1", port)).is_ok());
        b
    }
    fn launch(data: &PathBuf, port: u16, hours: &str) -> Child {
        Command::new(program()).env_clear().env("DATA", data).env("PORT", port.to_string()).env("OWNER", "pi").env("HOURS", hours).env("SSL_CERT_FILE", data.join("ca.pem")).uid(user("anna")).gid(user("anna")).stdout(Stdio::null()).spawn().unwrap()
    }
    fn window(&self, who: u32) -> Child {
        Command::new(program()).arg("window").env("DATA", &self.data).uid(who).gid(who).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap()
    }
    fn ask_as(&self, who: u32, question: Value) -> Value {
        let mut child = self.window(who);
        // The end of the input would say that nobody looks any more.
        let mut to = child.stdin.take().unwrap();
        writeln!(to, "{question}").unwrap();
        let says = serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap();
        drop(to);
        says
    }
    fn ask(&self, question: Value) -> Value {
        let mut says = self.ask_as(user("pi"), question.clone());
        assert!(says["error"].is_null(), "{question}: {says}");
        says["ok"].take()
    }
    fn secret(&self) -> String {
        self.ask(json!({ "do": "state" }))["secret"].as_str().unwrap().into()
    }
    fn send(&self, bytes: &[u8]) -> String {
        let mut to = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        // It may answer before it has all of it.
        let _ = to.write_all(bytes);
        let mut says = String::new();
        let _ = to.read_to_string(&mut says);
        says
    }
    fn post(&self, path: &str, more: &str, body: &[u8]) -> String {
        let head = format!("POST /{}{path} HTTP/1.1\r\nHost: x\r\n{more}Content-Length: {}\r\n\r\n", self.secret(), body.len());
        self.send(&[head.as_bytes(), body].concat())
    }
    /// The most memory it ever used, in MB.
    fn most(&self) -> f64 {
        let about = fs::read_to_string(format!("/proc/{}/status", self.child.id())).unwrap();
        about.lines().find_map(|l| l.strip_prefix("VmHWM:")).unwrap().trim().trim_end_matches(" kB").parse::<f64>().unwrap() / 1024.0
    }
    fn status(says: &str) -> u16 {
        says.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or_else(|| panic!("no answer: {says:?}"))
    }
}
impl Drop for Bench {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.data);
    }
}

#[test]
fn catches_and_shows() {
    let b = Bench::new("catches");
    let says = b.post("/github?x=1", "X-GitHub-Event: push\r\nAuthorization: Bearer abc\r\nContent-Type: application/json\r\nX-Forwarded-For: 1.2.3.4, 192.168.1.9\r\n", "{\"a\":\"ö\"}".as_bytes());
    assert!(says.starts_with("HTTP/1.1 200 OK\r\n") && says.ends_with("\r\n\r\nOK\n"), "{says}");
    let state = b.ask(json!({ "do": "state" }));
    let first = &state["new"][0];
    assert_eq!((&first["method"], &first["path"], &first["from"], &first["bytes"], &first["type"]), (&json!("POST"), &json!("/github?x=1"), &json!("192.168.1.9"), &json!(10), &json!("application/json")));
    let one = b.ask(json!({ "do": "one", "id": first["id"] }));
    assert_eq!((&one["text"], &one["hex"], &one["cut"]), (&json!("{\"a\":\"ö\"}"), &Value::Null, &json!(false)));
    assert_eq!(one["headers"][1], json!(["X-GitHub-Event", "push"]));

    // In parts, without a body, and what is no text.
    b.send(format!("POST /{}/parts HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n5;x=y\r\npedia\r\n0\r\nTrailer: 1\r\n\r\n", b.secret()).as_bytes());
    assert_eq!(b.ask(json!({ "do": "one", "id": 2 }))["text"], "Wikipedia");
    assert!(b.send(format!("HEAD /{} HTTP/1.1\r\n\r\n", b.secret()).as_bytes()).ends_with("\r\n\r\n"));
    assert_eq!(b.ask(json!({ "do": "one", "id": 3 }))["path"], "/");
    b.post("", "", &[0xff, 0x00, 0x10]);
    assert_eq!(b.ask(json!({ "do": "one", "id": 4 }))["hex"], "ff0010");
    assert!(b.post("", "Expect: 100-continue\r\n", b"late").starts_with("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200"));

    // Another answer, to see what the service does then.
    b.ask(json!({ "do": "answer", "status": 503 }));
    assert_eq!(Bench::status(&b.post("", "", b"")), 503);
    b.ask(json!({ "do": "answer", "status": 204 }));
    assert!(b.post("", "", b"").ends_with("\r\nConnection: close\r\n\r\n"));
    assert_eq!(b.ask_as(user("pi"), json!({ "do": "answer", "status": 100 }))["error"]["kind"], "invalid");
    assert_eq!(b.ask(json!({ "do": "clear" }))["new"], json!([]));
    assert_eq!(b.ask_as(user("pi"), json!({ "do": "one", "id": 1 }))["error"]["kind"], "missing");
}

#[test]
fn takes_only_what_knows_the_address() {
    let mut b = Bench::new("address");
    let secret = b.secret();
    assert!(secret.len() == 24);
    for bad in ["/".to_string(), "/github".into(), format!("/{secret}x"), format!("/{}", &secret[..23]), format!("//{secret}")] {
        assert_eq!(Bench::status(&b.send(format!("GET {bad} HTTP/1.1\r\n\r\n").as_bytes())), 404, "{bad}");
    }
    for bad in ["nonsense\r\n\r\n", "GET / HTTP/2\r\n\r\n", "GET x HTTP/1.1\r\n\r\n", "GET / HTTP/1.1\r\nbad line\r\n\r\n", "\r\n"] {
        assert_eq!(Bench::status(&b.send(bad.as_bytes())), 400, "{bad:?}");
    }
    assert_eq!(Bench::status(&b.send(format!("POST /{secret} HTTP/1.1\r\nContent-Length: -1\r\n\r\n").as_bytes())), 400);
    assert_eq!(Bench::status(&b.send(format!("POST /{secret} HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n").as_bytes())), 400);
    assert_eq!(Bench::status(&b.send(format!("GET /{secret} HTTP/1.1\r\nX: {}\r\n\r\n", "x".repeat(20_000)).as_bytes())), 400);
    assert_eq!(Bench::status(&b.send(format!("POST /{secret} HTTP/1.1\r\nContent-Length: 99999999999\r\n\r\n").as_bytes())), 413);
    assert_eq!(b.ask(json!({ "do": "state" }))["new"], json!([]));

    // It stays the same the next time, until somebody wants a new one.
    b.child.kill().unwrap();
    b.child.wait().unwrap();
    assert_eq!(b.ask_as(user("pi"), json!({ "do": "state" }))["error"]["kind"], "stopped");
    // Whoever asks while it still starts gets the answer a little later.
    let mut early = b.window(user("pi"));
    let mut to = early.stdin.take().unwrap();
    writeln!(to, "{}", json!({ "do": "state" })).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    b.child = Bench::launch(&b.data, b.port, "8");
    let says: Value = serde_json::from_slice(&early.wait_with_output().unwrap().stdout).unwrap();
    assert!(says["ok"].is_object(), "{says}");
    assert_eq!(b.secret(), secret);
    let new = b.ask(json!({ "do": "renew" }))["secret"].clone();
    assert!(new != json!(secret));
    assert_eq!(Bench::status(&b.send(format!("GET /{secret} HTTP/1.1\r\n\r\n").as_bytes())), 404);
    assert_eq!(Bench::status(&b.post("", "", b"")), 204 - 4);
}

#[test]
fn shows_them_to_nobody_else() {
    let b = Bench::new("nobody");
    b.post("", "Authorization: secret\r\n", b"");
    for who in [user("nobody"), user("anna")] {
        for question in ["state", "follow", "clear", "renew"] {
            assert_eq!(b.ask_as(who, json!({ "do": question }))["error"]["kind"], "denied");
        }
    }
    assert_eq!(b.ask_as(0, json!({ "do": "state" }))["ok"]["new"].as_array().unwrap().len(), 1);
    assert_eq!(fs::metadata(b.data.join("address")).unwrap().permissions().mode() & 0o777, 0o600);
}

#[test]
fn tells_of_each_one_at_once() {
    let b = Bench::new("follow");
    b.post("/before", "", b"");
    let mut child = b.window(user("pi"));
    let mut to = child.stdin.take().unwrap();
    writeln!(to, "{}", json!({ "do": "follow" })).unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut next = || serde_json::from_str::<Value>(&lines.next().unwrap().unwrap()).unwrap()["ok"].take();
    assert_eq!(next()["new"][0]["path"], "/before");
    for n in 0..5 {
        let begun = Instant::now();
        b.post(&format!("/{n}"), "", b"");
        let news = next();
        assert_eq!((news["new"].as_array().unwrap().len(), &news["new"][0]["path"]), (1, &json!(format!("/{n}"))));
        assert!(begun.elapsed() < Duration::from_secs(2), "{:?}", begun.elapsed());
    }
    // Whoever stops looking leaves nothing running.
    drop(to);
    until("the window ends", || child.try_wait().unwrap().is_some());
}

#[test]
fn sends_it_again() {
    let b = Bench::new("again");
    b.post("/hook?a=b", "X-Event: push\r\nHost: other\r\nAccept-Encoding: gzip\r\n", b"hello");
    let app = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = app.local_addr().unwrap().port();
    let mine = std::thread::spawn(move || {
        let (mut stream, _) = app.accept().unwrap();
        let mut got = vec![0; 4096];
        let mut n = 0;
        while !got[..n].ends_with(b"hello") {
            n += stream.read(&mut got[n..]).unwrap();
        }
        // It leaves the line open, and still the answer comes at once.
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 201 Created\r\nTransfer-Encoding: chunked\r\n\r\n6\r\nthanks\r\n0\r\n\r\n").unwrap();
        let _ = stream.read(&mut [0; 8]);
        String::from_utf8_lossy(&got[..n]).into_owned()
    });
    let again = |url: &str| json!({ "do": "again", "id": 1, "url": url });
    let begun = Instant::now();
    let says = b.ask(again(&format!("http://localhost:{port}/mine?x=1")));
    assert_eq!((&says["status"], &says["text"]), (&json!(201), &json!("thanks")));
    assert!(begun.elapsed() < Duration::from_secs(10));
    let got = mine.join().unwrap();
    assert!(got.starts_with(&format!("POST /mine?x=1 HTTP/1.1\r\nHost: localhost:{port}\r\n")) && got.contains("X-Event: push\r\n") && got.contains("Content-Length: 5\r\n") && !got.contains("other") && !got.contains("gzip"), "{got}");
    let refused = |url: &str| b.ask_as(user("pi"), again(url))["error"].take();
    let nobody = refused(&format!("http://localhost:{port}/"));
    assert!(nobody["kind"] == "missing" && nobody["message"].as_str().unwrap().starts_with("Nothing listens"), "{nobody}");
    assert_eq!(refused("http://nobody.invalid/")["message"], "No server has the name nobody.invalid");
    assert_eq!(refused("ftp://localhost/")["kind"], "invalid");
}

#[test]
fn sends_over_https() {
    let b = Bench::new("https");
    b.post("/hook", "X-Event: push\r\n", b"hello");
    let at = b.data.display();
    let sh = |what: String| assert!(Command::new("sh").args(["-ec", &what]).stderr(Stdio::null()).status().unwrap().success(), "{what}");
    let key = "openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2";
    sh(format!("cd {at}; {key} -keyout a.key -out mine.pem -subj /CN=Mine; {key} -keyout o.key -out other.pem -subj /CN=Other; {key} -keyout s.key -out s.pem -subj /CN=s -CA mine.pem -CAkey a.key -addext subjectAltName=DNS:localhost -addext basicConstraints=critical,CA:FALSE"));
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let server = format!(
        "import http.server, ssl
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length'])) + b' ' + self.headers['X-Event'].encode() + b' ' + self.path.encode()
        self.send_response(202); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain('{at}/s.pem', '{at}/s.key')
s = http.server.ThreadingHTTPServer(('127.0.0.1', {port}), H); s.socket = c.wrap_socket(s.socket, server_side=True); s.serve_forever()"
    );
    let mut server = Command::new("python3").args(["-c", &server]).stderr(Stdio::null()).spawn().unwrap();
    until("the server is there", || TcpStream::connect(("127.0.0.1", port)).is_ok());
    let send = |host: &str| b.ask_as(user("pi"), json!({ "do": "again", "id": 1, "url": format!("https://{host}:{port}/safe") }));
    sh(format!("cp {at}/other.pem {at}/ca.pem"));
    assert_eq!(send("localhost")["error"]["message"], "This device does not trust the certificate of localhost");
    sh(format!("cp {at}/mine.pem {at}/ca.pem"));
    let says = send("localhost");
    assert_eq!((&says["ok"]["status"], &says["ok"]["text"]), (&json!(202), &json!("hello push /safe")), "{says}");
    assert_eq!(send("127.0.0.1")["error"]["message"], "The certificate of 127.0.0.1 is for another name");
    let _ = server.kill();
    let _ = server.wait();
    println!("{:.1} MB with https", b.most());
}

#[test]
fn stays_small() {
    let b = Bench::new("small");
    let long = vec![b'x'; 1_000_000];
    for _ in 0..12 {
        assert_eq!(Bench::status(&b.post("", "", &long)), 200);
    }
    let state = b.ask(json!({ "do": "state" }));
    let count = state["new"].as_array().unwrap().len();
    assert!((6..=8).contains(&count) && state["new"][0]["bytes"] == 1_000_000, "{count}");
    let one = b.ask(json!({ "do": "one", "id": state["last"] }));
    assert!(one["cut"] == true && one["text"].as_str().unwrap().len() == 256 * 1024);
    assert_eq!(b.ask_as(user("pi"), json!({ "do": "again", "id": state["last"], "url": "http://localhost:1/" }))["error"]["kind"], "invalid");
    // Those that say nothing hold up nobody for good, and too many are turned away.
    let quiet: Vec<_> = (0..40).map(|_| TcpStream::connect(("127.0.0.1", b.port)).unwrap()).collect();
    drop(quiet);
    until("there is room again", || b.send(format!("GET /{} HTTP/1.1\r\n\r\n", b.secret()).as_bytes()).starts_with("HTTP/1.1 200"));
    let secret = b.secret();
    let last = (0..130).map(|_| Bench::status(&b.send(format!("GET /{secret} HTTP/1.1\r\n\r\n").as_bytes()))).collect::<Vec<_>>();
    assert!(last[0] == 200 && last[129] == 429, "{last:?}");
    assert!(b.ask(json!({ "do": "state" }))["refused"].as_u64().unwrap() > 0);
    let most = b.most();
    println!("{most:.1} MB with all it may keep");
    assert!(std::env::var_os("ZERO").is_some() || most < 5.0);
}

#[test]
fn ends_by_itself() {
    let mut b = Bench::lasting("ends", "0.0006");
    let begun = Instant::now();
    until("it ends", || b.child.try_wait().unwrap().is_some());
    assert!(b.child.try_wait().unwrap().unwrap().success() && begun.elapsed() < Duration::from_secs(6));
}

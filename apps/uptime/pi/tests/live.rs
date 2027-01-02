//! Runs the real program: the part that watches as anna, and the window as pi, who added the app. scripts/test-pi uptime does
//! that on Linux.
#![cfg(target_os = "linux")]

use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::{PermissionsExt, chown};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn program() -> String {
    std::env::var("UPTIME_BIN").expect("run this with scripts/test-pi uptime")
}
fn user(name: &str) -> u32 {
    let out = Command::new("id").args(["-u", name]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}
fn until(what: &str, mut is: impl FnMut() -> bool) {
    let start = Instant::now();
    while !is() {
        assert!(start.elapsed() < Duration::from_secs(40), "never happened: {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// A web server that answers as it is told, and remembers what it was asked.
struct Site {
    port: u16,
    status: Arc<AtomicU16>,
    asked: Arc<Mutex<Vec<String>>>,
}
impl Site {
    fn new() -> Self {
        let door = TcpListener::bind("127.0.0.1:0").unwrap();
        let site = Site { port: door.local_addr().unwrap().port(), status: Arc::new(AtomicU16::new(200)), asked: Arc::default() };
        let (status, asked) = (Arc::clone(&site.status), Arc::clone(&site.asked));
        std::thread::spawn(move || {
            for stream in door.incoming() {
                let (mut stream, status, asked) = (stream.unwrap(), Arc::clone(&status), Arc::clone(&asked));
                std::thread::spawn(move || {
                    let mut from = BufReader::new(stream.try_clone().unwrap());
                    let (mut all, mut length) = (String::new(), 0);
                    loop {
                        let mut line = String::new();
                        if from.read_line(&mut line).unwrap_or(0) == 0 {
                            return;
                        }
                        if let Some(n) = line.strip_prefix("Content-Length: ") {
                            length = n.trim().parse().unwrap();
                        }
                        all += &line;
                        if line == "\r\n" {
                            break;
                        }
                    }
                    let mut body = vec![0; length];
                    from.read_exact(&mut body).unwrap();
                    all += &String::from_utf8(body).unwrap();
                    let path = all.split(' ').nth(1).unwrap().to_string();
                    asked.lock().unwrap().push(all);
                    let says = match path.as_str() {
                        "/on" => "HTTP/1.1 302 Found\r\nLocation: /there\r\nContent-Length: 0\r\n\r\n".into(),
                        "/round" => "HTTP/1.1 302 Found\r\nLocation: round\r\nContent-Length: 0\r\n\r\n".into(),
                        "/chunks" => "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\nall is\r\n5\r\n well\r\n0\r\n\r\n".into(),
                        "/quiet" => {
                            std::thread::sleep(Duration::from_secs(15));
                            return;
                        }
                        _ => format!("HTTP/1.1 {} So\r\nContent-Length: 5\r\n\r\nhello", status.load(Ordering::Relaxed)),
                    };
                    let _ = stream.write_all(says.as_bytes());
                });
            }
        });
        site
    }
    fn at(&self, path: &str) -> String {
        format!("http://127.0.0.1:{}{path}", self.port)
    }
}

struct Bench {
    data: PathBuf,
    port: u16,
    child: Child,
}
impl Bench {
    fn new(name: &str) -> Self {
        let data = PathBuf::from(format!("/tmp/uptime-test-{name}-{}", std::process::id()));
        fs::create_dir_all(&data).unwrap();
        chown(&data, Some(user("anna")), Some(user("anna"))).unwrap();
        fs::set_permissions(&data, PermissionsExt::from_mode(0o755)).unwrap();
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let child = Self::launch(&data, port);
        let b = Bench { data, port, child };
        until("it starts", || b.data.join("window").exists());
        b
    }
    fn launch(data: &PathBuf, port: u16) -> Child {
        Command::new(program()).env("DATA", data).env("PORT", port.to_string()).env("OWNER", user("pi").to_string()).uid(user("anna")).gid(user("anna")).stdout(Stdio::null()).spawn().unwrap()
    }
    fn stop(&mut self) {
        // SAFETY: it is our own child, and still there.
        unsafe { libc::kill(self.child.id() as i32, libc::SIGTERM) };
        assert!(self.child.wait().unwrap().success());
    }
    fn start(&mut self) {
        self.child = Self::launch(&self.data, self.port);
    }
    fn window(&self, who: u32) -> Child {
        Command::new(program()).arg("window").env("DATA", &self.data).uid(who).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap()
    }
    fn ask_as(&self, who: u32, question: &Value) -> Value {
        let mut child = self.window(who);
        let mut to = child.stdin.take().unwrap();
        writeln!(to, "{question}").unwrap();
        let says = serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap();
        drop(to);
        says
    }
    fn ask(&self, question: Value) -> Value {
        let mut says = self.ask_as(user("pi"), &question);
        assert!(says["error"].is_null(), "{question}: {says}");
        says["ok"].take()
    }
    fn refused(&self, question: Value) -> String {
        self.ask_as(user("pi"), &question)["error"]["kind"].as_str().unwrap_or_else(|| panic!("not refused: {question}")).into()
    }
    /// Why it does not answer, or nothing.
    fn look(&self, kind: &str, target: &str, more: Value) -> Option<String> {
        self.ask(json!({ "do": "try", "check": check(kind, target, more) }))["why"].as_str().map(Into::into)
    }
    fn add(&self, target: &str, more: Value) -> u64 {
        self.ask(json!({ "do": "save", "check": check("web", target, more) }))["id"].as_u64().unwrap()
    }
    fn of(&self, id: u64) -> Value {
        self.ask(json!({ "do": "state" }))["new"].as_array().unwrap().iter().find(|c| c["id"] == id).unwrap().clone()
    }
    fn becomes(&self, id: u64, state: &str) -> Value {
        until(state, || self.of(id)["state"] == state);
        self.of(id)
    }
    fn page(&self) -> String {
        let mut to = TcpStream::connect(("127.0.0.1", self.port)).unwrap();
        to.write_all(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut says = String::new();
        to.read_to_string(&mut says).unwrap();
        says
    }
}
impl Drop for Bench {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.data);
    }
}
fn check(kind: &str, target: &str, more: Value) -> Value {
    let mut all = json!({ "name": "Shop", "kind": kind, "target": target, "every": 20, "tries": 1 });
    all.as_object_mut().unwrap().extend(more.as_object().cloned().unwrap_or_default());
    all
}

#[test]
fn looks_at_all_kinds() {
    let (b, site) = (Bench::new("kinds"), Site::new());
    let none = Value::Null;
    assert_eq!(b.look("web", &site.at("/"), none.clone()), None);
    assert_eq!(b.look("web", &site.at("/on"), none.clone()), None);
    assert!(site.asked.lock().unwrap().iter().any(|a| a.starts_with("GET /there HTTP/1.1\r\nHost: 127.0.0.1:")));
    assert_eq!(b.look("web", &site.at("/on"), json!({ "status": 302 })), None);
    assert_eq!(b.look("web", &site.at("/chunks"), json!({ "word": "is well" })), None);
    assert!(b.look("web", &site.at("/"), json!({ "word": "bye" })).unwrap().contains("“bye”"));
    assert!(b.look("web", &site.at("/round"), none.clone()).unwrap().contains("without an end"));
    site.status.store(503, Ordering::Relaxed);
    assert_eq!(b.look("web", &site.at("/"), none.clone()).unwrap(), "It answered with 503");
    assert_eq!(b.look("web", &site.at("/"), json!({ "status": 503 })), None);
    let begun = Instant::now();
    assert_eq!(b.look("web", &site.at("/quiet"), none.clone()).unwrap(), "It did not answer in time");
    assert!(begun.elapsed() < Duration::from_secs(13));
    assert_eq!(b.look("port", &format!("127.0.0.1:{}", site.port), none.clone()), None);
    assert_eq!(b.look("port", &format!("localhost:{}", site.port), none.clone()), None);
    assert!(b.look("port", "127.0.0.1:1", none.clone()).unwrap().contains("nothing listens"));
    assert!(b.look("port", "nobody.invalid:1", none.clone()).unwrap().contains("Nobody knows"));
    assert_eq!(b.look("ping", "127.0.0.1", none.clone()), None);
    // Nothing of this stays.
    assert_eq!(b.ask(json!({ "do": "state" }))["order"], json!([]));
    assert_eq!(b.refused(json!({ "do": "save", "check": check("web", "http://me:pass@x/", none) })), "invalid");
}

#[test]
fn speaks_https() {
    let b = Bench::new("https");
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let (key, cert) = (b.data.join("key"), b.data.join("cert"));
    let made = Command::new("openssl").args(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "5", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"]).arg("-keyout").arg(&key).arg("-out").arg(&cert).stderr(Stdio::null()).status().unwrap();
    assert!(made.success());
    let mut server = Command::new("openssl").args(["s_server", "-quiet", "-www", "-accept", &port.to_string()]).arg("-key").arg(&key).arg("-cert").arg(&cert).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    until("the server starts", || TcpStream::connect(("127.0.0.1", port)).is_ok());
    let url = format!("https://localhost:{port}/");
    let says = |more: Value| b.ask(json!({ "do": "try", "check": check("web", &url, more) }));
    let strict = says(Value::Null);
    let loose = says(json!({ "loose": true, "word": "Cipher" }));
    let kept = [("down", json!({})), ("up", json!({ "loose": true }))].map(|(state, more)| {
        let id = b.add(&url, more);
        b.becomes(id, state);
        b.ask(json!({ "do": "one", "id": id }))["cert"].take()
    });
    // Something that does not speak https at all.
    let site = Site::new();
    let plain = b.look("web", &site.at("/").replace("http:", "https:"), json!({ "loose": true })).unwrap();
    let _ = server.kill();
    let _ = server.wait();
    assert_eq!(strict["why"], "Nobody we trust signed its certificate");
    assert_eq!(loose["why"], Value::Null, "{loose}");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let left = loose["cert"].as_u64().unwrap() - now;
    // A bad one can be looked at too.
    let of = |id: u64| b.ask(json!({ "do": "one", "id": id }))["cert"].take();
    assert_eq!([&kept[0], &kept[1]].map(|c| (&c["why"], &c["by"], &c["names"], &c["count"])), [(&json!("Nobody we trust signed its certificate"), &json!(""), &json!(["localhost", "127.0.0.1"]), &json!(2)); 2]);
    assert_eq!((kept[0]["end"].as_u64().unwrap() - kept[0]["begin"].as_u64().unwrap(), &of(b.add(&site.at("/"), Value::Null))), (5 * 86_400, &Value::Null));
    assert!((4 * 86_400..=5 * 86_400).contains(&left), "{left}");
    assert!(plain.contains("https") || plain.contains("hung up") || plain.contains("in time"), "{plain}");
}

/// A mail server that knows just enough: python3 mail.py ADDRESS PORT KIND CERT KEY
const MAIL: &str = r#"
import socket, ssl, sys, threading
host, port, kind, cert, key = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4], sys.argv[5]
tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
tls.load_cert_chain(cert, key)
def serve(c):
    try:
        if port in (465, 993): c = tls.wrap_socket(c, server_side=True)
        say = lambda t: c.sendall(t.encode())
        imap = port in (143, 993)
        say({'busy': '421 too many\r\n', 'ssh': 'SSH-2.0-x\r\n'}.get(kind) or ('* OK hello\r\n' if imap else '220-first\r\n220 mail ESMTP\r\n'))
        while True:
            line = b''
            while not line.endswith(b'\n'):
                b = c.recv(1)
                if not b: return
                line += b
            print(port, line.decode().strip(), flush=True)
            word = line.decode().split()[1 if imap else 0].upper()
            if word == 'EHLO': say('250-mail\r\n250-SIZE 1000\r\n' + ('250 HELP\r\n' if kind == 'plain' else '250 STARTTLS\r\n'))
            elif word == 'STARTTLS' and kind == 'plain': say('a BAD what\r\n')
            elif word == 'STARTTLS': say('a OK go\r\n' if imap else '220 go\r\n'); c = tls.wrap_socket(c, server_side=True); say = lambda t: c.sendall(t.encode())
            else: say('* BYE\r\nc OK\r\n' if imap else '221 bye\r\n'); return
    except OSError: pass
    finally: c.close()
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind((host, port)); s.listen(20)
while True: threading.Thread(target=serve, args=(s.accept()[0],), daemon=True).start()
"#;

#[test]
fn looks_at_mail_servers() {
    struct Servers(Vec<Child>);
    impl Drop for Servers {
        fn drop(&mut self) {
            for c in &mut self.0 {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
    }
    let b = Bench::new("mail");
    let (key, cert, heard, script) = (b.data.join("key"), b.data.join("cert"), b.data.join("heard"), b.data.join("mail.py"));
    let made = Command::new("openssl").args(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "5", "-subj", "/CN=mail"]).arg("-keyout").arg(&key).arg("-out").arg(&cert).stderr(Stdio::null()).status().unwrap();
    assert!(made.success());
    fs::write(&script, MAIL).unwrap();
    // Each address of this device is a server of its own.
    let all = [("127.0.1.1", "good", vec![25, 465, 587, 993, 143]), ("127.0.1.2", "plain", vec![25, 587, 143]), ("127.0.1.3", "busy", vec![25, 587]), ("127.0.1.4", "ssh", vec![25])];
    let mut servers = Servers(Vec::new());
    let log = fs::File::create(&heard).unwrap();
    for (host, kind, ports) in &all {
        for port in ports {
            let child = Command::new("python3").arg(&script).args([host, &port.to_string().as_str(), kind]).arg(&cert).arg(&key).stdout(if *kind == "good" { log.try_clone().unwrap().into() } else { Stdio::null() }).spawn().unwrap();
            servers.0.push(child);
        }
    }
    for (host, _, ports) in &all {
        for port in ports {
            until("the mail server starts", || TcpStream::connect((*host, *port)).is_ok());
        }
    }
    let every = json!(["receive", "send", "read"]);
    let good = b.ask(json!({ "do": "try", "check": check("mail", "127.0.1.1", json!({ "mail": every, "loose": true })) }));
    assert!(good["why"].is_null() && good["cert"].is_u64() && good["ms"].as_u64().unwrap() > 0, "{good}");
    // It says goodbye, and never tries to sign in or to send something.
    let words = fs::read_to_string(&heard).unwrap();
    for word in ["25 QUIT", "465 QUIT", "587 STARTTLS", "587 QUIT", "993 c LOGOUT", "143 a STARTTLS", "143 c LOGOUT"] {
        assert!(words.lines().any(|l| l == word), "{word}: {words}");
    }
    assert!(!words.contains("AUTH") && !words.contains("LOGIN") && !words.contains("MAIL"), "{words}");
    // The certificate counts, on all but port 25.
    let strict = b.look("mail", "127.0.1.1", json!({ "mail": every })).unwrap();
    assert_eq!(strict, "Sending (port 465): Nobody we trust signed its certificate. Reading (port 993): Nobody we trust signed its certificate");
    assert_eq!(b.look("mail", "127.0.1.1", json!({ "mail": ["receive"] })), None);
    // One without any, as at home.
    assert_eq!(b.look("mail", "127.0.1.2", json!({ "mail": every })), None);
    let busy = b.look("mail", "127.0.1.3", json!({ "mail": every })).unwrap();
    assert_eq!(busy, "Receiving (port 25): It does not answer as a mail server does, but with “421 too many”. Sending (port 587): It does not answer as a mail server does, but with “421 too many”. Reading (ports 993 and 143): Nothing listens there");
    // The port is open, but something else sits there.
    assert!(b.look("port", "127.0.1.4:25", Value::Null).is_none() && b.look("mail", "127.0.1.4", json!({ "mail": ["receive"] })).unwrap().contains("SSH-2.0-x"));
    assert_eq!(b.look("mail", "127.0.1.5", json!({ "mail": every })).unwrap(), "It is there, but no mail server listens");
    assert_eq!(b.look("mail", "nobody.invalid", json!({ "mail": every })).unwrap(), "Nobody knows the name nobody.invalid");
    assert_eq!((b.refused(json!({ "do": "save", "check": check("mail", "127.0.1.1", Value::Null) })), b.refused(json!({ "do": "save", "check": check("mail", "127.0.1.1:25", json!({ "mail": every })) }))), ("invalid".into(), "invalid".into()));
}

#[test]
fn tells_when_it_goes_down_and_up() {
    let (mut b, site, inbox) = (Bench::new("tells"), Site::new(), Site::new());
    b.ask(json!({ "do": "tell", "to": inbox.at("/topic") }));
    b.ask(json!({ "do": "test", "to": inbox.at("/hooks/x") }));
    assert!(inbox.asked.lock().unwrap()[0].contains("application/json") && inbox.asked.lock().unwrap()[0].contains("{\"text\":"));
    let id = b.add(&site.at("/"), Value::Null);
    b.becomes(id, "up");
    site.status.store(500, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry", "id": id }));
    let down = b.becomes(id, "down");
    assert_eq!((&down["why"], down["beats"][1][1].as_i64()), (&json!("It answered with 500"), Some(-1)));
    until("a message", || inbox.asked.lock().unwrap().len() == 2);
    let first = inbox.asked.lock().unwrap()[1].clone();
    assert!(first.starts_with("POST /topic HTTP/1.1\r\n") && first.contains("Priority: high\r\n") && first.ends_with("Shop is down\nIt answered with 500"), "{first}");

    // It knows all of this the next time too, and does not tell it twice.
    b.stop();
    assert_eq!(b.refused(json!({ "do": "state" })), "stopped");
    b.start();
    until("it looks again", || b.of(id)["beats"].as_array().unwrap().len() >= 3);
    assert_eq!((&b.of(id)["state"], &b.of(id)["since"]), (&json!("down"), &down["since"]));
    assert_eq!(inbox.asked.lock().unwrap().len(), 2);
    site.status.store(200, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry" }));
    b.becomes(id, "up");
    until("another message", || inbox.asked.lock().unwrap().len() == 3);
    assert!(inbox.asked.lock().unwrap()[2].contains("Shop is up again\nIt was down for "));
    let past = b.ask(json!({ "do": "one", "id": id }));
    assert!(past["falls"].as_array().unwrap().len() == 1 && past["falls"][0][1].is_u64() && past["hours"].as_array().is_some_and(|h| !h.is_empty()), "{past}");

    // It speaks the language of the last window, also when no window is open, and after a restart.
    b.ask(json!({ "do": "state", "language": "de" }));
    b.ask(json!({ "do": "state", "language": "xx" }));
    b.stop();
    b.start();
    site.status.store(500, Ordering::Relaxed);
    until("it answers", || b.ask_as(user("pi"), &json!({ "do": "hurry" }))["error"].is_null());
    assert_eq!(b.becomes(id, "down")["why"], "It answered with 500", "the window translates this itself");
    until("a German message", || inbox.asked.lock().unwrap().len() == 4);
    assert!(inbox.asked.lock().unwrap()[3].ends_with("Shop ist ausgefallen\nEs hat mit 500 geantwortet"), "{}", inbox.asked.lock().unwrap()[3]);
    site.status.store(200, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry" }));
    b.becomes(id, "up");
    until("another German message", || inbox.asked.lock().unwrap().len() == 5);

    // While it is paused nobody asks. What it was is still known afterwards.
    b.ask(json!({ "do": "pause", "id": id, "paused": true }));
    let before = site.asked.lock().unwrap().len();
    b.ask(json!({ "do": "hurry" }));
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(site.asked.lock().unwrap().len(), before);
    b.ask(json!({ "do": "pause", "id": id, "paused": false }));
    until("it asks again", || site.asked.lock().unwrap().len() > before);
    // Another address has another past.
    b.ask(json!({ "do": "save", "check": check("web", &site.at("/other"), json!({ "id": id })) }));
    b.becomes(id, "up");
    assert_eq!(b.ask(json!({ "do": "one", "id": id }))["falls"], json!([]));
    b.ask(json!({ "do": "remove", "id": id }));
    assert_eq!((b.refused(json!({ "do": "one", "id": id })), b.refused(json!({ "do": "remove", "id": id }))), ("missing".into(), "missing".into()));
}

#[test]
fn keeps_messages_until_they_get_out() {
    let (b, site, inbox) = (Bench::new("later"), Site::new(), Site::new());
    b.ask(json!({ "do": "tell", "to": inbox.at("/") }));
    let id = b.add(&site.at("/"), Value::Null);
    b.becomes(id, "up");
    inbox.status.store(500, Ordering::Relaxed);
    site.status.store(500, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry" }));
    until("a try", || inbox.asked.lock().unwrap().len() == 1);
    inbox.status.store(200, Ordering::Relaxed);
    site.status.store(200, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry" }));
    until("both messages", || inbox.asked.lock().unwrap().len() == 3);
    let asked = inbox.asked.lock().unwrap();
    assert!(asked[1].contains("Shop is down") && asked[2].contains("Shop is up again"), "{asked:?}");
}

#[test]
fn tells_each_one_where_it_should() {
    let (b, site, all, own, broken) = (Bench::new("own"), Site::new(), Site::new(), Site::new(), Site::new());
    broken.status.store(500, Ordering::Relaxed);
    b.ask(json!({ "do": "tell", "to": all.at("/all") }));
    // Those that were added before have no "tell" at all.
    let ids = [("Plain", Value::Null), ("Broken", json!({ "tell": broken.at("/") })), ("Own", json!({ "tell": format!(" {} ", own.at("/own")) })), ("Quiet", json!({ "tell": "" }))].map(|(name, mut more)| {
        if more.is_null() { more = json!({}) }
        more["name"] = json!(name);
        b.add(&site.at("/"), more)
    });
    for id in ids {
        b.becomes(id, "up");
    }
    assert_eq!((&b.of(ids[0])["tell"], &b.of(ids[2])["tell"], &b.of(ids[3])["tell"]), (&Value::Null, &json!(own.at("/own")), &json!("")));
    site.status.store(500, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry" }));
    for id in ids {
        b.becomes(id, "down");
    }
    // One that is broken holds up nobody else.
    until("all messages", || [&all, &own, &broken].iter().all(|s| !s.asked.lock().unwrap().is_empty()));
    let heard = |s: &Site| s.asked.lock().unwrap().iter().map(|a| a.split("\r\n\r\n").nth(1).unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!((heard(&all), heard(&own)), (vec!["Plain is down\nIt answered with 500".to_string()], vec!["Own is down\nIt answered with 500".to_string()]));
    assert!(own.asked.lock().unwrap()[0].starts_with("POST /own "));

    // Where it goes can change without losing the past, and what waits for the old address is not sent any more.
    let before = broken.asked.lock().unwrap().len();
    b.ask(json!({ "do": "save", "check": check("web", &site.at("/"), json!({ "id": ids[1], "name": "Broken" })) }));
    broken.status.store(200, Ordering::Relaxed);
    assert_eq!(b.of(ids[1])["state"], "down");
    site.status.store(200, Ordering::Relaxed);
    b.ask(json!({ "do": "hurry" }));
    until("both are up again", || heard(&all).len() == 3 && heard(&own).len() == 2);
    let mut up: Vec<_> = heard(&all)[1..].iter().map(|t| t.split(' ').next().unwrap().to_string()).collect();
    up.sort();
    assert_eq!((up, broken.asked.lock().unwrap().len()), (vec!["Broken".to_string(), "Plain".to_string()], before));
    assert_eq!(b.refused(json!({ "do": "save", "check": check("web", &site.at("/"), json!({ "tell": "ntfy" })) })), "invalid");
}

#[test]
fn tells_how_all_did() {
    let (mut b, site, all, own) = (Bench::new("report"), Site::new(), Site::new(), Site::new());
    assert_eq!(b.ask(json!({ "do": "state" }))["report"], "never");
    b.ask(json!({ "do": "tell", "to": all.at("/all") }));
    assert_eq!(b.refused(json!({ "do": "send", "every": "day" })), "other", "there is nothing yet");
    let ids = [("Shop", json!({})), ("Photos", json!({ "tell": own.at("/own") })), ("Quiet", json!({ "tell": "" }))].map(|(name, mut more)| {
        more["name"] = json!(name);
        b.add(&site.at("/"), more)
    });
    for id in ids {
        b.becomes(id, "up");
    }
    let heard = |s: &Site| s.asked.lock().unwrap().iter().map(|a| a.split("\r\n\r\n").nth(1).unwrap().to_string()).collect::<Vec<_>>();
    // At once, to each address about its own services.
    b.ask(json!({ "do": "send", "every": "week" }));
    let (first, second) = (heard(&all), heard(&own));
    assert!(first.len() == 1 && first[0].starts_with("Uptime report from ") && first[0].contains("No service had an outage\n\n✅ Shop: 100%, ") && !first[0].contains("Photos") && !first[0].contains("Quiet"), "{first:?}");
    assert!(second.len() == 1 && second[0].contains("✅ Photos: 100%"), "{second:?}");
    assert!(all.asked.lock().unwrap()[0].contains("Priority: default\r\nTags: bar_chart\r\n"));

    // Whoever turns it on gets the first one when the next day is over, not now.
    b.ask(json!({ "do": "report", "every": "day" }));
    assert_eq!((&b.ask(json!({ "do": "state" }))["report"], b.refused(json!({ "do": "report", "every": "year" }))), (&json!("day"), "invalid".into()));
    let file = b.data.join("checks.json");
    let read = |file: &PathBuf| serde_json::from_slice::<Value>(&fs::read(file).unwrap()).unwrap();
    let reported = read(&file)["reported"].as_u64().unwrap();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(heard(&all).len(), 1);

    // It was off in the morning, so the last one comes late, and only once.
    b.stop();
    let mut wishes = read(&file);
    wishes["reported"] = json!(reported - 5);
    wishes["language"] = json!("de");
    fs::write(&file, wishes.to_string()).unwrap();
    let mut seen = read(&b.data.join("history.json"));
    seen[ids[0].to_string()]["days"] = json!([[reported - 2, 1, 1, 5], [reported - 1, 90, 100, 90_000]]);
    fs::write(b.data.join("history.json"), seen.to_string()).unwrap();
    for _ in 0..2 {
        b.start();
        until("a late report", || heard(&all).len() == 2);
        until("it is kept", || read(&file)["reported"] == reported);
        std::thread::sleep(Duration::from_millis(300));
        b.stop();
    }
    let late = heard(&all);
    assert!(late.len() == 2 && late[1].starts_with("Uptime-Bericht für den ") && late[1].ends_with("✅ Shop: 90\u{a0}%, im Schnitt 1,0 s, langsam"), "{late:?}");
    assert_eq!(heard(&own).len(), 1, "nobody asked that one on this day");
}

#[test]
fn shows_changes_at_once() {
    let (b, site) = (Bench::new("follow"), Site::new());
    let mut child = b.window(user("pi"));
    let mut to = child.stdin.take().unwrap();
    writeln!(to, "{}", json!({ "do": "follow" })).unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut next = || serde_json::from_str::<Value>(&lines.next().unwrap().unwrap()).unwrap()["ok"].take();
    assert_eq!(next()["order"], json!([]));
    let id = b.add(&site.at("/"), Value::Null);
    let begun = Instant::now();
    loop {
        let news = next();
        if news["new"][0]["state"] == "up" {
            assert_eq!(news["order"], json!([id]));
            break;
        }
    }
    assert!(begun.elapsed() < Duration::from_secs(5));
    drop(to);
    until("the window ends", || child.try_wait().unwrap().is_some());
}

#[test]
fn denies_everybody_else() {
    let b = Bench::new("nobody");
    b.ask(json!({ "do": "tell", "to": "https://example.org/secret" }));
    for who in [user("nobody"), user("anna")] {
        for question in ["state", "follow", "hurry"] {
            assert_eq!(b.ask_as(who, &json!({ "do": question }))["error"]["kind"], "denied");
        }
    }
    assert!(b.ask_as(0, &json!({ "do": "state" }))["ok"].is_object());
    assert_eq!(fs::metadata(b.data.join("checks.json")).unwrap().permissions().mode() & 0o777, 0o600);
}

#[test]
fn has_a_page_only_if_wanted() {
    let (b, site) = (Bench::new("page"), Site::new());
    let id = b.add(&site.at("/private"), json!({ "name": "<b>Shop" }));
    b.becomes(id, "up");
    assert!(b.page().starts_with("HTTP/1.1 404") && !b.page().contains("Shop"));
    b.ask(json!({ "do": "page", "on": true }));
    let page = b.page();
    assert!(page.starts_with("HTTP/1.1 200") && page.contains("All services answer") && page.contains("&lt;b&gt;Shop") && !page.contains("private"), "{page}");
    b.ask(json!({ "do": "state", "language": "az" }));
    assert!(b.page().contains("<html lang=az>") && b.page().contains("Bütün xidmətlər cavab verir"), "{}", b.page());
}

#[test]
fn starts_with_a_broken_file() {
    let mut b = Bench::new("broken");
    b.add("http://127.0.0.1:1/", Value::Null);
    b.stop();
    fs::write(b.data.join("history.json"), "{\"1\":").unwrap();
    b.start();
    until("it answers", || b.ask_as(user("pi"), &json!({ "do": "state" }))["ok"]["order"] == json!([1]));
    assert!(b.data.join("history.broken").exists());
}

#[test]
fn keeps_what_the_first_version_saw() {
    let (mut b, site) = (Bench::new("before"), Site::new());
    b.stop();
    let at = site.at("/");
    fs::write(b.data.join("checks.json"), json!({ "next": 2, "tell": "", "page": false, "checks": [{ "id": 1, "name": "Shop", "kind": "web", "target": at, "every": 86_400, "tries": 2, "status": 0, "word": "", "loose": false, "paused": true }] }).to_string()).unwrap();
    fs::write(b.data.join("history.json"), json!({ "1": { "state": "up", "since": 5, "fails": 0, "beats": [[1_798_000_000_000u64, 12]], "why": null, "cert": 1_800_000_000, "warned": 0, "hours": [[499_444, 1, 1, 12]], "days": [[20_810, 1, 1, 12]], "falls": [[1, 2, "It answered with 500"]] } }).to_string()).unwrap();
    for file in ["checks.json", "history.json"] {
        chown(b.data.join(file), Some(user("anna")), None).unwrap();
    }
    b.start();
    until("it answers", || b.ask_as(user("pi"), &json!({ "do": "state" }))["ok"]["order"] == json!([1]));
    let (shop, past) = (b.of(1), b.ask(json!({ "do": "one", "id": 1 })));
    assert_eq!((&shop["cert"], &shop["since"], &shop["tell"], &shop["mail"]), (&json!(1_800_000_000), &json!(5), &Value::Null, &json!([])));
    assert_eq!((&past["cert"], &past["falls"]), (&Value::Null, &json!([[1, 2, "It answered with 500"]])));
    assert!(!b.data.join("history.broken").exists() && !b.data.join("checks.broken").exists());
}

#[test]
fn stays_small() {
    let (b, site) = (Bench::new("small"), Site::new());
    for n in 0..50 {
        b.add(&site.at(&format!("/{n}")), json!({ "word": "hello" }));
    }
    assert_eq!(b.refused(json!({ "do": "save", "check": check("web", &site.at("/"), Value::Null) })), "invalid");
    until("all are up", || b.ask(json!({ "do": "state" }))["new"].as_array().unwrap().iter().all(|c| c["state"] == "up"));
    for _ in 0..20 {
        b.ask(json!({ "do": "hurry" }));
        // https needs the most.
        b.look("web", &site.at("/").replace("http:", "https:"), json!({ "loose": true }));
    }
    let about = fs::read_to_string(format!("/proc/{}/status", b.child.id())).unwrap();
    let of = |name: &str| about.lines().find_map(|l| l.strip_prefix(name)).unwrap().trim().trim_end_matches(" kB").parse::<f64>().unwrap() / 1024.0;
    println!("{:.1} MB with 50 services, {:.1} MB at most", of("VmRSS:"), of("VmHWM:"));
    assert!(std::env::var_os("ZERO").is_some() || of("VmHWM:") < 5.0);
}

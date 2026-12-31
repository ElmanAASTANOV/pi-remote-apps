//! The questions of the window: the side that asks, and the side that knows.

use crate::caught::{Caught, Request};
use serde::Deserialize;
use serde_json::{Value, json};
use std::fs::{self, Permissions};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::os::fd::AsRawFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

const LONGEST: u64 = 64 * 1024;
/// The part that catches may have been started only now, and a small device takes a moment for that.
const START: Duration = Duration::from_secs(3);
/// A window that is gone gets noticed after this.
const PULSE: Duration = Duration::from_secs(20);
const STATUSES: [u16; 12] = [200, 201, 202, 204, 400, 401, 403, 404, 410, 429, 500, 503];

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Question {
    State,
    /// The state now, and again after each change.
    Follow,
    One { id: u64 },
    /// The status for all answers from now on.
    Answer { status: u16 },
    Clear,
    /// A new address. The old one stops to work.
    Renew,
    /// Sends a caught request to an app on this device.
    Again { id: u64, port: u16 },
}

type Failure = (&'static str, String);
fn line_of(says: Result<Value, Failure>) -> String {
    let says = match says {
        Ok(ok) => json!({ "ok": ok }),
        Err((kind, message)) => json!({ "error": { "kind": kind, "message": message } }),
    };
    format!("{says}\n")
}

// ---- the side that knows

/// Requests can hold keys. So only root and whoever added the app may ask.
fn may_ask(stream: &UnixStream, owner: Option<u32>) -> bool {
    asks(stream).is_some_and(|who| who == 0 || Some(who) == owner)
}

#[cfg(target_os = "linux")]
fn asks(stream: &UnixStream) -> Option<u32> {
    let mut who = libc::ucred { pid: 0, uid: u32::MAX, gid: u32::MAX };
    let mut size = size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: `who` and `size` fit what the call writes.
    let done = unsafe { libc::getsockopt(stream.as_raw_fd(), libc::SOL_SOCKET, libc::SO_PEERCRED, (&raw mut who).cast(), &mut size) };
    (done == 0).then_some(who.uid)
}
/// Only for ./try on a Mac.
#[cfg(not(target_os = "linux"))]
fn asks(stream: &UnixStream) -> Option<u32> {
    let (mut user, mut group) = (0, 0);
    // SAFETY: the call only fills in the two numbers.
    (unsafe { libc::getpeereid(stream.as_raw_fd(), &mut user, &mut group) } == 0).then_some(user)
}

pub fn open(data: &Path, caught: Arc<Caught>) -> Result<(), String> {
    let at = data.join("window");
    let failed = |e: std::io::Error| format!("Can't open {}: {e}", at.display());
    // It gets its name last, so whoever finds it may use it at once.
    let part = data.join("window.part");
    let _ = fs::remove_file(&part);
    let door = UnixListener::bind(&part).map_err(failed)?;
    fs::set_permissions(&part, Permissions::from_mode(0o666)).and_then(|()| fs::rename(&part, &at)).map_err(failed)?;
    let owner = std::env::var("OWNER").ok().and_then(|name| name.parse().ok().or_else(|| uid_of(&name)));
    std::thread::spawn(move || {
        for stream in door.incoming().flatten() {
            let caught = Arc::clone(&caught);
            let run = move || {
                let _ = talk(stream, &caught, owner);
            };
            let _ = std::thread::Builder::new().stack_size(128 * 1024).spawn(run);
        }
    });
    Ok(())
}

fn uid_of(name: &str) -> Option<u32> {
    let all = fs::read_to_string("/etc/passwd").ok()?;
    all.lines().find_map(|l| { let mut p = l.split(':'); (p.next() == Some(name)).then(|| p.nth(1)?.parse().ok()).flatten() })
}

fn talk(mut stream: UnixStream, caught: &Caught, owner: Option<u32>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    // Whoever still writes would not hear the refusal.
    let mut text = String::new();
    BufReader::new(&stream).take(LONGEST).read_line(&mut text)?;
    if !may_ask(&stream, owner) {
        return stream.write_all(line_of(Err(("denied", "Somebody else added this app, so only they see what it catches".into()))).as_bytes());
    }
    let question = match serde_json::from_str(&text) {
        Ok(q) => q,
        Err(e) => return stream.write_all(line_of(Err(("invalid", format!("The question can't be read: {e}")))).as_bytes()),
    };
    if let Question::Follow = question {
        let mut turn = caught.turn();
        let mut says = caught.state(0);
        loop {
            let last = says["last"].as_u64().unwrap_or(0);
            stream.write_all(line_of(Ok(says)).as_bytes())?;
            // An empty line finds out if somebody is still there.
            (turn, says) = loop {
                match caught.wait(turn, last, PULSE) {
                    Some(news) => break news,
                    None => stream.write_all(b"\n")?,
                }
            };
        }
    }
    stream.write_all(line_of(answer(caught, question)).as_bytes())
}

fn answer(caught: &Caught, question: Question) -> Result<Value, Failure> {
    let gone = || ("missing", "This request is gone. Newer ones took its place".to_string());
    match question {
        Question::State | Question::Follow => {}
        Question::One { id } => return caught.one(id).map(|r| r.whole()).ok_or_else(gone),
        Question::Answer { status } if STATUSES.contains(&status) => caught.answer_with(status),
        Question::Answer { status } => return Err(("invalid", format!("{status} is no answer to choose"))),
        Question::Clear => caught.clear(),
        Question::Renew => caught.renew().map_err(|e| ("other", e))?,
        Question::Again { id, port } => return send(&caught.one(id).ok_or_else(gone)?, port),
    }
    Ok(caught.state(0))
}

/// These belong to the way the request came, not to what it says.
const NOT_AGAIN: [&str; 9] = ["host", "content-length", "transfer-encoding", "connection", "expect", "keep-alive", "te", "trailer", "upgrade"];

/// Only to this device, so nobody can reach others through it.
fn send(request: &Request, port: u16) -> Result<Value, Failure> {
    if request.bytes > request.body.len() {
        return Err(("invalid", "Only its beginning was kept, so it can't be sent again".into()));
    }
    let start = Instant::now();
    let failed = |e: std::io::Error| match e.kind() {
        ErrorKind::ConnectionRefused => ("missing", format!("Nothing listens on port {port}. Start your app first")),
        ErrorKind::WouldBlock | ErrorKind::TimedOut => ("other", "Your app did not answer within 15 seconds".to_string()),
        _ => ("other", format!("Your app did not take it: {e}")),
    };
    let mut to = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_secs(5)).map_err(failed)?;
    to.set_read_timeout(Some(Duration::from_secs(15))).map_err(failed)?;
    to.set_write_timeout(Some(Duration::from_secs(15))).map_err(failed)?;
    let mut head = format!("{} {} HTTP/1.1\r\nHost: localhost:{port}\r\nConnection: close\r\n", request.method, request.path);
    for (name, value) in request.headers.iter().filter(|(n, _)| !NOT_AGAIN.contains(&n.to_ascii_lowercase().as_str())) {
        head += &format!("{name}: {value}\r\n");
    }
    head += &format!("Content-Length: {}\r\n\r\n", request.body.len());
    to.write_all(head.as_bytes()).and_then(|()| to.write_all(&request.body)).map_err(failed)?;
    let mut says = Vec::new();
    // What came before a fault is worth showing.
    let read = to.take(16 * 1024).read_to_end(&mut says);
    if says.is_empty() {
        read.map_err(failed)?;
    }
    let text = String::from_utf8_lossy(&says);
    let status = text.split(' ').nth(1).and_then(|s| s.parse::<u16>().ok()).ok_or(("other", "Your app gave no answer that a web server would give".to_string()))?;
    let body = text.split_once("\r\n\r\n").map_or("", |(_, b)| b);
    Ok(json!({ "status": status, "ms": start.elapsed().as_millis() as u64, "text": body.chars().take(4000).collect::<String>() }))
}

// ---- the side that asks

pub fn ask(data: &Path) -> Result<(), String> {
    let mut line = String::new();
    let mut input = BufReader::new(std::io::stdin());
    input.by_ref().take(LONGEST).read_line(&mut line).map_err(|e| e.to_string())?;
    let mut out = std::io::stdout();
    let mut says = |text: &str| out.write_all(text.as_bytes()).and_then(|()| out.flush()).map_err(|e| e.to_string());
    let begun = Instant::now();
    let mut stream = loop {
        let e = match UnixStream::connect(data.join("window")) {
            Ok(stream) => break stream,
            Err(e) => e,
        };
        if !matches!(e.kind(), ErrorKind::NotFound | ErrorKind::ConnectionRefused) {
            return Err(format!("The part that catches can't be reached: {e}"));
        }
        if begun.elapsed() > START {
            return says(&line_of(Err(("stopped", "It does not catch at the moment".into()))));
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    stream.write_all(format!("{}\n", line.trim_end()).as_bytes()).map_err(|e| e.to_string())?;
    if serde_json::from_str::<Value>(&line).is_ok_and(|q| q["do"] == "follow") {
        // Pi Remote ends the input when nobody looks any more.
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut input, &mut std::io::sink());
            std::process::exit(0);
        });
    }
    for part in BufReader::new(stream).split(b'\n') {
        let Ok(part) = part else { break };
        if !part.is_empty() {
            says(&format!("{}\n", String::from_utf8_lossy(&part)))?;
        }
    }
    Ok(())
}

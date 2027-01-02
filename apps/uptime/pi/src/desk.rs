//! The questions of the window: the side that asks, and the side that knows.

use crate::checks::Check;
use crate::probe;
use crate::report::Every;
use crate::said::Words;
use crate::tell::{self, Message, Sort};
use crate::watch::{Failure, STACK, Watch};
use serde::Deserialize;
use serde_json::{Value, json};
use std::fs::{self, Permissions};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

const LONGEST: u64 = 64 * 1024;
/// The part that watches may have been started only now, and a small device takes a moment for that.
const START: Duration = Duration::from_secs(3);
/// A window that is gone gets noticed after this.
const PULSE: Duration = Duration::from_secs(20);

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Question {
    State,
    /// The state now, and again what changed.
    Follow,
    /// The past of one of them.
    One { id: u32 },
    /// Looks once and keeps nothing of it.
    Try { check: Check },
    Save { check: Check },
    Remove { id: u32 },
    Pause { id: u32, paused: bool },
    Hurry { id: Option<u32> },
    /// Where messages go from now on.
    Tell { to: String },
    /// Sends a message there to see if it arrives.
    Test { to: String },
    Page { on: bool },
    /// How often a report goes out from now on.
    Report { every: Every },
    /// Sends one at once.
    Send { every: Every },
}

/// The language that the user has in Pi Remote, which goes with each question. An old one doesn't say it.
#[derive(Deserialize)]
struct Speaks {
    language: Option<String>,
}

fn line_of(says: Result<Value, Failure>) -> String {
    let says = match says {
        Ok(ok) => json!({ "ok": ok }),
        Err((kind, message)) => json!({ "error": { "kind": kind, "message": message } }),
    };
    format!("{says}\n")
}

// ---- the side that knows

/// The address for messages is as good as a key. So only root and whoever added the app may ask.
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

pub fn open(data: &Path, watch: Arc<Watch>) -> Result<(), String> {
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
            let watch = Arc::clone(&watch);
            let run = move || {
                let _ = talk(stream, &watch, owner);
            };
            let _ = std::thread::Builder::new().stack_size(STACK).spawn(run);
        }
    });
    Ok(())
}

fn uid_of(name: &str) -> Option<u32> {
    let all = fs::read_to_string("/etc/passwd").ok()?;
    all.lines().find_map(|l| { let mut p = l.split(':'); (p.next() == Some(name)).then(|| p.nth(1)?.parse().ok()).flatten() })
}

fn talk(mut stream: UnixStream, watch: &Watch, owner: Option<u32>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    // Whoever still writes would not hear the refusal.
    let mut text = String::new();
    BufReader::new(&stream).take(LONGEST).read_line(&mut text)?;
    if !may_ask(&stream, owner) {
        return stream.write_all(line_of(Err(("denied", "Somebody else added this app, so only they see what it watches".into()))).as_bytes());
    }
    let question = match serde_json::from_str(&text) {
        Ok(q) => q,
        Err(e) => return stream.write_all(line_of(Err(("invalid", format!("The question can't be read: {e}")))).as_bytes()),
    };
    if let Ok(Speaks { language: Some(language) }) = serde_json::from_str(&text) {
        watch.speak(&language);
    }
    if let Question::Follow = question {
        let (mut turn, mut says) = watch.state();
        loop {
            stream.write_all(line_of(Ok(says)).as_bytes())?;
            // An empty line finds out if somebody is still there.
            (turn, says) = loop {
                match watch.wait(turn, PULSE) {
                    Some(news) => break news,
                    None => stream.write_all(b"\n")?,
                }
            };
        }
    }
    stream.write_all(line_of(answer(watch, question)).as_bytes())
}

fn answer(watch: &Watch, question: Question) -> Result<Value, Failure> {
    match question {
        Question::State | Question::Follow => Ok(watch.state().1),
        Question::One { id } => watch.one(id),
        Question::Try { check } => {
            let check = check.tidy().map_err(|e| ("invalid", e))?;
            let (seen, levels) = (probe::look(&check), check.kind.levels());
            watch.learn(seen.after);
            Ok(json!({ "ms": seen.ms, "clock": seen.is_clock(), "why": seen.why, "cert": seen.cert.map(|c| c.end), "levels": levels }))
        }
        Question::Save { check } => watch.save(check),
        Question::Remove { id } => watch.remove(id),
        Question::Pause { id, paused } => watch.pause(id, paused),
        Question::Hurry { id } => Ok(watch.hurry(id)),
        Question::Tell { to } => watch.tell_to(&to),
        Question::Test { to } => tell::send(&Message { to, text: Words::of(&watch.language()).say("Uptime can reach you here\nYou get a message like this when a service stops to answer", &[]), sort: Sort::Good }).map(|()| Value::Null).map_err(|e| ("other", e)),
        Question::Page { on } => watch.show_page(on),
        Question::Report { every } => watch.report_every(every),
        Question::Send { every } => watch.report_now(every),
    }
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
            return Err(format!("The part that watches can't be reached: {e}"));
        }
        if begun.elapsed() > START {
            return says(&line_of(Err(("stopped", "It does not watch at the moment".into()))));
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

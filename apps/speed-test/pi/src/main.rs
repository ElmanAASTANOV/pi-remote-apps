//! Answers one question of the window and ends: `speed-test < QUESTION`. Both are one line of JSON. If the question says
//! `live`, there are more lines on the way to the answer, which then stands in `done`. Pi Remote starts it for each part of a test, so nothing runs in between, and nothing is measured that nobody asked for.

mod disk;
mod here;
mod home;
mod internet;
mod live;
mod servers;
mod tcp;

use internet::Way;
use serde_json::{Value, json};
use std::io::{BufRead, Read, Write};
use std::process::ExitCode;
use std::time::{Duration, Instant};

/// How long one computer waits for the part that another one measures.
const TO_WAIT: Duration = Duration::from_secs(20);

/// What went wrong, in words that the window can show, and one of the kinds that the kit knows.
#[derive(Debug)]
pub struct Failure {
    pub kind: &'static str,
    pub message: String,
}
impl Failure {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Failure { kind, message: message.into() }
    }
    pub fn other(message: impl Into<String>) -> Self {
        Failure::new("other", message)
    }
}

fn main() -> ExitCode {
    if let Some(word) = std::env::args_os().nth(1) {
        if word == "version" {
            println!("{}", env!("CARGO_PKG_VERSION"));
            return ExitCode::SUCCESS;
        }
        eprintln!("speed-test < QUESTION");
        return ExitCode::FAILURE;
    }
    let mut out = std::io::stdout();
    let said = match answer(&mut out) {
        Ok(None) => Ok(()), // it wrote its answer by itself
        Ok(Some(ok)) => writeln!(out, "{}", json!({ "ok": ok })),
        Err(Failure { kind, message }) => writeln!(out, "{}", json!({ "error": { "kind": kind, "message": message } })),
    };
    if said.is_ok() { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}

fn answer(out: &mut impl Write) -> Result<Option<Value>, Failure> {
    let mut text = String::new();
    let read = std::io::stdin().lock().take(4096).read_line(&mut text).map_err(|e| e.to_string());
    let question: Value = read.and_then(|_| serde_json::from_str(&text).map_err(|e| e.to_string())).map_err(|e| Failure::new("invalid", format!("The question can't be read: {e}")))?;
    let name = question["do"].as_str().unwrap_or_default();
    if name == "about" {
        return Ok(Some(about()));
    }
    let is_live = question["live"] == true && name != "home";
    if is_live {
        live::begin();
    }
    // Two tests at the same time would only measure each other.
    let _mine = turn()?;
    let done = match name {
        "near" => servers::nearest().map(Some),
        "delay" => internet::delay(&servers::named(&question)?).map(Some),
        "down" => internet::run(Way::Down, servers::named(&question)?).map(Some),
        "up" => internet::run(Way::Up, servers::named(&question)?).map(Some),
        "home" => home::measure(out).map(|()| None).map_err(|e| Failure::other(e.to_string())),
        "disk" => disk::measure(question["at"].as_str().unwrap_or_default()).map(Some),
        _ => Err(Failure::new("invalid", format!("The question can't be read: nobody knows “{name}”"))),
    }?;
    Ok(done.map(|done| if is_live { json!({ "done": done }) } else { done }))
}

/// What there is to test, and what a test takes.
fn about() -> Value {
    json!({
        "disks": here::disks().iter().map(here::Disk::says).collect::<Vec<_>>(),
        "link": here::way_out(),
        "servers": servers::say(),
        "most": { "down": internet::MOST_DOWN, "up": internet::MOST_UP, "disk": disk::MOST_WRITTEN },
    })
}

/// A name that only one program on this device can hold. It is no file, and goes when the program ends, however it ends.
#[cfg(target_os = "linux")]
fn turn() -> Result<std::os::unix::net::UnixListener, Failure> {
    use std::os::linux::net::SocketAddrExt;
    use std::os::unix::net::{SocketAddr, UnixListener};
    let name = SocketAddr::from_abstract_name("pi-remote-speed-test").map_err(|e| Failure::other(e.to_string()))?;
    let begun = Instant::now();
    loop {
        match UnixListener::bind_addr(&name) {
            Ok(mine) => return Ok(mine),
            Err(e) if e.kind() != std::io::ErrorKind::AddrInUse => {
                return Err(Failure::other(e.to_string()));
            }
            Err(_) if begun.elapsed() > TO_WAIT => {
                return Err(Failure::other("Somebody else is testing this device right now. Try again in a minute"));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}
#[cfg(not(target_os = "linux"))]
#[allow(clippy::unnecessary_wraps)]
fn turn() -> Result<(Instant, Duration), Failure> {
    Ok((Instant::now(), TO_WAIT))
}

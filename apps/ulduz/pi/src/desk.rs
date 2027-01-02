//! The questions of the window: the side that asks, and the side that knows. Only here can somebody choose the password and
//! the folder, and only the one who got the app, or root.
use crate::{places, server::App, settings::NAME, turns, upload::free};
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs::{self, Permissions},
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    os::{fd::AsRawFd, unix::{fs::{MetadataExt, PermissionsExt}, net::{UnixListener, UnixStream}}},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

const LONGEST: u64 = 64 * 1024;
/// The service may have been started only now, and a small device takes a moment for that.
const START: Duration = Duration::from_secs(10);

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Question {
    /// What there is to choose, and how it is if it runs. The window's side answers this one.
    Look,
    /// Which folders are in one. The window's side answers this one too.
    Folders { path: String },
    State,
    /// The first time: both at once.
    Setup { password: String, folder: String },
    Password { password: String },
    Folder { folder: String },
}

/// The language that the person has in Pi Remote, which goes with each question. An old one doesn't say it.
#[derive(Deserialize)]
struct Speaks { language: Option<String> }

pub type Failure = (&'static str, String);
fn line_of(says: std::result::Result<Value, Failure>) -> String {
    let says = match says { Ok(ok) => json!({ "ok": ok }), Err((kind, message)) => json!({ "error": { "kind": kind, "message": message } }) };
    format!("{says}\n")
}
fn other(e: impl std::fmt::Display) -> Failure { ("other", format!("{e:#}")) }

// ---- the side that knows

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

/// Here each instance has a socket with the number of its port. Everybody may look which there are, or the window could not find one.
const DOORS: &str = "doors";

pub fn open(data: &Path, app: &Arc<App>, port: u16) -> Result<()> {
    let room = data.join(DOORS);
    let _one = turns::take(data, DOORS)?;
    fs::create_dir_all(&room)?;
    fs::set_permissions(&room, Permissions::from_mode(0o755))?;
    // what instances left behind that do not run any more, and an older version, which had only one
    for old in fs::read_dir(&room)?.flatten() { if UnixStream::connect(old.path()).is_err() { let _ = fs::remove_file(old.path()); } }
    let _ = fs::remove_file(data.join("window"));
    // It gets its name last, so whoever finds it may use it at once.
    let (at, part) = (room.join(port.to_string()), room.join(format!("{port}.part")));
    let door = UnixListener::bind(&part).with_context(|| format!("cannot open {}", at.display()))?;
    fs::set_permissions(&part, Permissions::from_mode(0o666))?;
    fs::rename(&part, &at)?;
    let owner = std::env::var("OWNER").ok().and_then(|n| n.parse().ok());
    let app = app.clone();
    std::thread::Builder::new().stack_size(256 << 10).spawn(move || {
        for stream in door.incoming().flatten() {
            let app = app.clone();
            let _ = std::thread::Builder::new().stack_size(512 << 10).spawn(move || { let _ = talk(stream, &app, owner); });
        }
    })?;
    Ok(())
}

fn talk(mut stream: UnixStream, app: &App, owner: Option<u32>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    // Whoever still writes would not hear the refusal.
    let mut text = String::new();
    BufReader::new(&stream).take(LONGEST).read_line(&mut text)?;
    let says = if !asks(&stream).is_some_and(|who| who == 0 || Some(who) == owner) {
        Err(("denied", "Somebody else added this app, so only they can look after it".into()))
    } else {
        if let Ok(Speaks { language: Some(language) }) = serde_json::from_str(&text) && let Err(e) = app.speak(&language) { eprintln!("{e:#}") }
        serde_json::from_str(&text).map_err(|e| ("invalid", format!("The question can't be read: {e}"))).and_then(|q| answer(app, q))
    };
    stream.write_all(line_of(says).as_bytes())
}

fn answer(app: &App, question: Question) -> std::result::Result<Value, Failure> {
    let good = |p: &str| match p.chars().count() { 8..=200 => Ok(()), 0..8 => Err(("invalid", "Take at least 8 letters or digits".to_string())), _ => Err(("invalid", "This password is too long".into())) };
    app.look();
    match question {
        Question::Look | Question::Folders { .. } | Question::State => {}
        Question::Setup { password, folder } => { good(&password)?; let folder = fits(folder)?; app.choose(Some(&password), Some(folder)).map_err(other)? }
        Question::Password { password } => { good(&password)?; app.choose(Some(&password), None).map_err(other)? }
        Question::Folder { folder } => { let folder = fits(folder)?; app.choose(None, Some(folder)).map_err(other)? }
    }
    let lib = app.lib();
    let (films, bytes) = lib.sums();
    Ok(json!({
        "folder": lib.movies, "there": lib.movies.is_dir(), "adds": places::may(&lib.movies, libc::W_OK | libc::X_OK),
        "films": films, "bytes": bytes, "free": free(&lib.movies), "busy": lib.busy(),
    }))
}
/// The window opened the folder as far as the person could. Whether that is enough shows only here.
fn fits(folder: String) -> std::result::Result<PathBuf, Failure> {
    let folder = PathBuf::from(folder);
    if !folder.is_absolute() || !places::may(&folder, libc::R_OK | libc::X_OK) || !folder.is_dir() { return Err(("denied", format!("Ulduz can't look into {}. Its owner has to open it, or choose another folder", folder.display()))) }
    Ok(folder)
}

// ---- the side that asks

pub fn ask(data: &Path) -> Result<()> {
    let mut line = String::new();
    BufReader::new(std::io::stdin()).take(LONGEST).read_line(&mut line)?;
    let says = reply(data, &line).unwrap_or_else(|e| line_of(Err(e)));
    let mut out = std::io::stdout();
    Ok(out.write_all(says.as_bytes()).and_then(|()| out.flush())?)
}

fn reply(data: &Path, line: &str) -> std::result::Result<String, Failure> {
    let question: Value = serde_json::from_str(line).map_err(|e| ("invalid", format!("The question can't be read: {e}")))?;
    let open = |folder: &Value| places::prepare(folder.as_str().unwrap_or_default(), fs::metadata(data).map_err(|_| ("missing", "The app is not on this device any more".to_string()))?.uid());
    match serde_json::from_value(question.clone()).map_err(|e| ("invalid", format!("Nobody knows this question: {e}")))? {
        Question::Look => {
            let now = match pass_on(data, &json!({ "do": "state", "language": question["language"] }), Duration::ZERO) {
                Ok(says) => { let says: Value = serde_json::from_str(&says).map_err(other)?; if says["error"].is_object() { return Ok(format!("{says}\n")) } says["ok"].clone() }
                Err(_) => Value::Null,
            };
            Ok(line_of(Ok(json!({ "set": data.join(NAME).exists(), "home": places::home(), "places": places::all(), "now": now }))))
        }
        Question::Folders { path } => places::inside(&path).map(|f| line_of(Ok(f))),
        Question::Setup { .. } | Question::Folder { .. } => {
            let mut question = question;
            question["folder"] = json!(open(&question["folder"])?);
            pass_on(data, &question, START)
        }
        Question::State | Question::Password { .. } => pass_on(data, &question, START),
    }
}

/// Any instance will do, since all know the same. None: none of them runs.
fn knock(data: &Path) -> std::result::Result<Option<UnixStream>, Failure> {
    let mut doors: Vec<PathBuf> = fs::read_dir(data.join(DOORS)).into_iter().flatten().flatten().map(|d| d.path()).filter(|d| d.extension().is_none()).collect();
    doors.sort();
    doors.push(data.join("window")); // of an older version that still runs while this one takes its place
    for door in doors {
        match UnixStream::connect(door) {
            Ok(stream) => return Ok(Some(stream)),
            Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::ConnectionRefused) => {}
            Err(e) => return Err(other(format!("Ulduz can't be reached: {e}"))),
        }
    }
    Ok(None)
}

fn pass_on(data: &Path, question: &Value, patience: Duration) -> std::result::Result<String, Failure> {
    let begun = Instant::now();
    loop {
        let Some(mut stream) = knock(data)? else {
            if begun.elapsed() >= patience { return Err(("stopped", "Ulduz does not run at the moment".into())) }
            std::thread::sleep(Duration::from_millis(50));
            continue;
        };
        let mut says = String::new();
        let heard = stream.write_all(format!("{question}\n").as_bytes()).and_then(|()| BufReader::new(stream).read_line(&mut says));
        if heard.is_ok() && !says.is_empty() { return Ok(says) }
        // it stopped just now. Another one can say how things are, but what changes something must not happen twice
        if question["do"] == "state" && begun.elapsed() < START { std::thread::sleep(Duration::from_millis(50)); continue }
        heard.map_err(other)?;
        return Err(("stopped", "Ulduz stopped before it could answer".into()));
    }
}

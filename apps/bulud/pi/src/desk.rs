//! The questions of the window: the side that asks, and the side that knows. Only here can somebody make accounts and choose
//! the folder, and only the one who got the app, or root. Nobody sees what people keep, or how they look: only usernames.
use crate::{accounts, http::No, places, server::App, settings::NAME, store::{SPARE, disk}, turns};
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
    /// The first time, and also later.
    Folder { folder: String },
    Create { username: String, #[serde(default)] name: String, #[serde(default)] surname: String, most: i64 },
    /// A new link to choose a password with.
    Link { id: i64 },
    /// A first password in place of the link.
    Word { id: i64 },
    Limit { id: i64, most: i64 },
    Turn { id: i64, on: bool },
    /// With all files.
    Remove { id: i64 },
}

/// The language that the person has in Pi Remote, which goes with each question. An old one doesn't say it.
#[derive(Deserialize)]
struct Speaks { language: Option<String> }

pub type Failure = (&'static str, String);
fn line_of(says: std::result::Result<Value, Failure>) -> String {
    let says = match says { Ok(ok) => json!({ "ok": ok }), Err((kind, message)) => json!({ "error": { "kind": kind, "message": message } }) };
    format!("{says}\n")
}
fn told(No(_, word, text): No) -> Failure { (match word { "missing" | "exists" | "denied" | "invalid" => word, _ => "other" }, text) }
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
        if let Ok(Speaks { language: Some(language) }) = serde_json::from_str(&text) { app.store.speak(&language) }
        serde_json::from_str(&text).map_err(|e| ("invalid", format!("The question can't be read: {e}"))).and_then(|q| answer(app, q))
    };
    stream.write_all(line_of(says).as_bytes())
}

fn answer(app: &App, question: Question) -> std::result::Result<Value, Failure> {
    let store = &app.store;
    let most_ok = |most: i64| if (10_000_000..=1 << 50).contains(&most) { Ok(()) } else { Err(("invalid", "This limit does not work".to_string())) };
    let mut more = json!({});
    match question {
        Question::Look | Question::Folders { .. } | Question::State => {}
        Question::Folder { folder } => store.move_to(fits(folder)?).map_err(told)?,
        Question::Create { username, name, surname, most } => { most_ok(most)?; let id = accounts::create(store, &username, &name, &surname, most).map_err(told)?; more = json!({ "id": id, "link": accounts::link(store, id).map_err(told)? }) }
        Question::Link { id } => more = json!({ "id": id, "link": accounts::link(store, id).map_err(told)? }),
        Question::Word { id } => more = json!({ "id": id, "word": accounts::word(store, id).map_err(told)? }),
        Question::Limit { id, most } => { most_ok(most)?; accounts::limit(store, id, most).map_err(told)? }
        Question::Turn { id, on } => accounts::turn(store, id, on).map_err(told)?,
        Question::Remove { id } => { accounts::turn(store, id, false).map_err(told)?; store.drop_person(id).map_err(told)? }
    }
    let base = store.base();
    let db = store.db();
    let people = db.prepare("SELECT id, username, most, off, made, max(seen, coalesce((SELECT max(seen) FROM keys k WHERE k.person = p.id), 0)), lock IS NOT NULL, start IS NOT NULL AND start_until > ?1, (SELECT count(*) FROM sessions s WHERE s.person = p.id) + (SELECT count(*) FROM keys k WHERE k.person = p.id) FROM people p ORDER BY off > 0, username")
        .and_then(|mut q| q.query_map([crate::store::now()], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "username": r.get::<_, String>(1)?, "most": r.get::<_, i64>(2)?, "off": r.get::<_, i64>(3)?, "made": r.get::<_, i64>(4)?, "seen": r.get::<_, i64>(5)?, "ready": r.get::<_, bool>(6)?, "linked": r.get::<_, bool>(7)?, "devices": r.get::<_, i64>(8)? })))?.collect::<rusqlite::Result<Vec<_>>>()).map_err(other)?;
    let mut all_used = 0;
    let people: Vec<Value> = people.into_iter().map(|mut p| { let used = store.used(&db, p["id"].as_i64().unwrap_or(0)).unwrap_or(0); all_used += used; p["used"] = json!(used); p }).collect();
    let (size, free) = disk(&base).unwrap_or((0, 0));
    // what Bulud can have at most: what it has, and what is free without the spare part
    let room = all_used as u64 + free.saturating_sub(SPARE);
    Ok(json!({ "set": store.is_set(), "folder": base, "there": store.own("").is_dir(), "writes": places::may(&base, libc::W_OK | libc::X_OK), "size": size, "free": free, "room": room, "used": all_used, "people": people, "new": more }))
}
/// The window opened the folder as far as the person could. Whether that is enough shows only here.
fn fits(folder: String) -> std::result::Result<PathBuf, Failure> {
    let folder = PathBuf::from(folder);
    if !folder.is_absolute() || !places::may(&folder, libc::R_OK | libc::W_OK | libc::X_OK) || !folder.is_dir() { return Err(("denied", format!("Bulud can't write into {}. Its owner has to open it, or choose another folder", folder.display()))) }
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
        Question::Folder { .. } => {
            let mut question = question;
            question["folder"] = json!(open(&question["folder"])?);
            pass_on(data, &question, START)
        }
        _ => pass_on(data, &question, START),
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
            Err(e) => return Err(other(format!("Bulud can't be reached: {e}"))),
        }
    }
    Ok(None)
}

fn pass_on(data: &Path, question: &Value, patience: Duration) -> std::result::Result<String, Failure> {
    let begun = Instant::now();
    loop {
        let Some(mut stream) = knock(data)? else {
            if begun.elapsed() >= patience { return Err(("stopped", "Bulud does not run at the moment".into())) }
            std::thread::sleep(Duration::from_millis(50));
            continue;
        };
        let mut says = String::new();
        let heard = stream.write_all(format!("{question}\n").as_bytes()).and_then(|()| BufReader::new(stream).read_line(&mut says));
        if heard.is_ok() && !says.is_empty() { return Ok(says) }
        // it stopped just now. Another one can say how things are, but what changes something must not happen twice
        if question["do"] == "state" && begun.elapsed() < START { std::thread::sleep(Duration::from_millis(50)); continue }
        heard.map_err(other)?;
        return Err(("stopped", "Bulud stopped before it could answer".into()));
    }
}

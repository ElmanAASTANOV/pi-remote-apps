//! The page, the list of worlds, and the way into one. A thread for each visitor, and one for each world somebody plays in.
use crate::{line::{Line, Said}, world::{self, About, Kept, World}};
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

pub struct Asset { pub url: &'static str, pub kind: &'static str, pub body: &'static [u8] }
include!(concat!(env!("OUT_DIR"), "/assets.rs"));

const IDLE: Duration = Duration::from_secs(20);
/// A browser in the background says something once a minute.
const SILENT: Duration = Duration::from_secs(150);
const MOST_HEAD: usize = 8 << 10;

/// A world on the card. It takes memory only while somebody plays in it.
struct Place { id: String, folder: PathBuf, about: Mutex<About>, live: Mutex<Option<World>> }
pub struct App { data: PathBuf, places: Mutex<BTreeMap<String, Arc<Place>>>, guess: Mutex<()> }

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
fn random() -> io::Result<[u8; 8]> { let mut b = [0; 8]; File::open("/dev/urandom")?.read_exact(&mut b)?; Ok(b) }
fn hex(b: &[u8]) -> String { b.iter().map(|b| format!("{b:02x}")).collect() }
/// The code is short, so this only keeps it from being read by accident. What stops guessing is that each wrong try takes a second.
fn secret(salt: &str, code: &str) -> String { let mut h = sha1_smol::Sha1::from(format!("{salt}:{code}")).digest().bytes(); for _ in 0..500 { h = sha1_smol::Sha1::from(h).digest().bytes() } hex(&h) }
fn tidy(name: &str, most: usize) -> Option<String> { let n: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).take(most).collect(); (!n.is_empty()).then_some(n) }

impl App {
    pub fn open(data: &Path) -> Result<App> {
        let root = data.join("worlds");
        fs::create_dir_all(&root).with_context(|| format!("cannot make {}", root.display()))?;
        let mut places = BTreeMap::new();
        for e in fs::read_dir(&root)?.flatten() {
            let (id, folder) = (e.file_name().to_string_lossy().into_owned(), e.path());
            match fs::read(folder.join("world.json")).map_err(anyhow::Error::from).and_then(|b| Ok(serde_json::from_slice::<About>(&b)?)) {
                Ok(about) => { places.insert(id.clone(), Arc::new(Place { id, folder, about: Mutex::new(about), live: Mutex::default() })); }
                Err(e) => eprintln!("The world in {} can't be read: {e:#}", folder.display()),
            }
        }
        Ok(App { data: data.into(), places: Mutex::new(places), guess: Mutex::default() })
    }
    pub fn worlds(&self) -> Value {
        let places: Vec<_> = lock(&self.places).values().cloned().collect();
        places.iter().map(|p| {
            let live = lock(&p.live);
            let about = lock(&p.about);
            json!({ "id": p.id, "name": about.name, "days": (live.as_ref().map_or(about.clock, |w| w.about.clock) / world::DAY) as u32 + 1, "players": live.as_ref().map(World::names).unwrap_or_default() })
        }).collect()
    }
    fn create(&self, wish: &[u8]) -> std::result::Result<Value, String> {
        #[derive(Deserialize)]
        struct Wish { name: String, #[serde(default)] seed: String }
        let wish: Wish = serde_json::from_slice(wish).map_err(|_| "This can't be read")?;
        let name = tidy(&wish.name, 40).ok_or("Give the world a name")?;
        let made = || -> Result<String> {
            let dice = random()?;
            let seed = match wish.seed.trim() { "" => u32::from_be_bytes(dice[4..].try_into()?), s => s.parse().unwrap_or_else(|_| s.bytes().fold(2_166_136_261, |h, b| (h ^ b as u32).wrapping_mul(16_777_619))) };
            let id = hex(&dice[..4]);
            let folder = self.data.join("worlds").join(&id);
            // it begins in the morning
            let about = About { name: name.clone(), seed, clock: world::DAY * 0.14 };
            fs::create_dir_all(folder.join("players"))?;
            world::write_whole(&folder.join("world.json"), &serde_json::to_vec(&about)?)?;
            lock(&self.places).insert(id.clone(), Arc::new(Place { id: id.clone(), folder, about: Mutex::new(about), live: Mutex::default() }));
            Ok(id)
        };
        if lock(&self.places).values().any(|p| lock(&p.about).name.to_lowercase() == name.to_lowercase()) { return Err("There is a world with this name already".into()) }
        made().map(|id| json!({ "id": id })).map_err(|e| { eprintln!("{e:#}"); "The world could not be saved. Is the memory card full?".into() })
    }

    fn enter(&self, wish: &str, line: &Arc<Line>) -> std::result::Result<(Arc<Place>, u16), String> {
        #[derive(Deserialize)]
        struct Wish { world: String, name: String, code: String }
        let wish: Wish = serde_json::from_str(wish).map_err(|_| "This can't be read")?;
        let place = lock(&self.places).get(&wish.world).cloned().ok_or("This world is gone")?;
        let name = tidy(&wish.name, 20).ok_or("Type your name")?;
        if wish.code.chars().count() < 4 || wish.code.len() > 100 { return Err("The code needs 4 signs or more".into()) }
        let file = place.folder.join("players").join(format!("{}.json", hex(&sha1_smol::Sha1::from(name.to_lowercase()).digest().bytes()[..8])));
        let known = |file: &Path| -> std::result::Result<Option<Kept>, String> { match fs::read(file) { Ok(b) => serde_json::from_slice(&b).map(Some).map_err(|_| "What was saved of this player can't be read".into()), Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None), Err(e) => Err(format!("What was saved of this player can't be read: {e}")) } };
        {
            let _one = lock(&self.guess);
            if let Some(k) = known(&file)? && secret(&k.salt, &wish.code) != k.code { thread::sleep(Duration::from_secs(1)); return Err(format!("{name} plays here already, with another code. Take another name, or type the right code")) }
        }
        let mut live = lock(&place.live);
        let fresh = live.is_none();
        if fresh { *live = Some(World::open(&place.folder, lock(&place.about).clone()).map_err(|e| { eprintln!("{e:#}"); "This world can't be opened".to_string() })?) }
        let world = live.as_mut().unwrap();
        // the last place of somebody who still plays from another computer is not on the card yet
        if world.players.iter().any(|p| p.kept.name.to_lowercase() == name.to_lowercase()) { let id = world.players.iter().find(|p| p.kept.name.to_lowercase() == name.to_lowercase()).unwrap().id; world.leave(id) }
        let kept = match known(&file)? { Some(k) => k, None => { let salt = hex(&random().map_err(|e| e.to_string())?); Kept { name, code: secret(&salt, &wish.code), salt, at: None, turn: [0; 2], bag: BTreeMap::new() } } };
        let id = world.join(kept, file, line.clone());
        drop(live);
        if fresh { let place = place.clone(); thread::Builder::new().stack_size(256 << 10).spawn(move || run_world(&place)).map_err(|e| e.to_string())?; }
        Ok((place, id))
    }
    /// Before the program ends.
    pub fn save(&self) { for p in lock(&self.places).values() { if let Some(w) = lock(&p.live).as_mut() && let Err(e) = w.save() { eprintln!("{e:#}") } } }
}

fn run_world(place: &Place) {
    let beat = Duration::from_secs(1) / world::PACE;
    let mut next = Instant::now() + beat;
    loop {
        thread::sleep(next.saturating_duration_since(Instant::now()));
        // a slow moment is not caught up in a rush
        next = (next + beat).max(Instant::now());
        let mut live = lock(&place.live);
        let Some(world) = live.as_mut() else { return };
        if world.step() { continue }
        if let Err(e) = world.save() { eprintln!("{e:#}") }
        *lock(&place.about) = world.about.clone();
        *live = None;
        return;
    }
}

pub fn listen(port: u16) -> Result<TcpListener> {
    TcpListener::bind(("::", port)).or_else(|_| TcpListener::bind(("0.0.0.0", port))).with_context(|| format!("cannot listen on port {port}"))
}
/// There is no limit to visitors in here. If the device has no room for one more thread, that one gets no answer and the others play on.
pub fn run(app: &Arc<App>, listener: &TcpListener) {
    for stream in listener.incoming() {
        let Ok(stream) = stream else { thread::sleep(Duration::from_millis(50)); continue };
        let app = app.clone();
        if let Err(e) = thread::Builder::new().stack_size(128 << 10).spawn(move || { let _ = talk(&app, stream); }) { eprintln!("cannot start a thread: {e}") }
    }
}

fn send(mut to: &TcpStream, status: &str, head: &str, body: &[u8]) -> io::Result<()> {
    to.write_all(&[format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\n{head}\r\n", body.len()).as_bytes(), body].concat())
}
fn send_json(to: &TcpStream, status: &str, what: &Value) -> io::Result<()> { send(to, status, "Content-Type: application/json\r\nCache-Control: no-store\r\n", what.to_string().as_bytes()) }

fn talk(app: &App, stream: TcpStream) -> io::Result<()> {
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(IDLE))?;
    stream.set_write_timeout(Some(Duration::from_secs(60)))?;
    let mut buf = Vec::new();
    loop {
        let mut heads = [httparse::EMPTY_HEADER; 48];
        let mut r = httparse::Request::new(&mut heads);
        let used = match r.parse(&buf) {
            Ok(httparse::Status::Complete(n)) => n,
            Ok(_) if buf.len() < MOST_HEAD => { let mut b = [0; 2048]; match (&stream).read(&mut b)? { 0 => return Ok(()), n => buf.extend(&b[..n]) } continue }
            _ => return send(&stream, "400 Bad Request", "Connection: close\r\n", b""),
        };
        let head = |n: &str| r.headers.iter().find(|h| h.name.eq_ignore_ascii_case(n)).and_then(|h| std::str::from_utf8(h.value).ok());
        let (method, path) = (r.method.unwrap_or_default(), r.path.unwrap_or_default().split('?').next().unwrap_or_default());
        // a page from elsewhere must not make worlds or play
        let own = head("origin").is_some_and(|o| o.split_once("://").map(|o| o.1) == head("host"));
        match (method, path) {
            ("GET", "/play") => {
                let Some(key) = head("sec-websocket-key").filter(|_| own) else { return send(&stream, "400 Bad Request", "Connection: close\r\n", b"") };
                let accept = base64(&sha1_smol::Sha1::from(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11")).digest().bytes());
                (&stream).write_all(format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n").as_bytes())?;
                drop(buf);
                return play(app, stream);
            }
            ("GET", "/") => {
                let head_ = format!("ETag: {PAGE_TAG}\r\nCache-Control: no-cache\r\nContent-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'\r\n");
                if head("if-none-match") == Some(PAGE_TAG) { send(&stream, "304 Not Modified", &head_, b"")? } else { send(&stream, "200 OK", &format!("Content-Type: text/html; charset=utf-8\r\nContent-Encoding: gzip\r\n{head_}"), PAGE)? }
            }
            ("GET", "/api/worlds") => send_json(&stream, "200 OK", &json!({ "worlds": app.worlds() }))?,
            ("POST", "/api/worlds") => {
                let len = head("content-length").and_then(|n| n.parse::<usize>().ok()).unwrap_or(0);
                if !own || len > 4096 { return send(&stream, "400 Bad Request", "Connection: close\r\n", b"") }
                while buf.len() < used + len { let mut b = [0; 1024]; match (&stream).read(&mut b)? { 0 => return Ok(()), n => buf.extend(&b[..n]) } }
                match app.create(&buf[used..used + len]) { Ok(v) => send_json(&stream, "200 OK", &v)?, Err(why) => send_json(&stream, "409 Conflict", &json!({ "error": why }))? }
                buf.drain(..used + len);
                continue;
            }
            ("GET", path) => match ASSETS.iter().find(|a| a.url == path) {
                Some(a) => send(&stream, "200 OK", &format!("Content-Type: {}\r\nContent-Encoding: gzip\r\nCache-Control: public, max-age=31536000, immutable\r\n", a.kind), a.body)?,
                None => send(&stream, "404 Not Found", "", b"There is nothing here.")?,
            },
            _ => return send(&stream, "405 Method Not Allowed", "Connection: close\r\n", b""),
        }
        buf.drain(..used);
    }
}

fn play(app: &App, stream: TcpStream) -> io::Result<()> {
    let line = Arc::new(Line::new(stream.try_clone()?));
    let Said::Text(wish) = line.hear()? else { return Ok(()) };
    let (place, id) = match app.enter(&wish, &line) { Ok(in_) => in_, Err(why) => { line.text(&json!({ "no": why }).to_string()); thread::sleep(Duration::from_millis(200)); line.close(); return Ok(()) } };
    stream.set_read_timeout(Some(SILENT))?;
    while let Ok(said) = line.hear() {
        let mut live = lock(&place.live);
        let Some(world) = live.as_mut() else { break };
        match said {
            Said::Bytes(b) => if world.hear(id, &b).is_none() { break },
            Said::Text(t) => if let Ok(v) = serde_json::from_str::<Value>(&t) && let Some(text) = v["say"].as_str() { world.chat(id, text) },
            Said::Nothing => {}
            Said::Bye => break,
        }
    }
    if let Some(world) = lock(&place.live).as_mut() { world.leave(id) }
    line.close();
    Ok(())
}

fn base64(b: &[u8]) -> String {
    const SIGNS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    b.chunks(3).flat_map(|c| { let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32; (0..4).map(move |i| if i > c.len() { '=' } else { SIGNS[(n >> (18 - 6 * i) & 63) as usize] as char }) }).collect()
}

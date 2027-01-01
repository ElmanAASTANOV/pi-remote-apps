//! Takes requests, one thread for each connection. A thread that waits costs about 10 KB.
use crate::{accounts::{self, Door, Drive}, dav, files, http::{self, ASK, Body, FOREVER, Incoming, No, Reply, Request, Result, missing, no}, settings::Settings, store::{DAY, Store, lock, now}};
use anyhow::Context;
use serde_json::json;
use std::{
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::{AtomicI64, AtomicU32, Ordering}},
    time::Duration,
};

pub struct Asset { pub url: &'static str, pub kind: &'static str, pub zipped: bool, pub body: &'static [u8] }
include!(concat!(env!("OUT_DIR"), "/assets.rs"));

const MOST_CONNECTIONS: u32 = 96;
const MOST_HEAD: usize = 16 << 10;
/// A browser that keeps a connection open without a request.
const IDLE: Duration = Duration::from_secs(20);
/// A paused film stops taking data. After this long it has to ask again, which it does by itself.
const PAUSED: Duration = Duration::from_secs(30 * 60);
static OPEN: AtomicU32 = AtomicU32::new(0);

/// Counts for as long as it lives.
struct Count(&'static AtomicU32);
impl Count { fn new(n: &'static AtomicU32) -> (Self, u32) { let now = n.fetch_add(1, Ordering::Relaxed) + 1; (Count(n), now) } }
impl Drop for Count { fn drop(&mut self) { self.0.fetch_sub(1, Ordering::Relaxed); } }

pub struct App { pub store: Store, pub door: Door, data: PathBuf, pub settings: Mutex<Settings>, secret: String, tidied: AtomicI64 }
impl App {
    pub fn open(data: &Path) -> anyhow::Result<App> {
        let settings = Settings::read(data)?;
        // until somebody has chosen, it looks at a folder that does not exist
        let folder = settings.folder.clone().unwrap_or_else(|| data.join("no-folder-yet"));
        Ok(App { store: Store::open(data, folder)?, door: Door::default(), data: data.into(), settings: Mutex::new(settings), secret: accounts::token(32).map_err(|e| anyhow::anyhow!(e.2))?, tidied: AtomicI64::new(0) })
    }
    pub fn set(&self) -> bool { lock(&self.settings).folder.is_some() }
    pub fn choose(&self, folder: PathBuf) -> Result<()> {
        let mut s = lock(&self.settings);
        self.store.move_to(folder.clone())?;
        s.folder = Some(folder);
        s.save(&self.data)?;
        Ok(())
    }
    /// A browser that says no language gets the one of Pi Remote.
    pub fn speak(&self, language: &str) {
        let mut s = lock(&self.settings);
        if ["en", "de", "az"].contains(&language) && s.language != language { s.language = language.into(); if s.folder.is_some() && let Err(e) = s.save(&self.data) { eprintln!("{e:#}") } }
    }
    /// Nothing runs by itself. The first visitor of a day sets this off, and does not wait for it.
    fn tidy(self: &Arc<App>) {
        let last = self.tidied.load(Ordering::Relaxed);
        if now() - last < DAY || self.tidied.compare_exchange(last, now(), Ordering::Relaxed, Ordering::Relaxed).is_err() { return }
        let app = self.clone();
        let _ = std::thread::Builder::new().stack_size(512 << 10).spawn(move || app.store.tidy());
    }
}

pub fn run(app: Arc<App>, listener: TcpListener) -> anyhow::Result<()> {
    for stream in listener.incoming() {
        // out of file handles, or the visitor left at once: neither is a reason to stop
        let Ok(stream) = stream else { std::thread::sleep(Duration::from_millis(50)); continue };
        let (count, open) = Count::new(&OPEN);
        if open > MOST_CONNECTIONS {
            let _ = stream.set_write_timeout(Some(Duration::from_millis(200)));
            let _ = (&stream).write_all(b"HTTP/1.1 503 Service Unavailable\r\nRetry-After: 5\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            continue;
        }
        let app = app.clone();
        let started = std::thread::Builder::new().stack_size(512 << 10).spawn(move || { let _count = count; let _ = talk(&app, stream); });
        if let Err(e) = started { eprintln!("cannot start a thread: {e}") }
    }
    Ok(())
}
pub fn listen(port: u16) -> anyhow::Result<TcpListener> {
    // both kinds of addresses where the system has them, or else only the old one
    TcpListener::bind(("::", port)).or_else(|_| TcpListener::bind(("0.0.0.0", port))).with_context(|| format!("cannot listen on port {port}"))
}

fn talk(app: &Arc<App>, mut stream: TcpStream) -> io::Result<()> {
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(IDLE))?;
    stream.set_write_timeout(Some(PAUSED))?;
    let mut buf = vec![0; 2048];
    let mut filled = 0;
    loop {
        let (used, request) = match http::parse(&buf[..filled]) {
            Ok(Some(done)) => done,
            Ok(None) => {
                if filled == buf.len() {
                    if filled >= MOST_HEAD { http::send(&mut stream, Reply::text("431 Request Header Fields Too Large", "Too long."), false, false)?; return part(&stream) }
                    buf.resize(filled * 2, 0);
                }
                match stream.read(&mut buf[filled..])? { 0 => return Ok(()), n => filled += n }
                continue;
            }
            Err(()) => { http::send(&mut stream, Reply::text("400 Bad Request", "Not understood."), false, false)?; return part(&stream) }
        };
        buf.copy_within(used..filled, 0);
        filled -= used;
        let (reply, over) = {
            let mut body = Incoming { stream: &stream, early: &mut buf, filled: &mut filled, left: request.length.unwrap_or(0), chunked: request.chunked, begun: false };
            // a refusal comes before the body, so nobody sends a film for nothing
            let reply = answer(app, &request, &mut body).unwrap_or_else(Reply::no);
            // the rest of a short body is quicker to read than a new connection
            if !body.done() && body.left < 64 << 10 && !body.chunked { let _ = io::copy(&mut body, &mut io::sink()); }
            (reply, body.done())
        };
        // what is left of a body can't be told from the next request
        let keep = request.keep && over;
        http::send(&mut stream, reply, request.method == "HEAD", keep)?;
        if !keep { return part(&stream) }
    }
}
/// Closing with data still unread would reset the connection, and the answer might never be seen. So it reads what is on its way, within reason.
fn part(mut stream: &TcpStream) -> io::Result<()> {
    stream.shutdown(std::net::Shutdown::Write)?;
    stream.set_read_timeout(Some(Duration::from_millis(500)))?;
    let mut b = [0; 4096];
    for _ in 0..64 { if stream.read(&mut b)? == 0 { break } }
    Ok(())
}

const SAFE: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

fn answer(app: &Arc<App>, r: &Request, body: &mut Incoming) -> Result<Reply> {
    let path: Vec<&str> = r.path.trim_matches('/').split('/').collect();
    if r.waits && (path[0] != "dav" || r.authorization.is_some()) { let mut s = body.stream; s.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")? }
    match path[0] {
        "dav" => return match accounts::drive(&app.store, &app.secret, r)? {
            Drive::In(p) => { app.tidy(); dav::answer(&app.store, &p, r, body) }
            Drive::Out => Ok(dav::ask(&app.secret, false)),
            Drive::Stale => Ok(dav::ask(&app.secret, true)),
        },
        // Finder and Windows look at the top first
        _ if r.method == "OPTIONS" || r.method == "PROPFIND" => return Ok(Reply::empty("200 OK").with("DAV", "1, 2").with("Allow", "GET, HEAD, OPTIONS")),
        "api" => return api(app, r, &path[1..], body),
        _ if !r.is_get() => return no("405 Method Not Allowed", "invalid", "Only GET here"),
        // pdf.js makes the names of its parts by itself
        "a" if path.len() == 3 && path[1] == "v" => return ASSETS.iter().find(|a| a.url.rsplit('/').next() == Some(path[2])).map_or_else(missing, |a| Ok(http::zipped(r, a.kind, "private, max-age=604800", a.body))),
        "a" => return match ASSETS.iter().find(|a| a.url == r.path) {
            Some(a) if a.zipped => Ok(http::zipped(r, a.kind, FOREVER, a.body)),
            Some(a) => Ok(Reply::new("200 OK", a.kind, FOREVER, Body::Fixed(a.body))),
            None => missing(),
        },
        "favicon.ico" => return ASSETS.iter().find(|a| a.url.ends_with("/icon.svg")).map_or_else(missing, |a| Ok(http::zipped(r, a.kind, "max-age=86400", a.body))),
        _ => {}
    }
    // the page finds out by itself what to show
    if !matches!(path[0], "" | "folder" | "photos" | "shared" | "activity" | "starred" | "trash" | "devices" | "space" | "profile" | "search" | "open" | "start" | "s") { return missing() }
    Ok(http::fresh(r, PAGE_TAG, ASK, || http::zipped(r, "text/html; charset=utf-8", ASK, PAGE)).with("Content-Security-Policy", SAFE))
}

fn api(app: &Arc<App>, r: &Request, path: &[&str], body: &mut Incoming) -> Result<Reply> {
    // a page from elsewhere can't set this, so it can't use somebody's session
    if !r.is_get() && !r.own { return no("403 Forbidden", "denied", "Only the page of Bulud may do this") }
    let store = &app.store;
    match (r.method.as_str(), path) {
        ("POST", ["login"]) => { let l: accounts::Login = http::json(body)?; let t = accounts::login(store, &app.door, &l, &r.agent)?; return Ok(Reply::json(json!({})).with("Set-Cookie", &accounts::cookie(&t, l.stay))) }
        ("POST", ["logout"]) => { accounts::logout(store, r)?; return Ok(Reply::json(json!({})).with("Set-Cookie", "bulud=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax")) }
        ("GET", ["start", token]) => { let p = accounts::starts(store, token)?; return Ok(Reply::json(json!({ "username": p.username, "name": p.name, "most": p.most }))) }
        ("POST", ["start", token]) => {
            #[derive(serde::Deserialize)]
            struct Word { password: String }
            let w: Word = http::json(body)?;
            return Ok(Reply::json(json!({})).with("Set-Cookie", &accounts::cookie(&accounts::start(store, token, &w.password, &r.agent)?, true)));
        }
        (_, ["s", rest @ ..]) => return files::link(store, r, rest, body),
        _ => {}
    }
    let Some(p) = accounts::who(store, r)? else { return Err(No("401 Unauthorized", if app.set() { "out" } else { "new" }, "Sign in first".into())) };
    app.tidy();
    if r.is_get() { files::read(store, &p, r, path) } else { files::change(store, &app.door, &p, r, path, body) }
}

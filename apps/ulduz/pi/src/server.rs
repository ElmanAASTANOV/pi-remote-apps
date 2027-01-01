//! Answers requests, one thread for each connection. A thread that waits costs about 10 KB, and a movie never passes through the program:
//! the kernel hands it from the disk to the network.
use crate::{door::{self, Door, Lock}, library::{self, Library, lock}, settings::{NAME, Settings}, turns::{self, Stamp}, upload::{self as up, No}};
use anyhow::{Context, Result};
use std::{
    fs::File,
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    os::unix::fs::FileExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock, atomic::{AtomicU32, Ordering}},
    time::Duration,
};

#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;

pub struct Asset { pub url: &'static str, pub kind: &'static str, pub zipped: bool, pub body: &'static [u8] }
pub struct Page { language: &'static str, tag: &'static str, body: &'static [u8] }
include!(concat!(env!("OUT_DIR"), "/assets.rs"));

const FOREVER: &str = "public, max-age=31536000, immutable";
/// May be kept, but has to be asked for again each time.
const ASK: &str = "no-cache";
const MOST_CONNECTIONS: u32 = 96;
const MOST_HEAD: usize = 16 << 10;
const MOST_JSON: u64 = 64 << 10;
/// A browser that keeps a connection open without a request.
const IDLE: Duration = Duration::from_secs(20);
/// A paused movie stops taking data. After this long it has to ask again, which it does by itself.
const PAUSED: Duration = Duration::from_secs(30 * 60);

static OPEN: AtomicU32 = AtomicU32::new(0);

/// Counts for as long as it lives.
struct Count(&'static AtomicU32);
impl Count { fn new(n: &'static AtomicU32) -> (Self, u32) { let now = n.fetch_add(1, Ordering::Relaxed) + 1; (Count(n), now) } }
impl Drop for Count { fn drop(&mut self) { self.0.fetch_sub(1, Ordering::Relaxed); } }

#[derive(Default)]
struct Request { method: String, get: bool, head: bool, path: String, at: Option<u64>, length: Option<u64>, waits: bool, own: bool, cookies: Option<String>, range: Option<String>, if_range: Option<String>, tag: Option<String>, gzip: bool, keep: bool }

enum Body { Fixed(&'static [u8]), Made(Vec<u8>), File { file: File, from: u64, len: u64, movie: bool } }
struct Reply { status: &'static str, head: String, body: Body }

pub struct App { lib: RwLock<Arc<Library>>, pub door: Door, data: PathBuf, settings: Mutex<Settings>, /** Of the settings. */ seen: Mutex<Stamp> }
impl App {
    pub fn open(data: &Path) -> Result<App> {
        let seen = turns::stamp(&data.join(NAME));
        let settings = Settings::read(data)?;
        // until somebody has chosen, it looks at a folder that does not exist
        let folder = settings.folder.clone().unwrap_or_else(|| data.join("no-folder-yet"));
        Ok(App { lib: RwLock::new(Library::open(folder, data.into())?), door: Door::new(settings.lock.clone(), data.into()), data: data.into(), settings: Mutex::new(settings), seen: Mutex::new(seen) })
    }
    /// A film that somebody watches keeps the one it began with.
    pub fn lib(&self) -> Arc<Library> { self.lib.read().unwrap_or_else(|e| e.into_inner()).clone() }

    /// Takes over the settings if they changed, here or in another instance. Comes before each answer, and costs one look at the file.
    pub fn look(&self) {
        let mut seen = lock(&self.seen);
        let now = turns::stamp(&self.data.join(NAME));
        if *seen == now { return }
        let done = (|| -> Result<()> {
            let new = Settings::read(&self.data)?;
            let old = self.lib();
            if let Some(folder) = &new.folder && *folder != old.movies {
                old.close();
                let lib = Library::open(folder.clone(), self.data.clone())?;
                lib.refresh(Duration::ZERO);
                *self.lib.write().unwrap_or_else(|e| e.into_inner()) = lib;
            }
            self.door.change(new.lock.clone());
            *lock(&self.settings) = new;
            Ok(())
        })();
        match done { Ok(()) => *seen = now, Err(e) => eprintln!("cannot take over the settings: {e:#}") }
    }

    fn page(&self) -> &'static Page {
        let language = &lock(&self.settings).language;
        PAGES.iter().find(|p| p.language == language).unwrap_or(&PAGES[0])
    }
    /// The page speaks the language that the person has in Pi Remote. The window tells it with each question.
    pub fn speak(&self, language: &str) -> Result<()> {
        if !PAGES.iter().any(|p| p.language == language) || lock(&self.settings).language == language { return Ok(()) }
        let _one = turns::take(&self.data, "settings")?;
        self.look();
        let new = Settings { language: language.into(), ..lock(&self.settings).clone() };
        // the file is there only once somebody has chosen, see `NAME`
        if new.lock.is_some() { new.save(&self.data)? }
        *lock(&self.settings) = new;
        Ok(())
    }

    /// Takes a new password, a new folder, or both. It is saved first, so that a power cut leaves the old or the new.
    pub fn choose(&self, password: Option<&str>, folder: Option<PathBuf>) -> Result<()> {
        let _one = turns::take(&self.data, "settings")?;
        self.look();
        let mut new = lock(&self.settings).clone();
        if let Some(p) = password { new.lock = Some(Lock::new(p)?) }
        let moves = folder.is_some();
        if moves { new.folder = folder }
        new.save(&self.data)?;
        self.look();
        // long enough to hide the films of the old folder, and for a small new one to show
        if moves { self.lib().refresh(Duration::from_secs(3)) }
        Ok(())
    }
}

/// The body of a request: first what came along with the head, then the rest from the network.
struct Incoming<'a> { stream: &'a TcpStream, early: &'a mut Vec<u8>, filled: &'a mut usize, left: u64 }
impl Read for Incoming<'_> {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        let most = (to.len() as u64).min(self.left) as usize;
        if most == 0 { return Ok(0) }
        let n = if *self.filled > 0 {
            let n = most.min(*self.filled);
            to[..n].copy_from_slice(&self.early[..n]);
            self.early.copy_within(n..*self.filled, 0);
            *self.filled -= n;
            n
        } else { self.stream.read(&mut to[..most])? };
        self.left -= n as u64;
        Ok(n)
    }
}

impl Reply {
    fn json(status: &'static str, value: serde_json::Value) -> Reply { Reply::new(status, "application/json", "no-store", Body::Made(value.to_string().into_bytes())) }
    fn no(status: &'static str, text: &str) -> Reply { Reply::json(status, serde_json::json!({ "error": text })) }
    fn new(status: &'static str, kind: &str, cache: &str, body: Body) -> Reply { Reply { status, head: format!("Content-Type: {kind}\r\nCache-Control: {cache}\r\n"), body } }
    fn with(mut self, name: &str, value: &str) -> Reply { self.head += &format!("{name}: {value}\r\n"); self }
    fn text(status: &'static str, text: &'static str) -> Reply { Reply::new(status, "text/plain; charset=utf-8", "no-store", Body::Fixed(text.as_bytes())) }
    fn missing() -> Reply { Reply::text("404 Not Found", "There is nothing here.") }
}

pub fn run(app: Arc<App>, listener: TcpListener) -> Result<()> {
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
        let started = std::thread::Builder::new().stack_size(256 << 10).spawn(move || { let _count = count; let _ = talk(&app, stream); });
        if let Err(e) = started { eprintln!("cannot start a thread: {e}") }
    }
    Ok(())
}

pub fn listen(port: u16) -> Result<TcpListener> {
    // both kinds of addresses where the system has them, or else only the old one
    TcpListener::bind(("::", port)).or_else(|_| TcpListener::bind(("0.0.0.0", port))).with_context(|| format!("cannot listen on port {port}"))
}

fn talk(app: &App, mut stream: TcpStream) -> io::Result<()> {
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(IDLE))?;
    stream.set_write_timeout(Some(PAUSED))?;
    let mut buf = vec![0; 2048];
    let mut filled = 0;
    loop {
        let (used, request) = match parse(&buf[..filled]) {
            Ok(Some(done)) => done,
            Ok(None) => {
                if filled == buf.len() {
                    if filled >= MOST_HEAD { send(&mut stream, Reply::text("431 Request Header Fields Too Large", "Too long."), false, false)?; return part(&stream) }
                    buf.resize(filled * 2, 0);
                }
                match stream.read(&mut buf[filled..])? { 0 => return Ok(()), n => filled += n }
                continue;
            }
            Err(()) => { send(&mut stream, Reply::text("400 Bad Request", "Not understood."), false, false)?; return part(&stream) }
        };
        buf.copy_within(used..filled, 0);
        filled -= used;
        app.look();
        let (reply, left) = if request.get || request.head { (answer(app, &request), request.length.unwrap_or(0)) } else {
            if request.waits { stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")? }
            let mut body = Incoming { stream: &stream, early: &mut buf, filled: &mut filled, left: request.length.unwrap_or(0) };
            let reply = change(app, &request, &mut body);
            (reply, body.left)
        };
        // what is left of a body can't be told from the next request
        let keep = request.keep && left == 0;
        send(&mut stream, reply, request.head, keep)?;
        if !keep { return part(&stream) }
    }
}

/// Closing with data still unread would reset the connection, and the answer might never be seen. So it reads what is on its way, within reason.
fn part(mut stream: &TcpStream) -> io::Result<()> {
    stream.shutdown(std::net::Shutdown::Write)?;
    stream.set_read_timeout(Some(Duration::from_millis(500)))?;
    let mut b = [0; 2048];
    for _ in 0..32 { if stream.read(&mut b)? == 0 { break } }
    Ok(())
}

/// None: the request goes on. The number says how many bytes it took.
fn parse(b: &[u8]) -> Result<Option<(usize, Request)>, ()> {
    let mut headers = [httparse::EMPTY_HEADER; 64];
    let mut p = httparse::Request::new(&mut headers);
    let used = match p.parse(b) { Ok(httparse::Status::Complete(n)) => n, Ok(httparse::Status::Partial) => return Ok(None), Err(_) => return Err(()) };
    let method = p.method.unwrap_or_default();
    let path = p.path.unwrap_or_default();
    let at = path.split_once('?').and_then(|(_, q)| q.split('&').find_map(|p| p.strip_prefix("at="))).and_then(|n| n.parse().ok());
    let mut r = Request { method: method.into(), at, get: method == "GET", head: method == "HEAD", path: path.split('?').next().unwrap_or_default().into(), keep: p.version == Some(1), ..Default::default() };
    for h in p.headers.iter() {
        let v = std::str::from_utf8(h.value).unwrap_or_default().trim();
        match h.name.to_ascii_lowercase().as_str() {
            "range" => r.range = Some(v.into()),
            "if-range" => r.if_range = Some(v.into()),
            "if-none-match" => r.tag = Some(v.into()),
            "accept-encoding" => r.gzip = v.contains("gzip"),
            "connection" => if v.eq_ignore_ascii_case("close") { r.keep = false },
            // two lengths, or none that can be read: nobody can tell where the next request begins
            "content-length" => { if r.length.is_some() { return Err(()) } r.length = Some(v.parse().map_err(|_| ())?) }
            "transfer-encoding" => return Err(()),
            "expect" => r.waits = v.eq_ignore_ascii_case("100-continue"),
            "x-ulduz" => r.own = true,
            "cookie" => r.cookies = Some(v.into()),
            _ => {}
        }
    }
    Ok(Some((used, r)))
}

/// Everything that changes something.
fn change(app: &App, r: &Request, body: &mut Incoming) -> Reply {
    // a page from elsewhere can't set this header, so it can't use somebody's login
    if !r.own { return Reply::text("405 Method Not Allowed", "Only GET here.").with("Allow", "GET, HEAD") }
    let path: Vec<&str> = r.path.trim_start_matches('/').split('/').collect();
    let method = r.method.as_str();
    if (method, &path[..]) == ("POST", &["api", "login"]) { return login(app, body) }
    if (method, &path[..]) == ("POST", &["api", "logout"]) { return Reply::json("200 OK", serde_json::json!({})).with("Set-Cookie", "ulduz=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict") }
    if !app.door.knows(r.cookies.as_deref()) { return Reply::no("401 Unauthorized", "Enter the password first.") }
    let lib = &app.lib();
    let id = path.get(2).and_then(|n| n.parse::<i64>().ok()).unwrap_or(0);
    let done = match (method, &path[..]) {
        ("POST", ["api", "uploads"]) => read_json(body).and_then(|s| up::start(lib, s)),
        ("PUT", ["api", "uploads", _]) => up::write(lib, id, r.at.unwrap_or(0), body.left, body),
        ("PUT", ["api", "uploads", _, role @ ("cover" | "wide")]) => up::take_picture(lib, id, role, body.left, body),
        ("POST", ["api", "uploads", _, "details"]) => read_json(body).and_then(|d| up::save(lib, id, d)),
        ("DELETE", ["api", "uploads", _]) => up::throw_away(lib, id),
        ("PUT", ["api", "movies", _, role @ ("cover" | "wide")]) => up::picture_of(lib, id, role, body.left, body),
        ("DELETE", ["api", "movies", _]) => up::delete(lib, id),
        ("POST", ["api", "movies", _, "details"]) => read_json(body).and_then(|d| up::save_of(lib, id, d)),
        _ => return Reply::missing(),
    };
    done.map_or_else(|No(status, text)| Reply::no(status, &text), |v| Reply::json("200 OK", v))
}

fn read_json<T: serde::de::DeserializeOwned>(body: &mut Incoming) -> Result<T, No> {
    if body.left > MOST_JSON { return Err(No("413 Content Too Large", "Too long.".into())) }
    let mut b = Vec::with_capacity(body.left as usize);
    let read = body.read_to_end(&mut b);
    read.ok().and_then(|_| serde_json::from_slice(&b).ok()).ok_or(No("400 Bad Request", "Not understood.".into()))
}

fn login(app: &App, body: &mut Incoming) -> Reply {
    #[derive(serde::Deserialize)]
    struct Login { password: String }
    if !app.door.exists() { return Reply::no("403 Forbidden", "Uploading is off.") }
    match read_json::<Login>(body).map(|l| app.door.knock(&l.password)) {
        Err(No(status, text)) => Reply::no(status, &text),
        // plain http, so the cookie can't be marked as Secure
        Ok(door::Answer::Come(ticket)) => Reply::json("200 OK", serde_json::json!({})).with("Set-Cookie", &format!("ulduz={ticket}; Path=/; Max-Age=15552000; HttpOnly; SameSite=Strict")),
        Ok(door::Answer::Wrong) => Reply::no("403 Forbidden", "This is not the password."),
        Ok(door::Answer::Busy) => Reply::no("429 Too Many Requests", "Somebody else is trying right now. Try again in a moment."),
    }
}

/// Whether uploading is on, whether this browser may do it, and what is unfinished.
fn me(app: &App, r: &Request) -> Reply {
    let inside = app.door.knows(r.cookies.as_deref());
    let mut v = serde_json::json!({ "on": app.door.exists(), "in": inside });
    if inside {
        v["free"] = serde_json::json!(crate::upload::free(&app.lib().movies));
        v["uploads"] = up::unfinished(&app.lib()).unwrap_or_default().into();
    }
    Reply::json("200 OK", v)
}

fn answer(app: &App, r: &Request) -> Reply {
    let lib = &app.lib();
    let mut parts = r.path.trim_start_matches('/').split('/');
    let first = parts.next().unwrap_or_default();
    let rest: Vec<&str> = parts.collect();
    let id = || rest.first().and_then(|n| n.parse::<i64>().ok());
    match (first, rest.len()) {
        // the page finds out by itself what to show
        ("" | "search" | "upload", 0) | ("movie" | "watch" | "edit", 1) => {
            let page = app.page();
            fresh(r, page.tag, || zipped(r, "text/html; charset=utf-8", ASK, Body::Fixed(page.body)))
            .with("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
            .with("Referrer-Policy", "no-referrer")
        }
        ("a", 2) => match ASSETS.iter().find(|a| a.url == r.path) {
            Some(a) if a.zipped => zipped(r, a.kind, FOREVER, Body::Fixed(a.body)),
            Some(a) => Reply::new("200 OK", a.kind, FOREVER, Body::Fixed(a.body)),
            None => Reply::missing(),
        },
        ("api", 1) if rest[0] == "movies" => {
            lib.refresh(Duration::from_millis(1500));
            let busy = if lib.busy() { "1" } else { "0" };
            let Some((tag, file, len)) = lib.list() else { return Reply::missing() };
            fresh(r, &tag, || zipped(r, "application/json", ASK, Body::File { file, from: 0, len, movie: false })).with("X-Busy", busy)
        }
        ("api", 1) if rest[0] == "me" => me(app, r),
        ("api", 2) if rest[0] == "uploads" => {
            if !app.door.knows(r.cookies.as_deref()) { return Reply::no("401 Unauthorized", "Enter the password first.") }
            up::have(lib, rest[1].parse().unwrap_or(0)).map_or_else(|No(status, text)| Reply::no(status, &text), |v| Reply::json("200 OK", v))
        }
        ("video", 1) => id().and_then(|id| lib.movie_file(id)).and_then(|p| video(r, &p)).unwrap_or_else(Reply::missing),
        ("subtitles", 2) => {
            let found = id().zip(rest[1].parse().ok()).and_then(|(id, n)| lib.subtitle_file(id, n)).and_then(|p| open(&p, false));
            found.map_or_else(Reply::missing, |b| Reply::new("200 OK", "text/plain", ASK, b))
        }
        ("picture", 3) => {
            // only numbers and two known words reach the disk
            let role = ["cover", "wide"].into_iter().find(|k| *k == rest[1]);
            let width = rest[2].parse::<u32>().ok();
            let found = id().zip(role).zip(width).and_then(|((id, role), w)| open(&crate::pictures::file(&lib.data.join("pictures").join(format!("{id}-{role}")), w), false));
            found.map_or_else(Reply::missing, |b| Reply::new("200 OK", "image/webp", FOREVER, b))
        }
        ("favicon.ico", 0) => ASSETS.iter().find(|a| a.url.ends_with("/icon.svg")).map_or_else(Reply::missing, |a| zipped(r, a.kind, "max-age=86400", Body::Fixed(a.body))),
        _ => Reply::missing(),
    }
}

fn fresh(r: &Request, tag: &str, make: impl FnOnce() -> Reply) -> Reply {
    let reply = if r.tag.as_deref() == Some(tag) { Reply { status: "304 Not Modified", head: format!("Cache-Control: {ASK}\r\n"), body: Body::Fixed(b"") } } else { make() };
    reply.with("ETag", tag)
}

/// Sends zipped bytes, or opens them for the rare client that can't.
fn zipped(r: &Request, kind: &str, cache: &str, body: Body) -> Reply {
    let head = |b| Reply::new("200 OK", kind, cache, b).with("Vary", "Accept-Encoding");
    if r.gzip { return head(body).with("Content-Encoding", "gzip") }
    let mut open = Vec::new();
    let done = match &body {
        Body::Fixed(b) => flate2::read::GzDecoder::new(*b).read_to_end(&mut open),
        Body::Made(b) => flate2::read::GzDecoder::new(&b[..]).read_to_end(&mut open),
        Body::File { file, .. } => flate2::read::GzDecoder::new(file).read_to_end(&mut open),
    };
    if done.is_ok() { head(Body::Made(open)) } else { Reply::text("500 Internal Server Error", "Could not read it.") }
}

fn open(path: &Path, movie: bool) -> Option<Body> {
    let file = File::open(path).ok()?;
    let m = file.metadata().ok()?;
    m.is_file().then(|| Body::File { len: m.len(), file, from: 0, movie })
}

fn video(r: &Request, path: &Path) -> Option<Reply> {
    let Body::File { file, len: size, .. } = open(path, true)? else { return None };
    let tag = format!("\"{size:x}-{:x}\"", library::seconds(file.metadata().ok()?.modified()));
    // a part of an older file would not fit to the part the browser has
    let range = r.range.as_deref().filter(|_| r.if_range.as_ref().is_none_or(|t| *t == tag));
    let kind = library::kind(&library::ending(&path.to_string_lossy()));
    let whole = |status, from, len| Reply::new(status, kind, "private, max-age=3600", Body::File { file, from, len, movie: true }).with("Accept-Ranges", "bytes").with("ETag", &tag);
    Some(match range.map_or(Wanted::All, |h| wanted(h, size)) {
        Wanted::All => whole("200 OK", 0, size),
        Wanted::Part(from, to) => whole("206 Partial Content", from, to - from + 1).with("Content-Range", &format!("bytes {from}-{to}/{size}")),
        Wanted::Nothing => Reply::text("416 Range Not Satisfiable", "The film is shorter.").with("Content-Range", &format!("bytes */{size}")),
    })
}

#[derive(Debug, PartialEq)]
enum Wanted { All, Part(u64, u64), Nothing }

/// Reads "bytes=100-200", "bytes=100-" and "bytes=-100". Several parts at once are rare, and the standard allows sending everything instead.
fn wanted(header: &str, size: u64) -> Wanted {
    let Some((from, to)) = header.strip_prefix("bytes=").filter(|r| !r.contains(',')).and_then(|r| r.split_once('-')) else { return Wanted::All };
    match (from.trim().parse::<u64>(), to.trim().parse::<u64>()) {
        (Ok(a), Ok(b)) if b < a => Wanted::All,
        (Ok(a), _) if a >= size => Wanted::Nothing,
        (Ok(a), Ok(b)) => Wanted::Part(a, b.min(size - 1)),
        (Ok(a), Err(_)) if to.trim().is_empty() => Wanted::Part(a, size - 1),
        (Err(_), Ok(0)) if from.trim().is_empty() => Wanted::Nothing,
        (Err(_), Ok(n)) if from.trim().is_empty() && size > 0 => Wanted::Part(size.saturating_sub(n), size - 1),
        _ => Wanted::All,
    }
}

fn send(stream: &mut TcpStream, reply: Reply, only_head: bool, keep: bool) -> io::Result<()> {
    let len = match &reply.body { Body::Fixed(b) => b.len() as u64, Body::Made(b) => b.len() as u64, Body::File { len, .. } => *len };
    let length = if reply.status.starts_with("304") { String::new() } else { format!("Content-Length: {len}\r\n") };
    let head = format!("HTTP/1.1 {}\r\n{}{length}X-Content-Type-Options: nosniff\r\nConnection: {}\r\n\r\n", reply.status, reply.head, if keep { "keep-alive" } else { "close" });
    let body = !only_head && len > 0;
    write_head(stream, head.as_bytes(), body)?;
    if !body { return Ok(()) }
    match reply.body {
        Body::Fixed(b) => stream.write_all(b),
        Body::Made(b) => stream.write_all(&b),
        Body::File { file, from, len, movie } => pass(stream, &file, from, len, movie),
    }
}

/// Tells the kernel that more follows, so the head shares its packet with the start of the body.
#[cfg(target_os = "linux")]
fn write_head(stream: &mut TcpStream, mut b: &[u8], more: bool) -> io::Result<()> {
    let flags = libc::MSG_NOSIGNAL | if more { libc::MSG_MORE } else { 0 };
    while !b.is_empty() {
        // SAFETY: the pointer and the length describe `b`, and the socket is open
        let n = unsafe { libc::send(stream.as_raw_fd(), b.as_ptr().cast(), b.len(), flags) };
        if n < 0 { let e = io::Error::last_os_error(); if e.kind() == io::ErrorKind::Interrupted { continue } return Err(e) }
        b = &b[n as usize..];
    }
    Ok(())
}
#[cfg(not(target_os = "linux"))]
fn write_head(stream: &mut TcpStream, b: &[u8], _more: bool) -> io::Result<()> { stream.write_all(b) }

/// Passes a part of a file to the network without reading it into the program.
#[cfg(target_os = "linux")]
fn pass(stream: &mut TcpStream, file: &File, from: u64, len: u64, movie: bool) -> io::Result<()> {
    let mut at = from as libc::off_t;
    let end = at + len as libc::off_t;
    if movie {
        // SAFETY: only a hint about an open file. It makes the kernel read further ahead.
        unsafe { libc::posix_fadvise(file.as_raw_fd(), at, 0, libc::POSIX_FADV_SEQUENTIAL) };
    }
    while at < end {
        // SAFETY: both files are open, and `at` lives through the call
        let n = unsafe { libc::sendfile(stream.as_raw_fd(), file.as_raw_fd(), &mut at, (end - at).min(1 << 20) as usize) };
        if n == 0 { return Err(io::ErrorKind::UnexpectedEof.into()) }
        if n < 0 {
            let e = io::Error::last_os_error();
            match e.raw_os_error() {
                Some(libc::EINTR) => {}
                // some file systems can't do it
                Some(libc::EINVAL | libc::ENOSYS) => return copy(stream, file, at as u64, (end - at) as u64),
                _ => return Err(e),
            }
        }
    }
    Ok(())
}
#[cfg(not(target_os = "linux"))]
fn pass(stream: &mut TcpStream, file: &File, from: u64, len: u64, _movie: bool) -> io::Result<()> { copy(stream, file, from, len) }

fn copy(stream: &mut TcpStream, file: &File, mut at: u64, mut left: u64) -> io::Result<()> {
    let mut b = vec![0; 64 << 10];
    while left > 0 {
        let most = left.min(b.len() as u64) as usize;
        let n = file.read_at(&mut b[..most], at)?;
        if n == 0 { return Err(io::ErrorKind::UnexpectedEof.into()) }
        stream.write_all(&b[..n])?;
        at += n as u64;
        left -= n as u64;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        for (header, want) in [
            ("bytes=0-", Wanted::Part(0, 99)), ("bytes=10-19", Wanted::Part(10, 19)), ("bytes=10-1000", Wanted::Part(10, 99)), ("bytes=-10", Wanted::Part(90, 99)),
            ("bytes=-1000", Wanted::Part(0, 99)), ("bytes=99-", Wanted::Part(99, 99)), ("bytes=100-", Wanted::Nothing), ("bytes=-0", Wanted::Nothing), ("bytes=5-2", Wanted::All),
            ("bytes=0-1,5-6", Wanted::All), ("bytes=-", Wanted::All), ("bytes=x-5", Wanted::All), ("lines=1-2", Wanted::All), ("bytes=99999999999999999999-", Wanted::All),
        ] {
            assert_eq!(wanted(header, 100), want, "{header}");
        }
        assert_eq!(wanted("bytes=0-", 0), Wanted::Nothing);
        assert_eq!(wanted("bytes=-5", 0), Wanted::All);
    }

    #[test]
    fn requests() {
        assert!(matches!(parse(b"GET / HTTP/1.1\r\nHost: a\r\n"), Ok(None)));
        assert!(parse(b"\x16\x03\x01\x02\x00\x01\x00").is_err());
        let two = b"GET /video/3?x=1 HTTP/1.1\r\nRANGE: bytes=5-\r\naccept-encoding: br, gzip\r\n\r\nGET / HTTP/1.1\r\n\r\n";
        let (used, r) = parse(two).unwrap().unwrap();
        assert!(two[used..].starts_with(b"GET / "));
        assert_eq!((r.path.as_str(), r.range.as_deref(), r.gzip, r.keep), ("/video/3", Some("bytes=5-"), true, true));
        let r = parse(b"PUT /api/uploads/7?at=99 HTTP/1.1\r\nContent-Length: 5\r\nX-Ulduz: 1\r\n\r\n").unwrap().unwrap().1;
        assert_eq!((r.method.as_str(), r.path.as_str(), r.at, r.length, r.own), ("PUT", "/api/uploads/7", Some(99), Some(5), true));
        for bad in ["Content-Length: 5\r\nContent-Length: 6", "Content-Length: x", "Content-Length: -1", "Transfer-Encoding: chunked"] {
            assert!(parse(format!("POST / HTTP/1.1\r\n{bad}\r\n\r\n").as_bytes()).is_err(), "{bad}");
        }
    }
}

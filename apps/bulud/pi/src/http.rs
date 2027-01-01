//! What a browser or a computer asks, and how the answer gets back to it. A file never passes through the program: the
//! kernel hands it from the disk to the network.
use crate::zip;
use std::{
    fs::File,
    io::{self, Read, Write},
    net::TcpStream,
    os::unix::fs::{FileExt, OpenOptionsExt},
    path::Path,
};

#[cfg(target_os = "linux")]
use std::os::fd::AsRawFd;

pub const FOREVER: &str = "private, max-age=31536000, immutable";
/// May be kept, but has to be asked for again each time.
pub const ASK: &str = "private, no-cache";
pub const MOST_JSON: u64 = 256 << 10;

/// Why something did not work: the status, a short word for the page, and a sentence for people.
#[derive(Debug)]
pub struct No(pub &'static str, pub &'static str, pub String);
pub type Result<T> = std::result::Result<T, No>;
pub fn no<T>(status: &'static str, word: &'static str, text: impl Into<String>) -> Result<T> { Err(No(status, word, text.into())) }
pub fn missing<T>() -> Result<T> { no("404 Not Found", "missing", "This is not there any more") }
pub fn denied<T>() -> Result<T> { no("403 Forbidden", "denied", "You may not do this") }
pub fn bad<T>(text: &str) -> Result<T> { no("400 Bad Request", "invalid", text) }
impl From<rusqlite::Error> for No { fn from(e: rusqlite::Error) -> No { eprintln!("database: {e}"); No("500 Internal Server Error", "other", "Something went wrong here".into()) } }
impl From<io::Error> for No {
    fn from(e: io::Error) -> No {
        match e.kind() {
            io::ErrorKind::NotFound => No("404 Not Found", "missing", "This is not there any more".into()),
            io::ErrorKind::StorageFull => No("507 Insufficient Storage", "disk", "The disk is full".into()),
            io::ErrorKind::UnexpectedEof | io::ErrorKind::ConnectionReset | io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut | io::ErrorKind::BrokenPipe => No("400 Bad Request", "broken", "The connection broke".into()),
            _ => { eprintln!("disk: {e}"); No("500 Internal Server Error", "other", format!("The disk said: {e}")) }
        }
    }
}

#[derive(Default)]
pub struct Request {
    pub method: String, pub path: String, pub query: String, pub length: Option<u64>, pub chunked: bool, pub waits: bool, pub own: bool, pub keep: bool, pub gzip: bool,
    pub cookies: Option<String>, pub range: Option<String>, pub if_range: Option<String>, pub tag: Option<String>, pub agent: String, pub host: String,
    // the rest is only for computers that have Bulud as a drive
    pub authorization: Option<String>, pub depth: Option<String>, pub destination: Option<String>, pub overwrite: bool,
}
impl Request {
    /// One value of what stands behind the question mark.
    pub fn get(&self, name: &str) -> Option<String> { self.query.split('&').find_map(|p| p.split_once('=').filter(|(n, _)| *n == name)).map(|(_, v)| plain(&v.replace('+', " "))) }
    pub fn number(&self, name: &str) -> Option<i64> { self.get(name)?.parse().ok() }
    pub fn is_get(&self) -> bool { self.method == "GET" || self.method == "HEAD" }
    pub fn cookie(&self, name: &str) -> Option<&str> { self.cookies.as_deref()?.split(';').find_map(|c| c.trim().strip_prefix(name)?.strip_prefix('=')) }
}

/// "%20" stands for a space in an address.
pub fn plain(text: &str) -> String {
    let b = text.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let code = (b[i] == b'%').then(|| text.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        out.push(code.unwrap_or(b[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}
pub fn escaped(text: &str) -> String {
    text.bytes().fold(String::with_capacity(text.len() + 8), |mut s, b| { if b.is_ascii_alphanumeric() || b"-_.~/".contains(&b) { s.push(b as char) } else { s += &format!("%{b:02X}") } s })
}

/// None: the request goes on. The number says how many bytes it took.
pub fn parse(b: &[u8]) -> std::result::Result<Option<(usize, Request)>, ()> {
    let mut headers = [httparse::EMPTY_HEADER; 64];
    let mut p = httparse::Request::new(&mut headers);
    let used = match p.parse(b) { Ok(httparse::Status::Complete(n)) => n, Ok(httparse::Status::Partial) => return Ok(None), Err(_) => return Err(()) };
    let (path, query) = { let all = p.path.unwrap_or_default(); all.split_once('?').unwrap_or((all, "")) };
    let mut r = Request { method: p.method.unwrap_or_default().into(), path: path.into(), query: query.into(), keep: p.version == Some(1), overwrite: true, ..Default::default() };
    for h in p.headers.iter() {
        let v = std::str::from_utf8(h.value).unwrap_or_default().trim();
        match h.name.to_ascii_lowercase().as_str() {
            "range" => r.range = Some(v.into()),
            "if-range" => r.if_range = Some(v.into()),
            "if-none-match" => r.tag = Some(v.into()),
            "accept-encoding" => r.gzip = v.contains("gzip"),
            "connection" => if v.eq_ignore_ascii_case("close") { r.keep = false },
            // two lengths, or none that can be read: nobody can tell where the next request begins
            "content-length" => { if r.length.is_some() || !v.bytes().all(|b| b.is_ascii_digit()) { return Err(()) } r.length = Some(v.parse().map_err(|_| ())?) }
            "transfer-encoding" => { if r.chunked || !v.eq_ignore_ascii_case("chunked") { return Err(()) } r.chunked = true }
            "expect" => r.waits = v.eq_ignore_ascii_case("100-continue"),
            "x-bulud" => r.own = true,
            "cookie" => r.cookies = Some(v.into()),
            "user-agent" => r.agent = v.chars().take(300).collect(),
            "host" => r.host = v.into(),
            "authorization" => r.authorization = Some(v.into()),
            "depth" => r.depth = Some(v.into()),
            "destination" => r.destination = Some(v.into()),
            "overwrite" => r.overwrite = !v.eq_ignore_ascii_case("f"),
            _ => {}
        }
    }
    if r.chunked && r.length.is_some() { return Err(()) }
    Ok(Some((used, r)))
}

/// The body of a request: first what came along with the head, then the rest from the network. Finder sends files in chunks.
pub struct Incoming<'a> { pub stream: &'a TcpStream, pub early: &'a mut Vec<u8>, pub filled: &'a mut usize, /** Of the body, or of this chunk. */ pub left: u64, pub chunked: bool, pub begun: bool }
impl Incoming<'_> {
    pub fn done(&self) -> bool { self.left == 0 && !self.chunked }
    fn raw(&mut self, to: &mut [u8]) -> io::Result<usize> {
        if *self.filled == 0 { return self.stream.read(to) }
        let n = to.len().min(*self.filled);
        to[..n].copy_from_slice(&self.early[..n]);
        self.early.copy_within(n..*self.filled, 0);
        *self.filled -= n;
        Ok(n)
    }
    fn line(&mut self) -> io::Result<String> {
        let (mut line, mut b) = (Vec::new(), [0]);
        loop {
            if self.raw(&mut b)? == 0 { return Err(io::ErrorKind::UnexpectedEof.into()) }
            match b[0] { b'\n' => break, b'\r' => {} c => line.push(c) }
            if line.len() > 1000 { return Err(io::ErrorKind::InvalidData.into()) }
        }
        Ok(String::from_utf8_lossy(&line).into_owned())
    }
    fn next_chunk(&mut self) -> io::Result<()> {
        if self.begun { self.line()?; }
        self.begun = true;
        let line = self.line()?;
        self.left = u64::from_str_radix(line.split(';').next().unwrap_or_default().trim(), 16).map_err(|_| io::ErrorKind::InvalidData)?;
        if self.left == 0 { while !self.line()?.is_empty() {} self.chunked = false }
        Ok(())
    }
}
impl Read for Incoming<'_> {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        if self.left == 0 && self.chunked { self.next_chunk()? }
        let most = (to.len() as u64).min(self.left) as usize;
        if most == 0 { return Ok(0) }
        let n = self.raw(&mut to[..most])?;
        if n == 0 { return Err(io::ErrorKind::UnexpectedEof.into()) }
        self.left -= n as u64;
        Ok(n)
    }
}
pub fn bytes(body: &mut Incoming, most: u64) -> Result<Vec<u8>> {
    let mut b = Vec::with_capacity(body.left.min(most) as usize);
    if body.left <= most { body.take(most + 1).read_to_end(&mut b)?; }
    if b.len() as u64 > most || body.left > most { return no("413 Content Too Large", "invalid", "This is too long") }
    Ok(b)
}
pub fn json<T: serde::de::DeserializeOwned>(body: &mut Incoming) -> Result<T> {
    serde_json::from_slice(&bytes(body, MOST_JSON)?).or_else(|_| bad("This can't be read"))
}

pub enum Body { Fixed(&'static [u8]), Made(Vec<u8>), File { file: File, from: u64, len: u64 }, Zip(Vec<zip::Entry>) }
pub struct Reply { pub status: &'static str, pub head: String, pub body: Body }
impl Reply {
    pub fn new(status: &'static str, kind: &str, cache: &str, body: Body) -> Reply { Reply { status, head: format!("Content-Type: {kind}\r\nCache-Control: {cache}\r\n"), body } }
    pub fn json(value: serde_json::Value) -> Reply { Reply::new("200 OK", "application/json", "no-store", Body::Made(value.to_string().into_bytes())) }
    pub fn no(No(status, word, text): No) -> Reply { Reply { status, ..Reply::json(serde_json::json!({ "error": word, "text": text })) } }
    pub fn empty(status: &'static str) -> Reply { Reply { status, head: String::new(), body: Body::Fixed(b"") } }
    pub fn text(status: &'static str, text: &'static str) -> Reply { Reply::new(status, "text/plain; charset=utf-8", "no-store", Body::Fixed(text.as_bytes())) }
    /// Nothing from outside gets a line break into the head.
    pub fn with(mut self, name: &str, value: &str) -> Reply { self.head += &format!("{name}: {}\r\n", value.replace(['\r', '\n'], " ")); self }
    /// Long lists shrink to a tenth, and the network of a small Pi is slower than its processor.
    pub fn packed(mut self, r: &Request) -> Reply {
        if let Body::Made(b) = &self.body && r.gzip && b.len() > 2000 {
            let mut e = flate2::write::GzEncoder::new(Vec::with_capacity(b.len() / 6), flate2::Compression::fast());
            if e.write_all(b).is_ok() && let Ok(small) = e.finish() { self.body = Body::Made(small); self.head += "Content-Encoding: gzip\r\nVary: Accept-Encoding\r\n" }
        }
        self
    }
}
pub fn fresh(r: &Request, tag: &str, cache: &str, make: impl FnOnce() -> Reply) -> Reply {
    let same = r.tag.as_deref().is_some_and(|t| t.split(',').any(|t| t.trim().trim_start_matches("W/") == tag));
    let reply = if same { Reply { status: "304 Not Modified", head: format!("Cache-Control: {cache}\r\n"), body: Body::Fixed(b"") } } else { make() };
    reply.with("ETag", tag)
}
/// Sends zipped bytes, or opens them for the rare client that can't.
pub fn zipped(r: &Request, kind: &str, cache: &str, body: &'static [u8]) -> Reply {
    let head = |b| Reply::new("200 OK", kind, cache, b).with("Vary", "Accept-Encoding");
    if r.gzip { return head(Body::Fixed(body)).with("Content-Encoding", "gzip") }
    let mut open = Vec::new();
    if flate2::read::GzDecoder::new(body).read_to_end(&mut open).is_ok() { head(Body::Made(open)) } else { Reply::text("500 Internal Server Error", "Could not read it.") }
}

/// Opens a file of a person, and never follows a link out of their folder.
pub fn open(path: &Path) -> Result<(File, u64)> {
    let file = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW).open(path)?;
    let m = file.metadata()?;
    if m.is_file() { Ok((file, m.len())) } else { missing() }
}
/// A file, or the part of it that the browser wants.
pub fn file(r: &Request, path: &Path, kind: &str, tag: &str, cache: &str) -> Result<Reply> {
    let (file, size) = open(path)?;
    if r.range.is_none() && r.tag.as_deref() == Some(tag) { return Ok(Reply { status: "304 Not Modified", head: format!("Cache-Control: {cache}\r\nETag: {tag}\r\n"), body: Body::Fixed(b"") }) }
    // a part of an older file would not fit to the part the browser has
    let range = r.range.as_deref().filter(|_| r.if_range.as_ref().is_none_or(|t| t == tag));
    let whole = |status, from, len| Reply::new(status, kind, cache, Body::File { file, from, len }).with("Accept-Ranges", "bytes").with("ETag", tag);
    Ok(match range.map_or(Wanted::All, |h| wanted(h, size)) {
        Wanted::All => whole("200 OK", 0, size),
        Wanted::Part(from, to) => whole("206 Partial Content", from, to - from + 1).with("Content-Range", &format!("bytes {from}-{to}/{size}")),
        Wanted::Nothing => Reply::text("416 Range Not Satisfiable", "The file is shorter.").with("Content-Range", &format!("bytes */{size}")),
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

pub fn send(stream: &mut TcpStream, reply: Reply, only_head: bool, keep: bool) -> io::Result<()> {
    let len = match &reply.body { Body::Fixed(b) => b.len() as u64, Body::Made(b) => b.len() as u64, Body::File { len, .. } => *len, Body::Zip(all) => zip::size_of(all) };
    let length = if reply.status.starts_with("304") || reply.status.starts_with("204") { String::new() } else { format!("Content-Length: {len}\r\n") };
    let head = format!("HTTP/1.1 {}\r\n{}{length}X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: {}\r\n\r\n", reply.status, reply.head, if keep { "keep-alive" } else { "close" });
    let body = !only_head && len > 0;
    write_head(stream, head.as_bytes(), body)?;
    if !body { return Ok(()) }
    match reply.body {
        Body::Fixed(b) => stream.write_all(b),
        Body::Made(b) => stream.write_all(&b),
        Body::File { file, from, len } => pass(stream, &file, from, len),
        Body::Zip(all) => zip::write(&all, stream),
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
fn pass(stream: &mut TcpStream, file: &File, from: u64, len: u64) -> io::Result<()> {
    let mut at = from as libc::off64_t;
    let end = at + len as libc::off64_t;
    while at < end {
        // SAFETY: both files are open, and `at` lives through the call
        let n = unsafe { libc::sendfile64(stream.as_raw_fd(), file.as_raw_fd(), &mut at, (end - at).min(1 << 20) as usize) };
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
fn pass(stream: &mut TcpStream, file: &File, from: u64, len: u64) -> io::Result<()> { copy(stream, file, from, len) }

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
        ] { assert_eq!(wanted(header, 100), want, "{header}") }
        assert_eq!((wanted("bytes=0-", 0), wanted("bytes=-5", 0)), (Wanted::Nothing, Wanted::All));
    }

    #[test]
    fn requests() {
        assert!(matches!(parse(b"GET / HTTP/1.1\r\nHost: a\r\n"), Ok(None)));
        assert!(parse(b"\x16\x03\x01\x02\x00\x01\x00").is_err());
        let r = parse(b"PUT /api/uploads/7?at=99&q=a%20b+c HTTP/1.1\r\nContent-Length: 5\r\nX-Bulud: 1\r\nCookie: a=1; bulud=x\r\n\r\n").unwrap().unwrap().1;
        assert_eq!((r.path.as_str(), r.number("at"), r.get("q").as_deref(), r.length, r.own, r.cookie("bulud")), ("/api/uploads/7", Some(99), Some("a b c"), Some(5), true, Some("x")));
        for bad in ["Content-Length: 5\r\nContent-Length: 6", "Content-Length: x", "Content-Length: -1", "Content-Length: +1", "Transfer-Encoding: gzip", "Transfer-Encoding: chunked\r\nContent-Length: 5"] {
            assert!(parse(format!("POST / HTTP/1.1\r\n{bad}\r\n\r\n").as_bytes()).is_err(), "{bad}");
        }
        assert_eq!((plain("a%C5%9F%zz%"), escaped("ş a/b")), ("aş%zz%".into(), "%C5%9F%20a/b".into()));
    }
}

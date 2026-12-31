//! Just enough of a web server to take a request, whole, and answer it.

use crate::caught::{Caught, MOST_BODY, Request, now_ms};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

/// Requests at the same time. Each needs a little memory while it comes.
const AT_ONCE: usize = 16;
const MOST_HEAD: u64 = 16 * 1024;
/// What is read of a body at all. The rest of it is not waited for.
const MOST_READ: u64 = 25 * 1024 * 1024;
/// How long all of a request may take.
const PATIENCE: Duration = Duration::from_secs(20);

pub fn serve(door: &TcpListener, caught: &Arc<Caught>) -> Result<(), String> {
    static BUSY: AtomicUsize = AtomicUsize::new(0);
    loop {
        let stream = match door.accept() {
            Ok((stream, _)) => stream,
            Err(e) if matches!(e.kind(), ErrorKind::Interrupted | ErrorKind::ConnectionAborted) => continue,
            Err(e) => {
                eprintln!("Can't take a request: {e}");
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
        };
        if BUSY.fetch_add(1, Ordering::Relaxed) >= AT_ONCE {
            BUSY.fetch_sub(1, Ordering::Relaxed);
            continue; // it closes
        }
        let caught = Arc::clone(caught);
        let run = std::thread::Builder::new().stack_size(128 * 1024).spawn(move || {
            let _ = take(stream, &caught);
            BUSY.fetch_sub(1, Ordering::Relaxed);
        });
        if run.is_err() {
            BUSY.fetch_sub(1, Ordering::Relaxed);
        }
    }
}

/// Reads until the time is over, however slowly it drips in.
pub struct Slow {
    stream: TcpStream,
    end: Instant,
}
impl Slow {
    pub fn new(stream: TcpStream, time: Duration) -> Self {
        Slow { stream, end: Instant::now() + time }
    }
}
impl Read for Slow {
    fn read(&mut self, to: &mut [u8]) -> std::io::Result<usize> {
        let left = self.end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(left))?;
        self.stream.read(to)
    }
}
impl Write for Slow {
    fn write(&mut self, from: &[u8]) -> std::io::Result<usize> {
        self.stream.write(from)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.stream.flush()
    }
}

struct Head {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
}
impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

/// None for what is no web request.
fn read_head(from: &mut impl BufRead) -> std::io::Result<Option<Head>> {
    let mut from = from.take(MOST_HEAD);
    let mut line = || {
        let mut bytes = Vec::new();
        from.read_until(b'\n', &mut bytes)?;
        let whole = bytes.pop() == Some(b'\n');
        if bytes.last() == Some(&b'\r') {
            bytes.pop();
        }
        Ok::<_, std::io::Error>(whole.then(|| String::from_utf8_lossy(&bytes).into_owned()))
    };
    let Some(first) = line()? else { return Ok(None) };
    let mut parts = first.split(' ');
    let (Some(method), Some(path), Some("HTTP/1.1" | "HTTP/1.0"), None) = (parts.next(), parts.next(), parts.next(), parts.next()) else { return Ok(None) };
    let mut head = Head { method: method.into(), path: path.into(), headers: Vec::new() };
    if method.is_empty() || method.len() > 20 || !method.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-') || !path.starts_with('/') {
        return Ok(None);
    }
    loop {
        match line()? {
            None => return Ok(None),
            Some(end) if end.is_empty() => return Ok(Some(head)),
            Some(text) => match text.split_once(':') {
                Some((name, value)) if !name.is_empty() && !name.contains(char::is_whitespace) => head.headers.push((name.into(), value.trim().into())),
                _ => return Ok(None),
            },
        }
    }
}

/// Keeps the beginning and counts the rest.
#[derive(Default)]
struct Body {
    kept: Vec<u8>,
    bytes: usize,
}
impl Body {
    fn read(&mut self, from: &mut impl Read, length: u64) -> std::io::Result<()> {
        let mut some = [0; 8 * 1024];
        let mut from = from.take(length);
        let mut left = length;
        while left > 0 {
            let n = from.read(&mut some)?;
            if n == 0 {
                return Err(ErrorKind::UnexpectedEof.into());
            }
            left -= n as u64;
            self.bytes += n;
            let room = MOST_BODY.saturating_sub(self.kept.len()).min(n);
            self.kept.extend_from_slice(&some[..room]);
        }
        Ok(())
    }
    fn read_chunks(&mut self, from: &mut impl BufRead) -> std::io::Result<()> {
        let odd = || std::io::Error::from(ErrorKind::InvalidData);
        let line = |from: &mut dyn BufRead| {
            let mut text = String::new();
            from.take(1024).read_line(&mut text)?;
            if text.ends_with('\n') { Ok(text) } else { Err(odd()) }
        };
        loop {
            let text = line(from)?;
            let size = u64::from_str_radix(text.split(';').next().unwrap_or_default().trim(), 16).map_err(|_| odd())?;
            if size == 0 {
                while !line(from)?.trim().is_empty() {}
                return Ok(());
            }
            if size.saturating_add(self.bytes as u64) > MOST_READ {
                return Err(ErrorKind::FileTooLarge.into());
            }
            self.read(from, size)?;
            if !line(from)?.trim().is_empty() {
                return Err(odd());
            }
        }
    }
}

fn take(stream: TcpStream, caught: &Caught) -> std::io::Result<()> {
    let peer = stream.peer_addr()?.ip().to_canonical();
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut out = stream.try_clone()?;
    let mut from = BufReader::with_capacity(4096, Slow::new(stream, PATIENCE));
    let Some(head) = read_head(&mut from)? else { return answer(&mut out, &mut from, 400, false) };
    let bare = head.method == "HEAD";
    // Nothing is kept of those that only try addresses.
    let Some(path) = caught.is_mine(&head.path) else { return answer(&mut out, &mut from, 404, bare) };
    if !caught.has_room() {
        return answer(&mut out, &mut from, 429, bare);
    }
    let chunked = head.get("transfer-encoding").is_some_and(|t| t.to_ascii_lowercase().contains("chunked"));
    let length = match head.get("content-length").map(str::parse::<u64>) {
        Some(Err(_)) => return answer(&mut out, &mut from, 400, bare),
        Some(Ok(n)) => n,
        None => 0,
    };
    if length > MOST_READ && !chunked {
        return answer(&mut out, &mut from, 413, bare);
    }
    if head.get("expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) {
        out.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    let mut body = Body::default();
    let read = if chunked { body.read_chunks(&mut from) } else { body.read(&mut from, length) };
    match read {
        Err(e) if e.kind() == ErrorKind::FileTooLarge => return answer(&mut out, &mut from, 413, bare),
        Err(e) if e.kind() == ErrorKind::InvalidData => return answer(&mut out, &mut from, 400, bare),
        read => read?,
    }
    // Flue tells who sent it. Only from this device itself can that be believed.
    let sender = head.get("x-forwarded-for").filter(|_| peer.is_loopback()).and_then(|f| f.split(',').next_back()).map(|f| f.trim().chars().take(60).collect());
    let request = Request { id: 0, at: now_ms(), method: head.method, path, from: sender.unwrap_or_else(|| peer.to_string()), headers: head.headers, body: body.kept, bytes: body.bytes, status: 0 };
    let status = caught.add(request);
    answer(&mut out, &mut from, status, bare)
}

pub fn words(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        202 => "Accepted",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        410 => "Gone",
        413 => "Content Too Large",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "Answer",
    }
}

fn answer(out: &mut TcpStream, from: &mut BufReader<Slow>, status: u16, bare: bool) -> std::io::Result<()> {
    let text = if status == 204 { String::new() } else { format!("{}\n", words(status)) };
    let length = if status == 204 { String::new() } else { format!("Content-Type: text/plain\r\nContent-Length: {}\r\n", text.len()) };
    let body = if bare { "" } else { &text };
    out.write_all(format!("HTTP/1.1 {status} {}\r\n{length}Connection: close\r\n\r\n{body}", words(status)).as_bytes())?;
    out.shutdown(Shutdown::Write)?;
    // If we closed with something unread, the answer could get lost on its way. But nobody may keep a place for long.
    from.get_mut().end = Instant::now() + Duration::from_secs(1);
    let mut some = [0; 4096];
    for _ in 0..64 {
        if from.read(&mut some)? == 0 {
            break;
        }
    }
    Ok(())
}

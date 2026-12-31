//! Just enough of a browser to ask a web server something.

use crate::{names, tls};
use rustls::{ClientConnection, StreamOwned};
use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

const MOST_HEAD: u64 = 32 * 1024;
/// If a name has several addresses, one that says nothing must not use up all the time.
const ONE_OF_SOME: Duration = Duration::from_secs(4);

#[derive(Clone, Debug, PartialEq)]
pub struct Url {
    pub tls: bool,
    pub host: String,
    pub port: u16,
    pub path: String,
}
impl Url {
    pub fn parse(text: &str) -> Result<Self, String> {
        let wrong = || "Write the whole address, such as https://example.org".to_string();
        let (scheme, rest) = text.trim().split_once("://").ok_or_else(wrong)?;
        let tls = match scheme.to_ascii_lowercase().as_str() {
            "http" => false,
            "https" => true,
            _ => return Err(wrong()),
        };
        let rest = rest.split('#').next().unwrap_or_default();
        let at = rest.find(['/', '?']).unwrap_or(rest.len());
        let (place, path) = rest.split_at(at);
        if place.contains('@') {
            return Err("Leave the name and the password out of the address".into());
        }
        let has_port = place.rsplit_once(':').is_some_and(|(_, p)| !p.contains(']'));
        let (host, port) = if has_port {
            crate::checks::split_port(place).ok_or_else(wrong)?
        } else {
            (place.strip_prefix('[').and_then(|h| h.strip_suffix(']')).unwrap_or(place), if tls { 443 } else { 80 })
        };
        if !crate::checks::is_host(host) {
            return Err(wrong());
        }
        // Letters that an address may not have, as a browser writes them.
        let mut clean = String::from(if path.starts_with('/') { "" } else { "/" });
        for b in path.bytes() {
            if b.is_ascii_graphic() && !b"\"<>`{}".contains(&b) { clean.push(char::from(b)) } else { clean += &format!("%{b:02X}") }
        }
        Ok(Url { tls, host: host.to_ascii_lowercase(), port, path: clean })
    }
    /// Where a server sends us on to.
    fn join(&self, to: &str) -> Result<Self, String> {
        let to = to.trim();
        if to.contains("://") {
            return Self::parse(to);
        }
        let scheme = if self.tls { "https" } else { "http" };
        if let Some(rest) = to.strip_prefix("//") {
            return Self::parse(&format!("{scheme}://{rest}"));
        }
        let path = if to.starts_with('/') {
            to.to_string()
        } else {
            let bare = self.path.split('?').next().unwrap_or("/");
            if to.starts_with('?') { format!("{bare}{to}") } else { format!("{}/{to}", bare.rsplit_once('/').map_or("", |(b, _)| b)) }
        };
        Self::parse(&format!("{scheme}://{}{path}", self.place()))
    }
    fn place(&self) -> String {
        let host = if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        if self.port == if self.tls { 443 } else { 80 } { host } else { format!("{host}:{}", self.port) }
    }
}

/// So that others can tell it from the rest.
pub const REFUSED: &str = "It is there, but nothing listens on this port";

/// A connection with an end, however slowly things drip in.
pub struct Slow {
    stream: TcpStream,
    end: Instant,
}
impl Slow {
    pub fn new(stream: TcpStream, end: Instant) -> Self {
        let _ = stream.set_nodelay(true);
        Slow { stream, end }
    }
    fn left(&self) -> io::Result<Option<Duration>> {
        let left = self.end.saturating_duration_since(Instant::now());
        if left.is_zero() { Err(ErrorKind::TimedOut.into()) } else { Ok(Some(left)) }
    }
}
impl Read for Slow {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        self.stream.set_read_timeout(self.left()?)?;
        self.stream.read(to)
    }
}
impl Write for Slow {
    fn write(&mut self, from: &[u8]) -> io::Result<usize> {
        self.stream.set_write_timeout(self.left()?)?;
        self.stream.write(from)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.stream.flush()
    }
}
pub enum Line {
    Plain(Slow),
    Safe(Box<StreamOwned<ClientConnection, Slow>>),
}
impl Line {
    /// From now on it has no more than this.
    pub fn hurry(&mut self, left: Duration) {
        let line = match self {
            Line::Plain(s) => s,
            Line::Safe(s) => &mut s.sock,
        };
        line.end = line.end.min(Instant::now() + left);
    }
}
impl Read for Line {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        match self {
            Line::Plain(s) => s.read(to),
            Line::Safe(s) => s.read(to),
        }
    }
}
impl Write for Line {
    fn write(&mut self, from: &[u8]) -> io::Result<usize> {
        match self {
            Line::Plain(s) => s.write(from),
            Line::Safe(s) => s.write(from),
        }
    }
    fn flush(&mut self) -> io::Result<()> {
        match self {
            Line::Plain(s) => s.flush(),
            Line::Safe(s) => s.flush(),
        }
    }
}

pub fn why(e: &io::Error) -> String {
    match e.kind() {
        ErrorKind::ConnectionRefused => REFUSED.into(),
        ErrorKind::WouldBlock | ErrorKind::TimedOut => "It did not answer in time".into(),
        ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable => "There is no way to it in the network".into(),
        ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted | ErrorKind::UnexpectedEof | ErrorKind::BrokenPipe => "It hung up without an answer".into(),
        _ => tls::why(e).unwrap_or_else(|| format!("It can't be reached: {e}")),
    }
}

pub fn connect(host: &str, port: u16, end: Instant) -> Result<TcpStream, String> {
    let all: Vec<SocketAddr> = names::find(host, port, end)?;
    let mut last = io::Error::from(ErrorKind::TimedOut);
    for to in &all {
        let left = end.saturating_duration_since(Instant::now());
        let left = if all.len() > 1 { left.min(ONE_OF_SOME) } else { left };
        if left.is_zero() {
            break;
        }
        match TcpStream::connect_timeout(to, left) {
            Ok(stream) => return Ok(stream),
            // Without the new kind of addresses in the network, that one says less than the one before.
            Err(e) if to.is_ipv6() && all[0].is_ipv4() => drop(e),
            Err(e) => last = e,
        }
    }
    Err(why(&last))
}

/// Makes it a safe line. The certificate is with `tls::seen` afterwards, also if it was a bad one.
pub fn secure(host: &str, loose: bool, mut line: Slow) -> Result<Line, String> {
    let mut safe = tls::begin(host, loose)?;
    while safe.is_handshaking() {
        safe.complete_io(&mut line).map_err(|e| why(&e))?;
    }
    Ok(Line::Safe(Box::new(StreamOwned::new(safe, line))))
}

pub struct Ask<'a> {
    pub method: &'a str,
    pub headers: &'a [(&'a str, &'a str)],
    pub body: &'a [u8],
    pub loose: bool,
    /// How much of the answer is wanted, in bytes.
    pub most: usize,
    pub end: Instant,
}
pub struct Answer {
    pub status: u16,
    pub to: Option<String>,
    pub body: Vec<u8>,
}

pub fn ask(url: &Url, ask: &Ask) -> Result<Answer, String> {
    let line = Slow::new(connect(&url.host, url.port, ask.end)?, ask.end);
    let line = if url.tls { secure(&url.host, ask.loose, line)? } else { Line::Plain(line) };
    let mut line = BufReader::with_capacity(4096, line);
    let mut head = format!("{} {} HTTP/1.1\r\nHost: {}\r\nUser-Agent: Uptime/{} (Pi Remote)\r\nAccept: */*\r\nConnection: close\r\n", ask.method, url.path, url.place(), env!("CARGO_PKG_VERSION"));
    for (name, value) in ask.headers {
        head += &format!("{name}: {value}\r\n");
    }
    if ask.method != "GET" {
        head += &format!("Content-Length: {}\r\n", ask.body.len());
    }
    head += "\r\n";
    let to = line.get_mut();
    to.write_all(head.as_bytes()).and_then(|()| to.write_all(ask.body)).and_then(|()| to.flush()).map_err(|e| why(&e))?;
    let head = loop {
        let head = read_head(&mut line).map_err(|e| why(&e))?.ok_or("It answers, but not as a web server does")?;
        if head.status >= 200 {
            break head;
        }
    };
    let mut body = Vec::new();
    // What came before a fault is worth a look too.
    let _ = if head.chunked { read_chunks(&mut line, ask.most, &mut body) } else { line.take(head.length.unwrap_or(u64::MAX).min(ask.most as u64)).read_to_end(&mut body).map(drop) };
    Ok(Answer { status: head.status, to: head.to, body })
}

struct Head {
    status: u16,
    to: Option<String>,
    length: Option<u64>,
    chunked: bool,
}
fn read_head(from: &mut impl BufRead) -> io::Result<Option<Head>> {
    let mut from = from.take(MOST_HEAD);
    let mut line = || {
        let mut bytes = Vec::new();
        from.read_until(b'\n', &mut bytes)?;
        if bytes.is_empty() {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        Ok::<_, io::Error>(String::from_utf8_lossy(&bytes).trim_end().to_string())
    };
    let first = line()?;
    let Some(status) = first.strip_prefix("HTTP/1.").and_then(|r| r.split(' ').nth(1)).and_then(|s| s.parse().ok()).filter(|s| (100..1000).contains(s)) else { return Ok(None) };
    let mut head = Head { status, to: None, length: None, chunked: false };
    loop {
        let text = line()?;
        if text.is_empty() {
            return Ok(Some(head));
        }
        let Some((name, value)) = text.split_once(':') else { continue };
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "location" => head.to = Some(value.into()),
            "content-length" => head.length = value.parse().ok(),
            "transfer-encoding" => head.chunked = value.to_ascii_lowercase().contains("chunked"),
            _ => {}
        }
    }
}
fn read_chunks(from: &mut impl BufRead, most: usize, to: &mut Vec<u8>) -> io::Result<()> {
    while to.len() < most {
        let mut text = String::new();
        from.by_ref().take(1024).read_line(&mut text)?;
        let size = u64::from_str_radix(text.split(';').next().unwrap_or_default().trim(), 16).map_err(|_| ErrorKind::InvalidData)?;
        if size == 0 {
            break;
        }
        let room = (most - to.len()) as u64;
        if (from.by_ref().take(size.min(room)).read_to_end(to)? as u64) < size {
            break;
        }
        from.by_ref().take(2).read_line(&mut text)?;
    }
    Ok(())
}

/// Asks, and goes on to where the server sends us.
pub fn follow(first: &Url, how: &Ask) -> Result<Answer, String> {
    let mut url = first.clone();
    for _ in 0..=5 {
        let answer = ask(&url, how)?;
        match &answer.to {
            Some(to) if matches!(answer.status, 301 | 302 | 303 | 307 | 308) => url = url.join(to)?,
            _ => return Ok(answer),
        }
    }
    Err("It sends us from one address to the next without an end".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_addresses() {
        let url = |t: &str| Url::parse(t).unwrap();
        assert_eq!(url("HTTPS://Example.org"), Url { tls: true, host: "example.org".into(), port: 443, path: "/".into() });
        assert_eq!(url("http://[::1]:8080/a b?q=ö#x"), Url { tls: false, host: "::1".into(), port: 8080, path: "/a%20b?q=%C3%B6".into() });
        assert_eq!((url("http://[fe80::1]").port, url("http://a?x").path.as_str()), (80, "/?x"));
        for bad in ["example.org", "http://", "http://a b/", "http://u:p@x/", "http://x:99999/", "http://x\r\ny/", "file:///etc/passwd"] {
            assert!(Url::parse(bad).is_err(), "{bad}");
        }
        assert!(!url("http://x/a\r\nHost: y").path.contains(['\r', '\n', ' ']));
        let at = url("https://x:8443/a/b?c=d");
        let to = |t: &str| { let u = at.join(t).unwrap(); format!("{}{}", u.place(), u.path) };
        assert_eq!((to("/z"), to("z"), to("?q"), to("//y/z"), to("http://y")), ("x:8443/z".into(), "x:8443/a/z".into(), "x:8443/a/b?q".into(), "y/z".into(), "y/".into()));
    }

    #[test]
    fn reads_answers() {
        let head = |t: &str| read_head(&mut t.as_bytes());
        let one = head("HTTP/1.1 302 Found\r\nLOCATION: /x\r\nContent-Length: 5\r\n\r\n").unwrap().unwrap();
        assert_eq!((one.status, one.to.as_deref(), one.length, one.chunked), (302, Some("/x"), Some(5), false));
        assert!(head("SSH-2.0-OpenSSH\r\n").unwrap().is_none() && head("HTTP/1.1 200").is_err() && head("").is_err());
        let mut body = Vec::new();
        read_chunks(&mut "4\r\nWiki\r\n5;x\r\npedia\r\n0\r\n\r\n".as_bytes(), 100, &mut body).unwrap();
        assert_eq!(body, b"Wikipedia");
        body.clear();
        read_chunks(&mut "4\r\nWiki\r\n5\r\npedia\r\n0\r\n\r\n".as_bytes(), 6, &mut body).unwrap();
        assert_eq!(body, b"Wikipe");
    }
}

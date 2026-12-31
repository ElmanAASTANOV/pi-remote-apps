//! Just enough of a browser: an address, a connection with an end, and what a server says before the body.

use crate::{Failure, here, names, tls};
use rustls::{ClientConnection, StreamOwned};
use std::io::{self, BufRead, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

const MOST_HEAD: u64 = 64 * 1024;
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
    pub fn parse(text: &str) -> Result<Self, Failure> {
        let wrong = || Failure::new("invalid", "This is no web address. It looks like https://example.org/path");
        let (scheme, rest) = text.trim().split_once("://").ok_or_else(wrong)?;
        let tls = match scheme.to_ascii_lowercase().as_str() {
            "http" => false,
            "https" => true,
            _ => return Err(wrong()),
        };
        let rest = rest.split('#').next().unwrap_or_default();
        let (place, path) = rest.split_at(rest.find(['/', '?']).unwrap_or(rest.len()));
        if place.contains('@') {
            return Err(Failure::new("invalid", "Leave the name and the password out of the address. They go into a header called Authorization"));
        }
        let (host, port) = match place.strip_prefix('[') {
            Some(inner) => inner.split_once(']').filter(|(h, _)| h.parse::<std::net::Ipv6Addr>().is_ok()).ok_or_else(wrong)?,
            None => place.split_at(place.find(':').unwrap_or(place.len())),
        };
        let port = match port.strip_prefix(':') {
            Some(port) => port.parse().ok().filter(|p| *p > 0).ok_or_else(wrong)?,
            None if port.is_empty() => if tls { 443 } else { 80 },
            None => return Err(wrong()),
        };
        if host.is_empty() || host.len() > 253 || host.starts_with('-') || !(place.starts_with('[') || host.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))) {
            return Err(wrong());
        }
        // Letters that an address may not have, as a browser writes them.
        let mut clean = String::from(if path.starts_with('/') { "" } else { "/" });
        for b in path.bytes() {
            if b.is_ascii_graphic() && !b"\"<>`".contains(&b) { clean.push(char::from(b)) } else { clean += &format!("%{b:02X}") }
        }
        Ok(Url { tls, host: host.to_ascii_lowercase(), port, path: clean })
    }
    /// As the header Host says it.
    pub fn place(&self) -> String {
        let host = if self.host.contains(':') { format!("[{}]", self.host) } else { self.host.clone() };
        if self.port == if self.tls { 443 } else { 80 } { host } else { format!("{host}:{}", self.port) }
    }
    pub fn is_here(&self) -> bool {
        self.host == "localhost" || self.host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
    }
}

/// A connection with an end, however slowly things drip in.
pub struct Slow {
    stream: TcpStream,
    end: Instant,
    /// Then the end moves on with each piece that comes.
    pace: Option<Duration>,
}
impl Slow {
    fn left(&self) -> io::Result<Option<Duration>> {
        let left = self.end.saturating_duration_since(Instant::now());
        if left.is_zero() { Err(ErrorKind::TimedOut.into()) } else { Ok(Some(left)) }
    }
}
impl Read for Slow {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        self.stream.set_read_timeout(self.left()?)?;
        let n = self.stream.read(to)?;
        if let Some(pace) = self.pace {
            self.end = Instant::now() + pace;
        }
        Ok(n)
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
    fn slow(&mut self) -> &mut Slow {
        match self {
            Line::Plain(s) => s,
            Line::Safe(s) => &mut s.sock,
        }
    }
    /// All that comes has to be there by then.
    pub fn end_in(&mut self, time: Duration) {
        let slow = self.slow();
        (slow.end, slow.pace) = (Instant::now() + time, None);
    }
    /// It may take as long as it wants, if it never pauses for longer than this.
    pub fn pause_up_to(&mut self, time: Duration) {
        self.end_in(time);
        self.slow().pace = Some(time);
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

/// How long each part took, in milliseconds.
#[derive(Debug, Default, serde::Serialize)]
pub struct Times {
    pub find: f64,
    pub reach: f64,
    pub safe: f64,
    pub wait: f64,
    pub load: f64,
}
/// Since then, to a tenth.
pub fn since(begun: Instant) -> f64 {
    (begun.elapsed().as_secs_f64() * 10_000.0).round() / 10.0
}

/// Where a name leads. One that Flue serves leads to this device, whatever the network says. True if Flue also made its
/// certificate, which only browsers that were told so trust. From this device to itself nobody can come between.
pub fn find(url: &Url, end: Instant) -> Result<(Vec<SocketAddr>, bool), Failure> {
    let local = || vec![(std::net::Ipv4Addr::LOCALHOST, url.port).into(), (std::net::Ipv6Addr::LOCALHOST, url.port).into()];
    if url.host == "localhost" {
        return Ok((local(), false));
    }
    if url.host.parse::<std::net::IpAddr>().is_err()
        && let Some(made) = here::serves(url)
    {
        return Ok((local(), made));
    }
    names::find(&url.host, url.port, end).map(|all| (all, false)).map_err(|e| Failure::new("missing", e))
}

pub fn reach(all: &[SocketAddr], end: Instant) -> io::Result<Slow> {
    let mut last = io::Error::from(ErrorKind::TimedOut);
    for to in all {
        let left = end.saturating_duration_since(Instant::now());
        let left = if all.len() > 1 { left.min(ONE_OF_SOME) } else { left };
        if left.is_zero() {
            break;
        }
        match TcpStream::connect_timeout(to, left) {
            Ok(stream) => {
                let _ = stream.set_nodelay(true);
                return Ok(Slow { stream, end, pace: None });
            }
            // Without the new kind of addresses in the network, that one says less than the one before.
            Err(e) if to.is_ipv6() && all[0].is_ipv4() => drop(e),
            Err(e) => last = e,
        }
    }
    Err(last)
}

pub fn secure(url: &Url, any: bool, mut line: Slow, who: &str) -> Result<Line, Failure> {
    let mut safe = tls::begin(&url.host, any)?;
    while safe.is_handshaking() {
        safe.complete_io(&mut line).map_err(|e| why(url, &e, who))?;
    }
    Ok(Line::Safe(Box::new(StreamOwned::new(safe, line))))
}

/// `who` is what the user calls the other side.
pub fn why(url: &Url, e: &io::Error, who: &str) -> Failure {
    let other = |text: String| Failure::new("other", text);
    match e.kind() {
        ErrorKind::ConnectionRefused if url.is_here() => Failure::new("missing", format!("Nothing listens on port {}", url.port)),
        ErrorKind::ConnectionRefused => Failure::new("missing", format!("{who} is there, but nothing listens on port {}", url.port)),
        ErrorKind::WouldBlock | ErrorKind::TimedOut => other(format!("{who} did not answer in time")),
        ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable => other(format!("There is no way to {who} in the network")),
        ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted | ErrorKind::UnexpectedEof | ErrorKind::BrokenPipe => other(format!("{who} hung up without an answer")),
        _ => tls::why(&url.host, e).unwrap_or_else(|| other(format!("{who} can't be reached: {e}"))),
    }
}

#[derive(Debug)]
pub struct Head {
    pub status: u16,
    pub headers: Vec<(String, String)>,
}
impl Head {
    /// None for what is no web server.
    pub fn read(from: &mut impl BufRead) -> io::Result<Option<Self>> {
        let mut from = from.take(MOST_HEAD);
        let mut line = || {
            let mut bytes = Vec::new();
            from.read_until(b'\n', &mut bytes)?;
            if bytes.pop() != Some(b'\n') {
                return Err(if bytes.len() < 100 && !bytes.starts_with(b"HTTP") && !bytes.is_empty() { ErrorKind::InvalidData } else { ErrorKind::UnexpectedEof }.into());
            }
            Ok::<_, io::Error>(String::from_utf8_lossy(&bytes).trim_end().to_string())
        };
        let first = match line() {
            Err(e) if e.kind() == ErrorKind::InvalidData => return Ok(None),
            first => first?,
        };
        let Some(status) = first.strip_prefix("HTTP/1.").and_then(|r| r.split(' ').nth(1)).and_then(|s| s.parse().ok()).filter(|s| (100..1000).contains(s)) else { return Ok(None) };
        let mut head = Head { status, headers: Vec::new() };
        loop {
            let text = line()?;
            if text.is_empty() {
                return Ok(Some(head));
            }
            if let Some((name, value)) = text.split_once(':') {
                head.headers.push((name.trim().into(), value.trim().into()));
            }
        }
    }
    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_addresses() {
        let url = |t: &str| Url::parse(t).unwrap();
        assert_eq!(url("HTTPS://Example.org"), Url { tls: true, host: "example.org".into(), port: 443, path: "/".into() });
        assert_eq!(url("http://[::1]:8080/a b?q=ö&f={x}#x"), Url { tls: false, host: "::1".into(), port: 8080, path: "/a%20b?q=%C3%B6&f={x}".into() });
        assert_eq!((url("http://[fe80::1]").port, url("http://a?x").path.as_str(), url("http://[::1]:81").place().as_str()), (80, "/?x", "[::1]:81"));
        for bad in ["example.org", "http://", "http:///x", "http://a b/", "http://u:p@x/", "http://x:99999/", "http://x:0/", "http://x:/", "http://x\r\ny/", "http://[x]/", "http://[::1]x/", "file:///etc/passwd"] {
            assert!(Url::parse(bad).is_err(), "{bad}");
        }
        assert!(!url("http://x/a\r\nHost: y").path.contains(['\r', '\n', ' ']));
    }

    #[test]
    fn reads_what_a_server_says_first() {
        let head = |t: &str| Head::read(&mut t.as_bytes());
        let one = head("HTTP/1.1 302 Found\r\nLOCATION: /x\r\nSet-Cookie: a\r\nset-cookie: b\r\n\r\n").unwrap().unwrap();
        assert_eq!((one.status, one.get("location"), one.headers.len()), (302, Some("/x"), 3));
        assert!(head("SSH-2.0-OpenSSH\r\n").unwrap().is_none() && head("hello").unwrap().is_none());
        assert!(head("HTTP/1.1 200").is_err() && head("").is_err() && head("HTTP/1.1 200 OK\r\nA: b\r\n").is_err());
    }
}

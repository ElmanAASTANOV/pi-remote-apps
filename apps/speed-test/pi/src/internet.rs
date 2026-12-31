//! How fast the Pi reaches the internet: with a server that is there for such tests. It sees the address of the network,
//! as each website does. Nothing else goes there, only bytes without a meaning.

use crate::here::Busy;
use crate::home::Noise;
use crate::servers::{Kind, Server};
use crate::{Failure, live, tcp};
use rustls::pki_types::ServerName;
use rustls::{CertificateError, ClientConfig, ClientConnection, RootCertStore, StreamOwned};
use serde_json::{Value, json};
use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Barrier, Mutex};
use std::time::{Duration, Instant};

/// More than one, since a single connection does not fill a fast line.
const LINES: usize = 3;
const DOWN: u64 = 20_000_000;
const UP: u64 = 8_000_000;
/// All that a test takes, on a line that is fast enough for it.
pub const MOST_DOWN: u64 = DOWN * LINES as u64;
pub const MOST_UP: u64 = UP * LINES as u64;
const LONGEST: Duration = Duration::from_secs(6);
const TO_REACH: Duration = Duration::from_secs(5);
/// Nothing moved for this long.
const TO_PAUSE: Duration = Duration::from_secs(4);
/// The first part of the time, in which a connection finds out how fast it may be.
const TO_GROW: f64 = 0.25;
const TRIES: usize = 7;

impl Server {
    pub fn find(&self) -> Result<Vec<SocketAddr>, Failure> {
        let all: Vec<_> = (self.host.as_str(), self.port).to_socket_addrs().map(Iterator::collect).unwrap_or_default();
        if all.is_empty() { Err(Failure::new("missing", "The Pi has no internet at the moment")) } else { Ok(all) }
    }
    /// The first address that answers. If the network has only the old or only the new kind, the others say nothing.
    pub fn reach(&self, all: &[SocketAddr]) -> Result<(TcpStream, SocketAddr), Failure> {
        let mut why = io::Error::from(ErrorKind::TimedOut);
        for to in all.iter().take(4) {
            match TcpStream::connect_timeout(to, TO_REACH) {
                Ok(line) => return Ok((line, *to)),
                Err(e) => why = e,
            }
        }
        Err(self.why(&why))
    }
    /// How long the way there and back takes, by the first packet of a connection.
    pub fn greet(&self, to: SocketAddr) -> io::Result<f64> {
        let begun = Instant::now();
        drop(TcpStream::connect_timeout(&to, TO_REACH)?);
        Ok(begun.elapsed().as_secs_f64() * 1000.0)
    }
    /// Of a few tries. The others had to wait for something.
    pub fn quickest(&self, to: SocketAddr) -> f64 {
        (0..4).filter_map(|_| self.greet(to).ok()).fold(f64::MAX, f64::min)
    }
    fn why(&self, e: &io::Error) -> Failure {
        let host = &self.host;
        match e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>()) {
            Some(rustls::Error::InvalidCertificate(CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. } | CertificateError::Expired | CertificateError::ExpiredContext { .. })) => {
                return Failure::other(format!("The certificate of {host} does not fit the date. Is the clock of the Pi right?"));
            }
            Some(e) => return Failure::other(format!("No safe connection to {host}: {e}")),
            None => {}
        }
        match e.kind() {
            ErrorKind::NetworkUnreachable | ErrorKind::HostUnreachable => Failure::new("missing", "The Pi has no internet at the moment"),
            ErrorKind::TimedOut | ErrorKind::WouldBlock => Failure::other(format!("{host} did not answer in time")),
            ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted | ErrorKind::BrokenPipe | ErrorKind::UnexpectedEof => Failure::other("The connection broke off"),
            _ => Failure::other(format!("{host} can't be reached: {e}")),
        }
    }
    fn open(&self, to: SocketAddr, how: Option<&Arc<ClientConfig>>) -> io::Result<(Box<dyn Both>, TcpStream)> {
        let line = TcpStream::connect_timeout(&to, TO_REACH)?;
        line.set_nodelay(true)?;
        // The one who measures sees earlier if nothing moves.
        line.set_read_timeout(Some(LONGEST + TO_PAUSE))?;
        line.set_write_timeout(Some(LONGEST + TO_PAUSE))?;
        let watch = line.try_clone()?;
        let Some(how) = how else { return Ok((Box::new(line), watch)) };
        let name = ServerName::try_from(self.host.clone()).map_err(io::Error::other)?;
        let mut safe = StreamOwned::new(ClientConnection::new(Arc::clone(how), name).map_err(io::Error::other)?, line);
        while safe.conn.is_handshaking() {
            safe.conn.complete_io(&mut safe.sock)?;
        }
        Ok((Box::new(safe), watch))
    }
    fn how(&self) -> Result<Option<Arc<ClientConfig>>, Failure> {
        if !self.safe {
            return Ok(None);
        }
        let trusted = RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        // The newer one needs three times the room, and does not build for the chip of the Zero W.
        #[allow(deprecated)]
        let mut provider = rustls::crypto::ring::default_provider();
        // Most Pis have no part of the chip for the other kind. On a Zero W it takes three times as long, and then the test measures the processor.
        provider.cipher_suites.retain(|s| format!("{:?}", s.suite()).contains("CHACHA20"));
        let how = ClientConfig::builder_with_provider(Arc::new(provider)).with_safe_default_protocol_versions().map_err(|e| Failure::other(e.to_string()))?;
        Ok(Some(Arc::new(how.with_root_certificates(trusted).with_no_client_auth())))
    }
}
trait Both: Read + Write + Send {}
impl<T: Read + Write + Send> Both for T {}

/// The one in the middle, so that a single slow one says nothing.
pub fn delay(server: &Server) -> Result<Value, Failure> {
    let to = server.reach(&server.find()?)?.1;
    let mut all = (0..TRIES).map(|_| server.greet(to)).collect::<io::Result<Vec<_>>>().map_err(|e| server.why(&e))?;
    all.sort_by(f64::total_cmp);
    Ok(json!({ "ms": (all[TRIES / 2] * 10.0).round() / 10.0 }))
}

#[derive(Clone, Copy, PartialEq)]
pub enum Way {
    Down,
    Up,
}

/// What the lines tell the one who measures.
struct Shared {
    begin: Barrier,
    bytes: AtomicU64,
    /// One line did all of its part, so from now on fewer share the way.
    ended: AtomicBool,
    trouble: Mutex<Option<Failure>>,
    lines: Mutex<Vec<TcpStream>>,
}

pub fn run(way: Way, server: Server) -> Result<Value, Failure> {
    let server = Arc::new(server);
    let to = server.reach(&server.find()?)?.1;
    let how = server.how()?;
    let shared = Arc::new(Shared { begin: Barrier::new(LINES + 1), bytes: AtomicU64::new(0), ended: AtomicBool::new(false), trouble: Mutex::new(None), lines: Mutex::default() });
    for _ in 0..LINES {
        let (server, how, shared) = (Arc::clone(&server), how.clone(), Arc::clone(&shared));
        // Nobody waits for them. When the program ends, they do too.
        std::thread::spawn(move || {
            let line = server.open(to, how.as_ref());
            if let Ok((_, watch)) = &line {
                shared.lines.lock().unwrap().extend(watch.try_clone());
            }
            shared.begin.wait();
            let went = line.and_then(|(mut line, _)| match way {
                Way::Down => load(&server, &mut *line, &shared.bytes),
                Way::Up => give(&server, &mut *line, &shared.bytes),
            });
            match went {
                Ok(None) => shared.ended.store(true, Ordering::Relaxed),
                Ok(Some(why)) => drop(shared.trouble.lock().unwrap().get_or_insert(why)),
                Err(e) => drop(shared.trouble.lock().unwrap().get_or_insert(server.why(&e))),
            }
        });
    }
    shared.begin.wait();
    let busy = Busy::now();
    let lines = std::mem::take(&mut *shared.lines.lock().unwrap());
    // What a program sends only fills a buffer at first. The kernel knows what arrived, but counts the greeting too.
    let arrived = || lines.iter().map(tcp::acked).sum::<Option<u64>>();
    let before = if way == Way::Up { arrived() } else { None };
    let count = || match before {
        Some(before) => arrived().unwrap_or(before).saturating_sub(before),
        None => shared.bytes.load(Ordering::Relaxed),
    };

    let begun = Instant::now();
    let mut marks: Vec<(f64, u64)> = Vec::new();
    let mut moved = begun;
    let mut needle = live::Needle::new(if way == Way::Down { "down" } else { "up" });
    loop {
        if let Some(why) = shared.trouble.lock().unwrap().take() {
            return Err(why);
        }
        let ended = shared.ended.load(Ordering::Relaxed);
        let bytes = count();
        if marks.last().is_none_or(|m| m.1 != bytes) {
            moved = Instant::now();
        }
        if bytes > 0 {
            marks.push((begun.elapsed().as_secs_f64(), bytes));
            needle.at(|| lately(&marks));
        }
        if ended || begun.elapsed() > LONGEST {
            break;
        }
        // Once all is on its way, only the word of the server is missing. It may take a moment.
        if moved.elapsed() > TO_PAUSE && bytes < if way == Way::Down { MOST_DOWN } else { MOST_UP } {
            return Err(Failure::other("The connection broke off"));
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let bits = speed(&marks).ok_or_else(|| Failure::other(format!("{} did not answer in time", server.host)))?;
    Ok(json!({ "bits": bits.round(), "bytes": marks.last().map_or(0, |m| m.1), "busy": busy.share() }))
}

/// In bits per second, once it is at its full speed.
fn speed(marks: &[(f64, u64)]) -> Option<f64> {
    let (first, last) = (marks.first()?, marks.last()?);
    let from = first.0 + (last.0 - first.0) * TO_GROW;
    let from = marks.iter().find(|m| m.0 >= from).filter(|m| last.0 - m.0 > 0.02 && last.1 > m.1).unwrap_or(first);
    if last.0 - from.0 > 0.0 && last.1 > from.1 {
        return Some((last.1 - from.1) as f64 * 8.0 / (last.0 - from.0));
    }
    // So fast that it was all there at once.
    (last.0 > 0.0).then_some(last.1 as f64 * 8.0 / last.0)
}

/// How fast it goes at the moment, for the needle.
fn lately(marks: &[(f64, u64)]) -> f64 {
    let Some(last) = marks.last() else { return 0.0 };
    let from = marks.iter().find(|m| m.0 >= last.0 - 0.6).filter(|m| last.0 - m.0 > 0.1).copied().unwrap_or((0.0, 0));
    (last.1 - from.1) as f64 * 8.0 / (last.0 - from.0).max(0.001)
}

fn head(server: &Server, first: &str, more: &str) -> String {
    format!("{first} HTTP/1.1\r\nHost: {}\r\nUser-Agent: PiRemoteSpeedTest/{}\r\nAccept: */*\r\n{more}\r\n", server.host, env!("CARGO_PKG_VERSION"))
}
/// How the body comes, or why the server does not want to.
enum Heard {
    /// Its length, or none if it comes in pieces that each say their own.
    Yes(Option<u64>),
    No(Failure),
}
/// Reads what comes before the body.
fn heard(server: &Server, from: &mut impl BufRead) -> io::Result<Heard> {
    let mut from = from.take(32 * 1024);
    let mut line = String::new();
    from.read_line(&mut line)?;
    let status = line.split(' ').nth(1).unwrap_or_default().to_string();
    let mut length = Some(0);
    while !line.trim_end().is_empty() {
        line.clear();
        from.read_line(&mut line)?;
        let small = line.to_ascii_lowercase();
        match small.split_once(':') {
            Some(("content-length", n)) => length = n.trim().parse().ok(),
            Some(("transfer-encoding", _)) => length = None,
            _ => {}
        }
    }
    Ok(match status.as_str() {
        "200" => Heard::Yes(length),
        "" => return Err(ErrorKind::UnexpectedEof.into()),
        "429" | "403" => Heard::No(Failure::other(format!("{} wants a break from tests. Try again in an hour", server.host))),
        _ => Heard::No(Failure::other(format!("{} refused the test: {status}", server.host))),
    })
}
/// Reads the few bytes of an answer, so that the connection can take the next question.
fn skip(from: &mut impl BufRead, length: Option<u64>) -> io::Result<()> {
    if let Some(n) = length {
        io::copy(&mut from.take(n), &mut io::sink())?;
        return Ok(());
    }
    loop {
        let mut line = String::new();
        from.take(1024).read_line(&mut line)?;
        let n = u64::from_str_radix(line.split(';').next().unwrap_or_default().trim(), 16).map_err(io::Error::other)?;
        // Behind each piece stands an empty line.
        io::copy(&mut from.take(n + 2), &mut io::sink())?;
        if n == 0 {
            return Ok(());
        }
    }
}

fn load(server: &Server, line: &mut dyn Both, bytes: &AtomicU64) -> io::Result<Option<Failure>> {
    let what = match server.kind {
        Kind::Cloudflare => format!("GET /__down?bytes={DOWN}"),
        // It counts in units of 1,048,576 bytes, so there is always enough.
        Kind::Libre(at) => format!("GET {at}garbage.php?ckSize={}", DOWN / 1_000_000),
    };
    line.write_all(head(server, &what, "Connection: close\r\n").as_bytes())?;
    line.flush()?;
    let mut line = BufReader::with_capacity(16 * 1024, line);
    if let Heard::No(why) = heard(server, &mut line)? {
        return Ok(Some(why));
    }
    let mut left = DOWN;
    while left > 0 {
        let n = line.fill_buf()?.len();
        if n == 0 {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        line.consume(n);
        bytes.fetch_add(n as u64, Ordering::Relaxed);
        left = left.saturating_sub(n as u64);
    }
    Ok(None)
}
fn give(server: &Server, line: &mut dyn Both, bytes: &AtomicU64) -> io::Result<Option<Failure>> {
    let (what, piece) = match server.kind {
        Kind::Cloudflare => (format!("POST /__up?bytes={UP}"), UP),
        Kind::Libre(at) => (format!("POST {at}empty.php"), UP / 2),
    };
    let mut some = [0; 16 * 1024];
    let mut noise = Noise(0x9e37_79b9_7f4a_7c15 ^ u64::from(std::process::id()));
    noise.bytes(&mut some);
    let mut line = BufReader::with_capacity(4 * 1024, line);
    for _ in 0..UP / piece {
        line.get_mut().write_all(head(server, &what, &format!("Content-Type: application/octet-stream\r\nContent-Length: {piece}\r\n")).as_bytes())?;
        let mut left = piece;
        while left > 0 {
            let n = some.len().min(usize::try_from(left).unwrap_or(usize::MAX));
            if line.get_mut().write_all(&some[..n]).is_err() {
                // It may have hung up with a word about why.
                return match heard(server, &mut line)? {
                    Heard::No(why) => Ok(Some(why)),
                    Heard::Yes(_) => Err(ErrorKind::BrokenPipe.into()),
                };
            }
            bytes.fetch_add(n as u64, Ordering::Relaxed);
            left -= n as u64;
        }
        line.get_mut().flush()?;
        match heard(server, &mut line)? {
            Heard::No(why) => return Ok(Some(why)),
            Heard::Yes(length) => skip(&mut line, length)?,
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_out_the_slow_start() {
        // 0.1 MB in the first quarter, then 1 MB each 0.1 s.
        let marks: Vec<_> = [(0.1, 10_000), (0.2, 100_000)].into_iter().chain((3..=10).map(|n| (f64::from(n) / 10.0, 100_000 + (n as u64 - 2) * 1_000_000))).collect();
        let is = speed(&marks).unwrap();
        assert!((is - 80_000_000.0).abs() < 1.0, "{is}");
        assert_eq!(speed(&[(0.5, 1_000_000)]), Some(16_000_000.0));
        assert_eq!(speed(&[(0.5, 1000), (0.51, 2000)]).map(f64::round), Some(800_000.0));
        assert_eq!(speed(&[]), None);
        assert_eq!((lately(&marks).round(), lately(&marks[..1]).round(), lately(&[])), (80_000_000.0, 800_000.0, 0.0));
    }

    #[test]
    fn hears_why_not() {
        let server = Server { id: "x".into(), host: "x".into(), by: "x".into(), port: 1, safe: false, kind: Kind::Cloudflare };
        let hear = |text: &str| heard(&server, &mut text.as_bytes());
        let no = |text: &str| match hear(text).unwrap() {
            Heard::No(why) => why.message,
            Heard::Yes(_) => String::new(),
        };
        assert!(matches!(hear("HTTP/1.1 200 OK\r\nA: b\r\ncontent-length: 4\r\n\r\nbody").unwrap(), Heard::Yes(Some(4))));
        assert!(matches!(hear("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap(), Heard::Yes(None)));
        assert!(no("HTTP/1.1 429 Slow\r\n\r\n").contains("wants a break"));
        assert!(no("HTTP/1.1 500 Oh\r\n\r\n").contains("500"));
        assert!(hear("").is_err());
    }

    #[test]
    fn finds_the_end_of_an_answer() {
        for (text, length) in [("bodynext", Some(4)), ("4\r\nbody\r\n0\r\n\r\nnext", None), ("0\r\n\r\nnext", None), ("next", Some(0))] {
            let mut from = text.as_bytes();
            skip(&mut from, length).unwrap();
            assert_eq!(from, b"next", "{text}");
        }
        assert!(skip(&mut "zz\r\n".as_bytes(), None).is_err());
    }
}

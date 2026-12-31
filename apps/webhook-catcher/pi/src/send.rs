//! Sends a caught request once more, to the address that the user typed. It goes there as it came, and follows no redirect.

use crate::caught::Request;
use crate::http::Slow;
use rustls::pki_types::{CertificateDer, ServerName, pem::PemObject};
use rustls::{CertificateError, ClientConfig, ClientConnection, RootCertStore, StreamOwned};
use serde_json::{Value, json};
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// For the connection, and then for all of the answer.
const TO_REACH: Duration = Duration::from_secs(5);
const TO_ANSWER: Duration = Duration::from_secs(15);
/// What is read of an answer, and what is shown of it.
const MOST: usize = 16 * 1024;
const SHOWN: usize = 4000;
/// These belong to the way the request came, not to what it says. Without the first, no answer comes packed.
const NOT_AGAIN: [&str; 10] = ["accept-encoding", "host", "content-length", "transfer-encoding", "connection", "expect", "keep-alive", "te", "trailer", "upgrade"];
/// Where Linux systems keep the certificates they trust. The last one is for ./try on a Mac.
const TRUSTED: [&str; 4] = ["/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem", "/etc/ssl/cert.pem"];

type Failure = (&'static str, String);

#[derive(Debug, PartialEq)]
struct Address {
    tls: bool,
    /// The name and port as they were typed.
    site: String,
    host: String,
    port: u16,
    path: String,
}

impl Address {
    fn read(url: &str) -> Option<Self> {
        if url.len() > 8000 || !url.bytes().all(|b| b.is_ascii_graphic()) {
            return None;
        }
        let (tls, rest) = match url.strip_prefix("https://") {
            Some(rest) => (true, rest),
            None => (false, url.strip_prefix("http://")?),
        };
        let rest = rest.split('#').next()?;
        let (site, path) = rest.split_at(rest.find(['/', '?']).unwrap_or(rest.len()));
        let (host, port) = match site.strip_prefix('[') {
            Some(inner) => inner.split_once(']')?,
            None => site.split_at(site.find(':').unwrap_or(site.len())),
        };
        let port = match port.strip_prefix(':') {
            Some(port) => port.parse().ok().filter(|p| *p > 0)?,
            None if port.is_empty() => if tls { 443 } else { 80 },
            None => return None,
        };
        let fine = if site.starts_with('[') { host.parse::<Ipv6Addr>().is_ok() } else { !host.is_empty() && host.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b)) };
        let path = if path.starts_with('/') { path.into() } else { format!("/{path}") };
        fine.then(|| Address { tls, site: site.into(), host: host.into(), port, path })
    }

    fn is_here(&self) -> bool {
        self.host.eq_ignore_ascii_case("localhost") || self.host.parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback())
    }
    /// Who does not answer, for a message.
    fn who(&self) -> &str {
        if self.is_here() { "Your app" } else { &self.host }
    }

    fn reach(&self) -> Result<TcpStream, Failure> {
        let all: Vec<SocketAddr> = if self.host.eq_ignore_ascii_case("localhost") {
            vec![(Ipv4Addr::LOCALHOST, self.port).into(), (Ipv6Addr::LOCALHOST, self.port).into()]
        } else {
            (self.host.as_str(), self.port).to_socket_addrs().map(Iterator::collect).unwrap_or_default()
        };
        let mut why = None;
        for at in all {
            match TcpStream::connect_timeout(&at, TO_REACH) {
                Ok(stream) => return Ok(stream),
                Err(e) => why = Some(e),
            }
        }
        Err(match why {
            None => ("missing", format!("No server has the name {}", self.host)),
            Some(e) if e.kind() == ErrorKind::ConnectionRefused && self.is_here() => ("missing", format!("Nothing listens on port {}. Start your app first", self.port)),
            Some(e) if e.kind() == ErrorKind::ConnectionRefused => ("missing", format!("{} takes no requests on port {}", self.host, self.port)),
            Some(e) if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock) => ("other", format!("{} can't be reached", self.host)),
            Some(e) => ("other", format!("{} can't be reached: {e}", self.host)),
        })
    }

    fn failed(&self, e: &std::io::Error) -> Failure {
        let said = match e.get_ref().and_then(|e| e.downcast_ref::<rustls::Error>()) {
            Some(rustls::Error::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. })) => format!("The certificate of {} has run out, or the clock of this device is wrong", self.host),
            Some(rustls::Error::InvalidCertificate(CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. })) => format!("The certificate of {} is for another name", self.host),
            Some(rustls::Error::InvalidCertificate(_)) => format!("This device does not trust the certificate of {}", self.host),
            Some(e) => format!("There is no safe connection to {}: {e}", self.host),
            None if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => format!("{} did not answer within {} seconds", self.who(), TO_ANSWER.as_secs()),
            None => format!("{} did not take it: {e}", self.who()),
        };
        ("other", said)
    }
}

fn trusted() -> Result<RootCertStore, Failure> {
    let mut all = RootCertStore::empty();
    let own = std::env::var("SSL_CERT_FILE").ok();
    for file in own.iter().map(String::as_str).chain(TRUSTED) {
        if let Ok(some) = CertificateDer::pem_file_iter(file) {
            all.add_parsable_certificates(some.flatten());
        }
        if !all.is_empty() {
            return Ok(all);
        }
    }
    Err(("other", "This device has no list of certificates to trust, so https does not work. Install the package ca-certificates".into()))
}

trait Line: Read + Write {}
impl<T: Read + Write> Line for T {}

fn open(to: &Address) -> Result<Box<dyn Line>, Failure> {
    let stream = to.reach()?;
    stream.set_write_timeout(Some(TO_ANSWER)).map_err(|e| to.failed(&e))?;
    let stream = Slow::new(stream, TO_ANSWER);
    if !to.tls {
        return Ok(Box::new(stream));
    }
    let safe = |e: rustls::Error| ("other", format!("There is no safe connection to {}: {e}", to.host));
    let config = ClientConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider())).with_safe_default_protocol_versions().map_err(safe)?;
    let config = config.with_root_certificates(trusted()?).with_no_client_auth();
    let name = ServerName::try_from(to.host.clone()).map_err(|_| ("invalid", format!("{} is no name for https", to.host)))?;
    Ok(Box::new(StreamOwned::new(ClientConnection::new(Arc::new(config), name).map_err(safe)?, stream)))
}

pub fn send(request: &Request, url: &str) -> Result<Value, Failure> {
    if request.bytes > request.body.len() {
        return Err(("invalid", "Only its beginning was kept, so it can't be sent again".into()));
    }
    let to = Address::read(url).ok_or(("invalid", "This is no web address".to_string()))?;
    let start = Instant::now();
    let mut line = open(&to)?;
    let mut all = format!("{} {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n", request.method, to.path, to.site);
    for (name, value) in request.headers.iter().filter(|(n, _)| !NOT_AGAIN.contains(&n.to_ascii_lowercase().as_str())) {
        all += &format!("{name}: {value}\r\n");
    }
    all += &format!("Content-Length: {}\r\n\r\n", request.body.len());
    line.write_all(all.as_bytes()).and_then(|()| line.write_all(&request.body)).and_then(|()| line.flush()).map_err(|e| to.failed(&e))?;
    let mut says = Vec::new();
    let mut some = [0; 4096];
    let mut why = None;
    while says.len() < MOST && !Answer::read(&says).is_some_and(|a| a.whole || request.method == "HEAD") {
        match line.read(&mut some) {
            Ok(0) => break,
            Ok(n) => says.extend_from_slice(&some[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(e) => {
                why = Some(e);
                break;
            }
        }
    }
    // What came before a fault is worth showing.
    let Some(answer) = Answer::read(&says) else {
        return Err(match why {
            Some(e) => to.failed(&e),
            None => ("other", format!("{} gave no answer that a web server would give", to.who())),
        });
    };
    let text: String = String::from_utf8_lossy(&answer.body).chars().take(SHOWN).collect();
    Ok(json!({ "status": answer.status, "ms": start.elapsed().as_millis() as u64, "text": text }))
}

/// As much of an answer as has come.
#[derive(Debug, PartialEq)]
struct Answer {
    status: u16,
    body: Vec<u8>,
    /// Nothing more belongs to it.
    whole: bool,
}

impl Answer {
    fn read(mut says: &[u8]) -> Option<Self> {
        loop {
            let end = says.windows(4).position(|w| w == b"\r\n\r\n")?;
            let head = String::from_utf8_lossy(&says[..end]).into_owned();
            says = &says[end + 4..];
            let status: u16 = head.strip_prefix("HTTP/1.")?.split(' ').nth(1)?.trim().parse().ok()?;
            if (100..200).contains(&status) {
                continue; // the real one is still to come
            }
            let get = |name: &str| head.lines().skip(1).filter_map(|l| l.split_once(':')).find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim().to_ascii_lowercase());
            if get("transfer-encoding").is_some_and(|t| t.contains("chunked")) {
                let (body, whole) = unpack(says);
                return Some(Answer { status, body, whole });
            }
            let length = if matches!(status, 204 | 304) { Some(0) } else { get("content-length").and_then(|n| n.parse::<usize>().ok()) };
            let body = &says[..says.len().min(length.unwrap_or(usize::MAX))];
            return Some(Answer { status, body: body.into(), whole: length.is_some_and(|n| body.len() == n) });
        }
    }
}

/// Puts together a body that came in parts. True if the last part is there.
fn unpack(mut from: &[u8]) -> (Vec<u8>, bool) {
    let mut body = Vec::new();
    while let Some(end) = from.windows(2).position(|w| w == b"\r\n") {
        let size = String::from_utf8_lossy(&from[..end]).split(';').next().and_then(|n| usize::from_str_radix(n.trim(), 16).ok());
        from = &from[end + 2..];
        match size {
            None => break,
            Some(0) => return (body, true),
            Some(n) => {
                body.extend_from_slice(&from[..n.min(from.len())]);
                from = from.get(n.saturating_add(2)..).unwrap_or_default();
            }
        }
    }
    (body, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_addresses() {
        let read = |url: &str| Address::read(url).map(|a| (a.tls, a.host, a.port, a.path));
        let is = |tls, host: &str, port, path: &str| Some((tls, host.to_string(), port, path.to_string()));
        assert_eq!(read("http://localhost:7070/hook?a=b#c"), is(false, "localhost", 7070, "/hook?a=b"));
        assert_eq!(read("https://example.com"), is(true, "example.com", 443, "/"));
        assert_eq!(read("http://example.com?x"), is(false, "example.com", 80, "/?x"));
        assert_eq!(read("http://[::1]:8080/a"), is(false, "::1", 8080, "/a"));
        for bad in ["", "example.com", "ftp://x/", "http://", "http:///x", "http://a:0/", "http://a:70000/", "http://a:/", "http://me:key@a/", "http://a b/", "http://a/\r\nX: 1", "http://[x]/", "http://[::1]x/", "https://ä.de/"] {
            assert_eq!(read(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn reads_answers() {
        let read = |says: &str| Answer::read(says.as_bytes()).map(|a| (a.status, String::from_utf8(a.body).unwrap(), a.whole));
        let is = |status, body: &str, whole| Some((status, body.to_string(), whole));
        assert_eq!(read("HTTP/1.1 200 OK\r\nContent-Le"), None);
        assert_eq!(read("SSH-2.0-x\r\n\r\n"), None);
        assert_eq!(read("HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nab"), is(200, "ab", false));
        assert_eq!(read("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nabc"), is(200, "ab", true));
        assert_eq!(read("HTTP/1.0 404 No\r\n\r\ngone"), is(404, "gone", false));
        assert_eq!(read("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 204\r\n\r\n"), is(204, "", true));
        assert_eq!(read("HTTP/1.1 200 OK\r\nTransfer-Encoding: Chunked\r\n\r\n4\r\nWiki\r\n5;x=y\r\npe"), is(200, "Wikipe", false));
        assert_eq!(read("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n0\r\n\r\n"), is(200, "Wiki", true));
        assert_eq!(read("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\nx"), is(200, "x", false));
    }
}

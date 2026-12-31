//! One request, from the first look at the address to the last byte of the answer. It follows no redirect: the window shows
//! where it leads, and the user decides.

use crate::body::{self, Body, Kind};
use crate::web::{self, Head, Line, Times, Url, since};
use crate::{Failure, here};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{self, BufReader, ErrorKind, Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};

const TO_REACH: Duration = Duration::from_secs(10);
const TO_ANSWER: Duration = Duration::from_secs(30);
/// Something large needs its time, but may not stand still for longer than this.
const TO_PAUSE: Duration = Duration::from_secs(30);
/// What is shown of a body. An answer to the window may have up to 2 MB, and a picture grows by a third on the way.
const MOST: usize = 1_000_000;
/// The same as text in JSON, where each quote and each new line takes two.
const MOST_WRITTEN: usize = 1_800_000;
/// These say how the request is sent, and the program does that itself.
const OURS: [&str; 6] = ["content-length", "transfer-encoding", "connection", "keep-alive", "expect", "upgrade"];

#[derive(Debug, Deserialize)]
pub struct Wish {
    method: String,
    url: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
    /// None if there is none, or if it is a file.
    body: Option<String>,
    /// The user looked at the certificate, and takes it as it is.
    #[serde(default)]
    any_certificate: bool,
    app: Option<App>,
}
#[derive(Debug, Deserialize)]
struct App {
    name: String,
    title: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Answer {
    status: u16,
    headers: Vec<(String, String)>,
    /// None if nobody can read it.
    text: Option<String>,
    /// As an address with all of it inside.
    image: Option<String>,
    /// Of the body. None if it is not known, since not all of it was read.
    bytes: Option<u64>,
    /// There is more than what is here.
    cut: bool,
    /// Why it ended too early, if it did.
    broke: Option<String>,
    times: Times,
    /// Where the app listens now, if that is another port than the one that was asked for.
    port: Option<u16>,
}

/// What is left of a connection once the server began to answer.
struct Open {
    line: BufReader<Line>,
    head: Head,
    times: Times,
    port: Option<u16>,
}

fn is_token(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

/// All before the body.
fn head_of(wish: &Wish, url: &Url, length: Option<u64>) -> Result<String, Failure> {
    let invalid = |text: String| Err(Failure::new("invalid", text));
    if !is_token(&wish.method) || wish.method.len() > 20 {
        return invalid(format!("“{}” is no method", wish.method));
    }
    let mut head = format!("{} {} HTTP/1.1\r\n", wish.method, url.path);
    let mut has = |name: &str, value: &str| head += &format!("{name}: {value}\r\n");
    let own = |name: &str| wish.headers.iter().any(|(n, _)| n.eq_ignore_ascii_case(name));
    if !own("host") {
        has("Host", &url.place());
    }
    if !own("user-agent") {
        has("User-Agent", concat!("Karvan/", env!("CARGO_PKG_VERSION")));
    }
    if !own("accept") {
        has("Accept", "*/*");
    }
    for (name, value) in &wish.headers {
        if !is_token(name) {
            return invalid(format!("“{name}” is no name for a header"));
        }
        if value.chars().any(|c| c.is_control() && c != '\t') {
            return invalid(format!("The header {name} has a sign in it that can't be sent, such as a new line"));
        }
        if !OURS.contains(&name.to_ascii_lowercase().as_str()) {
            has(name, value.trim());
        }
    }
    if let Some(length) = length {
        has("Content-Length", &length.to_string());
    }
    has("Connection", "close");
    head += "\r\n";
    Ok(head)
}

fn open(wish: &Wish, file: Option<&Path>) -> Result<Open, Failure> {
    let mut url = Url::parse(&wish.url)?;
    let mut file = match file {
        None => None,
        Some(path) => {
            let no = |e: io::Error| Failure::new(if e.kind() == ErrorKind::NotFound { "missing" } else { "other" }, match e.kind() {
                ErrorKind::NotFound => format!("The file {} is not there any more", path.display()),
                ErrorKind::PermissionDenied => format!("You may not read {}", path.display()),
                _ => format!("{} can't be read: {e}", path.display()),
            });
            // A pipe would wait for somebody to write into it, so look first.
            let is = std::fs::metadata(path).map_err(no)?;
            if !is.is_file() {
                return Err(Failure::new("invalid", format!("{} is no file", path.display())));
            }
            Some((File::open(path).map_err(no)?, is.len()))
        }
    };
    let length = match (&file, &wish.body) {
        (Some((_, n)), _) => Some(*n),
        (None, Some(text)) => Some(text.len() as u64),
        // Servers want to hear that nothing comes where something could.
        (None, None) => matches!(wish.method.as_str(), "POST" | "PUT" | "PATCH").then_some(0),
    };
    head_of(wish, &url, length)?; // before anything goes out

    let mut times = Times::default();
    let end = Instant::now() + TO_REACH;
    let begun = Instant::now();
    let (all, made) = web::find(&url, end)?;
    if url.host != "localhost" && url.host.parse::<std::net::IpAddr>().is_err() {
        times.find = since(begun);
    }
    let who = wish.app.as_ref().map_or(if url.is_here() { "This device" } else { &url.host }, |a| &a.title).to_string();
    let begun = Instant::now();
    let mut port = None;
    let line = match web::reach(&all, end) {
        Err(e) if e.kind() == ErrorKind::ConnectionRefused && url.is_here() && let Some(app) = &wish.app => {
            // Nothing was sent yet, so it may knock on another door.
            match here::now(&app.name) {
                Some((false, _)) => return Err(Failure::new("missing", format!("{who} does not run. Start it in the Service Manager"))),
                Some((true, ports)) if !ports.is_empty() && !ports.contains(&url.port) => {
                    url.port = ports[0];
                    port = Some(url.port);
                    web::find(&url, end).and_then(|(all, _)| web::reach(&all, end).map_err(|e| web::why(&url, &e, &who)))?
                }
                Some((true, _)) => return Err(Failure::new("missing", format!("{who} runs, but does not listen on port {} yet", url.port))),
                None => return Err(web::why(&url, &e, &who)),
            }
        }
        line => line.map_err(|e| web::why(&url, &e, &who))?,
    };
    times.reach = since(begun);
    let mut line = if url.tls {
        let begun = Instant::now();
        let line = web::secure(&url, wish.any_certificate || made, line, &who)?;
        times.safe = since(begun);
        line
    } else {
        Line::Plain(line)
    };

    let begun = Instant::now();
    line.pause_up_to(TO_PAUSE);
    let mut wrote = line.write_all(head_of(wish, &url, length)?.as_bytes());
    if wrote.is_ok() {
        wrote = match (&mut file, &wish.body) {
            (Some((file, n)), _) => send_file(file, *n, &mut line),
            (None, Some(text)) => line.write_all(text.as_bytes()),
            (None, None) => Ok(()),
        };
    }
    let wrote = wrote.and_then(|()| line.flush());
    line.end_in(TO_ANSWER);
    let mut line = BufReader::with_capacity(16 * 1024, line);
    let head = loop {
        // A server may answer and hang up before it has all of the body, for example if that is too large.
        let head = Head::read(&mut line).map_err(|e| web::why(&url, wrote.as_ref().err().unwrap_or(&e), &who))?;
        let head = head.ok_or_else(|| Failure::new("other", format!("{who} answers, but not as a web server does")))?;
        if head.status >= 200 || head.status == 101 {
            break head;
        }
    };
    times.wait = since(begun);
    Ok(Open { line, head, times, port })
}
fn send_file(from: &mut File, length: u64, to: &mut Line) -> io::Result<()> {
    let mut some = [0; 32 * 1024];
    let mut left = length;
    while left > 0 {
        let n = from.read(&mut some)?;
        if n == 0 {
            return Err(io::Error::other("the file became shorter while it was sent"));
        }
        let n = n.min(usize::try_from(left).unwrap_or(usize::MAX)); // it may also grow
        to.write_all(&some[..n])?;
        to.pause_up_to(TO_PAUSE); // only what comes moves the end by itself
        left -= n as u64;
    }
    Ok(())
}

pub fn send(wish: &Wish, file: Option<&Path>) -> Result<Answer, Failure> {
    let Open { line, head, mut times, port } = open(wish, file)?;
    let begun = Instant::now();
    let whole = if head.get("transfer-encoding").is_none() { head.get("content-length").and_then(|n| n.parse::<u64>().ok()) } else { None };
    let mut body = Body::new(line, &head, &wish.method);
    let (mut all, mut cut, mut broke, mut kind) = (Vec::new(), false, None, None);
    let mut some = [0; 16 * 1024];
    loop {
        match body.read(&mut some) {
            Ok(0) => break,
            Ok(n) => all.extend_from_slice(&some[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            // What came before that is worth showing.
            Err(e) => {
                cut = true;
                broke = Some(match e.kind() {
                    ErrorKind::WouldBlock | ErrorKind::TimedOut => format!("It was not done after {} seconds", TO_ANSWER.as_secs()),
                    _ => "The connection broke off before its end".into(),
                });
                break;
            }
        }
        // Nobody can look at the rest anyway.
        if *kind.get_or_insert_with(|| body::kind(&head, &all)) == Kind::Other || all.len() > MOST {
            cut = whole != Some(all.len() as u64);
            break;
        }
    }
    times.load = since(begun);
    let mut answer = Answer { status: head.status, bytes: if cut { whole } else { Some(all.len() as u64) }, cut, broke, times, port, ..Answer::default() };
    match kind {
        Some(Kind::Text) => {
            all.truncate(MOST);
            let mut text = body::text(&head, all, cut);
            while written(&text) > MOST_WRITTEN {
                let half = (0..=text.len() / 2).rev().find(|i| text.is_char_boundary(*i)).unwrap_or(0);
                text.truncate(half);
                answer.cut = true;
            }
            answer.text = Some(text);
        }
        Some(Kind::Image) if !cut => answer.image = Some(format!("data:{};base64,{}", body::type_of(&head), body::base64(&all))),
        _ => {}
    }
    answer.headers = head.headers;
    Ok(answer)
}
/// How long a text is in JSON.
fn written(text: &str) -> usize {
    text.bytes().map(|b| match b { b'"' | b'\\' | b'\n' | b'\r' | b'\t' | 8 | 12 => 2, 0..=31 => 6, _ => 1 }).sum()
}

/// Sends it once more, and hands on all of the body, however large it is.
pub fn save(wish: &Wish, to: &mut impl Write) -> Result<(), Failure> {
    if wish.method != "GET" {
        return Err(Failure::new("invalid", "Only the answer to a GET can be saved, since it is sent once more for that"));
    }
    let Open { mut line, head, .. } = open(wish, None)?;
    if !(200..300).contains(&head.status) {
        return Err(Failure::new("other", format!("This time the answer was {}, so nothing was saved", head.status)));
    }
    line.get_mut().pause_up_to(TO_PAUSE);
    io::copy(&mut Body::new(line, &head, &wish.method), to).map_err(|e| Failure::new("other", format!("Not all of it came, so nothing was saved: {e}")))?;
    to.flush().map_err(|e| Failure::new("other", e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn head(method: &str, headers: &[(&str, &str)], length: Option<u64>) -> Result<String, Failure> {
        let wish = Wish { method: method.into(), url: String::new(), headers: headers.iter().map(|(n, v)| ((*n).into(), (*v).into())).collect(), body: None, any_certificate: false, app: None };
        head_of(&wish, &Url::parse("http://localhost:3000/a?b=1").unwrap(), length)
    }

    #[test]
    fn writes_what_goes_out() {
        let text = head("POST", &[("X-A", "1"), ("content-length", "99"), ("Connection", "keep-alive")], Some(2)).unwrap();
        assert_eq!(text, format!("POST /a?b=1 HTTP/1.1\r\nHost: localhost:3000\r\nUser-Agent: Karvan/{}\r\nAccept: */*\r\nX-A: 1\r\nContent-Length: 2\r\nConnection: close\r\n\r\n", env!("CARGO_PKG_VERSION")));
        let own = head("GET", &[("host", "shop.local"), ("ACCEPT", "text/html"), ("User-Agent", "me")], None).unwrap();
        assert_eq!(own, "GET /a?b=1 HTTP/1.1\r\nhost: shop.local\r\nACCEPT: text/html\r\nUser-Agent: me\r\nConnection: close\r\n\r\n");
    }

    #[test]
    fn lets_nothing_slip_in() {
        for (method, headers) in [("GET /x", vec![]), ("", vec![]), ("GET", vec![("X A", "1")]), ("GET", vec![("", "1")]), ("GET", vec![("X", "1\r\nY: 2")]), ("GET", vec![("X:", "1")])] {
            assert_eq!(head(method, &headers, None).unwrap_err().kind, "invalid", "{method:?} {headers:?}");
        }
    }

    #[test]
    fn counts_as_json_does() {
        for text in ["plain", "a\"b\\c\n\r\t", "\u{1}\u{8}\u{c}\u{1f}", "grün 🐪"] {
            assert_eq!(written(text) + 2, serde_json::to_string(text).unwrap().len(), "{text:?}");
        }
    }
}

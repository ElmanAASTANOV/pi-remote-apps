//! A page for everybody in the network, with the state of all services and nothing else. Only if somebody turned it on.

use crate::checks::State;
use crate::said::Words;
use crate::watch::{Line, Watch};
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener, TcpStream};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

const AT_ONCE: usize = 8;
const LOOK: &str = "<meta charset=utf-8><meta name=viewport content='width=device-width'><meta http-equiv=refresh content=60><style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:38rem;margin:3rem auto;padding:0 1.2rem}h1{font-size:1.6rem}ul{list-style:none;padding:0}li{display:flex;gap:.8rem;padding:.8rem 0;border-top:1px solid #8884}b{flex:1;overflow-wrap:anywhere}small{opacity:.7}</style>";

pub fn open(port: u16, watch: Arc<Watch>) {
    // It can watch without this, so that is no reason to end.
    let door = match TcpListener::bind((Ipv6Addr::UNSPECIFIED, port)).or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, port))) {
        Ok(door) => door,
        Err(e) => return eprintln!("There is no page, since port {port} can't be used: {e}"),
    };
    std::thread::spawn(move || {
        static BUSY: AtomicUsize = AtomicUsize::new(0);
        for stream in door.incoming() {
            let Ok(stream) = stream else {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            };
            if BUSY.fetch_add(1, Ordering::Relaxed) >= AT_ONCE {
                BUSY.fetch_sub(1, Ordering::Relaxed);
                continue; // it closes
            }
            let watch = Arc::clone(&watch);
            let run = std::thread::Builder::new().stack_size(64 * 1024).spawn(move || {
                let _ = answer(stream, &watch);
                BUSY.fetch_sub(1, Ordering::Relaxed);
            });
            if run.is_err() {
                BUSY.fetch_sub(1, Ordering::Relaxed);
            }
        }
    });
}

fn answer(mut stream: TcpStream, watch: &Watch) -> std::io::Result<()> {
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let end = Instant::now() + Duration::from_secs(5);
    let mut some = [0; 4096];
    let mut n = 0;
    while !some[..n].windows(4).any(|w| w == b"\r\n\r\n") {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() || n == some.len() {
            break;
        }
        stream.set_read_timeout(Some(left))?;
        match stream.read(&mut some[n..])? {
            0 => return Err(ErrorKind::UnexpectedEof.into()),
            more => n += more,
        }
    }
    let first = String::from_utf8_lossy(&some[..n]);
    let mut first = first.split([' ', '\r']);
    let (method, path) = (first.next().unwrap_or_default(), first.next().unwrap_or_default());
    let words = Words::of(&watch.language());
    let top = format!("<!doctype html><html lang={}>{LOOK}<title>{}</title>", words.language, words.say("Status", &[]));
    let (status, body) = match watch.lines() {
        _ if method != "GET" && method != "HEAD" => ("405 Method Not Allowed", "Only GET\n".into()),
        Some(all) if path.split('?').next() == Some("/") => ("200 OK", top + &draw(&words, &all)),
        _ => ("404 Not Found", format!("{top}<h1>{}</h1><p>{}", words.say("Nothing here", &[]), words.say("There is no status page at this address, or it is turned off.", &[]))),
    };
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n", body.len());
    stream.write_all(head.as_bytes())?;
    if method != "HEAD" {
        stream.write_all(body.as_bytes())?;
    }
    Ok(())
}

fn draw(words: &Words, all: &[Line]) -> String {
    let down = all.iter().filter(|a| a.1 == Some(State::Down)).count();
    let title = match down {
        _ if all.is_empty() => words.say("Nothing is watched yet", &[]),
        0 => words.say("All services answer", &[]),
        1 => words.say("1 service does not answer", &[]),
        n => words.say("{n} services do not answer", &[("n", &n.to_string())]),
    };
    let mut page = format!("<h1>{title}</h1><ul>");
    for (name, state, part) in all {
        let (sign, word) = match state {
            None => ("⏸", "Paused"),
            Some(State::New) => ("…", "Not known yet"),
            Some(State::Up | State::Shaky) => ("✅", "Up"),
            Some(State::Down) => ("🔴", "Down"),
        };
        let part = part.map(|p| percent(words, p)).unwrap_or_default();
        page += &format!("<li><b>{}</b><small>{part}</small><span>{sign} {}</span>", escape(name), words.say(word, &[]));
    }
    page + "</ul><small>" + &words.say("The part is that of the last 24 hours.", &[]) + "</small>"
}
/// 99.99 never turns into 100 by rounding.
fn percent(words: &Words, part: f64) -> String {
    let text = format!("{:.2}", (part * 10_000.0).floor() / 100.0);
    let text = text.trim_end_matches('0').trim_end_matches('.');
    match words.language {
        "en" => format!("{text}%"),
        "de" => text.replace('.', ",") + "\u{a0}%",
        _ => text.replace('.', ",") + "%",
    }
}
fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_names_as_text() {
        let [en, de] = ["en", "de"].map(Words::of);
        let all = [("<script>x".into(), Some(State::Down), Some(0.99999)), ("b".into(), None, None)];
        let page = draw(&en, &all);
        assert!(page.contains("&lt;script&gt;x") && !page.contains("<script") && page.contains("99.99%") && page.contains("1 service does not answer") && page.contains("Paused"));
        let page = draw(&de, &all);
        assert!(page.contains("99,99\u{a0}%") && page.contains("1 Dienst antwortet nicht") && page.contains("Pausiert"));
        assert_eq!((percent(&en, 1.0), percent(&en, 0.0), percent(&en, 0.5)), ("100%".into(), "0%".into(), "50%".into()));
    }
}

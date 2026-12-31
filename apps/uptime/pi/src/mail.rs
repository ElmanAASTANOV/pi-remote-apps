//! Looks if a mail server answers as one should. It signs in nowhere and sends no mail.

use crate::checks::{Part, Seen};
use crate::tls::{self, Cert};
use crate::watch::STACK;
use crate::web::{self, Line, Slow};
use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::time::{Duration, Instant};

/// A port that somebody closed often says nothing at all, and that is no fault if there is another one.
const OPENS: Duration = Duration::from_secs(5);
/// A good bye is only polite.
const BYE: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, PartialEq)]
enum Speech {
    Smtp,
    Imap,
}
#[derive(Clone, Copy)]
struct Door {
    port: u16,
    speech: Speech,
    /// Safe from the first word on. Otherwise it may become so later.
    safe: bool,
}

impl Part {
    /// One of them is enough, but each one that is open has to work.
    fn doors(self) -> &'static [Door] {
        match self {
            Part::Receive => &[Door { port: 25, speech: Speech::Smtp, safe: false }],
            Part::Send => &[Door { port: 465, speech: Speech::Smtp, safe: true }, Door { port: 587, speech: Speech::Smtp, safe: false }],
            Part::Read => &[Door { port: 993, speech: Speech::Imap, safe: true }, Door { port: 143, speech: Speech::Imap, safe: false }],
        }
    }
    fn name(self) -> &'static str {
        match self {
            Part::Receive => "Receiving",
            Part::Send => "Sending",
            Part::Read => "Reading",
        }
    }
}

enum Fault {
    /// Nobody opened.
    Closed(String),
    Wrong(String),
    /// It is open, but the clock of this device is in the way.
    Clock,
}
/// After so many milliseconds, or why not.
type Found = Result<u32, Fault>;
struct Knock {
    port: u16,
    found: Found,
    cert: Option<Cert>,
    after: Option<u64>,
}

pub fn look(host: &str, parts: &[Part], loose: bool, begun: Instant, end: Instant) -> Seen {
    // All at once, so that one that says nothing takes no time from the others.
    let all: Vec<(Part, Vec<Knock>)> = std::thread::scope(|scope| {
        let run = |part: &Part| {
            let doors: Vec<_> = part.doors().iter().map(|d| (d.port, std::thread::Builder::new().stack_size(STACK).spawn_scoped(scope, move || knock(host, *d, loose, begun, end)))).collect();
            (*part, doors)
        };
        let all: Vec<_> = parts.iter().map(run).collect();
        let hear = |(port, thread): (u16, io::Result<std::thread::ScopedJoinHandle<_>>)| {
            let failed = |why: String| Knock { port, found: Err(Fault::Wrong(why)), cert: None, after: None };
            thread.map_or_else(|e| failed(e.to_string()), |t| t.join().unwrap_or_else(|_| failed("It could not be asked".into())))
        };
        all.into_iter().map(|(part, doors)| (part, doors.into_iter().map(hear).collect())).collect()
    });
    sum_up(all)
}

fn sum_up(mut all: Vec<(Part, Vec<Knock>)>) -> Seen {
    // One that is wrong matters most, then the one that ends first.
    let cert = all.iter_mut().flat_map(|(_, doors)| doors).filter_map(|k| k.cert.take()).min_by_key(|c| (c.why.is_none(), c.end));
    let ms = all.iter().flat_map(|(_, doors)| doors).filter_map(|k| k.found.as_ref().ok()).max().copied().unwrap_or(0);
    let after = all.iter().flat_map(|(_, doors)| doors).filter_map(|k| k.after).max();
    let mut seen = Seen { ms, cert, why: None, after };
    let closed: Vec<&String> = all.iter().flat_map(|(_, doors)| doors).filter_map(|k| if let Err(Fault::Closed(why)) = &k.found { Some(why) } else { None }).collect();
    let count: usize = all.iter().map(|(_, doors)| doors.len()).sum();
    if closed.len() == count && closed.windows(2).all(|w| w[0] == w[1]) {
        seen.why = closed.first().map(|why| if *why == web::REFUSED { "It is there, but no mail server listens".into() } else { (*why).clone() });
        return seen;
    }
    let faults: Vec<String> = all.iter().filter_map(|(part, doors)| {
        let name = part.name();
        if let Some((port, why)) = doors.iter().find_map(|k| if let Err(Fault::Wrong(why)) = &k.found { Some((k.port, why)) } else { None }) {
            return Some(format!("{name} (port {port}): {why}"));
        }
        if doors.iter().any(|k| matches!(k.found, Ok(_) | Err(Fault::Clock))) {
            return None;
        }
        let ports = doors.iter().map(|k| k.port.to_string()).collect::<Vec<_>>().join(" and ");
        let why = doors.iter().find_map(|k| if let Err(Fault::Closed(why)) = &k.found { Some(if why == web::REFUSED { "Nothing listens there" } else { why }) } else { None })?;
        Some(format!("{name} (port{} {ports}): {why}", if doors.len() == 1 { "" } else { "s" }))
    }).collect();
    // A real fault says more than the clock does.
    let clock = all.iter().flat_map(|(_, doors)| doors).any(|k| matches!(k.found, Err(Fault::Clock)));
    seen.why = if faults.is_empty() { clock.then(|| tls::CLOCK.into()) } else { Some(faults.join(". ")) };
    seen
}

fn knock(host: &str, door: Door, loose: bool, begun: Instant, end: Instant) -> Knock {
    let port = door.port;
    let stream = match web::connect(host, door.port, end.min(begun + OPENS)) {
        Ok(stream) => stream,
        Err(why) => return Knock { port, found: Err(Fault::Closed(why)), cert: None, after: None },
    };
    // The words of the part for websites speak of https.
    let found = talk(host, door, loose, begun, Slow::new(stream, end)).map_err(|why| if why == tls::CLOCK { Fault::Clock } else { Fault::Wrong(why.replace("https", "TLS")) });
    Knock { port, found, cert: tls::seen(), after: tls::after() }
}

fn talk(host: &str, door: Door, loose: bool, begun: Instant, line: Slow) -> Result<u32, String> {
    let line = if door.safe { web::secure(host, loose, line)? } else { Line::Plain(line) };
    let mut line = BufReader::with_capacity(1024, line);
    let greeting = door.speech.hear(&mut line, "*")?;
    if !door.speech.is_good(&greeting, "220", "*") {
        return Err(refusal(&greeting));
    }
    let ms = (begun.elapsed().as_millis() as u32).max(1);
    // Others that bring mail take any certificate, so for port 25 it says nothing.
    if !door.safe && door.port != 25 && door.speech.wants_safe(&mut line)? {
        let Line::Plain(plain) = line.into_inner() else { return Err("It can't be asked".into()) };
        line = BufReader::with_capacity(1024, web::secure(host, loose, plain)?);
    }
    line.get_mut().hurry(BYE);
    let bye = if door.speech == Speech::Smtp { "QUIT\r\n" } else { "c LOGOUT\r\n" };
    let _ = say(&mut line, bye).and_then(|()| door.speech.hear(&mut line, "c"));
    Ok(ms)
}

fn refusal(says: &[String]) -> String {
    let last = says.last().map_or("", String::as_str);
    format!("It does not answer as a mail server does, but with “{}”", last.chars().filter(|c| !c.is_control()).take(100).collect::<String>())
}
fn say(line: &mut BufReader<Line>, text: &str) -> Result<(), String> {
    let to = line.get_mut();
    to.write_all(text.as_bytes()).and_then(|()| to.flush()).map_err(|e| web::why(&e))
}
fn one(from: &mut impl BufRead) -> io::Result<String> {
    let mut bytes = Vec::new();
    from.take(2048).read_until(b'\n', &mut bytes)?;
    if bytes.is_empty() { Err(ErrorKind::UnexpectedEof.into()) } else { Ok(String::from_utf8_lossy(&bytes).trim_end().to_string()) }
}

impl Speech {
    /// A whole answer. The last line of one in IMAP begins with `mark`.
    fn hear(self, from: &mut impl BufRead, mark: &str) -> Result<Vec<String>, String> {
        let mut all = Vec::new();
        for _ in 0..100 {
            let line = one(from).map_err(|e| web::why(&e))?;
            let over = match self {
                Speech::Smtp => line.as_bytes().get(3) != Some(&b'-') || !line.as_bytes()[..3].iter().all(u8::is_ascii_digit),
                Speech::Imap => !line.starts_with("* ") || mark == "*",
            };
            all.push(line);
            if over {
                break;
            }
        }
        Ok(all)
    }
    fn is_good(self, says: &[String], number: &str, mark: &str) -> bool {
        let Some(last) = says.last() else { return false };
        match self {
            Speech::Smtp => last.strip_prefix(number).is_some_and(|rest| rest.is_empty() || rest.starts_with(' ')),
            Speech::Imap => last.strip_prefix(mark).is_some_and(|rest| { let word = rest.split_whitespace().next().unwrap_or("").to_ascii_uppercase(); word == "OK" || word == "PREAUTH" }),
        }
    }
    /// Asks to go on in secret. False if it does not know how to.
    fn wants_safe(self, line: &mut BufReader<Line>) -> Result<bool, String> {
        if self == Speech::Imap {
            say(line, "a STARTTLS\r\n")?;
            let says = self.hear(line, "a")?;
            return Ok(self.is_good(&says, "", "a"));
        }
        say(line, "EHLO [127.0.0.1]\r\n")?;
        let says = self.hear(line, "")?;
        if !self.is_good(&says, "250", "") {
            return Err(refusal(&says));
        }
        if !says.iter().any(|l| l.get(4..).is_some_and(|word| word.eq_ignore_ascii_case("STARTTLS"))) {
            return Ok(false);
        }
        say(line, "STARTTLS\r\n")?;
        let says = self.hear(line, "")?;
        if self.is_good(&says, "220", "") { Ok(true) } else { Err(refusal(&says)) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_servers_say() {
        let smtp = |t: &str| Speech::Smtp.hear(&mut t.as_bytes(), "").unwrap();
        assert!(Speech::Smtp.is_good(&smtp("220-mail\r\n220 ready\r\n250 no\r\n"), "220", ""));
        assert_eq!(smtp("220-mail\r\n220 ready\r\n250 no\r\n").len(), 2);
        assert!(Speech::Smtp.is_good(&smtp("220\r\n"), "220", "") && !Speech::Smtp.is_good(&smtp("554 go away\r\n"), "220", "") && !Speech::Smtp.is_good(&smtp("2200\r\n"), "220", ""));
        // Something else that talks there.
        assert_eq!(smtp("SSH-2.0-x\r\nmore").len(), 1);
        assert!(!Speech::Smtp.is_good(&smtp("é-é-\r\n"), "220", "") && Speech::Smtp.hear(&mut "".as_bytes(), "").is_err());
        let imap = |t: &str, mark| Speech::Imap.is_good(&Speech::Imap.hear(&mut t.as_bytes(), mark).unwrap(), "", mark);
        assert!(imap("* OK [CAPABILITY IMAP4rev1] hello\r\n", "*") && imap("* preauth x\r\n", "*") && !imap("* BYE full\r\n", "*"));
        assert!(imap("* CAPABILITY x\r\na OK go\r\n", "a") && !imap("a NO\r\n", "a") && !imap("a BAD what\r\n", "a"));
    }

    #[test]
    fn says_what_is_missing() {
        let closed = |why: &str| Err(Fault::Closed(why.into()));
        let one = |port, found| Knock { port, found, cert: None, after: None };
        let read = |a: Found, b: Found| (Part::Read, vec![one(993, a), one(143, b)]);
        let receive = |a: Found| (Part::Receive, vec![one(25, a)]);
        // One open door is enough, and the slowest counts.
        let seen = sum_up(vec![receive(Ok(90)), read(Ok(40), closed("x"))]);
        assert_eq!((seen.ms, seen.cert, seen.why), (90, None, None));
        let why = |all: Vec<(Part, Vec<Knock>)>| sum_up(all).why.unwrap();
        assert_eq!(why(vec![receive(Ok(9)), read(Ok(9), Err(Fault::Wrong("no".into())))]), "Reading (port 143): no");
        assert_eq!(why(vec![receive(closed("late")), read(closed(web::REFUSED), closed(web::REFUSED))]), "Receiving (port 25): late. Reading (ports 993 and 143): Nothing listens there");
        assert_eq!(why(vec![receive(closed("late")), read(closed("late"), closed("late"))]), "late");
        assert_eq!(why(vec![receive(closed(web::REFUSED))]), "It is there, but no mail server listens");
        // The clock is nobody's fault but ours, and hides none of theirs.
        let clock = || Err(Fault::Clock);
        assert!(sum_up(vec![receive(Ok(9)), read(clock(), closed("late"))]).is_clock() && sum_up(vec![read(clock(), clock())]).is_clock());
        assert_eq!(why(vec![receive(closed("late")), read(clock(), clock())]), "Receiving (port 25): late");
        assert_eq!(why(vec![read(clock(), Err(Fault::Wrong("no".into())))]), "Reading (port 143): no");
        // The certificate that ends first, unless one is wrong.
        let cert = |end, why: Option<&str>| Some(Cert { end, why: why.map(Into::into), ..Cert::default() });
        let with = |all: Vec<Option<Cert>>| sum_up(vec![(Part::Read, all.into_iter().map(|cert| Knock { port: 1, found: Ok(1), cert, after: None }).collect())]).cert.map(|c| c.end);
        assert_eq!((with(vec![cert(9, None), cert(7, None), None]), with(vec![cert(7, None), cert(9, Some("old"))])), (Some(7), Some(9)));
    }
}

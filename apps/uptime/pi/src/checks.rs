//! What is watched, and what was seen of it. Never more than a little for each.

use crate::tls::{CLOCK, Cert};
use crate::web::Url;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::VecDeque;

/// The last answers, one by one.
const BEATS: usize = 60;
/// Sums of an hour for a week, and of a day for a year.
const HOURS: usize = 7 * 24;
const DAYS: usize = 365;
const FALLS: usize = 30;
/// After a first failure it looks again this soon, in seconds.
const AGAIN: u32 = 20;

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Web,
    Port,
    Ping,
    Mail,
}
impl Kind {
    /// An answer that took longer than this many milliseconds is slow, or very slow.
    pub fn levels(self) -> [u32; 2] {
        match self {
            // What web.dev calls good and poor for the time until a page begins to come. A mail server has as much to do.
            Kind::Web | Kind::Mail => [800, 1800],
            // Only one way there and back.
            Kind::Port | Kind::Ping => [100, 300],
        }
    }
}

/// What a mail server does.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    /// Takes mail from other servers.
    Receive,
    /// Takes mail from the apps of its people.
    Send,
    /// Shows them what came.
    Read,
}

fn two() -> u8 {
    2
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Check {
    /// 0 for one that is new.
    #[serde(default)]
    pub id: u32,
    pub name: String,
    pub kind: Kind,
    /// An address with http, a name with a port, or only a name.
    pub target: String,
    /// In seconds.
    pub every: u32,
    /// So many failures in a row, and it counts as down.
    #[serde(default = "two")]
    pub tries: u8,
    /// The only right answer. 0 for each from 200 to 299, wherever it sends us on to.
    #[serde(default)]
    pub status: u16,
    /// What the page has to contain.
    #[serde(default)]
    pub word: String,
    /// Takes every certificate, such as one that somebody made at home.
    #[serde(default)]
    pub loose: bool,
    /// What a mail server has to do.
    #[serde(default)]
    pub mail: Vec<Part>,
    #[serde(default)]
    pub paused: bool,
    /// Where its messages go. None for where all others go, and empty for nowhere.
    #[serde(default)]
    pub tell: Option<String>,
}

/// `name:port`, also with an address such as `[::1]:80`.
pub fn split_port(target: &str) -> Option<(&str, u16)> {
    let (host, port) = target.rsplit_once(':')?;
    let host = host.strip_prefix('[').map_or(Some(host), |h| h.strip_suffix(']'))?;
    port.parse().ok().filter(|p| *p > 0).map(|p| (host, p))
}
pub fn is_host(host: &str) -> bool {
    !host.is_empty() && host.len() <= 253 && !host.starts_with('-') && (host.parse::<std::net::IpAddr>().is_ok() || host.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b)))
}

impl Check {
    /// Puts it in order, or says what is wrong with it.
    pub fn tidy(mut self) -> Result<Self, String> {
        self.name = self.name.split_whitespace().collect::<Vec<_>>().join(" ");
        self.target = self.target.trim().into();
        if self.name.is_empty() || self.name.chars().count() > 60 || self.name.chars().any(char::is_control) {
            return Err("Give it a name of up to 60 letters".into());
        }
        if self.target.len() > 1000 {
            return Err("This address is too long".into());
        }
        match self.kind {
            Kind::Web => drop(Url::parse(&self.target)?),
            Kind::Port => {
                let (host, _) = split_port(&self.target).ok_or("Write the name and the port, such as nas.local:445")?;
                if !is_host(host) {
                    return Err(format!("“{host}” is no name of a device"));
                }
            }
            Kind::Ping if !is_host(&self.target) => return Err("Write only the name or the address of the device, such as 192.168.1.1".into()),
            Kind::Mail if !is_host(&self.target) => return Err("Write only the name of the mail server, such as mail.example.org".into()),
            Kind::Mail if self.mail.is_empty() => return Err("Choose at least one thing that the mail server does".into()),
            Kind::Mail | Kind::Ping => {}
        }
        if self.kind != Kind::Web {
            (self.status, self.word) = (0, String::new());
            self.loose &= self.kind == Kind::Mail;
        }
        if self.kind != Kind::Mail {
            self.mail.clear();
        }
        self.mail.sort_unstable();
        self.mail.dedup();
        if self.status != 0 && !(100..=599).contains(&self.status) {
            return Err("A status is a number from 100 to 599".into());
        }
        if self.word.len() > 200 {
            return Err("What the page has to contain may have up to 200 letters".into());
        }
        if !(20..=86_400).contains(&self.every) {
            return Err("It can look every 20 seconds, once a day, or anything in between".into());
        }
        if let Some(to) = &mut self.tell {
            *to = to.trim().into();
            if to.len() > 1000 {
                return Err("The address for its messages is too long".into());
            }
            if !to.is_empty() {
                Url::parse(to).map_err(|e| format!("The address for its messages is not right. {e}"))?;
            }
        }
        self.tries = self.tries.clamp(1, 10);
        Ok(self)
    }
    /// Is what we saw of the other one still true for this one?
    pub fn asks_the_same(&self, other: &Check) -> bool {
        self.kind == other.kind && self.target == other.target
    }
}

#[derive(Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    #[default]
    New,
    Up,
    /// It failed, but not often enough yet.
    Shaky,
    Down,
}

/// How it answered: after so many milliseconds, or why not.
#[derive(Default)]
pub struct Seen {
    pub ms: u32,
    pub why: Option<String>,
    pub cert: Option<Cert>,
    /// The clock of this device is behind this moment, in seconds since 1970.
    pub after: Option<u64>,
}
impl Seen {
    /// Only the clock was in the way, so it says nothing about the service.
    pub fn is_clock(&self) -> bool {
        self.why.as_deref() == Some(CLOCK)
    }
}

/// An hour or a day: its number since 1970, how many answers were right, how many there were, and their time together.
#[derive(Clone, Copy, Serialize, Deserialize)]
struct Span(u32, u32, u32, u32);

/// From when to when it was down, in milliseconds, and why.
#[derive(Clone, Serialize, Deserialize)]
struct Fall(u64, Option<u64>, String);

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct History {
    pub state: State,
    /// When this state began, in milliseconds.
    pub since: u64,
    fails: u8,
    /// Milliseconds since 1970, and how long the answer took. -1 if there was none.
    beats: VecDeque<(u64, i32)>,
    why: Option<String>,
    /// When the certificate ends, in seconds since 1970.
    pub cert: Option<u64>,
    /// All that is known of it. The first version kept only its end.
    paper: Option<Cert>,
    /// The end of the certificate that somebody was warned of.
    pub warned: u64,
    /// The clock was in the way the last time. What is known is from before.
    #[serde(skip)]
    pub clock: bool,
    hours: VecDeque<Span>,
    days: VecDeque<Span>,
    falls: VecDeque<Fall>,
}

/// How it did in some days.
pub struct Did {
    pub right: u32,
    pub all: u32,
    /// The time of the right answers together.
    pub ms: u64,
    pub falls: usize,
    /// For how long it was down.
    pub down: u64,
    /// It was down at the end, and is so until now.
    pub still: bool,
}
impl Did {
    pub fn part(&self) -> Option<f64> {
        (self.all > 0).then(|| f64::from(self.right) / f64::from(self.all))
    }
}

/// What somebody should hear of.
pub enum News {
    Down(String),
    /// After so many milliseconds.
    Up(u64),
}

fn push<T>(to: &mut VecDeque<T>, what: T, most: usize) {
    while to.len() >= most {
        to.pop_front();
    }
    to.push_back(what);
}
fn count(to: &mut VecDeque<Span>, number: u32, seen: &Seen, most: usize) {
    if to.back().is_none_or(|s| s.0 != number) {
        push(to, Span(number, 0, 0, 0), most);
    }
    if let Some(span) = to.back_mut() {
        span.2 += 1;
        if seen.why.is_none() {
            span.1 += 1;
            span.3 = span.3.saturating_add(seen.ms);
        }
    }
}

impl History {
    /// `day` is the number of the day where the device is.
    pub fn add(&mut self, at: u64, day: u32, tries: u8, seen: Seen) -> Option<News> {
        self.clock = false;
        push(&mut self.beats, (at, if seen.why.is_none() { seen.ms.min(i32::MAX as u32) as i32 } else { -1 }), BEATS);
        count(&mut self.hours, (at / 3_600_000) as u32, &seen, HOURS);
        count(&mut self.days, day, &seen, DAYS);
        if let Some(cert) = seen.cert {
            self.cert = Some(cert.end);
            self.paper = Some(cert);
        }
        self.why = seen.why;
        let before = self.state;
        let next = match &self.why {
            None => {
                self.fails = 0;
                State::Up
            }
            Some(_) => {
                self.fails = self.fails.saturating_add(1);
                if before == State::Down || self.fails >= tries { State::Down } else { State::Shaky }
            }
        };
        if next == before {
            return None;
        }
        // One lost answer does not end the time it was up.
        let began = self.since;
        if !matches!((before, next), (State::Up, State::Shaky) | (State::Shaky, State::Up)) || began == 0 {
            self.since = at;
        }
        self.state = next;
        match (before, next) {
            (_, State::Down) => {
                let why = self.why.clone().unwrap_or_default();
                push(&mut self.falls, Fall(at, None, why.clone()), FALLS);
                Some(News::Down(why))
            }
            (State::Down, State::Up) => {
                if let Some(fall) = self.falls.back_mut() {
                    fall.1 = Some(at);
                }
                Some(News::Up(at.saturating_sub(began)))
            }
            _ => None,
        }
    }

    /// How soon to look again.
    pub fn wait(&self, every: u32) -> u32 {
        if self.state == State::Shaky { every.min(AGAIN) } else { every }
    }

    /// The part of the answers that were right since this hour. None if there were none at all.
    pub fn part(&self, hours: u32, now: u64) -> Option<f64> {
        let from = ((now / 3_600_000) as u32).saturating_sub(hours - 1);
        share(self.hours.iter().filter(|s| s.0 >= from))
    }
    pub fn part_of_days(&self, days: u32, today: u32) -> Option<f64> {
        share(self.days.iter().filter(|s| s.0 > today.saturating_sub(days)))
    }
    /// From one day until before another one, and the same in milliseconds.
    pub fn did(&self, days: (u32, u32), (from, to): (u64, u64)) -> Did {
        let mut did = Did { right: 0, all: 0, ms: 0, falls: 0, down: 0, still: false };
        for Span(_, right, all, ms) in self.days.iter().filter(|s| (days.0..days.1).contains(&s.0)) {
            (did.right, did.all, did.ms) = (did.right + right, did.all + all, did.ms + u64::from(*ms));
        }
        for Fall(begin, end, _) in self.falls.iter().filter(|f| f.0 < to && f.1.is_none_or(|end| end > from)) {
            did.falls += 1;
            did.down += end.unwrap_or(to).min(to).saturating_sub(*begin.max(&from));
            did.still |= end.is_none();
        }
        did
    }
    pub fn brief(&self, now: u64, today: u32) -> Value {
        json!({ "state": self.state, "since": self.since, "why": self.why, "clock": self.clock, "cert": self.cert, "beats": self.beats, "day": self.part(24, now), "week": self.part(168, now), "month": self.part_of_days(30, today) })
    }
    pub fn whole(&self, today: u32) -> Value {
        json!({ "hours": self.hours, "days": self.days, "falls": self.falls, "cert": self.paper, "today": today, "quarter": self.part_of_days(90, today) })
    }
}

fn share<'a>(spans: impl Iterator<Item = &'a Span>) -> Option<f64> {
    let (right, all) = spans.fold((0u64, 0u64), |(r, a), s| (r + u64::from(s.1), a + u64::from(s.2)));
    (all > 0).then_some(right as f64 / all as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(why: Option<&str>) -> Seen {
        Seen { ms: 40, why: why.map(Into::into), ..Seen::default() }
    }
    const HOUR: u64 = 3_600_000;

    #[test]
    fn counts_as_down_only_after_some_tries() {
        let mut h = History::default();
        assert!(h.add(HOUR, 1, 2, seen(None)).is_none() && h.state == State::Up);
        assert!(h.add(HOUR + 1, 1, 2, seen(Some("no"))).is_none() && h.state == State::Shaky && h.since == HOUR);
        assert_eq!((h.wait(300), h.wait(10)), (20, 10));
        // Back in time, so nobody hears of it and it was up all along.
        assert!(h.add(HOUR + 2, 1, 2, seen(None)).is_none() && h.since == HOUR);
        assert!(h.add(HOUR + 3, 1, 2, seen(Some("no"))).is_none());
        assert!(matches!(h.add(HOUR + 4, 1, 2, seen(Some("gone"))), Some(News::Down(why)) if why == "gone"));
        assert!(h.add(HOUR + 5, 1, 2, seen(Some("gone"))).is_none() && h.wait(300) == 300);
        assert!(matches!(h.add(HOUR + 9, 1, 2, seen(None)), Some(News::Up(5))));
        assert_eq!(h.falls.len(), 1);
        assert_eq!(h.falls[0].1, Some(HOUR + 9));
        let mut once = History::default();
        assert!(matches!(once.add(1, 1, 1, seen(Some("no"))), Some(News::Down(_))));
    }

    #[test]
    fn keeps_only_a_little() {
        let mut h = History::default();
        for n in 0..20_000u64 {
            h.add(n * HOUR / 2, (n / 48) as u32, 1, seen((n % 4 == 0).then_some("no")));
        }
        assert_eq!((h.beats.len(), h.hours.len(), h.days.len(), h.falls.len()), (BEATS, HOURS, DAYS, FALLS));
        assert_eq!(h.part(24, 19_999 * HOUR / 2), Some(0.75));
        assert!(serde_json::to_string(&h).unwrap().len() < 20_000);
        // What was not watched does not count.
        assert_eq!((h.part(24, 20_000 * HOUR), History::default().part(24, 0)), (None, None));
    }

    #[test]
    fn says_what_is_wrong() {
        let check = |kind, target: &str| Check { id: 0, name: " My  shop ".into(), kind, target: target.into(), every: 60, tries: 0, status: 0, word: String::new(), loose: false, mail: vec![Part::Read, Part::Send, Part::Read], paused: false, tell: None }.tidy();
        assert!(check(Kind::Web, "https://example.org/a?b=c").is_ok_and(|c| c.name == "My shop" && c.tries == 1));
        assert!(check(Kind::Port, "[::1]:22").is_ok() && check(Kind::Port, "nas.local:445").is_ok() && check(Kind::Ping, "192.168.1.1").is_ok());
        assert!(check(Kind::Mail, "mail.example.org").is_ok_and(|c| c.mail == [Part::Send, Part::Read]) && check(Kind::Ping, "x").is_ok_and(|c| c.mail.is_empty()));
        for (kind, bad) in [(Kind::Mail, "me@example.org"), (Kind::Mail, "mail.example.org:25"), (Kind::Web, "example.org"), (Kind::Web, "ftp://x"), (Kind::Port, "nas"), (Kind::Port, "nas:0"), (Kind::Port, "a b:1"), (Kind::Ping, "http://x"), (Kind::Ping, "-f"), (Kind::Ping, "")] {
            assert!(check(kind, bad).is_err(), "{bad}");
        }
    }
}

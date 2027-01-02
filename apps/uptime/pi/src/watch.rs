//! Who gets asked when, and what is kept on the card.

use crate::checks::{Check, History, News, Seen, State};
use crate::probe;
use crate::report::{self, Days, Every};
use crate::said::{self, Words};
use crate::tell::{self, Message, Post, Sort};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{BufReader, BufWriter, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const MOST: usize = 50;
/// Each one that waits for an answer needs a little memory.
const AT_ONCE: usize = 4;
/// A card does not like to be written to often. A change of a state gets there at once.
const KEEP: Duration = Duration::from_secs(1800);
/// 2026-12-01. A Pi has no clock of its own, so before it reached a time server it may think it is 1970.
const EARLIEST: u64 = 1_796_083_200_000;
/// How often to look again while the clock is in the way, in seconds.
const CLOCK: u32 = 60;
/// After a start the network may still be on its way.
const START: Duration = Duration::from_secs(120);
/// In milliseconds.
const DAY: u64 = 86_400_000;
/// Before a certificate ends, in seconds.
const WARN: u64 = 14 * 86_400;
/// Enough for https, also without the help of the compiler.
pub const STACK: usize = 512 * 1024;

/// What the user wants. It is a file of its own, so that it survives whatever happens to the other one.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Wishes {
    next: u32,
    /// Where messages go, if a service has no address of its own. Empty for nowhere.
    tell: String,
    /// Shows a page with the state of all of them to everybody in the network.
    page: bool,
    /// The one that the user has in Pi Remote. Messages and the page need it while no window is open. Empty for English.
    language: String,
    /// How often a report goes to where the messages go.
    report: Every,
    /// The last report went until before this day, so nobody gets one twice.
    reported: u32,
    checks: Vec<Check>,
}

struct Watched {
    history: History,
    due: Instant,
    busy: bool,
    /// When something about it changed last.
    turn: u64,
    /// Goes up when it asks something else, so that an old answer does not count.
    age: u32,
}

struct Now {
    wishes: Wishes,
    all: BTreeMap<u32, Watched>,
    turn: u64,
    running: usize,
    /// There is no way out of the device at the moment.
    offline: bool,
    had_way: bool,
    /// It is later than this for certain, in seconds since 1970. If the clock says otherwise, it is wrong.
    after: u64,
    wrong: bool,
    /// Who heard already that it is.
    told: BTreeSet<String>,
    unkept: bool,
}
impl Now {
    /// Compares the clock with what is certain.
    fn set_clock(&mut self) {
        let wrong = now_ms() / 1000 < self.after;
        if wrong == self.wrong {
            return;
        }
        (self.wrong, self.turn) = (wrong, self.turn + 1);
        if !wrong {
            self.told.clear();
            for one in self.all.values_mut().filter(|o| o.history.clock) {
                one.due = Instant::now();
            }
        }
    }
}

pub struct Watch {
    now: Mutex<Now>,
    /// For those who look.
    news: Condvar,
    /// For the one who asks.
    work: Condvar,
    data: PathBuf,
    begun: Instant,
    messages: Mutex<Sender<Post>>,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64)
}
/// By how many seconds the clock on the wall is ahead at this moment.
fn ahead(ms: u64) -> i64 {
    // SAFETY: both point to values of our own.
    unsafe {
        let mut parts: libc::tm = std::mem::zeroed();
        if libc::localtime_r(&((ms / 1000) as _), &mut parts).is_null() { 0 } else { parts.tm_gmtoff as i64 }
    }
}
/// The number of the day since 1970, by the clock on the wall.
pub fn day_of(ms: u64) -> u32 {
    ((ms as i64 / 1000 + ahead(ms)).max(0) / 86_400) as u32
}
/// The moment when this day begins.
pub fn start_of(day: u32) -> u64 {
    let there = u64::from(day) * DAY;
    // In the night of a change, the first guess may be on the other side of it.
    let guess = there.saturating_add_signed(-ahead(there) * 1000);
    there.saturating_add_signed(-ahead(guess) * 1000)
}
pub fn long(words: &Words, ms: u64) -> String {
    let some = |n: u64, what: &str| words.say(what, &[("n", &n.to_string())]);
    match ms / 1000 {
        s @ 0..=89 => some(s.max(1), if s > 1 { "{n} seconds" } else { "{n} second" }),
        s @ 90..=5399 => some((s + 30) / 60, "{n} minutes"),
        s @ 5400..=172_799 => some((s + 1800) / 3600, "{n} hours"),
        s => some((s + 43_200) / 86_400, "{n} days"),
    }
}

/// It arrives whole or not at all, and nobody else may read it.
fn put(file: &Path, what: &impl Serialize) -> Result<(), String> {
    let part = file.with_extension("part");
    let _ = fs::remove_file(&part);
    let write = || {
        let mut to = BufWriter::new(fs::File::options().write(true).create_new(true).mode(0o600).open(&part)?);
        serde_json::to_writer(&mut to, what)?;
        to.flush()?;
        to.get_ref().sync_data()?;
        fs::rename(&part, file)
    };
    write().map_err(|e: std::io::Error| format!("Can't save {}: {e}", file.display()))
}
/// What can't be read goes aside, so nothing gets lost and it still starts.
fn get<T: Default + for<'a> Deserialize<'a>>(file: &Path) -> Result<T, String> {
    let from = match fs::File::open(file) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(T::default()),
        Err(e) => return Err(format!("Can't read {}: {e}", file.display())),
    };
    serde_json::from_reader(BufReader::new(from)).or_else(|e| {
        eprintln!("{} can't be read ({e}), so it is kept beside the new one", file.display());
        fs::rename(file, file.with_extension("broken")).map_err(|e| format!("Can't put {} aside: {e}", file.display()))?;
        Ok(T::default())
    })
}

/// A name, how it is (None while it is paused), and the part of the last day that it was up.
pub type Line = (String, Option<State>, Option<f64>);

pub type Failure = (&'static str, String);
fn gone() -> Failure {
    ("missing", "Somebody removed it in the meantime".into())
}

impl Watch {
    pub fn open(data: &Path) -> Result<Self, String> {
        let mut wishes: Wishes = get(&data.join("checks.json"))?;
        let mut seen: BTreeMap<u32, History> = get(&data.join("history.json"))?;
        wishes.next = wishes.next.max(wishes.checks.iter().map(|c| c.id).max().unwrap_or(0) + 1);
        // Not all in the same moment.
        let begun = Instant::now();
        let all = wishes.checks.iter().enumerate().map(|(n, c)| (c.id, Watched { history: seen.remove(&c.id).unwrap_or_default(), due: begun + Duration::from_millis(300 * n as u64), busy: false, turn: 1, age: 0 })).collect();
        let (messages, from) = channel();
        std::thread::Builder::new().stack_size(STACK).spawn(move || tell::run(&from)).map_err(|e| e.to_string())?;
        let now = Now { wishes, all, turn: 1, running: 0, offline: false, had_way: false, after: EARLIEST / 1000, wrong: false, told: BTreeSet::new(), unkept: false };
        Ok(Watch { now: Mutex::new(now), news: Condvar::new(), work: Condvar::new(), data: data.into(), begun, messages: Mutex::new(messages) })
    }
    fn lock(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap()
    }
    pub fn count(&self) -> usize {
        self.lock().all.len()
    }

    // ---- asking

    pub fn run(self: &Arc<Self>) -> Result<(), String> {
        let mut kept = Instant::now();
        loop {
            // Before the clock is right, times would make no sense. After a few minutes there may be no time server at all.
            if now_ms() < EARLIEST && kept.elapsed() < Duration::from_secs(300) {
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            if kept.elapsed() > KEEP {
                self.keep_history();
                kept = Instant::now();
            }
            let has_way = probe::has_way_out();
            let mut guard = self.lock();
            let now = &mut *guard;
            now.had_way |= has_way;
            let offline = self.is_cut_off(now.had_way, has_way);
            if offline != now.offline {
                now.offline = offline;
                now.turn += 1;
                self.news.notify_all();
            }
            let turn = now.turn;
            now.set_clock();
            if now.turn != turn {
                self.news.notify_all();
            }
            let moment = Instant::now();
            let mut next = moment + Duration::from_secs(60);
            for check in now.wishes.checks.iter().filter(|c| !c.paused) {
                let Some(one) = now.all.get_mut(&check.id).filter(|o| !o.busy) else { continue };
                if one.due > moment {
                    next = next.min(one.due);
                    continue;
                }
                // Without a network of our own, nobody can say anything about the others.
                if offline && !probe::is_here(check) {
                    one.due = moment + Duration::from_secs(10);
                    next = next.min(one.due);
                    continue;
                }
                if now.running >= AT_ONCE {
                    break; // whoever is done wakes us
                }
                let (me, mine, age) = (Arc::clone(self), check.clone(), one.age);
                let run = std::thread::Builder::new().stack_size(STACK).spawn(move || {
                    let seen = probe::look(&mine);
                    me.add(&mine, age, seen);
                });
                match run {
                    Ok(_) => (one.busy, now.running) = (true, now.running + 1),
                    Err(e) => {
                        eprintln!("No room to look: {e}");
                        one.due = moment + Duration::from_secs(30);
                    }
                }
            }
            let wait = next.saturating_duration_since(Instant::now());
            drop(self.work.wait_timeout(guard, wait.max(Duration::from_millis(20))));
            self.report_if_due();
        }
    }

    /// If it never had a way out, it may be in a network without one. Then what does not answer there is down.
    fn is_cut_off(&self, had_way: bool, has_way: bool) -> bool {
        !has_way && (had_way || self.begun.elapsed() < START)
    }

    fn add(&self, check: &Check, age: u32, seen: Seen) {
        let at = now_ms();
        // The way out may have gone while it asked.
        let has_way = seen.why.is_none() || probe::is_here(check) || probe::has_way_out();
        let mut now = self.lock();
        let lost = self.is_cut_off(now.had_way, has_way);
        now.running -= 1;
        now.turn += 1;
        now.after = now.after.max(seen.after.unwrap_or(0));
        now.set_clock();
        let mut clock = None;
        let (turn, to) = (now.turn, check.tell.as_ref().unwrap_or(&now.wishes.tell).clone());
        let mut news = None;
        let mut warn = None;
        if let Some(one) = now.all.get_mut(&check.id) {
            one.busy = false;
            one.turn = turn;
            if one.age == age && seen.is_clock() {
                // Nobody can say anything about the service, so what was known stays.
                one.history.clock = true;
                one.due = Instant::now() + Duration::from_secs(u64::from(check.every.min(CLOCK)));
                if !to.is_empty() && now.told.insert(to.clone()) {
                    clock = Some((now.after * 1000).saturating_sub(at));
                }
            } else if one.age == age && !lost {
                news = one.history.add(at, day_of(at), check.tries, seen);
                one.due = Instant::now() + Duration::from_secs(u64::from(one.history.wait(check.every)));
                if let Some(end) = one.history.cert.filter(|e| *e != one.history.warned && *e < at / 1000 + WARN && one.history.state == State::Up) {
                    one.history.warned = end;
                    warn = Some((end * 1000).saturating_sub(at));
                }
            }
            now.unkept = true;
        }
        let language = now.wishes.language.clone();
        drop(now);
        self.news.notify_all();
        self.work.notify_all();
        let words = || Words::of(&language);
        let name = ("name", &*check.name);
        if let Some(behind) = clock {
            let words = words();
            self.tell(&to, words.say("The clock of your Pi is wrong\nIt is at least {long} behind, so some certificates can't be checked. To set it right, run this on the Pi: {command}", &[("long", &long(&words, behind)), ("command", "sudo timedatectl set-ntp true")]), Sort::Bad);
        }
        if let Some(left) = warn {
            let words = words();
            self.tell(&to, words.say("The certificate of {name} ends in {long}", &[name, ("long", &long(&words, left))]), Sort::Bad);
        }
        match news {
            Some(News::Down(why)) => {
                let words = words();
                self.tell(&to, words.say("{name} is down\n{why}", &[name, ("why", &words.why(&why))]), Sort::Bad);
            }
            Some(News::Up(after)) => {
                let words = words();
                self.tell(&to, words.say("{name} is up again\nIt was down for {long}", &[name, ("long", &long(&words, after))]), Sort::Good);
            }
            None => return,
        }
        self.keep_history();
    }
    fn tell(&self, to: &str, text: String, sort: Sort) {
        if !to.is_empty() {
            let _ = self.messages.lock().unwrap().send(Post::Message(Message { to: to.into(), text, sort }));
        }
    }

    /// Sends the report if its time has come. One that it slept through goes out late, but only the last one.
    fn report_if_due(&self) {
        let at = now_ms();
        let mut now = self.lock();
        let Some((from, end)) = now.wishes.report.last(at).filter(|d| d.1 != now.wishes.reported) else { return };
        // Without a right clock it is the wrong day, and without a network it can wait.
        if at < EARLIEST || now.wrong || now.offline {
            return;
        }
        // The clock may have been ahead. Then that time was told already.
        let late = now.wishes.reported > end;
        now.wishes.reported = end;
        if let Err(e) = put(&self.data.join("checks.json"), &now.wishes) {
            eprintln!("{e}");
        }
        if late {
            return;
        }
        let all = Self::reports(&now, (from, end), at);
        drop(now);
        for (to, text) in all {
            self.tell(&to, text, Sort::Report);
        }
    }
    /// Each address hears of the services whose messages go there.
    fn reports(now: &Now, days: Days, at: u64) -> Vec<(String, String)> {
        let mut places: BTreeMap<&str, Vec<(&Check, &History)>> = BTreeMap::new();
        for check in &now.wishes.checks {
            let to = check.tell.as_ref().unwrap_or(&now.wishes.tell);
            if let Some(one) = now.all.get(&check.id).filter(|_| !to.is_empty()) {
                places.entry(to).or_default().push((check, &one.history));
            }
        }
        let words = Words::of(&now.wishes.language);
        places.into_iter().filter_map(|(to, all)| Some((to.to_string(), report::write(&words, &all, days, at)?))).collect()
    }

    pub fn keep_history(&self) {
        let mut now = self.lock();
        if !now.unkept {
            return;
        }
        let all: BTreeMap<u32, &History> = now.all.iter().map(|(id, o)| (*id, &o.history)).collect();
        match put(&self.data.join("history.json"), &all) {
            Ok(()) => now.unkept = false,
            Err(e) => eprintln!("{e}"),
        }
    }

    /// What somebody saw who asked beside the others.
    pub fn learn(&self, after: Option<u64>) {
        let mut now = self.lock();
        now.after = now.after.max(after.unwrap_or(0));
        now.set_clock();
        self.news.notify_all();
    }

    pub fn language(&self) -> String {
        self.lock().wishes.language.clone()
    }
    /// A window says its language with each question, so this keeps only a new one.
    pub fn speak(&self, language: &str) {
        let old = self.language();
        if said::knows(language) && language != if old.is_empty() { "en" } else { &old } {
            let kept = self.change(|w| { w.language = language.into(); Ok(()) }).map(drop);
            if let Err((_, e)) = kept {
                eprintln!("{e}");
            }
        }
    }

    // ---- what the window wants

    /// Changes what is wanted, once it is on the card.
    fn change<T>(&self, how: impl FnOnce(&mut Wishes) -> Result<T, Failure>) -> Result<(T, MutexGuard<'_, Now>), Failure> {
        let mut now = self.lock();
        let mut wishes = now.wishes.clone();
        let done = how(&mut wishes)?;
        put(&self.data.join("checks.json"), &wishes).map_err(|e| ("other", e))?;
        let places = wishes.checks.iter().filter_map(|c| c.tell.clone()).chain([wishes.tell.clone()]).collect();
        let _ = self.messages.lock().unwrap().send(Post::Places(places));
        now.wishes = wishes;
        now.turn += 1;
        self.news.notify_all();
        self.work.notify_all();
        Ok((done, now))
    }

    pub fn save(&self, check: Check) -> Result<Value, Failure> {
        let check = check.tidy().map_err(|e| ("invalid", e))?;
        let ((id, same), mut now) = self.change(|w| {
            if check.id == 0 {
                if w.checks.len() >= MOST {
                    return Err(("invalid", format!("It can watch up to {MOST} services")));
                }
                let id = w.next;
                w.next += 1;
                w.checks.push(Check { id, ..check });
                return Ok((id, false));
            }
            let old = w.checks.iter_mut().find(|c| c.id == check.id).ok_or_else(gone)?;
            let same = old.asks_the_same(&check);
            *old = check;
            Ok((old.id, same))
        })?;
        let turn = now.turn;
        let one = now.all.entry(id).or_insert_with(|| Watched { history: History::default(), due: Instant::now(), busy: false, turn, age: 0 });
        (one.due, one.turn, one.age) = (Instant::now(), turn, one.age + 1);
        if !same {
            one.history = History::default();
        }
        now.unkept = true;
        Ok(json!({ "id": id }))
    }
    pub fn remove(&self, id: u32) -> Result<Value, Failure> {
        let ((), mut now) = self.change(|w| {
            let before = w.checks.len();
            w.checks.retain(|c| c.id != id);
            if w.checks.len() < before { Ok(()) } else { Err(gone()) }
        })?;
        now.all.remove(&id);
        now.unkept = true;
        Ok(Value::Null)
    }
    pub fn pause(&self, id: u32, paused: bool) -> Result<Value, Failure> {
        let ((), mut now) = self.change(|w| w.checks.iter_mut().find(|c| c.id == id).map(|c| c.paused = paused).ok_or_else(gone))?;
        let turn = now.turn;
        if let Some(one) = now.all.get_mut(&id) {
            // What was on its way counts no more.
            (one.due, one.turn, one.age) = (Instant::now(), turn, one.age + 1);
        }
        Ok(Value::Null)
    }
    /// Looks at one of them now, or at all.
    pub fn hurry(&self, id: Option<u32>) -> Value {
        let mut now = self.lock();
        for (_, one) in now.all.iter_mut().filter(|(n, _)| id.is_none_or(|id| id == **n)) {
            one.due = Instant::now();
        }
        self.work.notify_all();
        Value::Null
    }
    pub fn tell_to(&self, to: &str) -> Result<Value, Failure> {
        let to = to.trim();
        if !to.is_empty() {
            crate::web::Url::parse(to).map_err(|e| ("invalid", e))?;
        }
        self.change(|w| { w.tell = to.into(); Ok(()) }).map(|_| Value::Null)
    }
    /// The next one is the first. What is over already does not count.
    pub fn report_every(&self, every: Every) -> Result<Value, Failure> {
        let reported = every.last(now_ms()).map_or(0, |d| d.1);
        self.change(|w| { (w.report, w.reported) = (every, reported); Ok(()) }).map(|_| Value::Null)
    }
    /// Sends one about the time until now, and says if it arrived.
    pub fn report_now(&self, every: Every) -> Result<Value, Failure> {
        let at = now_ms();
        let all = Self::reports(&self.lock(), every.until(at), at);
        if all.is_empty() {
            return Err(("other", "There is nothing to report yet".into()));
        }
        for (to, text) in all {
            tell::send(&Message { to, text, sort: Sort::Report }).map_err(|e| ("other", e))?;
        }
        Ok(Value::Null)
    }
    pub fn show_page(&self, on: bool) -> Result<Value, Failure> {
        self.change(|w| { w.page = on; Ok(()) }).map(|_| Value::Null)
    }

    /// All that changed after `turn`. `order` names those that are still there.
    fn say(now: &Now, turn: u64) -> Value {
        let (at, today) = (now_ms(), day_of(now_ms()));
        let news: Vec<Value> = now.wishes.checks.iter().filter_map(|c| {
            let one = now.all.get(&c.id).filter(|o| o.turn > turn)?;
            let mut all = json!(c);
            if let (Value::Object(all), Value::Object(more)) = (&mut all, one.history.brief(at, today)) {
                all.extend(more);
                all.insert("levels".into(), json!(c.kind.levels()));
            }
            Some(all)
        }).collect();
        json!({ "now": at, "offline": now.offline, "clock": now.wrong, "tell": now.wishes.tell, "page": now.wishes.page, "report": now.wishes.report, "order": now.wishes.checks.iter().map(|c| c.id).collect::<Vec<_>>(), "new": news })
    }
    pub fn state(&self) -> (u64, Value) {
        let now = self.lock();
        (now.turn, Self::say(&now, 0))
    }
    /// Waits for a change after `turn`. None if nothing happened for so long.
    pub fn wait(&self, turn: u64, time: Duration) -> Option<(u64, Value)> {
        let (now, over) = self.news.wait_timeout_while(self.lock(), time, |n| n.turn == turn).unwrap();
        (!over.timed_out()).then(|| (now.turn, Self::say(&now, turn)))
    }
    pub fn one(&self, id: u32) -> Result<Value, Failure> {
        self.lock().all.get(&id).map(|o| o.history.whole(day_of(now_ms()))).ok_or_else(gone)
    }

    /// For the page. None if nobody wants it.
    pub fn lines(&self) -> Option<Vec<Line>> {
        let now = self.lock();
        now.wishes.page.then(|| now.wishes.checks.iter().filter_map(|c| {
            let h = &now.all.get(&c.id)?.history;
            Some((c.name.clone(), (!c.paused).then_some(if h.clock { State::New } else { h.state }), h.part(24, now_ms())))
        }).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_how_long() {
        let long = |ms| super::long(&Words::of(""), ms);
        assert_eq!((long(0), long(1000), long(65_000), long(95_000), long(7_200_000), long(200_000_000)), ("1 second".into(), "1 second".into(), "65 seconds".into(), "2 minutes".into(), "2 hours".into(), "2 days".into()));
    }
}

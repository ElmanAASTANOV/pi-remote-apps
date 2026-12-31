//! What was caught. It is only in memory, and never more than a little.

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Requests that are kept, and how much they may take together.
const MOST: usize = 100;
const MOST_BYTES: usize = 2 * 1024 * 1024;
/// A longer body is cut.
pub const MOST_BODY: usize = 256 * 1024;
/// More in a minute get no answer but "too many".
const IN_A_MINUTE: usize = 120;

#[derive(Clone, Serialize)]
pub struct Request {
    pub id: u64,
    /// In milliseconds since 1970.
    pub at: u64,
    pub method: String,
    /// What came after the secret part of the address.
    pub path: String,
    pub from: String,
    pub headers: Vec<(String, String)>,
    #[serde(skip)]
    pub body: Vec<u8>,
    /// How long the body was, before it was cut.
    pub bytes: usize,
    /// What it got as an answer.
    pub status: u16,
}

impl Request {
    fn weight(&self) -> usize {
        200 + self.path.len() + self.body.len() + self.headers.iter().map(|(n, v)| n.len() + v.len() + 48).sum::<usize>()
    }
    /// For the list.
    fn brief(&self) -> Value {
        let kind = self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case("content-type")).map(|(_, v)| v);
        json!({ "id": self.id, "at": self.at, "method": self.method, "path": self.path, "from": self.from, "bytes": self.bytes, "type": kind, "status": self.status })
    }
    /// All of it. A body that is no text goes as hex, and only its beginning.
    pub fn whole(&self) -> Value {
        let mut all = json!(self);
        let cut = self.bytes > self.body.len();
        // Cutting may have hit the middle of a letter.
        let text = match std::str::from_utf8(&self.body) {
            Ok(t) => Some(t),
            Err(e) if cut && e.error_len().is_none() => std::str::from_utf8(&self.body[..e.valid_up_to()]).ok(),
            Err(_) => None,
        };
        all["cut"] = json!(cut);
        all["text"] = json!(text);
        all["hex"] = if text.is_none() { json!(self.body.iter().take(1024).map(|b| format!("{b:02x}")).collect::<String>()) } else { Value::Null };
        all
    }
}

struct Now {
    all: VecDeque<Request>,
    weight: usize,
    next: u64,
    /// Goes up with each change, for those who wait for one.
    turn: u64,
    /// When the last ones came.
    times: VecDeque<Instant>,
    refused: u64,
    /// The part of the address that nobody can guess.
    secret: String,
    status: u16,
}

pub struct Caught {
    now: Mutex<Now>,
    news: Condvar,
    file: PathBuf,
    until: u64,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64)
}

fn new_secret() -> Result<String, String> {
    let mut some = [0; 12];
    fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut some)).map_err(|e| format!("Can't make an address: {e}"))?;
    Ok(some.iter().map(|b| format!("{b:02x}")).collect())
}

fn is_secret(text: &str) -> bool {
    text.len() == 24 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

fn keep(file: &Path, secret: &str) -> Result<(), String> {
    let part = file.with_extension("part");
    let _ = fs::remove_file(&part);
    let write = || {
        fs::File::options().write(true).create_new(true).mode(0o600).open(&part)?.write_all(secret.as_bytes())?;
        fs::rename(&part, file)
    };
    write().map_err(|e: std::io::Error| format!("Can't keep the address: {e}"))
}

impl Caught {
    /// The address stays the same the next time, since the user told it to others.
    pub fn new(data: &Path, life: Duration) -> Result<Self, String> {
        let file = data.join("address");
        let secret = match fs::read_to_string(&file).ok().filter(|s| is_secret(s)) {
            Some(old) => old,
            None => {
                let new = new_secret()?;
                keep(&file, &new)?;
                new
            }
        };
        let now = Now { all: VecDeque::new(), weight: 0, next: 1, turn: 0, times: VecDeque::new(), refused: 0, secret, status: 200 };
        Ok(Caught { now: Mutex::new(now), news: Condvar::new(), file, until: now_ms() + life.as_millis() as u64 })
    }

    fn lock(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap()
    }

    /// The rest of the path if it begins with the secret part.
    pub fn is_mine(&self, path: &str) -> Option<String> {
        let now = self.lock();
        let rest = path.strip_prefix('/')?.strip_prefix(now.secret.as_str())?;
        (rest.is_empty() || rest.starts_with(['/', '?'])).then(|| if rest.is_empty() { "/".into() } else { rest.to_string() })
    }

    /// False if too many came in the last minute.
    pub fn has_room(&self) -> bool {
        let mut now = self.lock();
        while now.times.front().is_some_and(|t| t.elapsed() > Duration::from_secs(60)) {
            now.times.pop_front();
        }
        if now.times.len() >= IN_A_MINUTE {
            now.refused += 1;
            return false;
        }
        now.times.push_back(Instant::now());
        true
    }

    /// Keeps a request and gives the status for its answer.
    pub fn add(&self, mut request: Request) -> u16 {
        let mut now = self.lock();
        (request.id, request.status) = (now.next, now.status);
        now.next += 1;
        request.body.shrink_to_fit();
        now.weight += request.weight();
        now.all.push_back(request);
        while now.all.len() > MOST || now.weight > MOST_BYTES {
            let Some(old) = now.all.pop_front() else { break };
            now.weight -= old.weight();
        }
        let status = now.status;
        self.changed(now);
        status
    }

    fn changed(&self, mut now: MutexGuard<'_, Now>) {
        now.turn += 1;
        drop(now);
        self.news.notify_all();
    }

    pub fn one(&self, id: u64) -> Option<Request> {
        self.lock().all.iter().find(|r| r.id == id).cloned()
    }

    /// How it is now, with the requests after `after`.
    fn say(&self, now: &Now, after: u64) -> Value {
        let news: Vec<Value> = now.all.iter().filter(|r| r.id > after).map(Request::brief).collect();
        json!({ "secret": now.secret, "status": now.status, "until": self.until, "refused": now.refused, "first": now.all.front().map(|r| r.id), "last": now.next - 1, "new": news })
    }
    pub fn state(&self, after: u64) -> Value {
        self.say(&self.lock(), after)
    }
    /// Waits for a change after `turn`. None if nothing happened for so long.
    pub fn wait(&self, turn: u64, after: u64, time: Duration) -> Option<(u64, Value)> {
        let (now, over) = self.news.wait_timeout_while(self.lock(), time, |n| n.turn == turn).unwrap();
        (!over.timed_out()).then(|| (now.turn, self.say(&now, after)))
    }
    pub fn turn(&self) -> u64 {
        self.lock().turn
    }

    pub fn answer_with(&self, status: u16) {
        let mut now = self.lock();
        now.status = status;
        self.changed(now);
    }
    pub fn clear(&self) {
        let mut now = self.lock();
        (now.all, now.weight, now.refused) = (VecDeque::new(), 0, 0);
        self.changed(now);
    }
    /// Whoever has the old address can send no more.
    pub fn renew(&self) -> Result<(), String> {
        let new = new_secret()?;
        keep(&self.file, &new)?;
        let mut now = self.lock();
        now.secret = new;
        self.changed(now);
        Ok(())
    }
}

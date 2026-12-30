//! The newest requests and the copy that got each one, for somebody who watches. While nobody does, Flue keeps none.

use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MOST: usize = 60;
const LONGEST: usize = 120;
/// The start of a path is enough to know it.
pub fn short(path: &str) -> String {
    path.chars().take(LONGEST).collect()
}

/// Whoever watches asks at least every 30 seconds.
const PATIENCE: u64 = 40;

pub struct One {
    /// The site, or the port with a colon in front.
    pub at: String,
    pub method: String,
    /// Without what comes after the ?, which may be secret.
    pub path: String,
    /// None if Flue answered by itself.
    pub to: Option<String>,
    pub status: u16,
    pub took: Duration,
}

/// Its number, its time in milliseconds since 1970, and the request.
type Kept = (u64, u64, One);

pub struct Seen {
    started: Instant,
    /// When somebody last looked, in seconds since the start. 0 for never.
    looked: AtomicU64,
    /// How many there were, and the newest ones.
    list: Mutex<(u64, VecDeque<Kept>)>,
}

impl Seen {
    pub fn new() -> Seen {
        Seen { started: Instant::now(), looked: AtomicU64::new(0), list: Mutex::default() }
    }

    pub fn is_watched(&self) -> bool {
        let looked = self.looked.load(Relaxed);
        looked != 0 && self.started.elapsed().as_secs() + 1 < looked + PATIENCE
    }

    /// Only ask for this if somebody watches.
    pub fn add(&self, one: One) {
        let (n, list) = &mut *self.list.lock().unwrap();
        *n += 1;
        if list.len() == MOST {
            list.pop_front();
        }
        let time = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64);
        list.push_back((*n, time, one));
    }

    /// Those that came after number `told`, which then becomes the newest one.
    pub fn look(&self, told: &mut u64) -> Vec<Value> {
        let fresh = self.is_watched();
        self.looked.store(self.started.elapsed().as_secs() + 1, Relaxed);
        let (n, list) = &mut *self.list.lock().unwrap();
        if !fresh {
            list.clear(); // from the last time that somebody watched
        }
        let from = std::mem::replace(told, *n);
        list.iter().filter(|(n, ..)| *n > from).map(|(n, time, o)| json!({ "n": n, "time": time, "at": o.at, "method": o.method, "path": o.path, "to": o.to, "status": o.status, "millis": o.took.as_millis() as u64 })).collect()
    }
}

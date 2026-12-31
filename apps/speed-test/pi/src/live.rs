//! Tells the window how it goes while it measures, one line each time. It says at least twice a second that it is still
//! there, so the window knows at once when the connection is gone.

use serde_json::{Value, json};
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

static ON: AtomicBool = AtomicBool::new(false);
const STILL_HERE: Duration = Duration::from_millis(500);
/// A needle needs no more.
const EACH: Duration = Duration::from_millis(120);

/// The number tells this start from another one, which Pi Remote may do by itself after the connection broke.
pub fn begin() {
    ON.store(true, Ordering::Relaxed);
    say(&json!({ "id": std::process::id() }));
    std::thread::spawn(|| {
        // It stays open as long as somebody looks. What was to be read is gone with the program.
        let _ = std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink());
        std::process::exit(0);
    });
    std::thread::spawn(|| loop {
        std::thread::sleep(STILL_HERE);
        say(&json!({}));
    });
}

pub fn say(what: &Value) {
    if ON.load(Ordering::Relaxed) {
        let mut out = std::io::stdout().lock();
        if writeln!(out, "{}", json!({ "ok": what })).and_then(|()| out.flush()).is_err() {
            std::process::exit(1);
        }
    }
}

/// Says a speed now and then, however often it hears one.
pub struct Needle {
    step: &'static str,
    last: Instant,
}
impl Needle {
    pub fn new(step: &'static str) -> Self {
        say(&json!({ "step": step }));
        Needle { step, last: Instant::now() }
    }
    pub fn at(&mut self, speed: impl FnOnce() -> f64) {
        if self.last.elapsed() >= EACH {
            self.last = Instant::now();
            say(&json!({ "step": self.step, "speed": speed().round() }));
        }
    }
}

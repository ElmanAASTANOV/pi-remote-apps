//! The way between the Pi and the computer or phone of the user. The answer itself is what gets measured: it is as long as
//! an answer may be, and goes through the same ssh as everything in Pi Remote. The end of it says how fast the rest went.

use crate::here::{self, Busy};
use crate::tcp::{self, Line};
use serde_json::{Value, json};
use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Pi Remote takes answers of up to 2 MiB.
const MOST: usize = 2_000_000;
/// On a slow way, less has to do.
const LONGEST: Duration = Duration::from_secs(4);
/// If nothing more arrives for this long, all of it is there.
const QUIET: Duration = Duration::from_millis(120);
/// Whatever happens to the connection, the program ends.
const GIVE_UP: Duration = Duration::from_secs(15);
/// Less says nothing.
const LEAST: u64 = 60_000;

/// Letters that no program can pack well, since ssh packs what it sends.
pub struct Noise(pub u64);
impl Noise {
    pub fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    pub fn bytes(&mut self, to: &mut [u8]) {
        for eight in to.chunks_mut(8) {
            eight.copy_from_slice(&self.next().to_le_bytes()[..eight.len()]);
        }
    }
    fn letters(&mut self, to: &mut [u8]) {
        for eight in to.chunks_mut(8) {
            for (letter, byte) in eight.iter_mut().zip(self.next().to_le_bytes()) {
                *letter = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[usize::from(byte & 63)];
            }
        }
    }
}

/// What came from watching the connections. The one of ssh is the one that carried the most.
struct Seen {
    before: Vec<Line>,
    /// When, which connection, and how many bytes had arrived there since the start.
    marks: Vec<(Instant, [u8; 48], u64)>,
}
impl Seen {
    fn look(&mut self) -> Option<Line> {
        let now = Instant::now();
        let since = |l: &Line| l.acked - self.before.iter().find(|b| b.id == l.id).map_or(l.acked, |b| b.acked.min(l.acked));
        let line = tcp::all().into_iter().filter(|l| since(l) > 0).max_by_key(since)?;
        let bytes = since(&line);
        if self.marks.last().is_none_or(|(_, id, before)| *id != line.id || *before != bytes) {
            self.marks.push((now, line.id, bytes));
        }
        Some(line)
    }
    /// Bytes and seconds, without the first moment, in which nothing had arrived yet.
    fn speed(&self) -> Option<(u64, f64)> {
        let (end, id, all) = self.marks.last()?;
        let (begun, _, first) = self.marks.iter().find(|m| m.1 == *id)?;
        let (bytes, seconds) = (all.checked_sub(*first)?, (*end - *begun).as_secs_f64());
        (bytes >= LEAST && seconds > 0.0).then_some((bytes, seconds))
    }
}

pub fn measure(out: &mut impl Write) -> io::Result<()> {
    let mut seen = Seen { before: tcp::all(), marks: Vec::new() };
    let idle = seen.before.clone();
    let busy = Busy::now();
    let done = AtomicBool::new(false);
    let mut line = None;
    let written = std::thread::scope(|all| {
        let writer = all.spawn(|| {
            let written = fill();
            done.store(true, Ordering::Relaxed);
            written
        });
        let begun = Instant::now();
        let mut ended = None;
        // Without a word from the kernel there is nothing to wait for, and the window measures with its own clock.
        while !idle.is_empty() && begun.elapsed() < GIVE_UP {
            line = seen.look().or(line.take());
            if done.load(Ordering::Relaxed) {
                let ended = *ended.get_or_insert_with(Instant::now);
                let last = seen.marks.last().map_or(ended, |m| m.0.max(ended));
                if last.elapsed() > QUIET && line.as_ref().is_none_or(|l| l.waiting == 0) {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(3));
        }
        writer.join().unwrap_or(Ok(0))
    })?;
    let speed = seen.speed();
    let delay = line.as_ref().map(|l| idle.iter().find(|b| b.id == l.id).map_or(l.delay, |b| b.delay));
    let says = json!({
        "written": written,
        "bits": speed.map(|(bytes, seconds)| (bytes as f64 * 8.0 / seconds).round()),
        "delay": delay.map(|d| f64::from(d / 100) / 10.0),
        "busy": speed.and_then(|_| busy.share()),
        "link": line.map_or(Value::Null, |l| here::link_of(l.here)),
    });
    // The first part of this object went out already.
    writeln!(out, "\",{}}}", says.to_string().trim_start_matches('{'))?;
    out.flush()
}

/// Writes the long part of the answer, and gives its length.
fn fill() -> io::Result<usize> {
    let begun = Instant::now();
    let mut out = io::stdout();
    let mut noise = Noise(0x9e37_79b9_7f4a_7c15 ^ u64::from(std::process::id()));
    let mut some = [0; 16 * 1024];
    let mut written = 0;
    out.write_all(b"{\"ok\":{\"fill\":\"")?;
    while written + some.len() + 1000 < MOST && begun.elapsed() < LONGEST {
        noise.letters(&mut some);
        // Around the buffer that waits for a new line, which never comes here.
        out.write_all(&some)?;
        out.flush()?;
        written += some.len();
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_without_the_first_moment() {
        let begun = Instant::now();
        let at = |ms: u64| begun + Duration::from_millis(ms);
        let seen = |marks: &[(u64, u8, u64)]| Seen { before: vec![], marks: marks.iter().map(|(ms, id, bytes)| (at(*ms), [*id; 48], *bytes)).collect() }.speed();
        assert_eq!(seen(&[(100, 1, 10_000), (200, 1, 90_000), (300, 1, 210_000)]), Some((200_000, 0.2)));
        // Another connection that was faster for a moment does not count.
        assert_eq!(seen(&[(0, 2, 5_000), (100, 1, 10_000), (300, 1, 210_000)]), Some((200_000, 0.2)));
        assert_eq!((seen(&[]), seen(&[(0, 1, 500_000)]), seen(&[(0, 1, 1), (9, 1, 900)])), (None, None, None));
    }

    #[test]
    fn writes_letters_that_json_takes() {
        let mut some = [0; 4096];
        Noise(1).letters(&mut some);
        assert!(some.iter().all(|b| b.is_ascii_alphanumeric() || b"+/".contains(b)) && (0..64).all(|i| some.chunks(64).any(|c| c[i] != some[i])));
    }
}

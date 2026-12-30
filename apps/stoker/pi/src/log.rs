//! The output of a service, in a file that never grows past its limit.

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

/// When the file gets this large it becomes ".1", and the ".1" before it goes away.
const LIMIT: u64 = 5 * 1024 * 1024;
/// How far back to look for the last lines.
const TAIL: u64 = 256 * 1024;

pub struct Log {
    path: PathBuf,
    file: Option<File>,
    size: u64,
    /// Goes up each time a new file begins.
    turn: u64,
    in_line: bool,
}

/// Somebody who reads along. Whoever falls behind by more than a whole file misses a part, as the service never waits.
pub struct Reader {
    file: Option<File>,
    turn: u64,
}

impl Log {
    pub fn new(path: PathBuf) -> Self {
        Log { path, file: None, size: 0, turn: 0, in_line: false }
    }

    /// Adds output as it comes, with the time in front of each line.
    pub fn write(&mut self, bytes: &[u8]) {
        let mut text = Vec::with_capacity(bytes.len() + bytes.len() / 2 + 32);
        let time = now();
        for line in bytes.split_inclusive(|b| *b == b'\n') {
            if !self.in_line {
                text.extend_from_slice(time.as_bytes());
            }
            text.extend_from_slice(line);
            self.in_line = !line.ends_with(b"\n");
        }
        self.append(&text);
    }

    /// A line of Stoker's own.
    pub fn note(&mut self, text: &str) {
        let gap = if self.in_line { "\n" } else { "" };
        self.in_line = false;
        self.append(format!("{gap}{}[stoker] {text}\n", now()).as_bytes());
    }

    /// A full disk must not stop the service, so errors only cost the lines.
    fn append(&mut self, text: &[u8]) {
        if self.size > LIMIT {
            self.file = None;
            let _ = std::fs::rename(&self.path, self.old());
        }
        if self.file.is_none() {
            let Ok(file) = OpenOptions::new().create(true).append(true).mode(0o600).open(&self.path) else { return };
            self.size = file.metadata().map_or(0, |m| m.len());
            self.file = Some(file);
            self.turn += 1;
        }
        if self.file.as_mut().unwrap().write_all(text).is_ok() {
            self.size += text.len() as u64;
        }
    }

    fn old(&self) -> PathBuf {
        self.path.with_extension("log.1")
    }

    /// The last lines, and a reader that goes on from there.
    pub fn last(&self, lines: usize) -> io::Result<(Vec<u8>, Reader)> {
        let mut text = tail(&self.old())?.0;
        let (now, file) = tail(&self.path)?;
        text.extend(now);
        Ok((last_lines(&text, lines).to_vec(), Reader { file, turn: self.turn }))
    }

    pub fn remove(&mut self) {
        self.file = None;
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_file(self.old());
    }
}

impl Reader {
    /// What came in since the last call, a piece at a time. Empty when there is nothing new.
    pub fn next(&mut self, log: &Log) -> io::Result<Vec<u8>> {
        let mut piece = vec![0; 16 * 1024];
        let mut n = self.file.as_mut().map_or(Ok(0), |f| f.read(&mut piece))?;
        // An old file is read to its end before the new one.
        if n == 0 && self.turn != log.turn {
            // The first write after a start only opens the same file again.
            if self.file.is_none() || log.size < self.file.as_mut().map_or(Ok(0), |f| f.stream_position())? {
                self.file = File::open(&log.path).ok();
                n = self.file.as_mut().map_or(Ok(0), |f| f.read(&mut piece))?;
            }
            self.turn = log.turn;
        }
        piece.truncate(n);
        Ok(piece)
    }
}

/// The end of a file, and the file itself, ready to read on.
fn tail(path: &Path) -> io::Result<(Vec<u8>, Option<File>)> {
    let Ok(mut file) = File::open(path) else { return Ok((Vec::new(), None)) };
    let size = file.metadata()?.len();
    file.seek(SeekFrom::Start(size.saturating_sub(TAIL)))?;
    let mut text = Vec::new();
    file.read_to_end(&mut text)?;
    Ok((text, Some(file)))
}

fn last_lines(text: &[u8], lines: usize) -> &[u8] {
    if lines == 0 {
        return &[];
    }
    let body = text.strip_suffix(b"\n").unwrap_or(text);
    let start = body.iter().enumerate().rev().filter(|(_, b)| **b == b'\n').nth(lines - 1).map_or(0, |(i, _)| i + 1);
    &text[start..]
}

/// The device's own time.
fn now() -> String {
    unsafe {
        let mut parts: libc::tm = std::mem::zeroed();
        let time = libc::time(std::ptr::null_mut());
        libc::localtime_r(&time, &mut parts);
        format!(
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02} ",
            parts.tm_year + 1900, parts.tm_mon + 1, parts.tm_mday, parts.tm_hour, parts.tm_min, parts.tm_sec
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_last_lines() {
        assert_eq!(last_lines(b"a\nb\nc\n", 2), b"b\nc\n");
        assert_eq!(last_lines(b"a\nb\nc", 1), b"c");
        assert_eq!(last_lines(b"a\n", 9), b"a\n");
        assert_eq!(last_lines(b"a\n", 0), b"");
    }

    #[test]
    fn keeps_its_size_and_whole_lines() {
        let dir = std::env::temp_dir().join(format!("stoker-log-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut log = Log::new(dir.join("x.log"));
        let mut early = log.last(9).unwrap().1;
        log.write(b"half");
        log.write(b" done\nopen");
        log.note("ended");
        let (text, mut reader) = log.last(10).unwrap();
        assert_eq!(early.next(&log).unwrap(), text);
        let text = String::from_utf8(text).unwrap();
        let lines: Vec<&str> = text.lines().map(|l| &l[20..]).collect();
        assert_eq!(lines, ["half done", "open", "[stoker] ended"]);
        assert!(reader.next(&log).unwrap().is_empty());
        // A reader misses nothing when a new file begins.
        let mut seen = 0;
        for _ in 0..40 {
            log.write(&[b'x'; 400_000]);
            while let Some(n) = Some(reader.next(&log).unwrap().iter().filter(|b| **b == b'x').count()).filter(|n| *n > 0) {
                seen += n;
            }
        }
        assert_eq!(seen, 40 * 400_000);
        let total: u64 = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().metadata().unwrap().len()).sum();
        assert!(total < 2 * LIMIT + 1_000_000, "{total}");
        log.remove();
        std::fs::remove_dir(&dir).unwrap();
    }
}

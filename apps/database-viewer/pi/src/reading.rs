//! Reads a database without holding up the app that writes to it, and without leaving anything behind.
//!
//! - **With new rows in FILE-wal:** readers and writers don't disturb each other there, so SQLite reads as usual. It may not
//!   write the third file, FILE-shm.
//! - **Without:** a lock of ours would stop the writer. So SQLite reads as if nobody ever wrote, and takes no lock. We look
//!   before and after, and if somebody wrote in the meantime, what we read counts for nothing and we read again.

use rusqlite::limits::Limit;
use rusqlite::{Connection, ErrorCode, OpenFlags, config::DbConfig};
use std::cell::Cell;
use std::ffi::OsString;
use std::fs::{self, File};
use std::io::ErrorKind;
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// No question takes longer.
const LONGEST: Duration = Duration::from_secs(10);
/// Nothing larger gets into the memory of the Pi in one piece.
const LARGEST: i32 = 32 * 1024 * 1024;

#[derive(Debug)]
pub struct Failure {
    /// One of the kinds that the kit for windows knows.
    pub kind: &'static str,
    pub message: String,
}

impl Failure {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Failure { kind, message: message.into() }
    }
}

/// What went wrong while SQLite read.
pub enum Trouble {
    Sql(rusqlite::Error),
    Said(Failure),
}
impl From<rusqlite::Error> for Trouble {
    fn from(e: rusqlite::Error) -> Self {
        Trouble::Sql(e)
    }
}
impl From<Failure> for Trouble {
    fn from(e: Failure) -> Self {
        Trouble::Said(e)
    }
}

/// The clock of one question. SQLite looks at it while it works.
#[derive(Clone)]
pub struct Clock {
    start: Instant,
    /// In milliseconds after the start.
    until: Arc<AtomicU64>,
    /// For all of it. Only an export gets more than the usual.
    most: Arc<AtomicU64>,
}

impl Clock {
    pub fn stop_in(&self, time: Duration) {
        let until = self.start.elapsed().saturating_add(time).as_millis().min(self.most.load(Ordering::Relaxed).into());
        self.until.store(until as u64, Ordering::Relaxed);
    }
    pub fn give(&self, time: Duration) {
        self.most.store(time.as_millis() as u64, Ordering::Relaxed);
        self.stop_in(time);
    }
    pub fn is_over(&self) -> bool {
        self.start.elapsed().as_millis() as u64 >= self.until.load(Ordering::Relaxed)
    }
    fn is_all_over(&self) -> bool {
        self.start.elapsed().as_millis() as u64 >= self.most.load(Ordering::Relaxed)
    }
}

/// How the file is at one moment.
#[derive(Debug, Clone, PartialEq)]
struct State {
    /// Which file it is, its size and when it changed.
    file: [i64; 7],
    /// SQLite counts here how often somebody wrote.
    counter: [u8; 4],
    /// How much is in FILE-wal.
    beside: u64,
}

enum Now {
    /// Nobody writes into the file at this moment.
    Still(State),
    /// Somebody does. It takes only a moment.
    Writing,
    /// Somebody began to write and never finished.
    Broken,
}

pub struct Place {
    path: PathBuf,
    file: File,
    pub clock: Clock,
    /// How often somebody wrote while we read.
    again: Cell<u32>,
}

/// What we would like to do at a place, if we asked for a lock there.
enum Lock {
    Read,
    Write,
}

// Where SQLite puts its locks in the file.
const PENDING: i64 = 0x4000_0000;
const RESERVED: i64 = PENDING + 1;
const SHARED: i64 = PENDING + 2;

impl Place {
    pub fn new(path: &Path) -> Result<Self, Failure> {
        // A pipe would let us wait for ever.
        let file = File::options().read(true).custom_flags(libc::O_NONBLOCK).open(path).map_err(|e| match e.kind() {
            ErrorKind::NotFound => Failure::new("missing", "The file is not there any more"),
            ErrorKind::PermissionDenied => Failure::new("denied", "You may not read this file"),
            _ => Failure::new("other", format!("The file can't be opened: {e}")),
        })?;
        let about = file.metadata().map_err(cannot)?;
        if !about.is_file() {
            return Err(Failure::new("invalid", "This is not a file"));
        }
        let mut head = [0; 16];
        if about.len() == 0 {
            return Err(Failure::new("invalid", "The file is empty. No app has put anything into it yet"));
        }
        if file.read_exact_at(&mut head, 0).is_err() || &head != b"SQLite format 3\0" {
            return Err(Failure::new("invalid", "This is not an SQLite database, or it is encrypted"));
        }
        // SQLite looks for the files beside it at the end of all links. So do we.
        let path = fs::canonicalize(path).map_err(cannot)?;
        let longest = || Arc::new(AtomicU64::new(LONGEST.as_millis() as u64));
        let clock = Clock { start: Instant::now(), until: longest(), most: longest() };
        Ok(Place { path, file, clock, again: Cell::new(0) })
    }

    pub fn size(&self) -> u64 {
        self.file.metadata().map_or(0, |m| m.len())
    }

    fn beside(&self, end: &str) -> PathBuf {
        let mut name = OsString::from(&self.path);
        name.push(end);
        name.into()
    }

    /// Asks the system if somebody holds a lock there. This takes none.
    fn is_locked(&self, start: i64, len: i64, wish: Lock) -> bool {
        // SAFETY: all zeros is a valid flock, and the call only fills it in.
        unsafe {
            let mut lock: libc::flock = std::mem::zeroed();
            lock.l_type = match wish { Lock::Read => libc::F_RDLCK, Lock::Write => libc::F_WRLCK } as _;
            lock.l_whence = libc::SEEK_SET as _;
            lock.l_start = start as _;
            lock.l_len = len as _;
            libc::fcntl(self.file.as_raw_fd(), libc::F_GETLK, &mut lock) == 0 && lock.l_type != libc::F_UNLCK as libc::c_short
        }
    }

    fn look(&self) -> Result<Now, Failure> {
        // Somebody may have put another file in its place.
        let about = fs::metadata(&self.path).map_err(|_| Failure::new("missing", "The file is not there any more"))?;
        let mine = self.file.metadata().map_err(cannot)?;
        if (about.dev(), about.ino()) != (mine.dev(), mine.ino()) {
            return Err(Failure::new("changed", "Another file took its place just now. Open it again"));
        }
        if self.is_locked(PENDING, 1, Lock::Read) || self.is_locked(SHARED, 510, Lock::Read) {
            return Ok(Now::Writing);
        }
        let mut counter = [0; 4];
        self.file.read_exact_at(&mut counter, 24).map_err(cannot)?;
        let file = [about.dev() as i64, about.ino() as i64, about.size() as i64, about.mtime(), about.mtime_nsec(), about.ctime(), about.ctime_nsec()];
        let beside = fs::metadata(self.beside("-wal")).map_or(0, |m| m.len());
        // Whoever writes keeps the old pages in this file until all is done.
        let mut first = [0];
        let begun = File::open(self.beside("-journal")).and_then(|f| f.read_exact_at(&mut first, 0)).is_ok() && first[0] != 0;
        if begun && !self.is_locked(RESERVED, 1, Lock::Write) {
            return Ok(Now::Broken);
        }
        Ok(Now::Still(State { file, counter, beside }))
    }

    /// Runs `work`, and again if somebody wrote meanwhile. So it may only read, and give back what it read.
    pub fn read<T>(&self, work: impl Fn(&Connection) -> Result<T, Trouble>) -> Result<T, Failure> {
        self.run(work, false)
    }

    /// The same for work that can't be taken back. If somebody writes meanwhile, it fails.
    pub fn read_once<T>(&self, work: impl Fn(&Connection) -> Result<T, Trouble>) -> Result<T, Failure> {
        self.run(work, true)
    }

    fn run<T>(&self, work: impl Fn(&Connection) -> Result<T, Trouble>, once: bool) -> Result<T, Failure> {
        let mut broken = 0;
        loop {
            let busy = || Failure::new("other", "An app writes to this database all the time, so there was no moment to read it. Try again");
            let before = match self.look()? {
                Now::Still(state) => state,
                // The end of a change looks the same for a moment.
                Now::Broken if broken >= 10 => return Err(Failure::new("other", "An app stopped in the middle of a change. Start it once, so that it can put its database in order")),
                now => {
                    broken += matches!(now, Now::Broken) as u32;
                    if self.clock.is_all_over() {
                        return Err(busy());
                    }
                    std::thread::sleep(Duration::from_millis(3));
                    continue;
                }
            };
            let alone = before.beside == 0;
            let done = self.open(alone).and_then(|c| work(&c));
            // With a FILE-wal, SQLite itself takes care that all of it belongs together.
            let same = if alone { matches!(self.look()?, Now::Still(after) if after == before) } else { true };
            let done = match done {
                Ok(done) if same => return Ok(done),
                Err(Trouble::Said(failure)) if same => return Err(failure),
                Err(Trouble::Sql(e)) if same => {
                    // The last app closed the database at this moment, or began with it.
                    let passing = !alone && matches!(e.sqlite_error_code(), Some(ErrorCode::DatabaseBusy | ErrorCode::CannotOpen | ErrorCode::ReadOnly));
                    if !passing || self.again.get() >= 40 {
                        return Err(self.in_words(&e, alone));
                    }
                    Err(e)
                }
                done => done.map(drop).or(Ok(())),
            };
            if once {
                return Err(Failure::new("changed", "An app wrote to the database in the meantime. Try again"));
            }
            self.again.set(self.again.get() + 1);
            if self.clock.is_all_over() {
                return Err(busy());
            }
            if done.is_err() {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
    }

    fn open(&self, alone: bool) -> Result<Connection, Trouble> {
        let mut address = String::from("file:");
        for b in self.path.as_os_str().as_bytes() {
            match b {
                b'/' | b'.' | b'-' | b'_' | b'0'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' => address.push(*b as char),
                _ => address += &format!("%{b:02x}"),
            }
        }
        // Somebody copied the database with its FILE-wal but without FILE-shm. Only its owner may make that one, or the app
        // could not use it later.
        let made = fs::metadata(self.beside("-shm")).is_ok();
        // SAFETY: it only asks who we are.
        let me = unsafe { libc::geteuid() };
        let mine = me == 0 || self.file.metadata().is_ok_and(|m| m.uid() == me);
        address += match alone {
            true => "?immutable=1",
            false if made || !mine => "?mode=ro&readonly_shm=1",
            false => "?mode=ro",
        };
        let mut c = Connection::open_with_flags(address, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
        // The file may come from anywhere. What it brings along must not do more than give rows.
        c.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
        c.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
        c.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0)?;
        c.set_limit(Limit::SQLITE_LIMIT_LENGTH, LARGEST)?;
        let clock = self.clock.clone();
        c.progress_handler(2000, Some(move || clock.is_over()))?;
        c.execute_batch("PRAGMA query_only = 1; PRAGMA cache_size = -512; PRAGMA mmap_size = 0; PRAGMA soft_heap_limit = 1200000;")?;
        // Without this, each step of `work` could see another state of the database.
        c.execute_batch("BEGIN")?;
        c.authorizer(Some(crate::query::may))?;
        Ok(c)
    }

    fn in_words(&self, e: &rusqlite::Error, alone: bool) -> Failure {
        match e.sqlite_error_code() {
            Some(ErrorCode::OperationInterrupted) => Failure::new("stopped", "This takes too long on this device, so it was stopped"),
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => Failure::new("invalid", "The database is damaged"),
            Some(ErrorCode::DatabaseBusy) => Failure::new("other", "An app keeps this database for itself. Close it, then try again"),
            Some(ErrorCode::CannotOpen | ErrorCode::ReadOnly | ErrorCode::PermissionDenied) if !alone => {
                Failure::new("denied", "Its newest rows are in a second file that you may not use. Open it as the user it belongs to")
            }
            Some(ErrorCode::TooBig) => Failure::new("other", "Something in this table is too large to show"),
            _ => Failure::new("other", format!("The database can't be read: {e}")),
        }
    }
}

fn cannot(e: std::io::Error) -> Failure {
    Failure::new("other", format!("The file can't be read: {e}"))
}

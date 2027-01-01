//! Several instances of this program may run at once, each as a process of its own with its own port. They share DATA, and this is
//! how they take turns there: with locks of the system, which end by themselves if an instance dies.
//! Bulud and Ulduz have the same file.
#![allow(dead_code)] // neither of them needs all of it
use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io,
    os::unix::fs::{FileExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

fn file(data: &Path, what: &str) -> io::Result<File> {
    let room = data.join("turns");
    let open = || OpenOptions::new().read(true).write(true).create(true).truncate(false).mode(0o600).open(room.join(what));
    open().or_else(|_| { fs::create_dir_all(&room)?; open() })
}

/// Something that only one of all instances does at a time, and there only one thread. Others wait.
pub struct Turn(File);
impl Turn {
    pub fn new(data: &Path, what: &str) -> io::Result<Turn> { file(data, what).map(Turn) }
    /// For threads that take turns already. Whoever calls this has to call `end`.
    pub fn begin(&self) { if let Err(e) = self.0.lock() { eprintln!("cannot wait for the other instances: {e}") } }
    pub fn end(&self) { let _ = self.0.unlock(); }
}
/// Waits until it is free. It is free again once the answer is dropped.
pub fn take(data: &Path, what: &str) -> io::Result<File> { let f = file(data, what)?; f.lock()?; Ok(f) }

/// The same without waiting. None: another one has it.
pub fn try_take(data: &Path, what: &str) -> io::Result<Option<File>> {
    let f = file(data, what)?;
    match f.try_lock() { Ok(()) => Ok(Some(f)), Err(TryLockError::WouldBlock) => Ok(None), Err(TryLockError::Error(e)) => Err(e) }
}

/// Says whether no other instance runs, and from then on that this one does, for as long as the file is open.
pub fn alone(data: &Path) -> io::Result<(File, bool)> {
    let f = file(data, "runs")?;
    let first = f.try_lock().is_ok();
    if first { f.unlock()? }
    f.lock_shared()?;
    Ok((f, first))
}

/// Tells whether a file was replaced: what it is called inside of the disk, when it changed, and its size.
pub type Stamp = Option<(u64, i64, i64, u64)>;
pub fn stamp(path: &Path) -> Stamp { fs::metadata(path).ok().map(|m| (m.ino(), m.mtime(), m.mtime_nsec(), m.len())) }

/// The one connection that may write to an upload, whichever instance it came to. A newer one takes over from one that hangs.
pub struct Writer { file: File, at: PathBuf, mine: u64 }
impl Writer {
    /// From here on no older connection can write to this upload.
    pub fn take_over(data: &Path, upload: i64) -> io::Result<Writer> {
        let name = format!("upload-{upload}");
        let mut w = Writer { file: file(data, &name)?, at: data.join("turns").join(name), mine: 0 };
        w.file.lock()?;
        w.mine = w.now() + 1;
        let done = w.file.write_all_at(&w.mine.to_le_bytes(), 0);
        w.file.unlock()?;
        done.map(|()| w)
    }
    fn now(&self) -> u64 { let mut b = [0; 8]; if self.file.read_exact_at(&mut b, 0).is_ok() { u64::from_le_bytes(b) } else { 0 } }
    /// Does it only if nobody took over, and nobody can until it is done. None: somebody did.
    pub fn run<T>(&self, work: impl FnOnce() -> T) -> io::Result<Option<T>> {
        self.file.lock()?;
        let done = (self.now() == self.mine).then(work);
        self.file.unlock()?;
        Ok(done)
    }
    /// The upload is over. Connections that still hang hold this file, and see there that it is not their turn.
    pub fn end(data: &Path, upload: i64) { if let Ok(w) = Writer::take_over(data, upload) { let _ = fs::remove_file(&w.at); } }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_after_the_other() {
        let data = std::env::temp_dir().join(format!("turns-{}", std::process::id()));
        let (runs, first) = alone(&data).unwrap();
        assert!(first && !alone(&data).unwrap().1, "the second one is not alone");
        drop(runs);
        assert!(alone(&data).unwrap().1);

        let one = take(&data, "x").unwrap();
        assert!(try_take(&data, "x").unwrap().is_none() && try_take(&data, "y").unwrap().is_some());
        drop(one);
        assert!(try_take(&data, "x").unwrap().is_some());

        let old = Writer::take_over(&data, 7).unwrap();
        assert_eq!(old.run(|| 1).unwrap(), Some(1));
        let new = Writer::take_over(&data, 7).unwrap();
        assert_eq!((old.run(|| 1).unwrap(), new.run(|| 2).unwrap()), (None, Some(2)));
        Writer::end(&data, 7);
        assert!(new.run(|| 2).unwrap().is_none() && !data.join("turns/upload-7").exists());

        let (a, at) = (stamp(&data.join("s")), data.join("s"));
        fs::write(&at, "1").unwrap();
        let b = stamp(&at);
        fs::write(data.join("t"), "2").unwrap();
        fs::rename(data.join("t"), &at).unwrap();
        assert!(a.is_none() && b.is_some() && stamp(&at) != b);
        fs::remove_dir_all(data).unwrap();
    }
}

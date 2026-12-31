//! How fast a disk reads and writes. The file for it has no name, so it is gone when the program ends, also if somebody
//! pulls the plug. Large files say how long a copy takes. Small ones, all over the place, say how the whole Pi feels.

use crate::Failure;
use crate::here::Busy;
use crate::here::{self, Disk};
use crate::home::Noise;
use crate::live::Needle;
use serde_json::{Value, json};
use std::fs::{File, OpenOptions};
use std::io::{self, ErrorKind};
use std::os::unix::fs::{FileExt, OpenOptionsExt};
use std::path::Path;
use std::time::{Duration, Instant};

/// Each byte wears out a memory card a little, so there is an end to it.
const FILE: u64 = 32 << 20;
const MOST_SMALL: u64 = 2048;
pub const MOST_WRITTEN: u64 = FILE + MOST_SMALL * SMALL as u64;
const LARGE: usize = 1 << 20;
const SMALL: usize = 4096;
/// Nothing may take longer. A slow card then writes less.
const TO_WRITE: Duration = Duration::from_secs(8);
const TO_READ: Duration = Duration::from_secs(4);
const FOR_SMALL: Duration = Duration::from_millis(1500);
/// What has to stay free for everybody else.
const LEAST_FREE: u64 = 100 << 20;

/// Memory that begins where disks want it to.
struct Room(Vec<u8>, usize);
impl Room {
    fn new() -> Self {
        let all = vec![0; LARGE + SMALL];
        let start = all.as_ptr().align_offset(SMALL);
        Room(all, start)
    }
    fn get(&mut self, length: usize) -> &mut [u8] {
        &mut self.0[self.1..self.1 + length]
    }
}

pub fn measure(at: &str) -> Result<Value, Failure> {
    let disk = here::disks().into_iter().find(|d| d.at == Path::new(at)).ok_or_else(|| Failure::new("missing", "This disk is not there any more"))?;
    if disk.free < LEAST_FREE {
        return Err(Failure::other("This disk is too full for a test. It needs 100 MB of room"));
    }
    run(&disk).map_err(|e| match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => Failure::other("This disk is too full for a test. It needs 100 MB of room"),
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => Failure::new("denied", "You may not write to this disk, so it can't be tested"),
        ErrorKind::NotFound => Failure::new("missing", "This disk is not there any more"),
        _ => Failure::other(format!("The disk did not work as it should: {e}")),
    })
}

fn run(disk: &Disk) -> io::Result<Value> {
    let folder = disk.room.as_deref().ok_or(ErrorKind::PermissionDenied)?;
    let file = open(folder)?;
    let mut room = Room::new();
    let mut noise = Noise(0x2545_f491_4f6c_dd1d ^ u64::from(std::process::id()));
    noise.bytes(room.get(LARGE));

    let mut needle = Needle::new("write");
    let begun = Instant::now();
    let mut length = 0;
    while length < FILE && begun.elapsed() < TO_WRITE {
        // No two pieces the same, since some disks notice that.
        room.get(8).copy_from_slice(&length.to_le_bytes());
        file.write_all_at(room.get(LARGE), length)?;
        length += LARGE as u64;
        needle.at(|| length as f64 / begun.elapsed().as_secs_f64());
    }
    file.sync_data()?;
    let write = length as f64 / begun.elapsed().as_secs_f64();
    forget(&file);

    let mut needle = Needle::new("read");
    let begun = Instant::now();
    let mut done = 0;
    while done < length && begun.elapsed() < TO_READ {
        file.read_exact_at(room.get(LARGE), done)?;
        done += LARGE as u64;
        needle.at(|| done as f64 / begun.elapsed().as_secs_f64());
    }
    let read = done as f64 / begun.elapsed().as_secs_f64();
    forget(&file);

    let places = length / SMALL as u64;
    let small_write = many("smallWrite", MOST_SMALL, || {
        let at = noise.next() % places * SMALL as u64;
        file.write_all_at(room.get(SMALL), at)
    }, || file.sync_data())?;
    forget(&file);
    let busy = Busy::now();
    let small_read = many("smallRead", u64::MAX, || {
        let at = noise.next() % places * SMALL as u64;
        file.read_exact_at(room.get(SMALL), at)
    }, || Ok(()))?;
    Ok(json!({ "write": write.round(), "read": read.round(), "smallWrite": small_write.round(), "smallRead": small_read.round(), "busy": busy.share() }))
}

/// How often it goes in a second.
fn many(step: &'static str, most: u64, mut once: impl FnMut() -> io::Result<()>, end: impl FnOnce() -> io::Result<()>) -> io::Result<f64> {
    let mut needle = Needle::new(step);
    let begun = Instant::now();
    let mut times = 0u32;
    while u64::from(times) < most && begun.elapsed() < FOR_SMALL {
        once()?;
        times += 1;
        needle.at(|| f64::from(times) / begun.elapsed().as_secs_f64());
    }
    end()?;
    Ok(f64::from(times) / begun.elapsed().as_secs_f64())
}

/// A file without a name. It goes past the memory of the system, which would be faster than any disk.
#[cfg(target_os = "linux")]
fn open(folder: &Path) -> io::Result<File> {
    let how = |flags: i32| OpenOptions::new().read(true).write(true).mode(0o600).custom_flags(flags).open(folder);
    match how(libc::O_TMPFILE | libc::O_DIRECT) {
        Ok(file) => return Ok(file),
        Err(e) if e.kind() == ErrorKind::PermissionDenied || e.kind() == ErrorKind::ReadOnlyFilesystem => return Err(e),
        Err(_) => {}
    }
    // Not every file system can do that, such as the one of USB sticks.
    named(folder, libc::O_DIRECT).or_else(|_| named(folder, 0))
}
#[cfg(not(target_os = "linux"))]
fn open(folder: &Path) -> io::Result<File> {
    named(folder, 0)
}
/// The name goes right away.
fn named(folder: &Path, flags: i32) -> io::Result<File> {
    let path = folder.join(format!(".speed-test-{}", std::process::id()));
    let _ = std::fs::remove_file(&path); // from one that lost its power in this very moment
    let file = OpenOptions::new().read(true).write(true).create_new(true).mode(0o600).custom_flags(flags).open(&path);
    // Some take the flag only for a file that is not there yet, and then leave it behind.
    if file.is_ok() || flags != 0 {
        std::fs::remove_file(&path).or_else(|e| if file.is_ok() { Err(e) } else { Ok(()) })?;
    }
    file
}

/// Lets the system forget what it still knows of the file, if it had to go through its memory.
fn forget(file: &File) {
    use std::os::fd::AsRawFd;
    // SAFETY: both only give advice about a file that is open.
    #[cfg(target_os = "linux")]
    unsafe {
        libc::posix_fadvise(file.as_raw_fd(), 0, 0, libc::POSIX_FADV_DONTNEED);
    }
    #[cfg(target_os = "macos")]
    unsafe {
        libc::fcntl(file.as_raw_fd(), libc::F_NOCACHE, 1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leaves_nothing_behind() {
        let folder = std::env::temp_dir().join(format!("speed-test-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for file in [open(&folder).unwrap(), named(&folder, 0).unwrap()] {
            let mut room = Room::new();
            room.get(SMALL).fill(7);
            file.write_all_at(room.get(SMALL), 0).unwrap();
            assert_eq!((file.metadata().unwrap().len(), std::fs::read_dir(&folder).unwrap().count()), (4096, 0));
        }
        std::fs::remove_dir(&folder).unwrap();
    }

    #[test]
    fn counts_no_more_than_it_may() {
        let mut n = 0;
        assert!(many("smallRead", 5, || { n += 1; Ok(()) }, || Ok(())).unwrap() > 5.0);
        assert_eq!(n, 5);
        assert!(many("smallRead", 5, || Err(ErrorKind::StorageFull.into()), || Ok(())).is_err());
    }
}

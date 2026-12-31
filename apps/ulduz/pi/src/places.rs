//! Where the films can lie. The service runs as a user of its own, who may write only to DATA. So the window, which runs as
//! the person who looks, opens the folder they choose for that user, with an access list. Nobody needs to be root for that,
//! and the films stay when somebody removes the app.
use crate::{desk::Failure, library::{ENDINGS, ending}, upload::free};
use serde_json::{Value, json};
use std::{fs, io, os::unix::fs::MetadataExt, path::{Component, Path, PathBuf}};

/// These know no users, so nobody can open a folder on them for one.
const SIMPLE: [&str; 8] = ["vfat", "exfat", "msdos", "ntfs", "ntfs3", "fuseblk", "cifs", "smb3"];
const DISKS: [&str; 7] = ["ext4", "ext3", "ext2", "btrfs", "xfs", "f2fs", "nfs4"];
/// Folders of the system. Films have no place there, and nobody else should get rights there.
const SYSTEM: [&str; 14] = ["bin", "boot", "dev", "etc", "lib", "lib64", "opt", "proc", "root", "sbin", "sys", "tmp", "usr", "var"];
const DEEPEST: u32 = 5;

fn no<T>(kind: &'static str, text: impl Into<String>) -> Result<T, Failure> { Err((kind, text.into())) }
pub fn may(path: &Path, how: libc::c_int) -> bool {
    use std::os::unix::ffi::OsStrExt;
    // SAFETY: the path ends with a zero byte and lives through the call
    std::ffi::CString::new(path.as_os_str().as_bytes()).is_ok_and(|p| unsafe { libc::access(p.as_ptr(), how) } == 0)
}
fn me() -> u32 { unsafe { libc::geteuid() } }

pub fn home() -> Option<PathBuf> {
    // when a window belongs to somebody else, HOME can still be the one of who signed in
    let told = std::env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute() && fs::metadata(h).is_ok_and(|m| m.is_dir() && m.uid() == me()));
    told.or_else(|| {
        let all = fs::read_to_string("/etc/passwd").ok()?;
        all.lines().find_map(|l| { let p: Vec<&str> = l.split(':').collect(); (p.len() > 5 && p[2].parse() == Ok(me())).then(|| p[5].into()) })
    })
}

/// "\040" stands for a space in the list of the kernel.
fn plain(text: &str) -> String {
    let mut out = Vec::new();
    let mut rest = text.as_bytes();
    while let Some((&b, more)) = rest.split_first() {
        let code = (b == b'\\').then(|| std::str::from_utf8(more.get(..3)?).ok()).flatten().and_then(|n| u8::from_str_radix(n, 8).ok());
        out.push(code.unwrap_or(b));
        rest = if code.is_some() { &more[3..] } else { more };
    }
    String::from_utf8_lossy(&out).into()
}
/// The disks beside the one of the system: where they are, and whether they know users.
fn disks(mounts: &str) -> Vec<(PathBuf, bool)> {
    let mut all: Vec<(PathBuf, bool)> = mounts.lines().filter_map(|l| {
        let mut p = l.split(' ').skip(1);
        let (at, kind) = (plain(p.next()?), p.next()?);
        let ours = ["/mnt/", "/media/", "/run/media/", "/srv/"].iter().any(|s| at.starts_with(s));
        (ours && (SIMPLE.contains(&kind) || DISKS.contains(&kind))).then(|| (at.into(), DISKS.contains(&kind)))
    }).collect();
    all.sort();
    all.dedup_by(|a, b| a.0 == b.0);
    all
}

/// What the window offers. The first one is what it takes if nobody chooses.
pub fn all() -> Vec<Value> {
    let place = |folder: PathBuf, disk: Option<&Path>, knows_users: bool| {
        let (films, more) = films_in(&folder);
        let near = folder.ancestors().find(|p| p.exists()).unwrap_or(Path::new("/")).to_path_buf();
        json!({ "path": folder, "disk": disk.and_then(|d| d.file_name()).map(|n| n.to_string_lossy()), "free": free(&near), "films": films, "more": more, "adds": knows_users, "open": may(&near, libc::W_OK | libc::X_OK) || folder.is_dir() })
    };
    let mounts = fs::read_to_string("/proc/self/mounts").unwrap_or_default();
    let mut found: Vec<Value> = home().map(|h| place(h.join("Films"), None, true)).into_iter().collect();
    found.extend(disks(&mounts).into_iter().take(12).map(|(at, users)| place(at.join("Films"), Some(&at), users)));
    found
}

/// How many films are there already, and whether there may be more. It only reads names, and not without end.
fn films_in(folder: &Path) -> (u32, bool) {
    fn count(dir: &Path, depth: u32, films: &mut u32, left: &mut u32) {
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            if *left == 0 { return }
            *left -= 1;
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') { continue }
            if e.file_type().is_ok_and(|t| t.is_dir()) { if depth < DEEPEST { count(&e.path(), depth + 1, films, left) } }
            else if ENDINGS.contains(&ending(&name).as_str()) { *films += 1 }
        }
    }
    let (mut films, mut left) = (0, 3000);
    count(folder, 0, &mut films, &mut left);
    (films, left == 0)
}

/// The folders in one, so that somebody can click their way to the right one. It shows what this person may see anyway.
pub fn inside(text: &str) -> Result<Value, Failure> {
    let home = home();
    let path = if text.is_empty() { home.clone().unwrap_or_else(|| "/".into()) } else { PathBuf::from(text) };
    let path = fs::canonicalize(&path).map_err(|_| ("missing", "This folder is not there any more".to_string()))?;
    let all = fs::read_dir(&path).map_err(|e| if e.kind() == io::ErrorKind::PermissionDenied { ("denied", "You may not look into this folder".to_string()) } else { ("other", e.to_string()) })?;
    let top = path.parent().is_none();
    let mut names: Vec<String> = all.flatten().filter(|e| fs::metadata(e.path()).is_ok_and(|m| m.is_dir())).filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.') && n != "lost+found" && !(top && (SYSTEM.contains(&n.as_str()) || n == "run"))).collect();
    names.sort_by_key(|n| n.to_lowercase());
    names.truncate(500);
    let wrong = check(&path.to_string_lossy(), home.as_deref()).err().map(|e| e.1);
    let (films, more) = if wrong.is_none() { films_in(&path) } else { (0, false) };
    Ok(json!({ "path": path, "up": path.parent(), "folders": names, "films": films, "more": more, "wrong": wrong, "adds": may(&path, libc::W_OK | libc::X_OK), "free": free(&path) }))
}

/// The folder in its plain form, if films may lie there.
fn check(text: &str, home: Option<&Path>) -> Result<PathBuf, Failure> {
    let text = text.trim();
    let path = match (text.strip_prefix("~/"), home) { (Some(rest), Some(h)) => h.join(rest), _ => PathBuf::from(text) };
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) || text.contains(['\0', '\n']) { return no("invalid", "Write the whole path of the folder, such as /mnt/disk/Films") }
    // links are followed now, so that the folder is what it says
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { return no("invalid", "This is the whole disk of the system. Choose a folder for the films") };
    let real = match fs::canonicalize(&path) {
        Ok(p) => p,
        Err(_) => fs::canonicalize(parent).map_err(|_| ("missing", format!("The folder {} is not there. Is its disk plugged in?", parent.display())))?.join(name),
    };
    if real.exists() && !real.is_dir() { return no("invalid", "This is a file. Choose a folder") }
    let names: Vec<String> = real.components().filter_map(|c| if let Component::Normal(n) = c { Some(n.to_string_lossy().into()) } else { None }).collect();
    let at_home = home.and_then(|h| fs::canonicalize(h).ok());
    if at_home.as_ref().is_some_and(|h| h.starts_with(&real)) { return no("invalid", "This folder holds more than films. Choose one inside it, such as Films") }
    let inside = at_home.is_some_and(|h| real.starts_with(h));
    if names.len() < 2 || (!inside && (SYSTEM.contains(&names[0].as_str()) || (names[0] == "run" && names[1] != "media"))) { return no("invalid", "This folder belongs to the system. Choose one at your home or on a disk") }
    if names.iter().any(|n| n.starts_with('.')) { return no("invalid", "This folder is hidden, or lies in a hidden one. Choose another") }
    Ok(real)
}

/// Makes the folder if it is not there, and lets `app` in. The service finds out itself how far that worked.
pub fn prepare(text: &str, app: u32) -> Result<PathBuf, Failure> {
    let folder = check(text, home().as_deref())?;
    match fs::create_dir(&folder) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) if e.kind() == io::ErrorKind::PermissionDenied => return no("denied", format!("You may not make a folder in {}", folder.parent().unwrap_or(&folder).display())),
        Err(e) => return no("other", format!("The folder could not be made: {e}")),
    }
    if app != me() {
        // on the way there it may only pass, and sees nothing
        for on_way in folder.ancestors().skip(1) {
            let Ok(m) = fs::metadata(on_way) else { continue };
            if m.mode() & 0o001 == 0 && (m.uid() == me() || me() == 0) { let _ = acl::add(on_way, false, &[(app, 1)]); }
        }
        let mut left = 5000;
        open(&folder, app, 0, &mut left);
    }
    Ok(folder)
}
/// Lets it make and delete files here and below, and lets the person change what it makes. Other people's folders stay as they are.
fn open(dir: &Path, app: u32, depth: u32, left: &mut u32) {
    if fs::symlink_metadata(dir).is_ok_and(|m| m.uid() == me() || me() == 0) {
        let _ = acl::add(dir, false, &[(app, 7)]).and_then(|()| acl::add(dir, true, &[(app, 7), (me(), 7)]));
    }
    if depth == DEEPEST { return }
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        if !e.file_type().is_ok_and(|t| t.is_dir()) || (e.file_name().to_string_lossy().starts_with('.') && e.file_name() != ".ulduz-uploads") { continue }
        if *left == 0 { return }
        *left -= 1;
        open(&e.path(), app, depth + 1, left);
    }
}

/// Access lists in the form that Linux keeps them in, see acl(5) and linux/posix_acl_xattr.h. Many systems lack `setfacl`.
mod acl {
    use std::{io, path::Path};
    const VERSION: u32 = 2;
    const NOBODY: u32 = u32::MAX;
    const OWNER: u16 = 1;
    const USER: u16 = 2;
    const ITS_GROUP: u16 = 4;
    const MASK: u16 = 0x10;
    const OTHERS: u16 = 0x20;
    /// What it is about, the rights as in "rwx", and whose.
    pub type Entry = (u16, u16, u32);

    pub fn from_mode(mode: u32) -> Vec<Entry> { [(OWNER, 6), (ITS_GROUP, 3), (OTHERS, 0)].map(|(tag, by)| (tag, (mode >> by & 7) as u16, NOBODY)).into() }
    pub fn read(b: &[u8]) -> Option<Vec<Entry>> {
        let (head, rest) = b.split_at_checked(4)?;
        if head != VERSION.to_le_bytes() || rest.len() % 8 != 0 { return None }
        Some(rest.as_chunks::<8>().0.iter().map(|c| (u16::from_le_bytes([c[0], c[1]]), u16::from_le_bytes([c[2], c[3]]), u32::from_le_bytes([c[4], c[5], c[6], c[7]]))).collect())
    }
    pub fn write(list: &[Entry]) -> Vec<u8> {
        let mut b = VERSION.to_le_bytes().to_vec();
        for (tag, may, who) in list { b.extend(tag.to_le_bytes()); b.extend(may.to_le_bytes()); b.extend(who.to_le_bytes()) }
        b
    }
    /// Gives more rights to some, and no more than before to all others.
    pub fn with(mut list: Vec<Entry>, more: &[(u32, u16)]) -> Vec<Entry> {
        let of_group = |tag: u16| tag != OWNER && tag != OTHERS && tag != MASK;
        if let Some(mask) = list.iter().find(|e| e.0 == MASK).map(|e| e.1) {
            for e in list.iter_mut().filter(|e| of_group(e.0)) { e.1 &= mask }
        }
        for (who, may) in more {
            match list.iter_mut().find(|e| e.0 == USER && e.2 == *who) { Some(e) => e.1 |= may, None => list.push((USER, *may, *who)) }
        }
        list.retain(|e| e.0 != MASK);
        let mask = list.iter().filter(|e| of_group(e.0)).fold(0, |m, e| m | e.1);
        list.push((MASK, mask, NOBODY));
        list.sort_by_key(|e| (e.0, e.2));
        list
    }

    /// `later` is the list that new files in this folder begin with.
    #[cfg(target_os = "linux")]
    pub fn add(dir: &Path, later: bool, more: &[(u32, u16)]) -> io::Result<()> {
        use std::{ffi::CString, os::unix::{ffi::OsStrExt, fs::MetadataExt}};
        let path = CString::new(dir.as_os_str().as_bytes())?;
        let name = if later { c"system.posix_acl_default" } else { c"system.posix_acl_access" };
        let mut b = vec![0u8; 8192];
        // SAFETY: both names end with a zero byte, and the kernel writes no more than the length of `b`
        let n = unsafe { libc::getxattr(path.as_ptr(), name.as_ptr(), b.as_mut_ptr().cast(), b.len()) };
        let old = if n > 4 { read(&b[..n as usize]).ok_or(io::ErrorKind::InvalidData)? } else {
            let e = io::Error::last_os_error();
            if n < 0 && e.raw_os_error() != Some(libc::ENODATA) { return Err(e) }
            from_mode(std::fs::metadata(dir)?.mode())
        };
        let new = write(&with(old, more));
        // SAFETY: as above, and `new` has the length that it says
        if unsafe { libc::setxattr(path.as_ptr(), name.as_ptr(), new.as_ptr().cast(), new.len(), 0) } != 0 { return Err(io::Error::last_os_error()) }
        Ok(())
    }
    /// Only for ./try on a Mac, where the window and the service are the same user.
    #[cfg(not(target_os = "linux"))]
    pub fn add(_: &Path, _: bool, more: &[(u32, u16)]) -> io::Result<()> { let _ = write(&with(from_mode(0), more)); let _ = read(&[]); Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_disks() {
        let mounts = "/dev/mmcblk0p2 / ext4 rw 0 0\n/dev/sda1 /mnt/My\\040disk ext4 rw 0 0\n/dev/sdb1 /media/pi/STICK exfat rw 0 0\ntmpfs /mnt/ram tmpfs rw 0 0\n/dev/mmcblk0p1 /boot/firmware vfat rw 0 0\n/dev/sda1 /mnt/My\\040disk ext4 rw 0 0\n";
        assert_eq!(disks(mounts), [("/media/pi/STICK".into(), false), ("/mnt/My disk".into(), true)]);
    }

    #[test]
    fn takes_only_folders_for_films() {
        let home = std::env::temp_dir().join(format!("ulduz-places-{}", std::process::id()));
        fs::create_dir_all(home.join("Films")).unwrap();
        fs::create_dir_all(home.join(".ssh")).unwrap();
        fs::write(home.join("file"), "x").unwrap();
        let real = fs::canonicalize(&home).unwrap();
        let ok = |t: &str| check(t, Some(&home)).map_err(|e| e.0);
        assert_eq!((ok("~/Films"), ok("~/New"), ok(" ~/Films/ ")), (Ok(real.join("Films")), Ok(real.join("New")), Ok(real.join("Films"))));
        for bad in ["", "Films", "/", "~/", "~/../x", "~/.ssh", "~/.new", "~/file", "/etc", "/etc/films", "/var/lib/films", "/usr/local", "/home", "/mnt"] { assert_eq!(ok(bad), Err("invalid"), "{bad}") }
        assert_eq!(ok(home.parent().unwrap().to_str().unwrap()), Err("invalid"), "it holds the home folder");
        assert_eq!(ok("~/not/there"), Err("missing"));
        std::os::unix::fs::symlink("/etc", home.join("link")).unwrap();
        assert_eq!(ok("~/link"), Err("invalid"), "a link leads nowhere else");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_list_gives_nobody_else_more() {
        // drwxr-x---
        let list = acl::with(acl::from_mode(0o750), &[(990, 7)]);
        assert_eq!(list, [(1, 7, u32::MAX), (2, 7, 990), (4, 5, u32::MAX), (0x10, 7, u32::MAX), (0x20, 0, u32::MAX)]);
        assert_eq!(acl::read(&acl::write(&list)).unwrap(), list);
        assert_eq!(acl::with(list.clone(), &[(990, 1)]), list, "a second time changes nothing");
        // somebody closed the folder with chmod 700, which only lowers the mask
        let shut = vec![(1, 7, u32::MAX), (2, 7, 500), (4, 5, u32::MAX), (0x10, 0, u32::MAX), (0x20, 0, u32::MAX)];
        assert_eq!(acl::with(shut, &[(990, 1)]), [(1, 7, u32::MAX), (2, 0, 500), (2, 1, 990), (4, 0, u32::MAX), (0x10, 1, u32::MAX), (0x20, 0, u32::MAX)]);
        assert!(acl::read(b"").is_none() && acl::read(&[2, 0, 0, 0, 1]).is_none());
    }
}

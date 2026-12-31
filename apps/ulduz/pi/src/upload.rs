//! Takes movies from the browser. They arrive in parts and go straight to the disk, next to the movies but hidden,
//! and move to their place in one step when they are complete. After a break the browser asks how much is here and goes on from there.
use crate::{library::{self, ENDINGS, Library, lock}, mp4, names, nfo::{self, Nfo}};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, ffi::CString, fs::{self, File, OpenOptions}, io::{self, Read, Write}, os::unix::{ffi::OsStrExt, fs::FileExt}, path::{Path, PathBuf}, sync::{Arc, Mutex}, time::{Duration, SystemTime}};

/// Stays free on the disk, so the rest of the Pi can go on working.
const SPARE: u64 = 200 << 20;
const LARGEST_PICTURE: u64 = 12 << 20;

/// Why it doesn't work: a status for the browser and words for the person.
pub struct No(pub &'static str, pub String);
type Done<T> = Result<T, No>;
fn no<T>(status: &'static str, text: impl Into<String>) -> Done<T> { Err(No(status, text.into())) }
const WRONG: &str = "400 Bad Request";
const CLASH: &str = "409 Conflict";
const FULL: &str = "507 Insufficient Storage";
const BROKEN: &str = "500 Internal Server Error";

impl From<io::Error> for No {
    fn from(e: io::Error) -> No {
        match e.raw_os_error() {
            Some(libc::ENOSPC | libc::EDQUOT) => No(FULL, "The disk is full.".into()),
            Some(libc::EFBIG) => No(FULL, "This disk can’t hold files this large. FAT32 stops at 4 GB; format it as ext4 or exFAT.".into()),
            Some(libc::EACCES | libc::EPERM | libc::EROFS) => No(BROKEN, "Ulduz may not write to the folder of the films. Choose another one in Pi Remote.".into()),
            _ => { eprintln!("upload: {e}"); No(BROKEN, format!("The disk gave an error: {e}")) }
        }
    }
}
impl From<rusqlite::Error> for No { fn from(e: rusqlite::Error) -> No { eprintln!("upload: {e}"); No(BROKEN, "The database gave an error.".into()) } }

#[derive(Default)]
pub struct Uploads {
    /// Which connection may write to an upload. A newer one takes over from one that hangs.
    turns: Mutex<HashMap<i64, Arc<Mutex<u64>>>>,
    placing: Mutex<()>,
}

#[derive(Deserialize)]
pub struct Start { name: String, size: u64, #[serde(default)] stamp: String, #[serde(default)] converted: bool }

#[derive(Deserialize)]
pub struct Details { #[serde(default)] title: String, year: Option<i32>, #[serde(default)] genres: Vec<String>, #[serde(default)] directors: Vec<String>, #[serde(default)] series: String, part: Option<i32>, #[serde(default)] story: String }

struct Row { name: String, size: u64, converted: bool, path: Option<String> }

fn folder(lib: &Library) -> PathBuf { lib.movies.join(".ulduz-uploads") }
fn part(lib: &Library, id: i64) -> PathBuf { folder(lib).join(format!("{id}.part")) }
fn picture(lib: &Library, id: i64, role: &str) -> PathBuf { folder(lib).join(format!("{id}-{role}.jpg")) }

fn row(lib: &Library, id: i64) -> Done<Row> {
    let found = lock(&lib.db).query_row("SELECT name,size,converted,path FROM uploads WHERE id=?", [id], |r| Ok(Row { name: r.get(0)?, size: r.get::<_, i64>(1)? as u64, converted: r.get(2)?, path: r.get(3)? })).optional()?;
    found.ok_or(No("404 Not Found", "This upload is no longer here.".into()))
}

/// Free bytes for a normal user.
#[allow(clippy::unnecessary_cast)] // the types differ between systems
pub fn free(dir: &Path) -> Option<u64> {
    let path = CString::new(dir.as_os_str().as_bytes()).ok()?;
    // SAFETY: an empty statvfs is valid, and the kernel fills it for a path that ends with a zero byte
    let s = unsafe { let mut s: libc::statvfs = std::mem::zeroed(); if libc::statvfs(path.as_ptr(), &mut s) != 0 { return None } s };
    Some(s.f_bavail as u64 * s.f_frsize as u64)
}

impl Uploads {
    fn turn(&self, id: i64) -> Arc<Mutex<u64>> { lock(&self.turns).entry(id).or_default().clone() }
    /// From here on no older connection can write to this upload.
    fn take_over(&self, id: i64) -> (Arc<Mutex<u64>>, u64) {
        let turn = self.turn(id);
        let mut n = lock(&turn);
        *n += 1;
        let mine = *n;
        drop(n);
        (turn, mine)
    }

    pub fn unfinished(&self, lib: &Library) -> Done<Vec<Value>> {
        let db = lock(&lib.db);
        let mut q = db.prepare("SELECT id,name,size,stamp,converted FROM uploads WHERE path IS NULL ORDER BY id")?;
        let rows = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, bool>(4)?)))?.collect::<Result<Vec<_>, _>>()?;
        Ok(rows.into_iter().filter_map(|(id, name, size, stamp, converted)| {
            let at = fs::metadata(part(lib, id)).ok()?.len();
            Some(json!({ "id": id, "name": name, "size": size, "stamp": stamp, "converted": converted, "at": at }))
        }).collect())
    }

    /// Begins an upload, or finds the one that broke off.
    pub fn start(&self, lib: &Library, s: Start) -> Done<Value> {
        let name = s.name.rsplit(['/', '\\']).next().unwrap_or_default().trim().to_string();
        if s.size == 0 || s.size > i64::MAX as u64 { return no(WRONG, "This file is empty.") }
        if name.len() > 1000 || !ENDINGS.contains(&library::ending(&name).as_str()) { return no("415 Unsupported Media Type", "Ulduz takes MP4, M4V, MOV, MKV and WebM.") }
        // never the movie folder itself: if it is missing, its disk is
        match fs::create_dir(folder(lib)) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return no(BROKEN, "The folder of the films is not there. Is its disk plugged in?"),
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e.into()),
            _ => {}
        }
        let old: Option<i64> = lock(&lib.db).query_row("SELECT id FROM uploads WHERE name=? AND size=? AND stamp=? AND converted=? AND path IS NULL ORDER BY id DESC LIMIT 1", params![name, s.size as i64, s.stamp, s.converted], |r| r.get(0)).optional()?;
        let old = old.filter(|id| part(lib, *id).exists());
        if old.is_none() && !s.converted {
            let twin: Option<String> = lock(&lib.db).query_row("SELECT title FROM movies WHERE size=? AND here=1", [s.size as i64], |r| r.get(0)).optional()?;
            if let Some(title) = twin { return no(CLASH, format!("This film is already in Ulduz, as “{title}”.")) }
        }
        let here = old.map_or(0, |id| fs::metadata(part(lib, id)).map_or(0, |m| m.len()));
        let needs = s.size.saturating_sub(here) + SPARE;
        if let Some(free) = free(&lib.movies) && free < needs {
            return no(FULL, format!("Not enough room: this film still needs {:.1} GB, and {:.1} GB are free.", (needs - SPARE) as f64 / 1e9, free.saturating_sub(SPARE) as f64 / 1e9));
        }
        let id = match old {
            Some(id) => id,
            None => {
                let db = lock(&lib.db);
                db.execute("INSERT INTO uploads(name,size,stamp,converted) VALUES(?,?,?,?)", params![name, s.size as i64, s.stamp, s.converted])?;
                db.last_insert_rowid()
            }
        };
        self.take_over(id);
        // a conversion starts from the beginning each time
        if old.is_none() || s.converted { File::create(part(lib, id))?; }
        let stem = Path::new(&name).file_stem().unwrap_or_default().to_string_lossy().to_string();
        let (title, year) = names::title(&stem, 1970 + (library::now() / 31_556_952) as i32);
        Ok(json!({ "id": id, "at": fs::metadata(part(lib, id))?.len(), "title": title, "year": year }))
    }

    /// How much is here. Whoever asks wants to go on, so an older connection that still hangs loses its turn.
    pub fn have(&self, lib: &Library, id: i64) -> Done<Value> {
        if row(lib, id)?.path.is_some() { return no(CLASH, "This film is already complete.") }
        self.take_over(id);
        Ok(json!({ "at": fs::metadata(part(lib, id))?.len() }))
    }

    pub fn write(&self, lib: &Library, id: i64, at: u64, len: u64, body: &mut dyn Read) -> Done<Value> {
        let r = row(lib, id)?;
        if r.path.is_some() { return no(CLASH, "This film is already complete.") }
        let (turn, mine) = self.take_over(id);
        let file = OpenOptions::new().write(true).open(part(lib, id))?;
        if at > file.metadata()?.len() { return no(CLASH, "A part in between is missing.") }
        if !r.converted && at.saturating_add(len) > r.size { return no(WRONG, "This is more than the file holds.") }
        let mut b = vec![0; 64 << 10];
        let (mut to, end) = (at, at.saturating_add(len));
        while to < end {
            let most = (end - to).min(b.len() as u64) as usize;
            // what came before a break stays: the browser goes on after it
            let n = match body.read(&mut b[..most]) { Ok(0) => return no(WRONG, "The connection broke off."), Ok(n) => n, Err(e) if e.kind() == io::ErrorKind::Interrupted => continue, Err(_) => return no(WRONG, "The connection broke off.") };
            let turn = lock(&turn);
            if *turn != mine { return no(CLASH, "Another connection went on with this upload.") }
            file.write_all_at(&b[..n], to)?;
            drop(turn);
            let before = to;
            to += n as u64;
            if before >> 21 != to >> 21 { nudge(&file, (to >> 21 << 21).saturating_sub(2 << 20)) }
        }
        // from here on the browser forgets this part, so it has to survive a power cut
        file.sync_data()?;
        Ok(json!({ "at": to }))
    }

    pub fn picture(&self, lib: &Library, id: i64, role: &str, len: u64, body: &mut dyn Read) -> Done<Value> {
        let to = match row(lib, id)?.path { Some(p) => beside(lib, &p, picture_end(role)), None => picture(lib, id, role) };
        keep_picture(&to, len, body)
    }

    /// A new picture for a movie that is in the library.
    pub fn picture_of(&self, lib: &Library, movie: i64, role: &str, len: u64, body: &mut dyn Read) -> Done<Value> {
        keep_picture(&beside(lib, &path_of(lib, movie)?, picture_end(role)), len, body)
    }

    /// New title, series and so on for a movie that is in the library.
    pub fn save_of(&self, lib: &Arc<Library>, movie: i64, d: Details) -> Done<Value> {
        let _one = lock(&self.placing);
        let path = path_of(lib, movie)?;
        describe(lib, &path, &d.clean(&path))?;
        lib.refresh_now();
        Ok(json!({ "movie": movie }))
    }

    /// Deletes a movie for good, with the files next to it that belong to it alone.
    pub fn delete(&self, lib: &Arc<Library>, movie: i64) -> Done<Value> {
        let _one = lock(&self.placing);
        let path = path_of(lib, movie)?;
        let full = lib.movies.join(&path);
        let around = belongings(&full)?;
        match fs::remove_file(&full) {
            // its disk may only be unplugged, so Ulduz doesn't forget it
            Err(e) if e.kind() == io::ErrorKind::NotFound => { lib.refresh_now(); return no("404 Not Found", "This film is no longer here.") }
            done => done?,
        }
        println!("deleted: {path}");
        for p in around { if let Err(e) = fs::remove_file(&p) { eprintln!("cannot delete {}: {e}", p.display()) } }
        {
            let db = lock(&lib.db);
            for (sql, id) in [("DELETE FROM pictures WHERE movie=?", movie), ("DELETE FROM movies WHERE id=?", movie)] { db.execute(sql, [id])?; }
            db.execute("DELETE FROM uploads WHERE path=?", [&path])?;
        }
        for role in ["cover", "wide"] { for w in crate::pictures::widths(role) { let _ = fs::remove_file(lib.data.join("pictures").join(format!("{movie}-{role}-{w}.webp"))); } }
        lib.publish_now();
        Ok(json!({ "free": free(&lib.movies) }))
    }

    /// Saves title and story. The first time it also puts the complete movie in its place.
    pub fn save(&self, lib: &Arc<Library>, id: i64, d: Details) -> Done<Value> {
        let _one = lock(&self.placing);
        let r = row(lib, id)?;
        let note = d.clean(&r.name);

        let path = match r.path {
            Some(p) => { describe(lib, &p, &note)?; p }
            None => {
                let from = part(lib, id);
                let file = OpenOptions::new().write(true).read(true).open(&from)?;
                let len = file.metadata()?.len();
                if !r.converted && len != r.size { return no(CLASH, "The film is not complete yet.") }
                let ending = library::ending(&r.name);
                if ["mp4", "m4v", "mov"].contains(&ending.as_str()) && !matches!(mp4::read(&file), Ok(mp4::Found::Movie(_))) { return no("422 Unprocessable Content", "This file is damaged, or it is not a film.") }
                file.sync_all()?;
                // the folder is looked at only after a rest, and this movie needs none
                let _ = file.set_modified(SystemTime::now() - Duration::from_secs(library::REST as u64 + 1));
                let stem = free_name(&lib.movies, &file_name(note.title.as_deref().unwrap_or_default(), note.year))?;
                // the movie comes last: when it appears, everything around it is there
                library::write_whole(&lib.movies.join(format!("{stem}.nfo")), nfo::write(None, &note).unwrap_or_default().as_bytes())?;
                for (role, end) in [("cover", ".jpg"), ("wide", "-fanart.jpg")] {
                    let p = picture(lib, id, role);
                    if p.exists() { fs::rename(p, lib.movies.join(format!("{stem}{end}")))? }
                }
                let path = format!("{stem}.{ending}");
                fs::rename(from, lib.movies.join(&path))?;
                lock(&lib.db).execute("UPDATE uploads SET path=? WHERE id=?", params![path, id])?;
                println!("new movie: {path}");
                path
            }
        };
        lib.refresh_now();
        Ok(json!({ "movie": lib.movie_at(&path) }))
    }

    /// Throws away an upload that was not finished. A movie that is in its place stays.
    pub fn drop(&self, lib: &Library, id: i64) -> Done<Value> {
        if row(lib, id)?.path.is_some() { return no(CLASH, "This film is already complete.") }
        self.take_over(id);
        for p in [part(lib, id), picture(lib, id, "cover"), picture(lib, id, "wide")] { let _ = fs::remove_file(p); }
        lock(&lib.db).execute("DELETE FROM uploads WHERE id=?", [id])?;
        Ok(json!({}))
    }
}

/// Starts writing to the disk now. Otherwise the system collects hundreds of MB first and then stands still while it writes them.
#[cfg(target_os = "linux")]
fn nudge(file: &File, from: u64) {
    use std::os::fd::AsRawFd;
    // SAFETY: only a hint about an open file
    unsafe { libc::sync_file_range(file.as_raw_fd(), from as _, 2 << 20, libc::SYNC_FILE_RANGE_WRITE) };
}
#[cfg(not(target_os = "linux"))]
fn nudge(_: &File, _: u64) {}

fn beside(lib: &Library, movie: &str, end: &str) -> PathBuf { lib.movies.join(format!("{}{end}", movie.rsplit_once('.').map_or(movie, |s| s.0))) }

/// "Alien: Covenant", 2017 -> "Alien Covenant (2017)", which every disk accepts.
fn file_name(title: &str, year: Option<i32>) -> String {
    let safe: String = title.chars().map(|c| if c.is_control() || r#"/\:*?"<>|"#.contains(c) { ' ' } else { c }).collect();
    let mut name = safe.split_whitespace().collect::<Vec<_>>().join(" ").trim_start_matches('.').to_string();
    while name.len() > 180 { name.pop(); }
    let name = name.trim_matches([' ', '.']);
    let name = if name.is_empty() { "Movie" } else { name };
    year.map_or_else(|| name.to_string(), |y| format!("{name} ({y})"))
}

/// Never takes a name that is in use, so nothing gets overwritten.
fn free_name(dir: &Path, name: &str) -> io::Result<String> {
    let used: Vec<String> = fs::read_dir(dir)?.filter_map(|e| Some(e.ok()?.file_name().to_string_lossy().to_lowercase())).collect();
    let taken = |n: &str| { let n = n.to_lowercase(); used.iter().any(|u| u.strip_prefix(&n).is_some_and(|r| r.is_empty() || r.starts_with(['.', '-']))) };
    Ok((1..).map(|i| if i == 1 { name.to_string() } else { format!("{name} [{i}]") }).find(|n| !taken(n)).expect("numbers don't end"))
}

impl Details {
    /// What people type, in the shape of the file next to the movie. `file` gives the title if there is none.
    fn clean(self, file: &str) -> Nfo {
        let line = |s: &str| Some(s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().to_string()).filter(|s| !s.is_empty());
        let lines = |all: &[String]| nfo::genres(&all.iter().filter_map(|s| line(s)).take(20).collect::<Vec<_>>());
        let series = line(&self.series);
        Nfo {
            title: line(&self.title).or_else(|| Some(names::title(&Path::new(file).file_stem().unwrap_or_default().to_string_lossy(), 3000).0)),
            year: self.year.filter(|y| (1000..10_000).contains(y)),
            story: Some(self.story.trim().to_string()).filter(|s| !s.is_empty()),
            genres: lines(&self.genres),
            directors: lines(&self.directors),
            part: self.part.filter(|p| series.is_some() && (1..1000).contains(p)),
            series,
        }
    }
}

/// The .nfo, pictures and subtitles of a movie. What another movie in the folder could claim too stays out.
fn belongings(movie: &Path) -> io::Result<Vec<PathBuf>> {
    let stem_of = |name: &str| name.rsplit_once('.').map(|s| s.0.to_string());
    let (Some(dir), Some(name)) = (movie.parent(), movie.file_name().and_then(|n| n.to_str())) else { return Ok(vec![]) };
    let Some(stem) = stem_of(name) else { return Ok(vec![]) };
    let mut near: Vec<String> = fs::read_dir(dir)?.filter_map(|e| e.ok()?.file_name().into_string().ok()).filter(|n| n.starts_with(&stem) && n != name).collect();
    let others: Vec<String> = near.iter().filter(|n| ENDINGS.contains(&library::ending(n).as_str())).filter_map(|n| stem_of(n)).collect();
    near.retain(|n| {
        let (end, rest) = (library::ending(n), &n[stem.len()..]);
        let middle = rest.rsplit_once('.').map_or("", |r| r.0);
        let mine = match end.as_str() {
            "nfo" => middle.is_empty(),
            "jpg" | "jpeg" | "png" | "webp" => ["", "-poster", "-cover", "-thumb", "-fanart", "-backdrop", "-wide"].iter().any(|m| m.eq_ignore_ascii_case(middle)),
            "srt" | "vtt" => rest.starts_with('.'),
            _ => false,
        };
        mine && !others.iter().any(|o| n.starts_with(o.as_str()))
    });
    Ok(near.into_iter().map(|n| dir.join(n)).collect())
}

fn path_of(lib: &Library, movie: i64) -> Done<String> {
    let found: Option<String> = lock(&lib.db).query_row("SELECT path FROM movies WHERE id=? AND here=1", [movie], |r| r.get(0)).optional()?;
    found.ok_or(No("404 Not Found", "This film is no longer here.".into()))
}

/// Writes the file next to a movie.
fn describe(lib: &Library, movie: &str, new: &Nfo) -> Done<()> {
    // it may be called .NFO
    let usual = beside(lib, movie, ".nfo");
    let to = if usual.exists() { usual } else { Some(beside(lib, movie, ".NFO")).filter(|p| p.exists()).unwrap_or(usual) };
    let old = match fs::read(&to) { Ok(b) => Some(b), Err(e) if e.kind() == io::ErrorKind::NotFound => None, Err(e) => return Err(e.into()) };
    let text = match &old {
        None => nfo::write(None, new),
        Some(b) => std::str::from_utf8(b).ok().and_then(|t| nfo::write(Some(t), new)).or_else(|| {
            // somebody's file that Ulduz can't change: it stays under another name
            fs::rename(&to, to.with_extension("nfo.old")).ok()?;
            nfo::write(None, new)
        }),
    };
    let Some(text) = text else { return no(BROKEN, "Ulduz can’t write the file next to this film.") };
    library::write_whole(&to, text.as_bytes())?;
    lib.forget(movie)?;
    Ok(())
}

fn picture_end(role: &str) -> &'static str { if role == "wide" { "-fanart.jpg" } else { ".jpg" } }

fn keep_picture(to: &Path, len: u64, body: &mut dyn Read) -> Done<Value> {
    if len > LARGEST_PICTURE { return no("413 Content Too Large", "This picture is too large.") }
    // in small pieces, like the movies: a large picture would take more memory than all of Ulduz
    let part = to.with_extension("part");
    let copied = (|| {
        let mut start = [0; 3];
        if body.read_exact(&mut start).is_err() { return no(WRONG, "The connection broke off.") }
        if start != [0xff, 0xd8, 0xff] { return no("415 Unsupported Media Type", "This is not a JPEG picture.") }
        let mut file = File::create(&part)?;
        file.write_all(&start)?;
        let mut b = [0; 16 << 10];
        let mut left = len.saturating_sub(3);
        while left > 0 {
            let most = left.min(b.len() as u64) as usize;
            let Ok(n @ 1..) = body.read(&mut b[..most]) else { return no(WRONG, "The connection broke off.") };
            file.write_all(&b[..n])?;
            left -= n as u64;
        }
        Ok(fs::rename(&part, to)?)
    })();
    if copied.is_err() { let _ = fs::remove_file(&part); }
    copied?;
    Ok(json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_names_are_safe_everywhere() {
        for (title, year, want) in [
            ("Alien: Covenant", Some(2017), "Alien Covenant (2017)"), ("../../etc/passwd", None, "etc passwd"), ("...", None, "Movie"), ("", Some(1999), "Movie (1999)"),
            ("What?*", None, "What"), ("a/b\\c\0d", None, "a b c d"), (".hidden", None, "hidden"), ("Əli və Nino", Some(2016), "Əli və Nino (2016)"),
        ] { assert_eq!(file_name(title, year), want) }
        assert!(file_name(&"ə".repeat(500), None).len() <= 180);
    }
}

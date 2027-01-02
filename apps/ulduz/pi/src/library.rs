//! What is in the movie folder. The folder is the truth; SQLite remembers what was read from it.
//! After a change the whole list is written once as a zipped file, and that file is all a visitor needs.
use crate::{mp4, names, nfo, pictures, settings::{NAME, Settings}, turns::{self, Stamp}};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Serialize, Serializer, ser::SerializeSeq};
use std::{
    fs, io,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard, atomic::{AtomicBool, Ordering}},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub const ENDINGS: [&str; 5] = ["mp4", "m4v", "mov", "mkv", "webm"];
const PICTURES: [&str; 4] = ["jpg", "jpeg", "png", "webp"];
/// How deep below the movie folder to look.
const DEEPEST: u32 = 5;
/// A look at the folder this fresh is good enough.
const FRESH: Duration = Duration::from_secs(4);
/// Formats that don't say whether they are complete have to rest this long after the last write.
pub const REST: i64 = 15;

pub struct Library {
    pub movies: PathBuf,
    pub data: PathBuf,
    pub db: Mutex<Connection>,
    scan: Mutex<Scan>,
    scanned: Condvar,
    painting: AtomicBool,
    /// Another folder took its place.
    closed: AtomicBool,
    /// The settings that were the last to name this folder. Another instance may change them at any time.
    seen: Mutex<Stamp>,
}

#[derive(Default)]
struct Scan { running: bool, last: Option<Instant>, /** Also if another instance just looked. */ anyway: bool }

#[derive(Serialize)]
struct Movie {
    id: i64,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    year: Option<i32>,
    #[serde(skip_serializing_if = "is_zero")]
    seconds: f64,
    width: u32,
    height: u32,
    size: i64,
    kind: &'static str,
    codecs: String,
    genres: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    directors: Vec<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    series: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    part: Option<i32>,
    #[serde(skip_serializing_if = "String::is_empty")]
    story: String,
    sound: Vec<String>,
    subtitles: Vec<Subtitle>,
    added: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<Picture>,
    #[serde(skip_serializing_if = "Option::is_none")]
    wide: Option<Picture>,
}
fn is_zero(n: &f64) -> bool { *n == 0.0 }

#[derive(Serialize)]
struct Subtitle { lang: String, forced: bool }

#[derive(Serialize)]
struct Picture { v: String, w: u32, h: u32, tone: String }

/// A movie file with everything that lies next to it.
struct Seen { path: String, size: i64, changed: i64, near: String, subtitles: Vec<String>, cover: Option<String>, wide: Option<String>, nfo: Option<String> }

type Entry = (String, i64, i64);

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
pub fn seconds(t: io::Result<SystemTime>) -> i64 { t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs() as i64) }
pub fn now() -> i64 { seconds(Ok(SystemTime::now())) }
fn millis() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) }

impl Library {
    pub fn open(movies: PathBuf, data: PathBuf) -> Result<Arc<Library>> {
        fs::create_dir_all(data.join("pictures")).with_context(|| format!("cannot write to {}", data.display()))?;
        let one = turns::take(&data, "open")?;
        let db = Connection::open(data.join("ulduz.db"))?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(
            "PRAGMA cache_size=-256; PRAGMA temp_store=MEMORY; PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS movies(
                id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, changed INTEGER NOT NULL, near TEXT NOT NULL,
                title TEXT NOT NULL, year INTEGER, seconds REAL NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, codecs TEXT NOT NULL,
                genres TEXT NOT NULL, story TEXT NOT NULL, sound TEXT NOT NULL, subtitles TEXT NOT NULL, added INTEGER NOT NULL, here INTEGER NOT NULL DEFAULT 1);
            CREATE TABLE IF NOT EXISTS uploads(
                id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, size INTEGER NOT NULL, stamp TEXT NOT NULL, converted INTEGER NOT NULL, path TEXT);
            CREATE TABLE IF NOT EXISTS pictures(
                movie INTEGER NOT NULL, role TEXT NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL, length INTEGER NOT NULL, stamp TEXT NOT NULL,
                made TEXT NOT NULL DEFAULT '', w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0, tone TEXT NOT NULL DEFAULT '', PRIMARY KEY(movie, role)) WITHOUT ROWID;
            -- which folder the films are from, and when somebody was the last to look there
            CREATE TABLE IF NOT EXISTS looked(one INTEGER PRIMARY KEY CHECK(one=1), folder TEXT NOT NULL, at INTEGER NOT NULL);",
        )?;
        if db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 1 {
            // the first look after this reads every movie again, because its file may name a director or a series
            db.execute_batch("BEGIN; ALTER TABLE movies ADD COLUMN directors TEXT NOT NULL DEFAULT '[]'; ALTER TABLE movies ADD COLUMN series TEXT NOT NULL DEFAULT ''; ALTER TABLE movies ADD COLUMN part INTEGER; UPDATE movies SET near='?'; PRAGMA user_version=1; COMMIT")?;
        }
        drop(one);
        let seen = Mutex::new(turns::stamp(&data.join(NAME)));
        let lib = Arc::new(Library { movies, data, db: Mutex::new(db), scan: Mutex::default(), scanned: Condvar::new(), painting: AtomicBool::new(false), closed: AtomicBool::new(false), seen });
        lib.publish()?;
        Ok(lib)
    }

    /// Looks at the folder again unless somebody just did, and waits for it, but not for long: the first look at a big folder takes a while.
    pub fn refresh(self: &Arc<Self>, patience: Duration) {
        if self.is_closed() || !self.movies.is_dir() { return }
        let mut scan = lock(&self.scan);
        if !scan.running {
            if scan.last.is_some_and(|t| t.elapsed() < FRESH) { return }
            scan.running = true;
            let anyway = std::mem::take(&mut scan.anyway);
            let lib = self.clone();
            let started = std::thread::Builder::new().name("scan".into()).stack_size(512 << 10).spawn(move || {
                // the flag must fall even if a strange file makes the scan panic
                let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| lib.look_in_turn(anyway)));
                match done { Ok(Err(e)) => eprintln!("cannot read the movie folder: {e:#}"), Err(_) => eprintln!("reading the movie folder broke off"), _ => {} }
                { let mut scan = lock(&lib.scan); scan.running = false; scan.last = Some(Instant::now()) }
                lib.scanned.notify_all();
                lib.paint();
            });
            if started.is_err() { scan.running = false; return }
        }
        drop(self.scanned.wait_timeout_while(scan, patience, |s| s.running));
    }

    /// Whether this instance or another one has another folder by now.
    fn is_closed(&self) -> bool {
        if self.closed.load(Ordering::Acquire) { return true }
        let mut seen = lock(&self.seen);
        let now = turns::stamp(&self.data.join(NAME));
        if *seen == now { return false }
        if Settings::read(&self.data).is_ok_and(|s| s.folder.is_some_and(|f| f != self.movies)) { self.close(); return true }
        *seen = now;
        false
    }
    /// Ends all work on this folder. Whoever looks at the next one waits for that, and then hides the films of this one.
    pub fn close(&self) { self.closed.store(true, Ordering::Release) }

    /// How many movies there are, and how many bytes they take.
    pub fn sums(&self) -> (i64, i64) { lock(&self.db).query_row("SELECT count(*), coalesce(sum(size), 0) FROM movies WHERE here=1", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap_or_default() }

    /// Looks at the folder now, also if somebody just did. For changes that Ulduz made itself.
    pub fn refresh_now(self: &Arc<Self>) {
        let patience = Duration::from_secs(20);
        {
            // a look that already runs may have passed the place of the change
            let (mut scan, _) = self.scanned.wait_timeout_while(lock(&self.scan), patience, |s| s.running).unwrap_or_else(|e| e.into_inner());
            scan.last = None;
            scan.anyway = true;
        }
        self.refresh(patience);
    }

    /// Writes the list again after a change that needs no look at the folder.
    pub fn publish_now(&self) { if let Err(e) = self.publish() { eprintln!("cannot write the list: {e:#}") } }

    pub fn movie_at(&self, path: &str) -> Option<i64> { lock(&self.db).query_row("SELECT id FROM movies WHERE path=? AND here=1", [path], |r| r.get(0)).optional().ok()? }

    /// Makes the next look read this movie again, even if its files look the same from outside.
    pub fn forget(&self, path: &str) -> rusqlite::Result<usize> { lock(&self.db).execute("UPDATE movies SET near='?' WHERE path=?", [path]) }

    /// Whether the list will change by itself in a moment.
    pub fn busy(&self) -> bool { lock(&self.scan).running || self.painting.load(Ordering::Relaxed) }
    fn list_file(&self) -> PathBuf { self.data.join("library.json.gz") }
    /// The list that visitors get, and its tag. Any instance may have written it, and each new one is another file.
    pub fn list(&self) -> Option<(String, fs::File, u64)> {
        let f = fs::File::open(self.list_file()).ok()?;
        let m = f.metadata().ok()?;
        Some((format!("\"{:x}-{:x}{:08x}-{:x}\"", m.ino(), m.mtime(), m.mtime_nsec(), m.len()), f, m.len()))
    }

    pub fn movie_file(&self, id: i64) -> Option<PathBuf> {
        let path: String = lock(&self.db).query_row("SELECT path FROM movies WHERE id=? AND here=1", [id], |r| r.get(0)).optional().ok()??;
        Some(self.movies.join(path))
    }
    pub fn subtitle_file(&self, id: i64, n: usize) -> Option<PathBuf> {
        let list: String = lock(&self.db).query_row("SELECT subtitles FROM movies WHERE id=? AND here=1", [id], |r| r.get(0)).optional().ok()??;
        serde_json::from_str::<Vec<String>>(&list).ok()?.get(n).map(|p| self.movies.join(p))
    }

    /// One instance looks at a time, and what one found is good for all.
    fn look_in_turn(&self, anyway: bool) -> Result<()> {
        let _one = turns::take(&self.data, "scan")?;
        if self.is_closed() { return Ok(()) }
        let folder = self.movies.to_string_lossy();
        let last: Option<(String, i64)> = lock(&self.db).query_row("SELECT folder, at FROM looked", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let same = last.as_ref().is_none_or(|l| l.0 == folder);
        if same && !anyway && last.is_some_and(|l| (0..FRESH.as_millis() as i64).contains(&(millis() - l.1))) { return Ok(()) }
        let noted = |at: i64| lock(&self.db).execute("INSERT INTO looked(one,folder,at) VALUES(1,?1,?2) ON CONFLICT(one) DO UPDATE SET folder=?1,at=?2", params![folder, at]);
        if !same {
            // the films of the old folder hide until somebody comes back to it
            lock(&self.db).execute("UPDATE movies SET here=0", [])?;
            noted(0)?;
            self.publish()?;
        }
        self.look()?;
        if !self.is_closed() { noted(millis())?; }
        Ok(())
    }

    fn look(&self) -> Result<()> {
        // a movie that is gone stays in the database: often its disk is only unplugged, and it should come back as it was
        let mut changed = false;
        let mut published = Instant::now();
        let mut still_here: Vec<i64> = Vec::new();
        // one movie at a time: a list of all of them would leave a hole in the memory that never closes again
        walk(&self.movies, "", 0, &mut |s| -> Result<()> {
            if self.is_closed() { return Ok(()) }
            let old: Option<(i64, i64, i64, String, bool)> = lock(&self.db)
                .prepare_cached("SELECT id, size, changed, near, here FROM movies WHERE path=?")?
                .query_row([&s.path], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
                .optional()?;
            if let Some((id, size, when, near, here)) = &old && (*size, *when, near) == (s.size, s.changed, &s.near) {
                still_here.push(*id);
                if !here { lock(&self.db).execute("UPDATE movies SET here=1 WHERE id=?", [id])?; changed = true }
                return Ok(());
            }
            match self.learn(&s) {
                Ok(Some(id)) => { still_here.push(id); changed = true }
                Ok(None) => {}
                Err(e) => eprintln!("cannot read {}: {e:#}", s.path),
            }
            // a big folder fills the page bit by bit
            if changed && published.elapsed() > Duration::from_secs(3) { self.publish()?; published = Instant::now() }
            Ok(())
        }).with_context(|| self.movies.display().to_string())?;
        if self.is_closed() { return Ok(()) }
        still_here.sort_unstable();
        let here: Vec<i64> = lock(&self.db).prepare_cached("SELECT id FROM movies WHERE here=1")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in here {
            if still_here.binary_search(&id).is_err() { lock(&self.db).execute("UPDATE movies SET here=0 WHERE id=?", [id])?; changed = true }
        }
        if changed {
            self.publish()?;
            println!("{} films", still_here.len());
        }
        let _ = lock(&self.db).execute_batch("PRAGMA shrink_memory");
        Ok(())
    }

    /// Reads one new or changed movie. None means that it is still being copied.
    fn learn(&self, s: &Seen) -> Result<Option<i64>> {
        let full = self.movies.join(&s.path);
        let ending = ending(&s.path);
        let mut info = mp4::Info::default();
        if ["mp4", "m4v", "mov"].contains(&ending.as_str()) {
            match mp4::read(&fs::File::open(&full)?)? { mp4::Found::Movie(i) => info = *i, mp4::Found::Incomplete => return Ok(None) }
        } else if (0..REST).contains(&(now() - s.changed)) { return Ok(None) }

        let note = s.nfo.as_ref().and_then(|p| fs::read(self.movies.join(p)).ok()).map(|b| nfo::read(&String::from_utf8_lossy(&b))).unwrap_or_default();
        let stem = Path::new(&s.path).file_stem().unwrap_or_default().to_string_lossy().to_string();
        let (title, year) = names::title(&stem, 1970 + (now() / 31_556_952) as i32);
        let title = note.title.unwrap_or(title);
        let year = note.year.or(year).or(info.year);
        let genres = if note.genres.is_empty() { nfo::genres(info.genre.as_slice()) } else { note.genres };
        let story = note.story.or(info.story).unwrap_or_default();

        let mut db = lock(&self.db);
        let t = db.transaction()?;
        let id: i64 = t.query_row(
            "INSERT INTO movies(path,size,changed,near,title,year,seconds,width,height,codecs,genres,story,sound,subtitles,added,directors,series,part) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)
             ON CONFLICT(path) DO UPDATE SET size=?2,changed=?3,near=?4,title=?5,year=?6,seconds=?7,width=?8,height=?9,codecs=?10,genres=?11,story=?12,sound=?13,subtitles=?14,directors=?16,series=?17,part=?18,here=1 RETURNING id",
            params![s.path, s.size, s.changed, s.near, title, year, info.seconds, info.width, info.height, info.codecs.join(","), serde_json::to_string(&genres)?, story, serde_json::to_string(&info.sound)?, serde_json::to_string(&s.subtitles)?, now(), serde_json::to_string(&note.directors)?, note.series.unwrap_or_default(), note.part],
            |r| r.get(0),
        )?;
        let inner = info.cover.map(|(at, len)| (&s.path, at, len));
        for (role, source) in [("cover", s.cover.as_ref().map(|c| (c, 0, 0)).or(inner)), ("wide", s.wide.as_ref().map(|c| (c, 0, 0)))] {
            let Some((path, at, len)) = source else { t.execute("DELETE FROM pictures WHERE movie=? AND role=?", params![id, role])?; continue };
            let m = fs::metadata(self.movies.join(path))?;
            let stamp = format!("{:x}{:x}", seconds(m.modified()), m.len() & 0xffff);
            t.execute(
                "INSERT INTO pictures(movie,role,source,at,length,stamp) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT DO UPDATE SET source=?3,at=?4,length=?5,stamp=?6",
                params![id, role, path, at as i64, len as i64, stamp],
            )?;
        }
        t.commit()?;
        Ok(Some(id))
    }

    /// Writes the list that visitors get.
    fn publish(&self) -> Result<()> {
        // whoever reads the films last writes the list last
        let _one = turns::take(&self.data, "list")?;
        let db = lock(&self.db);
        // sorts only the numbers and then goes movie by movie, so a large library needs no more memory than a small one
        let order: Vec<i64> = db.prepare_cached("SELECT id FROM movies WHERE here=1 ORDER BY added DESC, changed DESC, id DESC")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
        let mut one = db.prepare_cached("SELECT id,path,size,title,year,seconds,width,height,codecs,genres,story,sound,subtitles,added,directors,series,part FROM movies WHERE id=?")?;
        let mut look = db.prepare_cached("SELECT made, w, h, tone FROM pictures WHERE movie=? AND role=? AND made<>'' AND w>0")?;
        let mut json = serde_json::Serializer::new(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default()));
        let mut list = json.serialize_seq(None)?;
        for id in order {
            let mut picture = |role: &str| look.query_row(params![id, role], |r| Ok(Picture { v: r.get(0)?, w: r.get(1)?, h: r.get(2)?, tone: r.get(3)? })).optional();
            let (cover, wide) = (picture("cover")?, picture("wide")?);
            let movie = one.query_row([id], |r| {
                let path: String = r.get(1)?;
                let texts = |i| r.get::<_, String>(i).map(|s| serde_json::from_str::<Vec<String>>(&s).unwrap_or_default());
                Ok(Movie {
                    id,
                    kind: kind(&ending(&path)),
                    size: r.get(2)?,
                    title: r.get(3)?,
                    year: r.get(4)?,
                    seconds: r.get(5)?,
                    width: r.get(6)?,
                    height: r.get(7)?,
                    codecs: r.get(8)?,
                    genres: texts(9)?,
                    story: r.get(10)?,
                    sound: texts(11)?,
                    subtitles: texts(12)?.iter().map(|s| { let (lang, forced) = names::subtitle(middle(&path, s)); Subtitle { lang, forced } }).collect(),
                    added: r.get(13)?,
                    directors: texts(14)?,
                    series: r.get(15)?,
                    part: r.get(16)?,
                    cover,
                    wide,
                })
            })?;
            list.serialize_element(&movie)?;
        }
        list.end()?;
        let body = json.into_inner().finish()?;
        // the same list stays the same file, so nobody gets it again for nothing
        if fs::read(self.list_file()).is_ok_and(|old| old == body) { return Ok(()) }
        // visitors may be reading the old file, so the new one takes its place in one step
        write_whole(&self.list_file(), &body)?;
        Ok(())
    }

    /// Makes the pictures that are missing, one after the other, in a program of its own: opening a large photo takes much memory for a moment.
    fn paint(self: &Arc<Self>) {
        if self.painting.swap(true, Ordering::AcqRel) { return }
        // another instance may be at it. Afterwards nothing is left to do, and until then visitors here hear that more will come
        let _one = turns::take(&self.data, "paint").inspect_err(|e| eprintln!("cannot wait for the other instances: {e}"));
        let mut published = Instant::now();
        let mut open = false;
        while !self.is_closed() {
            type Job = (i64, String, String, i64, i64, String);
            let job: Option<Job> = lock(&self.db)
                .query_row("SELECT p.movie,p.role,p.source,p.at,p.length,p.stamp FROM pictures p JOIN movies m ON m.id=p.movie WHERE p.made<>p.stamp AND m.here=1 ORDER BY p.role, m.added DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
                .optional()
                .unwrap_or_else(|e| { eprintln!("cannot read the list of pictures: {e}"); None });
            let Some((id, role, source, at, length, stamp)) = job else { break };
            let made = pictures::make_apart(&self.movies.join(&source), at as u64, length as u64, &self.data.join("pictures").join(format!("{id}-{role}")), pictures::widths(&role));
            // no memory or no room for the helper right now says nothing about the picture: the next look at the folder tries again
            if let Err(e) = &made && e.is::<io::Error>() { eprintln!("cannot make pictures now: {e}"); break }
            let (w, h, tone) = made.unwrap_or_else(|e| { eprintln!("cannot make a picture from {source}: {e:#}"); (0, 0, String::new()) });
            // a picture that failed is noted too, or it would be tried again for ever
            let noted = lock(&self.db).execute("UPDATE pictures SET made=?,w=?,h=?,tone=? WHERE movie=? AND role=?", params![stamp, w, h, tone, id, role]);
            if let Err(e) = noted { eprintln!("cannot note a picture: {e}"); break }
            open = true;
            if published.elapsed() > Duration::from_secs(3) { let _ = self.publish(); published = Instant::now(); open = false }
        }
        if open && !self.is_closed() && let Err(e) = self.publish() { eprintln!("cannot write the list: {e:#}") }
        self.painting.store(false, Ordering::Release);
    }
}

pub fn write_whole(path: &Path, body: &[u8]) -> io::Result<()> {
    let part = path.with_extension("part");
    fs::write(&part, body)?;
    fs::rename(part, path)
}

pub fn ending(path: &str) -> String { Path::new(path).extension().unwrap_or_default().to_string_lossy().to_lowercase() }

pub fn kind(ending: &str) -> &'static str {
    // browsers refuse the official name of .mov files and play them under this one
    match ending { "mkv" => "video/x-matroska", "webm" => "video/webm", _ => "video/mp4" }
}

/// The part of a subtitle's name between the movie's name and the ending.
fn middle<'a>(movie: &str, subtitle: &'a str) -> &'a str {
    let stem = movie.rsplit_once('.').map_or(movie, |s| s.0);
    subtitle.strip_prefix(stem).and_then(|r| r.rsplit_once('.')).map_or("", |r| r.0)
}

fn walk(dir: &Path, base: &str, depth: u32, found: &mut dyn FnMut(Seen) -> Result<()>) -> Result<()> {
    let mut files: Vec<Entry> = Vec::new();
    for e in fs::read_dir(dir)? {
        let Ok(e) = e else { continue };
        let Ok(name) = e.file_name().into_string() else { eprintln!("skipped, its name is not valid text: {}", e.path().display()); continue };
        if name.starts_with('.') { continue }
        // follows links, so a folder may point to another disk
        let Ok(m) = fs::metadata(e.path()) else { continue };
        if m.is_dir() {
            if depth < DEEPEST && let Err(e) = walk(&e.path(), &format!("{base}{name}/"), depth + 1, found) { eprintln!("cannot read {base}{name}: {e:#}") }
        } else { files.push((name, m.len() as i64, seconds(m.modified()))) }
    }
    files.sort();
    for (name, size, changed) in &files {
        if !ENDINGS.contains(&ending(name).as_str()) || *size == 0 { continue }
        let stem = &name[..name.len() - ending(name).len() - 1];
        // everything that starts with the movie's name; sorted, so it is one run of the list
        let from = files.partition_point(|f| f.0.as_str() < stem);
        let near: Vec<&Entry> = files[from..].iter().take_while(|f| f.0.starts_with(stem)).filter(|f| f.0 != *name).collect();
        let picture = |suffixes: &[&str]| {
            let mut all = suffixes.iter().flat_map(|s| near.iter().filter(move |f| f.0[stem.len()..].rsplit_once('.').is_some_and(|(mid, end)| mid.eq_ignore_ascii_case(s) && PICTURES.contains(&end.to_lowercase().as_str()))));
            all.next().map(|f| (*f).clone())
        };
        let cover = picture(&["", "-poster", "-cover", "-thumb"]);
        let wide = picture(&["-fanart", "-backdrop", "-wide"]);
        let nfo = near.iter().find(|f| f.0[stem.len()..].eq_ignore_ascii_case(".nfo")).map(|f| (*f).clone());
        let subtitles: Vec<Entry> = near.iter().filter(|f| f.0[stem.len()..].starts_with('.') && ["srt", "vtt"].contains(&ending(&f.0).as_str())).map(|f| (*f).clone()).collect();
        let near = cover.iter().chain(&wide).chain(&nfo).chain(&subtitles).map(|(n, s, c)| format!("{n}:{s}:{c}")).collect::<Vec<_>>().join("|");
        let full = |e: Entry| format!("{base}{}", e.0);
        found(Seen { path: format!("{base}{name}"), size: *size, changed: *changed, near, subtitles: subtitles.into_iter().map(full).collect(), cover: cover.map(full), wide: wide.map(full), nfo: nfo.map(full) })?;
    }
    Ok(())
}

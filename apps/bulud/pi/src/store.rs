//! What is where. The files on the disk are the truth: each person has a folder with plain files and their real names. The
//! database only remembers what a disk can't say, such as stars, shares and earlier versions, and makes searching quick.
//! Somebody may change files on the disk directly. A folder is compared with the disk each time somebody opens it.
use crate::{http::{No, Result, bad, denied, missing, no}, settings::{NAME, Settings}, turns::{self, Stamp, Turn, Writer}};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    ops::Deref,
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// Of Bulud itself: the trash, earlier versions, small pictures and unfinished uploads. On the same disk, so that moving costs nothing.
pub const OWN: &str = ".bulud";
const PARTS: [&str; 4] = ["trash", "versions", "small", "parts"];
/// Stays free, or the whole device gets into trouble.
pub const SPARE: u64 = 200 << 20;
const MOST_VERSIONS: usize = 10;
/// Programs save again and again while somebody types. Those in between are not worth keeping.
const SAME_WORK: i64 = 5 * 60_000;
const TRASH_DAYS: i64 = 30;
/// What happened stays known for so long, and so many lines of it at most.
const ACT_DAYS: i64 = 180;
const MOST_ACTS: i64 = 20_000;
/// What one person does in a row becomes one line.
const IN_A_ROW: i64 = 10 * 60_000;
pub const DAY: i64 = 86_400_000;
const DEEPEST: u32 = 64;

pub fn now() -> i64 { ms(SystemTime::now()) }
fn ms(t: SystemTime) -> i64 { t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) }
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

/// (all, free) bytes of the disk below a folder.
pub fn disk(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::ffi::OsStrExt;
    let p = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: the path ends with a zero byte, and the call fills in all of `s` if it says 0
    unsafe {
        let mut s = std::mem::zeroed::<libc::statvfs>();
        (libc::statvfs(p.as_ptr(), &mut s) == 0).then(|| (s.f_blocks as u64 * s.f_frsize as u64, s.f_bavail as u64 * s.f_frsize as u64))
    }
}

#[derive(Clone, Debug)]
pub struct Item { pub id: i64, pub owner: i64, pub parent: i64, pub name: String, pub dir: bool, pub size: i64, pub changed: i64, pub star: bool, pub trash: i64 }
pub const ITEM: &str = "id, owner, parent, name, dir, size, changed, star, trash";
pub fn item(r: &Row) -> rusqlite::Result<Item> { Ok(Item { id: r.get(0)?, owner: r.get(1)?, parent: r.get(2)?, name: r.get(3)?, dir: r.get(4)?, size: r.get(5)?, changed: r.get(6)?, star: r.get(7)?, trash: r.get(8)? }) }
impl Item {
    pub fn tag(&self) -> String { format!("\"{:x}-{:x}\"", self.changed, self.size) }
    pub fn json(&self) -> Value { json!({ "id": self.id, "name": self.name, "dir": self.dir, "size": self.size, "changed": self.changed, "star": self.star, "parent": self.parent }) }
}

#[derive(Clone, Copy, PartialEq, PartialOrd, Debug)]
pub enum Right { Look, Change, Own }

/// Every instance looks at `seen` before it works, so what one of them changed in the settings counts for all at once.
pub struct Store { pub data: PathBuf, db: Mutex<Connection>, turn: Turn, set: RwLock<Settings>, seen: Mutex<Stamp> }

/// The database, for one thread of one instance at a time. The same goes for the files that people keep: nobody moves,
/// adds or deletes one without this.
pub struct Db<'a> { db: MutexGuard<'a, Connection>, turn: &'a Turn }
impl Deref for Db<'_> { type Target = Connection; fn deref(&self) -> &Connection { &self.db } }
impl Drop for Db<'_> { fn drop(&mut self) { self.turn.end() } }

/// A name that every computer can keep.
pub fn good_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." || name.len() > 250 || name.chars().any(|c| c == '/' || c.is_control()) { return bad("This name doesn't work. Leave out the / and keep it short") }
    Ok(name)
}
/// "a.txt", 2 gives "a (2).txt".
pub fn numbered(name: &str, n: u32) -> String {
    let (base, ending) = match name.rfind('.') { Some(dot) if dot > 0 => name.split_at(dot), _ => (name, "") };
    format!("{base} ({n}){ending}")
}

impl Store {
    pub fn open(data: &Path) -> anyhow::Result<Store> {
        let turn = Turn::new(data, "data")?;
        turn.begin();
        let store = Self::open_now(data, turn);
        if let Ok(s) = &store { s.turn.end() }
        store
    }
    fn open_now(data: &Path, turn: Turn) -> anyhow::Result<Store> {
        let db = Connection::open(data.join("bulud.db"))?;
        db.busy_timeout(Duration::from_secs(5))?;
        // little memory, and few writes: a card wears out
        db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -400; PRAGMA wal_autocheckpoint = 250; PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS people (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', surname TEXT NOT NULL DEFAULT '', lock TEXT, must INTEGER NOT NULL DEFAULT 0,
                most INTEGER NOT NULL, off INTEGER NOT NULL DEFAULT 0, made INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0, photo INTEGER NOT NULL DEFAULT 0, language TEXT NOT NULL DEFAULT '', code TEXT, code_on INTEGER NOT NULL DEFAULT 0, code_last INTEGER NOT NULL DEFAULT 0, start TEXT, start_until INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS sessions (ticket TEXT PRIMARY KEY, person INTEGER NOT NULL REFERENCES people ON DELETE CASCADE, agent TEXT NOT NULL, made INTEGER NOT NULL, seen INTEGER NOT NULL) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS keys (id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people ON DELETE CASCADE, label TEXT NOT NULL, ha1 TEXT NOT NULL, made INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, owner INTEGER NOT NULL REFERENCES people ON DELETE CASCADE, parent INTEGER NOT NULL, name TEXT NOT NULL, low TEXT NOT NULL, dir INTEGER NOT NULL, size INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL, star INTEGER NOT NULL DEFAULT 0, trash INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, photo INTEGER NOT NULL DEFAULT 0);
            CREATE INDEX IF NOT EXISTS items_in ON items (parent, owner, trash, name);
            CREATE INDEX IF NOT EXISTS items_new ON items (owner, trash, dir, changed, size);
            CREATE INDEX IF NOT EXISTS items_photo ON items (owner, changed) WHERE photo > 0;
            CREATE INDEX IF NOT EXISTS items_cover ON items (parent, changed) WHERE photo = 1 AND trash = 0;
            CREATE TABLE IF NOT EXISTS shares (item INTEGER NOT NULL REFERENCES items ON DELETE CASCADE, person INTEGER NOT NULL REFERENCES people ON DELETE CASCADE, change INTEGER NOT NULL, made INTEGER NOT NULL, PRIMARY KEY (person, item)) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS shares_item ON shares (item);
            CREATE TABLE IF NOT EXISTS links (id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, item INTEGER NOT NULL UNIQUE REFERENCES items ON DELETE CASCADE, until INTEGER NOT NULL, lock TEXT, made INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, item INTEGER NOT NULL, owner INTEGER NOT NULL, size INTEGER NOT NULL, changed INTEGER NOT NULL, who INTEGER NOT NULL, made INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS versions_item ON versions (item);
            CREATE INDEX IF NOT EXISTS versions_owner ON versions (owner, size);
            CREATE TABLE IF NOT EXISTS acts (id INTEGER PRIMARY KEY, made INTEGER NOT NULL, who INTEGER NOT NULL, owner INTEGER NOT NULL REFERENCES people ON DELETE CASCADE, item INTEGER NOT NULL, parent INTEGER NOT NULL, what TEXT NOT NULL, name TEXT NOT NULL, more TEXT NOT NULL, whom INTEGER NOT NULL, many INTEGER NOT NULL DEFAULT 1);
            CREATE INDEX IF NOT EXISTS acts_owner ON acts (owner, made);
            CREATE INDEX IF NOT EXISTS acts_item ON acts (item, made);
            CREATE INDEX IF NOT EXISTS acts_whom ON acts (whom, made) WHERE whom > 0;
            CREATE TABLE IF NOT EXISTS looks (person INTEGER PRIMARY KEY REFERENCES people ON DELETE CASCADE, made INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS backs (person INTEGER PRIMARY KEY REFERENCES people ON DELETE CASCADE, made INTEGER NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, dark INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS uploads (id INTEGER PRIMARY KEY AUTOINCREMENT, person INTEGER NOT NULL REFERENCES people ON DELETE CASCADE, parent INTEGER NOT NULL, owner INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, changed INTEGER NOT NULL, instead INTEGER NOT NULL DEFAULT 0, made INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS keep (name TEXT PRIMARY KEY, value NOT NULL) WITHOUT ROWID;")?;
        fs::set_permissions(data.join("bulud.db"), fs::Permissions::from_mode(0o600))?;
        let seen = turns::stamp(&data.join(NAME));
        let store = Store { data: data.into(), db: Mutex::new(db), turn, set: RwLock::new(Settings::read(data)?), seen: Mutex::new(seen) };
        Self::ready(&store.base())?;
        Ok(store)
    }
    /// Makes its own folders, if the disk is there.
    fn ready(base: &Path) -> std::io::Result<()> {
        if base.is_dir() { for part in PARTS { fs::create_dir_all(base.join(OWN).join(part))? } }
        Ok(())
    }
    pub fn db(&self) -> Db<'_> {
        let db = lock(&self.db);
        self.turn.begin();
        self.look();
        Db { db, turn: &self.turn }
    }
    /// Takes over the settings if they changed. Only somebody with the database changes them, so they stay as long as one has it.
    fn look(&self) {
        let mut seen = lock(&self.seen);
        let now = turns::stamp(&self.data.join(NAME));
        if *seen == now { return }
        match Settings::read(&self.data) { Ok(s) => { *self.set.write().unwrap_or_else(|e| e.into_inner()) = s; *seen = now } Err(e) => eprintln!("{e:#}") }
    }
    fn settings(&self) -> Settings { self.set.read().unwrap_or_else(|e| e.into_inner()).clone() }
    /// Whether somebody has chosen a folder.
    pub fn is_set(&self) -> bool { self.look(); self.settings().folder.is_some() }
    /// Until then, it looks at a folder that does not exist.
    pub fn base(&self) -> PathBuf { self.settings().folder.unwrap_or_else(|| self.data.join("no-folder-yet")) }
    /// A browser that says no language gets the one of Pi Remote.
    pub fn speak(&self, language: &str) {
        if !["en", "de", "az"].contains(&language) || self.settings().language == language { return }
        let _db = self.db();
        let new = Settings { language: language.into(), ..self.settings() };
        // the file is there only once somebody has chosen, see `NAME`
        if new.folder.is_none() { *self.set.write().unwrap_or_else(|e| e.into_inner()) = new }
        else if let Err(e) = new.save(&self.data) { eprintln!("{e:#}") }
    }
    /// What all instances have to know alike. The first one that asks makes it up.
    pub fn kept(&self, name: &str, make: impl FnOnce() -> Result<String>) -> Result<String> {
        let db = self.db();
        let known: Option<String> = db.query_row("SELECT value FROM keep WHERE name = ?", [name], |r| r.get(0)).optional()?;
        if let Some(v) = known { return Ok(v) }
        let new = make()?;
        db.execute("INSERT INTO keep (name, value) VALUES (?, ?)", [name, &new])?;
        Ok(new)
    }
    /// Whether nobody did this today. Then it is up to whoever asked.
    pub fn is_due(&self, name: &str) -> Result<bool> {
        Ok(self.db().execute("INSERT INTO keep (name, value) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET value = ?2 WHERE abs(value - ?2) >= ?3", params![name, now(), DAY])? > 0)
    }
    pub fn own(&self, part: &str) -> PathBuf { self.base().join(OWN).join(part) }
    /// The files have to be there already, or there are none yet.
    pub fn move_to(&self, base: PathBuf) -> Result<()> {
        let db = self.db();
        let with_files: Vec<String> = db.prepare("SELECT username FROM people WHERE id IN (SELECT owner FROM items)")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        if let Some(name) = with_files.iter().find(|n| !base.join(n).is_dir()) { return bad(&format!("First move everything from {} to this folder. {name} is not there yet", self.base().display())) }
        Self::ready(&base)?;
        for name in db.prepare("SELECT username FROM people")?.query_map([], |r| r.get::<_, String>(0))?.flatten() { fs::create_dir_all(base.join(name))? }
        Settings { folder: Some(base), ..self.settings() }.save(&self.data)?;
        // the others see it once they have the database
        self.look();
        Ok(())
    }

    // ---- finding things

    pub fn get(&self, db: &Connection, id: i64) -> Result<Item> { db.prepare_cached(&format!("SELECT {ITEM} FROM items WHERE id = ?"))?.query_row([id], item).optional()?.map_or_else(missing, Ok) }
    pub fn child(&self, db: &Connection, owner: i64, parent: i64, name: &str) -> Result<Option<Item>> {
        // as Windows and macOS see it, "A.txt" and "a.txt" are the same
        let same: Vec<Item> = db.prepare_cached(&format!("SELECT {ITEM} FROM items WHERE owner = ? AND parent = ? AND trash = 0 AND low = ?"))?.query_map(params![owner, parent, name.to_lowercase()], item)?.collect::<rusqlite::Result<_>>()?;
        Ok(same.iter().find(|i| i.name == name).or(same.first()).cloned())
    }
    /// From the outermost folder to the item itself.
    pub fn chain(&self, db: &Connection, id: i64) -> Result<Vec<Item>> {
        let mut all = vec![];
        let mut at = id;
        while at != 0 {
            let one = self.get(db, at)?;
            // what lies in the trash has no folder any more
            at = if one.trash == one.id { 0 } else { one.parent };
            all.push(one);
            if all.len() > 200 { return missing() }
        }
        all.reverse();
        Ok(all)
    }
    pub fn home(&self, db: &Connection, owner: i64) -> Result<PathBuf> {
        let name: String = db.prepare_cached("SELECT username FROM people WHERE id = ?")?.query_row([owner], |r| r.get(0)).optional()?.map_or_else(missing, Ok)?;
        Ok(self.base().join(name))
    }
    /// Where something lies on the disk. 0 is the folder of the person.
    pub fn path(&self, db: &Connection, owner: i64, id: i64) -> Result<PathBuf> {
        let chain = self.chain(db, id)?;
        let mut names = chain.iter();
        let mut path = match chain.first() {
            Some(first) if first.trash == first.id => { names.next(); self.own("trash").join(first.id.to_string()) }
            _ => self.home(db, owner)?,
        };
        path.extend(names.map(|i| &i.name));
        Ok(path)
    }
    /// What a person may do with something, or an error if they may not even see it.
    pub fn right(&self, db: &Connection, person: i64, id: i64) -> Result<(Item, Right)> {
        let chain = self.chain(db, id)?;
        let Some(last) = chain.last().cloned() else { return missing() };
        if last.owner == person { return Ok((last, Right::Own)) }
        if last.trash != 0 { return missing() }
        let mut right: Option<Right> = None;
        for i in &chain {
            let change: Option<bool> = db.prepare_cached("SELECT change FROM shares WHERE person = ? AND item = ?")?.query_row([person, i.id], |r| r.get(0)).optional()?;
            if let Some(change) = change { let r = if change { Right::Change } else { Right::Look }; if right.is_none_or(|best| r > best) { right = Some(r) } }
        }
        right.map_or_else(missing, |r| Ok((last, r)))
    }
    pub fn may(&self, db: &Connection, person: i64, id: i64, least: Right) -> Result<Item> { let (i, r) = self.right(db, person, id)?; if r >= least { Ok(i) } else { denied() } }
    /// The folder where something new may go: its owner and its id.
    pub fn target(&self, db: &Connection, person: i64, id: i64) -> Result<(i64, i64)> {
        if id == 0 { return Ok((person, 0)) }
        let i = self.may(db, person, id, Right::Change)?;
        if !i.dir || i.trash != 0 { return missing() }
        Ok((i.owner, i.id))
    }

    // ---- room

    pub fn used(&self, db: &Connection, person: i64) -> Result<i64> {
        Ok(db.prepare_cached("SELECT (SELECT coalesce(sum(size), 0) FROM items WHERE owner = ?1) + (SELECT coalesce(sum(size), 0) FROM versions WHERE owner = ?1)")?.query_row([person], |r| r.get(0))?)
    }
    pub fn most(&self, db: &Connection, person: i64) -> Result<i64> { Ok(db.prepare_cached("SELECT most FROM people WHERE id = ?")?.query_row([person], |r| r.get(0))?) }
    /// Whether so much more fits. Earlier versions make room first, the oldest before the others.
    pub fn room(&self, db: &Connection, owner: i64, more: i64) -> Result<()> {
        if disk(&self.base()).is_some_and(|(_, free)| (more.max(0) as u64).saturating_add(SPARE) > free) { return no("507 Insufficient Storage", "disk", "The disk of the device is full") }
        let over = self.used(db, owner)? + more - self.most(db, owner)?;
        if over <= 0 { return Ok(()) }
        let versions: Vec<(i64, i64)> = db.prepare_cached("SELECT id, size FROM versions WHERE owner = ? ORDER BY made")?.query_map([owner], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        if versions.iter().map(|v| v.1).sum::<i64>() < over { return no("507 Insufficient Storage", "full", "There is not enough room left") }
        let mut left = over;
        for (id, size) in versions { if left <= 0 { break } self.drop_version(db, id)?; left -= size }
        Ok(())
    }

    // ---- the disk and the database

    /// Compares one folder with the disk. Writes only if something differs.
    pub fn scan(&self, db: &Connection, owner: i64, folder: i64) -> Result<()> {
        if !self.own("").is_dir() { return no("503 Service Unavailable", "gone", "The disk with the files is not there") }
        let path = self.path(db, owner, folder)?;
        let entries = match fs::read_dir(&path) { Ok(e) => e, Err(e) if e.kind() == std::io::ErrorKind::NotFound && folder == 0 => { fs::create_dir_all(&path)?; return Ok(()) } Err(e) => return Err(e.into()) };
        let mut known: HashMap<String, Item> = db.prepare_cached(&format!("SELECT {ITEM} FROM items WHERE owner = ? AND parent = ? AND trash = 0"))?.query_map([owner, folder], item)?.flatten().map(|i| (i.name.clone(), i)).collect();
        let mut news: Vec<(Option<i64>, String, bool, i64, i64)> = vec![];
        for e in entries.flatten() {
            let (Ok(name), Ok(m)) = (e.file_name().into_string(), e.metadata()) else { continue };
            if !(m.is_dir() || m.is_file()) || name.starts_with(".bulud") { continue }
            let (size, changed) = (if m.is_dir() { 0 } else { m.len() as i64 }, m.modified().map_or(0, ms));
            match known.remove(&name) {
                Some(i) if i.dir == m.is_dir() => if !i.dir && (i.size != size || i.changed != changed) { news.push((Some(i.id), name, false, size, changed)) },
                old => { if let Some(i) = old { self.forget(db, i.id)? } news.push((None, name, m.is_dir(), size, changed)) }
            }
        }
        if news.is_empty() && known.is_empty() { return Ok(()) }
        let t = db.unchecked_transaction()?;
        for i in known.values() { self.forget(db, i.id)? }
        for (id, name, dir, size, changed) in news {
            match id { Some(id) => { db.prepare_cached("UPDATE items SET size = ?, changed = ? WHERE id = ?")?.execute(params![size, changed, id])?; } None => { self.add(db, owner, folder, &name, dir, size, changed)?; } }
        }
        t.commit()?;
        Ok(())
    }
    /// Goes through everything once, after a start. It steps back whenever somebody else needs the processor.
    pub fn scan_all(&self) {
        let people: Vec<i64> = { let db = self.db(); db.prepare("SELECT id FROM people").and_then(|mut q| q.query_map([], |r| r.get(0)).map(|r| r.flatten().collect())).unwrap_or_default() };
        for owner in people { self.scan_one(owner) }
    }
    /// The same for the files of one person.
    pub fn scan_one(&self, owner: i64) {
        let mut todo = vec![(0, 0)];
        while let Some((folder, depth)) = todo.pop() {
            let db = self.db();
            if self.scan(&db, owner, folder).is_err() { continue }
            if depth < DEEPEST && let Ok(mut q) = db.prepare_cached("SELECT id FROM items WHERE owner = ? AND parent = ? AND trash = 0 AND dir = 1") && let Ok(rows) = q.query_map([owner, folder], |r| r.get::<_, i64>(0)) { todo.extend(rows.flatten().map(|id| (id, depth + 1))) }
            drop(db);
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    #[allow(clippy::too_many_arguments)]
    pub fn add(&self, db: &Connection, owner: i64, parent: i64, name: &str, dir: bool, size: i64, changed: i64) -> Result<i64> {
        let ending = name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).unwrap_or_default();
        let photo = !dir && !name.starts_with('.') && matches!(ending.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif" | "heic" | "heif" | "avif" | "mp4" | "mov" | "m4v" | "webm");
        db.prepare_cached("INSERT INTO items (owner, parent, name, low, dir, size, changed, photo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")?.execute(params![owner, parent, name, name.to_lowercase(), dir, size, changed, photo])?;
        Ok(db.last_insert_rowid())
    }
    /// Everything below, and the thing itself. What went into the trash before by itself stays there.
    pub fn below(&self, db: &Connection, id: i64) -> Result<Vec<Item>> {
        Ok(db.prepare_cached("WITH RECURSIVE t(n) AS (SELECT ?1 UNION ALL SELECT i.id FROM items i JOIN t ON i.parent = t.n WHERE i.owner = (SELECT owner FROM items WHERE id = ?1) AND i.trash = (SELECT trash FROM items WHERE id = ?1)) SELECT id, owner, parent, name, dir, size, changed, star, trash FROM items WHERE id IN (SELECT n FROM t)")?.query_map([id], item)?.collect::<rusqlite::Result<_>>()?)
    }
    /// The disk has it no more.
    fn forget(&self, db: &Connection, id: i64) -> Result<()> {
        for i in self.below(db, id)? {
            let versions: Vec<i64> = db.prepare_cached("SELECT id FROM versions WHERE item = ?")?.query_map([i.id], |r| r.get(0))?.flatten().collect();
            for v in versions { self.drop_version(db, v)? }
            self.drop_small(i.id, i.changed);
            db.prepare_cached("DELETE FROM items WHERE id = ?")?.execute([i.id])?;
        }
        Ok(())
    }
    pub fn drop_version(&self, db: &Connection, id: i64) -> Result<()> {
        let _ = fs::remove_file(self.own("versions").join(id.to_string()));
        db.prepare_cached("DELETE FROM versions WHERE id = ?")?.execute([id])?;
        Ok(())
    }
    pub fn small(&self, id: i64, changed: i64, width: u32) -> PathBuf { self.own("small").join(format!("{:02x}", id & 0xff)).join(format!("{id}-{changed:x}-{width}")) }
    pub fn drop_small(&self, id: i64, changed: i64) { for w in crate::small::WIDTHS { let _ = fs::remove_file(self.small(id, changed, w)); } }

    // ---- what happened

    /// Now, or right after the last line if that was written in the same moment.
    pub fn moment(db: &Connection, owner: i64) -> rusqlite::Result<i64> { Ok(now().max(1 + db.prepare_cached("SELECT coalesce(max(made), 0) FROM acts WHERE owner = ?")?.query_row([owner], |r| r.get::<_, i64>(0))?)) }
    /// Writes down who did what. `more` is the old name or the folder it went to, `whom` the person it was shared with.
    pub fn note(&self, db: &Connection, who: i64, what: &str, i: &Item, more: &str, whom: i64) {
        if crate::dav::passing(&i.name) { return }
        let run = || -> rusqlite::Result<()> {
            // each line has a moment of its own, so that the order is clear
            let made = Self::moment(db, i.owner)?;
            let last: Vec<(i64, i64, String, String, i64, i64)> = db.prepare_cached("SELECT id, item, what, more, parent, whom FROM acts WHERE owner = ? AND made > ? AND who = ? ORDER BY made DESC, id DESC LIMIT 4")?
                .query_map([i.owner, now() - IN_A_ROW, who], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect::<rusqlite::Result<_>>()?;
            if let Some((id, item, before, _, _, to)) = last.first() && *item == i.id && *to == whom && (before == what && matches!(what, "change" | "rename" | "share" | "link") || what == "change" && before == "add") {
                db.prepare_cached("UPDATE acts SET made = ?, name = ? WHERE id = ?")?.execute(params![made, i.name, id])?;
                return Ok(());
            }
            let row = matches!(what, "add" | "folder" | "copy" | "move" | "trash" | "restore" | "delete");
            if row && let Some((id, ..)) = last.iter().find(|(_, item, before, m, parent, _)| *item != i.id && before == what && m == more && (*parent == i.parent || what == "delete")) {
                db.prepare_cached("UPDATE acts SET made = ?, item = ?, name = ?, many = many + 1 WHERE id = ?")?.execute(params![made, i.id, i.name, id])?;
                return Ok(());
            }
            db.prepare_cached("INSERT INTO acts (made, who, owner, item, parent, what, name, more, whom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")?.execute(params![made, who, i.owner, i.id, i.parent, what, i.name, more, whom])?;
            Ok(())
        };
        // whatever somebody did is done, with or without this line
        if let Err(e) = run() { eprintln!("activity: {e}") }
    }
    /// How many things others did since this person looked last.
    pub fn news(&self, db: &Connection, person: i64) -> Result<i64> {
        Ok(db.prepare_cached("WITH l(made) AS (SELECT coalesce((SELECT made FROM looks WHERE person = ?1), 0)) SELECT (SELECT count(*) FROM acts, l WHERE owner = ?1 AND acts.made > l.made AND who <> ?1) + (SELECT count(*) FROM acts, l WHERE whom = ?1 AND acts.made > l.made AND what = 'share' AND EXISTS (SELECT 1 FROM shares s WHERE s.person = ?1 AND s.item = acts.item))")?.query_row([person], |r| r.get(0))?)
    }

    // ---- changing things

    pub fn free_name(&self, db: &Connection, owner: i64, parent: i64, name: &str) -> Result<String> {
        let folder = self.path(db, owner, parent)?;
        let taken = |n: &str| -> Result<bool> { Ok(self.child(db, owner, parent, n)?.is_some() || fs::symlink_metadata(folder.join(n)).is_ok()) };
        if !taken(name)? { return Ok(name.into()) }
        for n in 2..1000 { let new = numbered(name, n); if !taken(&new)? { return Ok(new) } }
        bad("There are too many things with this name")
    }
    pub fn make_folder(&self, db: &Connection, owner: i64, parent: i64, name: &str) -> Result<i64> {
        let name = good_name(name)?;
        if self.child(db, owner, parent, name)?.is_some() { return no("409 Conflict", "exists", "There is something with this name already") }
        let path = self.path(db, owner, parent)?.join(name);
        match fs::create_dir(&path) { Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && path.is_dir() => {} r => r? }
        self.add(db, owner, parent, name, true, 0, now())
    }
    pub fn rename(&self, db: &Connection, i: &Item, parent: i64, name: &str) -> Result<()> {
        let name = good_name(name)?;
        if i.trash != 0 { return missing() }
        if i.dir && parent != 0 && self.chain(db, parent)?.iter().any(|f| f.id == i.id) { return bad("A folder can't go into itself") }
        if self.child(db, i.owner, parent, name)?.is_some_and(|o| o.id != i.id) { return no("409 Conflict", "exists", "There is something with this name already") }
        let to = self.path(db, i.owner, parent)?.join(name);
        fs::rename(self.path(db, i.owner, i.id)?, to)?;
        db.prepare_cached("UPDATE items SET parent = ?, name = ?, low = ? WHERE id = ?")?.execute(params![parent, name, name.to_lowercase(), i.id])?;
        Ok(())
    }
    pub fn to_trash(&self, db: &Connection, i: &Item) -> Result<()> {
        if i.trash != 0 { return Ok(()) }
        let all = self.below(db, i.id)?;
        fs::rename(self.path(db, i.owner, i.id)?, self.own("trash").join(i.id.to_string()))?;
        let t = db.unchecked_transaction()?;
        for one in all { db.prepare_cached("UPDATE items SET trash = ?, gone = ? WHERE id = ?")?.execute(params![i.id, if one.id == i.id { now() } else { 0 }, one.id])?; }
        db.prepare_cached("DELETE FROM links WHERE item = ?")?.execute([i.id])?;
        t.commit()?;
        Ok(())
    }
    /// Back to where it was, or to the top if that folder is gone.
    pub fn restore(&self, db: &Connection, i: &Item) -> Result<()> {
        if i.trash != i.id { return missing() }
        let parent = match self.chain(db, i.parent) { Ok(c) if c.last().is_none_or(|f| f.dir && f.trash == 0 && f.owner == i.owner) => i.parent, _ => 0 };
        let name = self.free_name(db, i.owner, parent, &i.name)?;
        let to = self.path(db, i.owner, parent)?.join(&name);
        let all = self.below(db, i.id)?;
        fs::rename(self.own("trash").join(i.id.to_string()), to)?;
        let t = db.unchecked_transaction()?;
        for one in all { db.prepare_cached("UPDATE items SET trash = 0, gone = 0 WHERE id = ?")?.execute([one.id])?; }
        db.prepare_cached("UPDATE items SET parent = ?, name = ?, low = ? WHERE id = ?")?.execute(params![parent, name, name.to_lowercase(), i.id])?;
        t.commit()?;
        Ok(())
    }
    /// For good. Only out of the trash.
    pub fn delete(&self, db: &Connection, i: &Item) -> Result<()> {
        if i.trash != i.id { return missing() }
        let at = self.own("trash").join(i.id.to_string());
        match if i.dir { fs::remove_dir_all(&at) } else { fs::remove_file(&at) } { Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()), _ => {} }
        let t = db.unchecked_transaction()?;
        self.forget(db, i.id)?;
        t.commit()?;
        Ok(())
    }
    /// Takes a finished file from `parts` into a folder. It takes the place of `instead`, which stays as an earlier version.
    #[allow(clippy::too_many_arguments)]
    pub fn place(&self, db: &Connection, who: i64, owner: i64, parent: i64, name: &str, from: &Path, instead: Option<&Item>) -> Result<Item> {
        let m = fs::symlink_metadata(from)?;
        let (size, changed) = (m.len() as i64, m.modified().map_or(0, ms));
        // as others make them: the owner of the device may read and change them too, through the list of the folder
        fs::set_permissions(from, fs::Permissions::from_mode(0o664))?;
        match instead {
            Some(old) => {
                let path = self.path(db, owner, old.id)?;
                let last: Option<(i64, i64)> = db.prepare_cached("SELECT who, made FROM versions WHERE item = ? ORDER BY id DESC LIMIT 1")?.query_row([old.id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
                let same_work = last.is_some_and(|(w, made)| w == who && now() - made < SAME_WORK);
                // an empty file is only where a program begins to save
                let keep = old.size > 0 && !same_work && path.is_file();
                self.room(db, owner, if keep { size } else { size - old.size })?;
                let t = db.unchecked_transaction()?;
                if keep {
                    db.prepare_cached("INSERT INTO versions (item, owner, size, changed, who, made) VALUES (?, ?, ?, ?, ?, ?)")?.execute(params![old.id, owner, old.size, old.changed, who, now()])?;
                    let to = self.own("versions").join(db.last_insert_rowid().to_string());
                    // a second name for the same file, so that there is never a moment without one
                    fs::hard_link(&path, &to).or_else(|_| fs::copy(&path, &to).map(|_| ()))?;
                }
                fs::rename(from, &path)?;
                db.prepare_cached("UPDATE items SET size = ?, changed = ? WHERE id = ?")?.execute(params![size, changed, old.id])?;
                t.commit()?;
                self.drop_small(old.id, old.changed);
                let mut all: Vec<(i64, i64)> = db.prepare_cached("SELECT id, made FROM versions WHERE item = ? ORDER BY id DESC")?.query_map([old.id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
                // the first one and the newest four stay. Of the others goes the one that is closest in time to the next
                while all.len() > MOST_VERSIONS {
                    let n = (4..all.len() - 1).min_by_key(|n| all[n - 1].1 - all[*n].1).unwrap_or(all.len() - 1);
                    self.drop_version(db, all.remove(n).0)?;
                }
                self.get(db, old.id)
            }
            None => {
                self.room(db, owner, size)?;
                let name = self.free_name(db, owner, parent, good_name(name)?)?;
                fs::rename(from, self.path(db, owner, parent)?.join(&name))?;
                let id = self.add(db, owner, parent, &name, false, size, changed)?;
                self.get(db, id)
            }
        }
    }
    pub fn part(&self, name: &str) -> PathBuf { self.own("parts").join(name) }

    /// Copies something into a folder, which may belong to somebody else. The disk works without the database, since this can take long.
    pub fn copy(&self, who: i64, id: i64, to: i64, name: Option<&str>) -> Result<i64> {
        let (i, from, owner, parent, sum) = {
            let db = self.db();
            let i = self.may(&db, who, id, Right::Look)?;
            let (owner, parent) = self.target(&db, who, to)?;
            if i.dir && parent != 0 && self.chain(&db, parent)?.iter().any(|f| f.id == i.id) { return bad("A folder can't go into itself") }
            let sum: i64 = self.below(&db, id)?.iter().map(|i| i.size).sum();
            self.room(&db, owner, sum)?;
            (i.clone(), self.path(&db, i.owner, id)?, owner, parent, sum)
        };
        let part = self.part(&format!("copy-{}-{}-{}", std::process::id(), id, now()));
        let done = copy_all(&from, &part, 0);
        let db = self.db();
        let placed = done.and_then(|()| { self.room(&db, owner, sum)?; let name = self.free_name(&db, owner, parent, name.unwrap_or(&i.name))?; fs::rename(&part, self.path(&db, owner, parent)?.join(&name))?; Ok(name) });
        match placed {
            Ok(name) => {
                self.scan(&db, owner, parent)?;
                let new = self.child(&db, owner, parent, &name)?.map_or_else(missing, |i| Ok(i.id))?;
                let mut todo = if i.dir { vec![new] } else { vec![] };
                while let Some(f) = todo.pop() {
                    self.scan(&db, owner, f)?;
                    todo.extend(db.prepare_cached("SELECT id FROM items WHERE owner = ? AND parent = ? AND trash = 0 AND dir = 1")?.query_map([owner, f], |r| r.get::<_, i64>(0))?.flatten());
                }
                Ok(new)
            }
            Err(e) => { let _ = fs::remove_dir_all(&part).or_else(|_| fs::remove_file(&part)); Err(e) }
        }
    }
    /// An earlier version becomes the newest, and the newest an earlier one.
    pub fn bring_back(&self, db: &Connection, who: i64, i: &Item, version: i64) -> Result<Item> {
        let known: Option<i64> = db.prepare_cached("SELECT id FROM versions WHERE id = ? AND item = ?")?.query_row([version, i.id], |r| r.get(0)).optional()?;
        if known.is_none() { return missing() }
        let part = self.part(&format!("back-{version}"));
        let _ = fs::remove_file(&part);
        fs::copy(self.own("versions").join(version.to_string()), &part)?;
        // it has to stay, whoever saved last
        db.prepare_cached("UPDATE versions SET made = made - ? WHERE item = ?")?.execute([SAME_WORK, i.id])?;
        self.place(db, who, i.owner, i.parent, &i.name, &part, Some(i)).inspect_err(|_| { let _ = fs::remove_file(&part); })
    }

    /// Once a day, when somebody comes by: empties what is older than a month, and forgets what has ended.
    pub fn tidy(&self) {
        let db = self.db();
        let old: Vec<Item> = db.prepare(&format!("SELECT {ITEM} FROM items WHERE trash = id AND gone < ?")).and_then(|mut q| q.query_map([now() - TRASH_DAYS * DAY], item).map(|r| r.flatten().collect())).unwrap_or_default();
        for i in old { let _ = self.delete(&db, &i); }
        let _ = db.execute("DELETE FROM sessions WHERE seen < ?", [now() - 180 * DAY]);
        let _ = db.execute("DELETE FROM links WHERE until > 0 AND until < ?", [now()]);
        let _ = db.execute("DELETE FROM uploads WHERE made < ?", [now() - 7 * DAY]);
        let _ = db.execute("DELETE FROM acts WHERE made < ? OR id <= (SELECT max(id) FROM acts) - ?", [now() - ACT_DAYS * DAY, MOST_ACTS]);
        let uploads: Vec<String> = db.prepare("SELECT id FROM uploads").and_then(|mut q| q.query_map([], |r| r.get::<_, i64>(0)).map(|r| r.flatten().map(|n| n.to_string()).collect())).unwrap_or_default();
        for e in fs::read_dir(self.own("parts")).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let quiet = e.metadata().is_ok_and(|m| now() - m.ctime() * 1000 > DAY);
            if quiet && !uploads.contains(&name) { let _ = fs::remove_file(e.path()).or_else(|_| fs::remove_dir_all(e.path())); }
        }
        for e in fs::read_dir(self.data.join("turns")).into_iter().flatten().flatten() {
            if let Some(id) = e.file_name().to_str().and_then(|n| n.strip_prefix("upload-")) && !uploads.iter().any(|u| u == id) && let Ok(id) = id.parse() { Writer::end(&self.data, id) }
        }
    }
    /// Everything of one person, for good.
    pub fn drop_person(&self, id: i64) -> Result<()> {
        let db = self.db();
        let home = self.home(&db, id)?;
        let gone: Vec<Item> = db.prepare(&format!("SELECT {ITEM} FROM items WHERE owner = ? AND trash = id"))?.query_map([id], item)?.flatten().collect();
        for i in gone { self.delete(&db, &i)? }
        match fs::remove_dir_all(&home) { Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(No::from(e)), _ => {} }
        let t = db.unchecked_transaction()?;
        let top: Vec<i64> = db.prepare("SELECT id FROM items WHERE owner = ? AND parent = 0")?.query_map([id], |r| r.get(0))?.flatten().collect();
        for i in top { self.forget(&db, i)? }
        for v in db.prepare("SELECT id FROM versions WHERE owner = ?")?.query_map([id], |r| r.get::<_, i64>(0))?.flatten().collect::<Vec<_>>() { self.drop_version(&db, v)? }
        db.execute("DELETE FROM people WHERE id = ?", [id])?;
        t.commit()?;
        for what in ["person", "back"] { let _ = fs::remove_file(self.own("small").join(format!("{what}-{id}"))); }
        Ok(())
    }
}

fn copy_all(from: &Path, to: &Path, depth: u32) -> Result<()> {
    let m = fs::symlink_metadata(from)?;
    if m.is_file() {
        fs::copy(from, to)?;
        if let Ok(t) = m.modified() { let _ = fs::File::options().write(true).open(to).and_then(|f| f.set_modified(t)); }
    } else if m.is_dir() {
        if depth > DEEPEST { return bad("These folders are too deep") }
        fs::create_dir(to)?;
        for e in fs::read_dir(from)?.flatten() { copy_all(&e.path(), &to.join(e.file_name()), depth + 1)? }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names() {
        assert_eq!((numbered("a.txt", 2), numbered(".env", 3), numbered("Work", 2), numbered("a.tar.gz", 2)), ("a (2).txt".into(), ".env (3)".into(), "Work (2)".into(), "a.tar (2).gz".into()));
        for bad in ["", " ", ".", "..", "a/b", "a\nb", "\0"] { assert!(good_name(bad).is_err(), "{bad:?}") }
        assert_eq!(good_name(" şəkil.jpg ").unwrap(), "şəkil.jpg");
    }
}

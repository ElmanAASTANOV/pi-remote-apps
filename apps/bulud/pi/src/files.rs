//! What the page asks about files: lists, uploads, sharing, and links for people without an account.
use crate::{accounts::{self, Door, Person}, http::{self, ASK, Body, FOREVER, Incoming, Reply, Request, Result, bad, missing, no}, small, store::{DAY, ITEM, Item, Right, Store, disk, item, now}, turns::Writer, zip};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, fs, io::{Read, Seek, Write}, path::PathBuf, sync::atomic::{AtomicU64, Ordering}, time::{Duration, UNIX_EPOCH}};

pub fn kind(name: &str) -> &'static str {
    match name.rsplit_once('.').map(|(_, e)| e.to_lowercase()).as_deref().unwrap_or_default() {
        "jpg" | "jpeg" => "image/jpeg", "png" => "image/png", "webp" => "image/webp", "gif" => "image/gif", "avif" => "image/avif", "heic" | "heif" => "image/heic", "svg" => "image/svg+xml", "bmp" => "image/bmp",
        "mp4" | "m4v" => "video/mp4", "mov" => "video/quicktime", "webm" => "video/webm", "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg", "m4a" | "aac" => "audio/mp4", "ogg" | "opus" => "audio/ogg", "wav" => "audio/wav", "flac" => "audio/flac",
        "pdf" => "application/pdf", "zip" => "application/zip", "json" => "application/json",
        "txt" | "md" | "csv" | "log" | "html" | "htm" | "xml" | "js" | "css" => "text/plain; charset=utf-8",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}
/// A file of somebody may hold a page with a script. It must not run with the rights of this page.
const SHUT: &str = "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'";
fn hand_out(r: &Request, i: &Item, path: &std::path::Path) -> Result<Reply> {
    let save = r.get("save").is_some();
    // somebody who reads a file in parts shall not get parts of two different ones
    if r.range.is_some() && r.if_range.is_none() && r.get("v").is_some_and(|v| i64::from_str_radix(&v, 36) != Ok(i.changed)) { return Ok(Reply::text("412 Precondition Failed", "The file has changed.")) }
    Ok(http::file(r, path, kind(&i.name), &i.tag(), ASK)?.with("Content-Security-Policy", SHUT)
        .with("Content-Disposition", &format!("{}; filename*=UTF-8''{}", if save { "attachment" } else { "inline" }, http::escaped(&i.name).replace('/', "%2F"))))
}

static PART: AtomicU64 = AtomicU64::new(0);
/// Takes a body to the disk, piece by piece. `changed` is when the file changed on the computer it comes from.
pub fn receive(store: &Store, body: &mut Incoming, changed: Option<i64>) -> Result<PathBuf> {
    let part = store.part(&format!("in-{}-{}-{}", std::process::id(), now(), PART.fetch_add(1, Ordering::Relaxed)));
    let done = (|| {
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&part)?;
        pour(body, |b| Ok(f.write_all(b)?))?;
        if let Some(t) = changed.filter(|t| *t > 0) { f.set_modified(UNIX_EPOCH + Duration::from_millis(t as u64))? }
        // the old one goes only once the new one is really there
        f.sync_data()?;
        Ok(())
    })();
    match done { Ok(()) => Ok(part), Err(e) => { let _ = fs::remove_file(&part); Err(e) } }
}
fn pour(body: &mut Incoming, mut to: impl FnMut(&[u8]) -> Result<()>) -> Result<()> {
    let mut b = vec![0; 64 << 10];
    loop { let n = body.read(&mut b)?; if n == 0 { return Ok(()) } to(&b[..n])? }
}

fn rows(db: &Connection, sql: &str, args: impl rusqlite::Params) -> Result<Vec<Item>> { Ok(db.prepare_cached(sql)?.query_map(args, item)?.collect::<rusqlite::Result<_>>()?) }
fn all(items: &[Item]) -> Value { items.iter().map(Item::json).collect() }
fn person_json(db: &Connection, id: i64) -> Result<Value> { Ok(db.prepare_cached("SELECT id, username, name, surname, photo FROM people WHERE id = ?")?.query_row([id], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "username": r.get::<_, String>(1)?, "name": r.get::<_, String>(2)?, "surname": r.get::<_, String>(3)?, "photo": r.get::<_, i64>(4)? })))?) }

/// One folder, with the way to it as far as this person may see.
fn folder(store: &Store, p: &Person, id: i64) -> Result<Value> {
    let db = store.db();
    let (owner, right, chain) = if id == 0 { (p.id, Right::Own, vec![]) } else {
        let (i, right) = store.right(&db, p.id, id)?;
        if !i.dir || i.trash != 0 { return missing() }
        (i.owner, right, store.chain(&db, id)?)
    };
    store.scan(&db, owner, id)?;
    let mut seen = owner == p.id;
    let mut path = vec![];
    for i in &chain {
        seen = seen || db.prepare_cached("SELECT 1 FROM shares WHERE person = ? AND item = ?")?.exists([p.id, i.id])?;
        if seen { path.push(json!({ "id": i.id, "name": i.name })) }
    }
    let mut q = db.prepare_cached(&format!("SELECT {ITEM}, EXISTS (SELECT 1 FROM shares s WHERE s.item = items.id) + 2 * EXISTS (SELECT 1 FROM links l WHERE l.item = items.id), CASE WHEN dir THEN (SELECT count(*) FROM items c WHERE c.parent = items.id AND c.owner = items.owner AND c.trash = 0) END, CASE WHEN dir THEN (SELECT id || '-' || changed FROM items c WHERE c.parent = items.id AND c.trash = 0 AND c.photo = 1 ORDER BY changed DESC LIMIT 1) END FROM items WHERE owner = ? AND parent = ? AND trash = 0 AND name NOT LIKE '.%'"))?;
    let items: Vec<Value> = q.query_map([owner, id], |r| { let mut v = item(r)?.json(); v["shared"] = json!(r.get::<_, i64>(9)?); if let Some(n) = r.get::<_, Option<i64>>(10)? { v["count"] = json!(n); v["cover"] = json!(r.get::<_, Option<String>>(11)?) } Ok(v) })?.collect::<rusqlite::Result<_>>()?;
    Ok(json!({ "id": id, "path": path, "change": right >= Right::Change, "own": right == Right::Own, "owner": if owner == p.id { Value::Null } else { person_json(&db, owner)? }, "items": items }))
}

/// One more line of a long list: id, parent, name, dir, size, changed, star, shared.
fn row(out: &mut String, i: &rusqlite::Row) -> rusqlite::Result<()> {
    use std::fmt::Write as _;
    if out.len() > 1 { out.push(',') }
    let (dir, star): (bool, bool) = (i.get(3)?, i.get(6)?);
    let _ = write!(out, r#"{{"id":{},"parent":{},"name":{},"dir":{dir},"size":{},"changed":{},"star":{star},"shared":{}}}"#, i.get::<_, i64>(0)?, i.get::<_, i64>(1)?, json!(i.get_ref(2)?.as_str().unwrap_or_default()), i.get::<_, i64>(4)?, i.get::<_, i64>(5)?, i.get::<_, i64>(7)?);
    Ok(())
}
/// Everything inside of the folders of a folder, for the filter. It writes the answer row by row, so a long one needs little memory.
fn under(store: &Store, p: &Person, r: &Request, id: i64) -> Result<Reply> {
    let db = store.db();
    let owner = if id == 0 { p.id } else { store.may(&db, p.id, id, Right::Look)?.owner };
    let mut q = db.prepare_cached("WITH RECURSIVE u(id) AS (SELECT id FROM items WHERE parent = ?2 AND owner = ?1 AND trash = 0 AND dir AND name NOT LIKE '.%' UNION ALL SELECT c.id FROM u JOIN items c ON c.parent = u.id AND c.owner = ?1 AND c.trash = 0 WHERE c.dir AND c.name NOT LIKE '.%') SELECT i.id, i.parent, i.name, i.dir, i.size, i.changed, i.star, (i.id IN (SELECT item FROM shares)) + 2 * (i.id IN (SELECT item FROM links)) FROM u JOIN items i ON i.parent = u.id AND i.owner = ?1 AND i.trash = 0 WHERE i.name NOT LIKE '.%' LIMIT 20000")?;
    let (mut rows, mut out) = (q.query([owner, id])?, String::from("["));
    while let Some(i) = rows.next()? { row(&mut out, i)? }
    out.push(']');
    Ok(Reply::new("200 OK", "application/json", "no-store", http::Body::Made(out.into_bytes())).packed(r))
}
/// All files and folders of this person, for the sync of a phone. It asks again and again, so there is a tag that says in one
/// quick question whether anything changed since. `look` goes through the disk first, for what somebody put there directly.
fn everything(store: &Store, p: &Person, r: &Request) -> Result<Reply> {
    if r.number("look") == Some(1) { store.scan_one(p.id) }
    let db = store.db();
    store.scan(&db, p.id, 0)?;
    // a new name or another folder shows only in what happened
    let tag: String = db.prepare_cached("SELECT (SELECT count(*) || '-' || coalesce(max(id), 0) || '-' || coalesce(sum(changed % 1000000007), 0) || '-' || coalesce(sum(size), 0) FROM items WHERE owner = ?1 AND trash = 0) || '-' || (SELECT coalesce(max(made), 0) FROM acts WHERE owner = ?1)")?.query_row([p.id], |r| r.get(0))?;
    let tag = format!("\"{}-{tag}\"", p.id);
    if r.tag.as_deref() == Some(tag.as_str()) { return Ok(http::fresh(r, &tag, ASK, || Reply::empty("200 OK"))) }
    let mut q = db.prepare_cached("WITH RECURSIVE u(id) AS (SELECT 0 UNION ALL SELECT c.id FROM u JOIN items c ON c.parent = u.id AND c.owner = ?1 AND c.trash = 0 WHERE c.dir AND c.name NOT LIKE '.%') SELECT i.id, i.parent, i.name, i.dir, i.size, i.changed, i.star, (i.id IN (SELECT item FROM shares)) + 2 * (i.id IN (SELECT item FROM links)) FROM u JOIN items i ON i.parent = u.id AND i.owner = ?1 AND i.trash = 0 WHERE i.name NOT LIKE '.%'")?;
    let (mut rows, mut out) = (q.query([p.id])?, String::from("["));
    while let Some(i) = rows.next()? { row(&mut out, i)? }
    out.push(']');
    Ok(Reply::new("200 OK", "application/json", ASK, http::Body::Made(out.into_bytes())).packed(r).with("ETag", &tag))
}
/// Without those that lie in another one of them: they go with it.
fn tops(store: &Store, ids: Vec<i64>) -> Result<Vec<i64>> {
    if ids.len() < 2 { return Ok(ids) }
    let (db, all) = (store.db(), ids.iter().copied().collect::<HashSet<_>>());
    let mut keep = vec![];
    for id in ids { if !store.chain(&db, id)?.iter().any(|f| f.id != id && all.contains(&f.id)) { keep.push(id) } }
    Ok(keep)
}

pub fn me(store: &Store, p: &Person) -> Result<Value> {
    let db = store.db();
    let mut v = p.json();
    v["used"] = json!(store.used(&db, p.id)?);
    v["most"] = json!(p.most);
    // what is left on the disk can be less than what was promised
    v["disk"] = json!(disk(&store.base()).map(|d| d.1.saturating_sub(crate::store::SPARE)));
    v["language"] = json!(p.language);
    v["code"] = json!(p.code_on);
    v["must"] = json!(p.must);
    v["news"] = json!(store.news(&db, p.id)?);
    v["back"] = back(&db, p)?;
    v["shared"] = json!(db.prepare_cached("SELECT count(*) FROM shares WHERE person = ?")?.query_row([p.id], |r| r.get::<_, i64>(0))?);
    Ok(v)
}
/// The picture that somebody chose for the first page: what of it shows, and whether it is dark there.
fn back(db: &Connection, p: &Person) -> Result<Value> {
    Ok(db.prepare_cached("SELECT made, x, y, dark FROM backs WHERE person = ?")?.query_row([p.id], |r| Ok(json!({ "made": r.get::<_, i64>(0)?, "x": r.get::<_, i64>(1)?, "y": r.get::<_, i64>(2)?, "dark": r.get::<_, bool>(3)? }))).optional()?.unwrap_or(Value::Null))
}
/// The first page, in one answer.
fn home(store: &Store, p: &Person) -> Result<Value> {
    let db = store.db();
    store.scan(&db, p.id, 0)?;
    let recent = rows(&db, &format!("SELECT {ITEM} FROM items WHERE owner = ? AND trash = 0 AND dir = 0 AND name NOT LIKE '.%' ORDER BY changed DESC LIMIT 8"), [p.id])?;
    let mut q = db.prepare_cached(&format!("SELECT {ITEM}, (SELECT count(*) FROM items c WHERE c.parent = items.id AND c.owner = items.owner AND c.trash = 0), (SELECT id || '-' || changed FROM items c WHERE c.parent = items.id AND c.trash = 0 AND c.photo = 1 ORDER BY changed DESC LIMIT 1) FROM items WHERE owner = ? AND parent = 0 AND trash = 0 AND dir = 1 AND name NOT LIKE '.%' ORDER BY low LIMIT 8"))?;
    let folders: Vec<Value> = q.query_map([p.id], |r| { let mut v = item(r)?.json(); v["count"] = json!(r.get::<_, i64>(9)?); v["cover"] = json!(r.get::<_, Option<String>>(10)?); Ok(v) })?.collect::<rusqlite::Result<_>>()?;
    Ok(json!({ "recent": all(&recent), "folders": folders }))
}
fn search(store: &Store, p: &Person, words: &str) -> Result<Value> {
    let words = words.trim().to_lowercase();
    if words.is_empty() { return Ok(json!([])) }
    let db = store.db();
    let mut found = rows(&db, &format!("SELECT {ITEM} FROM items WHERE owner = ? AND trash = 0 AND instr(low, ?) > 0 AND name NOT LIKE '.%' ORDER BY dir DESC, changed DESC LIMIT 200"), params![p.id, words])?;
    found.extend(rows(&db, "WITH RECURSIVE t(n) AS (SELECT item FROM shares WHERE person = ?1 UNION SELECT i.id FROM items i JOIN t ON i.parent = t.n) SELECT id, owner, parent, name, dir, size, changed, star, trash FROM items WHERE id IN (SELECT n FROM t) AND owner <> ?1 AND trash = 0 AND instr(low, ?2) > 0 LIMIT 100", params![p.id, words])?);
    with_ways(store, &db, p, &found)
}
/// Where each one lies, for lists that mix folders.
fn with_ways(store: &Store, db: &Connection, p: &Person, items: &[Item]) -> Result<Value> {
    items.iter().map(|i| {
        let mut v = i.json();
        let way: Vec<String> = if i.owner == p.id && i.trash == 0 && i.parent != 0 { store.chain(db, i.parent)?.into_iter().map(|f| f.name).collect() } else { vec![] };
        v["way"] = json!(way.join(" / "));
        if i.owner != p.id { v["owner"] = person_json(db, i.owner)? }
        if i.dir { v["count"] = json!(db.prepare_cached("SELECT count(*) FROM items WHERE parent = ? AND owner = ? AND trash = 0")?.query_row([i.id, i.owner], |r| r.get::<_, i64>(0))?) }
        Ok(v)
    }).collect::<Result<Vec<_>>>().map(Value::Array)
}
fn space(store: &Store, p: &Person) -> Result<Value> {
    let db = store.db();
    let (mut sums, mut large): ([i64; 4], Vec<(i64, i64)>) = ([0; 4], vec![]);
    for (id, name, size) in db.prepare_cached("SELECT id, name, size FROM items WHERE owner = ? AND trash = 0 AND dir = 0")?.query_map([p.id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?.flatten() {
        let k = kind(&name);
        sums[if k.starts_with("image") { 0 } else if k.starts_with("video") { 1 } else if k.starts_with("text") || k.contains("pdf") || k.contains("officedocument") { 2 } else { 3 }] += size;
        if large.len() < 8 || size > large[7].0 { large.push((size, id)); large.sort_by(|a, b| b.cmp(a)); large.truncate(8) }
    }
    let one = |sql: &str| -> Result<i64> { Ok(db.prepare_cached(sql)?.query_row([p.id], |r| r.get(0))?) };
    let items = large.into_iter().map(|(_, id)| store.get(&db, id)).collect::<Result<Vec<_>>>()?;
    Ok(json!({ "photos": sums[0], "films": sums[1], "documents": sums[2], "other": sums[3], "trash": one("SELECT coalesce(sum(size), 0) FROM items WHERE owner = ? AND trash > 0")?, "versions": one("SELECT coalesce(sum(size), 0) FROM versions WHERE owner = ?")?, "large": with_ways(store, &db, p, &items)? }))
}
fn devices(store: &Store, p: &Person, r: &Request) -> Result<Value> {
    let db = store.db();
    let mine = r.cookie("bulud").map(accounts::sha).unwrap_or_default();
    let sessions: Vec<Value> = db.prepare("SELECT ticket, agent, made, seen FROM sessions WHERE person = ? ORDER BY seen DESC")?.query_map([p.id], |r| { let t: String = r.get(0)?; Ok(json!({ "id": &t[..16], "agent": r.get::<_, String>(1)?, "made": r.get::<_, i64>(2)?, "seen": r.get::<_, i64>(3)?, "this": t == mine })) })?.collect::<rusqlite::Result<_>>()?;
    let drives: Vec<Value> = db.prepare("SELECT id, label, made, seen FROM keys WHERE person = ? ORDER BY made DESC")?.query_map([p.id], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "label": r.get::<_, String>(1)?, "made": r.get::<_, i64>(2)?, "seen": r.get::<_, i64>(3)? })))?.collect::<rusqlite::Result<_>>()?;
    Ok(json!({ "sessions": sessions, "drives": drives }))
}

fn small_picture(store: &Store, r: &Request, i: &Item, path: PathBuf) -> Result<Reply> {
    let width = if r.number("w") == Some(small::WIDTHS[1] as i64) { small::WIDTHS[1] } else { small::WIDTHS[0] };
    let at = store.small(i.id, i.changed, width);
    if !at.exists() && (r.number("only").is_some() || !small::can(&i.name) || i.size > 60 << 20 || small::make_apart(&path, &at, width).is_err()) { return missing() }
    http::file(r, &at, "image/jpeg", &format!("\"s{}-{:x}-{width}\"", i.id, i.changed), FOREVER)
}
fn zip_of(store: &Store, db: &Connection, tops: &[Item], name: &str) -> Result<Reply> {
    let (mut list, mut taken) = (vec![], HashSet::new());
    let mut todo: Vec<(Item, String)> = tops.iter().rev().map(|i| (i.clone(), String::new())).collect();
    while let Some((i, at)) = todo.pop() {
        let to = zip::unique_name(&at, &i.name, &mut taken);
        if i.dir {
            let to = format!("{to}/");
            store.scan(db, i.owner, i.id)?;
            todo.extend(rows(db, &format!("SELECT {ITEM} FROM items WHERE owner = ? AND parent = ? AND trash = 0 AND name NOT LIKE '.%' ORDER BY low DESC"), [i.owner, i.id])?.into_iter().map(|c| (c, to.clone())));
            list.push(zip::Entry { changed_at: i.changed / 1000, content: None, name: to, size: 0 });
        } else { list.push(zip::Entry { changed_at: i.changed / 1000, content: Some(store.path(db, i.owner, i.id)?), name: to, size: i.size as u64 }) }
        if list.len() > 50_000 { return bad("These are too many files for one download") }
    }
    Ok(Reply::new("200 OK", "application/zip", "no-store", Body::Zip(list)).with("Content-Disposition", &format!("attachment; filename*=UTF-8''{}.zip", http::escaped(name).replace('/', "%2F"))))
}
fn numbers(text: Option<String>) -> Vec<i64> { text.unwrap_or_default().split(',').filter_map(|n| n.parse().ok()).collect() }

/// Everything that only reads. `path` is what follows /api.
pub fn read(store: &Store, p: &Person, r: &Request, path: &[&str]) -> Result<Reply> {
    let id = path.get(1).and_then(|n| n.parse::<i64>().ok());
    Ok(Reply::json(match (path, id) {
        (["me"], _) => me(store, p)?,
        (["home"], _) => home(store, p)?,
        (["all"], _) => return everything(store, p, r),
        (["folder", _], Some(id)) => folder(store, p, id)?,
        (["folder", _, "under"], Some(id)) => return under(store, p, r, id),
        (["search"], _) => search(store, p, &r.get("q").unwrap_or_default())?,
        (["space"], _) => space(store, p)?,
        (["activity"], _) => activity(store, p, r)?,
        (["devices"], _) => devices(store, p, r)?,
        (["starred"], _) => { let db = store.db(); let i = rows(&db, &format!("SELECT {ITEM} FROM items WHERE owner = ? AND trash = 0 AND star = 1 ORDER BY dir DESC, low"), [p.id])?; with_ways(store, &db, p, &i)? }
        (["photos"], _) => { let i = rows(&store.db(), &format!("SELECT {ITEM} FROM items WHERE owner = ? AND photo = 1 AND trash = 0 AND changed < ? ORDER BY changed DESC LIMIT 200"), [p.id, r.number("before").unwrap_or(i64::MAX)])?; all(&i) }
        (["shared"], _) => { let db = store.db(); let i = rows(&db, "SELECT i.id, i.owner, i.parent, i.name, i.dir, i.size, i.changed, 0, i.trash FROM shares s JOIN items i ON i.id = s.item WHERE s.person = ? AND i.trash = 0 ORDER BY s.made DESC", [p.id])?;
            let mut all = with_ways(store, &db, p, &i)?;
            for v in all.as_array_mut().into_iter().flatten() { let right = store.right(&db, p.id, v["id"].as_i64().unwrap_or(0))?.1; v["change"] = json!(right >= Right::Change) }
            all
        }
        (["trash"], _) => {
            let db = store.db();
            let mut q = db.prepare_cached(&format!("SELECT {ITEM}, gone, (SELECT coalesce(sum(size), 0) FROM items c WHERE c.trash = items.id) FROM items WHERE owner = ? AND trash = id ORDER BY gone DESC LIMIT 1000"))?;
            q.query_map([p.id], |r| { let mut v = item(r)?.json(); v["gone"] = json!(r.get::<_, i64>(9)?); v["size"] = json!(r.get::<_, i64>(10)?); Ok(v) })?.collect::<rusqlite::Result<Vec<_>>>()?.into()
        }
        (["people"], _) => store.db().prepare("SELECT id, username, name, surname, photo FROM people WHERE id <> ? AND off = 0 ORDER BY username")?.query_map([p.id], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "username": r.get::<_, String>(1)?, "name": r.get::<_, String>(2)?, "surname": r.get::<_, String>(3)?, "photo": r.get::<_, i64>(4)? })))?.collect::<rusqlite::Result<Vec<_>>>()?.into(),
        (["items", _], Some(id)) => { let db = store.db(); let (i, right) = store.right(&db, p.id, id)?; let mut v = with_ways(store, &db, p, &[i])?[0].take(); v["change"] = json!(right >= Right::Change); v["own"] = json!(right == Right::Own); v }
        (["items", _, "content"], Some(id)) => {
            let (i, at) = { let db = store.db(); let i = store.may(&db, p.id, id, Right::Look)?; if i.dir { return missing() } let at = store.path(&db, i.owner, id)?; (i, at) };
            return hand_out(r, &i, &at);
        }
        (["items", _, "versions"], Some(id)) => {
            let db = store.db();
            store.may(&db, p.id, id, Right::Look)?;
            db.prepare_cached("SELECT v.id, v.size, v.changed, v.made, p.username, p.name FROM versions v LEFT JOIN people p ON p.id = v.who WHERE v.item = ? ORDER BY v.id DESC")?.query_map([id], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "size": r.get::<_, i64>(1)?, "changed": r.get::<_, i64>(2)?, "made": r.get::<_, i64>(3)?, "username": r.get::<_, Option<String>>(4)?, "name": r.get::<_, Option<String>>(5)? })))?.collect::<rusqlite::Result<Vec<_>>>()?.into()
        }
        (["items", _, "versions", v], Some(id)) => {
            let db = store.db();
            let mut i = store.may(&db, p.id, id, Right::Look)?;
            let v: i64 = v.parse().unwrap_or(0);
            (i.size, i.changed) = db.prepare_cached("SELECT size, changed FROM versions WHERE id = ? AND item = ?")?.query_row([v, id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?.map_or_else(missing, Ok)?;
            drop(db);
            return hand_out(r, &i, &store.own("versions").join(v.to_string()));
        }
        (["items", _, "sharing"], Some(id)) => sharing(store, p, id)?,
        (["small", _], Some(id)) => {
            let (i, at) = { let db = store.db(); let i = store.may(&db, p.id, id, Right::Look)?; let at = store.path(&db, i.owner, id)?; (i, at) };
            return small_picture(store, r, &i, at);
        }
        (["photo", _], Some(id)) => return http::file(r, &store.own("small").join(format!("person-{id}")), "image/jpeg", &format!("\"p{id}-{}\"", r.number("v").unwrap_or(0)), FOREVER),
        (["back"], _) => return http::file(r, &store.own("small").join(format!("back-{}", p.id)), "image/jpeg", &format!("\"b{}-{}\"", p.id, r.number("v").unwrap_or(0)), FOREVER),
        (["zip"], _) => {
            let ids = tops(store, numbers(r.get("ids")))?;
            let db = store.db();
            let tops = ids.into_iter().map(|id| store.may(&db, p.id, id, Right::Look)).collect::<Result<Vec<_>>>()?;
            if tops.is_empty() { return missing() }
            let name = if tops.len() == 1 { tops[0].name.clone() } else { "Bulud".into() };
            return zip_of(store, &db, &tops, &name);
        }
        (["uploads", _], Some(id)) => { let u = upload(store, p, id)?; json!({ "id": id, "have": fs::metadata(store.part(&id.to_string())).map_or(0, |m| m.len()), "size": u.size }) }
        _ => return missing(),
    }).packed(r))
}

// ---- changing things

/// Writes down that something has another name or lies somewhere else now.
pub fn carried(store: &Store, db: &Connection, p: &Person, was: &Item) -> Result<()> {
    let i = store.get(db, was.id)?;
    if i.parent != was.parent { let to = if i.parent == 0 { String::new() } else { store.get(db, i.parent)?.name }; store.note(db, p.id, "move", &i, &to, 0) }
    // a program saves under another name first
    else if crate::dav::passing(&was.name) { store.note(db, p.id, "add", &i, "", 0) }
    else if i.name != was.name { store.note(db, p.id, "rename", &i, &was.name, 0) }
    Ok(())
}
/// What happened to the files of this person, and to those that others share, since they do. The newest first.
fn activity(store: &Store, p: &Person, r: &Request) -> Result<Value> {
    const LINES: usize = 60;
    let db = store.db();
    let mut q = db.prepare_cached("WITH RECURSIVE t(n, since) AS (SELECT item, made FROM shares WHERE person = ?1 UNION SELECT i.id, t.since FROM items i JOIN t ON i.parent = t.n),
        a AS (SELECT * FROM (SELECT id, made, who, owner, item, what, name, more, whom, many FROM acts WHERE owner = ?1 AND made < ?2 AND (?3 = 0 OR who <> ?1) ORDER BY made DESC, id DESC LIMIT ?4)
            UNION SELECT a.id, a.made, a.who, a.owner, a.item, a.what, a.name, CASE WHEN a.what <> 'move' OR EXISTS (SELECT 1 FROM t WHERE t.n = a.parent) THEN a.more END, a.whom, CASE WHEN EXISTS (SELECT 1 FROM t WHERE t.n = a.parent) THEN a.many ELSE 1 END
            FROM t CROSS JOIN acts a ON a.item = t.n AND a.made >= t.since WHERE a.owner <> ?1 AND a.made < ?2 AND (?3 = 0 OR a.who <> ?1) AND (a.what NOT IN ('share', 'unshare', 'link', 'unlink') OR a.what = 'share' AND a.whom = ?1))
        SELECT made, who, owner, item, what, name, more, whom, many FROM a ORDER BY made DESC, id DESC LIMIT ?4")?;
    type Line = (i64, i64, i64, i64, String, String, Option<String>, i64, i64);
    let lines: Vec<Line> = q.query_map(params![p.id, r.number("before").unwrap_or(i64::MAX), r.number("others").unwrap_or(0), LINES as i64], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut people: std::collections::HashMap<i64, Value> = Default::default();
    // somebody may be gone by now
    let mut person = |id: i64| people.entry(id).or_insert_with(|| person_json(&db, id).unwrap_or(Value::Null)).clone();
    let all: Vec<Value> = lines.iter().map(|(made, who, owner, item, what, name, more, whom, many)| {
        let now = store.right(&db, p.id, *item).ok().filter(|(i, _)| i.trash == 0).map(|(i, right)| { let mut v = i.json(); v["change"] = json!(right >= Right::Change); if i.owner != p.id { v["owner"] = person(i.owner) } v });
        json!({ "made": made, "who": person(*who), "owner": if *owner == p.id { Value::Null } else { person(*owner) }, "what": what, "name": name, "more": more, "whom": if *whom == 0 { Value::Null } else { person(*whom) }, "many": many, "item": now })
    }).collect();
    Ok(json!({ "acts": all, "more": lines.len() == LINES }))
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Deed {
    Rename { id: i64, name: String },
    Move { ids: Vec<i64>, to: i64 },
    Copy { ids: Vec<i64>, to: i64 },
    Trash { ids: Vec<i64> },
    Restore { ids: Vec<i64> },
    Delete { ids: Vec<i64> },
    /// Everything in the trash.
    Empty,
    Star { ids: Vec<i64>, on: bool },
}
fn deed(store: &Store, p: &Person, d: Deed) -> Result<Value> {
    let each = |ids: Vec<i64>, least: Right, run: &dyn Fn(&Connection, &Item) -> Result<()>| -> Result<Value> {
        for id in &ids { let db = store.db(); let i = store.may(&db, p.id, *id, least)?; run(&db, &i)? }
        Ok(json!({ "ids": ids }))
    };
    match d {
        Deed::Rename { id, name } => { let db = store.db(); let i = store.may(&db, p.id, id, Right::Change)?; store.rename(&db, &i, i.parent, &name)?; carried(store, &db, p, &i)?; Ok(store.get(&db, id)?.json()) }
        Deed::Move { ids, to } => each(tops(store, ids)?, Right::Change, &|db, i| {
            let (owner, parent) = store.target(db, p.id, to)?;
            if owner != i.owner { return bad("This belongs to somebody else. Copy it instead") }
            if parent == i.parent { return Ok(()) }
            // who may change only one shared folder can't take things out of it
            if i.owner != p.id && parent == 0 { return crate::http::denied() }
            store.rename(db, i, parent, &i.name)?;
            carried(store, db, p, i)
        }),
        Deed::Copy { ids, to } => { let new = tops(store, ids)?.into_iter().map(|id| { let new = store.copy(p.id, id, to, None)?; let db = store.db(); store.note(&db, p.id, "copy", &store.get(&db, new)?, "", 0); Ok(new) }).collect::<Result<Vec<_>>>()?; Ok(json!({ "ids": new })) }
        Deed::Trash { ids } => each(tops(store, ids)?, Right::Change, &|db, i| { store.to_trash(db, i)?; store.note(db, p.id, "trash", i, "", 0); Ok(()) }),
        Deed::Restore { ids } => each(ids, Right::Own, &|db, i| { store.restore(db, i)?; store.note(db, p.id, "restore", &store.get(db, i.id)?, "", 0); Ok(()) }),
        Deed::Delete { ids } => each(ids, Right::Own, &|db, i| { store.delete(db, i)?; store.note(db, p.id, "delete", i, "", 0); Ok(()) }),
        Deed::Empty => { let ids: Vec<i64> = store.db().prepare("SELECT id FROM items WHERE owner = ? AND trash = id")?.query_map([p.id], |r| r.get(0))?.flatten().collect(); deed(store, p, Deed::Delete { ids }) }
        Deed::Star { ids, on } => each(ids, Right::Own, &|db, i| { db.prepare_cached("UPDATE items SET star = ? WHERE id = ?")?.execute(params![on, i.id])?; Ok(()) }),
    }
}

struct Upload { parent: i64, owner: i64, name: String, size: i64, changed: i64, instead: i64 }
fn upload(store: &Store, p: &Person, id: i64) -> Result<Upload> {
    store.db().prepare_cached("SELECT parent, owner, name, size, changed, instead FROM uploads WHERE id = ? AND person = ?")?.query_row([id, p.id], |r| Ok(Upload { parent: r.get(0)?, owner: r.get(1)?, name: r.get(2)?, size: r.get(3)?, changed: r.get(4)?, instead: r.get(5)? })).optional()?.map_or_else(missing, Ok)
}
/// What is there already under this name. Without a choice, the page has to ask.
fn instead(store: &Store, db: &Connection, owner: i64, parent: i64, name: &str, choice: &str) -> Result<Option<Item>> {
    match (store.child(db, owner, parent, name)?, choice) {
        (None, _) | (_, "both") => Ok(None),
        (Some(i), "replace") if !i.dir => Ok(Some(i)),
        _ => no("409 Conflict", "exists", "There is something with this name already"),
    }
}
#[derive(Deserialize)]
struct Begin { #[serde(default)] parent: i64, #[serde(default)] name: String, size: i64, #[serde(default)] changed: i64, #[serde(default)] choice: String, /** A new version of this file, if it is still as it `was`. */ #[serde(default)] item: i64, was: Option<i64> }
/// A large file comes in parts, so a broken connection costs little. The same file goes on where it stopped.
fn begin(store: &Store, p: &Person, mut b: Begin) -> Result<Value> {
    if b.size < 0 { return bad("This can't be read") }
    let db = store.db();
    let known = if b.item == 0 { None } else {
        let i = store.may(&db, p.id, b.item, Right::Change)?;
        if i.dir || i.trash != 0 { return missing() }
        if b.was.is_some_and(|w| w != i.changed) { return no("409 Conflict", "changed", "Somebody else changed this file meanwhile") }
        b.name = i.name.clone();
        Some(i)
    };
    let name = crate::store::good_name(&b.name)?;
    // somebody may change a file that was shared alone, but not the folder around it
    let (owner, parent) = match &known { Some(i) => (i.owner, i.parent), None => store.target(&db, p.id, b.parent)? };
    let old: Option<i64> = db.prepare_cached("SELECT id FROM uploads WHERE person = ? AND parent = ? AND name = ? AND size = ? AND changed = ? AND (?6 = 0 OR instead = ?6)")?.query_row(params![p.id, parent, name, b.size, b.changed, b.item], |r| r.get(0)).optional()?;
    if let Some(id) = old && let Ok(m) = fs::metadata(store.part(&id.to_string())) { return Ok(json!({ "id": id, "have": m.len() })) }
    let over = match known { Some(i) => Some(i), None => instead(store, &db, owner, parent, name, &b.choice)? };
    let waiting: i64 = db.prepare_cached("SELECT coalesce(sum(size), 0) FROM uploads WHERE owner = ?")?.query_row([owner], |r| r.get(0))?;
    store.room(&db, owner, b.size + waiting)?;
    db.prepare_cached("INSERT INTO uploads (person, parent, owner, name, size, changed, instead, made) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")?.execute(params![p.id, parent, owner, name, b.size, b.changed, over.map_or(0, |i| i.id), now()])?;
    let id = db.last_insert_rowid();
    fs::File::create(store.part(&id.to_string()))?;
    Ok(json!({ "id": id, "have": 0 }))
}
fn go_on(store: &Store, p: &Person, id: i64, at: u64, body: &mut Incoming) -> Result<Value> {
    let u = upload(store, p, id)?;
    let part = store.part(&id.to_string());
    let writer = Writer::take_over(&store.data, id)?;
    fn mine<T>(done: std::io::Result<Option<T>>) -> Result<T> { done?.map_or_else(|| no("409 Conflict", "taken", "Another connection went on with this upload"), Ok) }
    let mut f = fs::OpenOptions::new().write(true).open(&part)?;
    let have = f.metadata()?.len();
    // the beginning of a part may have arrived before the connection broke
    if at > have { return no("409 Conflict", "gap", have.to_string()) }
    if at + body.left > u.size as u64 { return bad("This is more than the file has") }
    f.seek(std::io::SeekFrom::Start(at))?;
    mine(writer.run(|| f.set_len(at)))??;
    pour(body, |b| Ok(mine(writer.run(|| f.write_all(b)))??))?;
    let have = f.metadata()?.len();
    if have < u.size as u64 { return Ok(json!({ "have": have })) }
    if u.changed > 0 { f.set_modified(UNIX_EPOCH + Duration::from_millis(u.changed as u64))? }
    f.sync_data()?;
    let db = store.db();
    let old = if u.instead != 0 { store.get(&db, u.instead).ok().filter(|i| i.trash == 0) } else { None };
    // the folder may have gone, or the right to write there
    match &old { Some(i) => { store.may(&db, p.id, i.id, Right::Change)?; } None => { store.target(&db, p.id, u.parent)?; } }
    // nobody may open the file again between here and its place
    let i = mine(writer.run(|| store.place(&db, p.id, u.owner, u.parent, &u.name, &part, old.as_ref())))??;
    Writer::end(&store.data, id);
    db.prepare_cached("DELETE FROM uploads WHERE id = ?")?.execute([id])?;
    store.note(&db, p.id, if old.is_some() { "change" } else { "add" }, &i, "", 0);
    Ok(json!({ "have": have, "item": i.json() }))
}

fn sharing(store: &Store, p: &Person, id: i64) -> Result<Value> {
    let db = store.db();
    store.may(&db, p.id, id, Right::Own)?;
    let people: Vec<Value> = db.prepare_cached("SELECT p.id, p.username, p.name, p.surname, p.photo, s.change FROM shares s JOIN people p ON p.id = s.person WHERE s.item = ? ORDER BY s.made")?.query_map([id], |r| Ok(json!({ "id": r.get::<_, i64>(0)?, "username": r.get::<_, String>(1)?, "name": r.get::<_, String>(2)?, "surname": r.get::<_, String>(3)?, "photo": r.get::<_, i64>(4)?, "change": r.get::<_, bool>(5)? })))?.collect::<rusqlite::Result<_>>()?;
    let link: Option<Value> = db.prepare_cached("SELECT token, until, lock IS NOT NULL FROM links WHERE item = ? AND (until = 0 OR until > ?)")?.query_row([id, now()], |r| Ok(json!({ "token": r.get::<_, String>(0)?, "until": r.get::<_, i64>(1)?, "locked": r.get::<_, bool>(2)? }))).optional()?;
    Ok(json!({ "people": people, "link": link }))
}
#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Share {
    Give { person: i64, change: bool },
    Take { person: i64 },
    /// Days: 0 is without an end. No password: leaves it as it is. An empty one takes it away.
    Link { days: i64, password: Option<String> },
    Unlink,
}
fn share(store: &Store, p: &Person, id: i64, s: Share) -> Result<Value> {
    {
        let lock = match &s { Share::Link { password: Some(w), .. } if !w.is_empty() => { if w.chars().count() < 4 { return bad("Take at least 4 letters or digits") } Some(accounts::sha(&format!("{id}:{w}"))) } _ => None };
        let db = store.db();
        let i = store.may(&db, p.id, id, Right::Own)?;
        if i.trash != 0 { return missing() }
        match s {
            Share::Give { person, change } => { if person == p.id { return bad("This is yours already") } db.execute("INSERT INTO shares (item, person, change, made) SELECT ?1, id, ?3, ?4 FROM people WHERE id = ?2 ON CONFLICT (person, item) DO UPDATE SET change = ?3", params![id, person, change, Store::moment(&db, p.id)?])?; store.note(&db, p.id, "share", &i, "", person) }
            Share::Take { person } => { if db.execute("DELETE FROM shares WHERE item = ? AND person = ?", [id, person])? > 0 { store.note(&db, p.id, "unshare", &i, "", person) } }
            Share::Link { days, password } => {
                let until = if days > 0 { now() + days.min(3650) * DAY } else { 0 };
                db.execute("DELETE FROM links WHERE item = ? AND until > 0 AND until <= ?", [id, now()])?;
                db.execute("INSERT INTO links (token, item, until, lock, made) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (item) DO UPDATE SET until = ?3", params![accounts::token(14)?, id, until, lock, now()])?;
                store.note(&db, p.id, "link", &i, "", 0);
                if password.is_some() { db.execute("UPDATE links SET lock = ? WHERE item = ?", params![lock, id])?; }
            }
            Share::Unlink => { if db.execute("DELETE FROM links WHERE item = ?", [id])? > 0 { store.note(&db, p.id, "unlink", &i, "", 0) } }
        }
    }
    sharing(store, p, id)
}

#[derive(Deserialize)]
struct About { name: String, surname: String }
#[derive(Deserialize)]
struct Says { #[serde(default)] old: String, #[serde(default)] new: String, #[serde(default)] code: String, #[serde(default)] on: Option<bool>, #[serde(default)] label: String, #[serde(default)] language: String }
/// Everything that changes something.
pub fn change(store: &Store, door: &Door, p: &Person, r: &Request, path: &[&str], body: &mut Incoming) -> Result<Reply> {
    let id = path.get(1).and_then(|n| n.parse::<i64>().ok());
    // whoever came in with a first password has to choose an own one before anything else
    if p.must && (r.method.as_str(), path) != ("POST", &["me", "password"]) { return no("403 Forbidden", "must", "Choose a password of your own first") }
    let choice = r.get("choice").unwrap_or_default();
    Ok(Reply::json(match (r.method.as_str(), path, id) {
        ("POST", ["items"], _) => deed(store, p, http::json(body)?)?,
        ("POST", ["folder"], _) => {
            #[derive(Deserialize)]
            struct New { parent: i64, name: String, /** One that is there already is fine too. */ #[serde(default)] any: bool }
            let n: New = http::json(body)?;
            let db = store.db();
            let (owner, parent) = store.target(&db, p.id, n.parent)?;
            match store.child(&db, owner, parent, n.name.trim())? { Some(i) if n.any && i.dir => i.json(), _ => { let id = store.make_folder(&db, owner, parent, &n.name)?; let i = store.get(&db, id)?; store.note(&db, p.id, "folder", &i, "", 0); i.json() } }
        }
        // a small file in one go
        ("PUT", ["new"], _) => {
            let name = r.get("name").unwrap_or_default();
            crate::store::good_name(&name)?;
            let (owner, parent) = { let db = store.db(); let t = store.target(&db, p.id, r.number("parent").unwrap_or(0))?; instead(store, &db, t.0, t.1, &name, &choice)?; store.room(&db, t.0, body.left as i64)?; t };
            let part = receive(store, body, r.number("changed"))?;
            let db = store.db();
            let old = instead(store, &db, owner, parent, &name, &choice);
            old.and_then(|old| store.place(&db, p.id, owner, parent, &name, &part, old.as_ref()).inspect(|i| store.note(&db, p.id, if old.is_some() { "change" } else { "add" }, i, "", 0))).inspect_err(|_| { let _ = fs::remove_file(&part); })?.json()
        }
        ("PUT", ["items", _, "content"], Some(id)) => {
            let was = r.number("was");
            let same = |i: &Item| if i.dir || i.trash != 0 { missing() } else if was.is_some_and(|w| w != i.changed) { no("409 Conflict", "changed", "Somebody else changed this file meanwhile") } else { Ok(()) };
            { let db = store.db(); let i = store.may(&db, p.id, id, Right::Change)?; same(&i)?; store.room(&db, i.owner, body.left as i64 - i.size)? }
            let part = receive(store, body, None)?;
            let db = store.db();
            store.may(&db, p.id, id, Right::Change).and_then(|i| { same(&i)?; store.place(&db, p.id, i.owner, i.parent, &i.name, &part, Some(&i)).inspect(|i| store.note(&db, p.id, "change", i, "", 0)) }).inspect_err(|_| { let _ = fs::remove_file(&part); })?.json()
        }
        ("POST", ["items", _, "versions", v], Some(id)) => { let db = store.db(); let i = store.may(&db, p.id, id, Right::Change)?; let i = store.bring_back(&db, p.id, &i, v.parse().unwrap_or(0))?; store.note(&db, p.id, "back", &i, "", 0); i.json() }
        ("DELETE", ["items", _, "versions", v], Some(id)) => {
            let (db, v) = (store.db(), v.parse::<i64>().unwrap_or(0));
            store.may(&db, p.id, id, Right::Own)?;
            if !db.prepare_cached("SELECT 1 FROM versions WHERE id = ? AND item = ?")?.exists([v, id])? { return missing() }
            store.drop_version(&db, v)?;
            json!({})
        }
        ("POST", ["items", _, "sharing"], Some(id)) => share(store, p, id, http::json(body)?)?,
        ("DELETE", ["shared", _], Some(id)) => { store.db().execute("DELETE FROM shares WHERE item = ? AND person = ?", [id, p.id])?; json!({}) }
        ("POST", ["uploads"], _) => begin(store, p, http::json(body)?)?,
        ("PUT", ["uploads", _], Some(id)) => go_on(store, p, id, r.number("at").unwrap_or(0).max(0) as u64, body)?,
        ("DELETE", ["uploads", _], Some(id)) => { upload(store, p, id)?; store.db().execute("DELETE FROM uploads WHERE id = ?", [id])?; Writer::end(&store.data, id); let _ = fs::remove_file(store.part(&id.to_string())); json!({}) }
        ("PUT", ["small", _], Some(id)) => {
            let b = http::bytes(body, 900 << 10)?;
            if !b.starts_with(&[0xff, 0xd8, 0xff]) { return bad("This is no picture") }
            let i = store.may(&store.db(), p.id, id, Right::Change)?;
            // somebody may have changed the file while another browser was still drawing it
            if r.number("was").is_some_and(|w| w != i.changed) { return no("409 Conflict", "changed", "This file has changed meanwhile") }
            let at = store.small(i.id, i.changed, if r.number("w") == Some(small::WIDTHS[1] as i64) { small::WIDTHS[1] } else { small::WIDTHS[0] });
            fs::create_dir_all(at.parent().unwrap_or(&at))?;
            fs::write(at, b)?;
            json!({})
        }
        ("POST", ["me"], _) => { let a: About = http::json(body)?; store.db().execute("UPDATE people SET name = ?, surname = ? WHERE id = ?", params![accounts::short(&a.name), accounts::short(&a.surname), p.id])?; me(store, &accounts::by_id(store, p.id)?)? }
        // the picture on the first page. Without a body it only moves
        ("PUT" | "POST", ["me", "back"], _) => {
            let at = |name| r.number(name).unwrap_or(50).clamp(0, 100);
            if r.method == "PUT" {
                let b = http::bytes(body, 900 << 10)?;
                if !b.starts_with(&[0xff, 0xd8, 0xff]) { return bad("This is no picture") }
                fs::write(store.own("small").join(format!("back-{}", p.id)), b)?;
                store.db().execute("INSERT OR REPLACE INTO backs (person, made, x, y, dark) VALUES (?, ?, 50, 50, 0)", [p.id, now()])?;
            }
            let db = store.db();
            db.execute("UPDATE backs SET x = ?, y = ?, dark = ? WHERE person = ?", params![at("x"), at("y"), r.number("dark") == Some(1), p.id])?;
            json!({ "back": back(&db, p)? })
        }
        ("DELETE", ["me", "back"], _) => { let _ = fs::remove_file(store.own("small").join(format!("back-{}", p.id))); store.db().execute("DELETE FROM backs WHERE person = ?", [p.id])?; json!({ "back": null }) }
        ("POST", ["me", "looked"], _) => { store.db().execute("INSERT INTO looks (person, made) VALUES (?1, max(?2, (SELECT coalesce(max(made), 0) FROM acts))) ON CONFLICT (person) DO UPDATE SET made = ?2", [p.id, now()])?; json!({}) }
        ("POST", ["me", "language"], _) => { let s: Says = http::json(body)?; if !["", "en", "de", "az"].contains(&s.language.as_str()) { return bad("Nobody knows this language") } store.db().execute("UPDATE people SET language = ? WHERE id = ?", params![s.language, p.id])?; json!({}) }
        ("PUT", ["me", "photo"], _) => {
            let b = http::bytes(body, 400 << 10)?;
            if !b.starts_with(&[0xff, 0xd8, 0xff]) { return bad("This is no picture") }
            fs::write(store.own("small").join(format!("person-{}", p.id)), b)?;
            store.db().execute("UPDATE people SET photo = ? WHERE id = ?", [now(), p.id])?;
            json!({ "photo": accounts::by_id(store, p.id)?.photo })
        }
        ("DELETE", ["me", "photo"], _) => { let _ = fs::remove_file(store.own("small").join(format!("person-{}", p.id))); store.db().execute("UPDATE people SET photo = 0 WHERE id = ?", [p.id])?; json!({ "photo": 0 }) }
        ("POST", ["me", "password"], _) => { let s: Says = http::json(body)?; accounts::change_password(store, door, p, &s.old, &s.new, r)?; json!({}) }
        ("POST", ["me", "code"], _) => { let s: Says = http::json(body)?; match s.on { None => accounts::code_begin(store, p)?, Some(on) => accounts::code_turn(store, p, &s.code, on)? } }
        ("POST", ["drives"], _) => { let s: Says = http::json(body)?; accounts::add_key(store, p, &s.label)? }
        ("DELETE", ["drives", _], Some(id)) => { store.db().execute("DELETE FROM keys WHERE id = ? AND person = ?", [id, p.id])?; json!({}) }
        ("DELETE", ["sessions", t], _) => { store.db().execute("DELETE FROM sessions WHERE person = ? AND substr(ticket, 1, 16) = ?", params![p.id, t])?; json!({}) }
        _ => return missing(),
    }))
}

// ---- a link for people without an account

/// The thing behind a link, and the key that opens it if there is a password.
fn behind(store: &Store, db: &Connection, token: &str, key: &str) -> Result<(Item, Option<String>, bool)> {
    let found: Option<(i64, Option<String>)> = db.prepare_cached("SELECT l.item, l.lock FROM links l JOIN items i ON i.id = l.item JOIN people p ON p.id = i.owner WHERE l.token = ? AND (l.until = 0 OR l.until > ?) AND i.trash = 0 AND p.off = 0")?.query_row(params![token, now()], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    let Some((id, lock)) = found else { return no("404 Not Found", "used", "This link does not work any more") };
    let want = lock.map(|l| accounts::sha(&format!("{token}:{l}"))[..32].to_string());
    let open = want.as_ref().is_none_or(|w| accounts::same(w, key));
    Ok((store.get(db, id)?, want, open))
}
pub fn link(store: &Store, r: &Request, path: &[&str], body: &mut Incoming) -> Result<Reply> {
    let [token, rest @ ..] = path else { return missing() };
    let key = r.get("key").unwrap_or_default();
    if r.method == "POST" && rest.is_empty() {
        #[derive(Deserialize)]
        struct Word { password: String }
        let w: Word = http::json(body)?;
        let (i, want, _) = behind(store, &store.db(), token, "")?;
        let given = accounts::sha(&format!("{token}:{}", accounts::sha(&format!("{}:{}", i.id, w.password))))[..32].to_string();
        // one wrong guess a second for each visitor, and never more than there are threads
        if want.as_ref() != Some(&given) { std::thread::sleep(Duration::from_secs(1)); return no("403 Forbidden", "wrong-link", "This is not the password") }
        return Ok(Reply::json(json!({ "key": given })));
    }
    if !r.is_get() { return missing() }
    let db = store.db();
    let (top, _, open) = behind(store, &db, token, &key)?;
    if !open { return if rest.is_empty() { Ok(Reply::json(json!({ "locked": true }))) } else { crate::http::denied() } }
    let inside = |id: &str| -> Result<Item> {
        let id: i64 = id.parse().unwrap_or(0);
        if store.chain(&db, id)?.iter().any(|f| f.id == top.id) { let i = store.get(&db, id)?; if i.trash == 0 { return Ok(i) } }
        missing()
    };
    match rest {
        [] => { let by = person_json(&db, top.owner)?; let mut v = top.json(); v["by"] = json!(if by["name"] == "" { by["username"].clone() } else { by["name"].clone() }); Ok(Reply::json(v)) }
        ["folder", id] => {
            let f = inside(id)?;
            if !f.dir { return missing() }
            store.scan(&db, f.owner, f.id)?;
            let way: Vec<Value> = store.chain(&db, f.id)?.iter().skip_while(|i| i.id != top.id).map(|i| json!({ "id": i.id, "name": i.name })).collect();
            let items = rows(&db, &format!("SELECT {ITEM} FROM items WHERE owner = ? AND parent = ? AND trash = 0 AND name NOT LIKE '.%'"), [f.owner, f.id])?;
            Ok(Reply::json(json!({ "id": f.id, "path": way, "items": all(&items) })).packed(r))
        }
        [what @ ("content" | "small"), id] => {
            let i = inside(id)?;
            if i.dir { return missing() }
            let at = store.path(&db, i.owner, i.id)?;
            drop(db);
            if *what == "small" { small_picture(store, r, &i, at) } else { hand_out(r, &i, &at) }
        }
        ["zip"] => { let ids = r.get("ids").unwrap_or_default(); let tops = if ids.is_empty() { vec![top.clone()] } else { ids.split(',').map(inside).collect::<Result<Vec<_>>>()? }; zip_of(store, &db, &tops, &top.name) }
        _ => missing(),
    }
}

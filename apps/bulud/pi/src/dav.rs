//! Bulud as a drive in Finder, in the Explorer of Windows and in Linux, over WebDAV (RFC 4918). Each computer has a password
//! of its own. It shows the files of one person.
use crate::{accounts::Person, files, http::{self, Body, Incoming, No, Reply, Request, Result, bad, missing, no}, store::{Item, Store, item, ITEM, now}, zip::to_date};
use std::fmt::Write as _;

/// Programs leave these behind while they work. Nobody looks for them in the trash.
pub fn passing(name: &str) -> bool { name.starts_with("._") || name.starts_with("~$") || name.starts_with(".~") || matches!(name, ".DS_Store" | "Thumbs.db" | "desktop.ini") || name.ends_with(".tmp") }
fn xml(text: &str) -> String { text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }
/// Sun, 06 Nov 1994 08:49:37 GMT
pub fn http_date(ms: i64) -> String {
    let s = ms.div_euclid(1000);
    let (days, rest) = (s.div_euclid(86_400), s.rem_euclid(86_400));
    let (y, m, d) = to_date(days);
    format!("{}, {d:02} {} {y:04} {:02}:{:02}:{:02} GMT", ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"][days.rem_euclid(7) as usize], ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m as usize - 1], rest / 3600, rest / 60 % 60, rest % 60)
}

struct Place { /** The folder it lies in. */ parent: i64, name: String, /** None: not there yet. The top has an id of 0. */ id: Option<i64>, item: Option<Item> }
/// Walks from the top to what the address says.
fn find(store: &Store, db: &rusqlite::Connection, who: i64, path: &str) -> Result<Place> {
    let names: Vec<String> = path.trim_start_matches("/dav").split('/').filter(|n| !n.is_empty()).map(http::plain).collect();
    // such a name never reaches the disk
    if names.iter().any(|n| crate::store::good_name(n).is_err()) { return missing() }
    let Some((last, way)) = names.split_last() else { return Ok(Place { parent: 0, name: String::new(), id: Some(0), item: None }) };
    let mut at = 0;
    let step = |at: i64, name: &str| -> Result<Option<Item>> {
        let here = store.child(db, who, at, name)?;
        // somebody may have put it on the disk directly
        if here.is_none() && store.path(db, who, at)?.join(name).exists() { store.scan(db, who, at)?; return store.child(db, who, at, name) }
        Ok(here)
    };
    for name in way { at = match step(at, name)? { Some(i) if i.dir => i.id, _ => return no("409 Conflict", "missing", "The folder is not there") } }
    let found = step(at, last)?;
    Ok(Place { parent: at, name: last.clone(), id: found.as_ref().map(|i| i.id), item: found })
}
fn to(r: &Request) -> Result<String> {
    let all = r.destination.as_deref().unwrap_or_default();
    let path = match all.split_once("://") { Some((_, rest)) => rest.find('/').map_or("/", |n| &rest[n..]), None => all };
    if path.starts_with("/dav") { Ok(path.into()) } else { bad("This address is not on this drive") }
}
fn done(new: bool) -> Result<Reply> { Ok(Reply::empty(if new { "201 Created" } else { "204 No Content" })) }

pub fn answer(store: &Store, p: &Person, r: &Request, body: &mut Incoming) -> Result<Reply> {
    match r.method.as_str() {
        "OPTIONS" => Ok(Reply::empty("200 OK").with("DAV", "1, 2").with("MS-Author-Via", "DAV").with("Allow", "OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, COPY, MOVE, PROPFIND, PROPPATCH, LOCK, UNLOCK")),
        "GET" | "HEAD" => {
            let db = store.db();
            let Some(i) = find(store, &db, p.id, &r.path)?.item else { return missing() };
            if i.dir { return bad("This is a folder") }
            let path = store.path(&db, p.id, i.id)?;
            drop(db);
            Ok(http::file(r, &path, files::kind(&i.name), &i.tag(), http::ASK)?.with("Last-Modified", &http_date(i.changed)))
        }
        "PROPFIND" => { http::bytes(body, http::MOST_JSON)?; list(store, p, r) }
        "PROPPATCH" => {
            http::bytes(body, http::MOST_JSON)?;
            // the times that Windows wants to set are not kept, and it only needs to hear yes
            Ok(multi(format!("<D:response><D:href>{}</D:href><D:propstat><D:prop/><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>", xml(&r.path))))
        }
        "MKCOL" => {
            let db = store.db();
            let at = find(store, &db, p.id, &r.path)?;
            if at.id.is_some() { return no("405 Method Not Allowed", "exists", "There is something with this name already") }
            let id = store.make_folder(&db, p.id, at.parent, &at.name)?;
            store.note(&db, p.id, "folder", &store.get(&db, id)?, "", 0);
            done(true)
        }
        "PUT" => put(store, p, r, body),
        "DELETE" => {
            let db = store.db();
            let Some(i) = find(store, &db, p.id, &r.path)?.item else { return missing() };
            remove(store, &db, &i)?;
            store.note(&db, p.id, "trash", &i, "", 0);
            done(false)
        }
        "MOVE" | "COPY" => carry(store, p, r),
        "LOCK" => {
            http::bytes(body, http::MOST_JSON)?;
            // One person, and a new version for each save: nobody can lose work, so a lock only has to look like one.
            let token = format!("urn:uuid:{}", crate::accounts::token(20)?);
            let xml = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><D:prop xmlns:D=\"DAV:\"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-3600</D:timeout><D:locktoken><D:href>{token}</D:href></D:locktoken><D:lockroot><D:href>{}</D:href></D:lockroot></D:activelock></D:lockdiscovery></D:prop>", xml(&r.path));
            Ok(Reply::new("200 OK", "application/xml; charset=utf-8", "no-store", Body::Made(xml.into_bytes())).with("Lock-Token", &format!("<{token}>")))
        }
        "UNLOCK" => done(false),
        _ => no("405 Method Not Allowed", "invalid", "Not understood"),
    }
}
fn remove(store: &Store, db: &rusqlite::Connection, i: &Item) -> Result<()> {
    store.to_trash(db, i)?;
    if passing(&i.name) { store.delete(db, &store.get(db, i.id)?)? }
    Ok(())
}

fn multi(body: String) -> Reply { Reply::new("207 Multi-Status", "application/xml; charset=utf-8", "no-store", Body::Made(format!("<?xml version=\"1.0\" encoding=\"utf-8\"?><D:multistatus xmlns:D=\"DAV:\">{body}</D:multistatus>").into_bytes())) }
fn list(store: &Store, p: &Person, r: &Request) -> Result<Reply> {
    let db = store.db();
    let at = find(store, &db, p.id, &r.path)?;
    let Some(id) = at.id else { return missing() };
    let (used, most) = (store.used(&db, p.id)?, store.most(&db, p.id)?);
    let room = (most - used).max(0).min(crate::store::disk(&store.base()).map_or(i64::MAX, |d| d.1 as i64));
    let mut out = String::new();
    let mut one = |href: &str, name: &str, i: Option<&Item>| {
        let dir = i.is_none_or(|i| i.dir);
        let changed = i.map_or_else(now, |i| i.changed);
        let _ = write!(out, "<D:response><D:href>{}{}</D:href><D:propstat><D:prop><D:displayname>{}</D:displayname><D:getlastmodified>{}</D:getlastmodified>", xml(href), if dir && !href.ends_with('/') { "/" } else { "" }, xml(name), http_date(changed));
        match i.filter(|i| !i.dir) {
            Some(i) => { let _ = write!(out, "<D:resourcetype/><D:getcontentlength>{}</D:getcontentlength><D:getetag>{}</D:getetag><D:getcontenttype>{}</D:getcontenttype>", i.size, xml(&i.tag()), files::kind(&i.name)); }
            None => { let _ = write!(out, "<D:resourcetype><D:collection/></D:resourcetype><D:quota-available-bytes>{room}</D:quota-available-bytes><D:quota-used-bytes>{used}</D:quota-used-bytes>"); }
        }
        out += "<D:supportedlock><D:lockentry><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry></D:supportedlock></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>";
    };
    let here = r.path.trim_end_matches('/');
    one(if at.item.as_ref().is_some_and(|i| !i.dir) { here } else { &r.path }, if id == 0 { "Bulud" } else { &at.name }, at.item.as_ref());
    if r.depth.as_deref() != Some("0") && at.item.as_ref().is_none_or(|i| i.dir) {
        store.scan(&db, p.id, id)?;
        for i in db.prepare_cached(&format!("SELECT {ITEM} FROM items WHERE owner = ? AND parent = ? AND trash = 0"))?.query_map([p.id, id], item)?.flatten() { one(&format!("{here}/{}", http::escaped(&i.name)), &i.name, Some(&i)) }
    }
    Ok(multi(out).packed(r))
}

fn put(store: &Store, p: &Person, r: &Request, body: &mut Incoming) -> Result<Reply> {
    let at = find(store, &store.db(), p.id, &r.path)?;
    if at.id == Some(0) || at.item.as_ref().is_some_and(|i| i.dir) { return no("405 Method Not Allowed", "exists", "This is a folder") }
    store.room(&store.db(), p.id, body.left as i64 - at.item.as_ref().map_or(0, |i| i.size))?;
    let part = files::receive(store, body, None)?;
    let db = store.db();
    // it may have come or gone meanwhile
    let now = find(store, &db, p.id, &r.path).inspect_err(|_| { let _ = std::fs::remove_file(&part); })?;
    let i = store.place(&db, p.id, p.id, now.parent, &now.name, &part, now.item.as_ref()).inspect_err(|_| { let _ = std::fs::remove_file(&part); })?;
    store.note(&db, p.id, if now.item.is_some() { "change" } else { "add" }, &i, "", 0);
    Ok(Reply::empty(if now.item.is_some() { "204 No Content" } else { "201 Created" }).with("ETag", &i.tag()))
}

fn carry(store: &Store, p: &Person, r: &Request) -> Result<Reply> {
    let goal = to(r)?;
    let (from, old, parent, name) = {
        let db = store.db();
        let (from, at) = (find(store, &db, p.id, &r.path)?, find(store, &db, p.id, &goal)?);
        let Some(from) = from.item else { return missing() };
        if at.id == Some(0) { return bad("This is the drive itself") }
        if at.item.as_ref().is_some_and(|o| o.id != from.id) && !r.overwrite { return no("412 Precondition Failed", "exists", "There is something with this name already") }
        (from, at.item.filter(|_| at.id.is_some()), at.parent, at.name)
    };
    let old = old.filter(|o| o.id != from.id);
    let new = old.is_none();
    if r.method == "COPY" {
        if let Some(o) = &old { remove(store, &store.db(), o)? }
        let id = store.copy(p.id, from.id, parent, Some(&name))?;
        let db = store.db();
        store.note(&db, p.id, "copy", &store.get(&db, id)?, "", 0);
        return done(new);
    }
    let db = store.db();
    match &old {
        // programs save into a second file first and then put it over the old one. That is a new version, and not a new file
        Some(o) if !o.dir && !from.dir => {
            let (at, part) = (store.path(&db, p.id, from.id)?, store.part(&format!("over-{}", from.id)));
            std::fs::rename(&at, &part)?;
            match store.place(&db, p.id, p.id, o.parent, &o.name, &part, Some(o)) { Ok(i) => { store.scan(&db, p.id, from.parent)?; store.note(&db, p.id, "change", &i, "", 0) } Err(e) => { std::fs::rename(&part, &at)?; return Err(e) } }
        }
        Some(o) => { remove(store, &db, o)?; store.rename(&db, &from, parent, &name)?; files::carried(store, &db, p, &from)? }
        None => { store.rename(&db, &from, parent, &name)?; files::carried(store, &db, p, &from)? }
    }
    done(new)
}

/// What a computer hears that has not said its password yet.
pub fn ask(secret: &str, stale: bool) -> Reply { Reply::no(No("401 Unauthorized", "denied", "Sign in with the password of this drive".into())).with("WWW-Authenticate", &crate::accounts::challenge(secret, stale)) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dates() {
        assert_eq!(http_date(784_111_777_000), "Sun, 06 Nov 1994 08:49:37 GMT");
        assert_eq!(http_date(0), "Thu, 01 Jan 1970 00:00:00 GMT");
        assert!(passing("._a") && passing("~$b.docx") && !passing("a.docx"));
    }
}

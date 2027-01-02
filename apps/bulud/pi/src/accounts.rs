//! Who may come in. Accounts are made only in the window of Pi Remote, see desk.rs. There are no roles: everybody has an own
//! space, and nobody can look into the one of somebody else.
use crate::{http::{No, Request, Result, bad, missing, no}, store::{DAY, Store, lock, now}, turns::Turn};
use hmac::{Hmac, KeyInit, Mac};
use md5::Md5;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path, sync::{Mutex, atomic::{AtomicU32, Ordering}}, time::Duration};

/// About a second of work for the first Pi, and so much for each guess of somebody who got hold of the file.
const ROUNDS: u32 = 100_000;
const WAITING: u32 = 4;
const START: i64 = 7 * DAY;
pub const REALM: &str = "Bulud";
/// Without letters and digits that look alike.
const LETTERS: &[u8] = b"23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
const WORDS: [&str; 64] = ["amber", "apple", "autumn", "bamboo", "basket", "blue", "boat", "breeze", "bridge", "candle", "cedar", "cherry", "cloud", "coral", "cotton", "crystal", "dawn", "desert", "dolphin", "echo", "ember", "falcon", "feather", "forest", "garden", "ginger", "golden", "harbor", "hazel", "honey", "island", "ivory", "jasmine", "lake", "lantern", "lemon", "lilac", "maple", "marble", "meadow", "melon", "mirror", "morning", "ocean", "olive", "orchid", "paper", "pearl", "pepper", "pine", "planet", "quiet", "rain", "river", "saffron", "silver", "snow", "spring", "summer", "tulip", "velvet", "violet", "walnut", "winter"];

pub fn hex(b: &[u8]) -> String { b.iter().map(|b| format!("{b:02x}")).collect() }
fn random<const N: usize>() -> Result<[u8; N]> { let mut b = [0; N]; File::open("/dev/urandom")?.read_exact(&mut b)?; Ok(b) }
/// A random text out of these letters. Each has the same chance.
pub fn token(length: usize) -> Result<String> {
    let mut s = String::new();
    while s.len() < length { s.extend(random::<32>()?.iter().filter(|b| (**b as usize) < 256 / LETTERS.len() * LETTERS.len()).take(length - s.len()).map(|b| LETTERS[*b as usize % LETTERS.len()] as char)) }
    Ok(s)
}
fn words() -> Result<String> { let b = random::<5>()?; Ok(format!("{}-{}-{}-{}", WORDS[b[0] as usize % 64], WORDS[b[1] as usize % 64], WORDS[b[2] as usize % 64], 10 + (b[3] as u32 * 256 + b[4] as u32) % 90)) }
pub fn sha(text: &str) -> String { hex(&Sha256::digest(text.as_bytes())) }
fn md5(text: &str) -> String { hex(&Md5::digest(text.as_bytes())) }
/// Takes the same time wherever the first difference is.
pub fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |n, (x, y)| n | (x ^ y)) == 0 }

/// The password itself is kept nowhere.
#[derive(Serialize, Deserialize)]
struct Lock { salt: String, rounds: u32, hash: String }
fn work(password: &str, salt: &str, rounds: u32) -> String { let mut out = [0; 32]; pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), salt.as_bytes(), rounds, &mut out); hex(&out) }
pub fn lock_of(password: &str) -> Result<String> {
    match password.chars().count() { 0..8 => return bad("Take at least 8 letters or digits"), 201.. => return bad("This password is too long"), _ => {} }
    let salt = hex(&random::<16>()?);
    Ok(json!(Lock { hash: work(password, &salt, ROUNDS), rounds: ROUNDS, salt }).to_string())
}

/// Guessing is slow for everybody together, whichever instance they come to: one at a time, and a wrong one costs a second more.
pub struct Door { guess: Mutex<()>, turn: Turn, waiting: AtomicU32 }
impl Door {
    pub fn new(data: &Path) -> std::io::Result<Door> { Ok(Door { guess: Mutex::default(), turn: Turn::new(data, "guess")?, waiting: AtomicU32::default() }) }
    pub fn fits(&self, password: &str, lock_text: Option<&str>) -> Result<bool> {
        struct Out<'a>(&'a AtomicU32);
        impl Drop for Out<'_> { fn drop(&mut self) { self.0.fetch_sub(1, Ordering::Relaxed); } }
        let before = self.waiting.fetch_add(1, Ordering::Relaxed);
        let _out = Out(&self.waiting);
        if before >= WAITING || password.len() > 1000 { return no("429 Too Many Requests", "busy", "Others are trying right now. Try again in a moment") }
        struct End<'a>(&'a Turn);
        impl Drop for End<'_> { fn drop(&mut self) { self.0.end() } }
        let _one = lock(&self.guess);
        self.turn.begin();
        let _end = End(&self.turn);
        // somebody who does not exist costs as much as somebody who does
        let l: Lock = lock_text.and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Lock { salt: "none".into(), rounds: ROUNDS, hash: String::new() });
        let fits = same(&work(password, &l.salt, l.rounds), &l.hash);
        if !fits { std::thread::sleep(Duration::from_secs(1)) }
        Ok(fits)
    }
}

#[derive(Clone, Debug)]
pub struct Person { pub id: i64, pub username: String, pub name: String, pub surname: String, pub most: i64, pub photo: i64, pub language: String, pub code_on: bool, pub must: bool }
impl Person { pub fn json(&self) -> Value { json!({ "id": self.id, "username": self.username, "name": self.name, "surname": self.surname, "photo": self.photo }) } }
const PERSON: &str = "p.id, p.username, p.name, p.surname, p.most, p.photo, p.language, p.code_on, p.must";
fn person(r: &rusqlite::Row) -> rusqlite::Result<Person> { Ok(Person { id: r.get(0)?, username: r.get(1)?, name: r.get(2)?, surname: r.get(3)?, most: r.get(4)?, photo: r.get(5)?, language: r.get(6)?, code_on: r.get(7)?, must: r.get(8)? }) }

pub fn who(store: &Store, r: &Request) -> Result<Option<Person>> {
    let Some(ticket) = r.cookie("bulud").filter(|t| !t.is_empty()).map(sha) else { return Ok(None) };
    let db = store.db();
    let found: Option<(Person, i64)> = db.prepare_cached(&format!("SELECT {PERSON}, s.seen FROM sessions s JOIN people p ON p.id = s.person WHERE s.ticket = ? AND p.off = 0"))?.query_row([&ticket], |r| Ok((person(r)?, r.get(9)?))).optional()?;
    let Some((p, seen)) = found else { return Ok(None) };
    // a card wears out, so this is written only now and then
    if now() - seen > 10 * 60_000 {
        db.prepare_cached("UPDATE sessions SET seen = ? WHERE ticket = ?")?.execute(params![now(), ticket])?;
        db.prepare_cached("UPDATE people SET seen = ? WHERE id = ?")?.execute([now(), p.id])?;
    }
    Ok(Some(p))
}
pub fn by_id(store: &Store, id: i64) -> Result<Person> { store.db().prepare_cached(&format!("SELECT {PERSON} FROM people p WHERE p.id = ?"))?.query_row([id], person).optional()?.map_or_else(missing, Ok) }

fn enter(store: &Store, id: i64, agent: &str) -> Result<String> {
    let ticket = hex(&random::<32>()?);
    let db = store.db();
    db.execute("INSERT INTO sessions (ticket, person, agent, made, seen) VALUES (?, ?, ?, ?, ?)", params![sha(&ticket), id, agent, now(), now()])?;
    db.execute("UPDATE people SET seen = ? WHERE id = ?", [now(), id])?;
    Ok(ticket)
}
pub fn cookie(ticket: &str, stay: bool) -> String { format!("bulud={ticket}; Path=/; HttpOnly; SameSite=Lax{}", if stay { "; Max-Age=15552000" } else { "" }) }

#[derive(Deserialize)]
pub struct Login { username: String, password: String, #[serde(default)] code: String, #[serde(default)] pub stay: bool }
pub fn login(store: &Store, door: &Door, l: &Login, agent: &str) -> Result<String> {
    type Found = (i64, Option<String>, bool, Option<String>, bool);
    let found: Option<Found> = store.db().prepare("SELECT id, lock, off, code, code_on FROM people WHERE username = ?")?.query_row([l.username.trim().to_lowercase()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).optional()?;
    let (id, lock, off, secret, code_on) = found.unwrap_or((0, None, false, None, false));
    if !door.fits(&l.password, lock.as_deref())? { return no("403 Forbidden", "wrong", "The username or the password is not right") }
    if off { return no("403 Forbidden", "off", "This account is deactivated") }
    if code_on {
        if l.code.trim().is_empty() { return no("403 Forbidden", "code", "Enter the code from your phone") }
        if !use_code(store, id, secret.as_deref().unwrap_or_default(), &l.code)? { std::thread::sleep(Duration::from_secs(1)); return no("403 Forbidden", "code-wrong", "This code is not right") }
    }
    enter(store, id, agent)
}
/// Says who is there, so that the app for phones finds Bulud, and knows it again at another address. Before the app sends its
/// ticket to a new address, it wants to see that the one there knows the ticket already: `session` is the beginning of what is
/// kept of it, and the proof needs all of that.
pub fn hello(store: &Store, r: &Request) -> Result<Value> {
    let mut v = json!({ "bulud": env!("CARGO_PKG_VERSION"), "id": store.kept("id", || token(20))?, "set": store.is_set() });
    if let (Some(session), Some(nonce)) = (r.get("session").filter(|s| s.len() == 16), r.get("nonce").filter(|n| (16..=100).contains(&n.len()))) {
        let known: Option<String> = store.db().prepare_cached("SELECT ticket FROM sessions WHERE substr(ticket, 1, 16) = ?")?.query_row([session], |r| r.get(0)).optional()?;
        v["proof"] = json!(known.map(|k| sha(&format!("{nonce}:{k}"))));
    }
    Ok(v)
}
pub fn logout(store: &Store, r: &Request) -> Result<()> { if let Some(t) = r.cookie("bulud") { store.db().execute("DELETE FROM sessions WHERE ticket = ?", [sha(t)])?; } Ok(()) }

// ---- the link with which somebody chooses a password

pub fn starts(store: &Store, token: &str) -> Result<Person> {
    let found = store.db().prepare(&format!("SELECT {PERSON} FROM people p WHERE p.start = ? AND p.start_until > ? AND p.off = 0"))?.query_row(params![sha(token), now()], person).optional()?;
    found.map_or_else(|| no("404 Not Found", "used", "This link does not work any more. Ask for a new one"), Ok)
}
pub fn start(store: &Store, token: &str, password: &str, agent: &str) -> Result<String> {
    let p = starts(store, token)?;
    let lock = lock_of(password)?;
    // whoever had the old password is out. The code goes too: a new link is also the way back in for a lost phone
    let changed = store.db().execute("UPDATE people SET lock = ?, must = 0, start = NULL, code_on = 0, code = NULL WHERE id = ? AND start = ?", params![lock, p.id, sha(token)])?;
    if changed == 0 { return no("404 Not Found", "used", "This link does not work any more. Ask for a new one") }
    store.db().execute("DELETE FROM sessions WHERE person = ?", [p.id])?;
    enter(store, p.id, agent)
}
pub fn change_password(store: &Store, door: &Door, p: &Person, old: &str, new: &str, r: &Request) -> Result<()> {
    let lock: Option<String> = store.db().query_row("SELECT lock FROM people WHERE id = ?", [p.id], |r| r.get(0))?;
    if !door.fits(old, lock.as_deref())? { return no("403 Forbidden", "wrong-old", "The old password is not right") }
    let new = lock_of(new)?;
    let db = store.db();
    db.execute("UPDATE people SET lock = ?, must = 0 WHERE id = ?", params![new, p.id])?;
    db.execute("DELETE FROM sessions WHERE person = ? AND ticket <> ?", params![p.id, r.cookie("bulud").map(sha)])?;
    Ok(())
}

// ---- what the window of Pi Remote does

pub fn good_username(text: &str) -> Result<String> {
    let name = text.trim().to_lowercase();
    let ok = (2..=32).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".-_".contains(&b)) && name.as_bytes()[0].is_ascii_alphanumeric() && !name.ends_with('.');
    if ok { Ok(name) } else { bad("A username has 2 to 32 letters from a to z, digits, dots or dashes") }
}
pub fn short(text: &str) -> String { text.trim().chars().filter(|c| !c.is_control()).take(60).collect() }
pub fn create(store: &Store, username: &str, name: &str, surname: &str, most: i64) -> Result<i64> {
    let username = good_username(username)?;
    let db = store.db();
    if db.prepare("SELECT 1 FROM people WHERE username = ?")?.exists([&username])? { return no("409 Conflict", "exists", "Somebody has this username already") }
    if !store.base().is_dir() { return no("503 Service Unavailable", "gone", "The disk with the files is not there") }
    std::fs::create_dir_all(store.base().join(&username))?;
    db.execute("INSERT INTO people (username, name, surname, most, made) VALUES (?, ?, ?, ?, ?)", params![username, short(name), short(surname), most, now()])?;
    Ok(db.last_insert_rowid())
}
fn touch(n: usize) -> Result<()> { if n == 0 { missing() } else { Ok(()) } }
/// A new link ends the one before.
pub fn link(store: &Store, id: i64) -> Result<String> {
    let t = token(10)?;
    touch(store.db().execute("UPDATE people SET start = ?, start_until = ? WHERE id = ?", params![sha(&t), now() + START, id])?)?;
    Ok(t)
}
/// A first password in place of the link. The person has to choose an own one at once.
pub fn word(store: &Store, id: i64) -> Result<String> {
    let w = words()?;
    let lock = lock_of(&w)?;
    let db = store.db();
    touch(db.execute("UPDATE people SET lock = ?, must = 1, start = NULL, code_on = 0, code = NULL WHERE id = ?", params![lock, id])?)?;
    db.execute("DELETE FROM sessions WHERE person = ?", [id])?;
    Ok(w)
}
pub fn limit(store: &Store, id: i64, most: i64) -> Result<()> { touch(store.db().execute("UPDATE people SET most = ? WHERE id = ?", [most, id])?) }
pub fn turn(store: &Store, id: i64, on: bool) -> Result<()> {
    let db = store.db();
    touch(db.execute("UPDATE people SET off = ? WHERE id = ?", [if on { 0 } else { now() }, id])?)?;
    if !on { db.execute("DELETE FROM sessions WHERE person = ?", [id])?; }
    Ok(())
}

// ---- a second code from the phone, as in RFC 6238

const BASE32: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
fn to32(b: &[u8]) -> String {
    let (mut out, mut bits, mut n) = (String::new(), 0u32, 0);
    for x in b { bits = bits << 8 | *x as u32; n += 8; while n >= 5 { n -= 5; out.push(BASE32[(bits >> n & 31) as usize] as char) } }
    out
}
fn from32(s: &str) -> Vec<u8> {
    let (mut out, mut bits, mut n) = (vec![], 0u32, 0);
    for c in s.bytes() { let Some(v) = BASE32.iter().position(|b| *b == c) else { continue }; bits = bits << 5 | v as u32; n += 5; if n >= 8 { n -= 8; out.push((bits >> n) as u8) } }
    out
}
fn code_at(secret: &[u8], step: i64) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(secret).expect("any length works");
    mac.update(&step.to_be_bytes());
    let h = mac.finalize().into_bytes();
    let at = (h[19] & 15) as usize;
    format!("{:06}", (u32::from_be_bytes([h[at], h[at + 1], h[at + 2], h[at + 3]]) & 0x7fff_ffff) % 1_000_000)
}
/// Each code works once.
fn use_code(store: &Store, id: i64, secret: &str, code: &str) -> Result<bool> {
    let code: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
    let (secret, step) = (from32(secret), now() / 30_000);
    let Some(fits) = [step - 1, step, step + 1].into_iter().find(|s| same(&code_at(&secret, *s), &code)) else { return Ok(false) };
    Ok(store.db().execute("UPDATE people SET code_last = ?1 WHERE id = ?2 AND code_last < ?1", [fits, id])? > 0)
}
pub fn code_begin(store: &Store, p: &Person) -> Result<Value> {
    if p.code_on { return bad("The code is on already") }
    let secret = to32(&random::<20>()?);
    store.db().execute("UPDATE people SET code = ? WHERE id = ?", params![secret, p.id])?;
    Ok(json!({ "secret": secret, "address": format!("otpauth://totp/Bulud:{}?secret={secret}", p.username) }))
}
pub fn code_turn(store: &Store, p: &Person, code: &str, on: bool) -> Result<Value> {
    let secret: Option<String> = store.db().query_row("SELECT code FROM people WHERE id = ?", [p.id], |r| r.get(0))?;
    if !use_code(store, p.id, &secret.unwrap_or_default(), code)? { std::thread::sleep(Duration::from_secs(1)); return no("403 Forbidden", "code-wrong", "This code is not right") }
    store.db().execute(if on { "UPDATE people SET code_on = 1 WHERE id = ?" } else { "UPDATE people SET code_on = 0, code = NULL WHERE id = ?" }, [p.id])?;
    Ok(json!({ "on": on }))
}

// ---- computers that have Bulud as a drive. Each has a password of its own, so one of them can be shut out

pub fn add_key(store: &Store, p: &Person, label: &str) -> Result<Value> {
    let label = short(label);
    let word = token(16)?;
    let db = store.db();
    db.execute("INSERT INTO keys (person, label, ha1, made) VALUES (?, ?, ?, ?)", params![p.id, if label.is_empty() { "Computer".into() } else { label }, md5(&format!("{}:{REALM}:{word}", p.username)), now()])?;
    Ok(json!({ "id": db.last_insert_rowid(), "username": p.username, "password": word }))
}
fn stamp(secret: &str, at: i64) -> String { format!("{at:x}-{}", &sha(&format!("{secret}:{at}"))[..24]) }
/// What a drive has to answer. The stamp says by itself how old it is, so nothing has to be kept.
pub fn challenge(secret: &str, stale: bool) -> String { format!("Digest realm=\"{REALM}\", qop=\"auth\", algorithm=MD5, nonce=\"{}\"{}", stamp(secret, now() / 1000), if stale { ", stale=true" } else { "" }) }
pub enum Drive { In(Person), Out, Stale }
pub fn drive(store: &Store, secret: &str, r: &Request) -> Result<Drive> {
    let Some(text) = &r.authorization else { return Ok(Drive::Out) };
    let keys = |username: &str| -> Result<Vec<(i64, String, i64, Person)>> {
        Ok(store.db().prepare_cached(&format!("SELECT {PERSON}, k.id, k.ha1, k.seen FROM keys k JOIN people p ON p.id = k.person WHERE p.username = ? AND p.off = 0"))?.query_map([username.to_lowercase()], |r| Ok((r.get(9)?, r.get(10)?, r.get(11)?, person(r)?)))?.collect::<rusqlite::Result<_>>()?)
    };
    let (found, stale) = if let Some(rest) = text.strip_prefix("Digest ") {
        let part = |name: &str| fields(rest).into_iter().find(|(n, _)| n == name).map(|(_, v)| v).unwrap_or_default();
        let (user, nonce, uri, response) = (part("username"), part("nonce"), part("uri"), part("response"));
        let at = nonce.split('-').next().and_then(|t| i64::from_str_radix(t, 16).ok()).unwrap_or(0);
        if !same(&stamp(secret, at), &nonce) { return Ok(Drive::Out) }
        // the address has to be the one that was asked for
        let asked = if r.query.is_empty() { r.path.clone() } else { format!("{}?{}", r.path, r.query) };
        if uri != asked && !uri.ends_with(&asked) { return Ok(Drive::Out) }
        let ha2 = md5(&format!("{}:{uri}", r.method));
        let user = user.rsplit('\\').next().unwrap_or_default().to_string(); // Windows may put its own name in front
        let found = keys(&user)?.into_iter().find(|(_, ha1, _, _)| {
            let want = if part("qop").is_empty() { md5(&format!("{ha1}:{nonce}:{ha2}")) } else { md5(&format!("{ha1}:{nonce}:{}:{}:{}:{ha2}", part("nc"), part("cnonce"), part("qop"))) };
            same(&want, &response)
        });
        (found, now() / 1000 - at > 12 * 3600)
    } else if let Some(rest) = text.strip_prefix("Basic ") {
        // nobody is asked for this, but some programs know only this way
        let all = String::from_utf8(from64(rest)).unwrap_or_default();
        let (user, word) = all.split_once(':').unwrap_or_default();
        let ha1 = md5(&format!("{}:{REALM}:{word}", user.to_lowercase()));
        (keys(user)?.into_iter().find(|k| same(&k.1, &ha1)), false)
    } else { (None, false) };
    let Some((id, _, seen, p)) = found else { return Ok(Drive::Out) };
    if stale { return Ok(Drive::Stale) }
    if now() - seen > 10 * 60_000 { store.db().execute("UPDATE keys SET seen = ? WHERE id = ?", [now(), id])?; }
    Ok(Drive::In(p))
}
/// name="a, b", other=c
fn fields(text: &str) -> Vec<(String, String)> {
    let (mut all, mut rest) = (vec![], text);
    while let Some((name, more)) = rest.split_once('=') {
        let (value, after) = if let Some(m) = more.strip_prefix('"') {
            let (mut v, mut end, mut esc) = (String::new(), m.len(), false);
            for (i, c) in m.char_indices() { if esc { v.push(c); esc = false } else if c == '\\' { esc = true } else if c == '"' { end = i + 1; break } else { v.push(c) } }
            (v, &m[end..])
        } else { let end = more.find(',').unwrap_or(more.len()); (more[..end].trim().to_string(), &more[end..]) };
        all.push((name.trim().trim_start_matches(',').trim().to_lowercase(), value));
        rest = after.trim_start_matches([',', ' ']);
    }
    all
}
fn from64(s: &str) -> Vec<u8> {
    let (mut out, mut bits, mut n) = (vec![], 0u32, 0);
    for c in s.bytes() { let v = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63, _ => continue }; bits = bits << 6 | v as u32; n += 6; if n >= 8 { n -= 8; out.push((bits >> n) as u8) } }
    out
}
impl From<anyhow::Error> for No { fn from(e: anyhow::Error) -> No { No("500 Internal Server Error", "other", format!("{e:#}")) } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_answers() {
        assert_eq!(work("password", "salt", 2), "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");
        // RFC 6238 gives eight digits, these are the last six
        for (at, code) in [(59, "287082"), (1111111109, "081804"), (20000000000, "353130")] { assert_eq!(code_at(b"12345678901234567890", at / 30), code) }
        assert_eq!(from32(&to32(b"12345678901234567890")), b"12345678901234567890");
        assert_eq!(from64("QWxhZGRpbjpvcGVuIHNlc2FtZQ=="), b"Aladdin:open sesame");
        // the example of RFC 2617
        let f = fields("username=\"Mufasa\", realm=\"a, b\", qop=auth, nc=00000001,cnonce=\"0a\\\"4\"");
        assert_eq!(f.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect::<Vec<_>>(), [("username", "Mufasa"), ("realm", "a, b"), ("qop", "auth"), ("nc", "00000001"), ("cnonce", "0a\"4")]);
    }
    #[test]
    fn usernames() {
        assert_eq!(good_username(" Leyla ").unwrap(), "leyla");
        for bad in ["", "a", ".bulud", "-a", "a b", "ə123", "a/b", "ab.", "../x"] { assert!(good_username(bad).is_err(), "{bad}") }
        assert_eq!(token(40).unwrap().len(), 40);
    }
}

//! Keeps answers in memory. Never on the memory card, which wears out from writing.

use bytes::Bytes;
use hyper::HeaderMap;
use hyper::header::{AGE, AUTHORIZATION, CACHE_CONTROL, COOKIE, ETAG, SET_COOKIE, VARY};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Larger answers pass through without being kept.
pub const LARGEST: usize = 512 * 1024;

pub struct Kept {
    pub headers: HeaderMap,
    pub body: Bytes,
    pub born: Instant,
    /// How old it was when it came.
    pub age: Duration,
    pub fresh: Duration,
}

impl Kept {
    pub fn age_now(&self) -> Duration {
        self.age + self.born.elapsed()
    }
    fn size(&self) -> usize {
        self.body.len() + self.headers.iter().map(|(k, v)| k.as_str().len() + v.len() + 64).sum::<usize>() + 256
    }
}

#[derive(Default)]
struct Inside {
    all: HashMap<String, (Arc<Kept>, u64)>,
    size: usize,
    /// What answers take that are still on their way in.
    coming: usize,
    clock: u64,
    most: usize,
}

#[derive(Default)]
pub struct Cache(Mutex<Inside>);

impl Cache {
    pub fn set_size(&self, bytes: usize) {
        let mut c = self.0.lock().unwrap();
        c.most = bytes;
        c.make_room(0);
    }

    pub fn get(&self, key: &str) -> Option<Arc<Kept>> {
        let mut c = self.0.lock().unwrap();
        c.clock += 1;
        let clock = c.clock;
        let (kept, used) = c.all.get_mut(key)?;
        if kept.age_now() >= kept.fresh {
            c.remove(key);
            return None;
        }
        *used = clock;
        Some(kept.clone())
    }

    pub fn put(&self, key: String, kept: Kept) {
        let mut c = self.0.lock().unwrap();
        c.remove(&key);
        let size = kept.size() + key.len();
        if size <= c.most / 2 && c.make_room(size) {
            c.clock += 1;
            let clock = c.clock;
            c.size += size;
            c.all.insert(key, (Arc::new(kept), clock));
        }
    }

    /// Somebody changed the page, so all we have of it is old.
    pub fn forget(&self, start: &str) {
        let mut c = self.0.lock().unwrap();
        let old: Vec<String> = c.all.keys().filter(|k| k.starts_with(start)).cloned().collect();
        old.iter().for_each(|k| c.remove(k));
    }

    pub fn clear(&self) {
        let mut c = self.0.lock().unwrap();
        c.all = HashMap::new();
        c.size = 0;
    }

    /// Answers kept, and the bytes they take.
    pub fn used(&self) -> (usize, usize) {
        let c = self.0.lock().unwrap();
        (c.all.len(), c.size)
    }

    fn reserve(&self, bytes: usize) -> bool {
        let mut c = self.0.lock().unwrap();
        let ok = c.make_room(bytes);
        c.coming += if ok { bytes } else { 0 };
        ok
    }
    fn release(&self, bytes: usize) {
        self.0.lock().unwrap().coming -= bytes;
    }
}

impl Inside {
    fn remove(&mut self, key: &str) {
        if let Some((k, _)) = self.all.remove(key) {
            self.size -= k.size() + key.len();
        }
    }
    /// Drops what nobody asked for the longest.
    fn make_room(&mut self, bytes: usize) -> bool {
        while self.size + self.coming + bytes > self.most {
            let Some(oldest) = self.all.iter().min_by_key(|(_, (_, used))| *used).map(|(k, _)| k.clone()) else { return false };
            self.remove(&oldest);
        }
        true
    }
}

/// Takes down an answer while it passes by.
pub struct Taking {
    cache: Arc<Cache>,
    key: String,
    headers: HeaderMap,
    age: Duration,
    fresh: Duration,
    parts: Vec<u8>,
    reserved: usize,
    given_up: bool,
}

impl Taking {
    pub fn new(cache: Arc<Cache>, key: String, headers: &HeaderMap, fresh: Duration) -> Self {
        let age = headers.get(AGE).and_then(|v| v.to_str().ok()?.parse().ok()).map_or(Duration::ZERO, Duration::from_secs);
        let mut headers = headers.clone();
        headers.remove(AGE);
        Taking { cache, key, headers, age, fresh, parts: Vec::new(), reserved: 0, given_up: false }
    }

    pub fn add(&mut self, bytes: &[u8]) {
        if self.given_up {
            return;
        }
        let needed = self.parts.len() + bytes.len();
        if needed > self.reserved {
            let more = needed.next_power_of_two().max(4096) - self.reserved;
            if needed > LARGEST || !self.cache.reserve(more) {
                self.given_up = true;
                self.parts = Vec::new();
                return;
            }
            self.reserved += more;
            self.parts.reserve_exact(self.reserved - self.parts.len());
        }
        self.parts.extend_from_slice(bytes);
    }

    /// The answer came to its end.
    pub fn finish(mut self) {
        if self.given_up {
            return;
        }
        self.cache.release(std::mem::take(&mut self.reserved));
        let body = Bytes::from(std::mem::take(&mut self.parts).into_boxed_slice());
        let kept = Kept { headers: std::mem::take(&mut self.headers), body, born: Instant::now(), age: self.age, fresh: self.fresh };
        self.cache.put(std::mem::take(&mut self.key), kept);
    }
}

impl Drop for Taking {
    fn drop(&mut self) {
        if self.reserved > 0 {
            self.cache.release(self.reserved);
        }
    }
}

/// The words in a header, in small letters: `max-age=60, public`.
pub fn words(headers: &HeaderMap, name: hyper::header::HeaderName) -> Vec<String> {
    headers.get_all(name).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(',')).map(|w| w.trim().to_ascii_lowercase()).filter(|w| !w.is_empty()).collect()
}

/// Requests of somebody who is logged in never come from the cache, and their answers never go into it.
pub fn may_ask(headers: &HeaderMap) -> bool {
    !headers.contains_key(AUTHORIZATION) && !headers.contains_key(COOKIE)
}

/// How long the app lets others keep this answer. None if it does not.
pub fn fresh_for(headers: &HeaderMap) -> Option<Duration> {
    if headers.contains_key(SET_COOKIE) || words(headers, VARY).iter().any(|v| v != "accept-encoding") {
        return None;
    }
    let control = words(headers, CACHE_CONTROL);
    if control.iter().any(|w| ["private", "no-store", "no-cache"].iter().any(|no| w.split('=').next() == Some(no))) {
        return None;
    }
    let seconds = |name: &str| control.iter().find_map(|w| w.strip_prefix(name)?.trim_matches('"').parse::<u64>().ok());
    seconds("s-maxage=").or_else(|| seconds("max-age=")).filter(|s| *s > 0).map(|s| Duration::from_secs(s.min(31_536_000)))
}

/// Whether the visitor already has the version with this mark.
pub fn has_it(asked: &HeaderMap, answer: &HeaderMap) -> bool {
    let Some(etag) = answer.get(ETAG).and_then(|v| v.to_str().ok()) else { return false };
    let plain = |t: &str| t.trim().trim_start_matches("W/").to_string();
    asked.get_all(hyper::header::IF_NONE_MATCH).iter().filter_map(|v| v.to_str().ok()).flat_map(|v| v.split(',')).any(|t| t.trim() == "*" || plain(t) == plain(etag))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(list: &[(&'static str, &'static str)]) -> HeaderMap {
        list.iter().map(|(k, v)| (hyper::header::HeaderName::from_static(k), v.parse().unwrap())).collect()
    }

    #[test]
    fn keeps_only_what_the_app_allows() {
        let fresh = |list: &[_]| fresh_for(&headers(list)).map(|d| d.as_secs());
        assert_eq!(fresh(&[("cache-control", "public, max-age=60")]), Some(60));
        assert_eq!(fresh(&[("cache-control", "max-age=60, s-maxage=9")]), Some(9));
        assert_eq!(fresh(&[("cache-control", "max-age=60"), ("vary", "Accept-Encoding")]), Some(60));
        for no in [
            &[][..], &[("cache-control", "max-age=0")], &[("cache-control", "private, max-age=60")], &[("cache-control", "max-age=60"), ("cache-control", "no-store")],
            &[("cache-control", "no-cache=\"x\", max-age=60")], &[("cache-control", "max-age=60"), ("set-cookie", "a=b")],
            &[("cache-control", "max-age=60"), ("vary", "Cookie")], &[("cache-control", "max-age=60"), ("vary", "*")],
        ] {
            assert_eq!(fresh(no), None, "{no:?}");
        }
        assert!(may_ask(&headers(&[])) && !may_ask(&headers(&[("cookie", "a=b")])) && !may_ask(&headers(&[("authorization", "x")])));
    }

    fn take(cache: &Arc<Cache>, key: &str, size: usize) {
        let mut t = Taking::new(cache.clone(), key.into(), &HeaderMap::new(), Duration::from_secs(60));
        (0..size.div_ceil(1000)).for_each(|_| t.add(&[7; 1000]));
        t.finish();
    }

    #[test]
    fn stays_within_its_size() {
        let cache = Arc::new(Cache::default());
        cache.set_size(1 << 20);
        for n in 0..50 {
            take(&cache, &format!("page {n}"), 100_000);
            assert!(cache.get("page 0").is_some() || n > 45, "what is in use stays, {n}");
        }
        let (count, size) = cache.used();
        assert!(count > 5 && size <= 1 << 20, "{count} {size}");
        take(&cache, "large", LARGEST + 1000);
        assert!(cache.get("large").is_none());
        // One that breaks off gives its room back.
        let mut t = Taking::new(cache.clone(), "half".into(), &HeaderMap::new(), Duration::from_secs(60));
        t.add(&[1; 5000]);
        assert!(cache.0.lock().unwrap().coming > 0);
        drop(t);
        assert_eq!(cache.0.lock().unwrap().coming, 0);
        cache.forget("page");
        assert_eq!(cache.used(), (0, 0));
    }

    #[test]
    fn knows_what_the_visitor_has() {
        let answer = headers(&[("etag", "\"abc\"")]);
        assert!(has_it(&headers(&[("if-none-match", "\"x\", W/\"abc\"")]), &answer));
        assert!(!has_it(&headers(&[("if-none-match", "\"x\"")]), &answer));
        assert!(!has_it(&headers(&[]), &answer));
    }
}

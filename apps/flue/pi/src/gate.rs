//! Who gets in: API keys, and how often a visitor may ask.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::hash::Hash;
use std::net::{IpAddr, Ipv6Addr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// One entry of /etc/flue/keys.toml. The key itself is shown once and never kept.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Key {
    pub name: String,
    /// SHA-256 of the key.
    pub hash: String,
    /// Seconds since 1970.
    #[serde(default)]
    pub created: u64,
}

#[derive(Default, Serialize, Deserialize)]
pub struct KeyFile {
    #[serde(default, rename = "key", skip_serializing_if = "Vec::is_empty")]
    pub keys: Vec<Key>,
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn hash(key: &str) -> String {
    hex(aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, key.as_bytes()).as_ref())
}

pub fn new_key() -> Result<String, String> {
    let mut bytes = [0u8; 24];
    aws_lc_rs::rand::SecureRandom::fill(&aws_lc_rs::rand::SystemRandom::new(), &mut bytes).map_err(|_| "This system gives no random numbers")?;
    Ok(format!("flue_{}", hex(&bytes)))
}

/// Keeps count of this many visitors at most, so nobody can fill the memory by coming from many addresses.
const MOST: usize = 1024;

/// Lets everybody ask `per_minute` times a minute. Who was quiet for a while may ask that often at once.
pub struct Limiter<K> {
    per_minute: f32,
    seen: Mutex<HashMap<K, (f32, Instant)>>,
}

impl<K: Hash + Eq + Clone> Limiter<K> {
    pub fn new(per_minute: u32) -> Self {
        Limiter { per_minute: per_minute as f32, seen: Mutex::default() }
    }

    /// None lets them in. Otherwise, how long to wait.
    pub fn ask(&self, who: K, now: Instant) -> Option<Duration> {
        let mut seen = self.seen.lock().unwrap();
        let filled = |(left, at): (f32, Instant)| (left + now.saturating_duration_since(at).as_secs_f32() * self.per_minute / 60.0).min(self.per_minute);
        if seen.len() >= MOST && !seen.contains_key(&who) {
            seen.retain(|_, v| filled(*v) < self.per_minute);
            if seen.len() >= MOST {
                let oldest = seen.iter().min_by_key(|(_, v)| v.1).map(|(k, _)| k.clone());
                oldest.and_then(|k| seen.remove(&k));
            }
        }
        let left = seen.get(&who).map_or(self.per_minute, |v| filled(*v));
        let ok = left >= 1.0;
        seen.insert(who, (if ok { left - 1.0 } else { left }, now));
        (!ok).then(|| Duration::from_secs_f32((1.0 - left) * 60.0 / self.per_minute))
    }
}

/// One home gets a whole /64 of IPv6 addresses, so that counts as one visitor.
pub fn visitor(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => Ipv6Addr::from_bits(v6.to_bits() & !(u64::MAX as u128)).into(),
        v4 => v4,
    }
}

/// Whether somebody comes from the same home, or over a private network such as Tailscale.
pub fn is_home(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local() || (v4.octets()[0] == 100 && v4.octets()[1] & 0xc0 == 64),
        IpAddr::V6(v6) => v6.is_loopback() || v6.is_unique_local() || v6.is_unicast_link_local(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_who_is_at_home() {
        let is = |ip: &str| is_home(ip.parse().unwrap());
        assert!(["127.0.0.1", "192.168.0.5", "10.1.2.3", "172.20.0.1", "100.101.102.103", "fd7a::1", "fe80::1", "::1", "::ffff:192.168.0.5"].iter().all(|ip| is(ip)));
        assert!(!["8.8.8.8", "100.128.0.1", "172.32.0.1", "2a00:1450::1", "::ffff:8.8.8.8"].iter().any(|ip| is(ip)));
    }

    #[test]
    fn limits_each_visitor_for_themselves() {
        let l = Limiter::new(60);
        let t = Instant::now();
        assert!((0..60).all(|_| l.ask(1, t).is_none()));
        let wait = l.ask(1, t).unwrap();
        assert!(wait <= Duration::from_secs(1) && wait > Duration::from_millis(900), "{wait:?}");
        assert!(l.ask(2, t).is_none());
        assert!(l.ask(1, t + Duration::from_millis(1100)).is_none());
        assert!(l.ask(1, t + Duration::from_millis(1100)).is_some());
    }

    #[test]
    fn never_grows_without_end() {
        let l = Limiter::new(5);
        let t = Instant::now();
        assert!((0..10_000).all(|n| l.ask(n, t).is_none()));
        assert_eq!(l.seen.lock().unwrap().len(), MOST);
    }

    #[test]
    fn keys_and_visitors() {
        assert_eq!(hash("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_ne!(new_key().unwrap(), new_key().unwrap());
        assert_eq!(visitor("2001:db8:1:2:3:4:5:6".parse().unwrap()), "2001:db8:1:2::".parse::<IpAddr>().unwrap());
    }
}

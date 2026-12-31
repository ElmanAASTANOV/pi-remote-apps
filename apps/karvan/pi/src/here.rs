//! What there is on this device: the apps that Stoker runs, the addresses that Flue gave them, and the other open ports.

use crate::web::Url;
use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::time::Duration;

/// More would not fit on a screen.
const MOST_APPS: usize = 200;
const MOST_PORTS: usize = 40;
/// Doors of the system, which speak no http.
const NO_WEB: [u16; 11] = [22, 25, 53, 111, 139, 445, 631, 3306, 5353, 5355, 5432];

#[derive(Debug, Serialize)]
pub struct All {
    pub apps: Vec<App>,
    pub ports: Vec<u16>,
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct App {
    pub name: String,
    pub title: String,
    pub port: u16,
    pub running: bool,
    /// Such as https://shop.local, if Flue gave it one.
    pub address: Option<String>,
}

/// Tests move all of it into one folder, as those of Stoker and Flue do.
fn place(root: &str, path: &str) -> PathBuf {
    std::env::var_os(root).map_or(PathBuf::from("/"), PathBuf::from).join(path)
}

pub fn all() -> All {
    let flue = flue();
    let apps = apps(&stoker(), &flue);
    let mut ports = open_ports();
    let known = |p: &u16| apps.iter().any(|a| a.port == *p) || NO_WEB.contains(p) || flue["http"] == *p || flue["https"] == *p;
    ports.retain(|p| !known(p));
    ports.truncate(MOST_PORTS);
    All { apps, ports }
}

/// Null if there is no Stoker, or if it says nothing.
fn stoker() -> Value {
    let ask = || {
        let mut line = UnixStream::connect(place("STOKER_ROOT", "run/stoker.sock")).ok()?;
        line.set_read_timeout(Some(Duration::from_secs(3))).ok()?;
        line.set_write_timeout(Some(Duration::from_secs(3))).ok()?;
        line.write_all(b"{\"do\":\"list\"}\n").ok()?;
        let mut says = String::new();
        BufReader::new(line.take(4_000_000)).read_line(&mut says).ok()?;
        serde_json::from_str::<Value>(&says).ok()
    };
    ask().map_or(Value::Null, |mut v| v["ok"].take())
}
fn flue() -> Value {
    std::fs::read_to_string(place("FLUE_ROOT", "var/lib/flue/addresses.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}
fn list<'a>(from: &'a Value, name: &str) -> &'a [Value] {
    from[name].as_array().map_or(&[], Vec::as_slice)
}
fn ports_of(service: &Value) -> impl Iterator<Item = u16> {
    list(service, "ports").iter().filter_map(|p| u16::try_from(p.as_u64()?).ok())
}

fn apps(stoker: &Value, flue: &Value) -> Vec<App> {
    let mut all: Vec<App> = list(stoker, "services").iter().flat_map(|s| {
        let name = s["name"].as_str().unwrap_or_default();
        let address = list(flue, "site").iter().find(|f| f["app"] == name).and_then(|f| {
            let (scheme, port, usual) = if f["certificate"].is_null() { ("http", &flue["http"], 80) } else { ("https", &flue["https"], 443) };
            let port = port.as_u64().filter(|p| *p != usual).map(|p| format!(":{p}")).unwrap_or_default();
            Some(format!("{scheme}://{}{port}", f["host"].as_str()?))
        });
        ports_of(s).map(move |port| App { name: name.into(), title: s["title"].as_str().unwrap_or(name).into(), port, running: s["phase"] == "running", address: address.clone() })
    }).collect();
    all.sort_by_key(|a| (!a.running, a.title.to_lowercase(), a.port));
    all.truncate(MOST_APPS);
    all
}

/// Where an app listens now, if it runs. None if Stoker does not know it.
pub fn now(app: &str) -> Option<(bool, Vec<u16>)> {
    list(&stoker(), "services").iter().find(|s| s["name"] == app).map(|s| (s["phase"] == "running", ports_of(s).collect()))
}

/// None if Flue does not serve this name. Else it says if Flue made the certificate itself.
pub fn serves(url: &Url) -> Option<bool> {
    let flue = flue();
    if flue[if url.tls { "https" } else { "http" }] != url.port {
        return None;
    }
    list(&flue, "site").iter().find(|s| s["host"].as_str().is_some_and(|h| h.eq_ignore_ascii_case(&url.host))).map(|s| s["certificate"] == "home")
}

fn open_ports() -> Vec<u16> {
    let mut all: Vec<u16> = ["/proc/net/tcp", "/proc/net/tcp6"].iter().filter_map(|f| std::fs::read_to_string(f).ok()).flat_map(|t| listening(&t)).collect();
    all.sort_unstable();
    all.dedup();
    all
}
/// The kernel lists all connections. Those in the state 0A wait for somebody.
fn listening(table: &str) -> Vec<u16> {
    table.lines().skip(1).filter_map(|line| {
        let mut parts = line.split_whitespace().skip(1);
        let (own, _, state) = (parts.next()?, parts.next()?, parts.next()?);
        if state != "0A" {
            return None;
        }
        u16::from_str_radix(own.rsplit_once(':')?.1, 16).ok()
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn knows_the_apps_and_their_addresses() {
        let stoker = json!({ "services": [
            { "name": "blog", "phase": "stopped", "ports": [4321] },
            { "name": "shop", "title": "Shop", "phase": "running", "ports": [3000, 3001] },
            { "name": "timer", "phase": "running", "ports": [] },
        ] });
        let flue = json!({ "http": 80, "https": 8443, "site": [{ "host": "shop.local", "app": "shop", "certificate": "home" }, { "host": "blog.local", "app": "blog", "certificate": null }] });
        let all: Vec<_> = apps(&stoker, &flue).into_iter().map(|a| (a.title, a.port, a.running, a.address.unwrap())).collect();
        let is = |title: &str, port, running, address: &str| (title.to_string(), port, running, address.to_string());
        assert_eq!(all, [is("Shop", 3000, true, "https://shop.local:8443"), is("Shop", 3001, true, "https://shop.local:8443"), is("blog", 4321, false, "http://blog.local")]);
        assert!(apps(&Value::Null, &Value::Null).is_empty());
    }

    #[test]
    fn reads_the_table_of_the_kernel() {
        let table = "  sl  local_address rem_address   st\n   0: 0100007F:0BB8 00000000:0000 0A 0\n   1: 0100007F:0BB9 0100007F:1234 01 0\n   2: odd\n";
        assert_eq!(listening(table), [3000]);
    }
}

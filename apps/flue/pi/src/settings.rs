//! The settings file. One TOML file, /etc/flue/flue.toml, that people can write by hand and Pi Remote can write too.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Threads {
    Count(u16),
    Auto(Auto),
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Auto {
    Auto,
}

impl Threads {
    pub fn count(self) -> usize {
        match self {
            Threads::Count(n) => n.max(1).into(),
            Threads::Auto(_) => std::thread::available_parallelism().map_or(1, usize::from),
        }
    }
}

/// How visitors are shared between several copies of an app.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Balance {
    /// One after the other.
    #[default]
    Turns,
    /// The one with the least to do.
    Fewest,
    /// The same visitor goes to the same copy, for apps that remember people in their own memory.
    Visitor,
}

/// Passes on anything that arrives at a port, web or not.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Forward {
    pub port: u16,
    pub to: Vec<String>,
    #[serde(default, skip_serializing_if = "is_default")]
    pub balance: Balance,
    /// The app behind it, for people and Pi Remote. Flue does not use it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Route {
    #[serde(default = "root")]
    pub path: String,
    pub to: Vec<String>,
    #[serde(default, skip_serializing_if = "is_default")]
    pub balance: Balance,
    /// A page that answers well while the app is fine. Without one, a copy counts as down when it takes no connection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub health: Option<String>,
    /// The app gets the path without the part that led here.
    #[serde(default, skip_serializing_if = "is_default")]
    pub strip: bool,
    /// Keeps answers in memory that the app marks as fit for that.
    #[serde(default, skip_serializing_if = "is_default")]
    pub cache: bool,
    #[serde(default, skip_serializing_if = "is_default")]
    pub api_key: bool,
    /// For each visitor, or for each key where one is needed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requests_per_minute: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_body_mb: Option<u32>,
    #[serde(default = "minute", skip_serializing_if = "is_minute")]
    pub timeout_seconds: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Site {
    /// A name, `*.` and a name, or `*` for all that no other site answers to.
    pub host: String,
    /// "home" for one that Flue makes itself, or the name of a file in /etc/flue/certificates.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub certificate: Option<String>,
    /// Answers over http too, where it would otherwise send visitors on to https.
    #[serde(default, skip_serializing_if = "is_default")]
    pub http_too: bool,
    #[serde(default = "yes", skip_serializing_if = "is_yes")]
    pub compress: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<PathBuf>,
    /// Unknown pages get index.html, for sites that do their own routing in the browser.
    #[serde(default, skip_serializing_if = "is_default")]
    pub single_page: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    #[serde(default, rename = "route", skip_serializing_if = "Vec::is_empty")]
    pub routes: Vec<Route>,
}

// TOML wants plain values before tables, so the lists stay last.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct Settings {
    pub threads: Threads,
    pub max_connections: u32,
    pub cache_mb: u32,
    /// 0 turns it off.
    pub http: u16,
    pub https: u16,
    /// Tells the home network where names that end in .local are.
    pub names: bool,
    /// Writes a line for each request. Off, as it wears out the memory card.
    pub log_requests: bool,
    #[serde(rename = "forward", skip_serializing_if = "Vec::is_empty")]
    pub forwards: Vec<Forward>,
    #[serde(rename = "site", skip_serializing_if = "Vec::is_empty")]
    pub sites: Vec<Site>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            threads: Threads::Count(1), max_connections: 128, cache_mb: 6, http: 80, https: 443, names: true, log_requests: false,
            forwards: Vec::new(), sites: Vec::new(),
        }
    }
}

fn yes() -> bool {
    true
}
fn is_yes(v: &bool) -> bool {
    *v
}
fn minute() -> u32 {
    60
}
fn is_minute(v: &u32) -> bool {
    *v == 60
}
fn root() -> String {
    "/".into()
}
fn is_default<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

/// Where a mistake is, so that we can name its line.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Place {
    Top,
    Forward(usize),
    Site(usize),
    Route(usize, usize),
}

type Mistake = (Place, &'static str, String);

/// A name of a host, without a port.
fn is_host(name: &str) -> bool {
    (1..=253).contains(&name.len())
        && name.split('.').all(|l| {
            (1..=63).contains(&l.len()) && !l.starts_with('-') && !l.ends_with('-')
                && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
        })
}

/// Endings that never lead to somebody else's site on the internet.
pub const HOME: [&str; 5] = [".local", ".lan", ".home", ".internal", ".home.arpa"];

pub fn is_home_name(host: &str) -> bool {
    HOME.iter().any(|end| host.ends_with(end))
}

pub fn is_file_name(name: &str) -> bool {
    (1..=80).contains(&name.len()) && !name.starts_with(['.', '-']) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b))
}

/// "127.0.0.1:3000", "[::1]:3000" or "other-pi.local:3000"
fn is_target(to: &str) -> bool {
    let Some((host, port)) = to.rsplit_once(':') else { return false };
    let host_ok = match host.strip_prefix('[').and_then(|h| h.strip_suffix(']')) {
        Some(v6) => v6.parse::<std::net::Ipv6Addr>().is_ok(),
        None => is_host(host),
    };
    host_ok && port.parse::<u16>().is_ok_and(|p| p != 0)
}

impl Settings {
    /// Reads the file. A mistake comes back with the number of its line.
    pub fn read(text: &str) -> Result<Settings, String> {
        let settings: Settings = toml::from_str(text).map_err(|e| {
            let line = e.span().map(|s| text[..s.start.min(text.len())].matches('\n').count() + 1);
            let what = e.message().lines().next().unwrap_or("not valid").to_string();
            line.map_or(what.clone(), |l| format!("Line {l}: {what}"))
        })?;
        settings.mistake().map_or(Ok(()), |(place, key, what)| Err(format!("Line {}: {what}", line_of(text, place, key))))?;
        Ok(settings)
    }

    /// The same for settings that did not come from a file.
    pub fn check(&self) -> Result<(), String> {
        self.mistake().map_or(Ok(()), |(_, _, what)| Err(what))
    }

    fn mistake(&self) -> Option<Mistake> {
        let top = |key, what: &str| Some((Place::Top, key, what.to_string()));
        if matches!(self.threads, Threads::Count(n) if !(1..=64).contains(&n)) {
            return top("threads", "threads is a number from 1 to 64, or \"auto\"");
        }
        if !(8..=4096).contains(&self.max_connections) {
            return top("max_connections", "max_connections is a number from 8 to 4096");
        }
        if self.cache_mb > 1024 {
            return top("cache_mb", "cache_mb is 1024 at most");
        }
        if self.http != 0 && self.http == self.https {
            return top("https", "http and https need a port each");
        }
        let mut ports: HashSet<u16> = [self.http, self.https].into_iter().filter(|p| *p != 0).collect();
        for (i, f) in self.forwards.iter().enumerate() {
            let no = |key, what: String| Some((Place::Forward(i), key, what));
            if f.port == 0 {
                return no("port", "A port is a number from 1 to 65535".into());
            }
            if !ports.insert(f.port) {
                return no("port", format!("Port {} is used twice", f.port));
            }
            if let Some(what) = targets_mistake(&f.to) {
                return no("to", what);
            }
            if f.to.iter().any(|t| leads_back(t, f.port)) {
                return no("to", format!("Port {} would lead back to itself", f.port));
            }
        }
        let mut hosts = HashSet::new();
        for (i, s) in self.sites.iter().enumerate() {
            let no = |key, what: String| Some((Place::Site(i), key, what));
            let plain = s.host.strip_prefix("*.").unwrap_or(&s.host);
            if s.host != "*" && !is_host(plain) {
                return no("host", format!("\"{}\" is not a name for a site. It has small letters, digits, dots and dashes", s.host));
            }
            if !hosts.insert(&s.host) {
                return no("host", format!("There are two sites for {}", s.host));
            }
            if let Some(name) = &s.certificate {
                if !is_file_name(name) {
                    return no("certificate", format!("\"{name}\" is not a name for a certificate"));
                }
                if name == "home" && !is_home_name(plain) {
                    return no("certificate", format!("Flue only makes certificates for names at home, which end in {}", HOME.join(", ")));
                }
                if self.https == 0 {
                    return no("certificate", "This site has a certificate, but https is turned off".into());
                }
            }
            if s.files.as_ref().is_some_and(|f| !f.is_absolute()) {
                return no("files", "The folder needs a full path, starting with /".into());
            }
            let mut paths = HashSet::new();
            for (j, r) in s.routes.iter().enumerate() {
                let no = |key, what: String| Some((Place::Route(i, j), key, what));
                if !r.path.starts_with('/') || r.path.contains(['?', '#', '%', '\\']) || r.path.contains(char::is_whitespace) || r.path.contains("//")
                    || r.path.split('/').any(|p| p == "." || p == "..") {
                    return no("path", format!("\"{}\" is not a path. It starts with / and has no spaces", r.path));
                }
                if !paths.insert(r.path.trim_end_matches('/').to_ascii_lowercase()) {
                    return no("path", format!("{} has two routes for {}", s.host, r.path));
                }
                if s.files.is_some() && r.path == "/" {
                    return no("path", format!("{} has a folder and a route for /. Only one of them can answer", s.host));
                }
                if let Some(what) = targets_mistake(&r.to) {
                    return no("to", what);
                }
                if r.to.iter().any(|t| [self.http, self.https].iter().any(|p| *p != 0 && leads_back(t, *p))) {
                    return no("to", "This route would lead back to Flue itself".into());
                }
                if r.health.as_ref().is_some_and(|h| !h.starts_with('/') || h.contains(|c: char| c.is_whitespace() || c.is_control())) {
                    return no("health", "The page for the health check starts with / and has no spaces".into());
                }
                if r.requests_per_minute == Some(0) {
                    return no("requests_per_minute", "requests_per_minute must be more than 0".into());
                }
                if !(1..=3600).contains(&r.timeout_seconds) {
                    return no("timeout_seconds", "timeout_seconds is a number from 1 to 3600".into());
                }
            }
        }
        None
    }

    /// All ports Flue has to open.
    pub fn ports(&self) -> Vec<u16> {
        let secure = self.sites.iter().any(|s| s.certificate.is_some());
        let mut all: Vec<u16> = self.forwards.iter().map(|f| f.port).collect();
        all.extend((self.http != 0).then_some(self.http));
        all.extend((self.https != 0 && secure).then_some(self.https));
        all
    }
}

fn targets_mistake(to: &[String]) -> Option<String> {
    if to.is_empty() || to.len() > 32 {
        return Some("It needs 1 to 32 addresses to lead to".into());
    }
    if let Some(bad) = to.iter().find(|t| !is_target(t)) {
        return Some(format!("\"{bad}\" is not an address such as 127.0.0.1:3000"));
    }
    to.iter().enumerate().find(|(i, t)| to[..*i].contains(t)).map(|(_, t)| format!("{t} is there twice"))
}

fn leads_back(to: &str, port: u16) -> bool {
    to.rsplit_once(':').is_some_and(|(host, p)| p.parse() == Ok(port) && matches!(host, "127.0.0.1" | "[::1]" | "localhost" | "0.0.0.0" | "[::]"))
}

/// Finds the line by counting the headers of the lists. Settings that name no such key get the line of the header.
fn line_of(text: &str, place: Place, key: &str) -> usize {
    let mut at = Place::Top;
    let (mut forwards, mut sites, mut routes) = (0, 0, 0);
    let mut header = 1;
    for (i, line) in text.lines().enumerate() {
        let line: String = line.split('#').next().unwrap_or("").split_whitespace().collect();
        match line.as_str() {
            "[[forward]]" => (at, forwards) = (Place::Forward(forwards), forwards + 1),
            "[[site]]" => (at, sites, routes) = (Place::Site(sites), sites + 1, 0),
            "[[site.route]]" if sites > 0 => (at, routes) = (Place::Route(sites - 1, routes), routes + 1),
            _ => {
                if at == place && line.strip_prefix(key).is_some_and(|rest| rest.starts_with('=')) {
                    return i + 1;
                }
                continue;
            }
        }
        if at == place {
            header = i + 1;
        }
    }
    header
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: &str = r#"threads = "auto"
[[forward]]
port = 5433
to = ["127.0.0.1:5432"]

[[site]]
host = "weather.local"
certificate = "home"
[[site.route]]
to = ["127.0.0.1:3000", "127.0.0.1:3001"]
balance = "visitor"
[[site.route]]
path = "/api"
to = ["other-pi.local:4000"]
api_key = true

[[site]] # the photos
host = "*.example.com"
files = "/srv/www"
"#;

    #[test]
    fn survives_writing_and_reading() {
        let s = Settings::read(FULL).unwrap();
        assert_eq!(s.sites[0].routes[0].path, "/");
        assert!(s.sites[0].compress && s.max_connections == 128);
        assert_eq!(Settings::read(&toml::to_string(&s).unwrap()).unwrap(), s);
        assert_eq!(Settings::read("").unwrap(), Settings::default());
        assert_eq!(s.ports(), [5433, 80, 443]);
    }

    #[test]
    fn names_the_line_with_the_mistake() {
        let line = |from: &str, to: &str| {
            let text = FULL.replacen(from, to, 1);
            assert_ne!(text, FULL);
            let e = Settings::read(&text).unwrap_err();
            e.strip_prefix("Line ").and_then(|e| e.split(':').next()?.parse::<usize>().ok()).unwrap_or_else(|| panic!("{e}"))
        };
        assert_eq!(line("\"auto\"", "0"), 1);
        assert_eq!(line("5433", "80"), 3);
        assert_eq!(line("[\"127.0.0.1:5432\"]", "[]"), 4);
        assert_eq!(line("127.0.0.1:5432", "127.0.0.1:5433"), 4);
        assert_eq!(line("weather.local", "Weather!"), 7);
        assert_eq!(line("\"/api\"", "\"api\""), 13);
        assert_eq!(line("other-pi.local:4000", "other-pi.local"), 14);
        assert_eq!(line("api_key", "apikey"), 15);
        assert_eq!(line("/srv/www", "srv/www"), 19);
        assert_eq!(line("*.example.com", "weather.local"), 18);
        assert_eq!(line("path = \"/api\"", ""), 12);
    }

    #[test]
    fn knows_what_an_address_is() {
        for good in ["127.0.0.1:80", "[::1]:3000", "pi:1", "a.b-c.local:65535"] {
            assert!(is_target(good), "{good}");
        }
        for bad in ["", "3000", "127.0.0.1", "127.0.0.1:0", "a b:80", "http://a:80", "[x]:80", "a:99999"] {
            assert!(!is_target(bad), "{bad}");
        }
    }
}

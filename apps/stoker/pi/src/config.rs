//! What Stoker knows about a service. One TOML file each, in /etc/stoker/services.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Runner {
    Node,
    /// A finished program, whatever language it was written in.
    Program,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Restart {
    #[default]
    Always,
    OnFailure,
    Never,
}

/// Traffic that comes in on `from` goes to the service on `to`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Forward {
    pub from: u16,
    pub to: u16,
}

// TOML wants plain values before tables, so `forward` and `env` stay last.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    /// Also the name of its folder and files, so it follows strict rules.
    pub name: String,
    /// What people call it. Without one, that is `name`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub runner: Runner,
    /// The file to run, seen from `dir`.
    pub entry: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// Who it runs as. Empty in a request means whoever asks.
    #[serde(default)]
    pub user: String,
    /// Where its files are. Without one, Stoker makes a folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dir: Option<PathBuf>,
    /// Where it listens. It gets the first one as PORT.
    #[serde(default)]
    pub ports: Vec<u16>,
    /// Runs it once more for each of these, with that number as PORT. Something in front has to share the visitors out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub copies: Vec<u16>,
    /// Lets it open ports below 1024, which otherwise only root may.
    #[serde(default, skip_serializing_if = "is_no")]
    pub low_ports: bool,
    #[serde(default)]
    pub restart: Restart,
    /// Start it when the device starts.
    #[serde(default = "yes")]
    pub autostart: bool,
    /// Restart it when it uses more than this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_limit_mb: Option<u32>,
    /// How long it may take to end before it is killed.
    #[serde(default = "ten")]
    pub stop_seconds: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forward: Vec<Forward>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub env: BTreeMap<String, String>,
}

fn yes() -> bool {
    true
}
fn is_no(v: &bool) -> bool {
    !v
}
fn ten() -> u32 {
    10
}

/// Names become file names, so they hold nothing a path could trip over.
pub fn is_name(name: &str) -> bool {
    (1..=40).contains(&name.len())
        && !name.starts_with('-')
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

impl Config {
    pub fn check(&self) -> Result<(), String> {
        let no = |text: &str| Err(text.to_string());
        if !is_name(&self.name) {
            return no("A name has 1 to 40 small letters, digits and dashes, and does not start with a dash");
        }
        if self.title.as_ref().is_some_and(|t| t.trim().is_empty() || t.chars().count() > 60 || t.contains(char::is_control)) {
            return no("A title has 1 to 60 letters or signs, all on one line");
        }
        let entry = Path::new(&self.entry);
        if self.entry.is_empty() || !entry.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
            return no("The entry point must be a file inside the folder of the service");
        }
        if self.dir.as_ref().is_some_and(|d| !d.is_absolute()) {
            return no("The folder needs a full path, starting with /");
        }
        let env_ok = self.env.keys().all(|k| {
            !k.is_empty() && !k.starts_with(|c: char| c.is_ascii_digit()) && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        });
        if !env_ok {
            return no("The name of a variable has only letters, digits and _, and does not start with a digit");
        }
        let texts = self.args.iter().chain(self.env.values()).chain([&self.entry, &self.user]);
        let dir_ok = self.dir.as_ref().is_none_or(|d| !d.as_os_str().as_encoded_bytes().contains(&0));
        if !dir_ok || texts.into_iter().any(|t| t.contains('\0')) {
            return no("Text must not contain a zero byte");
        }
        if self.ports.contains(&0) || self.forward.iter().any(|f| f.from == 0 || f.to == 0) {
            return no("A port is a number from 1 to 65535");
        }
        if !self.copies.is_empty() && self.ports.len() != 1 {
            return no("Only a service with one port can run in several copies, as each copy gets a port of its own");
        }
        if self.copies.len() > 19 {
            return no("A service runs 20 times at most");
        }
        if let Some((_, p)) = self.copies.iter().enumerate().find(|(i, p)| **p == 0 || self.ports.contains(p) || self.copies[..*i].contains(p)) {
            return Err(format!("Each copy needs a port of its own, but {p} is there twice"));
        }
        for (i, f) in self.forward.iter().enumerate() {
            if self.ports.contains(&f.from) || self.copies.contains(&f.from) || f.from == f.to {
                return Err(format!("The service itself listens on port {}, so it can't be forwarded", f.from));
            }
            if self.forward[..i].iter().any(|g| g.from == f.from || g.from == f.to || g.to == f.from) {
                return Err(format!("Port {} is forwarded twice", f.from));
            }
        }
        if self.memory_limit_mb == Some(0) {
            return no("The memory limit must be more than 0");
        }
        if self.stop_seconds > 300 {
            return no("A service gets 300 seconds to stop at most");
        }
        Ok(())
    }

    /// Whether a running service has to start again to follow `new`. A new title, more copies or other forwards change
    /// nothing for it.
    pub fn runs_like(&self, new: &Config) -> bool {
        *self == Config { title: self.title.clone(), copies: self.copies.clone(), forward: self.forward.clone(), ..new.clone() }
    }

    /// The settings of the copy with this port.
    pub fn for_copy(&self, port: u16) -> Config {
        Config { ports: vec![port], copies: Vec::new(), forward: Vec::new(), ..self.clone() }
    }

    /// Ports it can't share with another service.
    pub fn taken_ports(&self) -> impl Iterator<Item = u16> + '_ {
        self.ports.iter().chain(&self.copies).copied().chain(self.forward.iter().map(|f| f.from))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: &str = r#"
name = "weather"
title = "Weather in Bakı ☀️"
runner = "node"
entry = "server.js"
args = ["--city", "New York"]
user = "pi"
ports = [3000]
restart = "on-failure"
[[forward]]
from = 80
to = 3000
[env]
NODE_ENV = "production"
"#;

    #[test]
    fn survives_writing_and_reading() {
        let c: Config = toml::from_str(FULL).unwrap();
        c.check().unwrap();
        assert!(c.autostart && c.stop_seconds == 10 && c.restart == Restart::OnFailure);
        assert_eq!(toml::from_str::<Config>(&toml::to_string(&c).unwrap()).unwrap(), c);
        assert!(toml::from_str::<Config>(&FULL.replace("args", "arg")).is_err(), "a typo must not pass");
    }

    /// Files on people's Pis never change by themselves, so each version has to read what the ones before it wrote.
    #[test]
    fn reads_the_files_of_the_first_version() {
        let old = "name = \"weather\"\nrunner = \"program\"\nentry = \"run.sh\"\nargs = []\nuser = \"pi\"\nports = [8080]\nrestart = \"always\"\nautostart = false\nmemory_limit_mb = 64\nstop_seconds = 10\n";
        let c: Config = toml::from_str(old).unwrap();
        c.check().unwrap();
        assert!(c.title.is_none() && !c.autostart && c.restart == Restart::Always);
    }

    #[test]
    fn refuses_what_can_not_work() {
        let good: Config = toml::from_str(FULL).unwrap();
        let bad = |change: fn(&mut Config)| {
            let mut c = good.clone();
            change(&mut c);
            assert!(c.check().is_err(), "{c:?}");
        };
        bad(|c| c.name = "../etc".into());
        bad(|c| c.name = "-x".into());
        bad(|c| c.title = Some(" ".into()));
        bad(|c| c.title = Some("two\nlines".into()));
        bad(|c| c.title = Some("x".repeat(61)));
        bad(|c| c.entry = "../../bin/sh".into());
        bad(|c| c.entry = "/bin/sh".into());
        bad(|c| c.entry = String::new());
        bad(|c| c.dir = Some("apps".into()));
        bad(|c| c.args = vec!["a\0b".into()]);
        bad(|c| drop(c.env.insert("A B".into(), "x".into())));
        bad(|c| c.ports = vec![0]);
        bad(|c| c.forward[0].from = 3000);
        bad(|c| c.forward.push(Forward { from: 80, to: 4000 }));
        bad(|c| c.forward.push(Forward { from: 81, to: 80 }));
        bad(|c| c.copies = vec![3000]);
        bad(|c| c.copies = vec![3001, 3001]);
        bad(|c| c.copies = vec![80]);
        bad(|c| (c.copies, c.ports) = (vec![3001], vec![]));
        bad(|c| c.copies = (3001..3021).collect());
        let mut copied = good.clone();
        copied.copies = vec![3001, 3005];
        copied.check().unwrap();
        assert!(good.runs_like(&copied) && copied.taken_ports().eq([3000, 3001, 3005, 80]));
        assert_eq!(copied.for_copy(3005).ports, [3005]);
    }
}

//! What the command line and Pi Remote say to the running Stoker: one line of JSON there, one line back.

use crate::config::{Config, Forward, Runner};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub enum Request {
    Version,
    /// Where Node is for this user, or null.
    Node { user: String },
    /// Which of these ports are in use, by whom, and what is free instead.
    Ports {
        ports: Vec<u16>,
        /// The service that wants them. What it holds itself does not count.
        #[serde(default)]
        name: String,
    },
    List,
    Get { name: String },
    /// Keeps a service in its file. A running one takes the changes at its next start.
    Save {
        config: Box<Config>,
        /// Fails if there is already one with this name.
        #[serde(default)]
        new: bool,
    },
    Remove {
        name: String,
        /// Also deletes its folder, if Stoker made it.
        #[serde(default)]
        files: bool,
    },
    Start { name: String },
    Stop { name: String },
    Restart { name: String },
    /// Answers with plain text, not JSON.
    Logs {
        name: String,
        #[serde(default)]
        lines: usize,
        #[serde(default)]
        follow: bool,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Answer {
    Ok(serde_json::Value),
    Error { kind: Kind, message: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Invalid,
    Missing,
    Exists,
    /// Somebody else's service, or something only root may do.
    Denied,
    Other,
}

pub type Failure = (Kind, String);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Stopped,
    Running,
    /// It ended or could not start, and will be tried again.
    Waiting,
    Stopping,
    /// Given up.
    Failed,
}

#[derive(Debug, Serialize)]
pub struct Taken {
    pub port: u16,
    /// The name of a service, or of the program if `service` is false.
    pub by: String,
    pub service: bool,
    /// The next one that nobody uses.
    pub free: Option<u16>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Status {
    pub name: String,
    pub title: Option<String>,
    pub user: String,
    pub runner: Runner,
    pub phase: Phase,
    pub pid: Option<i32>,
    pub uptime_s: Option<u64>,
    pub retry_in_s: Option<u64>,
    pub restarts: u32,
    /// Why it is in this state, if there is more to say.
    pub message: Option<String>,
    pub ports: Vec<u16>,
    /// The service itself and its copies, if it has any.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub copies: Vec<CopyStatus>,
    pub forward: Vec<Forward>,
    pub autostart: bool,
    /// In bytes.
    pub memory: u64,
    pub cpu_ms: u64,
    /// Bytes read from and written to the disk by its processes.
    pub disk_read: u64,
    pub disk_write: u64,
    /// Bytes since it started, also from and to other programs on the device. None if this system can't count them.
    pub net_in: Option<u64>,
    pub net_out: Option<u64>,
    pub dir: String,
    /// True if settings changed since it started.
    pub changed: bool,
    /// Whether the one who asks may change it.
    pub mine: bool,
}

/// One of several copies. Its log and its own start and stop go by the name `service.port`, except for the first one.
#[derive(Debug, Serialize, Deserialize)]
pub struct CopyStatus {
    pub port: u16,
    pub phase: Phase,
    pub pid: Option<i32>,
    pub uptime_s: Option<u64>,
    pub retry_in_s: Option<u64>,
    pub restarts: u32,
    pub message: Option<String>,
    pub memory: u64,
    pub cpu_ms: u64,
    pub disk_read: u64,
    pub disk_write: u64,
    pub net_in: Option<u64>,
    pub net_out: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct List {
    pub services: Vec<Status>,
    /// Config files that can't be used, and why.
    pub broken: Vec<(String, String)>,
}

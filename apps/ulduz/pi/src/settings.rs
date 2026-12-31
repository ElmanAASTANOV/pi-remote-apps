//! What the person chose in Pi Remote: where the films are, and the password. Only the user of the app can read the file.
use crate::door::Lock;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::{fs, io::{ErrorKind, Write}, os::unix::fs::OpenOptionsExt, path::{Path, PathBuf}};

/// The window looks only if it is there. That says whether somebody has chosen yet.
pub const NAME: &str = "settings.json";

#[derive(Default, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub folder: Option<PathBuf>,
    pub lock: Option<Lock>,
    /// Of the page. Empty as long as no window told it.
    #[serde(default)]
    pub language: String,
}

impl Settings {
    pub fn read(data: &Path) -> Result<Settings> {
        match fs::read(data.join(NAME)) {
            Ok(b) => serde_json::from_slice(&b).with_context(|| format!("cannot understand {}", data.join(NAME).display())),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Settings::default()),
            Err(e) => Err(e).with_context(|| format!("cannot read {}", data.join(NAME).display())),
        }
    }
    pub fn save(&self, data: &Path) -> Result<()> {
        let part = data.join("settings.part");
        let _ = fs::remove_file(&part);
        let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&part)?;
        file.write_all(&serde_json::to_vec(self)?)?;
        file.sync_all()?;
        fs::rename(part, data.join(NAME)).context("cannot keep the settings")
    }
}

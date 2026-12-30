//! Where everything is. Tests move it all into one folder with FLUE_ROOT.

use std::fs::{self, File};
use std::io::{self, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, chown};
use std::path::{Path, PathBuf};

pub struct Places {
    /// Root writes here, and Flue only reads.
    pub settings: PathBuf,
    pub keys: PathBuf,
    pub certificates: PathBuf,
    /// Flue's own: the certificates it makes, and its socket.
    pub state: PathBuf,
    pub socket: PathBuf,
    /// Which address leads to which app. Everybody on the device may read this one.
    pub addresses: PathBuf,
}

pub fn places() -> Places {
    let root = std::env::var_os("FLUE_ROOT").map_or(PathBuf::from("/"), PathBuf::from);
    let (etc, state) = (root.join("etc/flue"), root.join("var/lib/flue"));
    Places { settings: etc.join("flue.toml"), keys: etc.join("keys.toml"), certificates: etc.join("certificates"), socket: state.join("flue.sock"), addresses: state.join("addresses.json"), state }
}

/// Never leaves half a file behind. The file gets the owner and group of its folder, so Flue can read what root writes.
pub fn write_whole(file: &Path, text: &[u8]) -> io::Result<()> {
    let folder = file.parent().unwrap();
    let part = file.with_extension("part");
    let _ = fs::remove_file(&part);
    let mut to = File::options().write(true).create_new(true).mode(0o640).open(&part)?;
    if let (true, Ok(about)) = (unsafe { libc::geteuid() } == 0, fs::metadata(folder)) {
        chown(&part, Some(about.uid()), Some(about.gid()))?;
    }
    to.write_all(text)?;
    to.sync_all()?;
    fs::rename(part, file)?;
    File::open(folder)?.sync_all()
}

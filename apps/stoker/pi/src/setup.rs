//! Puts Stoker into the system, and takes it out again.

use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;

const PROGRAM: &str = "/usr/local/bin/stoker";
const UNIT: &str = "/etc/systemd/system/stoker.service";
// "mixed" lets Stoker end the services in their own time. systemd only kills what is left.
// "Delegate" lets it keep each service in a control group, so no process gets away.
const UNIT_TEXT: &str = "[Unit]
Description=Stoker, keeps your programs running
After=network.target

[Service]
ExecStart=/usr/local/bin/stoker daemon
Restart=always
RestartSec=1
KillMode=mixed
TimeoutStopSec=310
Delegate=yes
LimitNOFILE=8192

[Install]
WantedBy=multi-user.target
";

fn systemctl(args: &[&str]) -> io::Result<()> {
    match Command::new("systemctl").args(args).status()? {
        s if s.success() => Ok(()),
        _ => Err(io::Error::other(format!("systemctl {} failed", args.join(" ")))),
    }
}

fn needs_root() -> io::Result<()> {
    if unsafe { libc::geteuid() } == 0 { Ok(()) } else { Err(io::Error::other("Only root can do this. Try it with sudo")) }
}

/// Tells the next Stoker which services run now. An older one may still be there, so this reads only what all of them say.
fn remember_running() -> io::Result<()> {
    let Ok(list) = crate::ask::<serde_json::Value>(&crate::protocol::Request::List) else { return Ok(()) };
    let services = list["services"].as_array().map(Vec::as_slice).unwrap_or_default();
    let on = services.iter().filter(|s| !matches!(s["phase"].as_str(), Some("stopped" | "stopping")));
    let names: Vec<&str> = on.filter_map(|s| s["name"].as_str()).collect();
    fs::write(crate::daemon::places().resume, names.join("\n"))
}

/// Also brings an older one up to date.
pub fn install() -> io::Result<()> {
    needs_root()?;
    let me = std::env::current_exe()?;
    if me != std::path::Path::new(PROGRAM) {
        // A running program can't be written to, but it can be replaced.
        let part = format!("{PROGRAM}.part");
        fs::copy(me, &part)?;
        fs::set_permissions(&part, fs::Permissions::from_mode(0o755))?;
        fs::rename(part, PROGRAM)?;
    }
    fs::write(UNIT, UNIT_TEXT)?;
    systemctl(&["daemon-reload"])?;
    systemctl(&["enable", "--quiet", "stoker"])?;
    remember_running()?;
    systemctl(&["restart", "stoker"])
}

/// Stops all services. Without `everything`, their files, settings and logs stay.
pub fn uninstall(everything: bool) -> io::Result<()> {
    needs_root()?;
    systemctl(&["disable", "--now", "--quiet", "stoker"])?;
    let gone = |r: io::Result<()>| r.or_else(|e| if e.kind() == io::ErrorKind::NotFound { Ok(()) } else { Err(e) });
    gone(fs::remove_file(UNIT))?;
    systemctl(&["daemon-reload"])?;
    if everything {
        for dir in ["/etc/stoker", "/var/lib/stoker", "/var/log/stoker"] {
            gone(fs::remove_dir_all(dir))?;
        }
    }
    gone(fs::remove_file(PROGRAM))
}

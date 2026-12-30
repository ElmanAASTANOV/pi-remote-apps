//! What Stoker reads from Linux: users, processes and ports.

use std::collections::HashSet;
use std::ffi::CString;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct User {
    pub name: String,
    pub uid: u32,
    pub gid: u32,
    pub home: String,
    pub shell: String,
    pub groups: Vec<u32>,
}

/// Reads the files itself, because a program without shared libraries can't ask the system's own lookup.
fn find_user(is: impl Fn(&str, u32) -> bool) -> Option<User> {
    let passwd = fs::read_to_string("/etc/passwd").ok()?;
    let groups = fs::read_to_string("/etc/group").unwrap_or_default();
    passwd.lines().find_map(|line| {
        let f: Vec<&str> = line.split(':').collect();
        let [name, _, uid, gid, _, home, shell] = f[..] else { return None };
        let (uid, gid) = (uid.parse().ok()?, gid.parse().ok()?);
        is(name, uid).then(|| User {
            name: name.into(), uid, gid, home: home.into(),
            shell: if shell.is_empty() { "/bin/sh" } else { shell }.into(),
            groups: groups_of(&groups, name, gid),
        })
    })
}

fn groups_of(text: &str, name: &str, own: u32) -> Vec<u32> {
    let more = text.lines().filter_map(|line| {
        let mut f = line.split(':').skip(2);
        let gid = f.next()?.parse().ok()?;
        f.next()?.split(',').any(|m| m == name).then_some(gid)
    });
    let mut all: Vec<u32> = std::iter::once(own).chain(more).collect();
    all.dedup();
    all
}

pub fn user_named(name: &str) -> Option<User> {
    find_user(|n, _| n == name)
}
pub fn user_with(uid: u32) -> Option<User> {
    find_user(|_, u| u == uid)
}

/// The values after the name in /proc/<pid>/stat. The first is the state.
fn stat(pid: i32) -> Option<Vec<String>> {
    let text = fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    Some(text.rsplit_once(") ")?.1.split(' ').map(String::from).collect())
}

fn all_pids() -> impl Iterator<Item = i32> {
    fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(|e| e.file_name().to_str()?.parse().ok())
}

/// The processes of one service: those in its control group or, without one, those in its session.
pub fn members(group: Option<&Path>, session: i32) -> Vec<i32> {
    if let Some(text) = group.and_then(|g| fs::read_to_string(g.join("cgroup.procs")).ok()) {
        return text.lines().filter_map(|l| l.parse().ok()).filter(|p| *p > 0).collect();
    }
    let is_ours = |pid: &i32| stat(*pid).is_some_and(|s| s[0] != "Z" && s.get(3).and_then(|v| v.parse().ok()) == Some(session));
    all_pids().filter(is_ours).collect()
}

#[derive(Default)]
pub struct Use {
    pub memory: u64,
    pub cpu_ms: u64,
    pub disk_read: u64,
    pub disk_write: u64,
}

pub fn usage(group: Option<&Path>, pids: &[i32]) -> Use {
    let (tick, page) = unsafe { (libc::sysconf(libc::_SC_CLK_TCK) as u64, libc::sysconf(libc::_SC_PAGESIZE) as u64) };
    let mut total = Use::default();
    for pid in pids {
        let Some(s) = stat(*pid) else { continue };
        let n = |i: usize| s.get(i).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
        total.cpu_ms += (n(11) + n(12) + n(13) + n(14)) * 1000 / tick.max(1);
        total.memory += n(21) * page;
        let io = fs::read_to_string(format!("/proc/{pid}/io")).unwrap_or_default();
        total.disk_read += value(&io, "read_bytes: ");
        total.disk_write += value(&io, "write_bytes: ");
    }
    // The group also remembers what processes used that have ended.
    if let Some(text) = group.and_then(|g| fs::read_to_string(g.join("cpu.stat")).ok()) {
        total.cpu_ms = value(&text, "usage_usec ") / 1000;
    }
    total
}

/// The number behind a name at the start of a line, or 0.
fn value(text: &str, name: &str) -> u64 {
    text.lines().find_map(|l| l.strip_prefix(name)?.trim().parse().ok()).unwrap_or(0)
}

/// The folder where systemd lets Stoker make control groups of its own.
pub fn own_group() -> Option<PathBuf> {
    let text = fs::read_to_string("/proc/self/cgroup").ok()?;
    let path = text.lines().find_map(|l| l.strip_prefix("0::/"))?;
    let group = Path::new("/sys/fs/cgroup").join(path);
    (path.ends_with("stoker.service") && group.join("cgroup.procs").exists()).then_some(group)
}

/// The firewall of Pi Remote knows a service by its control group, and that is a new one at each start. So it has to look
/// again before the program runs. False if that failed. Without limits for any service there is nothing to do.
pub fn tell_firewall() -> bool {
    let (program, limits) = ("/usr/local/lib/pi-remote/firewall", "/run/pi-remote-firewall/groups");
    if !Path::new(program).exists() || !fs::metadata(limits).is_ok_and(|m| m.len() > 0) {
        return true;
    }
    let quiet = std::process::Stdio::null;
    std::process::Command::new(program).arg("groups").stdin(quiet()).stdout(quiet()).stderr(quiet()).status().is_ok_and(|s| s.success())
}

/// Who listens on this port, if anybody does.
pub fn listener(port: u16) -> Option<String> {
    let sockets: HashSet<String> = listening().into_iter().filter(|(p, _)| *p == port).map(|(_, inode)| format!("socket:[{inode}]")).collect();
    if sockets.is_empty() {
        return None;
    }
    let holds = |pid: &i32| {
        fs::read_dir(format!("/proc/{pid}/fd")).into_iter().flatten().flatten().any(|e| {
            fs::read_link(e.path()).is_ok_and(|l| l.to_str().is_some_and(|l| sockets.contains(l)))
        })
    };
    let name = all_pids().find(holds).and_then(|pid| fs::read_to_string(format!("/proc/{pid}/comm")).ok());
    Some(name.map_or("another program".into(), |n| n.trim().to_string()))
}

/// All ports somebody listens on, each with the number of its socket.
pub fn listening() -> Vec<(u16, String)> {
    ["/proc/net/tcp", "/proc/net/tcp6"].iter().filter_map(|f| fs::read_to_string(f).ok()).flat_map(|text| listeners(&text)).collect()
}

fn listeners(table: &str) -> Vec<(u16, String)> {
    table.lines().skip(1).filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() < 10 || f[3] != "0A" {
            return None;
        }
        let port = f[1].rsplit(':').next()?;
        Some((u16::from_str_radix(port, 16).ok()?, f[9].to_string()))
    }).collect()
}

/// Finds Node where the system or the user's own version manager put it.
pub fn find_node(user: &User) -> Option<PathBuf> {
    let home = Path::new(&user.home);
    let mut places: Vec<PathBuf> = ["/usr/local/bin", "/usr/bin", "/bin", "/opt/nodejs/bin", "/opt/node/bin"].map(PathBuf::from).into();
    places.extend([home.join(".volta/bin"), home.join(".local/bin")]);
    let mut versions: Vec<PathBuf> = fs::read_dir(home.join(".nvm/versions/node")).into_iter().flatten().flatten().map(|e| e.path()).collect();
    versions.sort_by_key(|p| version(&p.file_name().unwrap_or_default().to_string_lossy()));
    places.extend(versions.into_iter().rev().map(|p| p.join("bin")));
    places.into_iter().map(|p| p.join("node")).find(|p| p.is_file())
}

fn version(name: &str) -> Vec<u32> {
    name.trim_start_matches('v').split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

pub fn c_string(path: &Path) -> std::io::Result<CString> {
    Ok(CString::new(path.as_os_str().as_encoded_bytes())?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_groups_and_versions() {
        let text = "root:x:0:\npi:x:1000:\ngpio:x:997:anna,pi\nvideo:x:44:pip\n";
        assert_eq!(groups_of(text, "pi", 1000), [1000, 997]);
        assert!(version("v22.9.1") > version("v9.11.2"));
    }

    #[test]
    fn finds_listening_ports_only() {
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
            0: 00000000:0050 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 777 1 0\n\
            1: 0100007F:0050 0100007F:9999 01 00000000:00000000 00:00000000 00000000     0        0 888 1 0\n";
        assert_eq!(listeners(table), [(80, "777".to_string())]);
    }
}

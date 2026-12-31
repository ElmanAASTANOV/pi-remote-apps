//! What this device is made of: its disks, the way into the network, and how busy it is.

use serde_json::{Value, json};
use std::fs;
use std::net::IpAddr;
use std::path::{Path, PathBuf};

fn word(path: impl AsRef<Path>) -> Option<String> {
    fs::read_to_string(path).ok().map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}

// ---- disks

#[derive(Debug, Clone, PartialEq)]
pub struct Disk {
    /// Where its files are.
    pub at: PathBuf,
    /// What its maker calls it.
    name: Option<String>,
    /// card, chip, usb, nvme or disk.
    kind: &'static str,
    size: u64,
    pub free: u64,
    /// A folder on it where this user may make a file.
    pub room: Option<PathBuf>,
    /// The whole disk may not be changed.
    locked: bool,
}
impl Disk {
    pub fn says(&self) -> Value {
        json!({ "at": self.at, "name": self.name, "kind": self.kind, "size": self.size, "free": self.free, "locked": self.locked, "writable": self.room.is_some() })
    }
}

/// One line of /proc/self/mountinfo.
#[derive(Debug, PartialEq)]
struct Mount {
    number: String,
    /// Only a folder of it shows here.
    part: bool,
    at: PathBuf,
    source: String,
    locked: bool,
}
/// Only what lies on a real disk, each one once.
fn mounts(text: &str) -> Vec<Mount> {
    let mut all: Vec<Mount> = Vec::new();
    for line in text.lines() {
        let Some((first, last)) = line.split_once(" - ") else { continue };
        let first: Vec<&str> = first.split(' ').collect();
        let last: Vec<&str> = last.split(' ').collect();
        let ([_, _, number, top, at, options, ..], [kind, source, ..]) = (&first[..], &last[..]) else { continue };
        let at = plain(at);
        // The small part that the Pi starts from is on the same disk as the rest.
        let other = ["/dev/loop", "/dev/zram", "/dev/ram", "/dev/fuse"].iter().any(|o| source.starts_with(o)) || matches!(*kind, "squashfs" | "iso9660" | "udf" | "erofs") || at.starts_with("/boot");
        if !source.starts_with("/dev/") || other {
            continue;
        }
        let mount = Mount { number: (*number).into(), part: *top != "/", at, source: (*source).into(), locked: options.split(',').any(|o| o == "ro") };
        match all.iter_mut().find(|m| m.source == mount.source) {
            Some(known) => {
                let far = |m: &Mount| (m.part, m.at.as_os_str().len());
                if far(&mount) < far(known) {
                    *known = mount;
                }
            }
            None => all.push(mount),
        }
    }
    all
}
/// A space in a path is written as \040 there.
fn plain(path: &str) -> PathBuf {
    let mut bytes = Vec::new();
    let mut rest = path.as_bytes();
    while let [first, more @ ..] = rest {
        let code = (*first == b'\\').then(|| more.get(..3).and_then(|d| std::str::from_utf8(d).ok()).and_then(|d| u8::from_str_radix(d, 8).ok())).flatten();
        bytes.push(code.unwrap_or(*first));
        rest = if code.is_some() { &more[3..] } else { more };
    }
    PathBuf::from(<std::ffi::OsString as std::os::unix::ffi::OsStringExt>::from_vec(bytes))
}

/// The disk that this part belongs to: its folder in /sys, such as …/block/mmcblk0.
fn whole(number: &str, source: &str) -> Option<PathBuf> {
    let find = |number: &str| fs::canonicalize(format!("/sys/dev/block/{number}")).ok();
    // Some file systems, such as btrfs, have a number of their own.
    let part = find(number).or_else(|| {
        let is = std::os::unix::fs::MetadataExt::rdev(&fs::metadata(source).ok()?);
        find(&format!("{}:{}", (is >> 8) & 0xfff, (is & 0xff) | ((is >> 12) & 0xfff00)))
    })?;
    if part.join("partition").exists() { part.parent().map(Into::into) } else { Some(part) }
}
fn kind_of(disk: Option<&Path>) -> &'static str {
    let Some(disk) = disk else { return "disk" };
    let name = disk.file_name().unwrap_or_default().to_string_lossy();
    if name.starts_with("mmcblk") {
        if word(disk.join("device/type")).as_deref() == Some("MMC") { "chip" } else { "card" }
    } else if name.starts_with("nvme") {
        "nvme"
    } else if disk.components().any(|c| c.as_os_str().to_string_lossy().starts_with("usb")) {
        "usb"
    } else {
        "disk"
    }
}

/// Size and room in bytes.
fn space(at: &Path) -> Option<(u64, u64)> {
    let path = std::ffi::CString::new(at.as_os_str().as_encoded_bytes()).ok()?;
    // SAFETY: all zeros is a fine `statvfs`, and the kernel writes only into it.
    let mut is: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &raw mut is) } != 0 {
        return None;
    }
    #[allow(clippy::unnecessary_cast, clippy::useless_conversion)] // they differ between the kinds of Pi
    Some((is.f_blocks as u64 * is.f_frsize as u64, is.f_bavail as u64 * is.f_frsize as u64))
}
/// A folder on this disk where the user may make files: the home folder, the top, or one that is for everybody.
fn room(at: &Path) -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let disk = fs::metadata(at).ok()?.dev();
    let home = std::env::var_os("HOME").map(PathBuf::from);
    home.into_iter().chain([at.to_path_buf(), at.join("var/tmp")]).find(|folder| {
        let Ok(path) = std::ffi::CString::new(folder.as_os_str().as_encoded_bytes()) else { return false };
        // SAFETY: it only asks.
        fs::metadata(folder).is_ok_and(|f| f.is_dir() && f.dev() == disk) && unsafe { libc::access(path.as_ptr(), libc::W_OK | libc::X_OK) } == 0
    })
}

#[cfg(target_os = "linux")]
pub fn disks() -> Vec<Disk> {
    let text = fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    let mut all: Vec<(Option<PathBuf>, Disk)> = mounts(&text).into_iter().filter_map(|m| {
        let (size, free) = space(&m.at)?;
        let disk = whole(&m.number, &m.source);
        let name = disk.as_ref().and_then(|d| word(d.join("device/model")).or_else(|| word(d.join("device/name"))));
        let is = Disk { name, kind: kind_of(disk.as_deref()), size, free, room: if m.locked { None } else { room(&m.at) }, locked: m.locked, at: m.at };
        Some((disk, is))
    }).collect();
    // The one with the system first. Of a disk with several parts, one is enough, if possible one that can be tested.
    all.sort_by_key(|(_, d)| d.at.as_os_str().len());
    let mut each: Vec<(Option<PathBuf>, Disk)> = Vec::new();
    for (disk, is) in all {
        match each.iter_mut().find(|(known, _)| disk.is_some() && *known == disk) {
            Some((_, known)) if known.room.is_none() && is.room.is_some() => *known = is,
            Some(_) => {}
            None => each.push((disk, is)),
        }
    }
    each.into_iter().map(|(_, is)| is).collect()
}
/// For ./try on a Mac.
#[cfg(not(target_os = "linux"))]
pub fn disks() -> Vec<Disk> {
    let _ = (mounts(""), whole("", ""), kind_of(None));
    let at = PathBuf::from("/");
    let (size, free) = space(&at).unwrap_or_default();
    vec![Disk { room: std::env::var_os("HOME").map(PathBuf::from).or_else(|| room(&std::env::temp_dir())), at, name: None, kind: "disk", size, free, locked: false }]
}

// ---- the network

/// The way that leads out of the house.
pub fn way_out() -> Value {
    let v4 = fs::read_to_string("/proc/net/route").unwrap_or_default();
    let v6 = || fs::read_to_string("/proc/net/ipv6_route").unwrap_or_default();
    first_way(&v4).or_else(|| first_way6(&v6())).map_or(Value::Null, |name| link(&name))
}
/// The one with the smallest number wins, as in the kernel.
fn first_way(text: &str) -> Option<String> {
    text.lines().skip(1).filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        (f.len() > 7 && f[1] == "00000000" && f[7] == "00000000").then(|| Some((f[6].parse::<u32>().ok()?, f[0].to_string()))).flatten()
    }).min().map(|(_, name)| name)
}
fn first_way6(text: &str) -> Option<String> {
    text.lines().filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        (f.len() > 9 && f[1] == "00" && f[0].bytes().all(|b| b == b'0') && f[9] != "lo").then(|| Some((u32::from_str_radix(f[5], 16).ok()?, f[9].to_string()))).flatten()
    }).min().map(|(_, name)| name)
}

/// The way that has this address.
pub fn link_of(address: IpAddr) -> Value {
    let mut first = std::ptr::null_mut();
    // SAFETY: on success `first` is a list that belongs to us until it is freed below, and all in it is read before that.
    unsafe {
        if libc::getifaddrs(&raw mut first) != 0 {
            return Value::Null;
        }
        let mut found = None;
        let mut next = first;
        while let Some(one) = next.as_ref() {
            next = one.ifa_next;
            let Some(is) = one.ifa_addr.as_ref() else { continue };
            let its = match i32::from(is.sa_family) {
                libc::AF_INET => IpAddr::from((*one.ifa_addr.cast::<libc::sockaddr_in>()).sin_addr.s_addr.to_ne_bytes()),
                libc::AF_INET6 => IpAddr::from((*one.ifa_addr.cast::<libc::sockaddr_in6>()).sin6_addr.s6_addr),
                _ => continue,
            };
            if its == address {
                found = Some(std::ffi::CStr::from_ptr(one.ifa_name).to_string_lossy().into_owned());
                break;
            }
        }
        libc::freeifaddrs(first);
        found.map_or(Value::Null, |name| link(&name))
    }
}

/// What kind of way it is, how strong the Wi-Fi is there in dBm, and what both sides agreed on in Mbit/s.
fn link(name: &str) -> Value {
    let at = Path::new("/sys/class/net").join(name);
    let vpn = ["tailscale", "wg", "tun", "tap", "zt", "ppp"].iter().any(|v| name.starts_with(v));
    let wifi = at.join("wireless").exists() || at.join("phy80211").exists();
    let kind = if vpn { "vpn" } else if wifi { "wifi" } else if at.join("device").exists() { "cable" } else { "other" };
    let signal = wifi.then(|| signal(&fs::read_to_string("/proc/net/wireless").unwrap_or_default(), name)).flatten();
    let rate = if wifi { wifi_rate(name) } else { word(at.join("speed")).and_then(|s| s.parse::<f64>().ok()).filter(|s| *s > 0.0) };
    json!({ "kind": kind, "signal": signal, "rate": rate })
}
fn signal(text: &str, name: &str) -> Option<i32> {
    let line = text.lines().find_map(|l| l.trim_start().strip_prefix(name)?.strip_prefix(':'))?;
    let level: f64 = line.split_whitespace().nth(2)?.trim_end_matches('.').parse().ok()?;
    // Old drivers count from 0 to 255.
    let level = if level > 63.0 { level - 256.0 } else { level };
    (-120.0..0.0).contains(&level).then_some(level as i32)
}
#[cfg(target_os = "linux")]
fn wifi_rate(name: &str) -> Option<f64> {
    use std::os::fd::AsRawFd;
    const SIOCGIWRATE: u32 = 0x8B21;
    /// `struct iwreq` with a `struct iw_param` in it.
    #[repr(C)]
    struct Wish {
        name: [u8; 16],
        value: u32,
        rest: [u32; 3],
    }
    let mut wish = Wish { name: [0; 16], value: 0, rest: [0; 3] };
    wish.name.get_mut(..name.len()).filter(|n| n.len() < 16)?.copy_from_slice(name.as_bytes());
    let any = std::net::UdpSocket::bind("127.0.0.1:0").ok()?;
    // SAFETY: the kernel reads and writes no more than one `struct iwreq`, which `wish` is.
    let went = unsafe { libc::ioctl(any.as_raw_fd(), SIOCGIWRATE as _, &raw mut wish) };
    (went == 0 && wish.value > 0).then(|| f64::from(wish.value) / 1e6)
}
#[cfg(not(target_os = "linux"))]
fn wifi_rate(_: &str) -> Option<f64> {
    None
}

// ---- the processor

/// How much of the processor worked since then.
pub struct Busy(Vec<(u64, u64)>);
impl Busy {
    pub fn now() -> Self {
        Busy(cores(&fs::read_to_string("/proc/stat").unwrap_or_default()))
    }
    /// 1 if one core had no moment of rest. A connection is encrypted by one core alone, so the others don't help.
    pub fn share(&self) -> Option<f64> {
        used(&self.0, &Busy::now().0)
    }
}
/// For each core, how long it worked and how long it was there, in hundredths of a second.
fn cores(text: &str) -> Vec<(u64, u64)> {
    text.lines().filter(|l| l.starts_with("cpu") && !l.starts_with("cpu ")).map(|l| {
        let n: Vec<u64> = l.split(' ').skip(1).take(8).filter_map(|n| n.parse().ok()).collect();
        let (all, idle) = (n.iter().sum::<u64>(), n.iter().skip(3).take(2).sum::<u64>());
        (all - idle, all)
    }).collect()
}
fn used(before: &[(u64, u64)], after: &[(u64, u64)]) -> Option<f64> {
    let shares: Vec<f64> = before.iter().zip(after).filter_map(|(b, a)| {
        let all = a.1.checked_sub(b.1).filter(|n| *n >= 10)?; // a tenth of a second at least
        Some(a.0.saturating_sub(b.0) as f64 / all as f64)
    }).collect();
    (!shares.is_empty() && shares.len() == before.len()).then(|| (shares.iter().sum::<f64>().min(1.0) * 100.0).round() / 100.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_each_disk_once() {
        let text = "\
22 1 179:2 / / rw,noatime shared:1 - ext4 /dev/mmcblk0p2 rw
23 22 0:5 / /dev rw - devtmpfs udev rw
30 22 179:1 / /boot/firmware rw - vfat /dev/mmcblk0p1 rw
31 22 7:0 / /snap/core ro - squashfs /dev/loop0 ro
32 22 8:1 /photos /srv/photos/of/anna rw - ext4 /dev/sda1 rw
33 22 8:1 / /media/pi/My\\040Disk ro,nosuid shared:9 - ext4 /dev/sda1 rw
34 22 0:40 / /run/user/1000 rw - tmpfs tmpfs rw
";
        let all = mounts(text);
        assert_eq!(all.iter().map(|m| (m.at.to_str().unwrap(), m.number.as_str(), m.locked)).collect::<Vec<_>>(), [("/", "179:2", false), ("/media/pi/My Disk", "8:1", true)]);
        assert_eq!(plain("/a\\040b\\134c\\"), PathBuf::from("/a b\\c\\"));
    }

    #[test]
    fn knows_the_way_out() {
        let head = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n";
        let line = |name: &str, to: &str, metric: u32| format!("{name}\t{to}\t0100A8C0\t0003\t0\t0\t{metric}\t00000000\t0\t0\t0\n");
        assert_eq!(first_way(&format!("{head}{}{}{}", line("wlan0", "00000000", 600), line("eth0", "00000000", 100), line("eth0", "0000A8C0", 1))).as_deref(), Some("eth0"));
        assert_eq!(first_way(head), None);
        let zero = "0".repeat(32);
        let six = format!("{zero} 00 {zero} 00 fe800000000000000000000000000001 00000400 00000001 00000000 00450003 wlan0\n{zero} 00 {zero} 00 {zero} ffffffff 00000001 00000000 00200200 lo\n");
        assert_eq!(first_way6(&six).as_deref(), Some("wlan0"));
    }

    #[test]
    fn reads_the_signal() {
        let text = "Inter-| sta-|   Quality        |   Discarded packets               | Missed | WE\n face | tus | link level noise |  nwid  crypt   frag  retry   misc | beacon | 22\n wlan0: 0000   49.  -61.  -256        0      0      0      0      0        0\n wlan1: 0000   49.  195.  0        0      0      0      0      0        0\n";
        assert_eq!((signal(text, "wlan0"), signal(text, "wlan1"), signal(text, "wlan"), signal("", "wlan0")), (Some(-61), Some(-61), None, None));
    }

    #[test]
    fn counts_the_work() {
        let one = cores("cpu  1 1 1 1\ncpu0 100 0 50 800 50 0 0 0 0 0\nintr 5\n");
        assert_eq!(one, [(150, 1000)]);
        assert_eq!(used(&one, &[(240, 1100)]), Some(0.9));
        assert_eq!(used(&one, &[(152, 1005)]), None);
        // One core at work and three at rest: the one is all that ssh can use.
        assert_eq!(used(&[(0, 0); 4], &[(100, 100), (2, 100), (0, 100), (0, 100)]), Some(1.0));
    }
}

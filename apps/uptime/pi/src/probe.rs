//! Looks once if a service answers.

use crate::checks::{Check, Kind, Seen, split_port};
use crate::web::{self, Ask, Url};
use crate::{mail, names, tls};
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::os::fd::{FromRawFd, OwnedFd};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// An answer has to be there after this.
const PATIENCE: Duration = Duration::from_secs(10);
/// Where a word may be in a page.
const MOST_PAGE: usize = 256 * 1024;

pub fn look(check: &Check) -> Seen {
    let begun = Instant::now();
    let end = begun + PATIENCE;
    let done = match check.kind {
        Kind::Web => return page(check, begun, end),
        Kind::Mail => return mail::look(&check.target, &check.mail, check.loose, begun, end),
        Kind::Port => split_port(&check.target).ok_or_else(|| "The port is missing".to_string()).and_then(|(host, port)| web::connect(host, port, end)).map(|_| None),
        Kind::Ping => ping(&check.target, end),
    };
    match done {
        Ok(ms) => Seen { ms: ms.unwrap_or_else(|| since(begun)), ..Seen::default() },
        Err(why) => Seen { why: Some(why), ..Seen::default() },
    }
}
fn since(begun: Instant) -> u32 {
    (begun.elapsed().as_millis() as u32).max(1)
}

fn page(check: &Check, begun: Instant, end: Instant) -> Seen {
    // Forgets those from before.
    tls::seen();
    tls::after();
    let how = Ask { method: "GET", headers: &[], body: &[], loose: check.loose, most: if check.word.is_empty() { 0 } else { MOST_PAGE }, end };
    // Whoever wants one status wants that of this address, not of the next.
    let answer = Url::parse(&check.target).and_then(|url| if check.status == 0 { web::follow(&url, &how) } else { web::ask(&url, &how) });
    let answer = match answer {
        Ok(a) => a,
        Err(why) => return Seen { why: Some(why), cert: tls::seen(), after: tls::after(), ms: 0 },
    };
    let right = if check.status == 0 { (200..300).contains(&answer.status) } else { answer.status == check.status };
    let why = if !right {
        Some(format!("It answered with {}{}", answer.status, if check.status == 0 { String::new() } else { format!(", not {}", check.status) }))
    } else if !check.word.is_empty() && !String::from_utf8_lossy(&answer.body).contains(&check.word) {
        Some(format!("The page does not contain “{}”", check.word))
    } else {
        None
    };
    Seen { ms: since(begun), why, cert: tls::seen(), after: tls::after() }
}

fn ping(host: &str, end: Instant) -> Result<Option<u32>, String> {
    let to = names::find(host, 0, end)?[0];
    match open(&to.ip()) {
        Some(socket) => echo(&socket, to, end).map(Some),
        // Some systems let only their own program do this.
        None => ask_ping(&to.ip(), end),
    }
}
fn open(to: &IpAddr) -> Option<UdpSocket> {
    let (family, kind) = if to.is_ipv4() { (libc::AF_INET, libc::IPPROTO_ICMP) } else { (libc::AF_INET6, libc::IPPROTO_ICMPV6) };
    // SAFETY: the number is a socket that nobody else has, or negative.
    let socket = unsafe {
        let fd = libc::socket(family, libc::SOCK_DGRAM, kind);
        if fd < 0 {
            return None;
        }
        libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        OwnedFd::from_raw_fd(fd)
    };
    Some(socket.into())
}
fn echo(socket: &UdpSocket, to: SocketAddr, end: Instant) -> Result<u32, String> {
    let (ask, answer) = if to.is_ipv4() { (8, 0) } else { (128, 129) };
    let mut some = [0; 256];
    // One can get lost, above all over the air.
    for turn in 1..=3u8 {
        let mut question = [ask, 0, 0, 0, 0, 0, 0, turn, b'u', b'p', b't', b'i', b'm', b'e', b'?', 0];
        // The kernel puts in its own number and sum on Linux. Others want a right one.
        let sum = question.chunks(2).map(|c| u32::from(c[0]) << 8 | u32::from(c[1])).sum::<u32>();
        [question[2], question[3]] = (!((sum & 0xffff) + (sum >> 16)) as u16).to_be_bytes();
        let begun = Instant::now();
        socket.send_to(&question, to).map_err(|e| web::why(&e))?;
        let until = if turn == 3 { end } else { end.min(begun + PATIENCE / 4) };
        loop {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            socket.set_read_timeout(Some(left)).map_err(|e| web::why(&e))?;
            let Ok((n, _)) = socket.recv_from(&mut some) else { break };
            // A Mac puts the head of the packet before it.
            let from = if cfg!(target_os = "macos") && to.is_ipv4() { usize::from(some[0] & 15) * 4 } else { 0 };
            if some[..n].get(from..from + 8).is_some_and(|h| h[0] == answer && h[7] == turn) {
                return Ok(since(begun));
            }
        }
    }
    Err("It did not answer in time".into())
}
fn ask_ping(to: &IpAddr, end: Instant) -> Result<Option<u32>, String> {
    let wait = end.saturating_duration_since(Instant::now()).as_secs().clamp(1, 5).to_string();
    let says = Command::new("ping").args(["-n", "-c", "2", "-i", "1", "-W", &wait, &to.to_string()]).stdin(Stdio::null()).stderr(Stdio::null()).output().map_err(|_| "This device does not let apps ping. Watch a port of it instead".to_string())?;
    if !says.status.success() {
        return Err("It did not answer in time".into());
    }
    let ms = String::from_utf8_lossy(&says.stdout).split_once("time=").and_then(|(_, t)| t.split([' ', 'm']).next()?.parse::<f64>().ok());
    Ok(ms.map(|ms| (ms.round() as u32).max(1)))
}

/// Is there a way out of this device at all?
#[cfg(target_os = "linux")]
pub fn has_way_out() -> bool {
    let has = |file: &str, is: fn(&[&str]) -> bool| std::fs::read_to_string(file).is_ok_and(|t| t.lines().any(|l| is(&l.split_whitespace().collect::<Vec<_>>())));
    has("/proc/net/route", |l| l.get(1) == Some(&"00000000") && l.get(7) == Some(&"00000000")) || has("/proc/net/ipv6_route", |l| l.get(1) == Some(&"00") && l.first().is_some_and(|a| a.bytes().all(|b| b == b'0')) && l.last() != Some(&"lo"))
}
#[cfg(not(target_os = "linux"))]
pub fn has_way_out() -> bool {
    true
}
/// Does it stay on this device?
pub fn is_here(check: &Check) -> bool {
    let host = match check.kind {
        Kind::Web => Url::parse(&check.target).map(|u| u.host).unwrap_or_default(),
        Kind::Port => split_port(&check.target).map(|(h, _)| h.to_string()).unwrap_or_default(),
        Kind::Mail | Kind::Ping => check.target.clone(),
    };
    host == "localhost" || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

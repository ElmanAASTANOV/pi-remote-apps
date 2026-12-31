//! What the kernel knows about connections: how many bytes the other side has confirmed, and how long it takes to answer.
//! A program sees only how fast it can fill the buffers. This tells what really arrived, also for the connection of ssh,
//! which belongs to another program. Every user may ask for it, `ss -ti` does the same.

use std::net::IpAddr;

/// One connection at one moment.
#[derive(Clone, Debug)]
pub struct Line {
    /// The same for the same connection.
    pub id: [u8; 48],
    pub here: IpAddr,
    /// Bytes that arrived on the other side.
    pub acked: u64,
    /// Bytes that are still on their way or wait for it.
    pub waiting: u32,
    /// In microseconds, between a packet and its confirmation.
    pub delay: u32,
}

/// Places in `struct tcp_info`. It only ever grew at its end.
#[cfg(target_os = "linux")]
mod at {
    pub const RTT: usize = 68;
    pub const ACKED: usize = 120;
}
#[cfg(target_os = "linux")]
fn number<const N: usize>(from: &[u8], at: usize) -> Option<[u8; N]> {
    from.get(at..at + N)?.try_into().ok()
}

/// Bytes of this connection that arrived on the other side. None if this system does not say it.
#[cfg(target_os = "linux")]
pub fn acked(of: &std::net::TcpStream) -> Option<u64> {
    use std::os::fd::AsRawFd;
    let mut info = [0u8; 256];
    let mut length = info.len() as libc::socklen_t;
    // SAFETY: the kernel writes at most `length` bytes into `info`, and says how many.
    let went = unsafe { libc::getsockopt(of.as_raw_fd(), libc::IPPROTO_TCP, libc::TCP_INFO, info.as_mut_ptr().cast(), &raw mut length) };
    if went != 0 { None } else { number(&info[..length as usize], at::ACKED).map(u64::from_ne_bytes) }
}
#[cfg(not(target_os = "linux"))]
pub fn acked(_: &std::net::TcpStream) -> Option<u64> {
    None
}

#[cfg(not(target_os = "linux"))]
pub fn all() -> Vec<Line> {
    Vec::new()
}
/// All open connections of this device. Empty if the system does not say it.
#[cfg(target_os = "linux")]
pub fn all() -> Vec<Line> {
    let mut lines = Vec::new();
    for family in [libc::AF_INET, libc::AF_INET6] {
        let _ = ask(family as u8, &mut lines);
    }
    lines
}

#[cfg(target_os = "linux")]
fn ask(family: u8, lines: &mut Vec<Line>) -> std::io::Result<()> {
    use std::io::{Error, Read, Write};
    use std::os::fd::FromRawFd;
    const NETLINK_SOCK_DIAG: libc::c_int = 4;
    const BY_FAMILY: u16 = 20;
    const REQUEST_ALL: u16 = 0x301;
    const WITH_INFO: u8 = 1 << 1;
    const ESTABLISHED: u32 = 1 << 1;

    // SAFETY: it makes a new socket, which nobody else has.
    let fd = unsafe { libc::socket(libc::AF_NETLINK, libc::SOCK_RAW | libc::SOCK_CLOEXEC, NETLINK_SOCK_DIAG) };
    if fd < 0 {
        return Err(Error::last_os_error());
    }
    // SAFETY: `fd` is open and belongs to us. A file reads and writes it as a socket needs it, one message each time.
    let mut line = unsafe { std::fs::File::from_raw_fd(fd) };
    // The head of the message, and then `struct inet_diag_req_v2`.
    let mut question = Vec::with_capacity(72);
    question.extend(72u32.to_ne_bytes());
    question.extend(BY_FAMILY.to_ne_bytes());
    question.extend(REQUEST_ALL.to_ne_bytes());
    question.extend([0; 8]);
    question.extend([family, libc::IPPROTO_TCP as u8, WITH_INFO, 0]);
    question.extend(ESTABLISHED.to_ne_bytes());
    question.resize(72, 0);
    line.write_all(&question)?;
    let mut some = vec![0u8; 32 * 1024];
    loop {
        let n = line.read(&mut some)?;
        if n == 0 || !read(&some[..n], lines) {
            return Ok(());
        }
    }
}

/// Takes the connections out of one piece of the answer. False if it was the last one.
#[cfg(target_os = "linux")]
fn read(mut from: &[u8], lines: &mut Vec<Line>) -> bool {
    const DONE: u16 = 3;
    const ERROR: u16 = 2;
    while let Some(length) = number(from, 0).map(u32::from_ne_bytes) {
        let kind = number(from, 4).map(u16::from_ne_bytes);
        let Some(message) = from.get(16..length as usize) else { return false };
        if matches!(kind, Some(DONE | ERROR)) {
            return false;
        }
        lines.extend(line(message));
        from = from.get((length as usize).next_multiple_of(4)..).unwrap_or_default();
    }
    true
}
/// Reads `struct inet_diag_msg` and what follows it.
#[cfg(target_os = "linux")]
fn line(message: &[u8]) -> Option<Line> {
    const INFO: u16 = 2;
    let here = match i32::from(*message.first()?) {
        libc::AF_INET => IpAddr::from(number::<4>(message, 8)?),
        _ => IpAddr::from(number::<16>(message, 8)?).to_canonical(),
    };
    let mut found = Line { id: number(message, 4)?, here, acked: 0, waiting: number(message, 60).map(u32::from_ne_bytes)?, delay: 0 };
    let mut rest = message.get(72..)?;
    while let (Some(length), Some(kind)) = (number(rest, 0).map(u16::from_ne_bytes), number(rest, 2).map(u16::from_ne_bytes)) {
        let info = rest.get(4..length as usize)?;
        if kind == INFO {
            found.acked = u64::from_ne_bytes(number(info, at::ACKED)?);
            found.delay = u32::from_ne_bytes(number(info, at::RTT)?);
            return Some(found);
        }
        rest = rest.get((length as usize).next_multiple_of(4)..)?;
    }
    None
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};

    #[test]
    fn sees_what_arrived() {
        for place in ["127.0.0.1:0", "[::1]:0"] {
            let Ok(door) = TcpListener::bind(place) else { continue };
            let mut to = TcpStream::connect(door.local_addr().unwrap()).unwrap();
            let mut from = door.accept().unwrap().0;
            let port = to.local_addr().unwrap().port().to_be_bytes();
            let mine = || all().into_iter().find(|l| l.id[..2] == port).expect("the kernel says nothing about connections");
            let before = mine();
            to.write_all(&[7; 5000]).unwrap();
            from.read_exact(&mut [0; 5000]).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(100));
            let after = mine();
            assert_eq!((after.acked - before.acked, after.waiting, after.id), (5000, 0, before.id));
            assert!(after.here.is_loopback() && after.delay > 0 && after.delay < 1_000_000);
            assert!(acked(&to).unwrap() >= 5000);
        }
    }
}

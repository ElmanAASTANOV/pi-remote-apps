//! Passes traffic from one port to another. One thread serves all connections of a port, so idle ones cost almost nothing.

use std::io::{self, ErrorKind, Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::os::fd::{AsRawFd, RawFd};
use std::os::unix::net::UnixStream;
use std::thread::JoinHandle;
use std::time::Duration;

const MOST: usize = 256;

/// Runs until it is dropped.
pub struct Forwarding {
    pub from: u16,
    pub to: u16,
    wake: UnixStream,
    thread: Option<JoinHandle<()>>,
}

impl Forwarding {
    pub fn start(from: u16, to: u16) -> io::Result<Self> {
        // The IPv6 one takes IPv4 too, unless the device has IPv6 turned off.
        let listener = TcpListener::bind((Ipv6Addr::UNSPECIFIED, from)).or_else(|e| match e.kind() {
            ErrorKind::AddrInUse | ErrorKind::PermissionDenied => Err(e),
            _ => TcpListener::bind((Ipv4Addr::UNSPECIFIED, from)),
        })?;
        listener.set_nonblocking(true)?;
        let (wake, woken) = UnixStream::pair()?;
        let thread = std::thread::Builder::new().name(format!("port {from}")).spawn(move || serve(listener, woken, to))?;
        Ok(Forwarding { from, to, wake, thread: Some(thread) })
    }
}

impl Drop for Forwarding {
    fn drop(&mut self) {
        let _ = self.wake.shutdown(Shutdown::Both);
        let _ = self.thread.take().map(JoinHandle::join);
    }
}

/// One direction of a connection.
#[derive(Default)]
struct Way {
    /// Read, but not yet taken by the other side.
    waiting: Vec<u8>,
    ended: bool,
    closed: bool,
}

impl Way {
    fn wants_more(&self) -> bool {
        self.waiting.is_empty() && !self.ended
    }

    /// Moves what can be moved without waiting.
    fn pump(&mut self, mut from: &TcpStream, mut to: &TcpStream, buffer: &mut [u8]) -> io::Result<()> {
        if self.wants_more() {
            match from.read(buffer) {
                Ok(0) => self.ended = true,
                Ok(n) => self.waiting.extend_from_slice(&buffer[..n]),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {}
                Err(e) => return Err(e),
            }
        }
        while !self.waiting.is_empty() {
            match to.write(&self.waiting) {
                Ok(n) => drop(self.waiting.drain(..n)),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => return Ok(()),
                Err(e) => return Err(e),
            }
        }
        self.waiting = Vec::new(); // gives the memory back
        if self.ended && !self.closed {
            self.closed = true;
            let _ = to.shutdown(Shutdown::Write);
        }
        Ok(())
    }
}

struct Pair {
    client: TcpStream,
    service: TcpStream,
    there: Way,
    back: Way,
}

fn connect(client: TcpStream, to: u16) -> io::Result<Pair> {
    let near = Duration::from_millis(500);
    let service = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, to)), near)
        .or_else(|_| TcpStream::connect_timeout(&SocketAddr::from((Ipv6Addr::LOCALHOST, to)), near))?;
    for stream in [&client, &service] {
        stream.set_nonblocking(true)?;
        stream.set_nodelay(true)?;
    }
    // Finds out about visitors who left without a word.
    let on: libc::c_int = 1;
    unsafe {
        libc::setsockopt(client.as_raw_fd(), libc::SOL_SOCKET, libc::SO_KEEPALIVE, (&raw const on).cast(), size_of_val(&on) as u32);
    }
    Ok(Pair { client, service, there: Way::default(), back: Way::default() })
}

fn watch(fd: RawFd, read: bool, write: bool) -> libc::pollfd {
    let events = if read { libc::POLLIN } else { 0 } | if write { libc::POLLOUT } else { 0 };
    // With nothing to wait for, a closed connection would wake us again and again.
    libc::pollfd { fd: if events == 0 { -1 } else { fd }, events, revents: 0 }
}

fn serve(listener: TcpListener, woken: UnixStream, to: u16) {
    let mut pairs: Vec<Pair> = Vec::new();
    let mut buffer = vec![0u8; 16 * 1024];
    loop {
        let mut list = vec![watch(woken.as_raw_fd(), true, false), watch(listener.as_raw_fd(), pairs.len() < MOST, false)];
        for p in &pairs {
            list.push(watch(p.client.as_raw_fd(), p.there.wants_more(), !p.back.waiting.is_empty()));
            list.push(watch(p.service.as_raw_fd(), p.back.wants_more(), !p.there.waiting.is_empty()));
        }
        if unsafe { libc::poll(list.as_mut_ptr(), list.len() as libc::nfds_t, -1) } < 0 {
            continue;
        }
        if list[0].revents != 0 {
            return;
        }
        let mut i = 2;
        pairs.retain_mut(|p| {
            let busy = list[i].revents | list[i + 1].revents != 0;
            i += 2;
            if !busy {
                return true;
            }
            let moved = p.there.pump(&p.client, &p.service, &mut buffer).and_then(|()| p.back.pump(&p.service, &p.client, &mut buffer));
            moved.is_ok() && !(p.there.closed && p.back.closed)
        });
        if list[1].revents != 0 {
            match listener.accept() {
                Ok((client, _)) => pairs.extend(connect(client, to)),
                Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                Err(_) => std::thread::sleep(Duration::from_millis(100)), // such as too many open files
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Sends back all it gets, once the sender is done.
    fn echo() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut s in listener.incoming().flatten() {
                std::thread::spawn(move || {
                    let mut all = Vec::new();
                    s.read_to_end(&mut all).unwrap();
                    s.write_all(&all).unwrap();
                });
            }
        });
        port
    }

    fn free_port() -> u16 {
        TcpListener::bind("[::]:0").unwrap().local_addr().unwrap().port()
    }

    #[test]
    fn carries_large_data_for_many_at_once() {
        let (from, to) = (free_port(), echo());
        let forwarding = Forwarding::start(from, to).unwrap();
        let idle: Vec<TcpStream> = (0..50).map(|_| TcpStream::connect(("127.0.0.1", from)).unwrap()).collect();
        let threads: Vec<_> = (0..8u8).map(|n| std::thread::spawn(move || {
            let sent: Vec<u8> = (0..2_000_000u32).map(|i| (i as u8).wrapping_mul(31) ^ n).collect();
            let mut s = TcpStream::connect(("127.0.0.1", from)).unwrap();
            s.write_all(&sent).unwrap();
            s.shutdown(Shutdown::Write).unwrap();
            let mut got = Vec::new();
            s.read_to_end(&mut got).unwrap();
            assert!(got == sent);
        })).collect();
        threads.into_iter().for_each(|t| t.join().unwrap());
        drop(idle);
        drop(forwarding);
        assert!(TcpStream::connect(("127.0.0.1", from)).is_err(), "the port must be free again");
        drop(Forwarding::start(from, to).unwrap());
    }

    #[test]
    fn hangs_up_when_the_service_is_not_there() {
        let from = free_port();
        let _forwarding = Forwarding::start(from, free_port()).unwrap();
        let mut s = TcpStream::connect(("127.0.0.1", from)).unwrap();
        assert!(matches!(s.read(&mut [0; 8]), Ok(0) | Err(_)));
    }
}

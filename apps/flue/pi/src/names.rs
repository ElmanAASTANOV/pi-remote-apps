//! Tells the home network where names such as weather.local are, so nobody has to set up a router or buy a domain.
//! Computers and phones ask the whole network for such names (mDNS). The device's own name is not ours: the system
//! already answers for that, on the same port.

use crate::tls::CHECK;
use crate::world::World;
use socket2::{Domain, Protocol, Socket, Type};
use std::collections::HashSet;
use std::ffi::CStr;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::UdpSocket;
use tokio::time::{Instant, sleep_until, timeout_at};

const GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 251);
const PORT: u16 = 5353;
const A: u16 = 1;
const AAAA: u16 = 28;
const NSEC: u16 = 47;
const ANY: u16 = 255;
/// Others remember an answer for this many seconds.
const TTL: u32 = 120;

struct Asked {
    name: String,
    kind: u16,
    /// They would like the answer sent to them alone.
    alone: bool,
}

/// Reads a name, also one that points back to an earlier place in the message. Gives the place after it.
fn name(message: &[u8], mut at: usize) -> Option<(String, usize)> {
    let (mut text, mut after) = (String::new(), None);
    for _ in 0..64 {
        let length = *message.get(at)? as usize;
        match length {
            0 => return Some((text, after.unwrap_or(at + 1))),
            0xc0.. => {
                after.get_or_insert(at + 2);
                at = (length & 0x3f) << 8 | *message.get(at + 1)? as usize;
            }
            1..64 => {
                if !text.is_empty() {
                    text.push('.');
                }
                text.push_str(&String::from_utf8_lossy(message.get(at + 1..at + 1 + length)?).to_ascii_lowercase());
                at += 1 + length;
            }
            _ => return None,
        }
    }
    None
}

fn questions(message: &[u8]) -> Option<Vec<Asked>> {
    let number = |at: usize| Some(u16::from_be_bytes(message.get(at..at + 2)?.try_into().ok()?));
    if number(2)? & 0x8000 != 0 {
        return None; // an answer
    }
    let mut at = 12;
    (0..number(4)?.min(32)).map(|_| {
        let (name, after) = name(message, at)?;
        at = after + 4;
        Some(Asked { name, kind: number(after)?, alone: number(after + 2)? & 0x8000 != 0 })
    }).collect()
}

fn put_name(to: &mut Vec<u8>, name: &str) {
    for part in name.split('.') {
        to.push(part.len() as u8);
        to.extend(part.as_bytes());
    }
    to.push(0);
}

/// The address of each name, and that it has no other kind. Without the second part, a Mac waits for an IPv6 address.
fn answer(names: &[&str], ip: Ipv4Addr, legacy: Option<(&[u8], &Asked)>) -> Vec<u8> {
    let mut m = vec![0, 0, 0x84, 0, 0, legacy.is_some() as u8, 0, names.len() as u8, 0, 0, 0, names.len() as u8];
    // Simple programs ask from another port and want to see their question again.
    if let Some((message, asked)) = legacy {
        m[..2].copy_from_slice(&message[..2]);
        put_name(&mut m, &asked.name);
        m.extend(asked.kind.to_be_bytes());
        m.extend([0, 1]);
    }
    let class: u16 = if legacy.is_some() { 1 } else { 0x8001 };
    for kind in [A, NSEC] {
        for name in names {
            put_name(&mut m, name);
            m.extend(kind.to_be_bytes());
            m.extend(class.to_be_bytes());
            m.extend(TTL.to_be_bytes());
            let mut data = ip.octets().to_vec();
            if kind == NSEC {
                data.clear();
                put_name(&mut data, name);
                data.extend([0, 1, 0x40]);
            }
            m.extend((data.len() as u16).to_be_bytes());
            m.extend(data);
        }
    }
    m
}

/// The addresses of this device in networks where others can be asked, each with its mask.
fn addresses() -> Vec<(Ipv4Addr, Ipv4Addr)> {
    let mut all = Vec::new();
    unsafe {
        let mut first: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut first) != 0 {
            return all;
        }
        let mut next = first;
        while let Some(i) = next.as_ref() {
            next = i.ifa_next;
            let flags = i.ifa_flags as i32;
            let good = flags & libc::IFF_UP != 0 && flags & libc::IFF_MULTICAST != 0 && flags & (libc::IFF_LOOPBACK | libc::IFF_POINTOPOINT) == 0;
            let skip = ["docker", "br-", "veth", "tailscale"].iter().any(|s| CStr::from_ptr(i.ifa_name).to_bytes().starts_with(s.as_bytes()));
            if !good || skip || i.ifa_addr.is_null() || i.ifa_netmask.is_null() || (*i.ifa_addr).sa_family as i32 != libc::AF_INET {
                continue;
            }
            let ip = |a: *mut libc::sockaddr| Ipv4Addr::from(u32::from_be((*a.cast::<libc::sockaddr_in>()).sin_addr.s_addr));
            all.push((ip(i.ifa_addr), ip(i.ifa_netmask)));
        }
        libc::freeifaddrs(first);
    }
    all
}

fn open() -> std::io::Result<UdpSocket> {
    let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    s.set_nonblocking(true)?;
    s.set_reuse_address(true)?; // the system's own program holds this port too
    #[cfg(target_os = "macos")]
    s.set_reuse_port(true)?;
    s.bind(&SocketAddr::from((Ipv4Addr::UNSPECIFIED, PORT)).into())?;
    s.set_multicast_ttl_v4(255)?;
    s.set_multicast_loop_v4(true)?; // for programs on this device
    UdpSocket::from_std(s.into())
}

fn names(world: &World) -> Vec<String> {
    let plan = world.plan();
    let own = std::fs::read_to_string("/etc/hostname").unwrap_or_default().trim().to_ascii_lowercase();
    let ours = |h: &String| h.strip_suffix(".local").is_some_and(|n| n != own);
    if plan.settings.names { plan.all_sites().map(|s| s.site.host.clone()).filter(|h| !h.starts_with('*')).filter(ours).collect() } else { Vec::new() }
}

pub async fn run(world: Arc<World>, mut changed: tokio::sync::watch::Receiver<()>) {
    loop {
        changed.mark_unchanged();
        let mine = names(&world);
        let check = world.plan().trust.as_ref().is_some_and(|t| t.sure);
        if !mine.is_empty() || check {
            tokio::select! {
                e = serve(&mine, check) => {
                    if let Err(e) = e {
                        println!("Names at home don't work: {e}");
                    }
                }
                _ = changed.changed() => continue,
            }
        }
        if changed.changed().await.is_err() {
            return;
        }
    }
}

/// With `check`, also for every name that the page about trust makes up.
async fn serve(mine: &[String], check: bool) -> std::io::Result<()> {
    let socket = open()?;
    let group = SocketAddrV4::new(GROUP, PORT);
    let mut joined: HashSet<Ipv4Addr> = HashSet::new();
    let mut buffer = [0u8; 1500];
    let all: Vec<&str> = mine.iter().map(String::as_str).collect();
    loop {
        // The network may come up after we do, or change.
        let here = addresses();
        joined.retain(|j| here.iter().any(|(ip, _)| ip == j));
        let new: Vec<Ipv4Addr> = here.iter().map(|(ip, _)| *ip).filter(|ip| !joined.contains(ip)).collect();
        for ip in &new {
            let _ = socket.join_multicast_v4(GROUP, *ip);
            joined.insert(*ip);
        }
        // Said twice, as such messages get lost easily.
        for pause in [Duration::ZERO, Duration::from_secs(1)].iter().filter(|_| !new.is_empty()) {
            sleep_until(Instant::now() + *pause).await;
            for ip in &new {
                let _ = socket2::SockRef::from(&socket).set_multicast_if_v4(ip);
                for few in all.chunks(8) {
                    let _ = socket.send_to(&answer(few, *ip, None), group).await;
                }
            }
        }
        let again = Instant::now() + Duration::from_secs(60);
        while let Ok(got) = timeout_at(again, socket.recv_from(&mut buffer)).await {
            let Ok((size, SocketAddr::V4(from))) = got else { continue };
            let Some(asked) = questions(&buffer[..size]) else { continue };
            // The address that the one who asks can reach. Others from outside this network get no answer.
            let same = |(ip, mask): &&(Ipv4Addr, Ipv4Addr)| ip.to_bits() & mask.to_bits() == from.ip().to_bits() & mask.to_bits();
            let Some((ip, _)) = here.iter().find(same) else { continue };
            for a in asked.iter().filter(|a| matches!(a.kind, A | AAAA | ANY) && (mine.contains(&a.name) || check && a.name.ends_with(CHECK))) {
                let legacy = from.port() != PORT;
                let to = if legacy || a.alone { from } else { group };
                let _ = socket2::SockRef::from(&socket).set_multicast_if_v4(ip);
                let _ = socket.send_to(&answer(&[&a.name], *ip, legacy.then_some((&buffer[..size], a))), to).await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_questions_and_writes_answers() {
        let mut m = vec![0, 7, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0];
        put_name(&mut m, "Weather.local");
        m.extend([0, 1, 0x80, 1]);
        m.extend([0xc0, 12, 0, 28, 0, 1]); // the same name again
        let asked = questions(&m).unwrap();
        assert_eq!((asked[0].name.as_str(), asked[0].kind, asked[0].alone), ("weather.local", A, true));
        assert_eq!((asked[1].name.as_str(), asked[1].kind, asked[1].alone), ("weather.local", AAAA, false));

        let a = answer(&["weather.local"], Ipv4Addr::new(192, 168, 0, 8), None);
        assert!(questions(&a).is_none(), "it is an answer");
        let (n, after) = name(&a, 12).unwrap();
        assert_eq!(n, "weather.local");
        assert_eq!(a[after..after + 14], [0, 1, 0x80, 1, 0, 0, 0, 120, 0, 4, 192, 168, 0, 8]);
        let legacy = answer(&["weather.local"], Ipv4Addr::LOCALHOST, Some((&m, &asked[0])));
        assert_eq!((legacy[1], legacy[5]), (7, 1));
    }

    #[test]
    fn survives_nonsense() {
        assert!(questions(&[]).is_none());
        assert!(questions(&[0; 12]).is_some_and(|q| q.is_empty()));
        let mut round = vec![0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12, 0, 1, 0, 1];
        assert!(questions(&round).is_none(), "a name that points to itself");
        round.truncate(13);
        assert!(questions(&round).is_none());
    }
}

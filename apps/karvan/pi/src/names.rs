//! From a name to its addresses. Names that end in .local are known to no server, so the devices themselves get asked.

use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::time::{Duration, Instant};

pub fn find(host: &str, port: u16, end: Instant) -> Result<Vec<SocketAddr>, String> {
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Ok(vec![(ip, port).into()]);
    }
    let bare = host.trim_end_matches('.').to_ascii_lowercase();
    if bare.ends_with(".local")
        && let Some(ip) = ask_all(&bare, end)
    {
        return Ok(vec![(ip, port).into()]);
    }
    let mut all: Vec<SocketAddr> = (host, port).to_socket_addrs().map(Iterator::collect).unwrap_or_default();
    // At home the old kind of address works more often, and each one that does not takes time.
    all.sort_by_key(SocketAddr::is_ipv6);
    if all.is_empty() { Err(format!("No server has the name {host}")) } else { Ok(all) }
}

/// Asks all devices in the network who has this name.
fn ask_all(name: &str, end: Instant) -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    let question = question(name)?;
    let mut some = [0; 1500];
    for wait in [300, 700, 1500] {
        socket.send_to(&question, (Ipv4Addr::new(224, 0, 0, 251), 5353)).ok()?;
        let until = (Instant::now() + Duration::from_millis(wait)).min(end);
        loop {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            socket.set_read_timeout(Some(left)).ok()?;
            let Ok((n, _)) = socket.recv_from(&mut some) else { break };
            if let Some(ip) = address_in(&some[..n], name) {
                return Some(ip);
            }
        }
    }
    None
}

fn question(name: &str) -> Option<Vec<u8>> {
    let mut all = vec![0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for part in name.split('.') {
        all.push(u8::try_from(part.len()).ok().filter(|n| (1..64).contains(n))?);
        all.extend_from_slice(part.as_bytes());
    }
    all.extend_from_slice(&[0, 0, 1, 0x80, 1]); // an old address, and the answer only to us
    Some(all)
}

fn number(from: &[u8], at: usize) -> Option<usize> {
    Some(usize::from(*from.get(at)?) << 8 | usize::from(*from.get(at + 1)?))
}
/// The name that begins at `at`, and where it ends.
fn name_at(all: &[u8], mut at: usize) -> Option<(String, usize)> {
    let (mut name, mut end) = (String::new(), None);
    // Each step back counts too, so a name that leads to itself ends.
    for _ in 0..64 {
        let n = usize::from(*all.get(at)?);
        if n == 0 {
            return Some((name, end.unwrap_or(at + 1)));
        }
        if n >= 0xc0 {
            end = end.or(Some(at + 2));
            at = number(all, at)? & 0x3fff;
            continue;
        }
        if !name.is_empty() {
            name.push('.');
        }
        name += &String::from_utf8_lossy(all.get(at + 1..at + 1 + n)?).to_ascii_lowercase();
        at += 1 + n;
    }
    None
}
fn address_in(all: &[u8], wanted: &str) -> Option<IpAddr> {
    let mut at = 12;
    for _ in 0..number(all, 4)? {
        at = name_at(all, at)?.1 + 4;
    }
    for _ in 0..number(all, 6)? + number(all, 8)? + number(all, 10)? {
        let (name, end) = name_at(all, at)?;
        let (kind, length) = (number(all, end)?, number(all, end + 8)?);
        let data = all.get(end + 10..end + 10 + length)?;
        if kind == 1 && name == wanted {
            return <[u8; 4]>::try_from(data).ok().map(|ip| Ipv4Addr::from(ip).into());
        }
        at = end + 10 + length;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_a_device_says() {
        let mut says = question("nas.local").unwrap();
        assert_eq!(address_in(&says, "nas.local"), None);
        says[7] = 2;
        says.extend_from_slice(&[0xc0, 12, 0, 16, 0, 1, 0, 0, 0, 9, 0, 2, 1, b'x']); // a text first
        says.extend_from_slice(&[0xc0, 12, 0, 1, 0x80, 1, 0, 0, 0, 9, 0, 4, 192, 168, 1, 7]);
        assert_eq!(address_in(&says, "nas.local"), Some(Ipv4Addr::new(192, 168, 1, 7).into()));
        assert_eq!(address_in(&says, "other.local"), None);
        for n in 0..says.len() {
            address_in(&says[..n], "nas.local"); // half of it does no harm
        }
        // A name that leads to itself.
        assert_eq!(address_in(&[0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0xc0, 12], "x"), None);
    }
}

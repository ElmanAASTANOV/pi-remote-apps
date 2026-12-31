//! The servers that the internet test can use. The window shows them, and somebody chooses one or leaves it to the nearest.

use crate::Failure;
use serde_json::{Value, json};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// What to ask of a server, and how much it takes at once.
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Cloudflare,
    /// LibreSpeed, with the folder of its answers. Some of them refuse more than about 5 MB in one go.
    Libre(&'static str),
}
#[derive(Clone)]
pub struct Server {
    pub id: String,
    pub host: String,
    pub by: String,
    pub port: u16,
    pub safe: bool,
    pub kind: Kind,
}

/// Those that Cloudflare and others run for everybody. Firms and research networks, no private people. The first ones win if several are as near.
const ALL: [(&str, &str, &str, Kind); 12] = [
    ("cloudflare", "speed.cloudflare.com", "Cloudflare", Kind::Cloudflare),
    ("amsterdam", "ams.speedtest.clouvider.net", "Clouvider", Kind::Libre("/backend/")),
    ("belgrade", "speedtest1.sox.rs", "Serbian Open eXchange", Kind::Libre("/librespeed/backend/")),
    ("frankfurt", "fra.speedtest.clouvider.net", "Clouvider", Kind::Libre("/backend/")),
    ("london", "lon.speedtest.clouvider.net", "Clouvider", Kind::Libre("/backend/")),
    ("prague", "speedtest.cesnet.cz", "CESNET", Kind::Libre("/backend/")),
    ("rome", "st-be-rm2.infra.garr.it", "GARR", Kind::Libre("/")),
    ("atlanta", "atl.speedtest.clouvider.net", "Clouvider", Kind::Libre("/backend/")),
    ("chicago", "chispeed.sharktech.net", "Sharktech", Kind::Libre("/backend/")),
    ("losAngeles", "la.speedtest.clouvider.net", "Clouvider", Kind::Libre("/backend/")),
    ("newYork", "nyc.speedtest.clouvider.net", "Clouvider", Kind::Libre("/backend/")),
    ("tokyo", "librespeed.a573.net", "A573", Kind::Libre("/backend/")),
];
/// Two that are this close are the same to people. So the choice does not jump from test to test.
const ALIKE: f64 = 8.0;
const TO_FIND: Duration = Duration::from_millis(2500);
/// Who needs so much longer than the first one is not the nearest.
const TO_FOLLOW: Duration = Duration::from_millis(700);

/// The tests bring their own: `host:port`, or `host:port/` for one of LibreSpeed, with commas between them. Their names are 0, 1, 2...
fn all() -> Vec<Server> {
    let own = std::env::var("SPEED_TEST_SERVER").ok().filter(|o| !o.is_empty());
    let Some(own) = own else {
        return ALL.iter().map(|(id, host, by, kind)| Server { id: (*id).into(), host: (*host).into(), by: (*by).into(), port: 443, safe: true, kind: *kind }).collect();
    };
    let one = |(n, at): (usize, &str)| {
        let (at, kind) = at.strip_suffix('/').map_or((at, Kind::Cloudflare), |at| (at, Kind::Libre("/")));
        let (host, port) = at.rsplit_once(':')?;
        Some(Server { id: n.to_string(), host: host.into(), by: String::new(), port: port.parse().ok()?, safe: false, kind })
    };
    own.split(',').enumerate().filter_map(one).collect()
}

/// The one that the question names, or the first.
pub fn named(question: &Value) -> Result<Server, Failure> {
    let id = question["server"].as_str();
    all().into_iter().find(|s| id.is_none_or(|id| s.id == id)).ok_or_else(|| Failure::new("missing", "This server is not there any more. Choose another one"))
}
pub fn say() -> Value {
    all().iter().map(|s| json!({ "id": s.id, "host": s.host, "by": s.by })).collect()
}

/// Greets all of them at once and takes the one that answers first. Nothing is loaded for that.
pub fn nearest() -> Result<Value, Failure> {
    let (tell, hear) = mpsc::channel();
    let all = all();
    for server in all.clone() {
        let tell = tell.clone();
        // Nobody waits for those that are slow. When the program ends, they do too.
        std::thread::spawn(move || {
            let ms = server.find().and_then(|at| server.reach(&at)).map(|(_, to)| (server.quickest(to), to));
            let _ = tell.send((server, ms));
        });
    }
    drop(tell);
    let mut until = Instant::now() + TO_FIND;
    let (mut near, mut lost) = (Vec::new(), 0);
    while let Ok((server, ms)) = hear.recv_timeout(until.saturating_duration_since(Instant::now())) {
        match ms {
            Ok((ms, to)) if ms < f64::MAX => {
                near.push((server, ms, to));
                until = until.min(Instant::now() + TO_FOLLOW);
            }
            Err(Failure { kind: "missing", .. }) => lost += 1,
            _ => {}
        }
    }
    // All at once they are in each other's way, most of all on a small Pi. So the best few get another turn, one after the other,
    // and with them the first of the list, which is in most cities.
    near.sort_by(|a, b| a.1.total_cmp(&b.1));
    let some = near.into_iter().enumerate().filter(|(n, (server, ..))| *n < 4 || server.id == all[0].id);
    let near: Vec<_> = some.map(|(_, near)| near).map(|(server, _, to)| (server.quickest(to), server.id)).collect();
    let id = choose(&all.iter().filter_map(|s| near.iter().find(|n| n.1 == s.id)).collect::<Vec<_>>());
    id.map(|id| json!({ "id": id })).ok_or_else(|| if lost > 0 { Failure::new("missing", "The Pi has no internet at the moment") } else { Failure::other("None of the servers answered in time") })
}
/// They stand in the order of the list.
fn choose(near: &[&(f64, String)]) -> Option<String> {
    let best = near.iter().map(|n| n.0).min_by(f64::total_cmp)?;
    near.iter().find(|n| n.0 <= best + ALIKE).map(|n| n.1.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_nearest_and_does_not_jump() {
        let near = |all: &[(&str, f64)]| {
            let all: Vec<_> = all.iter().map(|(id, ms)| (*ms, (*id).to_string())).collect();
            choose(&all.iter().collect::<Vec<_>>())
        };
        assert_eq!(near(&[("a", 20.0), ("b", 18.0), ("c", 90.0)]).unwrap(), "a");
        assert_eq!(near(&[("a", 29.0), ("b", 18.0), ("c", 17.0)]).unwrap(), "b");
        assert_eq!(near(&[]), None);
    }

    #[test]
    fn each_server_has_a_name_of_its_own() {
        for (n, a) in ALL.iter().enumerate() {
            assert!(ALL[n + 1..].iter().all(|b| a.0 != b.0 && a.1 != b.1), "{}", a.0);
            assert!(!matches!(a.3, Kind::Libre(at) if !at.starts_with('/') || !at.ends_with('/')), "{}", a.0);
        }
    }
}

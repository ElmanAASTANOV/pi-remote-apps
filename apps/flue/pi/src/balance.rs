//! The addresses a route leads to: which one is next, which one is down.

use crate::settings::Balance;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::net::IpAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering::Relaxed};

/// One address. All routes that lead there share it, and it stays the same after a reload.
#[derive(Default)]
pub struct Target {
    pub address: String,
    pub down: AtomicBool,
    pub active: AtomicU32,
    pub requests: AtomicU64,
    /// Answers of 500 and above, and no answer at all.
    pub errors: AtomicU64,
    /// Time until the first byte of all answers together.
    pub millis: AtomicU64,
}

impl Target {
    pub fn new(address: &str) -> Self {
        Target { address: address.into(), ..Default::default() }
    }
}

/// Counts as one thing the target is busy with, until it is dropped.
pub struct Active(pub Arc<Target>);

impl Active {
    fn new(target: &Arc<Target>) -> Self {
        target.active.fetch_add(1, Relaxed);
        target.requests.fetch_add(1, Relaxed);
        Active(target.clone())
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Relaxed);
    }
}

pub struct Group {
    pub targets: Vec<Arc<Target>>,
    balance: Balance,
    turn: AtomicUsize,
}

impl Group {
    pub fn new(targets: Vec<Arc<Target>>, balance: Balance) -> Self {
        Group { targets, balance, turn: AtomicUsize::new(0) }
    }

    /// The next one for this visitor, without those in `tried`. One that is down gets its turn only if all are.
    pub fn pick(&self, visitor: IpAddr, tried: &[Arc<Target>]) -> Option<Active> {
        let left = |t: &&Arc<Target>| !tried.iter().any(|d| Arc::ptr_eq(d, t));
        let up: Vec<&Arc<Target>> = self.targets.iter().filter(left).filter(|t| !t.down.load(Relaxed)).collect();
        let among = if up.is_empty() { self.targets.iter().filter(left).collect() } else { up };
        if among.len() < 2 {
            return among.first().map(|t| Active::new(t));
        }
        let turn = self.turn.fetch_add(1, Relaxed);
        let next = match self.balance {
            Balance::Turns => among[turn % among.len()],
            Balance::Fewest => {
                let least = among.iter().map(|t| t.active.load(Relaxed)).min()?;
                let free: Vec<_> = among.into_iter().filter(|t| t.active.load(Relaxed) <= least).collect();
                *free.get(turn % free.len().max(1))?
            }
            // Each visitor has an order of all addresses. When one goes away, only its own visitors move.
            Balance::Visitor => among.into_iter().max_by_key(|t| {
                let mut hash = DefaultHasher::new();
                (visitor, &t.address).hash(&mut hash);
                hash.finish()
            })?,
        };
        Some(Active::new(next))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn group(balance: Balance) -> Group {
        Group::new(["a:1", "b:1", "c:1"].map(|a| Arc::new(Target::new(a))).into(), balance)
    }
    fn visitor(n: u8) -> IpAddr {
        [192, 168, 0, n].into()
    }
    fn name(g: &Group, n: u8) -> String {
        g.pick(visitor(n), &[]).unwrap().0.address.clone()
    }

    #[test]
    fn takes_turns_and_skips_what_is_down() {
        let g = group(Balance::Turns);
        assert_eq!([1, 1, 1, 1].map(|n| name(&g, n)), ["a:1", "b:1", "c:1", "a:1"]);
        g.targets[1].down.store(true, Relaxed);
        assert!((0..6).all(|n| name(&g, n) != "b:1"));
        g.targets.iter().for_each(|t| t.down.store(true, Relaxed));
        assert!(g.pick(visitor(1), &[]).is_some(), "trying is better than giving up");
        assert!(g.pick(visitor(1), &g.targets.clone()).is_none());
    }

    #[test]
    fn finds_the_one_with_the_least_to_do() {
        let g = group(Balance::Fewest);
        let mut busy: Vec<Active> = (0..3).map(|_| g.pick(visitor(1), &[]).unwrap()).collect();
        assert!(g.targets.iter().all(|t| t.active.load(Relaxed) == 1));
        let free = busy[1].0.address.clone();
        drop(busy.remove(1));
        assert_eq!(name(&g, 1), free);
    }

    #[test]
    fn a_visitor_stays_where_they_are() {
        let g = group(Balance::Visitor);
        let before: Vec<String> = (0..60).map(|n| name(&g, n)).collect();
        assert_eq!(before, (0..60).map(|n| name(&g, n)).collect::<Vec<_>>());
        assert!(["a:1", "b:1", "c:1"].iter().all(|a| before.iter().filter(|b| b == a).count() > 8), "{before:?}");
        g.targets[0].down.store(true, Relaxed);
        for (n, was) in before.iter().enumerate().filter(|(_, b)| *b != "a:1") {
            assert_eq!(name(&g, n as u8), *was);
        }
    }
}

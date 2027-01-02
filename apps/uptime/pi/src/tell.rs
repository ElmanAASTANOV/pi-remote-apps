//! Sends a message when something goes down or comes back: to ntfy, Discord, Slack, or any address that takes a POST.

use crate::web::{self, Ask, Url};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, PartialEq)]
pub enum Sort {
    Good,
    Bad,
    Report,
}
pub struct Message {
    pub to: String,
    pub text: String,
    pub sort: Sort,
}

pub enum Post {
    Message(Message),
    /// The addresses that are wanted from now on. What waits for another one is not.
    Places(BTreeSet<String>),
}

/// The way out may be what is broken, so it tries again for a while.
const AGAIN: [u64; 5] = [20, 60, 300, 1200, 3600];
const MOST_WAIT: usize = 50;

pub fn send(message: &Message) -> Result<(), String> {
    let url = Url::parse(&message.to)?;
    let is = |host: &str| url.host == host || url.host.ends_with(&format!(".{host}"));
    let json = |name: &str| serde_json::json!({ name: message.text }).to_string();
    let (kind, body) = if (is("discord.com") || is("discordapp.com")) && url.path.starts_with("/api/webhooks/") {
        ("application/json", json("content"))
    } else if url.host == "hooks.slack.com" || url.path.starts_with("/hooks/") {
        ("application/json", json("text"))
    } else {
        ("text/plain; charset=utf-8", message.text.clone())
    };
    // The last two are for ntfy. Others don't mind them.
    let headers = [("Content-Type", kind), ("Priority", if message.sort == Sort::Bad { "high" } else { "default" }), ("Tags", match message.sort { Sort::Good => "white_check_mark", Sort::Bad => "red_circle", Sort::Report => "bar_chart" })];
    let answer = web::ask(&url, &Ask { method: "POST", headers: &headers, body: body.as_bytes(), loose: false, most: 0, end: Instant::now() + Duration::from_secs(15) })?;
    if (200..300).contains(&answer.status) { Ok(()) } else { Err(format!("It answered with {}", answer.status)) }
}

/// What waits for one address.
struct Queue {
    waiting: VecDeque<Message>,
    next: Instant,
    tries: usize,
}
impl Queue {
    /// One after the other, so that nobody hears that it is up before they hear that it was down.
    fn send(&mut self) {
        // What is new shows that something changed, so it is worth a try before its time.
        let mut early = self.next > Instant::now();
        while let Some(message) = self.waiting.front() {
            match (send(message), AGAIN.get(self.tries)) {
                (Err(_), Some(_)) if early => return,
                (Err(_), Some(wait)) => {
                    (self.next, self.tries) = (Instant::now() + Duration::from_secs(*wait), self.tries + 1);
                    return;
                }
                (says, _) => {
                    if let Err(e) = says {
                        eprintln!("A message did not get out: {e}");
                    }
                    self.waiting.pop_front();
                    (self.next, self.tries, early) = (Instant::now(), 0, false);
                }
            }
        }
    }
}

/// Each address has a queue of its own, so that one that is broken does not hold up the others.
pub fn run(from: &Receiver<Post>) {
    let mut all: BTreeMap<String, Queue> = BTreeMap::new();
    loop {
        let soon = all.values().map(|q| q.next).min().map_or(Duration::from_secs(86_400), |next| next.saturating_duration_since(Instant::now()));
        let fresh = match from.recv_timeout(soon) {
            Ok(Post::Message(message)) => {
                let to = message.to.clone();
                let queue = all.entry(to.clone()).or_insert_with(|| Queue { waiting: VecDeque::new(), next: Instant::now(), tries: 0 });
                if queue.waiting.len() < MOST_WAIT {
                    queue.waiting.push_back(message);
                }
                Some(to)
            }
            Ok(Post::Places(places)) => {
                all.retain(|to, _| places.contains(to));
                continue;
            }
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        for (to, queue) in &mut all {
            if queue.next <= Instant::now() || fresh.as_ref() == Some(to) {
                queue.send();
            }
        }
        all.retain(|_, q| !q.waiting.is_empty());
    }
}

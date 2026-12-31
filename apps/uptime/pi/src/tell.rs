//! Sends a message when something goes down or comes back: to ntfy, Discord, Slack, or any address that takes a POST.

use crate::web::{self, Ask, Url};
use std::collections::VecDeque;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

pub struct Message {
    pub to: String,
    pub text: String,
    pub good: bool,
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
    let headers = [("Content-Type", kind), ("Priority", if message.good { "default" } else { "high" }), ("Tags", if message.good { "white_check_mark" } else { "red_circle" })];
    let answer = web::ask(&url, &Ask { method: "POST", headers: &headers, body: body.as_bytes(), loose: false, most: 0, end: Instant::now() + Duration::from_secs(15) })?;
    if (200..300).contains(&answer.status) { Ok(()) } else { Err(format!("It answered with {}", answer.status)) }
}

/// One after the other, so that nobody hears that it is up before they hear that it was down.
pub fn run(from: &Receiver<Message>) {
    let mut waiting: VecDeque<Message> = VecDeque::new();
    let (mut next, mut tries) = (Instant::now(), 0);
    loop {
        let soon = if waiting.is_empty() { Duration::from_secs(86_400) } else { next.saturating_duration_since(Instant::now()) };
        // What is new shows that something changed, so it is worth a try before its time.
        let mut fresh = match from.recv_timeout(soon) {
            Ok(message) => {
                waiting.retain(|m| m.to == message.to);
                if waiting.len() < MOST_WAIT {
                    waiting.push_back(message);
                }
                true
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        while let Some(message) = waiting.front() {
            if !fresh && next > Instant::now() {
                break;
            }
            match (send(message), AGAIN.get(tries)) {
                (Err(_), Some(_)) if fresh && next > Instant::now() => break,
                (Err(_), Some(wait)) => {
                    (next, tries) = (Instant::now() + Duration::from_secs(*wait), tries + 1);
                    break;
                }
                (says, _) => {
                    if let Err(e) = says {
                        eprintln!("A message did not get out: {e}");
                    }
                    waiting.pop_front();
                    (next, tries) = (Instant::now(), 0);
                }
            }
            fresh = false;
        }
    }
}

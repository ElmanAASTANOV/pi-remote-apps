//! The report: how the services did in a day, a week or a month, in the words of a message.

use crate::checks::{Check, Did, History};
use crate::said::Words;
use crate::watch::{day_of, long, start_of};
use serde::{Deserialize, Serialize};

/// By the clock on the wall. What is about a day goes out on the next one, when somebody may read it.
const HOUR: u64 = 8;
/// Discord takes 2000 letters, and ntfy makes a file of more than 4096 bytes.
const MOST: usize = 1800;

#[derive(Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Every {
    #[default]
    Never,
    Day,
    Week,
    Month,
}

/// Days since 1970: the first one, and the one after the last.
pub type Days = (u32, u32);

impl Every {
    /// The days of the last report that should have gone out by now.
    pub fn last(self, at: u64) -> Option<Days> {
        // Before that hour, the newest report is the one of the morning before.
        self.before(day_of(at.saturating_sub(HOUR * 3_600_000)))
    }
    /// The last whole day, week from Monday on, or month before this day.
    fn before(self, day: u32) -> Option<Days> {
        let first = |day: u32| day - (date(day).2 - 1);
        match self {
            // Nobody has set the clock yet.
            _ if day < 62 => None,
            Every::Never => None,
            Every::Day => Some((day - 1, day)),
            // The first day of 1970 was a Thursday.
            Every::Week => Some(day - (day + 3) % 7).map(|monday| (monday - 7, monday)),
            Every::Month => Some(first(day)).map(|end| (first(end - 1), end)),
        }
    }
    /// For somebody who does not want to wait: the time until now, as long as that of a report.
    pub fn until(self, at: u64) -> Days {
        let end = day_of(at) + 1;
        (end - match self { Every::Never | Every::Day => 1, Every::Week => 7, Every::Month => 30 }, end)
    }
}

/// Year, month and day of a day since 1970.
fn date(day: u32) -> (u32, u32, u32) {
    // It counts in years from March on, so that the day more comes last.
    let days = day + 719_468;
    let era = days / 146_097;
    let of_era = days % 146_097;
    let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let month = (5 * of_year + 2) / 153;
    let (month, day) = (if month < 10 { month + 3 } else { month - 9 }, of_year - (153 * month + 2) / 5 + 1);
    (era * 400 + year + u32::from(month <= 2), month, day)
}
fn say_date(words: &Words, day: u32) -> String {
    let (y, m, d) = date(day);
    if words.language == "en" { format!("{y}-{m:02}-{d:02}") } else { format!("{d:02}.{m:02}.{y}") }
}
fn speed(words: &Words, ms: u64) -> String {
    if ms < 1000 { format!("{ms} ms") } else { words.number(&format!("{:.1}", ms as f64 / 1000.0)) + " s" }
}

/// None if nobody asked any of them in this time.
pub fn write(words: &Words, all: &[(&Check, &History)], (from, end): Days, now: u64) -> Option<String> {
    let bounds = (start_of(from), start_of(end).min(now));
    let mut all: Vec<(&Check, Did)> = all.iter().map(|(c, h)| (*c, h.did((from, end), bounds))).map(|(c, did)| (c, Did { still: did.still && !c.paused, ..did })).collect();
    if all.iter().all(|(_, did)| did.all == 0) {
        return None;
    }
    // Those that need a look come first. The others stay in their order.
    all.sort_by_key(|(_, did)| std::cmp::Reverse((did.still, did.down)));
    let fell = all.iter().filter(|(_, did)| did.falls > 0).count();
    let n = |sentence, n: usize| words.say(sentence, &[("n", &n.to_string())]);
    let title = if end - from == 1 {
        words.say("Uptime report for {day}", &[("day", &say_date(words, from))])
    } else {
        words.say("Uptime report from {from} to {to}", &[("from", &say_date(words, from)), ("to", &say_date(words, end - 1))])
    };
    let mut text = title + "\n" + &match fell {
        0 => words.say("No service had an outage", &[]),
        1 => words.say("1 service had an outage", &[]),
        many => n("{n} services had an outage", many),
    } + "\n";
    for (i, (check, did)) in all.iter().enumerate() {
        let line = line(words, check, did);
        if text.chars().count() + line.chars().count() > MOST {
            text += &("\n".to_string() + &n("and {n} more", all.len() - i));
            break;
        }
        text += &line;
    }
    Some(text)
}

fn line(words: &Words, check: &Check, did: &Did) -> String {
    let mut parts = Vec::new();
    match did.part() {
        Some(part) => parts.push(words.percent(part)),
        None => parts.push(words.say("not asked", &[])),
    }
    let time = long(words, did.down);
    match did.falls {
        0 => {}
        1 => parts.push(words.say("1 outage ({long})", &[("long", &time)])),
        n => parts.push(words.say("{n} outages ({long} in total)", &[("n", &n.to_string()), ("long", &time)])),
    }
    if did.still {
        parts.push(words.say("still down", &[]));
    }
    if let Some(ms) = did.ms.checked_div(u64::from(did.right)) {
        parts.push(words.say("{speed} on average", &[("speed", &speed(words, ms))]));
        let [slow, very] = check.kind.levels().map(u64::from);
        if ms > slow {
            parts.push(words.say(if ms > very { "very slow" } else { "slow" }, &[]));
        }
    }
    let sign = if did.all == 0 { "➖" } else if did.still { "🔴" } else if did.falls > 0 { "⚠️" } else { "✅" };
    format!("\n{sign} {}: {}", check.name, parts.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checks::{Kind, Seen};

    #[test]
    fn knows_the_days() {
        for (day, is) in [(0, (1970, 1, 1)), (59, (1970, 3, 1)), (11_016, (2000, 2, 29)), (20_819, (2027, 1, 1)), (20_877, (2027, 2, 28)), (20_878, (2027, 3, 1)), (21_243, (2028, 2, 29))] {
            assert_eq!(date(day), is);
        }
        // 2027-01-02 is a Saturday.
        let today = 20_820;
        assert_eq!([Every::Never, Every::Day, Every::Week, Every::Month].map(|e| e.before(today)), [None, Some((20_819, 20_820)), Some((20_808, 20_815)), Some((20_788, 20_819))]);
        // On the day itself it is about the time that has just ended.
        assert_eq!((Every::Week.before(20_822), Every::Month.before(20_819)), (Some((20_815, 20_822)), Some((20_788, 20_819))));
        // Not before the morning.
        let at = |hour: u64| Every::Day.last(start_of(today) + hour * 3_600_000);
        assert_eq!((at(7), at(8)), (Some((20_818, 20_819)), Some((20_819, 20_820))));
        assert_eq!(Every::Week.until(start_of(today) + 1), (20_814, 20_821));
    }

    fn check(name: &str) -> Check {
        serde_json::from_value(serde_json::json!({ "name": name, "kind": Kind::Web, "target": "http://x", "every": 60 })).unwrap()
    }
    const MINUTE: u64 = 60_000;
    /// Asked each minute of these days. `down` says in which minutes since the first it was not there.
    fn history(days: Days, ms: u32, down: impl Fn(u64) -> bool) -> History {
        let mut h = History::default();
        for n in 0..u64::from(days.1 - days.0) * 1440 {
            let at = start_of(days.0) + n * MINUTE;
            h.add(at, day_of(at), 1, Seen { ms, why: down(n).then(|| "no".into()), ..Seen::default() });
        }
        h
    }

    #[test]
    fn says_how_all_did() {
        let days = (20_816, 20_820);
        let now = start_of(20_820) + 8 * 3_600_000;
        let (good, twice, still) = (history(days, 64, |_| false), history(days, 1234, |n| (10..30).contains(&n) || (1500..1540).contains(&n)), history(days, 2000, |n| n >= 4 * 1440 - 60));
        let names = ["Shop", "Photos", "Bell", "New"].map(check);
        let none = History::default();
        let all = [(&names[0], &good), (&names[1], &twice), (&names[2], &still), (&names[3], &none)];
        let text = write(&Words::of("en"), &all, days, now).unwrap();
        assert_eq!(text, "Uptime report from 2026-12-29 to 2027-01-01\n2 services had an outage\n\n🔴 Bell: 98.95%, 1 outage (60 minutes), still down, 2.0 s on average, very slow\n⚠️ Photos: 98.95%, 2 outages (60 minutes in total), 1.2 s on average, slow\n✅ Shop: 100%, 64 ms on average\n➖ New: not asked");
        // Only what was in that time counts.
        let text = write(&Words::of("de"), &all[..2], (20_817, 20_818), now).unwrap();
        assert_eq!(text, "Uptime-Bericht für den 30.12.2026\n1 Dienst war ausgefallen\n\n⚠️ Photos: 97,22\u{a0}%, 1 Ausfall (40 Minuten), im Schnitt 1,2 s, langsam\n✅ Shop: 100\u{a0}%, im Schnitt 64 ms");
        assert!(write(&Words::of("az"), &all, days, now).unwrap().contains("✅ Shop: 100%, orta hesabla 64 ms"));
        assert_eq!(write(&Words::of("en"), &all, (20_000, 20_001), now), None);
        // It started before that day, and ended after it.
        let over = history(days, 9, |n| (1000..4000).contains(&n));
        assert!(write(&Words::of("en"), &[(&names[0], &over)], (20_817, 20_818), now).unwrap().ends_with("⚠️ Shop: 0%, 1 outage (24 hours)"));
    }

    #[test]
    fn stays_short_enough() {
        let days = (20_819, 20_820);
        let good = history(days, 5, |_| false);
        let name = check(&"ə".repeat(60));
        let text = write(&Words::of("az"), &vec![(&name, &good); 50], days, start_of(20_820)).unwrap();
        assert!(text.chars().count() < 1900 && text.len() < 4000 && text.lines().last().unwrap().starts_with("və daha "), "{} {}", text.len(), text);
    }
}

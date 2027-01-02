//! The languages of messages and of the page for others. Everything else goes out in English, also what is kept and the logs.
//! The window translates that by itself, with the same table for the reasons.

use std::collections::BTreeMap;

/// Pi Remote has these besides English.
const OTHERS: [&str; 2] = ["de", "az"];
type Table = BTreeMap<String, BTreeMap<String, String>>;

pub fn knows(language: &str) -> bool {
    language == "en" || OTHERS.contains(&language)
}

/// The words of one language. It is read when somebody needs it, which is not often, and takes no memory after that.
pub struct Words {
    pub language: &'static str,
    all: Vec<(String, String)>,
}
impl Words {
    pub fn of(language: &str) -> Words {
        let Some(language) = OTHERS.into_iter().find(|l| *l == language) else { return Words { language: "en", all: Vec::new() } };
        let mut all: Vec<(String, String)> = [include_str!("../../window/texts/said.json"), include_str!("said.json")].into_iter().flat_map(|text| serde_json::from_str::<Table>(text).unwrap_or_default()).filter_map(|(en, mut others)| Some((en, others.remove(language)?))).collect();
        // The one with the most words of its own first.
        all.sort_by_key(|(en, _)| std::cmp::Reverse(parts(en).iter().filter(|p| !p.1).map(|p| p.0.len()).sum::<usize>()));
        Words { language, all }
    }

    /// A sentence with its values, each written as {name}.
    pub fn say(&self, sentence: &str, values: &[(&str, &str)]) -> String {
        let mine = self.all.iter().find(|(en, _)| en == sentence).map_or(sentence, |(_, mine)| mine);
        fill(mine, |name| values.iter().find(|(n, _)| *n == name).map(|(_, value)| (*value).to_string()))
    }

    /// 99.99 never turns into 100 by rounding.
    pub fn percent(&self, part: f64) -> String {
        let text = format!("{:.2}", (part * 10_000.0 + 1e-6).floor() / 100.0);
        self.number(text.trim_end_matches('0').trim_end_matches('.')) + if self.language == "de" { "\u{a0}%" } else { "%" }
    }
    /// With the sign for what comes after the whole that this language has.
    pub fn number(&self, text: &str) -> String {
        if self.language == "en" { text.into() } else { text.replace('.', ",") }
    }

    /// A reason that is finished already, such as "It answered with 502". What it does not know stays as it is.
    pub fn why(&self, text: &str) -> String {
        for (en, mine) in &self.all {
            if let Some(values) = values_in(en, text) {
                return fill(mine, |name| values.iter().find(|(n, _)| *n == name).map(|(_, value)| self.why(value)));
            }
        }
        if text.contains(". ") { text.split(". ").map(|part| self.why(part)).collect::<Vec<_>>().join(". ") } else { text.into() }
    }
}

/// Cuts "It answered with {status}" into its words and the names of its values, which are marked with true.
fn parts(text: &str) -> Vec<(&str, bool)> {
    let mut all = Vec::new();
    let mut rest = text;
    while let Some((words, more)) = rest.split_once('{') {
        let Some((name, after)) = more.split_once('}') else { break };
        all.push((words, false));
        all.push((name, true));
        rest = after;
    }
    all.push((rest, false));
    all
}
fn fill(text: &str, value: impl Fn(&str) -> Option<String>) -> String {
    parts(text).into_iter().map(|(part, named)| if named { value(part).unwrap_or_default() } else { part.into() }).collect()
}
/// The values of a finished sentence, if it is this one.
fn values_in<'a>(sentence: &'a str, text: &'a str) -> Option<Vec<(&'a str, &'a str)>> {
    let parts = parts(sentence);
    let mut rest = text.strip_prefix(parts[0].0)?;
    let mut all = Vec::new();
    for pair in parts[1..].chunks(2) {
        let [(name, _), (after, _)] = pair else { return None };
        let last = all.len() + 1 == parts.len() / 2;
        let at = if last { rest.strip_suffix(after)?.len() } else { rest.find(after)? };
        if at == 0 {
            return None;
        }
        all.push((*name, &rest[..at]));
        rest = &rest[at + after.len()..];
    }
    rest.is_empty().then_some(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_reasons_in_other_languages() {
        let [en, de, az] = ["en", "de", "az"].map(Words::of);
        for text in ["It answered with 502", "Nobody knows this one", "Status 5. What? "] {
            assert_eq!(en.why(text), text);
        }
        assert_eq!(de.why("It answered with 502"), "Es hat mit 502 geantwortet");
        assert_eq!(de.why("It answered with 502, not 200"), "Es hat mit 502 geantwortet, nicht mit 200");
        assert_eq!(az.why("It answered with 502, not 200"), "Cavab 200 yox, 502 oldu");
        assert_eq!(de.why("Receiving (port 25): Nobody knows the name a.example. Reading (ports 993 and 143): Nothing listens there"), "Empfangen (Port 25): Niemand kennt den Namen a.example. Lesen (Ports 993 und 143): Dort hört nichts");
        assert_eq!(de.why("Something new: 5"), "Something new: 5");
    }
    #[test]
    fn fills_in_values_as_they_are() {
        let name = "Nothing listens there {why}";
        assert_eq!(Words::of("de").say("{name} is down\n{why}", &[("name", name), ("why", "x")]), format!("{name} ist ausgefallen\nx"));
        assert_eq!(Words::of("xx").say("{name} is down\n{why}", &[("name", name), ("why", "x")]), format!("{name} is down\nx"));
    }
}

//! The small text file next to a movie, as Kodi and other tools write it: <movie><title>…</title><plot>…</plot></movie>

#[derive(Default, Debug, PartialEq, Clone)]
pub struct Nfo {
    pub title: Option<String>,
    pub year: Option<i32>,
    pub story: Option<String>,
    pub genres: Vec<String>,
    pub directors: Vec<String>,
    /// Movies that belong together, such as the three about the Dark Knight.
    pub series: Option<String>,
    /// Its place in the series, where the year alone doesn't tell.
    pub part: Option<i32>,
}

pub fn read(text: &str) -> Nfo {
    let first = |tag| all(text, tag).into_iter().next();
    // old files write <set>Alien</set>, newer ones <set><name>Alien</name></set>
    let set = raw(text, "set").into_iter().next().unwrap_or_default();
    let named = set.contains('<') && !set.starts_with("<![CDATA[");
    Nfo {
        title: first("title"),
        year: first("year").or_else(|| first("premiered")).and_then(|y| y.get(..4)?.parse().ok()),
        story: first("plot").or_else(|| first("outline")),
        genres: genres(&all(text, "genre")),
        directors: list(&all(text, "director"), &['/', ',', ';', '|']),
        series: if named { all(set, "name").into_iter().next() } else { Some(plain(set)).filter(|s| !s.is_empty()) },
        part: all(set, "part").first().and_then(|p| p.parse().ok()),
    }
}

/// "Drama / Crime" and "Drama, Crime" are two genres.
pub fn genres(raw: &[String]) -> Vec<String> { list(raw, &['/', ',', ';', '|']) }

fn list(raw: &[String], between: &[char]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for g in raw.iter().flat_map(|g| g.split(between)).map(str::trim).filter(|g| !g.is_empty()) {
        if !out.iter().any(|o| o.eq_ignore_ascii_case(g)) { out.push(g.to_string()) }
    }
    out
}

fn all(text: &str, tag: &str) -> Vec<String> { raw(text, tag).into_iter().map(plain).filter(|v| !v.is_empty()).collect() }

fn raw<'a>(text: &'a str, tag: &str) -> Vec<&'a str> {
    let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
    let mut rest = text;
    let mut out = Vec::new();
    while let Some(at) = rest.find(&open) {
        rest = &rest[at + open.len()..];
        // <plotline> is not <plot>, and <plot/> is empty
        if !rest.starts_with(['>', ' ']) { continue }
        let Some(start) = rest.find('>') else { break };
        if rest[..start].ends_with('/') { continue }
        let Some(end) = rest.find(&close) else { break };
        if start + 1 > end { continue }
        let value = rest[start + 1..end].trim();
        if !value.is_empty() { out.push(value) }
        rest = &rest[end..];
    }
    out
}

fn plain(s: &str) -> String {
    let s = s.strip_prefix("<![CDATA[").and_then(|s| s.strip_suffix("]]>")).unwrap_or(s);
    let s = s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'").replace("&#10;", "\n");
    s.replace("&amp;", "&").trim().to_string()
}

/// Writes `new` into the file. What Ulduz doesn't know (actors, ratings, …) and what didn't change stays as it was.
/// None means that the old file can't be understood.
pub fn write(old: Option<&str>, new: &Nfo) -> Option<String> {
    let Some(old) = old else { return Some(format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<movie>{}\n</movie>\n", tags(&Nfo::default(), new))) };
    let open = old.find("<movie")?;
    let start = open + old[open..].find('>')? + 1;
    let was = read(old);
    let (mut out, mut rest) = (String::from(&old[..start]) + &tags(&was, new), &old[start..]);
    let gone = |tag: &str| match tag {
        "title" => was.title != new.title,
        "year" => was.year != new.year,
        "plot" => was.story != new.story,
        "outline" => new.story.is_none(),
        "genre" => was.genres != new.genres,
        "director" => was.directors != new.directors,
        "set" => (&was.series, was.part) != (&new.series, new.part),
        _ => false,
    };
    loop {
        let at = rest.find('<')?;
        let here = &rest[at..];
        if here.starts_with("</movie") { return Some(out + rest) }
        let (tag, end) = if here.starts_with("<!--") { ("", here.find("-->")? + 3) } else {
            let head = here.find('>')?;
            let tag = here[1..head].split([' ', '/', '\n', '\t', '\r']).next()?;
            let close = format!("</{tag}>");
            (tag, if here[..head].ends_with('/') { head + 1 } else { here.find(&close)? + close.len() })
        };
        if !gone(tag) { out += &rest[..at + end] }
        rest = &rest[at + end..];
    }
}

/// The lines for everything that differs from `was`.
fn tags(was: &Nfo, new: &Nfo) -> String {
    let safe = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    let mut s = String::new();
    let mut line = |tag: &str, value: &str| s += &format!("\n  <{tag}>{value}</{tag}>");
    if let Some(t) = &new.title && was.title != new.title { line("title", &safe(t)) }
    if let Some(y) = new.year && was.year != new.year { line("year", &y.to_string()) }
    if was.genres != new.genres { for g in &new.genres { line("genre", &safe(g)) } }
    if was.directors != new.directors { for d in &new.directors { line("director", &safe(d)) } }
    if let Some(name) = &new.series && (&was.series, was.part) != (&new.series, new.part) {
        line("set", &format!("<name>{}</name>{}", safe(name), new.part.map_or(String::new(), |p| format!("<part>{p}</part>"))));
    }
    if let Some(t) = &new.story && was.story != new.story { line("plot", &safe(t)) }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_kodi_writes() {
        let n = read("<?xml version=\"1.0\"?><movie>\n<title>Tom &amp; Jerry</title><originaltitle>X</originaltitle><year>1965</year><plot>\n A cat.\n</plot><genre>Comedy / Animation</genre><genre clear=\"true\">comedy</genre><genre/></movie>");
        assert_eq!(n, Nfo { title: Some("Tom & Jerry".into()), year: Some(1965), story: Some("A cat.".into()), genres: vec!["Comedy".into(), "Animation".into()], ..Nfo::default() });
    }

    #[test]
    fn reads_series_and_directors() {
        let new = read("<movie><set tmdbcolid=\"263\"><name>The Dark Knight</name><overview>x</overview><part>2</part></set><director>Christopher Nolan</director></movie>");
        assert_eq!((new.series.as_deref(), new.part, new.directors), (Some("The Dark Knight"), Some(2), vec!["Christopher Nolan".to_string()]));
        assert_eq!(read("<movie><set>Alien &amp; co</set></movie>").series.as_deref(), Some("Alien & co"));
        for none in ["<movie><set/></movie>", "<movie><set></set></movie>", "<movie><set><name/></set></movie>", "<settings>x</settings>"] { assert_eq!(read(none).series, None, "{none}") }
    }

    #[test]
    fn what_it_writes_it_can_read() {
        let n = Nfo { title: Some("Tom & <b>Jerry</b>".into()), year: Some(1965), story: Some("Line one\nand &lt; two".into()), genres: vec!["Comedy".into()], directors: vec!["A".into(), "B".into()], series: Some("Cat & Mouse".into()), part: Some(3) };
        assert_eq!(read(&write(None, &n).unwrap()), n);
        assert_eq!(read(&write(None, &Nfo::default()).unwrap()), Nfo::default());
    }

    #[test]
    fn changes_only_what_is_new() {
        let old = "<?xml version=\"1.0\"?>\n<movie>\n  <!-- <title>no</title> -->\n  <title>Aliens</title>\n  <genre>Action / Horror</genre>\n  <rating/>\n  <set>Old</set>\n  <actor><name>Sigourney Weaver</name><role>Ripley</role></actor>\n</movie>\n<!-- end -->";
        let mut n = read(old);
        assert_eq!(write(Some(old), &n).unwrap(), old);
        // a comment is no title, but a simple reader can't know that: the real one is written anew
        (n.title, n.series, n.part) = (Some("Aliens!".into()), Some("Alien".into()), Some(2));
        let now = write(Some(old), &n).unwrap();
        for keeps in ["<genre>Action / Horror</genre>", "<rating/>", "<actor><name>Sigourney Weaver</name><role>Ripley</role></actor>", "<!-- end -->"] { assert!(now.contains(keeps), "{now}") }
        assert!(!now.contains("Old") && !now.contains("<title>Aliens</title>"), "{now}");
        assert_eq!(read(&now), n);
        for broken in ["", "<movie", "<movie><title>x</movie>", "<movie><title>x", "plain text"] { assert_eq!(write(Some(broken), &n), None, "{broken}") }
    }

    #[test]
    fn survives_broken_files() {
        for t in ["", "<title", "<title>", "<title>x", "</title><title>", "<title></title>", "<year>19</year>", "<year>ab</year>", "<year>é99</year>"] {
            let n = read(t);
            assert_eq!((n.title, n.year), (None, None), "{t}");
        }
    }
}

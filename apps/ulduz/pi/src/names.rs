//! Reads a title, a year and languages out of file names.

/// Words that only appear after the title.
const TAGS: &[&str] = &[
    "2160p", "1080p", "1080i", "720p", "576p", "480p", "4k", "uhd", "hdr", "hdr10", "bluray", "blu-ray", "bdrip", "brrip", "bdremux", "remux", "webrip", "web-dl", "webdl", "hdtv", "dvdrip", "x264",
    "x265", "h264", "h265", "hevc", "avc", "aac", "ac3", "dts", "10bit", "extended", "unrated", "remastered", "proper", "repack", "multi",
];

/// "The.Matrix.1999.1080p.BluRay" -> ("The Matrix", 1999)
pub fn title(stem: &str, this_year: i32) -> (String, Option<i32>) {
    // dots and underscores stand for spaces only when the name has no real ones
    let spaced: String = if stem.contains(' ') { stem.into() } else { stem.replace(['.', '_'], " ") };
    let words: Vec<&str> = spaced.split_whitespace().collect();
    let bare = |w: &str| w.trim_matches(|c: char| "()[]{},.-".contains(c)).to_lowercase();
    let wrapped = |w: &str| w.starts_with(['(', '[']);
    let year = |w: &str| bare(w).parse::<i32>().ok().filter(|y| bare(w).len() == 4 && (1880..=this_year + 1).contains(y));

    // the first word is never the year or a tag: "1917 (2019)", "Remastered"
    let tag = (1..words.len()).find(|&i| TAGS.contains(&bare(words[i]).as_str()));
    let end = tag.unwrap_or(words.len());
    let at = (1..end).rev().find(|&i| wrapped(words[i]) && year(words[i]).is_some()).or_else(|| (1..end).rev().find(|&i| year(words[i]).is_some()));
    let cut = at.unwrap_or(end);
    let name = words[..cut].join(" ");
    let name = name.trim_end_matches([' ', '-', '(', '[']).trim();
    (if name.is_empty() { stem.to_string() } else { name.to_string() }, at.and_then(|i| year(words[i])))
}

/// What stands between the movie's name and the ending: ".en.forced" -> ("en", true)
pub fn subtitle(middle: &str) -> (String, bool) {
    let mut lang = String::new();
    let mut forced = false;
    for part in middle.split(['.', '_', ' ']).filter(|p| !p.is_empty()) {
        let p = part.to_lowercase();
        if p == "forced" { forced = true } else if lang.is_empty() && (2..=8).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-') && !["sdh", "cc", "default"].contains(&p.as_str()) { lang = p }
    }
    (lang, forced)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles() {
        for (name, want, year) in [
            ("The.Matrix.1999.1080p.BluRay.x264", "The Matrix", Some(1999)),
            ("Sintel (2010)", "Sintel", Some(2010)),
            ("2001 A Space Odyssey (1968)", "2001 A Space Odyssey", Some(1968)),
            ("1917 (2019)", "1917", Some(2019)),
            ("1917", "1917", None),
            ("Blade Runner 2049", "Blade Runner 2049", None),
            ("Blade.Runner.2049.2017.2160p", "Blade Runner 2049", Some(2017)),
            ("Blade Runner 2049 (2017) [1080p]", "Blade Runner 2049", Some(2017)),
            ("Mr. Nobody", "Mr. Nobody", None),
            ("Wonder Woman 1984 (2020)", "Wonder Woman 1984", Some(2020)),
            ("my_holiday_film", "my holiday film", None),
            ("Movie 1080p", "Movie", None),
            ("Əli və Nino (2016)", "Əli və Nino", Some(2016)),
        ] {
            assert_eq!(title(name, 2026), (want.to_string(), year), "{name}");
        }
    }

    #[test]
    fn subtitles() {
        assert_eq!(subtitle(""), (String::new(), false));
        assert_eq!(subtitle(".en"), ("en".into(), false));
        assert_eq!(subtitle(".en.forced"), ("en".into(), true));
        assert_eq!(subtitle(".sdh.tr"), ("tr".into(), false));
    }
}

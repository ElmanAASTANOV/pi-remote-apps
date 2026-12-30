//! Websites that are just files in a folder.

use crate::body::{FilePart, Out, whole};
use crate::proxy::{accepts, say};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Method, Response, StatusCode};
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// A file that was found, opened by the helper thread.
struct Found {
    file: File,
    size: u64,
    changed: SystemTime,
    kind: &'static str,
    /// It lay there ready-made in a smaller form.
    coding: Option<&'static str>,
}

enum Look {
    File(Found),
    /// It is a folder, and its address lacks the / at the end.
    Folder,
    Nothing,
}

/// Looks for the page, without ever leaving the folder, not even through a link.
fn look(folder: &Path, path: &str, codings: &[(&'static str, &'static str)], single_page: bool) -> io::Result<Look> {
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    // Hidden files hold things like passwords and the history of the code.
    let hidden = parts.iter().enumerate().any(|(i, p)| p.starts_with('.') && !(i == 0 && *p == ".well-known"));
    let mut wanted: PathBuf = folder.to_path_buf();
    wanted.extend(&parts);
    let inside = |p: &Path| fs::canonicalize(p).ok().filter(|r| r.starts_with(folder));
    let mut real = if hidden { None } else { inside(&wanted) };
    if real.as_ref().is_some_and(|r| r.is_dir()) {
        if !path.ends_with('/') {
            return Ok(Look::Folder);
        }
        real = inside(&wanted.join("index.html"));
    }
    if real.is_none() && single_page && !hidden && parts.last().is_none_or(|p| !p.contains('.')) {
        real = inside(&folder.join("index.html"));
    }
    let Some(real) = real.filter(|r| r.is_file()) else { return Ok(Look::Nothing) };
    let kind = kind_of(&real);
    let small = codings.iter().find_map(|(coding, end)| {
        let mut name = real.clone().into_os_string();
        name.push(end);
        Some((inside(Path::new(&name)).filter(|r| r.is_file())?, *coding))
    });
    let (real, coding) = small.map_or((real, None), |(r, c)| (r, Some(c)));
    let file = File::open(real)?;
    let about = file.metadata()?;
    Ok(Look::File(Found { size: about.len(), changed: about.modified()?, file, kind, coding }))
}

fn kind_of(file: &Path) -> &'static str {
    let end = file.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match end.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "txt" | "md" | "log" => "text/plain; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        _ => "application/octet-stream",
    }
}

pub async fn answer(folder: &Path, single_page: bool, method: &Method, path: String, address: &str, asked: &HeaderMap) -> Response<Out> {
    if !matches!(*method, Method::GET | Method::HEAD) {
        let mut no = say(StatusCode::METHOD_NOT_ALLOWED, "This is a file, so it can only be read.");
        no.headers_mut().insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return no;
    }
    let codings: Vec<_> = [("br", ".br"), ("gzip", ".gz")].into_iter().filter(|(c, _)| accepts(asked, c)).collect();
    let place = folder.to_path_buf();
    let found = tokio::task::spawn_blocking(move || look(&place, &path, &codings, single_page)).await;
    let found = match found {
        Ok(Ok(Look::File(f))) => f,
        Ok(Ok(Look::Folder)) => {
            // Only the path, so that nobody can be sent to another site.
            let (path, rest) = address.split_once('?').map_or((address, String::new()), |(p, q)| (p, format!("?{q}")));
            let to = format!("/{}/{rest}", path.trim_matches('/'));
            let mut there = say(StatusCode::PERMANENT_REDIRECT, "This is a folder.");
            there.headers_mut().insert(header::LOCATION, HeaderValue::from_str(&to).unwrap_or(HeaderValue::from_static("/")));
            return there;
        }
        Ok(Err(e)) if e.kind() == io::ErrorKind::PermissionDenied => return say(StatusCode::FORBIDDEN, "Flue may not read this file."),
        Ok(Ok(Look::Nothing)) => return say(StatusCode::NOT_FOUND, "There is no such page here."),
        _ => return say(StatusCode::INTERNAL_SERVER_ERROR, "This file can't be read."),
    };
    respond(found, method, asked)
}

fn respond(found: Found, method: &Method, asked: &HeaderMap) -> Response<Out> {
    let since = found.changed.duration_since(UNIX_EPOCH).unwrap_or_default();
    let etag = format!("\"{:x}-{:x}{}\"", since.as_nanos(), found.size, found.coding.map_or("", |c| &c[..1]));
    let changed = UNIX_EPOCH + Duration::from_secs(since.as_secs());
    let mut answer = Response::new(whole(""));
    let h = answer.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(found.kind));
    h.insert(header::ETAG, HeaderValue::from_str(&etag).unwrap());
    h.insert(header::LAST_MODIFIED, HeaderValue::from_str(&httpdate::fmt_http_date(changed)).unwrap());
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    // Browsers ask each time whether it changed, which costs one short answer.
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    h.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
    if let Some(coding) = found.coding {
        h.insert(header::CONTENT_ENCODING, HeaderValue::from_static(coding));
    }
    let text = |name| asked.get(name).and_then(|v: &HeaderValue| v.to_str().ok());
    let date = |name| text(name).and_then(|t| httpdate::parse_http_date(t).ok());
    let same = if asked.contains_key(header::IF_NONE_MATCH) { crate::cache::has_it(asked, h) } else { date(header::IF_MODIFIED_SINCE).is_some_and(|d| d >= changed) };
    if same {
        *answer.status_mut() = StatusCode::NOT_MODIFIED;
        return answer;
    }
    let still = text(header::IF_RANGE).is_none_or(|t| t == etag || date(header::IF_RANGE) == Some(changed));
    let (at, size) = match text(header::RANGE).filter(|_| still && *method == Method::GET).map(|r| range(r, found.size)) {
        None | Some(Range::All) => (0, found.size),
        Some(Range::Part(at, size)) => {
            h.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes {at}-{}/{}", at + size - 1, found.size)).unwrap());
            *answer.status_mut() = StatusCode::PARTIAL_CONTENT;
            (at, size)
        }
        Some(Range::Outside) => {
            let mut no = say(StatusCode::RANGE_NOT_SATISFIABLE, "The file is shorter than that.");
            no.headers_mut().insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{}", found.size)).unwrap());
            return no;
        }
    };
    answer.headers_mut().insert(header::CONTENT_LENGTH, size.into());
    if *method != Method::HEAD {
        *answer.body_mut() = Box::pin(FilePart::new(found.file, at, size));
    }
    answer
}

#[derive(Debug, PartialEq)]
enum Range {
    /// Also for what we don't understand, which HTTP allows.
    All,
    Part(u64, u64),
    Outside,
}

fn range(text: &str, size: u64) -> Range {
    let Some((from, to)) = text.trim().strip_prefix("bytes=").filter(|r| !r.contains(',')).and_then(|r| r.split_once('-')) else { return Range::All };
    match (from.trim().parse::<u64>(), to.trim().parse::<u64>()) {
        (Ok(from), to) if to.is_ok() || text.trim().ends_with('-') => {
            let to = to.unwrap_or(u64::MAX);
            if to < from {
                Range::All
            } else if from >= size {
                Range::Outside
            } else {
                Range::Part(from, to.min(size - 1) - from + 1)
            }
        }
        (Err(_), Ok(last)) if from.trim().is_empty() => if last == 0 || size == 0 { Range::Outside } else { Range::Part(size - last.min(size), last.min(size)) },
        _ => Range::All,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_ranges() {
        assert_eq!(range("bytes=0-0", 10), Range::Part(0, 1));
        assert_eq!(range("bytes=4-", 10), Range::Part(4, 6));
        assert_eq!(range("bytes=4-99", 10), Range::Part(4, 6));
        assert_eq!(range("bytes=-3", 10), Range::Part(7, 3));
        assert_eq!(range("bytes=-30", 10), Range::Part(0, 10));
        assert_eq!(range("bytes=10-", 10), Range::Outside);
        assert_eq!(range("bytes=-0", 10), Range::Outside);
        for odd in ["bytes=1-2,4-5", "bytes=5-2", "lines=1-2", "bytes=x-2", "bytes=1-x", "bytes=-"] {
            assert_eq!(range(odd, 10), Range::All, "{odd}");
        }
    }

    #[test]
    fn never_leaves_the_folder() {
        let dir = std::env::temp_dir().join(format!("flue-files-{}", std::process::id()));
        fs::create_dir_all(dir.join("www/sub")).unwrap();
        for f in ["secret", "www/index.html", "www/.env", "www/a.txt", "www/a.txt.gz"] {
            fs::write(dir.join(f), f).unwrap();
        }
        std::os::unix::fs::symlink(dir.join("secret"), dir.join("www/link")).unwrap();
        let www = fs::canonicalize(dir.join("www")).unwrap();
        let kind = |path: &str, single| match look(&www, path, &[("gzip", ".gz")], single).unwrap() {
            Look::File(f) => format!("{} {}", f.kind.split(';').next().unwrap(), f.coding.unwrap_or("-")),
            Look::Folder => "folder".into(),
            Look::Nothing => "nothing".into(),
        };
        assert_eq!(kind("/", false), "text/html -");
        assert_eq!(kind("/a.txt", false), "text/plain gzip");
        assert_eq!(kind("/sub", false), "folder");
        for no in ["/link", "/.env", "/sub/", "/../secret", "/nothing"] {
            assert_eq!(kind(no, false), "nothing", "{no}");
        }
        assert_eq!(kind("/some/page", true), "text/html -");
        assert_eq!(kind("/some/picture.png", true), "nothing");
        assert_eq!(kind("/.env", true), "nothing");
        fs::remove_dir_all(dir).unwrap();
    }
}

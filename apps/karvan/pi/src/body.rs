//! The body of an answer: where it ends, and whether people can read it.

use crate::web::Head;
use std::io::{self, BufRead, ErrorKind, Read};

/// Gives only what belongs to the body. If it breaks off before its end, that is an error.
pub struct Body<R> {
    from: R,
    /// Of the body, or of the piece that is coming. None if it goes on until the server hangs up.
    left: Option<u64>,
    pieces: bool,
    done: bool,
}
impl<R: BufRead> Body<R> {
    pub fn new(from: R, head: &Head, method: &str) -> Self {
        let pieces = head.get("transfer-encoding").is_some_and(|t| t.to_ascii_lowercase().contains("chunked"));
        let left = if pieces { Some(0) } else { head.get("content-length").and_then(|n| n.parse().ok()) };
        let none = method == "HEAD" || head.status < 200 || matches!(head.status, 204 | 304) || (!pieces && left == Some(0));
        Body { from, left, pieces, done: none }
    }
    fn line(&mut self) -> io::Result<String> {
        let mut text = String::new();
        (&mut self.from).take(8 * 1024).read_line(&mut text)?;
        if text.ends_with('\n') { Ok(text) } else { Err(ErrorKind::UnexpectedEof.into()) }
    }
}
impl<R: BufRead> Read for Body<R> {
    fn read(&mut self, to: &mut [u8]) -> io::Result<usize> {
        if self.done || to.is_empty() {
            return Ok(0);
        }
        if self.pieces && self.left == Some(0) {
            let size = u64::from_str_radix(self.line()?.split(';').next().unwrap_or_default().trim(), 16).map_err(|_| ErrorKind::InvalidData)?;
            if size == 0 {
                while !self.line()?.trim().is_empty() {}
                self.done = true;
                return Ok(0);
            }
            self.left = Some(size);
        }
        let Some(left) = self.left else {
            // Many servers hang up on https without a word. It is the only end there is here.
            return match self.from.read(to) {
                Err(e) if e.kind() == ErrorKind::UnexpectedEof => Ok(0),
                n => n,
            };
        };
        let most = to.len().min(usize::try_from(left).unwrap_or(usize::MAX));
        let n = self.from.read(&mut to[..most])?;
        if n == 0 {
            return Err(ErrorKind::UnexpectedEof.into());
        }
        self.left = Some(left - n as u64);
        if left == n as u64 {
            if self.pieces { drop(self.line()?) } else { self.done = true }
        }
        Ok(n)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Text,
    Image,
    /// Nothing that can be shown.
    Other,
}
const IMAGES: [&str; 9] = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/avif", "image/bmp", "image/x-icon", "image/vnd.microsoft.icon"];
const TEXTS: [&str; 7] = ["json", "xml", "javascript", "urlencoded", "yaml", "graphql", "csv"];

/// The type alone, without what may come after it.
pub fn type_of(head: &Head) -> String {
    head.get("content-type").unwrap_or_default().split(';').next().unwrap_or_default().trim().to_ascii_lowercase()
}
/// Looks at what the server says it is, and at how it begins.
pub fn kind(head: &Head, begins: &[u8]) -> Kind {
    let is = type_of(head);
    if head.get("content-encoding").is_some_and(|e| !e.eq_ignore_ascii_case("identity")) {
        Kind::Other
    } else if IMAGES.contains(&is.as_str()) {
        Kind::Image
    } else if is.starts_with("text/") || TEXTS.iter().any(|t| is.contains(t)) {
        Kind::Text
    } else if ["image/", "audio/", "video/", "font/"].iter().any(|t| is.starts_with(t)) || begins.contains(&0) {
        Kind::Other
    } else {
        // Half a letter at the end is fine.
        match std::str::from_utf8(begins) {
            Err(e) if e.error_len().is_some() => Kind::Other,
            _ => Kind::Text,
        }
    }
}

pub fn text(head: &Head, mut bytes: Vec<u8>, cut: bool) -> String {
    let set = head.get("content-type").unwrap_or_default().to_ascii_lowercase();
    if ["iso-8859-1", "windows-1252", "latin1"].iter().any(|s| set.contains(s)) {
        return bytes.into_iter().map(char::from).collect();
    }
    if cut && let Err(e) = std::str::from_utf8(&bytes) && e.error_len().is_none() {
        bytes.truncate(e.valid_up_to());
    }
    String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

pub fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for three in bytes.chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - three.len()));
        for i in 0..4 {
            out.push(if i <= three.len() { char::from(LETTERS[(n >> (18 - 6 * i) & 63) as usize]) } else { '=' });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn head(status: u16, all: &[(&str, &str)]) -> Head {
        Head { status, headers: all.iter().map(|(n, v)| ((*n).into(), (*v).into())).collect() }
    }
    fn read(head: &Head, method: &str, from: &str) -> (String, bool) {
        let mut all = Vec::new();
        let whole = Body::new(from.as_bytes(), head, method).read_to_end(&mut all).is_ok();
        (String::from_utf8(all).unwrap(), whole)
    }

    #[test]
    fn knows_where_a_body_ends() {
        let long = |n| head(200, &[("content-length", n)]);
        let pieces = head(200, &[("Transfer-Encoding", "Chunked"), ("Content-Length", "3")]);
        let is = |text: &str, whole| (text.to_string(), whole);
        assert_eq!(read(&long("2"), "GET", "abc"), is("ab", true));
        assert_eq!(read(&long("5"), "GET", "abc"), is("abc", false));
        assert_eq!(read(&long("5"), "HEAD", ""), is("", true));
        assert_eq!(read(&head(204, &[]), "GET", "x"), is("", true));
        assert_eq!(read(&head(200, &[]), "GET", "until the end"), is("until the end", true));
        assert_eq!(read(&pieces, "GET", "4\r\nWiki\r\n5;x=y\r\npedia\r\n0\r\nA: b\r\n\r\nmore"), is("Wikipedia", true));
        assert_eq!(read(&pieces, "GET", "4\r\nWiki\r\n5\r\npe"), is("Wikipe", false));
        assert_eq!(read(&pieces, "GET", "4\r\nWiki\r\n"), is("Wiki", false));
        assert_eq!(read(&pieces, "GET", "ffffffffffffffff\r\nx"), is("x", false));
        assert_eq!(read(&pieces, "GET", "no\r\nx"), is("", false));
    }

    #[test]
    fn knows_what_people_can_read() {
        let of = |is: &str, begins: &[u8]| kind(&head(200, &[("Content-Type", is)]), begins);
        assert_eq!((of("application/problem+json", b"{}"), of("image/svg+xml", b"<svg"), of("image/tiff", b"II"), of("application/pdf", b"%PDF-1.7\n\xff\xff")), (Kind::Text, Kind::Image, Kind::Other, Kind::Other));
        assert_eq!((of("", "grün".as_bytes()), of("", b"\0\x01"), of("application/octet-stream", b"plain"), of("", b"gr\xc3")), (Kind::Text, Kind::Other, Kind::Text, Kind::Text));
        assert_eq!(kind(&head(200, &[("content-type", "text/html"), ("content-encoding", "gzip")]), b""), Kind::Other);
        let html = head(200, &[("content-type", "text/html; charset=ISO-8859-1")]);
        assert_eq!((text(&html, b"gr\xfcn".to_vec(), false), text(&head(200, &[]), b"gr\xc3".to_vec(), true)), ("grün".into(), "gr".into()));
    }

    #[test]
    fn writes_base64() {
        assert_eq!(["", "f", "fo", "foo", "foob"].map(|t| base64(t.as_bytes())), ["", "Zg==", "Zm8=", "Zm9v", "Zm9vYg=="]);
        assert_eq!(base64(&[255, 254, 253]), "//79");
    }
}

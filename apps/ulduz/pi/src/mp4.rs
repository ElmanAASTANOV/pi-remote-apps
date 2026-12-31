//! Reads what an MP4 file says about itself. It jumps from box to box, so a 10 GB movie costs a few small reads.
use std::{fs::File, io, os::unix::fs::FileExt};

#[derive(Default, Debug)]
pub struct Info {
    pub seconds: f64,
    pub width: u32,
    pub height: u32,
    /// As browsers want them: "avc1.64001f,mp4a.40.2"
    pub codecs: Vec<String>,
    /// Languages of the sound tracks.
    pub sound: Vec<String>,
    pub year: Option<i32>,
    pub genre: Option<String>,
    pub story: Option<String>,
    /// Where in the file its own cover is.
    pub cover: Option<(u64, u64)>,
}

pub enum Found { Movie(Box<Info>), /** The end is missing, so somebody is still copying it. */ Incomplete }

struct Part { kind: [u8; 4], start: u64, end: u64 }

struct Reader<'a> { file: &'a File, size: u64, reads: u32 }

const WORTH_OPENING: u64 = 1 << 20;

impl Reader<'_> {
    fn bytes(&mut self, at: u64, len: usize) -> io::Result<Vec<u8>> {
        self.reads += 1;
        // a healthy file needs a few hundred
        if self.reads > 20_000 { return Err(io::Error::other("too many boxes")) }
        let mut b = vec![0; len];
        self.file.read_exact_at(&mut b, at)?;
        Ok(b)
    }

    /// The box at `at`. Its end may lie behind `limit`; the caller decides what that means.
    fn part(&mut self, at: u64, limit: u64) -> io::Result<Option<Part>> {
        if at + 8 > limit { return Ok(None) }
        let h = self.bytes(at, 8)?;
        let kind = [h[4], h[5], h[6], h[7]];
        let (head, size) = match be32(&h, 0) as u64 {
            0 => (8, limit - at),
            1 if at + 16 <= limit => { let b = self.bytes(at + 8, 8)?; (16, u64::from_be_bytes(b.try_into().unwrap())) }
            n => (8, n),
        };
        if size < head { return Ok(None) }
        Ok(Some(Part { kind, start: at + head, end: at.saturating_add(size) }))
    }

    fn inside(&mut self, p: &Part) -> io::Result<Vec<Part>> {
        let (mut at, mut out) = (p.start, Vec::new());
        while let Some(c) = self.part(at, p.end)? {
            if c.end > p.end { break }
            at = c.end;
            out.push(c);
        }
        Ok(out)
    }

    fn body(&mut self, p: &Part, most: u64) -> io::Result<Vec<u8>> { self.bytes(p.start, (p.end - p.start).min(most) as usize) }
}

fn be16(b: &[u8], at: usize) -> u32 { b.get(at..at + 2).map_or(0, |b| u16::from_be_bytes([b[0], b[1]]) as u32) }
fn be32(b: &[u8], at: usize) -> u32 { b.get(at..at + 4).map_or(0, |b| u32::from_be_bytes([b[0], b[1], b[2], b[3]])) }
fn be64(b: &[u8], at: usize) -> u64 { (be32(b, at) as u64) << 32 | be32(b, at + 4) as u64 }

pub fn read(file: &File) -> io::Result<Found> {
    let size = file.metadata()?.len();
    let mut r = Reader { file, size, reads: 0 };
    let (mut at, mut moov, mut data) = (0, None, false);
    while let Some(p) = r.part(at, size)? {
        // junk behind a complete movie does no harm
        if p.end > r.size { if moov.is_some() && data { break } else { return Ok(Found::Incomplete) } }
        at = p.end;
        match &p.kind { b"moov" => moov = Some(p), b"mdat" => data = true, _ => {} }
    }
    let Some(moov) = moov.filter(|_| data) else { return Ok(Found::Incomplete) };
    let mut info = Info::default();
    for p in r.inside(&moov)? {
        match &p.kind {
            b"mvhd" => {
                let b = r.body(&p, 32)?;
                let (scale, long) = if b.first() == Some(&1) { (be32(&b, 20), be64(&b, 24)) } else { (be32(&b, 12), be32(&b, 16) as u64) };
                if scale > 0 { info.seconds = long as f64 / scale as f64 }
            }
            b"trak" => track(&mut r, &p, &mut info)?,
            b"udta" => for m in r.inside(&p)? { if &m.kind == b"meta" { tags(&mut r, m, &mut info)? } },
            _ => {}
        }
    }
    Ok(Found::Movie(Box::new(info)))
}

fn track(r: &mut Reader, trak: &Part, info: &mut Info) -> io::Result<()> {
    let (mut w, mut h, mut lang, mut kind, mut entry) = (0, 0, String::new(), [0; 4], Vec::new());
    for p in r.inside(trak)? {
        match &p.kind {
            b"tkhd" => {
                let b = r.body(&p, 96)?;
                let at = if b.first() == Some(&1) { 88 } else { 76 };
                (w, h) = (be32(&b, at) >> 16, be32(&b, at + 4) >> 16);
                // filmed upright: the matrix turns it by a quarter
                if be32(&b, at - 36) == 0 && be32(&b, at - 32) != 0 { (w, h) = (h, w) }
            }
            b"mdia" => for p in r.inside(&p)? {
                match &p.kind {
                    b"mdhd" => {
                        let b = r.body(&p, 36)?;
                        let l = be16(&b, if b.first() == Some(&1) { 32 } else { 20 });
                        lang = [10, 5, 0].map(|s| ((l >> s & 31) as u8 + 0x60) as char).iter().collect();
                    }
                    b"hdlr" => { let b = r.body(&p, 12)?; if b.len() == 12 { kind.copy_from_slice(&b[8..]) } }
                    b"minf" => for p in r.inside(&p)? { if &p.kind == b"stbl" { for p in r.inside(&p)? { if &p.kind == b"stsd" { entry = r.body(&p, 4096)? } } } },
                    _ => {}
                }
            },
            _ => {}
        }
    }
    // the first sample entry follows a version and a count
    let entry = entry.get(8..).unwrap_or_default();
    match &kind {
        b"vide" if info.width == 0 => {
            (info.width, info.height) = (w, h);
            info.codecs.insert(0, codec(entry));
        }
        b"soun" => {
            let c = codec(entry);
            if !info.codecs.contains(&c) { info.codecs.push(c) }
            if lang.bytes().all(|b| b.is_ascii_lowercase()) { info.sound.push(lang) } else { info.sound.push("und".into()) }
        }
        _ => {}
    }
    Ok(())
}

/// Looks for a box by its name. Sample entries have fields of many sizes in front of their boxes.
fn find<'a>(b: &'a [u8], name: &[u8; 4]) -> Option<&'a [u8]> { b.windows(4).position(|w| w == name).map(|i| &b[i + 4..]) }

fn codec(b: &[u8]) -> String {
    let name = b.get(4..8).unwrap_or_default();
    let plain = || String::from_utf8_lossy(name).trim().to_string();
    match name {
        b"avc1" | b"avc3" => match find(b, b"avcC") { Some(c) if c.len() > 3 => format!("{}.{:02x}{:02x}{:02x}", plain(), c[1], c[2], c[3]), _ => plain() },
        b"hvc1" | b"hev1" => match find(b, b"hvcC") {
            Some(c) if c.len() > 12 => {
                let space = ["", "A", "B", "C"][(c[1] >> 6) as usize];
                let tier = if c[1] & 32 != 0 { 'H' } else { 'L' };
                let mut s = format!("{}.{space}{}.{:x}.{tier}{}", plain(), c[1] & 31, be32(c, 2).reverse_bits(), c[12]);
                let last = c[6..12].iter().rposition(|x| *x != 0).map_or(0, |i| i + 1);
                for x in &c[6..6 + last] { s += &format!(".{x:x}") }
                s
            }
            _ => plain(),
        },
        b"av01" => match find(b, b"av1C") {
            Some(c) if c.len() > 2 => {
                let bits = match (c[2] >> 6 & 1, c[2] >> 5 & 1) { (0, _) => 8, (1, 0) => 10, _ => 12 };
                format!("av01.{}.{:02}{}.{bits:02}", c[1] >> 5, c[1] & 31, if c[2] >> 7 == 1 { 'H' } else { 'M' })
            }
            _ => plain(),
        },
        b"vp09" => match find(b, b"vpcC") { Some(c) if c.len() > 6 => format!("vp09.{:02}.{:02}.{:02}", c[4], c[5], c[6] >> 4), _ => plain() },
        b"mp4a" => match find(b, b"esds") {
            // the decoder config: tag 4, a length of 1 to 4 bytes, then the kind of sound; for AAC tag 5 holds the exact one
            Some(c) => {
                let skip = |mut i: usize| { while c.get(i).is_some_and(|x| x & 0x80 != 0) { i += 1 } i + 1 };
                let inner = skip(5) + 3;
                if c.get(inner) != Some(&4) { return "mp4a.40.2".into() }
                let at = skip(inner + 1);
                let kind = c.get(at).copied().unwrap_or(0x40);
                if kind != 0x40 { return format!("mp4a.{kind:02x}") }
                let exact = c.get(at + 13).filter(|x| **x == 5).and_then(|_| c.get(skip(at + 14))).map_or(2, |x| x >> 3);
                format!("mp4a.40.{}", if exact == 0 || exact == 31 { 2 } else { exact })
            }
            None => "mp4a.40.2".into(),
        },
        _ => plain(),
    }
}

fn tags(r: &mut Reader, mut meta: Part, info: &mut Info) -> io::Result<()> {
    // most files have four more bytes here, those from old QuickTime do not
    if meta.start + 8 <= meta.end && be32(&r.bytes(meta.start, 8)?, 4) != u32::from_be_bytes(*b"hdlr") { meta.start += 4 }
    for list in r.inside(&meta)? {
        if &list.kind != b"ilst" { continue }
        for tag in r.inside(&list)? {
            let Some(data) = r.inside(&tag)?.into_iter().find(|d| &d.kind == b"data" && d.end - d.start > 8) else { continue };
            let (start, len) = (data.start + 8, data.end - data.start - 8);
            if &tag.kind == b"covr" { info.cover.get_or_insert((start, len)); continue }
            if len > WORTH_OPENING || !matches!(&tag.kind, b"\xa9day" | b"\xa9gen" | b"desc" | b"ldes") { continue }
            let text = String::from_utf8_lossy(&r.bytes(start, len as usize)?).trim().to_string();
            if text.is_empty() { continue }
            match &tag.kind {
                b"\xa9day" => info.year = text.get(..4).and_then(|y| y.parse().ok()),
                b"\xa9gen" => info.genre = Some(text),
                b"ldes" => info.story = Some(text),
                _ => { info.story.get_or_insert(text); }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn boxed(kind: &[u8; 4], body: &[u8]) -> Vec<u8> { [&(body.len() as u32 + 8).to_be_bytes()[..], kind, body].concat() }
    fn on_disk(name: &str, b: &[u8]) -> File {
        let p = std::env::temp_dir().join(format!("ulduz-test-{}-{name}", std::process::id()));
        File::create(&p).unwrap().write_all(b).unwrap();
        let f = File::open(&p).unwrap();
        std::fs::remove_file(p).unwrap();
        f
    }
    fn sample() -> Vec<u8> {
        let mvhd = [&[0; 12][..], &1000u32.to_be_bytes(), &90_500u32.to_be_bytes()].concat();
        let mut tkhd = vec![0; 84];
        tkhd[40..44].copy_from_slice(&0x10000u32.to_be_bytes());
        tkhd[76..80].copy_from_slice(&(1280u32 << 16).to_be_bytes());
        tkhd[80..84].copy_from_slice(&(720u32 << 16).to_be_bytes());
        let stsd = [&[0; 8][..], &boxed(b"avc1", &[&[0; 78][..], &boxed(b"avcC", &[1, 0x64, 0, 0x1f, 0xff])].concat())].concat();
        let hdlr = [&[0; 8][..], b"vide"].concat();
        let mdia = [boxed(b"hdlr", &hdlr), boxed(b"minf", &boxed(b"stbl", &boxed(b"stsd", &stsd)))].concat();
        let trak = [boxed(b"tkhd", &tkhd), boxed(b"mdia", &mdia)].concat();
        let data = |b: &[u8]| boxed(b"data", &[&[0; 8][..], b].concat());
        let ilst = [boxed(b"\xa9gen", &data(b"Drama")), boxed(b"covr", &data(b"PICTURE"))].concat();
        let meta = [&[0; 4][..], &boxed(b"hdlr", &[0; 25]), &boxed(b"ilst", &ilst)].concat();
        let moov = [boxed(b"mvhd", &mvhd), boxed(b"trak", &trak), boxed(b"udta", &boxed(b"meta", &meta))].concat();
        [boxed(b"ftyp", b"isom0000"), boxed(b"moov", &moov), boxed(b"mdat", &[7; 5000])].concat()
    }

    #[test]
    fn reads_a_movie() {
        let bytes = sample();
        let Found::Movie(i) = read(&on_disk("whole", &bytes)).unwrap() else { panic!("complete file") };
        assert_eq!((i.seconds, i.width, i.height, i.codecs), (90.5, 1280, 720, vec!["avc1.64001f".to_string()]));
        assert_eq!(i.genre.as_deref(), Some("Drama"));
        let (at, len) = i.cover.unwrap();
        assert_eq!(&bytes[at as usize..(at + len) as usize], b"PICTURE");
    }

    #[test]
    fn a_half_copied_file_is_incomplete_and_never_panics() {
        let whole = sample();
        for cut in (0..whole.len()).step_by(7) {
            if let Ok(Found::Movie(_)) = read(&on_disk("cut", &whole[..cut])) { panic!("cut at {cut} looks complete") }
        }
    }

    #[test]
    fn damaged_files_never_panic() {
        let whole = sample();
        for at in 0..whole.len().min(900) {
            for v in [0, 1, 0x7f, 0xff] {
                let mut b = whole.clone();
                b[at] = v;
                let _ = read(&on_disk("damaged", &b));
            }
        }
    }
}

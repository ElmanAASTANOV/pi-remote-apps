//! Packs without making anything smaller: most large files are packed already,
//! and this way the size is known before the download starts.

use std::{
    collections::HashSet,
    io::{self, Read, Write},
    path::PathBuf,
};


const DAY: i64 = 86_400;
const BIG: u64 = 0xffff_ffff;
/// Names are UTF-8, and the check sum comes after the content
const FLAGS: u16 = 0x0808;

/// Year, month and day of a number of days since 1970
/// <https://howardhinnant.github.io/date_algorithms.html>
pub fn to_date(days: i64) -> (i64, i64, i64) {
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let part = (5 * day_of_year + 2) / 153;
    let month = if part < 10 { part + 3 } else { part - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    (year, month, day_of_year - (153 * part + 2) / 5 + 1)
}

pub struct Entry {
    /// Seconds since 1970
    pub changed_at: i64,
    /// Left out for a folder
    pub content: Option<PathBuf>,
    /// Like Work/report.pdf, or Work/ for a folder
    pub name: String,
    pub size: u64,
}

impl Entry {
    fn is_big(&self) -> bool {
        self.size >= BIG
    }

    fn version(&self, is_far: bool) -> u16 {
        if self.is_big() || is_far { 45 } else { 20 }
    }

    /// Day and time the way MS-DOS wrote them, and exactly for newer programs
    fn moments(&self) -> ([u8; 4], [u8; 9]) {
        let (year, month, day) = to_date(self.changed_at.div_euclid(DAY));
        let rest = self.changed_at.rem_euclid(DAY);
        let date = ((year.clamp(1980, 2107) - 1980) << 9) | (month << 5) | day;
        let clock = ((rest / 3600) << 11)
            | ((rest / 60 % 60) << 5)
            | (rest / 2 % 30);
        let mut old = [0; 4];
        old[..2].copy_from_slice(&(clock as u16).to_le_bytes());
        old[2..].copy_from_slice(&(date as u16).to_le_bytes());

        let mut exact = [0x55, 0x54, 5, 0, 1, 0, 0, 0, 0];
        let seconds = i32::try_from(self.changed_at).unwrap_or(0);
        exact[5..].copy_from_slice(&seconds.to_le_bytes());
        (old, exact)
    }

    fn header_size(&self) -> u64 {
        30 + self.name.len() as u64 + 9 + if self.is_big() { 20 } else { 0 }
    }

    fn trailer_size(&self) -> u64 {
        match (self.content.is_some(), self.is_big()) {
            (false, _) => 0,
            (true, false) => 16,
            (true, true) => 24,
        }
    }

    fn write_header(&self, out: &mut impl Write) -> io::Result<()> {
        let (old, exact) = self.moments();
        let flags = if self.content.is_some() {
            FLAGS
        } else {
            0x0800
        };
        out.write_all(b"PK\x03\x04")?;
        out.write_all(&self.version(false).to_le_bytes())?;
        out.write_all(&flags.to_le_bytes())?;
        out.write_all(&[0; 2])?;
        out.write_all(&old)?;
        out.write_all(&[0; 4])?;
        let size = if self.is_big() { BIG as u32 } else { 0 };
        out.write_all(&size.to_le_bytes())?;
        out.write_all(&size.to_le_bytes())?;
        out.write_all(&(self.name.len() as u16).to_le_bytes())?;
        out.write_all(&(if self.is_big() { 29_u16 } else { 9 }).to_le_bytes())?;
        out.write_all(self.name.as_bytes())?;
        out.write_all(&exact)?;
        if self.is_big() {
            out.write_all(&[1, 0, 16, 0])?;
            out.write_all(&self.size.to_le_bytes())?;
            out.write_all(&self.size.to_le_bytes())?;
        }
        Ok(())
    }

    fn write_trailer(&self, sum: u32, out: &mut impl Write) -> io::Result<()> {
        out.write_all(b"PK\x07\x08")?;
        out.write_all(&sum.to_le_bytes())?;
        for _ in 0..2 {
            match self.is_big() {
                true => out.write_all(&self.size.to_le_bytes())?,
                false => out.write_all(&(self.size as u32).to_le_bytes())?,
            }
        }
        Ok(())
    }

    fn index_size(&self, start: u64) -> u64 {
        46 + self.name.len() as u64 + 9 + self.far_fields(start).len() as u64
    }

    /// Numbers that do not fit into the old fields
    fn far_fields(&self, start: u64) -> Vec<u8> {
        let mut numbers = Vec::new();
        if self.is_big() {
            numbers.extend([self.size, self.size]);
        }
        if start >= BIG {
            numbers.push(start);
        }
        if numbers.is_empty() {
            return Vec::new();
        }
        let mut fields = vec![1, 0, numbers.len() as u8 * 8, 0];
        fields.extend(numbers.iter().flat_map(|number| number.to_le_bytes()));
        fields
    }

    fn write_index(&self, start: u64, sum: u32, out: &mut impl Write) -> io::Result<()> {
        let (old, exact) = self.moments();
        let far = self.far_fields(start);
        let is_folder = self.content.is_none();
        let size = self.size.min(BIG) as u32;
        // Unix rights, and the mark for a folder on Windows
        let rights: u32 = if is_folder {
            0o40755 << 16 | 0x10
        } else {
            0o100_644 << 16
        };
        out.write_all(b"PK\x01\x02")?;
        out.write_all(&(3_u16 << 8 | self.version(start >= BIG)).to_le_bytes())?;
        out.write_all(&self.version(start >= BIG).to_le_bytes())?;
        out.write_all(&(if is_folder { 0x0800 } else { FLAGS }).to_le_bytes())?;
        out.write_all(&[0; 2])?;
        out.write_all(&old)?;
        out.write_all(&sum.to_le_bytes())?;
        out.write_all(&size.to_le_bytes())?;
        out.write_all(&size.to_le_bytes())?;
        out.write_all(&(self.name.len() as u16).to_le_bytes())?;
        out.write_all(&(9 + far.len() as u16).to_le_bytes())?;
        out.write_all(&[0; 6])?;
        out.write_all(&rights.to_le_bytes())?;
        out.write_all(&(start.min(BIG) as u32).to_le_bytes())?;
        out.write_all(self.name.as_bytes())?;
        out.write_all(&exact)?;
        out.write_all(&far)
    }
}

/// The size of the whole zip
pub fn size_of(entries: &[Entry]) -> u64 {
    let mut start = 0;
    let mut index = 0;
    for entry in entries {
        index += entry.index_size(start);
        start += entry.header_size() + entry.size + entry.trailer_size();
    }
    let is_far = needs_far_end(entries.len(), start, index);
    start + index + 22 + if is_far { 76 } else { 0 }
}

fn needs_far_end(count: usize, start: u64, size: u64) -> bool {
    count >= 0xffff || start >= BIG || size >= BIG
}

/// Opens one file at a time
pub fn write(entries: &[Entry], out: &mut impl Write) -> io::Result<()> {
    let mut buffer = vec![0; 64 * 1024];
    let mut start = 0;
    let mut places = Vec::with_capacity(entries.len());
    for entry in entries {
        entry.write_header(out)?;
        let mut sum = crc32fast::Hasher::new();
        if let Some(path) = &entry.content {
            let mut content = crate::http::open(path).map_err(|e| io::Error::other(e.2))?.0.take(entry.size);
            let mut left = entry.size;
            while left > 0 {
                let count = content.read(&mut buffer)?;
                if count == 0 {
                    return Err(io::ErrorKind::UnexpectedEof.into());
                }
                sum.update(&buffer[..count]);
                out.write_all(&buffer[..count])?;
                left -= count as u64;
            }
        }
        let sum = sum.finalize();
        if entry.content.is_some() {
            entry.write_trailer(sum, out)?;
        }
        places.push((start, sum));
        start += entry.header_size() + entry.size + entry.trailer_size();
    }

    let mut size = 0;
    for (entry, (place, sum)) in entries.iter().zip(places) {
        entry.write_index(place, sum, out)?;
        size += entry.index_size(place);
    }
    write_end(entries.len() as u64, start, size, out)
}

fn write_end(count: u64, start: u64, size: u64, out: &mut impl Write) -> io::Result<()> {
    if needs_far_end(count as usize, start, size) {
        out.write_all(b"PK\x06\x06")?;
        out.write_all(&44_u64.to_le_bytes())?;
        out.write_all(&[45, 3, 45, 0])?;
        out.write_all(&[0; 8])?;
        for number in [count, count, size, start] {
            out.write_all(&number.to_le_bytes())?;
        }
        out.write_all(b"PK\x06\x07")?;
        out.write_all(&[0; 4])?;
        out.write_all(&(start + size).to_le_bytes())?;
        out.write_all(&1_u32.to_le_bytes())?;
    }
    let few = (count.min(0xffff) as u16).to_le_bytes();
    out.write_all(b"PK\x05\x06")?;
    out.write_all(&[0; 4])?;
    out.write_all(&few)?;
    out.write_all(&few)?;
    out.write_all(&(size.min(BIG) as u32).to_le_bytes())?;
    out.write_all(&(start.min(BIG) as u32).to_le_bytes())?;
    out.write_all(&[0; 2])
}

/// Names that every computer can unpack. Two files never get the same one.
pub fn unique_name(folder: &str, name: &str, taken: &mut HashSet<String>) -> String {
    let clean: String = name
        .chars()
        .map(|sign| {
            if sign < ' ' || "<>:\"/\\|?*".contains(sign) {
                '_'
            } else {
                sign
            }
        })
        .collect();
    let clean = clean.trim();
    let safe = if clean.chars().all(|sign| sign == '.') {
        "_"
    } else {
        clean
    };
    let (base, ending) = match safe.rfind('.') {
        Some(dot) if dot > 0 => safe.split_at(dot),
        _ => (safe, ""),
    };
    // Windows and macOS do not tell small letters from capitals
    let mut path = format!("{folder}{safe}");
    let mut count = 2;
    while !taken.insert(path.to_lowercase()) {
        path = format!("{folder}{base} ({count}){ending}");
        count += 1;
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_size_before() {
        let path = std::env::temp_dir().join(format!("bulud-zip-{}", std::process::id()));
        std::fs::write(&path, "hello").unwrap();
        let entries = [
            Entry {
                changed_at: 0,
                content: None,
                name: "Work/".into(),
                size: 0,
            },
            Entry {
                changed_at: 1_798_800_000,
                content: Some(path.clone()),
                name: "Work/ş.txt".into(),
                size: 5,
            },
        ];
        let mut bytes = Vec::new();
        write(&entries, &mut bytes).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(bytes.len() as u64, size_of(&entries));
    }

    #[test]
    fn gives_each_file_its_own_name() {
        let taken = &mut HashSet::new();
        assert_eq!(unique_name("", "a.txt", taken), "a.txt");
        assert_eq!(unique_name("", "A.txt", taken), "A (2).txt");
        assert_eq!(unique_name("", "a.txt", taken), "a (3).txt");
        assert_eq!(unique_name("b/", "a/b", taken), "b/a_b");
        assert_eq!(unique_name("", "..", taken), "_");
        assert_eq!(unique_name("", ".env", taken), ".env");
        assert_eq!(unique_name("", ".env", taken), ".env (2)");
    }
}

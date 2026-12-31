//! All rows as CSV, as RFC 4180 describes it: a table with its filters and its order, or the answer to a query.
//!
//! A table in its own order goes out a little at a time, so an app that writes meanwhile costs only the last little bit. All
//! else has to be read in one go.

use crate::query;
use crate::reading::{Failure, Place, Trouble};
use crate::tables::{self, Needle, Table, quote};
use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{Row, params_from_iter};
use serde::Deserialize;
use std::cell::RefCell;
use std::io::Write;
use std::time::{Duration, Instant};

/// A large table on a slow card takes its time.
const LONGEST: Duration = Duration::from_secs(20 * 60);
/// How much is read before it goes out, and for how long.
const PIECE: usize = 512 * 1024;
const SLICE: Duration = Duration::from_millis(250);

#[derive(Deserialize)]
#[serde(untagged)]
pub enum Wish {
    Query { sql: String },
    Table(tables::Wish),
}

fn text(to: &mut Vec<u8>, text: &[u8]) {
    // Nothing between two commas is null. So an empty text needs its quotes.
    let plain = !text.is_empty() && !text.iter().any(|b| matches!(b, b'"' | b',' | b'\n' | b'\r')) && text[0] != b' ' && text[text.len() - 1] != b' ';
    if plain {
        return to.extend_from_slice(text);
    }
    to.push(b'"');
    for b in text {
        if *b == b'"' {
            to.push(b'"');
        }
        to.push(*b);
    }
    to.push(b'"');
}

fn value(to: &mut Vec<u8>, value: ValueRef) {
    match value {
        ValueRef::Null => {}
        ValueRef::Integer(n) => to.extend_from_slice(n.to_string().as_bytes()),
        ValueRef::Real(n) => to.extend_from_slice(format!("{n:?}").as_bytes()),
        ValueRef::Text(t) => text(to, t),
        ValueRef::Blob(b) => b.iter().for_each(|b| to.extend_from_slice(format!("{b:02x}").as_bytes())),
    }
}

fn line<'a>(to: &mut Vec<u8>, names: impl Iterator<Item = &'a str>) {
    for (i, name) in names.enumerate() {
        if i > 0 {
            to.push(b',');
        }
        text(to, name.as_bytes());
    }
    to.extend_from_slice(b"\r\n");
}

fn row(to: &mut Vec<u8>, row: &Row, from: usize, count: usize) -> rusqlite::Result<()> {
    for i in 0..count {
        if i > 0 {
            to.push(b',');
        }
        value(to, row.get_ref(from + i)?);
    }
    to.extend_from_slice(b"\r\n");
    Ok(())
}

fn gone(e: std::io::Error) -> Failure {
    Failure::new("stopped", format!("Nobody takes the rows any more: {e}"))
}

pub fn run(place: &Place, wish: &Wish, out: &mut impl Write) -> Result<(), Failure> {
    place.clock.give(LONGEST);
    if let Wish::Table(wish) = wish {
        let numbered = place.read(|c| {
            let table = Table::read(c, &wish.table)?;
            table.fits(wish)?;
            Ok(table.number.is_some())
        })?;
        if numbered && wish.sort.is_none() {
            return pieces(place, wish, out);
        }
    }
    let out = RefCell::new(out);
    place.read_once(|c| {
        let mut to = Vec::new();
        let send = |to: &mut Vec<u8>, least: usize| {
            if to.len() > least {
                out.borrow_mut().write_all(to).map_err(gone)?;
                to.clear();
            }
            Ok::<_, Trouble>(())
        };
        let (mut ask, given) = match wish {
            Wish::Query { sql } => (query::ready(c, sql)?, Vec::new()),
            Wish::Table(wish) => {
                let table = Table::read(c, &wish.table)?;
                let (only, given) = table.only(c, wish)?;
                let order = wish.sort.as_ref().map_or(String::new(), |s| format!("ORDER BY {} {}", quote(s), if wish.down { "DESC" } else { "ASC" }));
                let name = quote(&table.name);
                if let Some(number) = table.number {
                    // Sorting only the numbers of the rows needs little memory. Then each row is read by its number.
                    line(&mut to, table.columns.iter().map(|c| c.name.as_str()));
                    let mut keys = c.prepare(&format!("SELECT {number} FROM {name} {only} {order}, {number}"))?;
                    let mut one = c.prepare(&format!("SELECT {} FROM {name} WHERE {number} = ?", names(&table)))?;
                    let mut keys = keys.query(params_from_iter(given))?;
                    while let Some(key) = keys.next()? {
                        one.query_row([key.get::<_, i64>(0)?], |r| row(&mut to, r, 0, table.columns.len()))?;
                        send(&mut to, PIECE / 8)?;
                    }
                    return send(&mut to, 0);
                }
                (c.prepare(&format!("SELECT {} FROM {name} {only} {order}", names(&table)))?, given)
            }
        };
        line(&mut to, ask.column_names());
        let count = ask.column_count();
        let mut rows = ask.query(params_from_iter(given)).map_err(query::in_words)?;
        while let Some(r) = rows.next().map_err(query::in_words)? {
            row(&mut to, r, 0, count)?;
            send(&mut to, PIECE / 8)?;
        }
        send(&mut to, 0)
    })
}

fn names(table: &Table) -> String {
    table.columns.iter().map(|c| quote(&c.name)).collect::<Vec<_>>().join(", ")
}

fn pieces(place: &Place, wish: &tables::Wish, out: &mut impl Write) -> Result<(), Failure> {
    let needle = Needle::new(&wish.search);
    let (sign, way) = if wish.down { ("<", "DESC") } else { (">", "ASC") };
    let mut at: Option<i64> = None;
    loop {
        let (piece, last, over) = place.read(|c| {
            let table = Table::read(c, &wish.table)?;
            let number = table.number.ok_or_else(|| Failure::new("missing", "This table is not there any more"))?;
            let (fits, mut given) = table.filter(c, wish)?.unwrap_or(("1".into(), Vec::new()));
            let begin = at.map_or(String::new(), |_| format!("WHERE {number} {sign} ?"));
            given.extend(at.map(Sql::Integer));
            let mut to = Vec::new();
            if at.is_none() {
                line(&mut to, table.columns.iter().map(|c| c.name.as_str()));
            }
            let mut ask = c.prepare(&format!("SELECT {number}, {fits}, {} FROM {} {begin} ORDER BY {number} {way}", names(&table), quote(&table.name)))?;
            let mut rows = ask.query(params_from_iter(given))?;
            let end = Instant::now() + SLICE;
            let mut last = at;
            while let Some(r) = rows.next()? {
                last = Some(r.get(0)?);
                let count = table.columns.len();
                if r.get::<_, Option<bool>>(1)? == Some(true) && (wish.search.is_empty() || (0..count).any(|i| r.get_ref(i + 2).is_ok_and(|v| needle.is_in(v)))) {
                    row(&mut to, r, 2, count)?;
                }
                if to.len() > PIECE || Instant::now() > end {
                    return Ok((to, last, false));
                }
            }
            Ok((to, last, true))
        })?;
        out.write_all(&piece).map_err(gone)?;
        if over {
            return out.flush().map_err(gone);
        }
        at = last;
    }
}

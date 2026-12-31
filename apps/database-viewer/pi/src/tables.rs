//! What there is in a database: its tables, their rows a page at a time, and one cell in full.
//!
//! A table normally has a number for each row. We first find the numbers of the rows for a page and then read only these. So
//! sorting never holds whole rows in memory, and the next page begins where the last one ended. Views and a few tables have
//! no such number. There we skip as many rows as came before.

use crate::reading::{Failure, Place, Trouble};
use rusqlite::functions::FunctionFlags;
use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{Connection, OptionalExtension, Row, params_from_iter};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

/// Rows in one answer, and how many somebody may ask for.
pub const PAGE: usize = 20;
pub const MOST: usize = 1000;
/// An answer ends after about so many bytes, however few rows these are.
pub const FULL: usize = 800_000;
/// Columns that are shown. SQLite allows 2000.
pub const WIDE: usize = 200;
/// Letters of a text in a row, and of one that is shown in full.
pub const SHORT: usize = 300;
pub const LONG: usize = 200_000;
/// A text with more bytes gets into no row, not even its beginning.
const HEAVY: usize = 1024 * 1024;
/// How far one can go where rows have no number. Sorting keeps so many in memory.
pub const FAR: u64 = 20_000;
/// Counting all tables may take this long together. The others can be asked one by one.
const COUNTING: Duration = Duration::from_millis(400);
/// A search looks at the file for so long before it lets others write, and gives what it found after a few seconds.
const SLICE: Duration = Duration::from_millis(250);
const SEARCH: Duration = Duration::from_secs(4);
/// A filter gets this long to find its rows through an index. Then all rows are looked through, a little at a time.
const QUICK: Duration = Duration::from_millis(1500);
/// Listing the values of a column.
const LISTING: Duration = Duration::from_secs(5);
/// Values in such a list.
const VALUES: usize = 60;

#[derive(Deserialize)]
pub struct Wish {
    pub table: String,
    /// The last answer said it in `next`. None is the beginning.
    #[serde(default)]
    from: Option<From>,
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub down: bool,
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    limit: Option<usize>,
    #[serde(default)]
    filters: Vec<Filter>,
}

/// Rows have to fit all filters.
#[derive(Deserialize)]
pub struct Filter {
    column: String,
    #[serde(flatten)]
    how: How,
}

#[derive(Deserialize)]
#[serde(tag = "how", rename_all = "lowercase")]
enum How {
    /// It is one of these.
    Any { values: Vec<Plain> },
    /// It is none of these.
    None { values: Vec<Plain> },
    Has { value: String },
    Lacks { value: String },
    /// At least and at most. Numbers are compared as numbers, all else as text.
    From { value: String },
    To { value: String },
}

/// A value as the window got it.
#[derive(Deserialize)]
#[serde(untagged)]
enum Plain {
    Null(()),
    Whole(i64),
    Real(f64),
    Text(String),
    Large { number: String },
}
impl Plain {
    fn sql(&self) -> Sql {
        match self {
            Plain::Null(()) => Sql::Null,
            Plain::Whole(n) => Sql::Integer(*n),
            Plain::Real(n) => Sql::Real(*n),
            Plain::Text(t) => Sql::Text(t.clone()),
            Plain::Large { number } => number.parse().map(Sql::Integer).or_else(|_| number.parse().map(Sql::Real)).unwrap_or(Sql::Null),
        }
    }
}

#[derive(Deserialize)]
pub struct ValuesWish {
    #[serde(flatten)]
    of: Wish,
    column: String,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
enum From {
    /// The number of the last row. As text, since a window can't hold all numbers.
    After(String),
    Skip(u64),
}

#[derive(Deserialize)]
pub struct CellWish {
    #[serde(flatten)]
    of: Wish,
    column: String,
    /// The number of the row. Without one, `from` says how many rows come before it.
    #[serde(default)]
    row: Option<String>,
}

pub struct Column {
    pub name: String,
    kind: String,
    key: bool,
    needed: bool,
}
pub struct Table {
    pub name: String,
    pub columns: Vec<Column>,
    /// What the number of a row is called here.
    pub number: Option<&'static str>,
}

pub fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn no_table() -> Failure {
    Failure::new("missing", "This table is not there any more")
}

impl Table {
    pub fn read(c: &Connection, name: &str) -> Result<Table, Trouble> {
        let found = c.query_row("SELECT type, wr FROM pragma_table_list WHERE schema = 'main' AND name = ?", [name], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))).optional()?;
        let (kind, bare) = found.ok_or_else(no_table)?;
        let mut ask = c.prepare("SELECT name, type, pk, \"notnull\" FROM pragma_table_xinfo(?) WHERE hidden <> 1")?;
        let columns = ask.query_map([name], |r| Ok(Column { name: text(r, 0)?, kind: text(r, 1)?, key: r.get::<_, i64>(2)? > 0, needed: r.get(3)? }))?.collect::<Result<Vec<_>, _>>()?;
        // A column can have one of these names itself. Then it is no number of a row.
        let free = |n: &&str| !columns.iter().any(|c| c.name.eq_ignore_ascii_case(n));
        let number = if kind == "table" && !bare || kind == "shadow" && !bare { ["rowid", "_rowid_", "oid"].into_iter().find(free) } else { None };
        Ok(Table { name: name.into(), columns, number })
    }

    fn has(&self, column: &str) -> Result<(), Failure> {
        // SQLite takes an unknown name in quotes for a text.
        if self.columns.iter().any(|c| c.name == column) { Ok(()) } else { Err(Failure::new("missing", "This column is not there any more")) }
    }

    fn shown(&self) -> &[Column] {
        &self.columns[..self.columns.len().min(WIDE)]
    }

    /// Three values for each column: what it is, how many bytes, and as much of it as is shown.
    fn cells(columns: &[Column], most: usize, heavy: usize) -> String {
        let parts = columns.iter().map(|c| {
            let c = quote(&c.name);
            format!("typeof({c}), octet_length({c}), CASE typeof({c}) WHEN 'text' THEN CASE WHEN octet_length({c}) <= {heavy} THEN substr({c}, 1, {most}) END WHEN 'blob' THEN NULL ELSE {c} END")
        });
        parts.collect::<Vec<_>>().join(", ")
    }

    /// Everything the wish names has to be there.
    pub fn fits(&self, wish: &Wish) -> Result<(), Failure> {
        wish.sort.iter().chain(wish.filters.iter().map(|f| &f.column)).try_for_each(|c| self.has(c))
    }

    /// What a row has to fulfil for the filters, and the values in it. None if there are no filters.
    pub fn filter(&self, c: &Connection, wish: &Wish) -> Result<Option<(String, Vec<Sql>)>, Trouble> {
        if wish.filters.len() > 20 {
            return Err(Failure::new("invalid", "These are too many filters").into());
        }
        let (mut parts, mut values) = (Vec::new(), Vec::new());
        for (i, f) in wish.filters.iter().enumerate() {
            let name = quote(&f.column);
            parts.push(match &f.how {
                How::Any { values: some } | How::None { values: some } => {
                    if some.len() > 200 {
                        return Err(Failure::new("invalid", "These are too many values").into());
                    }
                    values.extend(some.iter().map(Plain::sql));
                    let any = if some.is_empty() { "0".into() } else { vec![format!("{name} IS ?"); some.len()].join(" OR ") };
                    if matches!(f.how, How::Any { .. }) { format!("({any})") } else { format!("NOT ({any})") }
                }
                How::Has { value } | How::Lacks { value } => {
                    let has = format!("has{i}");
                    give_has(c, &has, value)?;
                    if matches!(f.how, How::Has { .. }) { format!("{has}({name})") } else { format!("NOT {has}({name})") }
                }
                How::From { value } | How::To { value } => {
                    let sign = if matches!(f.how, How::From { .. }) { ">=" } else { "<=" };
                    match value.trim().replace(',', ".").parse::<f64>() {
                        Ok(n) => {
                            values.push(Sql::Real(n));
                            format!("(typeof({name}) IN ('integer', 'real') AND {name} {sign} ?)")
                        }
                        Err(_) => {
                            values.push(Sql::Text(value.clone()));
                            format!("(typeof({name}) = 'text' AND {name} {sign} ?)")
                        }
                    }
                }
            });
        }
        Ok((!parts.is_empty()).then(|| (parts.join(" AND "), values)))
    }

    /// The same with the search in it, ready to stand behind the name of the table.
    pub fn only(&self, c: &Connection, wish: &Wish) -> Result<(String, Vec<Sql>), Trouble> {
        let (mut parts, mut values) = (Vec::new(), Vec::new());
        if let Some((filter, some)) = self.filter(c, wish)? {
            parts.push(filter);
            values = some;
        }
        if !wish.search.is_empty() {
            give_has(c, "has", &wish.search)?;
            let any = self.columns.iter().map(|c| format!("has({})", quote(&c.name)));
            parts.push(format!("({})", any.collect::<Vec<_>>().join(" OR ")));
        }
        Ok((if parts.is_empty() { String::new() } else { format!("WHERE {}", parts.join(" AND ")) }, values))
    }
}

/// A name need not be valid text.
fn text(r: &Row, at: usize) -> rusqlite::Result<String> {
    Ok(match r.get_ref(at)? {
        ValueRef::Text(t) | ValueRef::Blob(t) => String::from_utf8_lossy(t).into_owned(),
        _ => String::new(),
    })
}

/// A window can hold only numbers up to 2^53 exactly. Others go as text.
pub fn number(n: i64) -> Value {
    if n.unsigned_abs() <= 1 << 53 { json!(n) } else { json!({ "number": n.to_string() }) }
}

/// Reads what `Table::cells` asked for, from the value `at` on.
fn cell_of(r: &Row, at: usize) -> rusqlite::Result<Value> {
    let bytes = r.get::<_, Option<i64>>(at + 1)?.unwrap_or(0);
    let is_blob = matches!(r.get_ref(at)?, ValueRef::Text(b"blob"));
    Ok(match r.get_ref(at + 2)? {
        ValueRef::Integer(n) => number(n),
        ValueRef::Real(n) if n.is_finite() => json!(n),
        ValueRef::Real(n) => json!({ "number": n.to_string() }),
        ValueRef::Text(t) if t.len() as i64 == bytes => json!(String::from_utf8_lossy(t)),
        ValueRef::Text(t) => json!({ "text": String::from_utf8_lossy(t), "bytes": bytes }),
        _ if is_blob => json!({ "blob": bytes }),
        _ if bytes > 0 => json!({ "text": "", "bytes": bytes }),
        _ => Value::Null,
    })
}

/// How much of the answer a cell takes, about.
pub fn weight(cell: &Value) -> usize {
    match cell {
        Value::String(t) => t.len() + 3,
        Value::Object(o) => 30 + o.get("text").and_then(Value::as_str).map_or(0, str::len),
        _ => 10,
    }
}

// ---- which tables there are

pub fn list(place: &Place) -> Result<Value, Failure> {
    let mut all = place.read(|c| {
        let mut ask = c.prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 1000")?;
        let names = ask.query_map([], |r| Ok((text(r, 0)?, text(r, 1)?)))?.collect::<Result<Vec<_>, _>>()?;
        let mut all = Vec::new();
        for (name, kind) in names {
            // One that is broken, or needs an extension, must not hide the others.
            let (columns, problem) = match Table::read(c, &name) {
                Ok(t) => (t.columns.iter().map(|c| json!({ "name": c.name, "type": c.kind, "key": c.key, "needed": c.needed })).collect::<Vec<_>>(), None),
                Err(Trouble::Sql(rusqlite::Error::SqliteFailure(e, Some(why)))) if e.code == rusqlite::ErrorCode::Unknown => (Vec::new(), Some(why)),
                Err(e) => return Err(e),
            };
            all.push(json!({ "name": name, "kind": kind, "columns": columns, "problem": problem }));
        }
        Ok(all)
    })?;
    // The names matter more. So these get only a moment, and none is a reason to fail.
    place.clock.stop_in(COUNTING);
    for table in &mut all {
        let name = table["name"].as_str().unwrap_or_default().to_string();
        table["rows"] = if place.clock.is_over() || table["kind"] == "view" { Value::Null } else { place.read(|c| count_of(c, &name)).unwrap_or(Value::Null) };
    }
    Ok(json!({ "tables": all, "bytes": place.size() }))
}

fn count_of(c: &Connection, table: &str) -> Result<Value, Trouble> {
    Ok(json!(c.query_row(&format!("SELECT count(*) FROM {}", quote(table)), [], |r| r.get::<_, i64>(0))?))
}

pub fn count(place: &Place, table: &str) -> Result<Value, Failure> {
    place.read(|c| {
        let table = Table::read(c, table)?;
        Ok(json!({ "rows": count_of(c, &table.name)? }))
    })
}

// ---- rows

/// What is looked for, in small letters.
pub struct Needle(String);

impl Needle {
    pub fn new(text: &str) -> Self {
        Needle(text.to_lowercase())
    }
    pub fn is_in(&self, value: ValueRef) -> bool {
        match value {
            ValueRef::Text(t) if t.len() <= HEAVY => self.is_in_text(t),
            ValueRef::Integer(n) => n.to_string().contains(&self.0),
            ValueRef::Real(n) => n.to_string().contains(&self.0),
            _ => false,
        }
    }
    fn is_in_text(&self, text: &[u8]) -> bool {
        let needle = self.0.as_bytes();
        if needle.is_ascii() && text.is_ascii() {
            let Some((first, rest)) = needle.split_first() else { return true };
            return text.len() >= needle.len() && (0..=text.len() - needle.len()).any(|i| text[i].to_ascii_lowercase() == *first && text[i + 1..i + needle.len()].eq_ignore_ascii_case(rest));
        }
        String::from_utf8_lossy(text).to_lowercase().contains(&self.0)
    }
}

fn give_has(c: &Connection, name: &str, search: &str) -> rusqlite::Result<()> {
    let needle = Needle::new(search);
    c.create_scalar_function(name, 1, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC | FunctionFlags::SQLITE_DIRECTONLY, move |all| Ok(needle.is_in(all.get_raw(0))))
}

pub fn rows(place: &Place, wish: &Wish) -> Result<Value, Failure> {
    let most = wish.limit.unwrap_or(PAGE).clamp(1, MOST);
    let numbered = place.read(|c| {
        let table = Table::read(c, &wish.table)?;
        table.fits(wish)?;
        Ok(table.number.is_some())
    })?;
    if numbered && wish.sort.is_none() {
        if !wish.search.is_empty() {
            return search(place, wish, most);
        }
        if !wish.filters.is_empty() {
            place.clock.stop_in(QUICK);
            let quick = page_of(place, wish, most);
            place.clock.stop_in(Duration::MAX);
            return if quick.as_ref().is_err_and(|e| e.kind == "stopped") { search(place, wish, most) } else { quick };
        }
    }
    page_of(place, wish, most)
}

fn page_of(place: &Place, wish: &Wish, most: usize) -> Result<Value, Failure> {
    place.read(|c| {
        let table = Table::read(c, &wish.table)?;
        table.fits(wish)?;
        let mut page = Page::default();
        let next = match table.number {
            Some(number) => {
                // One more than fits tells if there is another page.
                let mut found = numbers(c, &table, number, wish, most + 1)?;
                let more = found.len() > most;
                found.truncate(most);
                page.add(c, &table, number, &found)?;
                let cut = page.rows.len() < found.len();
                match (more || cut, &wish.sort) {
                    (false, _) => Value::Null,
                    (_, None) => page.keys.last().map_or(Value::Null, |k| json!({ "after": k })),
                    _ => json!({ "skip": skip_of(&wish.from)? + page.rows.len() as u64 }),
                }
            }
            None => bare(c, &table, wish, most, &mut page)?,
        };
        Ok(page.with(next, false))
    })
}

#[derive(Default)]
struct Page {
    rows: Vec<Value>,
    keys: Vec<String>,
    weight: usize,
}

impl Page {
    fn add(&mut self, c: &Connection, table: &Table, number: &str, found: &[i64]) -> Result<(), Trouble> {
        let shown = table.shown();
        let mut ask = c.prepare(&format!("SELECT {} FROM {} WHERE {number} = ?", Table::cells(shown, SHORT, HEAVY), quote(&table.name)))?;
        for key in found {
            if self.weight > FULL {
                break;
            }
            let row = ask.query_row([key], |r| (0..shown.len()).map(|i| cell_of(r, i * 3)).collect::<Result<Vec<_>, _>>())?;
            self.push(row, Some(*key));
        }
        Ok(())
    }
    fn push(&mut self, row: Vec<Value>, key: Option<i64>) {
        self.weight += row.iter().map(weight).sum::<usize>();
        self.rows.push(json!(row));
        self.keys.extend(key.map(|k| k.to_string()));
    }
    /// `early`: time was over before all of the table was searched.
    fn with(self, next: Value, early: bool) -> Value {
        json!({ "rows": self.rows, "keys": self.keys, "next": next, "early": early })
    }
}

fn skip_of(from: &Option<From>) -> Result<u64, Failure> {
    match from {
        None => Ok(0),
        Some(From::Skip(n)) if *n <= FAR => Ok(*n),
        Some(From::Skip(_)) => Err(Failure::new("other", format!("Only the first {FAR} rows can be shown in this order. Search for what you need"))),
        Some(From::After(_)) => Err(Failure::new("invalid", "This page does not fit the order")),
    }
}

fn after_of(from: &Option<From>) -> Result<Option<i64>, Failure> {
    let odd = || Failure::new("invalid", "This page does not fit the order");
    match from {
        None => Ok(None),
        Some(From::After(n)) => n.parse().map(Some).map_err(|_| odd()),
        Some(From::Skip(_)) => Err(odd()),
    }
}

/// The numbers of the rows of a page.
fn numbers(c: &Connection, table: &Table, number: &str, wish: &Wish, most: usize) -> Result<Vec<i64>, Trouble> {
    let name = quote(&table.name);
    let way = if wish.down { "DESC" } else { "ASC" };
    let (only, mut values) = table.only(c, wish)?;
    let sql = match &wish.sort {
        None => {
            let after = after_of(&wish.from)?;
            let begin = after.map_or(String::new(), |_| format!("{} {number} {} ?", if only.is_empty() { "WHERE" } else { "AND" }, if wish.down { "<" } else { ">" }));
            values.extend(after.map(Sql::Integer));
            format!("SELECT {number} FROM {name} {only} {begin} ORDER BY {number} {way} LIMIT {most}")
        }
        Some(sort) => format!("SELECT {number} FROM {name} {only} ORDER BY {} {way}, {number} LIMIT {most} OFFSET {}", quote(sort), skip_of(&wish.from)?),
    };
    let mut ask = c.prepare(&sql)?;
    let found = ask.query_map(params_from_iter(values), |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(found)
}

/// Rows without a number.
fn bare(c: &Connection, table: &Table, wish: &Wish, most: usize, page: &mut Page) -> Result<Value, Trouble> {
    let shown = table.shown();
    let skip = skip_of(&wish.from)?;
    let (sql, values) = bare_sql(c, table, wish, &Table::cells(shown, SHORT, HEAVY), most + 1, skip)?;
    let mut ask = c.prepare(&sql)?;
    let mut rows = ask.query(params_from_iter(values))?;
    while let Some(r) = rows.next()? {
        if page.rows.len() == most || page.weight > FULL {
            return Ok(json!({ "skip": skip + page.rows.len() as u64 }));
        }
        page.push((0..shown.len()).map(|i| cell_of(r, i * 3)).collect::<Result<Vec<_>, _>>()?, None);
    }
    Ok(Value::Null)
}

fn bare_sql(c: &Connection, table: &Table, wish: &Wish, what: &str, most: usize, skip: u64) -> Result<(String, Vec<Sql>), Trouble> {
    let (only, values) = table.only(c, wish)?;
    let order = wish.sort.as_ref().map_or(String::new(), |s| format!("ORDER BY {} {}", quote(s), if wish.down { "DESC" } else { "ASC" }));
    Ok((format!("SELECT {what} FROM {} {only} {order} LIMIT {most} OFFSET {skip}", quote(&table.name)), values))
}

/// Looks through a table in its own order for the text and the filters, a little at a time. So an app that writes meanwhile costs only the last little bit.
fn search(place: &Place, wish: &Wish, most: usize) -> Result<Value, Failure> {
    let needle = Needle::new(&wish.search);
    let mut at = after_of(&wish.from)?;
    let mut page = Page::default();
    let end = std::time::Instant::now() + SEARCH;
    loop {
        let room = most - page.rows.len();
        let (part, last, over) = place.read(|c| {
            let table = Table::read(c, &wish.table)?;
            let number = table.number.ok_or_else(no_table)?;
            let values = table.columns.iter().map(|c| { let c = quote(&c.name); format!("CASE WHEN typeof({c}) = 'blob' OR octet_length({c}) > {HEAVY} THEN NULL ELSE {c} END") });
            let begin = at.map_or(String::new(), |_| format!("WHERE {number} {} ?", if wish.down { "<" } else { ">" }));
            // As a value and not as a condition. So each row comes out, and we know how far we are.
            let (fits, mut given) = table.filter(c, wish)?.unwrap_or(("1".into(), Vec::new()));
            given.extend(at.map(Sql::Integer));
            let mut ask = c.prepare(&format!("SELECT {number}, {fits}, {} FROM {} {begin} ORDER BY {number} {}", values.collect::<Vec<_>>().join(", "), quote(&table.name), if wish.down { "DESC" } else { "ASC" }))?;
            let slice = std::time::Instant::now() + SLICE;
            let mut found = Vec::new();
            let (mut last, mut over) = (at, true);
            let mut rows = ask.query(params_from_iter(given))?;
            while let Some(r) = rows.next()? {
                let key: i64 = r.get(0)?;
                last = Some(key);
                if r.get::<_, Option<bool>>(1)? == Some(true) {
                    for i in 0..table.columns.len() {
                        if wish.search.is_empty() || needle.is_in(r.get_ref(i + 2)?) {
                            found.push(key);
                            break;
                        }
                    }
                }
                if found.len() == room || std::time::Instant::now() > slice {
                    over = false;
                    break;
                }
            }
            let mut part = Page { weight: page.weight, ..Page::default() };
            part.add(c, &table, number, &found)?;
            if part.rows.len() < found.len() {
                // The answer is full. The next one goes on after the last row in it.
                last = part.rows.len().checked_sub(1).map(|i| found[i]).or(at);
                over = false;
            }
            Ok((part, last, over))
        })?;
        page.weight = part.weight;
        page.rows.extend(part.rows);
        page.keys.extend(part.keys);
        at = last;
        let full = page.rows.len() >= most || page.weight > FULL;
        if over || full || std::time::Instant::now() > end {
            let next = if over { Value::Null } else { at.map_or(Value::Null, |k| json!({ "after": k.to_string() })) };
            return Ok(page.with(next, !over && !full));
        }
    }
}

// ---- the values of a column

/// The most common ones with how often they are there, among the rows that fit all else.
pub fn values(place: &Place, wish: &ValuesWish) -> Result<Value, Failure> {
    place.clock.stop_in(LISTING);
    let says = place.read(|c| {
        let table = Table::read(c, &wish.of.table)?;
        table.fits(&wish.of)?;
        table.has(&wish.column)?;
        let (only, given) = table.only(c, &wish.of)?;
        let (name, column) = (quote(&table.name), [Column { name: wish.column.clone(), kind: String::new(), key: false, needed: false }]);
        let cell = Table::cells(&column, SHORT, HEAVY);
        let what = quote(&wish.column);
        let mut ask = c.prepare(&format!("SELECT {cell}, count(*) FROM {name} {only} GROUP BY {what} ORDER BY count(*) DESC, {what} LIMIT {}", VALUES + 1))?;
        let mut found = ask.query_map(params_from_iter(given), |r| Ok(json!([cell_of(r, 0)?, r.get::<_, i64>(3)?])))?.collect::<Result<Vec<_>, _>>()?;
        let more = found.len() > VALUES;
        found.truncate(VALUES);
        Ok(json!({ "values": found, "more": more }))
    });
    says.map_err(|e| if e.kind == "stopped" { Failure::new("stopped", "This column has too many different values to list them") } else { e })
}

// ---- one cell

pub fn cell(place: &Place, wish: &CellWish) -> Result<Value, Failure> {
    place.read(|c| {
        let table = Table::read(c, &wish.of.table)?;
        table.has(&wish.column)?;
        table.fits(&wish.of)?;
        let only: Vec<Column> = vec![Column { name: wish.column.clone(), kind: String::new(), key: false, needed: false }];
        // The beginning of a blob, for those who know what they look for.
        let what = format!("{}, CASE typeof({c}) WHEN 'blob' THEN hex(substr({c}, 1, 512)) END", Table::cells(&only, LONG, 16 * HEAVY), c = quote(&wish.column));
        let read = |r: &Row| Ok((cell_of(r, 0)?, r.get::<_, Option<String>>(3)?));
        let found = match (table.number, &wish.row) {
            (Some(number), Some(row)) => c.query_row(&format!("SELECT {what} FROM {} WHERE {number} = ?", quote(&table.name)), [row.parse::<i64>().map_err(|_| Failure::new("invalid", "There is no such row"))?], read),
            _ => {
                let (sql, values) = bare_sql(c, &table, &wish.of, &what, 1, skip_of(&wish.of.from)?)?;
                c.query_row(&sql, params_from_iter(values), read)
            }
        };
        let (value, hex) = found.optional()?.ok_or_else(|| Failure::new("missing", "This row is not there any more"))?;
        Ok(json!({ "value": value, "hex": hex }))
    })
}

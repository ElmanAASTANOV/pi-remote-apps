//! A question in SQL, as somebody wrote it. The file is open only to read, and here nothing but reading is allowed either.

use crate::reading::{Failure, Place, Trouble};
use crate::tables::{FAR, FULL, LONG, MOST, PAGE, SHORT, WIDE, number, weight};
use rusqlite::{Connection, Statement};
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::types::ValueRef;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Wish {
    sql: String,
    /// How many rows came before.
    #[serde(default)]
    skip: u64,
    /// Only this cell, in full: how many columns come before it. `skip` says which row.
    #[serde(default)]
    column: Option<usize>,
    #[serde(default)]
    limit: Option<usize>,
}

/// Functions that would reach beyond the database.
const BEYOND: [&str; 4] = ["load_extension", "readfile", "writefile", "edit"];
/// These only tell about tables.
const TELLING: [&str; 8] = ["table_list", "table_info", "table_xinfo", "index_list", "index_info", "index_xinfo", "foreign_key_list", "function_list"];

/// Holds for each question, also for those of the window.
pub fn may(what: AuthContext<'_>) -> Authorization {
    match what.action {
        AuthAction::Select | AuthAction::Read { .. } | AuthAction::Recursive => Authorization::Allow,
        AuthAction::Function { function_name } if !BEYOND.contains(&function_name.to_ascii_lowercase().as_str()) => Authorization::Allow,
        AuthAction::Pragma { pragma_name, .. } if TELLING.contains(&pragma_name.to_ascii_lowercase().as_str()) => Authorization::Allow,
        _ => Authorization::Deny,
    }
}

fn cell_of(value: ValueRef, most: usize) -> Value {
    match value {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(n) => number(n),
        ValueRef::Real(n) if n.is_finite() => json!(n),
        ValueRef::Real(n) => json!({ "number": n.to_string() }),
        ValueRef::Blob(b) => json!({ "blob": b.len() }),
        ValueRef::Text(t) => {
            // No letter has more than four bytes.
            let text = String::from_utf8_lossy(&t[..t.len().min(most * 4)]);
            match text.char_indices().nth(most) {
                Some((end, _)) => json!({ "text": text[..end], "bytes": t.len() }),
                None => json!(text),
            }
        }
    }
}

pub fn run(place: &Place, wish: &Wish) -> Result<Value, Failure> {
    if wish.sql.len() > 20_000 {
        return Err(Failure::new("invalid", "The query is too long"));
    }
    if wish.skip > FAR {
        return Err(Failure::new("other", format!("Only the first {FAR} rows are shown. Ask for less, for example with WHERE")));
    }
    place.read(|c| read(c, wish))
}

/// SQLite says what is wrong, and that helps whoever wrote it.
pub fn in_words(e: rusqlite::Error) -> Trouble {
    use rusqlite::ErrorCode::{AuthorizationForStatementDenied, Unknown};
    match &e {
        rusqlite::Error::SqlInputError { error, .. } | rusqlite::Error::SqliteFailure(error, _) if error.code == AuthorizationForStatementDenied => Failure::new("denied", "This would change something. Here you can only read, for example with SELECT").into(),
        rusqlite::Error::SqlInputError { msg, .. } if msg.starts_with("not authorized") => Failure::new("denied", "This reaches beyond the database, so it is not allowed").into(),
        rusqlite::Error::SqlInputError { msg, .. } => Failure::new("invalid", msg.clone()).into(),
        rusqlite::Error::SqliteFailure(error, Some(msg)) if error.code == Unknown => Failure::new("invalid", msg.clone()).into(),
        rusqlite::Error::MultipleStatement => Failure::new("invalid", "Only one query at a time").into(),
        _ if e.to_string().starts_with("SQL is empty") => Failure::new("invalid", "Write a query first").into(),
        _ => e.into(),
    }
}

/// Gets a query ready, if it only reads.
pub fn ready<'c>(c: &'c Connection, sql: &str) -> Result<Statement<'c>, Trouble> {
    let sql = sql.trim().trim_end_matches(|l: char| l == ';' || l.is_whitespace());
    let ask = c.prepare(sql).map_err(in_words)?;
    if ask.column_count() == 0 || !ask.readonly() {
        return Err(Failure::new("invalid", "This gives no rows. Begin with SELECT").into());
    }
    if ask.parameter_count() > 0 {
        return Err(Failure::new("invalid", "Write values into the query itself, instead of ? or :name").into());
    }
    Ok(ask)
}

fn read(c: &Connection, wish: &Wish) -> Result<Value, Trouble> {
    let mut ask = ready(c, &wish.sql)?;
    let wide = ask.column_count().min(WIDE);
    let columns: Vec<Value> = ask.column_names().take(wide).map(|name| json!({ "name": name, "type": "", "key": false, "needed": false })).collect();
    let mut rows = ask.query([]).map_err(in_words)?;
    for _ in 0..wish.skip {
        if rows.next().map_err(in_words)?.is_none() {
            break;
        }
    }
    if let Some(column) = wish.column {
        let gone = || Failure::new("missing", "This row is not there any more");
        let row = rows.next().map_err(in_words)?.ok_or_else(gone)?;
        let value = if column < wide { row.get_ref(column)? } else { return Err(gone().into()) };
        let hex = if let ValueRef::Blob(b) = value { Some(b.iter().take(512).map(|b| format!("{b:02X}")).collect::<String>()) } else { None };
        return Ok(json!({ "value": cell_of(value, LONG), "hex": hex }));
    }
    let most = wish.limit.unwrap_or(PAGE).clamp(1, MOST);
    let (mut all, mut full) = (Vec::new(), 0);
    let mut next = Value::Null;
    while let Some(row) = rows.next().map_err(in_words)? {
        if all.len() == most || full > FULL {
            next = json!({ "skip": wish.skip + all.len() as u64 });
            break;
        }
        let cells = (0..wide).map(|i| row.get_ref(i).map(|v| cell_of(v, SHORT))).collect::<Result<Vec<_>, _>>()?;
        full += cells.iter().map(weight).sum::<usize>();
        all.push(json!(cells));
    }
    Ok(json!({ "columns": columns, "rows": all, "keys": [], "next": next, "early": false }))
}

//! Answers one question about an SQLite file and ends: `database-viewer FILE < QUESTION`. Both are one line of JSON.
//! Pi Remote starts it for each question of the window, so nothing runs in between and the file is never kept open.

mod export;
mod query;
mod reading;
mod tables;

use reading::Failure;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::path::Path;
use std::process::ExitCode;

/// No question is longer.
const LONGEST: u64 = 64 * 1024;

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Question {
    /// Which tables there are, with their columns.
    Tables,
    Count { table: String },
    Rows(tables::Wish),
    /// Which values a column has, the most common ones first.
    Values(tables::ValuesWish),
    /// A question in SQL. It may only read.
    Query(query::Wish),
    /// All rows as CSV. The answer is that text and no JSON.
    Export(export::Wish),
    /// All of one cell.
    Cell(tables::CellWish),
}

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    let (Some(first), None) = (args.next(), args.next()) else {
        eprintln!("database-viewer FILE < QUESTION");
        return ExitCode::FAILURE;
    };
    if first == "version" {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return ExitCode::SUCCESS;
    }
    let says = match answer(Path::new(&first)) {
        Ok(Some(ok)) => json!({ "ok": ok }),
        Ok(None) => return ExitCode::SUCCESS,
        // Whoever saves the rows must not take this for one of them.
        Err((Failure { kind, message }, true)) => {
            eprintln!("{}", json!({ "error": { "kind": kind, "message": message } }));
            return ExitCode::FAILURE;
        }
        Err((Failure { kind, message }, false)) => json!({ "error": { "kind": kind, "message": message } }),
    };
    match writeln!(std::io::stdout().lock(), "{says}") {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

/// None if the answer is out already. A failure says if it happened while exporting.
fn answer(file: &Path) -> Result<Option<Value>, (Failure, bool)> {
    let mut text = String::new();
    let odd = |e: String| (Failure::new("invalid", format!("The question can't be read: {e}")), false);
    std::io::stdin().lock().take(LONGEST).read_to_string(&mut text).map_err(|e| odd(e.to_string()))?;
    let question = serde_json::from_str(&text).map_err(|e| odd(e.to_string()))?;
    let exports = matches!(question, Question::Export(_));
    let said = |e| (e, exports);
    let place = reading::Place::new(file).map_err(said)?;
    let done = match question {
        Question::Export(wish) => return export::run(&place, &wish, &mut std::io::stdout().lock()).map(|()| None).map_err(said),
        Question::Tables => tables::list(&place),
        Question::Count { table } => tables::count(&place, &table),
        Question::Rows(wish) => tables::rows(&place, &wish),
        Question::Values(wish) => tables::values(&place, &wish),
        Question::Query(wish) => query::run(&place, &wish),
        Question::Cell(wish) => tables::cell(&place, &wish),
    };
    done.map(Some).map_err(said)
}

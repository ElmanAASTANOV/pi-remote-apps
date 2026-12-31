//! Answers one question about an SQLite file and ends: `database-viewer FILE < QUESTION`. Both are one line of JSON.
//! Pi Remote starts it for each question of the window, so nothing runs in between and the file is never kept open.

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
        Ok(ok) => json!({ "ok": ok }),
        Err(Failure { kind, message }) => json!({ "error": { "kind": kind, "message": message } }),
    };
    match writeln!(std::io::stdout().lock(), "{says}") {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}

fn answer(file: &Path) -> Result<Value, Failure> {
    let mut text = String::new();
    let odd = |e: String| Failure::new("invalid", format!("The question can't be read: {e}"));
    std::io::stdin().lock().take(LONGEST).read_to_string(&mut text).map_err(|e| odd(e.to_string()))?;
    let question = serde_json::from_str(&text).map_err(|e| odd(e.to_string()))?;
    let place = reading::Place::new(file)?;
    match question {
        Question::Tables => tables::list(&place),
        Question::Count { table } => tables::count(&place, &table),
        Question::Rows(wish) => tables::rows(&place, &wish),
        Question::Cell(wish) => tables::cell(&place, &wish),
    }
}

//! Answers one question of the window and ends: `karvan [FILE] < QUESTION`. Both are one line of JSON. Pi Remote starts it
//! for each request, so nothing runs in between. The question comes in the input, where no other user can see the keys in it.

mod body;
mod here;
mod names;
mod send;
mod tls;
mod web;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::Path;
use std::process::ExitCode;

/// No question is longer.
const LONGEST: u64 = 64 * 1024 + 1;

/// What went wrong, in words that the window can show.
#[derive(Debug, Serialize)]
pub struct Failure {
    /// One of those the kit knows. `denied` is a certificate that this device does not trust.
    pub kind: &'static str,
    pub message: String,
}
impl Failure {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Failure { kind, message: message.into() }
    }
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Question {
    /// Which apps there are on this device, and which other ports are open.
    Apps,
    Send(send::Wish),
    /// Sends a GET, and writes the body of the answer as it comes. That is no JSON.
    Save(send::Wish),
    /// Lets nobody else read the file with the requests. There may be keys in it.
    Guard,
}

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    let file = args.next();
    if args.next().is_some() {
        eprintln!("karvan [FILE] < QUESTION");
        return ExitCode::FAILURE;
    }
    if file.as_deref().is_some_and(|f| f == "version") {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return ExitCode::SUCCESS;
    }
    let mut text = String::new();
    let read = std::io::stdin().lock().take(LONGEST).read_to_string(&mut text).map_err(|e| e.to_string());
    let question = read.and_then(|_| serde_json::from_str(&text).map_err(|e| e.to_string())).map_err(|e| Failure::new("invalid", format!("The question can't be read: {e}")));
    drop(text);
    let file = file.as_deref().map(Path::new);
    let says = match question {
        Ok(Question::Save(wish)) => match send::save(&wish, &mut std::io::stdout().lock()) {
            Ok(()) => return ExitCode::SUCCESS,
            // Whoever saves the answer must not take this for a part of it.
            Err(e) => {
                eprintln!("{}", json!({ "error": e }));
                return ExitCode::FAILURE;
            }
        },
        Ok(Question::Send(wish)) => tell(&match send::send(&wish, file) {
            Ok(answer) => Said::Ok(Went::Answer(Box::new(answer))),
            // The program did its work, so this is an answer too. The window can tell it from a broken connection to the device.
            Err(failed) => Said::Ok(Went::Failed(failed)),
        }),
        Ok(Question::Apps) => tell(&Said::Ok(here::all())),
        Ok(Question::Guard) => tell(&file.map_or(Err(Failure::new("invalid", "Which file?")), guard).map_or_else(Said::Error, Said::Ok)),
        Err(e) => tell(&Said::<Value>::Error(e)),
    };
    if says.is_ok() { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum Said<T> {
    Ok(T),
    Error(Failure),
}
#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum Went {
    Answer(Box<send::Answer>),
    Failed(Failure),
}
/// Writes it as it is put together, since an answer can be large.
fn tell(what: &impl Serialize) -> std::io::Result<()> {
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    serde_json::to_writer(&mut out, what)?;
    out.write_all(b"\n")?;
    out.flush()
}

fn guard(file: &Path) -> Result<(), Failure> {
    let Ok(is) = std::fs::symlink_metadata(file) else { return Ok(()) };
    // SAFETY: it only asks who runs this.
    if !is.is_file() || is.uid() != unsafe { libc::geteuid() } || is.mode() & 0o077 == 0 {
        return Ok(());
    }
    std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o600)).map_err(|e| Failure::new("other", format!("Others can still read the file with your requests: {e}")))
}

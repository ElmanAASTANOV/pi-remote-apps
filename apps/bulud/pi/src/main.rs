//! Bulud: a cloud drive at home. It began as FileSync, by the same author.
//!
//! - Stoker runs `bulud`, once or several times with a PORT for each. It listens there, keeps a small database in DATA, and the files in a folder that somebody chose.
//! - Pi Remote runs `bulud window < QUESTION` as the person who looks. It passes the question on to the first one, over a
//!   socket in DATA. One question and its answer are one line of JSON each.
mod accounts;
mod dav;
mod desk;
mod files;
mod http;
mod places;
mod server;
mod settings;
mod small;
mod store;
mod turns;
mod zip;

use anyhow::{Context, Result, bail};
use std::{env, path::{Path, PathBuf}, process::ExitCode, sync::Arc};

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let word = |i: usize| args.get(i).and_then(|a| a.to_str());
    let data = env::var_os("DATA").filter(|v| !v.is_empty()).map(PathBuf::from);
    let done = match (word(0), data) {
        (Some("version"), _) => { println!("{}", env!("CARGO_PKG_VERSION")); Ok(()) }
        // the program starts itself like this to make one small picture
        (Some("small"), _) if args.len() == 4 => word(3).and_then(|n| n.parse().ok()).context("not a number").and_then(|w| small::make(Path::new(&args[1]), Path::new(&args[2]), w)),
        (Some("window"), Some(data)) => desk::ask(&data),
        (None, Some(data)) => serve(&data),
        _ => Err(anyhow::anyhow!("Run this through Pi Remote. DATA has to name its folder")),
    };
    match done { Ok(()) => ExitCode::SUCCESS, Err(e) => { eprintln!("{e:#}"); ExitCode::FAILURE } }
}

fn serve(data: &Path) -> Result<()> {
    let Some(port) = env::var("PORT").ok().and_then(|p| p.parse::<u16>().ok()) else { bail!("PORT has to be a number") };
    let listener = server::listen(port)?;
    let app = Arc::new(server::App::open(data)?);
    desk::open(data, &app, port)?;
    let (_runs, first) = turns::alone(data)?;
    if app.store.is_set() { println!("Keeps the files in {} and listens on port {port}", app.store.base().display()) } else { println!("Waits for a folder. Open Bulud in Pi Remote") }
    let all = app.clone();
    // finds what somebody changed on the disk while none was on, then ends
    if first { std::thread::Builder::new().stack_size(512 << 10).spawn(move || all.store.scan_all())?; }
    server::run(app, listener)
}

//! Ulduz: shows the films of a home in every browser there. It began as Kinora, by the same author.
//!
//! - Stoker runs `ulduz`. It listens on PORT and keeps its settings, a database and small pictures in DATA.
//! - Pi Remote runs `ulduz window < QUESTION` as the person who looks. It passes the question on to the first one, over a
//!   socket in DATA. One question and its answer are one line of JSON each.
mod desk;
mod door;
mod library;
mod mp4;
mod names;
mod nfo;
mod pictures;
mod places;
mod server;
mod settings;
mod upload;

use anyhow::{Context, Result, bail};
use std::{env, path::{Path, PathBuf}, process::ExitCode, sync::Arc, time::Duration};

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let word = |i: usize| args.get(i).and_then(|a| a.to_str());
    let data = env::var_os("DATA").filter(|v| !v.is_empty()).map(PathBuf::from);
    let done = match (word(0), data) {
        (Some("version"), _) => { println!("{}", env!("CARGO_PKG_VERSION")); Ok(()) }
        // the program starts itself like this to make one picture
        (Some("picture"), _) if args.len() == 7 => picture(&args.iter().map(PathBuf::from).collect::<Vec<_>>()),
        (Some("window"), Some(data)) => desk::ask(&data),
        (None, Some(data)) => serve(&data),
        _ => Err(anyhow::anyhow!("Run this through Pi Remote. DATA has to name its folder")),
    };
    match done { Ok(()) => ExitCode::SUCCESS, Err(e) => { eprintln!("{e:#}"); ExitCode::FAILURE } }
}

fn picture(args: &[PathBuf]) -> Result<()> {
    let number = |i: usize| args[i].to_str().and_then(|n| n.parse::<u64>().ok()).context("not a number");
    let (w, h, tone) = pictures::make(&args[1], number(2)?, number(3)?, &args[4], &[number(5)? as u32, number(6)? as u32])?;
    println!("{w} {h} {tone}");
    Ok(())
}

fn serve(data: &Path) -> Result<()> {
    let Some(port) = env::var("PORT").ok().and_then(|p| p.parse::<u16>().ok()) else { bail!("PORT has to be a number") };
    // the port first: a second Ulduz must not touch the files of the one that runs
    let listener = server::listen(port)?;
    let app = Arc::new(server::App::open(data)?);
    desk::open(data, &app)?;
    match app.lib().movies.to_str().filter(|_| app.door.exists()) {
        Some(folder) => println!("Shows the films in {folder} on port {port}"),
        None => println!("Waits for a password. Open Ulduz in Pi Remote"),
    }
    app.lib().refresh(Duration::ZERO);
    server::run(app, listener)
}

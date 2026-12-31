//! Picraft: a block world for friends at home. The browsers draw it, and this program keeps it: who changed which block, who
//! is where, the animals and the time. Stoker runs it with PORT and DATA.
mod land;
mod line;
mod server;
mod things;
mod world;

use anyhow::{Context, Result};
use std::{env, path::{Path, PathBuf}, process::ExitCode, sync::Arc};

fn main() -> ExitCode {
    let data = env::var_os("DATA").filter(|v| !v.is_empty()).map(PathBuf::from);
    let done = match (env::args().nth(1).as_deref(), data) {
        (Some("version"), _) => { println!("{}", env!("CARGO_PKG_VERSION")); Ok(()) }
        (None, Some(data)) => serve(&data),
        _ => Err(anyhow::anyhow!("Run this through Pi Remote. DATA has to name its folder")),
    };
    match done { Ok(()) => ExitCode::SUCCESS, Err(e) => { eprintln!("{e:#}"); ExitCode::FAILURE } }
}

fn serve(data: &Path) -> Result<()> {
    let port = env::var("PORT").ok().and_then(|p| p.parse().ok()).context("PORT has to be a number")?;
    // the port first: a second Picraft must not touch the worlds of the one that runs
    let listener = server::listen(port)?;
    // Blocked here, so all threads leave these signals to the one that waits for them
    // SAFETY: the set is filled in before it is used.
    let ends = unsafe { let mut s = std::mem::zeroed(); libc::sigemptyset(&mut s); libc::sigaddset(&mut s, libc::SIGTERM); libc::sigaddset(&mut s, libc::SIGINT); libc::pthread_sigmask(libc::SIG_BLOCK, &s, std::ptr::null_mut()); s };
    let app = Arc::new(server::App::open(data)?);
    let last = app.clone();
    std::thread::Builder::new().stack_size(128 << 10).spawn(move || {
        let mut which = 0;
        // SAFETY: both point to values that live as long as the call.
        unsafe { libc::sigwait(&ends, &mut which) };
        last.save();
        std::process::exit(0);
    })?;
    println!("The worlds are open on port {port}");
    server::run(&app, &listener);
    Ok(())
}

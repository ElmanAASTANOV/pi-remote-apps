//! Watches if services answer, and tells when one stops to.
//!
//! - Stoker runs `uptime`. It asks each service in turn, and keeps what it saw in DATA. On PORT it shows a page with the
//!   state of all of them, if somebody turned that on.
//! - Pi Remote runs `uptime window < QUESTION`, while somebody looks. It passes the question on to the first one, over a
//!   socket in DATA. One question and its answer are one line of JSON each.

mod checks;
mod desk;
mod mail;
mod names;
mod page;
mod probe;
mod report;
mod said;
mod tell;
mod tls;
mod watch;
mod web;

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use watch::Watch;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let data = std::env::var_os("DATA").map(PathBuf::from);
    let done = match (args.iter().map(String::as_str).collect::<Vec<_>>().as_slice(), data) {
        (["version"], _) => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        (["window"], Some(data)) => desk::ask(&data),
        ([], Some(data)) => run(&data),
        _ => Err("Run this through Pi Remote. DATA has to name its folder".into()),
    };
    match done {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn run(data: &Path) -> Result<(), String> {
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).ok_or("PORT has to be a number")?;
    // Before any thread starts, so that only the one below hears of it.
    let ends = Ends::hold();
    let watch = Arc::new(Watch::open(data)?);
    desk::open(data, Arc::clone(&watch))?;
    page::open(port, Arc::clone(&watch));
    let last = Arc::clone(&watch);
    std::thread::spawn(move || {
        ends.wait();
        last.keep_history();
        std::process::exit(0);
    });
    println!("Watches {} services", watch.count());
    watch.run()
}

/// The signals that ask to end. What was seen since the last time has to get on the card first.
struct Ends(libc::sigset_t);
impl Ends {
    fn hold() -> Self {
        // SAFETY: the set is filled by sigemptyset before anything reads it.
        unsafe {
            let mut set = std::mem::zeroed();
            libc::sigemptyset(&mut set);
            libc::sigaddset(&mut set, libc::SIGTERM);
            libc::sigaddset(&mut set, libc::SIGINT);
            libc::pthread_sigmask(libc::SIG_BLOCK, &set, std::ptr::null_mut());
            Ends(set)
        }
    }
    fn wait(&self) {
        let mut which = 0;
        // SAFETY: both point to values of our own.
        while unsafe { libc::sigwait(&self.0, &mut which) } != 0 {}
    }
}

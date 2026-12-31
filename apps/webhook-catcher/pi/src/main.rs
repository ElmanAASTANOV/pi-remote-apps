//! Catches what other services send, and shows it.
//!
//! - Stoker runs `webhook-catcher`, while it catches. It listens on PORT and keeps what comes in memory.
//! - Pi Remote runs `webhook-catcher window < QUESTION`, while somebody looks. It passes the question on to the first one,
//!   over a socket in DATA. One question and its answer are one line of JSON each.

mod caught;
mod desk;
mod http;
mod send;

use caught::Caught;
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

/// Then it ends by itself, since a real domain lets everybody send to it.
const HOURS: u64 = 8;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let data = std::env::var_os("DATA").map(PathBuf::from);
    let done = match (args.iter().map(String::as_str).collect::<Vec<_>>().as_slice(), data) {
        (["version"], _) => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        (["window"], Some(data)) => desk::ask(&data),
        ([], Some(data)) => catch(&data),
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

fn catch(data: &Path) -> Result<(), String> {
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).ok_or("PORT has to be a number")?;
    // Both kinds of addresses, or only the old one where the new one is turned off.
    let door = TcpListener::bind((Ipv6Addr::UNSPECIFIED, port)).or_else(|_| TcpListener::bind((Ipv4Addr::UNSPECIFIED, port))).map_err(|e| format!("Can't listen on port {port}: {e}"))?;
    let hours = std::env::var("HOURS").ok().and_then(|h| h.parse::<f64>().ok()).unwrap_or(HOURS as f64);
    let life = Duration::from_secs_f64(hours * 3600.0);
    let caught = Arc::new(Caught::new(data, life)?);
    desk::open(data, Arc::clone(&caught))?;
    println!("Catches on port {port}");
    std::thread::spawn(move || {
        std::thread::sleep(life);
        println!("Stopped by itself after {hours} hours");
        std::process::exit(0);
    });
    http::serve(&door, &caught)
}

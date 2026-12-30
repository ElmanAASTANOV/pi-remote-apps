//! Stoker keeps your programs running. This is the command line. `stoker daemon` is the part that stays.

mod config;
mod daemon;
mod forward;
mod log;
mod protocol;
mod service;
mod setup;
mod system;
mod traffic;

use protocol::{Answer, List, Phase, Request, Status};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixStream;
use std::process::ExitCode;

const HELP: &str = "Stoker keeps your programs running.

  stoker list                     All services
  stoker show NAME                The settings of one
  stoker save [--new] < FILE      Add or change a service, from a TOML file
  stoker start NAME [-- ARGS]     Start it. New arguments are kept for later
  stoker restart NAME [-- ARGS]   Start it over, also to use new settings
  stoker stop NAME
  stoker logs NAME [-f] [-n 100]  Its output. -f waits for more
  stoker remove NAME [--files]    --files also deletes the folder Stoker made

  sudo stoker install             Start Stoker with the device, or update it
  sudo stoker uninstall [--everything]

  stoker call < REQUEST           One request as JSON, for other programs
  stoker watch SECONDS            The list as JSON, again and again
  stoker version
";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match command(&args) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn command(args: &[&str]) -> Result<(), String> {
    let text = |e: io::Error| e.to_string();
    match args {
        ["daemon"] => daemon::run().map_err(text),
        ["install"] => setup::install().map_err(text),
        ["uninstall"] => setup::uninstall(false).map_err(text),
        ["uninstall", "--everything"] => setup::uninstall(true).map_err(text),
        ["version" | "--version"] => say(env!("CARGO_PKG_VERSION")),
        ["call"] => {
            let mut line = String::new();
            io::stdin().lock().read_line(&mut line).map_err(text)?;
            pass_on(&line, false)
        }
        ["watch", seconds] => {
            let seconds: u64 = seconds.parse().ok().filter(|s| *s > 0).ok_or("watch needs a number of seconds")?;
            watch(std::time::Duration::from_secs(seconds))
        }
        ["list"] => {
            let list: List = ask(&Request::List)?;
            print_list(&list);
            Ok(())
        }
        ["show", name] => {
            let config: config::Config = ask(&Request::Get { name: name.to_string() })?;
            print!("{}", toml::to_string(&config).map_err(|e| e.to_string())?);
            Ok(())
        }
        ["save", rest @ ..] if matches!(rest, [] | ["--new"]) => {
            let mut toml = String::new();
            io::stdin().read_to_string(&mut toml).map_err(text)?;
            let config: config::Config = toml::from_str(&toml).map_err(|e| e.to_string())?;
            let _: config::Config = ask(&Request::Save { config: Box::new(config), new: !rest.is_empty() })?;
            Ok(())
        }
        [what @ ("start" | "restart"), name, rest @ ..] if rest.is_empty() || rest[0] == "--" => {
            let name = name.to_string();
            if let [_, new @ ..] = rest {
                let mut config: config::Config = ask(&Request::Get { name: name.clone() })?;
                config.args = new.iter().map(|a| a.to_string()).collect();
                let _: config::Config = ask(&Request::Save { config: Box::new(config), new: false })?;
            }
            let status: Status = ask(&if *what == "start" { Request::Start { name } } else { Request::Restart { name } })?;
            match status.phase {
                Phase::Running if status.changed => say(format!("{} was already running. Restart it to use the new settings.", status.name)),
                Phase::Running => say(format!("{} is running", status.name)),
                _ => Err(format!("{} is not running. {}.", status.name, status.message.unwrap_or_default())),
            }
        }
        ["stop", name] => {
            let status: Status = ask(&Request::Stop { name: name.to_string() })?;
            say(format!("{} has stopped", status.name))
        }
        ["remove", name, rest @ ..] if matches!(rest, [] | ["--files"]) => ask(&Request::Remove { name: name.to_string(), files: !rest.is_empty() }),
        ["logs", name, rest @ ..] => {
            let (mut lines, mut follow) = (100, false);
            let mut rest = rest.iter();
            while let Some(option) = rest.next() {
                match *option {
                    "-f" => follow = true,
                    "-n" => lines = rest.next().and_then(|n| n.parse().ok()).ok_or("-n needs a number")?,
                    other => return Err(format!("Stoker does not know {other}")),
                }
            }
            let request = Request::Logs { name: name.to_string(), lines, follow };
            pass_on(&serde_json::to_string(&request).unwrap(), true)
        }
        [] | ["help" | "--help" | "-h"] => say(HELP.trim_end()),
        _ => Err(HELP.into()),
    }
}

fn say(text: impl std::fmt::Display) -> Result<(), String> {
    println!("{text}");
    Ok(())
}

fn send(request: &str) -> Result<UnixStream, String> {
    let socket = daemon::places().socket;
    let mut stream = UnixStream::connect(socket).map_err(|e| format!("Stoker is not running ({e}). Start it with: sudo systemctl start stoker"))?;
    stream.write_all(format!("{}\n", request.trim()).as_bytes()).map_err(|e| e.to_string())?;
    Ok(stream)
}

fn ask<T: serde::de::DeserializeOwned>(request: &Request) -> Result<T, String> {
    let mut line = String::new();
    BufReader::new(send(&serde_json::to_string(request).unwrap())?).read_line(&mut line).map_err(|e| e.to_string())?;
    match serde_json::from_str(&line) {
        Ok(Answer::Ok(value)) => serde_json::from_value(value).map_err(|e| e.to_string()),
        Ok(Answer::Error { message, .. }) => Err(message),
        Err(_) => Err("Stoker did not answer".into()),
    }
}

/// Hands the answer on as it is, piece by piece, so logs can be followed. `for_people` turns a refusal into plain words.
fn pass_on(request: &str, for_people: bool) -> Result<(), String> {
    let mut stream = send(request)?;
    let mut out = io::stdout().lock();
    let mut buffer = [0u8; 16 * 1024];
    let mut first = true;
    loop {
        let n = stream.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            return Ok(());
        }
        // Log lines start with a date, so only a refusal looks like this.
        if for_people && first && buffer.starts_with(b"{\"error\":") {
            if let Ok(Answer::Error { message, .. }) = serde_json::from_slice(&buffer[..n]) {
                return Err(message);
            }
        }
        first = false;
        if out.write_all(&buffer[..n]).and_then(|()| out.flush()).is_err() {
            return Ok(()); // nobody reads on
        }
    }
}

/// One process that stays is much cheaper on a small Pi than a new one for each look at the list.
fn watch(pause: std::time::Duration) -> Result<(), String> {
    let mut line = String::new();
    loop {
        line.clear();
        BufReader::new(send(&serde_json::to_string(&Request::List).unwrap())?).read_line(&mut line).map_err(|e| e.to_string())?;
        let mut out = io::stdout().lock();
        if out.write_all(line.as_bytes()).and_then(|()| out.flush()).is_err() {
            return Ok(()); // nobody reads on
        }
        std::thread::sleep(pause);
    }
}

fn print_list(list: &List) {
    if list.services.is_empty() {
        println!("No services yet");
    } else {
        println!("{:<20} {:<9} {:<10} {:>8} {:>9} {:>8}  PORTS", "NAME", "STATE", "USER", "UPTIME", "MEMORY", "RESTARTS");
    }
    for s in &list.services {
        let ports: Vec<String> = s.ports.iter().map(u16::to_string).chain(s.forward.iter().map(|f| format!("{}->{}", f.from, f.to))).collect();
        let memory = if s.pid.is_some() { format!("{:.1} MB", s.memory as f64 / 1048576.0) } else { "-".into() };
        let state = format!("{:?}", s.phase).to_lowercase();
        println!("{:<20} {:<9} {:<10} {:>8} {:>9} {:>8}  {}", s.name, state, s.user, s.uptime_s.map_or("-".into(), short), memory, s.restarts, ports.join(" "));
        for c in &s.copies {
            println!("{:<20} {:<9} {:<10} {:>8} {:>6.1} MB {:>8}  {}", format!("  {}.{}", s.name, c.port), format!("{:?}", c.phase).to_lowercase(), "", c.uptime_s.map_or("-".into(), short), c.memory as f64 / 1048576.0, c.restarts, c.port);
        }
        if let Some(message) = &s.message {
            println!("{:<20} {message}", "");
        }
    }
    for (file, why) in &list.broken {
        println!("\n{file} can't be used: {why}");
    }
}

fn short(seconds: u64) -> String {
    match seconds {
        0..60 => format!("{seconds}s"),
        60..3600 => format!("{}m", seconds / 60),
        3600..172800 => format!("{}h", seconds / 3600),
        _ => format!("{}d", seconds / 86400),
    }
}

//! Flue stands in front of the apps on a small device: web addresses, https, load balancing. This is the command line.

mod balance;
mod body;
mod cache;
mod control;
mod files;
mod gate;
mod names;
mod places;
mod proxy;
mod seen;
mod server;
mod settings;
mod stream;
mod tls;
mod world;

use control::{Keeper, Line, Request};
use gate::{Key, KeyFile};
use places::{places, write_whole};
use serde::Deserialize;
use serde_json::{Value, json};
use settings::Settings;
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::process::CommandExt;
use std::process::ExitCode;
use std::rc::Rc;
use std::sync::atomic::Ordering::Relaxed;
use std::time::Duration;
use tokio::signal::unix::{SignalKind, signal};
use tokio::sync::{mpsc, watch};
use world::World;

/// Gives memory back to the system after a rush, which the one of the system library hardly does.
#[global_allocator]
static MEMORY: dlmalloc::GlobalDlmalloc = dlmalloc::GlobalDlmalloc;

const HELP: &str = "Flue gives the apps on this device web addresses, https and load balancing.

  flue serve                      Run it. Stoker or systemd does this for you
  flue check [FILE]               Look for mistakes in the settings
  flue handover                   Let a new version of the program take over, with all ports open
  flue reload                     Use new settings without cutting anybody off
  flue status [--json]            Sites, apps, requests and memory

  flue settings                   The settings as JSON, for other programs
  flue save < JSON                Check, save and use them
  flue watch SECONDS              The status as JSON, again and again

  flue certificates               The certificates it has, as JSON
  flue certificate add NAME       Reads a certificate and its key, as PEM
  flue certificate remove NAME
  flue home-certificate           Add this one to a computer, and it trusts all sites at home

  flue keys                       Who has a key, as JSON
  flue key add NAME               Makes a key and shows it once
  flue key remove NAME
  flue version

Settings: /etc/flue/flue.toml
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
    let places = places();
    let text = |e: io::Error| e.to_string();
    match args {
        ["serve"] => serve(),
        ["version" | "--version"] => say(env!("CARGO_PKG_VERSION")),
        ["check", file @ ..] if file.len() < 2 => {
            let settings = match file {
                [f] => Settings::read(&fs::read_to_string(f).map_err(|e| format!("{f}: {e}"))?)?,
                _ => control::read(&places)?,
            };
            World::new(places, Settings::default())?.prepare(settings, true)?;
            say("All fine")
        }
        ["reload"] => {
            let answer = running()?.ask(Request::Reload)?;
            say(if answer["restart"] == true { "Done. A new number of threads needs a restart" } else { "Done" })
        }
        ["handover"] => {
            let mut line = running()?;
            line.ask(Request::Handover)?;
            line.until_gone();
            let start = std::time::Instant::now();
            while Line::open(&places).is_none_or(|mut l| l.ask(Request::Status).is_err()) {
                if start.elapsed() > Duration::from_secs(10) {
                    return Err("The new program does not answer".into());
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            say("Done")
        }
        ["status", "--json"] => say(&running()?.ask(Request::Status)?.to_string()),
        ["status"] => print_status(&running()?.ask(Request::Status)?),
        ["watch", seconds] => {
            let seconds: u64 = seconds.parse().ok().filter(|s| *s > 0).ok_or("watch needs a number of seconds")?;
            watch(seconds)
        }
        ["settings"] => {
            let settings = control::read(&places)?;
            say(&json!({ "settings": settings, "was": mark(&places.settings) }).to_string())
        }
        ["save"] => {
            let mut json = String::new();
            io::stdin().read_to_string(&mut json).map_err(text)?;
            say(&save(&json)?.to_string())
        }
        ["certificates"] => say(&serde_json::to_string(&tls::list(&places, &control::read(&places)?.sites)).unwrap()),
        ["certificate", "add", name] => {
            let mut pem = Vec::new();
            io::stdin().take(1 << 20).read_to_end(&mut pem).map_err(text)?;
            say(&serde_json::to_string(&tls::keep(&places, name, &pem)?).unwrap())
        }
        ["certificate", "remove", name] if settings::is_file_name(name) => {
            if control::read(&places)?.sites.iter().any(|s| s.certificate.as_deref() == Some(name)) {
                return Err(format!("A site still uses the certificate {name}"));
            }
            fs::remove_file(places.certificates.join(format!("{name}.pem"))).map_err(text)?;
            fs::remove_file(places.certificates.join(format!("{name}.key"))).map_err(text)
        }
        ["home-certificate"] => say(tls::home_root(&places.state)?.trim()),
        ["keys"] => say(&json!(keys()?.keys.iter().map(|k| json!({ "name": k.name, "created": k.created })).collect::<Vec<_>>()).to_string()),
        ["key", "add", name] => {
            let mut file = keys()?;
            if name.is_empty() || name.len() > 60 || !name.bytes().all(|b| (b' '..=b'~').contains(&b)) {
                return Err("A name has 1 to 60 plain letters, digits and signs".into());
            }
            if file.keys.iter().any(|k| k.name == *name) {
                return Err(format!("There is already a key for {name}"));
            }
            let key = gate::new_key()?;
            file.keys.push(Key { name: name.to_string(), hash: gate::hash(&key), created: tls::now() });
            keep_keys(&file)?;
            say(&key)
        }
        ["key", "remove", name] => {
            let mut file = keys()?;
            let before = file.keys.len();
            file.keys.retain(|k| k.name != *name);
            if file.keys.len() == before {
                return Err(format!("There is no key for {name}"));
            }
            keep_keys(&file)
        }
        [] | ["help" | "--help" | "-h"] => say(HELP.trim_end()),
        _ => Err(HELP.into()),
    }
}

/// Whoever reads may stop at any time.
fn say(line: &str) -> Result<(), String> {
    let _ = writeln!(io::stdout(), "{line}");
    Ok(())
}

fn running() -> Result<Line, String> {
    Line::open(&places()).ok_or_else(|| "Flue is not running, or only root may ask it".into())
}

/// Changes with each change of the file.
fn mark(file: &std::path::Path) -> String {
    fs::read_to_string(file).map_or(String::new(), |t| gate::hash(&t)[..16].to_string())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Save {
    settings: Settings,
    /// What the file looked like to the one who changes it. If somebody else changed it meanwhile, we stop.
    #[serde(default)]
    was: Option<String>,
}

fn save(json: &str) -> Result<Value, String> {
    let places = places();
    let new: Save = serde_json::from_str(json).map_err(|e| format!("Flue does not understand these settings: {e}"))?;
    new.settings.check()?;
    if new.was.is_some_and(|w| w != mark(&places.settings)) {
        return Err("Somebody else changed the settings meanwhile. Look again and try once more".into());
    }
    let before = fs::read(&places.settings).ok();
    let text = toml::to_string(&new.settings).map_err(|e| e.to_string())?;
    let failed = |e: io::Error| format!("Can't save the settings: {e}");
    write_whole(&places.settings, text.as_bytes()).map_err(failed)?;
    let answer = Line::open(&places).map_or(Ok(json!({ "restart": false })), |mut l| l.ask(Request::Reload));
    match answer {
        Ok(mut answer) => {
            answer["was"] = mark(&places.settings).into();
            Ok(answer)
        }
        Err(e) => {
            // Flue kept the old ones, so the file has to say the same, or the next start would fail.
            match before {
                Some(text) => write_whole(&places.settings, &text).map_err(failed)?,
                None => fs::remove_file(&places.settings).map_err(failed)?,
            }
            Err(e)
        }
    }
}

fn keys() -> Result<KeyFile, String> {
    match fs::read_to_string(places().keys) {
        Ok(text) => toml::from_str(&text).map_err(|e| e.to_string()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(KeyFile::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn keep_keys(file: &KeyFile) -> Result<(), String> {
    write_whole(&places().keys, toml::to_string(file).unwrap().as_bytes()).map_err(|e| format!("Can't save the keys: {e}"))?;
    Line::open(&places()).map_or(Ok(()), |mut l| l.ask(Request::Reload).map(drop))
}

/// One process that stays is much cheaper on a small Pi than a new one for each look.
fn watch(seconds: u64) -> Result<(), String> {
    let mut line = running()?;
    let mut out = io::stdout().lock();
    loop {
        let status = line.ask(Request::Status)?;
        if writeln!(out, "{status}").and_then(|()| out.flush()).is_err() {
            return Ok(()); // nobody reads on
        }
        std::thread::sleep(Duration::from_secs(seconds));
    }
}

fn print_status(s: &Value) -> Result<(), String> {
    let n = |v: &Value| v.as_u64().unwrap_or(0);
    let mut out = format!(
        "Flue {} with {} of {} connections and {:.1} MB of memory\n",
        s["version"].as_str().unwrap_or(""), n(&s["connections"]), n(&s["max_connections"]), n(&s["memory"]) as f64 / 1048576.0
    );
    let lists = [("sites", "host"), ("forwards", "port"), ("targets", "address")];
    for (list, name) in lists {
        for one in s[list].as_array().into_iter().flatten() {
            let count = if list == "targets" { one } else { &one["count"] };
            let about = if one["down"] == true { "  does not answer" } else { "" };
            let name = one[name].as_str().map_or_else(|| format!("port {}", one[name]), String::from);
            out += &format!("  {name:<32} {:>8} requests {:>6} errors{about}\n", n(&count["requests"]), n(&count["errors"]));
        }
    }
    s["problems"].as_array().into_iter().flatten().for_each(|p| out += &format!("! {}\n", p.as_str().unwrap_or("")));
    say(out.trim_end())
}

fn runtime() -> io::Result<tokio::runtime::Runtime> {
    // The helper thread for slow work comes when there is some, and goes again.
    tokio::runtime::Builder::new_current_thread().enable_all().max_blocking_threads(2).thread_stack_size(256 * 1024).thread_keep_alive(Duration::from_secs(5)).build()
}

/// Tells the next program which ports are open already.
const LEFT: &str = "FLUE_PORTS";

fn serve() -> Result<(), String> {
    let text = |e: io::Error| e.to_string();
    // Later the file there may be another one, and the system would no longer tell the name.
    let program = std::env::current_exe().map_err(text)?;
    let left = control::left_open(&std::env::var(LEFT).unwrap_or_default());
    let places = places();
    let settings = control::read(&places)?;
    let threads = settings.threads.count();
    let world = World::new(places, settings)?;
    let (closing, closed) = watch::channel(false);

    let (senders, mut receivers): (Vec<_>, Vec<_>) = (0..threads).map(|_| mpsc::unbounded_channel()).unzip();
    let first = receivers.remove(0);
    let others: Vec<_> = receivers.into_iter().enumerate().map(|(i, orders)| {
        let (world, closed) = (world.clone(), closed.clone());
        std::thread::Builder::new().name(format!("web {}", i + 2)).stack_size(512 * 1024).spawn(move || {
            let runtime = runtime().expect("a thread needs its runtime");
            tokio::task::LocalSet::new().block_on(&runtime, server::run(world, orders, closed));
        })
    }).collect::<io::Result<_>>().map_err(text)?;

    let runtime = runtime().map_err(text)?;
    let next = tokio::task::LocalSet::new().block_on(&runtime, async {
        let keeper = Rc::new(Keeper::new(world.clone(), senders));
        keeper.start(left)?;
        keeper.clone().listen().await?;
        tokio::task::spawn_local(names::run(world.clone(), keeper.names.subscribe()));
        tokio::task::spawn_local(server::look_after(world.clone()));
        tokio::task::spawn_local(keeper.clone().renew());
        let (mut term, mut int, mut hup) = (signal(SignalKind::terminate()).map_err(text)?, signal(SignalKind::interrupt()).map_err(text)?, signal(SignalKind::hangup()).map_err(text)?);
        println!("Flue {} is ready", env!("CARGO_PKG_VERSION"));
        let again = keeper.clone();
        tokio::task::spawn_local(async move {
            loop {
                tokio::select! {
                    _ = term.recv() => break,
                    _ = int.recv() => break,
                    _ = again.over.notified() => {
                        again.world.followed.store(true, Relaxed);
                        let _ = closing.send(true);
                        return;
                    }
                    _ = hup.recv() => println!("{}", again.reload().map_or_else(|e| format!("The old settings stay: {e}"), |_| "The new settings are in use".into())),
                }
            }
            again.close();
            let _ = closing.send(true);
        });
        server::run(world.clone(), first, closed).await;
        let _ = fs::remove_file(&world.places.socket);
        Ok::<_, String>(world.followed.load(Relaxed).then(|| keeper.leave_open()))
    });
    others.into_iter().for_each(|t| drop(t.join()));
    match next? {
        // The process stays the same one, so whoever looks after it notices nothing.
        Some(ports) => Err(format!("The new program does not start: {}", std::process::Command::new(program).arg("serve").env(LEFT, ports).exec())),
        None => Ok(()),
    }
}

//! How the command line talks to the running Flue: one line of JSON there, one line back, through a file in Flue's own
//! folder that only root and Flue can open.

use crate::balance::Target;
use crate::places::{Places, write_whole};
use crate::server::{self, Order};
use crate::settings::Settings;
use crate::world::{Count, Role, World};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::os::fd::{FromRawFd, IntoRawFd};
use std::os::unix::fs::PermissionsExt;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
use tokio::net::UnixListener;
use tokio::sync::{mpsc, watch};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
pub enum Request {
    Status,
    Reload,
    /// Make room for the program that lies where this one was started from.
    Handover,
}

/// The one who turns new settings into open ports.
pub struct Keeper {
    pub world: Arc<World>,
    threads: Vec<mpsc::UnboundedSender<Order>>,
    /// The open ports. A second hold on each, so that they stay open while one program follows the other.
    open: Mutex<HashMap<u16, Vec<TcpListener>>>,
    /// Wakes the one who hands over.
    pub over: tokio::sync::Notify,
    /// Ports that somebody else has.
    problems: Mutex<Vec<String>>,
    /// Tells the part that answers for names.
    pub names: watch::Sender<()>,
}

impl Keeper {
    pub fn new(world: Arc<World>, threads: Vec<mpsc::UnboundedSender<Order>>) -> Keeper {
        Keeper { world, threads, open: Mutex::default(), over: tokio::sync::Notify::new(), problems: Mutex::default(), names: watch::Sender::new(()) }
    }

    /// Opens what it can, or goes on with what the program before left open. An error means that nothing works.
    pub fn start(&self, mut left: HashMap<u16, Vec<TcpListener>>) -> Result<(), String> {
        let mut problems = Vec::new();
        for port in self.world.plan().settings.ports() {
            let ready = left.remove(&port).filter(|l| l.len() == self.threads.len());
            match ready.map_or_else(|| server::open(port, self.threads.len()), Ok) {
                Ok(list) => self.hand_out(port, list),
                Err(e) => problems.push(e),
            }
        }
        self.world.plan().problems.iter().chain(&problems).for_each(|p| println!("{p}"));
        if self.open.lock().unwrap().is_empty() {
            return Err(if problems.is_empty() { "The settings name no port".into() } else { problems.join(". ") });
        }
        *self.problems.lock().unwrap() = problems;
        self.tell_addresses();
        Ok(())
    }

    fn hand_out(&self, port: u16, list: Vec<TcpListener>) {
        let holds = list.iter().filter_map(|l| l.try_clone().ok()).collect();
        for (thread, listener) in self.threads.iter().zip(list) {
            let _ = thread.send(Order::Open(port, listener));
        }
        self.open.lock().unwrap().insert(port, holds);
    }

    /// Takes the new settings, or keeps all as it is and says why. Open connections go on in any case.
    pub fn reload(&self) -> Result<Value, String> {
        let settings = read(&self.world.places)?;
        let threads = settings.threads.count();
        let plan = self.world.prepare(settings, true)?;
        let wanted: HashSet<u16> = plan.settings.ports().into_iter().collect();
        let has: HashSet<u16> = self.open.lock().unwrap().keys().copied().collect();
        let mut new = Vec::new();
        for port in wanted.difference(&has) {
            new.push((*port, server::open(*port, self.threads.len())?));
        }
        self.world.follow(plan);
        new.into_iter().for_each(|(port, list)| self.hand_out(port, list));
        for port in has.difference(&wanted) {
            self.threads.iter().for_each(|t| drop(t.send(Order::Close(*port))));
            self.open.lock().unwrap().remove(port);
        }
        self.problems.lock().unwrap().clear();
        self.names.send_replace(());
        self.tell_addresses();
        Ok(json!({ "restart": threads != self.threads.len() }))
    }

    /// The settings are for root alone. Where an app can be found is no secret, so any user may read that much.
    fn tell_addresses(&self) {
        let (places, plan) = (&self.world.places, self.world.plan());
        let s = &plan.settings;
        let sites: Vec<Value> = s.sites.iter().map(|s| json!({
            "host": s.host, "app": s.app, "certificate": s.certificate, "route": s.routes.iter().map(|r| json!({ "path": r.path, "to": r.to })).collect::<Vec<_>>(),
        })).collect();
        let forwards: Vec<Value> = s.forwards.iter().map(|f| json!({ "port": f.port, "to": f.to, "app": f.app })).collect();
        let text = json!({ "http": s.http, "https": s.https, "site": sites, "forward": forwards }).to_string();
        let open = |file: &std::path::Path, mode| fs::set_permissions(file, fs::Permissions::from_mode(mode));
        let done = (|| {
            if fs::read_to_string(&places.addresses).ok().as_deref() != Some(text.as_str()) {
                write_whole(&places.addresses, text.as_bytes())?;
            }
            open(&places.addresses, 0o644)?;
            open(&places.state, 0o711) // others may open this file, but not list what else is there
        })();
        if let Err(e) = done {
            println!("{}: {e}", places.addresses.display());
        }
    }

    /// Lets go of all ports, so that a visitor hears at once that nobody is here.
    pub fn close(&self) {
        self.open.lock().unwrap().clear();
    }

    /// Leaves the ports open for the program that comes next, and tells which is which.
    pub fn leave_open(&self) -> String {
        let open = std::mem::take(&mut *self.open.lock().unwrap());
        let all = open.into_iter().flat_map(|(port, list)| list.into_iter().map(move |l| (port, l)));
        let told = all.filter_map(|(port, l)| {
            let fd = l.into_raw_fd();
            (unsafe { libc::fcntl(fd, libc::F_SETFD, 0) } == 0).then(|| format!("{port}={fd}"))
        });
        told.collect::<Vec<_>>().join(",")
    }

    /// With the requests after number `told`.
    fn status(&self, told: &mut u64) -> Value {
        let plan = self.world.plan();
        let n = |v: &AtomicU64| v.load(Relaxed);
        let count = |c: &Count| json!({ "requests": n(&c.requests), "errors": n(&c.errors), "refused": n(&c.refused), "cached": n(&c.cached), "bytes": n(&c.bytes) });
        let target = |t: &Arc<Target>| json!({
            "address": t.address, "down": t.down.load(Relaxed), "active": t.active.load(Relaxed), "requests": n(&t.requests), "errors": n(&t.errors), "millis": n(&t.millis),
        });
        let sites: Vec<Value> = plan.settings.sites.iter().filter_map(|s| plan.site(&s.host).or_else(|| plan.all_sites().find(|p| p.site.host == s.host))).map(|s| {
            json!({ "host": s.site.host, "count": count(&s.count) })
        }).collect();
        let forwards: Vec<Value> = plan.settings.forwards.iter().filter_map(|f| match plan.roles.get(&f.port) {
            Some(Role::Forward(p)) => Some(json!({ "port": f.port, "count": count(&p.count) })),
            _ => None,
        }).collect();
        let mut targets: Vec<Value> = plan.targets.values().map(target).collect();
        targets.sort_by_key(|t| t["address"].to_string());
        let (kept, cache) = self.world.cache.used();
        let problems: Vec<String> = plan.problems.iter().chain(self.problems.lock().unwrap().iter()).cloned().collect();
        json!({
            "version": env!("CARGO_PKG_VERSION"), "uptime_s": self.world.started.elapsed().as_secs(), "threads": self.threads.len(),
            "memory": memory(), "connections": self.world.open.load(Relaxed), "max_connections": plan.settings.max_connections,
            "turned_away": n(&self.world.turned_away), "cache_bytes": cache, "cache_answers": kept,
            "http": plan.settings.http, "https": plan.settings.https, "sites": sites, "forwards": forwards, "targets": targets, "visits": self.world.seen.look(told), "problems": problems,
        })
    }

    pub async fn listen(self: std::rc::Rc<Self>) -> Result<(), String> {
        let socket = &self.world.places.socket;
        let failed = |e: std::io::Error| format!("{}: {e}", socket.display());
        let _ = fs::remove_file(socket);
        let listener = UnixListener::bind(socket).map_err(failed)?;
        fs::set_permissions(socket, fs::Permissions::from_mode(0o600)).map_err(failed)?;
        tokio::task::spawn_local(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let me = self.clone();
                tokio::task::spawn_local(async move {
                    let (read, mut write) = stream.into_split();
                    // One connection may ask again and again, so watching costs no new process each time.
                    let mut lines = tokio::io::BufReader::new(read.take(1 << 20)).lines();
                    let mut told = 0;
                    while let Ok(Some(line)) = lines.next_line().await {
                        let result = match serde_json::from_str(&line) {
                            Ok(Request::Status) => Ok(me.status(&mut told)),
                            Ok(Request::Reload) => me.reload(),
                            Ok(Request::Handover) => Ok(json!({})),
                            Err(e) => Err(format!("Flue does not understand this: {e}")),
                        };
                        let answer = result.map_or_else(|e| json!({ "error": e }), |v| json!({ "ok": v }));
                        if write.write_all(format!("{answer}\n").as_bytes()).await.is_err() {
                            return;
                        }
                        if matches!(serde_json::from_str(&line), Ok(Request::Handover)) {
                            me.over.notify_one();
                        }
                    }
                });
            }
        });
        Ok(())
    }

    /// Certificates get old. Looks once a day, and once soon after the start, when the clock may have been wrong.
    pub async fn renew(self: std::rc::Rc<Self>) {
        let mut pause = Duration::from_secs(600);
        loop {
            tokio::time::sleep(pause).await;
            pause = Duration::from_secs(86_400);
            if self.world.plan().tls.is_some()
                && let Err(e) = self.reload()
            {
                println!("Could not look for new certificates: {e}");
            }
        }
    }
}

/// The ports that the program before this one left open. Only what really is such a port counts.
pub fn left_open(told: &str) -> HashMap<u16, Vec<TcpListener>> {
    let mut left: HashMap<u16, Vec<TcpListener>> = HashMap::new();
    for (port, fd) in told.split(',').filter_map(|one| one.split_once('=')).filter_map(|(p, f)| Some((p.parse::<u16>().ok()?, f.parse::<i32>().ok()?))) {
        if fd <= 2 || unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) } != 0 {
            continue;
        }
        let listener = unsafe { TcpListener::from_raw_fd(fd) };
        if listener.local_addr().is_ok_and(|a| a.port() == port) {
            left.entry(port).or_default().push(listener);
        }
    }
    left
}

/// The settings file. Without one, all is as it comes.
pub fn read(places: &Places) -> Result<Settings, String> {
    match fs::read_to_string(&places.settings) {
        Ok(text) => Settings::read(&text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(e) => Err(format!("{}: {e}", places.settings.display())),
    }
}

/// Bytes of memory in use, or 0 where the system does not tell.
fn memory() -> u64 {
    let pages = fs::read_to_string("/proc/self/statm").ok().and_then(|t| t.split(' ').nth(1)?.parse::<u64>().ok());
    pages.unwrap_or(0) * unsafe { libc::sysconf(libc::_SC_PAGESIZE) } as u64
}

// ---- The other side, for the command line

pub struct Line(BufReader<std::os::unix::net::UnixStream>);

impl Line {
    /// None if Flue does not run.
    pub fn open(places: &Places) -> Option<Line> {
        let stream = std::os::unix::net::UnixStream::connect(&places.socket).ok()?;
        stream.set_read_timeout(Some(Duration::from_secs(20))).ok()?;
        Some(Line(BufReader::new(stream)))
    }

    /// Waits until the program at the other end is gone.
    pub fn until_gone(mut self) {
        let _ = self.0.read_to_end(&mut Vec::new());
    }

    pub fn ask(&mut self, request: Request) -> Result<Value, String> {
        let mut line = String::new();
        let sent = self.0.get_mut().write_all(format!("{}\n", serde_json::to_string(&request).unwrap()).as_bytes());
        sent.and_then(|()| self.0.read_line(&mut line)).map_err(|e| format!("Flue does not answer: {e}"))?;
        let mut answer: Value = serde_json::from_str(&line).map_err(|_| "Flue does not answer")?;
        match answer["error"].as_str() {
            Some(e) => Err(e.into()),
            None => Ok(answer["ok"].take()),
        }
    }
}

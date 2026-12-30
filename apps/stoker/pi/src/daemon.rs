//! The part that keeps running. One thread sleeps in `poll` until a service ended or wrote something, somebody asks
//! for something, or a pause is over. With nothing to do it uses no processor time at all.

use crate::config::Config;
use crate::log::Reader;
use crate::protocol::{Answer, Failure, Kind, List, Phase, Request, Status, Taken};
use crate::service::{After, Service};
use crate::system;
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::fs::{self, DirBuilder, File, Permissions};
use std::io::{self, ErrorKind, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, RawFd};
use std::os::unix::fs::{chown, DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const LONGEST_REQUEST: usize = 256 * 1024;
const MOST_CLIENTS: usize = 64;
/// How often to look whether the service that starts has calmed down.
const LOOK: Duration = Duration::from_secs(1);
/// Below this much CPU time between two looks, it has.
const CALM_MS: u64 = 250;
/// Some are always busy. The others don't wait longer than this for one.
const LONGEST_TURN: Duration = Duration::from_secs(20);
/// A service that runs this long has started well enough to say so.
const STARTED: Duration = Duration::from_millis(800);
/// Reads and writes with a client must get on within this time.
const PATIENCE: Duration = Duration::from_secs(10);

/// Where everything is. Tests move it all into one folder with STOKER_ROOT.
pub struct Places {
    pub services: PathBuf,
    pub apps: PathBuf,
    pub logs: PathBuf,
    pub socket: PathBuf,
    /// The services that ran before an update, one name per line.
    pub resume: PathBuf,
}

pub fn places() -> Places {
    let root = std::env::var_os("STOKER_ROOT").map_or(PathBuf::from("/"), PathBuf::from);
    Places {
        services: root.join("etc/stoker/services"),
        apps: root.join("var/lib/stoker/apps"),
        logs: root.join("var/log/stoker"),
        socket: root.join("run/stoker.sock"),
        resume: root.join("run/stoker.resume"),
    }
}

struct Client {
    stream: UnixStream,
    uid: u32,
    asked: Vec<u8>,
    reply: Vec<u8>,
    state: Talk,
    deadline: Instant,
}

enum Talk {
    Asking,
    /// The answer comes once the service got there.
    Waiting { name: String, goal: Goal },
    Following { name: String, reader: Reader },
    /// Gone when the reply is out.
    Done,
}

#[derive(Clone, Copy, PartialEq)]
enum Goal {
    Started,
    Stopped,
    Removed { files: bool },
}

/// Somebody who waits in the line.
struct InLine {
    name: String,
    /// It runs and shall start over, which happens to one copy at a time.
    again: bool,
}

/// The service that comes up right now. The next one starts when this one has calmed down.
struct Turn {
    name: String,
    again: bool,
    since: Instant,
    look: Instant,
    cpu_ms: u64,
}

struct Daemon {
    places: Places,
    /// Services that start one after the other, as a small Pi has only one core for all of them.
    line: VecDeque<InLine>,
    turn: Option<Turn>,
    services: BTreeMap<String, Service>,
    broken: Vec<(String, String)>,
    clients: Vec<Client>,
    first_pause: Duration,
    quitting: bool,
}

pub fn run() -> io::Result<()> {
    let places = places();
    for (dir, mode) in [(&places.services, 0o700), (&places.apps, 0o755), (&places.logs, 0o700)] {
        DirBuilder::new().recursive(true).mode(mode).create(dir)?;
    }
    fs::create_dir_all(places.socket.parent().unwrap())?;
    let lock = File::options().create(true).append(true).mode(0o600).open(places.socket.with_extension("lock"))?;
    if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(io::Error::other("Stoker already runs"));
    }
    let _ = fs::remove_file(&places.socket);
    let listener = UnixListener::bind(&places.socket)?;
    listener.set_nonblocking(true)?;
    // Everybody may ask. What they may do depends on who they are, which Linux tells us.
    fs::set_permissions(&places.socket, Permissions::from_mode(0o666))?;
    let signals = signals()?;

    let first_pause = std::env::var("STOKER_FIRST_PAUSE_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(1000);
    let mut daemon = Daemon {
        places, line: VecDeque::new(), turn: None, services: BTreeMap::new(), broken: Vec::new(), clients: Vec::new(),
        first_pause: Duration::from_millis(first_pause), quitting: false,
    };
    daemon.load()?;
    // After an update all is as before. After a start of the system, those run that should start with it.
    let before = fs::read_to_string(&daemon.places.resume).ok();
    let _ = fs::remove_file(&daemon.places.resume);
    let wanted = |s: &&mut Service| match &before {
        Some(names) => names.lines().any(|n| n == s.config.name),
        None => s.config.autostart,
    };
    for service in daemon.services.values_mut().filter(wanted) {
        service.line_up();
        daemon.line.push_back(InLine { name: key(&service.config.name, service.copy), again: false });
    }
    daemon.take_turns(Instant::now());
    daemon.serve(&listener, signals)?;
    let _ = fs::remove_file(&daemon.places.socket);
    Ok(())
}

/// Turns the signals we care about into something `poll` can wait for.
fn signals() -> io::Result<File> {
    unsafe {
        let mut set: libc::sigset_t = std::mem::zeroed();
        libc::sigemptyset(&mut set);
        for signal in [libc::SIGCHLD, libc::SIGTERM, libc::SIGINT] {
            libc::sigaddset(&mut set, signal);
        }
        libc::sigprocmask(libc::SIG_BLOCK, &set, std::ptr::null_mut());
        match libc::signalfd(-1, &set, libc::SFD_NONBLOCK | libc::SFD_CLOEXEC) {
            -1 => Err(io::Error::last_os_error()),
            fd => Ok(File::from_raw_fd(fd)),
        }
    }
}

fn watch(fd: RawFd, events: libc::c_short) -> libc::pollfd {
    libc::pollfd { fd, events, revents: 0 }
}

fn fail<T>(kind: Kind, message: impl Into<String>) -> Result<T, Failure> {
    Err((kind, message.into()))
}

impl Daemon {
    fn load(&mut self) -> io::Result<()> {
        for entry in fs::read_dir(&self.places.services)?.flatten() {
            let file = entry.file_name().to_string_lossy().into_owned();
            let Some(name) = file.strip_suffix(".toml") else { continue };
            let read = fs::read_to_string(entry.path()).map_err(|e| e.to_string());
            let config = read.and_then(|t| toml::from_str::<Config>(&t).map_err(|e| e.to_string().trim().to_string()));
            let checked = config.and_then(|c| {
                c.check()?;
                if c.name != name {
                    return Err(format!("The name inside is {}, which does not fit the file", c.name));
                }
                if c.user.is_empty() { Err("It does not say which user to run as".into()) } else { Ok(c) }
            });
            match checked {
                Ok(config) => {
                    self.services.insert(name.into(), self.service(config, None));
                    self.follow_copies(name, Instant::now());
                }
                Err(why) => self.broken.push((file, why)),
            }
        }
        Ok(())
    }

    fn service(&self, config: Config, copy: Option<u16>) -> Service {
        let dir = config.dir.clone().unwrap_or_else(|| self.places.apps.join(&config.name));
        let log = self.places.logs.join(format!("{}.log", key(&config.name, copy)));
        let mut service = Service::new(config, dir, log, self.first_pause);
        service.copy = copy;
        service
    }

    /// Makes the copies fit the settings: new ones start if the service runs, those that nobody wants any more end.
    fn follow_copies(&mut self, name: &str, now: Instant) {
        let Some(main) = self.services.get(name) else { return };
        let (config, runs) = (main.config.clone(), main.is_alive());
        for copy in self.copies_mut(name) {
            copy.unwanted = !copy.copy.is_some_and(|p| config.copies.contains(&p));
            if copy.unwanted {
                copy.stop(After::Rest, now);
            } else {
                copy.config = config.for_copy(copy.copy.unwrap());
            }
        }
        for port in &config.copies {
            let key = key(name, Some(*port));
            if !self.services.contains_key(&key) {
                let mut copy = self.service(config.for_copy(*port), Some(*port));
                if runs {
                    copy.line_up();
                    self.line.push_back(InLine { name: key.clone(), again: false });
                }
                self.services.insert(key, copy);
            }
        }
        self.drop_unwanted();
    }

    fn copies_mut<'a>(&'a mut self, name: &'a str) -> impl Iterator<Item = &'a mut Service> {
        self.services.values_mut().filter(move |s| s.copy.is_some() && s.config.name == name)
    }

    fn drop_unwanted(&mut self) {
        self.services.retain(|_, s| {
            let stays = !s.unwanted || s.is_alive();
            if !stays {
                s.log.remove();
            }
            stays
        });
    }

    fn serve(&mut self, listener: &UnixListener, mut signals: File) -> io::Result<()> {
        let mut list: Vec<libc::pollfd> = Vec::new();
        let mut buffer = vec![0u8; 16 * 1024];
        loop {
            if self.quitting && !self.services.values().any(Service::is_alive) {
                return Ok(());
            }
            let now = Instant::now();
            list.clear();
            list.push(watch(signals.as_raw_fd(), libc::POLLIN));
            list.push(watch(if self.clients.len() < MOST_CLIENTS { listener.as_raw_fd() } else { -1 }, libc::POLLIN));
            for s in self.services.values() {
                let ready = s.output.as_ref().filter(|_| s.read_after.is_none_or(|t| t <= now));
                list.push(watch(ready.map_or(-1, |o| o.as_raw_fd()), libc::POLLIN));
            }
            for c in &self.clients {
                // Without a reason to wake up, poll still tells when they hang up.
                let events = if !c.reply.is_empty() { libc::POLLOUT } else if matches!(c.state, Talk::Asking) { libc::POLLIN } else { 0 };
                list.push(watch(c.stream.as_raw_fd(), events));
            }
            let timeout = self.next_time(now).map_or(-1, |t| {
                // Rounded up, or the last part of a millisecond would be spent going round in circles.
                t.saturating_duration_since(now).as_micros().div_ceil(1000).min(i32::MAX as u128) as i32
            });
            if unsafe { libc::poll(list.as_mut_ptr(), list.len() as libc::nfds_t, timeout) } < 0 {
                let error = io::Error::last_os_error();
                if error.kind() == ErrorKind::Interrupted {
                    continue;
                }
                return Err(error);
            }

            let now = Instant::now();
            let (outputs, clients) = list[2..].split_at(self.services.len());
            for (s, ready) in self.services.values_mut().zip(outputs) {
                if ready.revents != 0 {
                    s.read_output(&mut buffer);
                } else if s.read_after.is_some_and(|t| t <= now) {
                    s.read_after = None;
                }
            }
            let mut ready = clients.iter().map(|c| c.revents);
            let mut talking = std::mem::take(&mut self.clients);
            talking.retain_mut(|c| match ready.next() {
                Some(r) if r & (libc::POLLHUP | libc::POLLERR) != 0 && r & libc::POLLIN == 0 => false,
                Some(r) if r & libc::POLLIN != 0 => self.listen(c, &mut buffer, now),
                _ => true,
            });
            if list[0].revents != 0 {
                self.on_signal(&mut signals, now);
            }
            for s in self.services.values_mut() {
                if s.timer.is_some_and(|t| t <= now) {
                    s.tick(now);
                }
            }
            self.take_turns(now);
            talking.retain_mut(|c| self.talk(c));
            self.clients = talking;
            if list[1].revents != 0 {
                if let Ok((stream, _)) = listener.accept() {
                    if let (Ok(uid), Ok(())) = (peer(&stream), stream.set_nonblocking(true)) {
                        self.clients.push(Client {
                            stream, uid, asked: Vec::new(), reply: Vec::new(), state: Talk::Asking, deadline: now + PATIENCE,
                        });
                    }
                }
            }
        }
    }

    /// The next moment at which something has to happen by itself. None lets us sleep until something does.
    fn next_time(&self, now: Instant) -> Option<Instant> {
        let services = self.services.values().flat_map(|s| [s.timer, s.read_after]).flatten();
        let clients = self.clients.iter().filter_map(|c| match &c.state {
            Talk::Waiting { name, goal: Goal::Started } => self.services.get(name)?.running_since().map(|t| t + STARTED),
            Talk::Waiting { .. } => None,
            Talk::Following { .. } if c.reply.is_empty() => None,
            _ => Some(c.deadline),
        });
        services.chain(clients).chain(self.turn.as_ref().map(|t| t.look)).min().map(|t| t.max(now))
    }

    /// Starts the next service in the line once the last one is up, which shows in the CPU time it takes.
    fn take_turns(&mut self, now: Instant) {
        if self.quitting {
            self.line.clear();
        }
        if let Some(turn) = self.turn.as_mut().filter(|_| !self.line.is_empty()) {
            if turn.look > now {
                return;
            }
            if let Some(service) = self.services.get(&turn.name).filter(|s| s.is_alive()) {
                let used = service.cpu_ms();
                let starts = turn.again && service.running_since().is_none_or(|since| since < turn.since || since.elapsed() < STARTED);
                let busy = starts || used.saturating_sub(turn.cpu_ms) > CALM_MS;
                if busy && (now - turn.since < LONGEST_TURN || service.phase == Phase::Stopping) {
                    (turn.look, turn.cpu_ms) = (now + LOOK, used);
                    return;
                }
            }
            // The new version does not run, so the copies with the old one go on serving.
            if turn.again && !self.services.get(&turn.name).is_some_and(|s| s.running_since().is_some()) {
                let base = turn.name.split('.').next().unwrap_or_default().to_string();
                self.line.retain(|l| !(l.again && l.name.split('.').next() == Some(&base)));
            }
        }
        self.turn = None;
        while let Some(InLine { name, again }) = self.line.pop_front() {
            if let Some(service) = self.services.get_mut(&name).filter(|s| if again { s.is_alive() } else { s.is_lined_up() }) {
                if again { service.stop(After::Start, now) } else { service.start() }
                self.turn = (!self.line.is_empty()).then(|| Turn { name, again, since: now, look: now + LOOK, cpu_ms: 0 });
                return;
            }
        }
    }

    fn on_signal(&mut self, signals: &mut File, now: Instant) {
        let mut info = [0u8; size_of::<libc::signalfd_siginfo>()];
        while signals.read_exact(&mut info).is_ok() {
            let signal = u32::from_ne_bytes(info[..4].try_into().unwrap()) as i32;
            if signal != libc::SIGCHLD && !self.quitting {
                self.quitting = true;
                self.services.values_mut().for_each(|s| s.stop(After::Rest, now));
            }
        }
        for s in self.services.values_mut() {
            if s.has_ended() {
                s.ended();
            }
        }
        self.drop_unwanted();
    }

    /// Takes in what a client sends. False drops it.
    fn listen(&mut self, c: &mut Client, buffer: &mut [u8], now: Instant) -> bool {
        match c.stream.read(buffer) {
            Ok(0) => return false,
            Ok(n) => c.asked.extend_from_slice(&buffer[..n]),
            Err(e) => return e.kind() == ErrorKind::WouldBlock,
        }
        if c.asked.last() != Some(&b'\n') {
            return c.asked.len() < LONGEST_REQUEST;
        }
        let asked = std::mem::take(&mut c.asked);
        let request = serde_json::from_slice(&asked).map_err(|e| (Kind::Invalid, format!("Stoker does not understand this: {e}")));
        c.state = Talk::Done;
        if let Err(e) = request.and_then(|r| self.act(c, r, now)) {
            answer(c, Err(e));
        }
        c.deadline = now + PATIENCE;
        true
    }

    /// Gets answers ready and sends what the client can take. False when it is done.
    fn talk(&mut self, c: &mut Client) -> bool {
        if let Talk::Waiting { name, goal } = &c.state {
            let (name, goal) = (name.clone(), *goal);
            if let Some(result) = self.reached(&name, goal, c.uid) {
                c.state = Talk::Done;
                answer(c, result);
            }
        }
        loop {
            while !c.reply.is_empty() {
                match c.stream.write(&c.reply) {
                    Ok(n) => {
                        c.reply.drain(..n);
                        c.deadline = Instant::now() + PATIENCE;
                    }
                    Err(e) if e.kind() == ErrorKind::WouldBlock => return c.deadline > Instant::now(),
                    Err(_) => return false,
                }
            }
            match &mut c.state {
                Talk::Following { name, reader } => {
                    let Some(service) = self.services.get(name) else { return false };
                    match reader.next(&service.log) {
                        Ok(more) if more.is_empty() => return true,
                        Ok(more) => c.reply = more,
                        Err(_) => return false,
                    }
                }
                Talk::Done => return false,
                Talk::Asking => return c.deadline > Instant::now(),
                Talk::Waiting { .. } => return true,
            }
        }
    }

    fn reached(&mut self, name: &str, goal: Goal, uid: u32) -> Option<Result<serde_json::Value, Failure>> {
        let Some(service) = self.services.get(name) else { return Some(fail(Kind::Missing, "It was removed meanwhile")) };
        let there = match goal {
            Goal::Started => match service.running_since() {
                Some(since) => since.elapsed() >= STARTED,
                None => service.phase != Phase::Stopping,
            },
            _ => !service.is_alive() && (service.copy.is_some() || !self.services.values().any(|s| s.config.name == name && s.is_alive())),
        };
        if !there {
            return None;
        }
        if let Goal::Removed { files } = goal {
            return Some(self.remove(name, files).map(|()| serde_json::Value::Null));
        }
        let mine = may(uid, &service.config);
        Some(Ok(serde_json::to_value(self.status(service, mine)).unwrap()))
    }

    fn status(&self, service: &Service, mine: bool) -> Status {
        let copies: Vec<&Service> = self.services.values().filter(|s| service.copy.is_none() && s.copy.is_some() && !s.unwanted && s.config.name == service.config.name).collect();
        service.status_with(&copies, mine)
    }

    fn act(&mut self, c: &mut Client, request: Request, now: Instant) -> Result<(), Failure> {
        let uid = c.uid;
        let value = match request {
            Request::Version => serde_json::json!({ "version": env!("CARGO_PKG_VERSION") }),
            Request::Node { user } => serde_json::json!({ "node": system::user_named(&user).and_then(|u| system::find_node(&u)) }),
            Request::Ports { ports, name } => serde_json::to_value(self.taken(&ports, &name)?).unwrap(),
            Request::List => {
                let services = self.services.values().filter(|s| s.copy.is_none()).map(|s| self.status(s, may(uid, &s.config))).collect();
                let broken = if uid == own_uid() { self.broken.clone() } else { Vec::new() };
                serde_json::to_value(List { services, broken }).unwrap()
            }
            Request::Get { name } => serde_json::to_value(&self.owned(&name, uid)?.config).unwrap(),
            Request::Save { config, new } => serde_json::to_value(self.save(*config, new, uid)?).unwrap(),
            Request::Logs { name, lines, follow } => {
                let (text, reader) = self.owned(&name, uid)?.log.last(lines).map_err(|e| (Kind::Other, e.to_string()))?;
                c.reply = text;
                if follow {
                    c.state = Talk::Following { name, reader };
                }
                return Ok(());
            }
            Request::Start { name } => {
                self.may_run()?;
                self.owned(&name, uid)?.start();
                let mut waiting = Vec::new();
                for copy in self.copies_mut(&name).filter(|s| !s.is_alive()) {
                    copy.line_up();
                    waiting.push(InLine { name: key(&copy.config.name, copy.copy), again: false });
                }
                self.line.extend(waiting);
                c.state = Talk::Waiting { name, goal: Goal::Started };
                return Ok(());
            }
            Request::Restart { name } => {
                self.may_run()?;
                self.owned(&name, uid)?.stop(After::Start, now);
                // The copies follow one by one, so that there is always somebody to answer.
                let mut waiting = Vec::new();
                for copy in self.copies_mut(&name) {
                    let again = copy.is_alive();
                    if !again {
                        copy.line_up();
                    }
                    waiting.push(InLine { name: key(&copy.config.name, copy.copy), again });
                }
                if !waiting.is_empty() {
                    self.line.retain(|l| !waiting.iter().any(|w| w.name == l.name));
                    self.line.extend(waiting);
                    self.turn = Some(Turn { name: name.clone(), again: true, since: now, look: now + LOOK, cpu_ms: 0 });
                }
                c.state = Talk::Waiting { name, goal: Goal::Started };
                return Ok(());
            }
            Request::Stop { name } => {
                self.owned(&name, uid)?.stop(After::Rest, now);
                self.copies_mut(&name).for_each(|s| s.stop(After::Rest, now));
                c.state = Talk::Waiting { name, goal: Goal::Stopped };
                return Ok(());
            }
            Request::Remove { name, files } => {
                if self.owned(&name, uid)?.copy.is_some() {
                    return fail(Kind::Invalid, "A copy goes by changing the settings of its service");
                }
                self.owned(&name, uid)?.stop(After::Rest, now);
                self.copies_mut(&name).for_each(|s| s.stop(After::Rest, now));
                c.state = Talk::Waiting { name, goal: Goal::Removed { files } };
                return Ok(());
            }
        };
        answer(c, Ok(value));
        Ok(())
    }

    fn may_run(&self) -> Result<(), Failure> {
        if self.quitting { fail(Kind::Other, "Stoker is shutting down") } else { Ok(()) }
    }

    fn owned(&mut self, name: &str, uid: u32) -> Result<&mut Service, Failure> {
        let Some(service) = self.services.get_mut(name) else { return fail(Kind::Missing, format!("There is no service called {name}")) };
        if may(uid, &service.config) {
            return Ok(service);
        }
        fail(Kind::Denied, format!("{name} belongs to {}", service.config.user))
    }

    fn taken(&self, ports: &[u16], name: &str) -> Result<Vec<Taken>, Failure> {
        if ports.len() > 32 {
            return fail(Kind::Invalid, "Ask for 32 ports at most");
        }
        let owner = |port: u16| self.services.values().find(|s| s.config.name != name && (s.holds(port) || s.config.taken_ports().any(|p| p == port)));
        let used: HashSet<u16> = system::listening().into_iter().map(|(port, _)| port).collect();
        let is_free = |port: &u16| !used.contains(port) && !ports.contains(port) && owner(*port).is_none();
        let mine = self.services.get(name);
        let mut offered = Vec::new();
        Ok(ports.iter().filter_map(|&port| {
            let (by, service) = match owner(port) {
                Some(s) => (s.config.name.clone(), true),
                None if !used.contains(&port) || mine.is_some_and(|s| s.holds(port)) => return None,
                None => (system::listener(port)?, false),
            };
            // Another of the low ports would hardly be of use, as they all have a meaning.
            let next = if port < 1024 { 8080 } else { port.saturating_add(1) };
            let free = (next..=u16::MAX).find(|p| is_free(p) && !offered.contains(p));
            offered.extend(free);
            Some(Taken { port, by, service, free })
        }).collect())
    }

    fn save(&mut self, mut config: Config, new: bool, uid: u32) -> Result<Config, Failure> {
        if config.user.is_empty() {
            let Some(user) = system::user_with(uid) else { return fail(Kind::Invalid, "Stoker does not know your user") };
            config.user = user.name;
        }
        config.check().map_err(|e| (Kind::Invalid, e))?;
        let Some(user) = system::user_named(&config.user) else {
            return fail(Kind::Invalid, format!("There is no user {} on this device", config.user));
        };
        if !may(uid, &config) {
            return fail(Kind::Denied, format!("Only root may set up a service for {}", config.user));
        }
        let before = self.services.get(&config.name).map(|s| s.config.clone());
        if let Some(before) = &before {
            if new {
                return fail(Kind::Exists, format!("There is already a service called {}", config.name));
            }
            self.owned(&config.name, uid)?;
            if before.user != config.user || before.dir != config.dir {
                return fail(Kind::Invalid, "The user and folder of a service stay as they are. Remove it and add it again");
            }
        }
        // Otherwise any user could catch what visitors send to the usual ports.
        let had = |port: u16| before.iter().any(|b| b.forward.iter().any(|f| f.from == port));
        if let Some(f) = config.forward.iter().find(|f| f.from < 1024 && uid != 0 && !had(f.from)) {
            return fail(Kind::Denied, format!("Only root may forward port {}", f.from));
        }
        if config.low_ports && uid != 0 && uid != own_uid() && !before.as_ref().is_some_and(|b| b.low_ports) {
            return fail(Kind::Denied, "Only root may let a service open ports below 1024");
        }
        for other in self.services.values().filter(|s| s.config.name != config.name) {
            if let Some(port) = config.taken_ports().find(|p| other.config.taken_ports().any(|q| q == *p)) {
                return fail(Kind::Exists, format!("Port {port} belongs to {}", other.config.name));
            }
        }
        let other = |what: &str| { let what = what.to_string(); move |e: io::Error| (Kind::Other, format!("{what}: {e}")) };
        if before.is_none() && config.dir.is_none() {
            self.make_folder(&config.name, &user).map_err(other("Can't make its folder"))?;
        }
        if let Some(service) = self.services.get_mut(&config.name) {
            service.change_forwards(&config.forward).map_err(|e| (Kind::Exists, e))?;
        }
        let text = toml::to_string(&config).map_err(|e| (Kind::Other, e.to_string()))?;
        write_whole(&self.places.services.join(format!("{}.toml", config.name)), &text).map_err(other("Can't save it"))?;
        self.broken.retain(|(file, _)| *file != format!("{}.toml", config.name));
        match self.services.get_mut(&config.name) {
            Some(service) => service.config = config.clone(),
            None => drop(self.services.insert(config.name.clone(), self.service(config.clone(), None))),
        }
        self.follow_copies(&config.name, Instant::now());
        Ok(config)
    }

    /// A folder left over from an earlier service is used again only if it belongs to the same user.
    fn make_folder(&self, name: &str, user: &system::User) -> io::Result<()> {
        let dir = self.places.apps.join(name);
        match DirBuilder::new().mode(0o750).create(&dir) {
            Ok(()) => chown(&dir, Some(user.uid), Some(user.gid)),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                let about = fs::symlink_metadata(&dir)?;
                if about.is_dir() && about.uid() == user.uid { Ok(()) } else { Err(io::Error::other("it is there and belongs to somebody else")) }
            }
            Err(e) => Err(e),
        }
    }

    fn remove(&mut self, name: &str, files: bool) -> Result<(), Failure> {
        let other = |e: io::Error| (Kind::Other, format!("Can't remove it: {e}"));
        fs::remove_file(self.places.services.join(format!("{name}.toml"))).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(other(e)) })?;
        self.copies_mut(name).for_each(|s| s.unwanted = true);
        self.drop_unwanted();
        let Some(mut service) = self.services.remove(name) else { return Ok(()) };
        service.log.remove();
        // Never a folder that somebody chose, only one that Stoker made. The name was checked when it was saved.
        if files && service.config.dir.is_none() {
            fs::remove_dir_all(self.places.apps.join(name)).or_else(|e| if e.kind() == ErrorKind::NotFound { Ok(()) } else { Err(other(e)) })?;
        }
        Ok(())
    }
}

fn answer(c: &mut Client, result: Result<serde_json::Value, Failure>) {
    let answer = match result {
        Ok(value) => Answer::Ok(value),
        Err((kind, message)) => Answer::Error { kind, message },
    };
    c.reply = serde_json::to_vec(&answer).unwrap();
    c.reply.push(b'\n');
}

/// What a service goes by here. A copy has its port at the end, which no name of a service can have.
fn key(name: &str, copy: Option<u16>) -> String {
    copy.map_or(name.to_string(), |port| format!("{name}.{port}"))
}

fn own_uid() -> u32 {
    unsafe { libc::geteuid() }
}

/// You may change your own services. Root, or whoever runs Stoker, may change all.
fn may(uid: u32, config: &Config) -> bool {
    uid == own_uid() || uid == 0 || system::user_named(&config.user).is_some_and(|u| u.uid == uid)
}

fn peer(stream: &UnixStream) -> io::Result<u32> {
    unsafe {
        let mut who: libc::ucred = std::mem::zeroed();
        let mut size = size_of::<libc::ucred>() as libc::socklen_t;
        let done = libc::getsockopt(stream.as_raw_fd(), libc::SOL_SOCKET, libc::SO_PEERCRED, (&raw mut who).cast(), &mut size);
        if done == 0 { Ok(who.uid) } else { Err(io::Error::last_os_error()) }
    }
}

/// Never leaves half a file behind, not even when the power goes out.
fn write_whole(file: &Path, text: &str) -> io::Result<()> {
    let part = file.with_extension("part");
    let _ = fs::remove_file(&part);
    let mut to = File::options().write(true).create_new(true).mode(0o600).open(&part)?;
    to.write_all(text.as_bytes())?;
    to.sync_all()?;
    fs::rename(part, file)?;
    File::open(file.parent().unwrap())?.sync_all()
}

//! One service: starts it, notices its end and decides what comes next. Nothing here waits. The daemon calls in when
//! something happened.

use crate::config::{Config, Forward, Restart, Runner};
use crate::forward::Forwarding;
use crate::log::Log;
use crate::protocol::{CopyStatus, Phase, Status};
use crate::system::{self, User};
use crate::traffic::Traffic;
use std::fs::{self, File};
use std::io::{self, Read};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

/// A run shorter than this counts as a crash in a row.
const QUICK: Duration = Duration::from_secs(30);
/// After this many of them, Stoker gives up.
const ENOUGH: u32 = 10;
const LONGEST_PAUSE: Duration = Duration::from_secs(30);
const MEMORY_CHECK: Duration = Duration::from_secs(10);
/// Programs often write line by line. Reading their output in batches saves most of the wake-ups.
const BATCH: Duration = Duration::from_millis(50);

/// What to do once it has ended.
#[derive(Clone, Copy, PartialEq)]
pub enum After {
    Rest,
    Start,
}

pub struct Service {
    pub config: Config,
    /// The port of a copy. None for the service itself.
    pub copy: Option<u16>,
    /// A copy that nobody wants any more. It goes once it has ended.
    pub unwanted: bool,
    pub log: Log,
    pub dir: PathBuf,
    pub phase: Phase,
    /// The settings it was started with.
    active: Option<Config>,
    child: Option<Child>,
    group: Option<PathBuf>,
    traffic: Option<Traffic>,
    pub output: Option<File>,
    pub read_after: Option<Instant>,
    forwards: Vec<Forwarding>,
    since: Instant,
    /// When `tick` has something to do.
    pub timer: Option<Instant>,
    after: After,
    crashes: u32,
    restarts: u32,
    message: Option<String>,
    first_pause: Duration,
}

impl Service {
    pub fn new(config: Config, dir: PathBuf, log: PathBuf, first_pause: Duration) -> Self {
        Service {
            config, copy: None, unwanted: false, dir, log: Log::new(log), phase: Phase::Stopped, active: None, child: None, group: None, traffic: None, output: None,
            read_after: None, forwards: Vec::new(), since: Instant::now(), timer: None, after: After::Rest, crashes: 0,
            restarts: 0, message: None, first_pause,
        }
    }

    pub fn is_alive(&self) -> bool {
        self.child.is_some()
    }

    /// When it started, while it runs.
    pub fn running_since(&self) -> Option<Instant> {
        (self.phase == Phase::Running).then_some(self.since)
    }

    /// It shall run, but others go first.
    pub fn line_up(&mut self) {
        (self.phase, self.message, self.timer) = (Phase::Waiting, Some("It starts once the ones before it are up".into()), None);
    }

    /// Still in the line. Whoever starts or stops it by hand takes it out.
    pub fn is_lined_up(&self) -> bool {
        self.phase == Phase::Waiting && self.timer.is_none()
    }

    pub fn cpu_ms(&self) -> u64 {
        system::usage(self.group.as_deref(), &self.members()).cpu_ms
    }

    /// Somebody wants it to run.
    pub fn start(&mut self) {
        if self.is_alive() {
            if self.phase == Phase::Stopping {
                self.after = After::Start;
            }
            return;
        }
        (self.crashes, self.restarts) = (0, 0);
        self.forwards.clear();
        self.attempt();
    }

    /// Somebody wants it to end, or to start over.
    pub fn stop(&mut self, after: After, now: Instant) {
        self.after = after;
        if !self.is_alive() {
            self.rest(Phase::Stopped, None);
            if after == After::Start {
                self.start();
            }
            return;
        }
        if self.phase == Phase::Stopping {
            return;
        }
        self.phase = Phase::Stopping;
        let patience = self.active.as_ref().unwrap_or(&self.config).stop_seconds;
        self.timer = Some(now + Duration::from_secs(patience.into()));
        self.signal(libc::SIGTERM);
    }

    /// The time in `timer` has come.
    pub fn tick(&mut self, now: Instant) {
        self.timer = None;
        match self.phase {
            Phase::Waiting => self.attempt(),
            Phase::Stopping => {
                self.log.note("It did not end in time, so it was killed");
                self.signal(libc::SIGKILL);
            }
            Phase::Running => {
                let Some(limit) = self.active.as_ref().and_then(|c| c.memory_limit_mb) else { return };
                let used = system::usage(self.group.as_deref(), &self.members()).memory >> 20;
                if used > limit.into() {
                    self.log.note(&format!("It uses {used} MB and may use {limit}, so it starts again"));
                    self.restarts += 1;
                    self.stop(After::Start, now);
                } else {
                    self.timer = Some(now + MEMORY_CHECK);
                }
            }
            _ => {}
        }
    }

    fn attempt(&mut self) {
        match self.launch() {
            Ok(()) => {}
            Err(why) => {
                self.log.note(&format!("Could not start: {why}"));
                self.after_crash(why);
            }
        }
    }

    fn launch(&mut self) -> Result<(), String> {
        let config = self.config.clone();
        let user = system::user_named(&config.user).ok_or_else(|| format!("There is no user {} on this device", config.user))?;
        let entry = self.dir.join(&config.entry);
        if !entry.is_file() {
            return Err(format!("{} is not there", entry.display()));
        }
        let mut path = String::from("/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin");
        let mut command = match config.runner {
            Runner::Program => Command::new(&entry),
            Runner::Node => {
                let node = system::find_node(&user).ok_or("Node is not installed on this device")?;
                path = format!("{}:{path}", node.parent().unwrap().display()); // for what the service starts itself
                let mut command = Command::new(node);
                command.arg(&entry);
                command
            }
        };
        for port in &config.ports {
            if let Some(who) = system::listener(*port) {
                return Err(format!("Port {port} is taken by {who}"));
            }
        }
        self.follow_forwards(&config.forward).inspect_err(|_| self.forwards.clear())?;
        command.args(&config.args).env_clear();
        for (key, value) in [("HOME", &user.home), ("USER", &user.name), ("LOGNAME", &user.name), ("SHELL", &user.shell), ("PATH", &path)] {
            command.env(key, value);
        }
        command.env("LANG", "C.UTF-8");
        if let Some(port) = config.ports.first() {
            command.env("PORT", port.to_string());
        }
        command.envs(&config.env);

        let failed = |e: io::Error| format!("The system refused to start it: {e}");
        let (ours, theirs) = pipe().map_err(failed)?;
        command.stdin(Stdio::null()).stdout(theirs.try_clone().map_err(failed)?).stderr(theirs);
        let copy = self.copy.map_or(String::new(), |p| format!(".{p}"));
        self.group = system::own_group().map(|g| g.join(format!("app-{}{copy}", config.name)));
        if let Some(group) = &self.group {
            let _ = fs::create_dir(group);
        }
        let entrance = self.group.as_ref().and_then(|g| File::options().write(true).open(g.join("cgroup.procs")).ok());
        if entrance.is_none() {
            self.group = None;
        } else if !system::tell_firewall() {
            self.log.note("The firewall could not look up this service, so its limits for going out may not hold until the next start");
        }
        // Not worth a word if it fails. Then the list just has no numbers for it.
        self.traffic = self.group.as_ref().and_then(|g| Traffic::count(g).ok());
        enter(&mut command, &self.dir, user, entrance, config.low_ports).map_err(failed)?;

        let child = command.spawn().map_err(|e| match e.raw_os_error() {
            Some(libc::ENOEXEC) => format!("{} is not a program for this device", config.entry),
            Some(libc::EACCES) => format!("{} may not run {}. Check the permissions of the file and its folder", config.user, entry.display()),
            Some(libc::ENOENT) => format!("{} needs system files that are not on this device", config.entry),
            _ => failed(e),
        })?;
        let now = Instant::now();
        self.log.note(&format!("Started as process {}", child.id()));
        self.timer = config.memory_limit_mb.map(|_| now + MEMORY_CHECK);
        (self.child, self.output, self.read_after) = (Some(child), Some(File::from(ours)), None);
        (self.phase, self.since, self.after, self.active) = (Phase::Running, now, After::Rest, Some(config));
        Ok(())
    }

    /// Opens and closes what is needed for these. On a failure, those that were there before stay.
    fn follow_forwards(&mut self, wanted: &[Forward]) -> Result<(), String> {
        let same = |h: &Forwarding, f: &Forward| h.from == f.from && h.to == f.to;
        // One that changes where it leads has to let go of its port first.
        let gone: Vec<Forward> = self.forwards.iter().filter(|h| !wanted.iter().any(|f| same(h, f))).map(|h| Forward { from: h.from, to: h.to }).collect();
        let stay = |h: &Forwarding| !wanted.iter().any(|f| f.from == h.from && !same(h, f));
        self.forwards.retain(stay);
        let mut new = Vec::new();
        for f in wanted.iter().filter(|f| !self.forwards.iter().any(|h| same(h, f))) {
            match Forwarding::start(f.from, f.to) {
                Ok(forwarding) => new.push(forwarding),
                Err(e) => {
                    let who = system::listener(f.from);
                    drop(new);
                    let back = gone.iter().filter(|g| !self.forwards.iter().any(|h| same(h, g))).filter_map(|g| Forwarding::start(g.from, g.to).ok()).collect::<Vec<_>>();
                    self.forwards.extend(back);
                    return Err(who.map_or(format!("Can't listen on port {}: {e}", f.from), |w| format!("Port {} is taken by {w}", f.from)));
                }
            }
        }
        self.forwards.retain(|h| wanted.iter().any(|f| same(h, f)));
        self.forwards.extend(new);
        Ok(())
    }

    /// Forwards are Stoker's own work, so new ones count at once, without a new start.
    pub fn change_forwards(&mut self, wanted: &[Forward]) -> Result<(), String> {
        let Some(active) = &mut self.active else {
            self.forwards.clear(); // it opens them when it starts
            return Ok(());
        };
        if active.forward == wanted {
            return Ok(());
        }
        active.forward = wanted.to_vec();
        self.follow_forwards(wanted).inspect_err(|_| {
            let now = self.forwards.iter().map(|h| Forward { from: h.from, to: h.to }).collect();
            self.active.iter_mut().for_each(|a| a.forward = Vec::clone(&now));
        })
    }

    /// True once the main process has ended. It stays in the process table, so its number can't go to another one yet.
    pub fn has_ended(&self) -> bool {
        let Some(child) = &self.child else { return false };
        unsafe {
            let mut info: libc::siginfo_t = std::mem::zeroed();
            let flags = libc::WEXITED | libc::WNOHANG | libc::WNOWAIT;
            libc::waitid(libc::P_PID, child.id() as libc::id_t, &mut info, flags) == 0 && info.si_pid() != 0
        }
    }

    /// Cleans up after the main process and decides what comes next.
    pub fn ended(&mut self) {
        // What it started must not live on, holding its port. They die at once, so this takes a moment at most.
        for _ in 0..40 {
            let left: Vec<i32> = self.members().into_iter().filter(|p| Some(*p) != self.pid()).collect();
            if left.is_empty() {
                break;
            }
            left.iter().for_each(|p| send(*p, libc::SIGKILL));
            std::thread::sleep(Duration::from_millis(5));
        }
        let mut buffer = [0u8; 16 * 1024];
        self.read_output(&mut buffer);
        (self.output, self.read_after) = (None, None);
        let Some(mut child) = self.child.take() else { return };
        let status = child.wait();
        if let Some(group) = self.group.take() {
            let _ = fs::remove_dir(group);
        }
        (self.active, self.traffic) = (None, None);
        let (how, clean) = status.map_or(("It ended".into(), false), |s| (describe(s), s.success()));
        self.log.note(&how);

        if self.phase == Phase::Stopping {
            if self.after == After::Start {
                self.forwards.clear();
                self.attempt();
            } else {
                self.rest(Phase::Stopped, None);
            }
            return;
        }
        match self.config.restart {
            Restart::OnFailure if clean => self.rest(Phase::Stopped, Some(how)),
            Restart::Never => self.rest(if clean { Phase::Stopped } else { Phase::Failed }, Some(how)),
            _ => {
                if self.since.elapsed() >= QUICK {
                    self.crashes = 0;
                }
                self.after_crash(how);
            }
        }
    }

    fn after_crash(&mut self, why: String) {
        self.crashes += 1;
        if self.crashes >= ENOUGH {
            self.log.note("It keeps ending right after the start, so Stoker gives up");
            return self.rest(Phase::Failed, Some(why));
        }
        self.restarts += 1;
        self.phase = Phase::Waiting;
        self.message = Some(why);
        self.timer = Some(Instant::now() + pause(self.first_pause, self.crashes));
    }

    fn rest(&mut self, phase: Phase, message: Option<String>) {
        self.forwards.clear();
        (self.phase, self.message, self.timer, self.after) = (phase, message, None, After::Rest);
    }

    /// Whether it uses this port right now, by itself or through Stoker.
    pub fn holds(&self, port: u16) -> bool {
        match &self.active {
            Some(active) => active.taken_ports().any(|p| p == port),
            None => !self.forwards.is_empty() && self.config.forward.iter().any(|f| f.from == port),
        }
    }

    fn pid(&self) -> Option<i32> {
        self.child.as_ref().map(|c| c.id() as i32)
    }

    fn members(&self) -> Vec<i32> {
        self.pid().map_or(Vec::new(), |pid| system::members(self.group.as_deref(), pid))
    }

    /// The main process has not been waited for, so none of these numbers can have gone to a stranger.
    fn signal(&self, signal: i32) {
        self.members().into_iter().for_each(|p| send(p, signal));
    }

    /// Moves the output that is there into the log.
    pub fn read_output(&mut self, buffer: &mut [u8]) {
        // Linux keeps 64 KB. Whoever writes more than that at a time is read again at once.
        for _ in 0..8 {
            let Some(output) = &mut self.output else { return };
            match output.read(buffer) {
                Ok(0) => self.output = None, // it closed its output, which it may
                Ok(n) => self.log.write(&buffer[..n]),
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    self.read_after = Some(Instant::now() + BATCH);
                    return;
                }
                Err(_) => self.output = None,
            }
        }
    }

    pub fn status(&self, mine: bool) -> Status {
        let used = system::usage(self.group.as_deref(), &self.members());
        let net = self.traffic.as_ref().and_then(Traffic::bytes);
        let now = Instant::now();
        Status {
            name: self.config.name.clone(),
            title: self.config.title.clone(),
            user: self.config.user.clone(),
            runner: self.config.runner,
            phase: self.phase,
            pid: self.pid(),
            uptime_s: self.child.as_ref().map(|_| self.since.elapsed().as_secs()),
            retry_in_s: self.timer.filter(|_| self.phase == Phase::Waiting).map(|t| t.saturating_duration_since(now).as_secs()),
            restarts: self.restarts,
            message: self.message.clone().filter(|_| self.phase != Phase::Running),
            ports: self.config.ports.clone(),
            copies: Vec::new(),
            forward: self.config.forward.clone(),
            autostart: self.config.autostart,
            memory: used.memory,
            cpu_ms: used.cpu_ms,
            disk_read: used.disk_read,
            disk_write: used.disk_write,
            net_in: net.map(|n| n.0),
            net_out: net.map(|n| n.1),
            dir: self.dir.display().to_string(),
            changed: self.active.as_ref().is_some_and(|a| !a.runs_like(&self.config)),
            mine,
        }
    }

    /// Adds what the copies are up to. The numbers of a service are those of all its copies together.
    pub fn status_with(&self, copies: &[&Service], mine: bool) -> Status {
        let mut all = self.status(mine);
        if copies.is_empty() {
            return all;
        }
        let short = |s: &Service, port: u16| {
            let now = s.status(mine);
            CopyStatus {
                port, phase: now.phase, pid: now.pid, uptime_s: now.uptime_s, retry_in_s: now.retry_in_s, restarts: now.restarts, message: now.message,
                memory: now.memory, cpu_ms: now.cpu_ms, disk_read: now.disk_read, disk_write: now.disk_write, net_in: now.net_in, net_out: now.net_out,
            }
        };
        all.copies.extend(self.config.ports.first().map(|p| short(self, *p)));
        for s in copies {
            let now = s.status(mine);
            all.copies.extend(s.copy.map(|p| short(s, p)));
            all.memory += now.memory;
            all.cpu_ms += now.cpu_ms;
            all.disk_read += now.disk_read;
            all.disk_write += now.disk_write;
            all.net_in = all.net_in.zip(now.net_in).map(|(a, b)| a + b);
            all.net_out = all.net_out.zip(now.net_out).map(|(a, b)| a + b);
            all.changed |= now.changed;
        }
        all
    }
}

fn send(pid: i32, signal: i32) {
    unsafe { libc::kill(pid, signal) }; // it may be gone already
}

fn pause(first: Duration, crashes: u32) -> Duration {
    (first * (1 << (crashes - 1).min(10))).min(LONGEST_PAUSE)
}

fn describe(status: ExitStatus) -> String {
    match (status.code(), status.signal()) {
        (Some(0), _) => "It ended by itself, without an error".into(),
        (Some(code), _) => format!("It ended with error code {code}"),
        (_, Some(libc::SIGKILL)) => "It was killed, maybe because memory ran out".into(),
        (_, Some(libc::SIGSEGV)) => "It crashed on a memory error".into(),
        (_, Some(signal)) => format!("It was ended by signal {signal}"),
        _ => "It ended".into(),
    }
}

/// Our end does not wait, theirs does, as programs expect.
fn pipe() -> io::Result<(OwnedFd, OwnedFd)> {
    let mut ends = [0; 2];
    unsafe {
        if libc::pipe2(ends.as_mut_ptr(), libc::O_CLOEXEC) != 0 {
            return Err(io::Error::last_os_error());
        }
        libc::fcntl(ends[0], libc::F_SETFL, libc::O_NONBLOCK);
        Ok((OwnedFd::from_raw_fd(ends[0]), OwnedFd::from_raw_fd(ends[1])))
    }
}

/// Sets up what the new process does between its birth and the program: its own session and control group, then the
/// user, and only then the folder, so it can't get into one that is closed to that user.
fn enter(command: &mut Command, dir: &Path, user: User, entrance: Option<File>, low_ports: bool) -> io::Result<()> {
    let dir = system::c_string(dir)?;
    let switch = unsafe { libc::geteuid() } != user.uid;
    let check = |result: libc::c_int| if result == 0 { Ok(()) } else { Err(io::Error::last_os_error()) };
    // Only calls that are safe between fork and exec, so no memory is asked for in here.
    unsafe {
        command.pre_exec(move || {
            let mut none: libc::sigset_t = std::mem::zeroed();
            libc::sigemptyset(&mut none);
            libc::sigprocmask(libc::SIG_SETMASK, &none, std::ptr::null_mut());
            libc::setsid();
            if let Some(file) = &entrance {
                libc::write(file.as_raw_fd(), b"0".as_ptr().cast(), 1);
            }
            if switch {
                check(libc::setgroups(user.groups.len() as _, user.groups.as_ptr()))?;
                check(libc::setgid(user.gid))?;
                if low_ports {
                    check(libc::prctl(libc::PR_SET_KEEPCAPS, 1))?;
                }
                check(libc::setuid(user.uid))?;
                if low_ports {
                    keep_low_ports()?;
                }
            }
            libc::umask(0o022);
            check(libc::chdir(dir.as_ptr()))
        });
    }
    Ok(())
}

/// Gives up all of root's rights but one: to open ports below 1024. The program that starts next inherits it.
fn keep_low_ports() -> io::Result<()> {
    // From linux/capability.h
    const VERSION_3: u32 = 0x2008_0522;
    const NET_BIND_SERVICE: u32 = 10;
    #[repr(C)]
    struct Set {
        effective: u32,
        permitted: u32,
        inheritable: u32,
    }
    let one = 1 << NET_BIND_SERVICE;
    let head = [VERSION_3, 0];
    let sets = [Set { effective: one, permitted: one, inheritable: one }, Set { effective: 0, permitted: 0, inheritable: 0 }];
    unsafe {
        if libc::syscall(libc::SYS_capset, head.as_ptr(), sets.as_ptr()) != 0
            || libc::prctl(libc::PR_CAP_AMBIENT, libc::PR_CAP_AMBIENT_RAISE, NET_BIND_SERVICE as libc::c_ulong, 0, 0) != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pauses_grow_up_to_a_limit() {
        let all: Vec<u64> = (1..=9).map(|n| pause(Duration::from_secs(1), n).as_secs()).collect();
        assert_eq!(all, [1, 2, 4, 8, 16, 30, 30, 30, 30]);
    }
}

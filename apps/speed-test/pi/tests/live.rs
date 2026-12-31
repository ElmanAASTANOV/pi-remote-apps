//! Runs the real program against a real server, a real disk and a real connection. scripts/test-pi speed-test does that on Linux.
#![cfg(target_os = "linux")]

use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::process::ExitStatusExt;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// Only one test at a time, as on a real device.
static TURN: Mutex<()> = Mutex::new(());

fn program() -> String {
    std::env::var("SPEED_TEST_BIN").expect("run this with scripts/test-pi speed-test")
}
fn start(question: &Value, server: &str) -> Child {
    let mut child = Command::new(program()).env("SPEED_TEST_SERVER", server).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    writeln!(child.stdin.take().unwrap(), "{question}").unwrap();
    child
}
fn ask(question: &Value, server: &str) -> Value {
    let out = start(question, server).wait_with_output().unwrap();
    assert!(out.status.success() && out.stderr.is_empty() && out.stdout.ends_with(b"\n") && out.stdout.len() < 2 << 20, "{question}: {}", String::from_utf8_lossy(&out.stderr));
    serde_json::from_slice(&out.stdout).unwrap()
}
fn why(says: &Value) -> &str {
    says["error"]["message"].as_str().unwrap_or_else(|| panic!("no error: {says}"))
}

/// A server like the one of Cloudflare. `how` changes what it does.
struct Site {
    at: String,
    got: &'static AtomicU64,
}
impl Site {
    fn new(how: &'static str) -> Self {
        let door = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("localhost:{}", door.local_addr().unwrap().port());
        let got: &AtomicU64 = Box::leak(Box::default());
        std::thread::spawn(move || {
            for stream in door.incoming() {
                std::thread::spawn(move || drop(serve(stream.unwrap(), how, got)));
            }
        });
        Site { at, got }
    }
}
fn serve(mut to: TcpStream, how: &str, got: &AtomicU64) -> std::io::Result<()> {
    let mut from = BufReader::new(to.try_clone()?);
    let (mut first, mut length) = (String::new(), 0u64);
    if from.read_line(&mut first)? == 0 {
        return Ok(());
    }
    loop {
        let mut line = String::new();
        from.read_line(&mut line)?;
        if let Some(n) = line.strip_prefix("Content-Length: ") {
            length = n.trim().parse().unwrap();
        }
        if line == "\r\n" {
            break;
        }
    }
    if how == "tired" {
        to.write_all(b"HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\n\r\n")?;
        std::thread::sleep(Duration::from_millis(500));
        return Ok(());
    }
    // 100 kB each 0.1 s on each of three lines: 24 Mbit/s.
    let pause = || if how == "slow" { std::thread::sleep(Duration::from_millis(100)) };
    let mut some = vec![7; 100_000];
    if let Some(n) = first.strip_prefix("GET /__down?bytes=") {
        let mut left: usize = n.split(' ').next().unwrap().parse().unwrap();
        write!(to, "HTTP/1.1 200 OK\r\nContent-Length: {left}\r\n\r\n")?;
        while left > 0 {
            let n = left.min(some.len());
            to.write_all(&some[..n])?;
            left -= n;
            if how == "breaks" {
                std::thread::sleep(Duration::from_millis(300));
                return Ok(());
            }
            if how == "stands" {
                std::thread::sleep(Duration::from_secs(30));
            }
            pause();
        }
        return Ok(());
    }
    assert!(first.starts_with("POST /__up?bytes="), "{first}");
    while length > 0 {
        let n = from.read(&mut some)? as u64;
        if n == 0 {
            return Ok(());
        }
        got.fetch_add(n, Ordering::Relaxed);
        length -= n;
        if how == "slow" {
            std::thread::sleep(Duration::from_secs_f64(n as f64 / 1e6));
        }
    }
    to.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
}

#[test]
fn says_its_version_and_ends() {
    let run = |word: &str| Command::new(program()).arg(word).output().unwrap();
    assert_eq!(String::from_utf8(run("version").stdout).unwrap().trim(), env!("CARGO_PKG_VERSION"));
    assert!(!run("other").status.success());
}

#[test]
fn answers_what_it_does_not_understand() {
    let _turn = TURN.lock();
    for bad in [json!({ "do": "format" }), json!({}), json!([1])] {
        assert_eq!(ask(&bad, "")["error"]["kind"], "invalid");
    }
    assert_eq!(ask(&json!({ "do": "disk", "at": "/nowhere" }), "")["error"]["kind"], "missing");
}

#[test]
fn tells_what_there_is() {
    let says = ask(&json!({ "do": "about" }), "");
    let about = &says["ok"];
    assert_eq!((&about["server"], &about["most"]["down"], &about["most"]["up"]), (&json!("speed.cloudflare.com"), &json!(60_000_000), &json!(24_000_000)));
    assert!(about["disks"].is_array() && about["link"]["kind"].is_string(), "{says}");
}

#[test]
fn measures_a_line_of_known_speed() {
    let _turn = TURN.lock();
    let site = Site::new("slow");
    for (way, least) in [("down", 15e6), ("up", 10e6)] {
        let begun = Instant::now();
        let says = ask(&json!({ "do": way }), &site.at);
        let bits = says["ok"]["bits"].as_f64().unwrap_or_else(|| panic!("{says}"));
        assert!((least..32e6).contains(&bits), "{way}: {says}");
        assert!(begun.elapsed() < Duration::from_secs(9));
    }
    let used = site.got.load(Ordering::Relaxed);
    assert!((1_000_000..=24_000_000).contains(&used), "{used}");
    let delay = ask(&json!({ "do": "delay" }), &site.at)["ok"]["ms"].as_f64().unwrap();
    assert!(delay < 50.0, "{delay}");
}

#[test]
fn ends_early_on_a_fast_line() {
    let _turn = TURN.lock();
    let site = Site::new("fast");
    let down = ask(&json!({ "do": "down" }), &site.at);
    let up = ask(&json!({ "do": "up" }), &site.at);
    assert!(down["ok"]["bytes"].as_u64().unwrap() <= 60_000_000 && down["ok"]["bits"].as_f64().unwrap() > 32e6, "{down}");
    assert!(up["ok"]["bytes"].as_u64().unwrap() <= 24_010_000 && up["ok"]["bits"].as_f64().unwrap() > 32e6, "{up}");
}

#[test]
fn says_why_the_internet_test_failed() {
    let _turn = TURN.lock();
    let begun = Instant::now();
    assert!(why(&ask(&json!({ "do": "down" }), &Site::new("tired").at)).contains("wants a break"));
    assert!(why(&ask(&json!({ "do": "up" }), &Site::new("tired").at)).contains("wants a break"));
    assert_eq!(why(&ask(&json!({ "do": "down" }), &Site::new("breaks").at)), "The connection broke off");
    let stands = ask(&json!({ "do": "down" }), &Site::new("stands").at);
    assert!(["The connection broke off", "localhost did not answer in time"].contains(&why(&stands)), "{stands}");
    assert_eq!(why(&ask(&json!({ "do": "delay" }), "no.such.name.invalid:80")), "The Pi has no internet at the moment");
    assert!(why(&ask(&json!({ "do": "delay" }), "127.0.0.1:1")).contains("can't be reached"));
    assert!(begun.elapsed() < Duration::from_secs(40), "{:?}", begun.elapsed());
}

#[test]
fn measures_the_way_home() {
    let _turn = TURN.lock();
    // Its answer goes through a connection that somebody else reads at 4 MB in a second, as ssh would.
    let door = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut far = TcpStream::connect(door.local_addr().unwrap()).unwrap();
    let mut near = door.accept().unwrap().0;
    let mut child = start(&json!({ "do": "home" }), "");
    let mut out = child.stdout.take().unwrap();
    let pass = std::thread::spawn(move || {
        let mut some = vec![0; 40_000];
        loop {
            let n = out.read(&mut some).unwrap();
            if n == 0 {
                return;
            }
            near.write_all(&some[..n]).unwrap();
            std::thread::sleep(Duration::from_secs_f64(n as f64 / 4e6));
        }
    });
    let mut all = Vec::new();
    far.read_to_end(&mut all).unwrap();
    pass.join().unwrap();
    assert!(child.wait().unwrap().success() && all.len() < 2 << 20);
    let says: Value = serde_json::from_slice(&all).unwrap();
    let ok = &says["ok"];
    let written = ok["written"].as_u64().unwrap();
    assert_eq!(ok["fill"].as_str().unwrap().len() as u64, written);
    assert!(written > 1_500_000);
    // Without a word from the kernel, the window measures. That is so in qemu.
    let Some(bits) = ok["bits"].as_f64() else { return println!("the kernel says nothing about connections here") };
    assert!((20e6..34e6).contains(&bits), "{bits}");
    assert_eq!(ok["link"]["kind"], "other");
}

#[test]
fn ends_when_nobody_reads() {
    let _turn = TURN.lock();
    let mut child = start(&json!({ "do": "home" }), "");
    drop(child.stdout.take());
    let begun = Instant::now();
    let ended = child.wait().unwrap();
    assert!(ended.signal().is_none() && !ended.success() && begun.elapsed() < Duration::from_secs(20));
}

#[test]
fn reads_and_writes_a_disk_and_leaves_nothing() {
    let _turn = TURN.lock();
    let about = ask(&json!({ "do": "about" }), "");
    let Some(disk) = about["ok"]["disks"].as_array().unwrap().iter().find(|d| d["writable"] == true) else { return println!("no disk to write to here: {about}") };
    let room = std::env::var("HOME").unwrap();
    let count = || fs::read_dir(&room).unwrap().count();
    let before = count();
    let begun = Instant::now();
    let says = ask(&json!({ "do": "disk", "at": disk["at"] }), "");
    for name in ["write", "read", "smallWrite", "smallRead"] {
        assert!(says["ok"][name].as_f64().is_some_and(|n| n > 0.0), "{name}: {says}");
    }
    assert!(count() == before && begun.elapsed() < Duration::from_secs(20));
}

/// All that it says on the way, and what it says last.
fn hear(question: &Value, server: &str) -> (Vec<Value>, Value) {
    let mut child = Command::new(program()).env("SPEED_TEST_SERVER", server).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    // The input stays open, as while somebody looks.
    let mut to = child.stdin.take().unwrap();
    writeln!(to, "{question}").unwrap();
    let mut all: Vec<Value> = BufReader::new(child.stdout.take().unwrap()).lines().map(|l| serde_json::from_str(&l.unwrap()).unwrap()).collect();
    child.wait().unwrap();
    drop(to);
    let last = all.pop().unwrap();
    (all, last)
}

#[test]
fn tells_how_it_goes_on_the_way() {
    let _turn = TURN.lock();
    let site = Site::new("slow");
    let (all, last) = hear(&json!({ "do": "down", "live": true }), &site.at);
    assert!(all[0]["ok"]["id"].is_number(), "{}", all[0]);
    let speeds: Vec<f64> = all.iter().filter_map(|l| l["ok"]["speed"].as_f64()).collect();
    assert!(speeds.len() > 5 && speeds.iter().all(|s| *s < 60e6), "{speeds:?}");
    assert!(last["ok"]["done"]["bits"].as_f64().unwrap() > 10e6, "{last}");
    let (all, last) = hear(&json!({ "do": "down", "live": true }), "no.such.name.invalid:80");
    assert!(all[0]["ok"]["id"].is_number() && last["error"]["kind"] == "missing", "{last}");
}

#[test]
fn tells_each_step_of_a_disk() {
    let _turn = TURN.lock();
    let about = ask(&json!({ "do": "about" }), "");
    let Some(disk) = about["ok"]["disks"].as_array().unwrap().iter().find(|d| d["writable"] == true) else { return println!("no disk to write to here: {about}") };
    let (all, last) = hear(&json!({ "do": "disk", "at": disk["at"], "live": true }), "");
    let mut steps: Vec<_> = all.iter().filter_map(|l| l["ok"]["step"].as_str()).collect();
    steps.dedup();
    assert_eq!(steps, ["write", "read", "smallWrite", "smallRead"]);
    assert!(last["ok"]["done"]["write"].is_number(), "{last}");
}

#[test]
fn ends_when_nobody_looks_any_more() {
    let _turn = TURN.lock();
    let site = Site::new("slow");
    let mut child = Command::new(program()).env("SPEED_TEST_SERVER", &site.at).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut to = child.stdin.take().unwrap();
    writeln!(to, "{}", json!({ "do": "down", "live": true })).unwrap();
    std::thread::sleep(Duration::from_millis(800));
    assert!(child.try_wait().unwrap().is_none());
    drop(to);
    std::thread::sleep(Duration::from_millis(700));
    assert!(child.try_wait().unwrap().is_some(), "it goes on without anybody");
}

#[test]
fn waits_for_the_other_computer() {
    let _turn = TURN.lock();
    let site = Site::new("slow");
    let first = start(&json!({ "do": "down" }), &site.at);
    std::thread::sleep(Duration::from_millis(700));
    let begun = Instant::now();
    assert!(ask(&json!({ "do": "delay" }), &site.at)["ok"]["ms"].is_number());
    assert!(begun.elapsed() > Duration::from_secs(3), "both measured at once");
    assert!(first.wait_with_output().unwrap().status.success());
}

/// The most memory it had, from what the kernel says when it ends.
#[test]
fn needs_little_memory() {
    let _turn = TURN.lock();
    let site = Site::new("fast");
    let at = &ask(&json!({ "do": "about" }), "")["ok"]["disks"][0]["at"];
    for name in ["about", "down", "up", "disk", "home"] {
        let mut child = start(&json!({ "do": name, "at": at }), &site.at);
        let mut out = child.stdout.take().unwrap();
        std::thread::spawn(move || std::io::copy(&mut out, &mut std::io::sink()));
        let mut most = 0;
        while child.try_wait().unwrap().is_none() {
            let status = fs::read_to_string(format!("/proc/{}/status", child.id())).unwrap_or_default();
            let own = |n: &str| status.lines().find_map(|l| l.strip_prefix(n)?.trim().split(' ').next()?.parse::<u64>().ok()).unwrap_or(0);
            most = most.max(own("RssAnon:") + own("RssFile:"));
            std::thread::sleep(Duration::from_millis(2));
        }
        println!("{name}: {:.1} MB with all it reads", most as f64 / 1000.0);
        // qemu itself needs more.
        assert!(program().ends_with("zero") || most < 5000, "{name}: {most} kB");
    }
}

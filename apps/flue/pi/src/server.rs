//! The threads and their ports.

use crate::body::Error;
use crate::proxy::{self, Pool, Visit, connect};
use crate::stream::{Line, Stream};
use crate::seen::One;
use crate::world::{ForwardPlan, Role, World};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{self, ErrorKind};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener};
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::Ordering::Relaxed;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, watch};
use tokio::time::timeout;

/// How long a visitor may stay without asking for anything.
const IDLE: Duration = Duration::from_secs(30);

pub enum Order {
    Open(u16, TcpListener),
    Close(u16),
}

/// Opens a port, once for each thread, so that Linux shares the visitors out between them.
pub fn open(port: u16, threads: usize) -> Result<Vec<TcpListener>, String> {
    let one = |ip: IpAddr| -> io::Result<TcpListener> {
        use socket2::{Domain, Socket, Type};
        let address = SocketAddr::from((ip, port));
        let socket = Socket::new(Domain::for_address(address), Type::STREAM, None)?;
        socket.set_nonblocking(true)?;
        if ip.is_ipv6() {
            socket.set_only_v6(false)?;
        }
        socket.set_reuse_address(true)?;
        if threads > 1 {
            socket.set_reuse_port(true)?;
        }
        socket.bind(&address.into())?;
        socket.listen(256)?;
        Ok(socket.into())
    };
    // The IPv6 one takes IPv4 too, unless the device has IPv6 turned off.
    let both = || one(Ipv6Addr::UNSPECIFIED.into()).or_else(|e| match e.kind() {
        ErrorKind::AddrInUse | ErrorKind::PermissionDenied => Err(e),
        _ => one(Ipv4Addr::UNSPECIFIED.into()),
    });
    (0..threads).map(|_| both()).collect::<io::Result<_>>().map_err(|e| match e.kind() {
        ErrorKind::AddrInUse => format!("Port {port} is taken by another program"),
        ErrorKind::PermissionDenied => format!("Flue may not open port {port}. Ports below 1024 need a permission from the system"),
        _ => format!("Can't open port {port}: {e}"),
    })
}

/// The work of one thread. It ends once `closing` says so and the visitors are through.
pub async fn run(world: Arc<World>, mut orders: mpsc::UnboundedReceiver<Order>, mut closing: watch::Receiver<bool>) {
    let pool = Pool::default();
    let ports: Rc<RefCell<HashMap<u16, tokio::task::JoinHandle<()>>>> = Rc::default();
    loop {
        tokio::select! {
            order = orders.recv() => match order {
                Some(Order::Open(port, listener)) => {
                    let task = tokio::task::spawn_local(listen(world.clone(), port, listener, pool.clone(), closing.clone()));
                    ports.borrow_mut().insert(port, task);
                }
                Some(Order::Close(port)) => drop(ports.borrow_mut().remove(&port).map(|t| t.abort())),
                None => return,
            },
            _ = closing.changed() => break,
        }
    }
    ports.borrow_mut().drain().for_each(|(_, t)| t.abort());
    let gone = async {
        while world.open.load(Relaxed) > 0 {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    // Whoever comes while one program follows the other waits outside, so that must be short.
    let most = if world.followed.load(Relaxed) { 2 } else { 8 };
    let _ = timeout(Duration::from_secs(most), gone).await;
}

async fn listen(world: Arc<World>, port: u16, listener: TcpListener, pool: Pool, closing: watch::Receiver<bool>) {
    let Ok(listener) = tokio::net::TcpListener::from_std(listener) else { return };
    loop {
        world.room().await;
        let (line, from) = match listener.accept().await {
            Ok(new) => new,
            Err(_) => {
                tokio::time::sleep(Duration::from_millis(100)).await; // such as too many open files
                continue;
            }
        };
        let ip = from.ip().to_canonical();
        let Some(seat) = world.seat(ip) else { continue };
        let plan = world.plan();
        let Some(role) = plan.roles.get(&port).cloned() else { continue };
        let _ = line.set_nodelay(true);
        // Finds out about visitors who left without a word.
        let _ = socket2::SockRef::from(&line).set_tcp_keepalive(&socket2::TcpKeepalive::new().with_time(Duration::from_secs(60)).with_interval(Duration::from_secs(20)));
        let (world, pool, closing) = (world.clone(), pool.clone(), closing.clone());
        tokio::task::spawn_local(async move {
            match role {
                Role::Forward(f) => forward(world, f, port, ip, Stream::new(Line::Plain(line), seat)).await,
                Role::Http => web(world, pool, ip, false, Stream::new(Line::Plain(line), seat), closing).await,
                Role::Https => {
                    let Some(tls) = plan.tls.clone() else { return };
                    drop(plan);
                    if let Ok(Ok(line)) = timeout(Duration::from_secs(10), tokio_rustls::TlsAcceptor::from(tls).accept(line)).await {
                        web(world, pool, ip, true, Stream::new(Line::Secure(Box::new(line)), seat), closing).await;
                    }
                }
            }
        });
    }
}

async fn web(world: Arc<World>, pool: Pool, ip: IpAddr, secure: bool, line: Stream, mut closing: watch::Receiver<bool>) {
    let visit = Rc::new(Visit { world, pool, ip, secure, to: RefCell::default() });
    let service = hyper::service::service_fn(move |request| proxy::answer(visit.clone(), request));
    let connection = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(IDLE).max_buf_size(16 * 1024)
        .serve_connection(TokioIo::new(line), service).with_upgrades();
    let mut connection = std::pin::pin!(connection);
    let done: Result<(), Error> = tokio::select! {
        r = connection.as_mut() => r.map_err(Into::into),
        _ = closing.wait_for(|c| *c) => {
            connection.as_mut().graceful_shutdown();
            connection.await.map_err(Into::into)
        }
    };
    let _ = done; // the visitor hung up, which they may
}

/// Passes on a port as it is, web or not.
async fn forward(world: Arc<World>, plan: Arc<ForwardPlan>, port: u16, ip: IpAddr, mut visitor: Stream) {
    plan.count.requests.fetch_add(1, Relaxed);
    let mut tried = Vec::new();
    while let Some(active) = plan.group.pick(ip, &tried) {
        let target = active.0.clone();
        let start = Instant::now();
        match connect(&target.address).await {
            Ok(mut app) => {
                target.down.store(false, Relaxed);
                // What goes on inside is not ours to read. It may not even be the web.
                if world.seen.is_watched() {
                    world.seen.add(One { at: format!(":{port}"), method: String::new(), path: String::new(), to: Some(target.address.clone()), status: 0, took: start.elapsed() });
                }
                if let Ok((_, out)) = tokio::io::copy_bidirectional_with_sizes(&mut visitor, &mut app, 8192, 8192).await {
                    plan.count.bytes.fetch_add(out, Relaxed);
                }
                return;
            }
            Err(_) => {
                target.errors.fetch_add(1, Relaxed);
                if !target.down.swap(true, Relaxed) {
                    println!("{} does not answer", target.address);
                    world.fell.notify_one();
                }
                tried.push(target);
            }
        }
    }
    plan.count.errors.fetch_add(1, Relaxed);
}

/// Looks after apps that are down, and those that have a page to ask how they are. With neither, it sleeps.
pub async fn look_after(world: Arc<World>) {
    loop {
        let plan = world.plan();
        let mut pages: HashMap<&str, (&str, &str)> = HashMap::new();
        for site in plan.all_sites() {
            for route in &site.routes {
                if let Some(page) = &route.route.health {
                    let host = if site.site.host.starts_with('*') { "localhost" } else { site.site.host.as_str() };
                    pages.extend(route.group.targets.iter().map(|t| (t.address.as_str(), (page.as_str(), host))));
                }
            }
        }
        let mut any_down = false;
        for target in plan.targets.values() {
            let was_down = target.down.load(Relaxed);
            let page = pages.get(target.address.as_str());
            if !was_down && page.is_none() {
                continue;
            }
            let fine = match page {
                Some((page, host)) => asks_well(&target.address, page, host).await,
                None => connect(&target.address).await.is_ok(),
            };
            any_down |= !fine;
            if target.down.swap(!fine, Relaxed) == fine {
                println!("{} {}", target.address, if fine { "answers again" } else { "is not well" });
            }
        }
        if any_down {
            tokio::time::sleep(Duration::from_secs(3)).await;
        } else if pages.is_empty() {
            world.fell.notified().await;
        } else {
            let _ = timeout(Duration::from_secs(10), world.fell.notified()).await;
        }
    }
}

async fn asks_well(address: &str, page: &str, host: &str) -> bool {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let ask = async {
        let mut line: TcpStream = connect(address).await.ok()?;
        line.write_all(format!("GET {page} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: Flue\r\nConnection: close\r\n\r\n").as_bytes()).await.ok()?;
        let mut start = [0; 12];
        line.read_exact(&mut start).await.ok()?;
        (start.starts_with(b"HTTP/1.") && matches!(start[9], b'2' | b'3')).then_some(())
    };
    matches!(timeout(Duration::from_secs(5), ask).await, Ok(Some(())))
}

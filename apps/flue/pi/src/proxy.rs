//! One request: finds its site and route, checks who asks, and passes it on to an app.

use crate::balance::{Active, Target};
use crate::body::{Counted, Out, Passing, Squeezed, Upload, whole};
use crate::cache::{self, Taking};
use crate::files;
use crate::gate;
use crate::seen::{self, One};
use crate::world::{Plan, RoutePlan, SitePlan, Who, World, owner};
use hyper::body::{Body, Incoming};
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::{Method, Request, Response, StatusCode, Uri, Version};
use hyper_util::rt::TokioIo;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::convert::Infallible;
use std::net::IpAddr;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::Duration;
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::time::{Instant, sleep_until, timeout};

pub type Sender = hyper::client::conn::http1::SendRequest<Upload>;

/// An app on the same network that takes longer than this to pick up is down.
const PICK_UP: Duration = Duration::from_secs(3);
/// Node hangs up after 5 seconds. Going first means that no request meets a connection that is just closing.
const REST: Duration = Duration::from_secs(4);
const SPARE: usize = 8;

type Waiting = Vec<(Sender, Instant)>;
/// Connections to apps that wait for the next request. Each thread has its own.
#[derive(Clone, Default)]
pub struct Pool(Rc<RefCell<HashMap<String, Waiting>>>);

impl Pool {
    pub fn keep(&self, address: &str, sender: Sender) {
        if sender.is_closed() {
            return;
        }
        let mut all = self.0.borrow_mut();
        let list = all.entry(address.into()).or_default();
        if list.len() >= SPARE {
            list.remove(0);
        }
        list.push((sender, Instant::now()));
        if list.len() == 1 {
            // Hangs up on what nobody used again.
            let (pool, address) = (self.clone(), address.to_string());
            tokio::task::spawn_local(async move {
                loop {
                    let Some(next) = pool.0.borrow().get(&address).and_then(|l| l.first()).map(|(_, since)| *since + REST) else { return };
                    sleep_until(next).await;
                    let mut all = pool.0.borrow_mut();
                    let Some(list) = all.get_mut(&address) else { return };
                    list.retain(|(s, since)| since.elapsed() < REST && !s.is_closed());
                    if list.is_empty() {
                        all.remove(&address);
                        return;
                    }
                }
            });
        }
    }

    async fn take(&self, address: &str) -> Option<Sender> {
        loop {
            let (mut sender, since) = self.0.borrow_mut().get_mut(address)?.pop()?;
            // The end of the last answer may still be on its way through.
            if since.elapsed() < REST && matches!(timeout(Duration::from_millis(100), sender.ready()).await, Ok(Ok(()))) {
                return Some(sender);
            }
        }
    }
}

pub async fn connect(address: &str) -> std::io::Result<TcpStream> {
    let line = timeout(PICK_UP, TcpStream::connect(address)).await??;
    line.set_nodelay(true)?;
    Ok(line)
}

/// What a connection knows about the visitor at its other end.
pub struct Visit {
    pub world: Arc<World>,
    pub pool: Pool,
    pub ip: IpAddr,
    pub secure: bool,
    /// The copy that got the request of this moment.
    pub to: RefCell<Option<Arc<Target>>>,
}

/// A short answer from Flue itself.
pub fn say(status: StatusCode, text: &str) -> Response<Out> {
    page(status, status.canonical_reason().unwrap_or(""), text)
}

fn page(status: StatusCode, name: &str, text: &str) -> Response<Out> {
    let page = format!(
        "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>{name}</title>\
        <style>body{{font:17px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;color-scheme:light dark;margin:0 24px}}\
        h1{{font-size:28px;margin:0}}p{{opacity:.65;margin:8px 0}}</style><h1>{name}</h1><p>{text}</p>\n"
    );
    let mut answer = Response::new(whole(page));
    *answer.status_mut() = status;
    answer.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    answer.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    answer
}

pub async fn answer(visit: Rc<Visit>, request: Request<Incoming>) -> Result<Response<Out>, Infallible> {
    let plan = visit.world.plan();
    let start = Instant::now();
    let line = plan.settings.log_requests.then(|| format!("{} {} {}", request.method(), host_of(&request).unwrap_or_default(), request.uri()));
    let seen = visit.world.seen.is_watched().then(|| {
        let at = plan.site(&host_of(&request)?)?.site.host.clone();
        Some((at, request.method().to_string(), seen::short(request.uri().path())))
    }).flatten();
    let mut answer = site(&visit, &plan, request).await;
    let to = visit.to.take();
    if let Some((at, method, path)) = seen {
        visit.world.seen.add(One { at, method, path, to: to.map(|t| t.address.clone()), status: answer.status().as_u16(), took: start.elapsed() });
    }
    if let Some(line) = line {
        // Control signs in an address could play tricks on whoever reads the log. The library lets none through.
        println!("{} {line} {} {} ms", visit.ip, answer.status().as_u16(), start.elapsed().as_millis());
    }
    if visit.world.is_crowded() && answer.status() != StatusCode::SWITCHING_PROTOCOLS {
        answer.headers_mut().insert(header::CONNECTION, HeaderValue::from_static("close"));
    }
    Ok(answer)
}

/// The name of the site, in small letters and without a port.
fn host_of(request: &Request<Incoming>) -> Option<String> {
    let host = match request.uri().host() {
        Some(h) => h,
        None => {
            let mut all = request.headers().get_all(header::HOST).iter();
            let host = all.next()?.to_str().ok()?;
            if all.next().is_some() {
                return None;
            }
            match host.rsplit_once(':') {
                Some((h, port)) if port.bytes().all(|b| b.is_ascii_digit()) => h,
                _ => host,
            }
        }
    };
    Some(host.trim_end_matches('.').to_ascii_lowercase()).filter(|h| !h.is_empty())
}

/// The path as apps understand it in the end, with all %41 turned into letters. None for one that tries tricks: an app
/// might see another page behind it than we do, one that needs a key.
fn clean(path: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(path.len());
    let mut rest = path.bytes();
    while let Some(b) = rest.next() {
        bytes.push(if b == b'%' {
            let digit = |b: u8| (b as char).to_digit(16);
            (digit(rest.next()?)? * 16 + digit(rest.next()?)?) as u8
        } else {
            b
        });
    }
    let text = String::from_utf8(bytes).ok()?;
    if !text.starts_with('/') || text.contains(char::is_control) || text.contains('\\') || text.split('/').any(|p| p == "." || p == "..") {
        return None;
    }
    if !text.contains("//") {
        return Some(text);
    }
    let mut once = String::with_capacity(text.len());
    text.chars().for_each(|c| if c != '/' || !once.ends_with('/') { once.push(c) });
    Some(once)
}

/// Also when it is written in other letters, as some apps don't mind that.
fn leads_to(start: &str, path: &str) -> bool {
    path.get(..start.len()).is_some_and(|p| p.eq_ignore_ascii_case(start)) && matches!(path.as_bytes().get(start.len()), None | Some(b'/'))
}

pub fn accepts(asked: &HeaderMap, coding: &str) -> bool {
    cache::words(asked, header::ACCEPT_ENCODING).iter().any(|w| {
        let mut parts = w.split(';');
        let quality = |p: &str| p.trim().strip_prefix("q=").and_then(|q| q.parse::<f32>().ok());
        parts.next().map(str::trim) == Some(coding) && parts.find_map(quality) != Some(0.0)
    })
}

async fn site(visit: &Visit, plan: &Arc<Plan>, request: Request<Incoming>) -> Response<Out> {
    let Some(host) = host_of(&request) else { return say(StatusCode::BAD_REQUEST, "The request names no site.") };
    if let Some(answer) = trust(visit, plan, &request) {
        return answer;
    }
    let Some(site) = plan.site(&host).cloned() else { return say(StatusCode::NOT_FOUND, "Flue runs here, but it knows no site with this name.") };
    site.count.requests.fetch_add(1, Relaxed);
    let add = |n: &AtomicU64| {
        n.fetch_add(1, Relaxed);
    };

    let Some(path) = clean(request.uri().path()) else { return say(StatusCode::BAD_REQUEST, "This address can't be read.") };
    if site.site.certificate.is_some() && !visit.secure && !site.site.http_too {
        let port = if plan.settings.https == 443 { String::new() } else { format!(":{}", plan.settings.https) };
        let rest = request.uri().path_and_query().map_or("/", |p| p.as_str());
        let mut there = say(StatusCode::PERMANENT_REDIRECT, "This site uses https.");
        match HeaderValue::from_str(&format!("https://{host}{port}{rest}")) {
            Ok(to) => drop(there.headers_mut().insert(header::LOCATION, to)),
            Err(_) => return say(StatusCode::BAD_REQUEST, "This address can't be read."),
        }
        return there;
    }
    if site.site.certificate.is_none() && visit.secure {
        return say(StatusCode::MISDIRECTED_REQUEST, "This site only uses http.");
    }

    let method = request.method().clone();
    let asked = request.headers();
    let squeeze = site.site.compress && method != Method::HEAD && accepts(asked, "gzip");
    let route = site.routes.iter().position(|r| leads_to(&r.start, &path));
    let mut answer = match (route, &site.folder) {
        (Some(i), _) => {
            let route = &site.routes[i];
            match gate(visit, plan, route, &request) {
                Err(no) => {
                    add(&site.count.refused);
                    *no
                }
                Ok(name) => {
                    let key = may_keep(route, &host, visit.secure, squeeze, &request);
                    if let Some(kept) = key.as_ref().filter(|_| !cache::words(asked, header::CACHE_CONTROL).iter().any(|w| w == "no-cache" || w == "max-age=0")).and_then(|k| visit.world.cache.get(k)) {
                        add(&site.count.cached);
                        site.count.bytes.fetch_add(kept.body.len() as u64, Relaxed);
                        return from_cache(&kept, asked, method == Method::HEAD);
                    }
                    let changes = route.route.cache && !matches!(method, Method::GET | Method::HEAD | Method::OPTIONS);
                    let page = page_key(&host, visit.secure, request.uri());
                    let answer = pass(visit, &site, route, &path, &host, name, squeeze && key.is_some(), request).await;
                    if changes && answer.status().as_u16() < 400 {
                        visit.world.cache.forget(&page);
                    }
                    let fresh = key.zip((answer.status() == StatusCode::OK && method == Method::GET).then(|| cache::fresh_for(answer.headers())).flatten());
                    return finish(visit, &site, answer, squeeze, fresh);
                }
            }
        }
        (None, Some(folder)) => files::answer(folder, site.site.single_page, &method, path, request.uri().path_and_query().map_or("/", |p| p.as_str()), asked).await,
        // A name can be there first, and what it opens comes later.
        (None, None) if site.site.routes.is_empty() => page(StatusCode::NOT_FOUND, "This address works", "Nothing is connected to it yet."),
        (None, None) => say(StatusCode::NOT_FOUND, "Nothing answers at this address."),
    };
    if route.is_some() {
        answer.headers_mut().remove(header::CONNECTION);
    }
    finish(visit, &site, answer, squeeze, None)
}

/// Tells devices at home how to trust the certificates we make, under whatever name they come. Nobody else sees it.
fn trust(visit: &Visit, plan: &Plan, request: &Request<Incoming>) -> Option<Response<Out>> {
    let what = request.uri().path().strip_prefix("/.flue/")?;
    let trust = plan.trust.as_ref().filter(|_| gate::is_home(visit.ip) && matches!(*request.method(), Method::GET | Method::HEAD))?;
    let (kind, body) = match what {
        "trust" => ("text/html; charset=utf-8", trust.page.clone()),
        "flue-home.crt" => ("application/x-x509-ca-cert", trust.certificate.clone()),
        "ok" if visit.secure => ("text/plain", String::new()),
        _ => return None,
    };
    let mut answer = Response::new(whole(body));
    answer.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    answer.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Some(answer)
}

/// Lets a request in, or says why not. Gives the name of the key, if one was needed.
fn gate(visit: &Visit, plan: &Plan, route: &RoutePlan, request: &Request<Incoming>) -> Result<Option<String>, Box<Response<Out>>> {
    let mut name = None;
    if route.route.api_key {
        let Some(owner) = key_in(request.headers()).and_then(|k| owner(plan, k)) else {
            let mut no = say(StatusCode::UNAUTHORIZED, "This address needs a key.");
            no.headers_mut().insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
            return Err(Box::new(no));
        };
        name = Some(owner.clone());
    }
    if let Some(limit) = &route.limit {
        let who = name.clone().map_or_else(|| Who::Visitor(gate::visitor(visit.ip)), Who::Key);
        if let Some(wait) = limit.ask(who, std::time::Instant::now()) {
            let mut no = say(StatusCode::TOO_MANY_REQUESTS, "That was a bit too often. Try again in a moment.");
            no.headers_mut().insert(header::RETRY_AFTER, wait.as_secs().max(1).into());
            return Err(Box::new(no));
        }
    }
    Ok(name)
}

const API_KEY: HeaderName = HeaderName::from_static("x-api-key");

fn key_in(headers: &HeaderMap) -> Option<&str> {
    let text = |name| headers.get(name).and_then(|v: &HeaderValue| v.to_str().ok());
    text(API_KEY).or_else(|| {
        let (kind, key) = text(header::AUTHORIZATION)?.split_once(' ')?;
        kind.eq_ignore_ascii_case("bearer").then_some(key.trim())
    })
}

fn page_key(host: &str, secure: bool, uri: &Uri) -> String {
    format!("{} {host} {} ", if secure { 's' } else { 'p' }, uri.path_and_query().map_or("/", |p| p.as_str()))
}

/// The name of this answer in the cache, if it may be there at all.
fn may_keep(route: &RoutePlan, host: &str, secure: bool, squeeze: bool, request: &Request<Incoming>) -> Option<String> {
    let h = request.headers();
    let ok = route.route.cache && !route.route.api_key && matches!(*request.method(), Method::GET | Method::HEAD) && cache::may_ask(h)
        && !h.contains_key(header::RANGE) && !h.contains_key(header::UPGRADE) && request.body().is_end_stream();
    ok.then(|| format!("{}{squeeze}", page_key(host, secure, request.uri())))
}

fn from_cache(kept: &cache::Kept, asked: &HeaderMap, head: bool) -> Response<Out> {
    let mut answer = Response::new(whole(""));
    *answer.headers_mut() = kept.headers.clone();
    answer.headers_mut().insert(header::AGE, kept.age_now().as_secs().into());
    if cache::has_it(asked, &kept.headers) {
        *answer.status_mut() = StatusCode::NOT_MODIFIED;
        answer.headers_mut().remove(header::CONTENT_LENGTH);
    } else {
        answer.headers_mut().insert(header::CONTENT_LENGTH, kept.body.len().into());
        if !head {
            *answer.body_mut() = whole(kept.body.clone());
        }
    }
    answer
}

/// The last steps for every answer: make it smaller, count it, keep it.
fn finish(visit: &Visit, site: &SitePlan, mut answer: Response<Out>, squeeze: bool, fresh: Option<(String, Duration)>) -> Response<Out> {
    if answer.status().is_server_error() {
        site.count.errors.fetch_add(1, Relaxed);
    }
    if answer.status() == StatusCode::SWITCHING_PROTOCOLS {
        return answer;
    }
    if site.site.compress && is_text(&answer) {
        let h = answer.headers_mut();
        if !cache::words(h, header::VARY).iter().any(|v| v == "accept-encoding" || v == "*") {
            h.append(header::VARY, HeaderValue::from_static("accept-encoding"));
        }
        // When both turns are taken, sending it as it is beats waiting.
        if let Some(turn) = squeeze.then(|| visit.world.squeezing.clone().try_acquire_owned().ok()).flatten() {
            h.remove(header::CONTENT_LENGTH);
            h.remove(header::ACCEPT_RANGES);
            h.insert(header::CONTENT_ENCODING, HeaderValue::from_static("gzip"));
            // It is no longer the same byte for byte.
            let weak = h.get(header::ETAG).and_then(|e| e.to_str().ok()).filter(|e| !e.starts_with("W/")).and_then(|e| HeaderValue::from_str(&format!("W/{e}")).ok());
            weak.and_then(|e| h.insert(header::ETAG, e));
            answer = answer.map(|from| Box::pin(Squeezed::new(from, turn)) as Out);
        }
    }
    let taking = fresh.map(|(key, time)| Taking::new(visit.world.cache.clone(), key, answer.headers(), time));
    answer.map(|from| Box::pin(Counted { from, count: site.count.clone(), taking }) as Out)
}

/// Worth making smaller, and allowed to.
fn is_text(answer: &Response<Out>) -> bool {
    let h = answer.headers();
    let kind = h.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    let text = kind.starts_with("text/") && kind != "text/event-stream" || kind.ends_with("+json") || kind.ends_with("+xml")
        || ["application/json", "application/javascript", "application/xml", "application/wasm", "application/x-ndjson"].contains(&kind.as_str());
    let size = answer.body().size_hint().exact();
    text && answer.status() == StatusCode::OK && size.is_none_or(|s| s >= 1024) && !h.contains_key(header::CONTENT_ENCODING)
        && !cache::words(h, header::CACHE_CONTROL).iter().any(|w| w == "no-transform")
}

/// Headers that are only meant for the next one in the line.
fn drop_own(headers: &mut HeaderMap) {
    let named: Vec<HeaderName> = cache::words(headers, header::CONNECTION).iter().filter_map(|n| n.parse().ok()).collect();
    for name in named {
        headers.remove(name);
    }
    for name in ["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "transfer-encoding", "upgrade"] {
        headers.remove(name);
    }
}

fn down(visit: &Visit, target: &Target) {
    target.errors.fetch_add(1, Relaxed);
    if !target.down.swap(true, Relaxed) {
        println!("{} does not answer", target.address);
        visit.world.fell.notify_one();
    }
}

#[allow(clippy::too_many_arguments)]
async fn pass(visit: &Visit, site: &SitePlan, route: &RoutePlan, path: &str, host: &str, key: Option<String>, for_cache: bool, mut request: Request<Incoming>) -> Response<Out> {
    let wants = request.headers().get(header::UPGRADE).cloned().filter(|_| cache::words(request.headers(), header::CONNECTION).iter().any(|w| w == "upgrade"));
    let visitor_line = wants.is_some().then(|| hyper::upgrade::on(&mut request));
    let (parts, body) = request.into_parts();

    let limit = route.route.max_body_mb.map_or(u64::MAX, |mb| mb as u64 * 1024 * 1024);
    if body.size_hint().lower() > limit {
        return say(StatusCode::PAYLOAD_TOO_LARGE, "That is larger than this address takes.");
    }
    let mut headers = parts.headers;
    drop_own(&mut headers);
    // What visitors say about themselves here is worth nothing, so it goes.
    for name in ["x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-forwarded-port", "x-forwarded-prefix", "x-real-ip", "forwarded", "x-api-client"] {
        headers.remove(name);
    }
    let ip = HeaderValue::from_str(&visit.ip.to_string()).unwrap();
    headers.insert("x-real-ip", ip.clone());
    headers.insert("x-forwarded-for", ip);
    headers.insert("x-forwarded-proto", HeaderValue::from_static(if visit.secure { "https" } else { "http" }));
    if let Some(host) = headers.get(header::HOST).cloned().or_else(|| HeaderValue::from_str(host).ok()) {
        headers.insert("x-forwarded-host", host.clone());
        headers.insert(header::HOST, host);
    }
    if let Some(name) = key {
        // The app learns who it is, but not the key.
        if headers.remove(API_KEY).is_none() {
            headers.remove(header::AUTHORIZATION);
        }
        headers.extend(HeaderValue::from_str(&name).ok().map(|n| (HeaderName::from_static("x-api-client"), n)));
    }
    if for_cache || route.route.cache {
        // Otherwise the cache would need one copy for each way in which browsers ask.
        headers.remove(header::ACCEPT_ENCODING);
    }
    if let Some(what) = &wants {
        headers.insert(header::CONNECTION, HeaderValue::from_static("upgrade"));
        headers.insert(header::UPGRADE, what.clone());
    }

    let query = parts.uri.query().map_or(String::new(), |q| format!("?{q}"));
    let own = parts.uri.path();
    let there = if route.route.strip && !route.start.is_empty() {
        headers.extend(HeaderValue::from_str(&route.route.path).ok().map(|p| (HeaderName::from_static("x-forwarded-prefix"), p)));
        // If the start is written in an odd way, the app gets the path as we understand it.
        let rest = if leads_to(&route.start, own) { own[route.start.len()..].to_string() } else { encoded(&path[route.start.len()..]) };
        format!("/{}{query}", rest.trim_start_matches('/'))
    } else {
        format!("{own}{query}")
    };
    let Ok(uri) = there.parse::<Uri>() else { return say(StatusCode::BAD_REQUEST, "This address can't be read.") };

    let moved = Rc::new(Cell::new(Instant::now()));
    let too_large = Rc::new(Cell::new(false));
    let build = |headers: HeaderMap, from: Option<Incoming>| {
        let mut r = Request::new(Upload { from, left: limit, moved: moved.clone(), too_large: too_large.clone(), wait: None });
        (*r.method_mut(), *r.uri_mut(), *r.version_mut(), *r.headers_mut()) = (parts.method.clone(), uri.clone(), Version::HTTP_11, headers);
        r
    };
    // Requests that change nothing and carry nothing can go out a second time.
    let again = (matches!(parts.method, Method::GET | Method::HEAD) && body.is_end_stream()).then(|| headers.clone());
    let mut next = build(headers, Some(body).filter(|b| !b.is_end_stream()));
    let mut tried: Vec<Arc<Target>> = Vec::new();

    let (mut answer, active, sender) = loop {
        let Some(active) = route.group.pick(visit.ip, &tried) else {
            visit.to.take();
            return say(StatusCode::BAD_GATEWAY, "The app behind this address does not answer. Maybe it is just starting.");
        };
        let target = active.0.clone();
        visit.to.replace(Some(target.clone()));
        let (mut sender, used) = match visit.pool.take(&target.address).await {
            Some(sender) => (sender, true),
            None => match open(&target.address).await {
                Ok(sender) => (sender, false),
                Err(_) => {
                    down(visit, &target);
                    tried.push(target);
                    continue;
                }
            },
        };
        let start = Instant::now();
        moved.set(start);
        let mut sent = Box::pin(sender.try_send_request(next));
        // A long upload may take its time. Only the app has to answer soon after it.
        let result = loop {
            let until = moved.get() + Duration::from_secs(route.route.timeout_seconds.into());
            tokio::select! {
                r = &mut sent => break Some(r),
                () = sleep_until(until), if until > Instant::now() => {}
                else => break None,
            }
            if moved.get() + Duration::from_secs(route.route.timeout_seconds.into()) <= Instant::now() {
                break None;
            }
        };
        drop(sent);
        match result {
            Some(Ok(answer)) => {
                target.down.store(false, Relaxed);
                target.millis.fetch_add(start.elapsed().as_millis() as u64, Relaxed);
                break (answer, active, sender);
            }
            None => {
                target.errors.fetch_add(1, Relaxed);
                return say(StatusCode::GATEWAY_TIMEOUT, "The app behind this address takes too long.");
            }
            Some(Err(mut e)) => {
                if too_large.get() {
                    return say(StatusCode::PAYLOAD_TOO_LARGE, "That is larger than this address takes.");
                }
                // A connection that was used before may have closed just now. That says nothing about the app.
                if let Some(back) = e.take_message() {
                    next = back;
                } else if let Some(headers) = &again {
                    next = build(headers.clone(), None);
                } else {
                    target.errors.fetch_add(1, Relaxed);
                    return say(StatusCode::BAD_GATEWAY, "The app behind this address broke off.");
                }
                if !used {
                    target.errors.fetch_add(1, Relaxed);
                    tried.push(target);
                }
            }
        }
    };
    let status = answer.status();
    if status.is_server_error() {
        active.0.errors.fetch_add(1, Relaxed);
    }
    if status == StatusCode::SWITCHING_PROTOCOLS {
        return switch(answer, visitor_line, active, site);
    }
    drop_own(answer.headers_mut());
    let pool = visit.pool.clone();
    answer.map(|from| Box::pin(Passing { from, sender: Some(sender), pool, active }) as Out)
}

/// Puts back the %41 for what may not stand in an address.
fn encoded(path: &str) -> String {
    path.bytes().map(|b| if b.is_ascii_alphanumeric() || b"/-_.~!$&'()*+,;=:@".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

async fn open(address: &str) -> Result<Sender, crate::body::Error> {
    let line = connect(address).await?;
    let (sender, connection) = hyper::client::conn::http1::Builder::new().max_buf_size(32 * 1024).handshake(TokioIo::new(line)).await?;
    tokio::task::spawn_local(async move { drop(connection.with_upgrades().await) });
    Ok(sender)
}

/// From here on both sides talk as they like, as WebSockets do.
fn switch(mut answer: Response<Incoming>, visitor: Option<hyper::upgrade::OnUpgrade>, active: Active, site: &SitePlan) -> Response<Out> {
    let Some(visitor) = visitor else { return say(StatusCode::BAD_GATEWAY, "The app behind this address gave an odd answer.") };
    let app = hyper::upgrade::on(&mut answer);
    let count = site.count.clone();
    tokio::task::spawn_local(async move {
        let _active = active;
        let (Ok(visitor), Ok(app)) = tokio::join!(visitor, app) else { return };
        let ((from_visitor, mut to_visitor), (from_app, mut to_app)) = (tokio::io::split(TokioIo::new(visitor)), tokio::io::split(TokioIo::new(app)));
        let (mut from_visitor, mut from_app) = (BufReader::with_capacity(4096, from_visitor), BufReader::with_capacity(4096, from_app));
        // Once one of them leaves, there is nobody left to talk to.
        tokio::select! {
            _ = tokio::io::copy_buf(&mut from_visitor, &mut to_app) => {}
            out = tokio::io::copy_buf(&mut from_app, &mut to_visitor) => {
                count.bytes.fetch_add(out.unwrap_or(0), Relaxed);
                let _ = to_visitor.shutdown().await;
            }
        }
    });
    answer.map(|_| whole(""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_through_odd_addresses() {
        assert_eq!(clean("/a/b").unwrap(), "/a/b");
        assert_eq!(clean("//a///b/").unwrap(), "/a/b/");
        assert_eq!(clean("/%61pi/%C3%BC").unwrap(), "/api/ü");
        for bad in ["/a/../b", "/a/%2e%2E/b", "/a%2f..%2fb", "/a/./b", "/%", "/%4", "/%zz", "/a%00", "/a%0d%0ab", "/a%5cb", "*", "", "/%ff"] {
            assert_eq!(clean(bad), None, "{bad}");
        }
    }

    #[test]
    fn finds_the_route() {
        assert!(leads_to("", "/anything") && leads_to("/api", "/api") && leads_to("/api", "/API/x"));
        assert!(!leads_to("/api", "/apis") && !leads_to("/api", "/ap") && !leads_to("/api", "/aüi"));
        assert_eq!(encoded("/a b/ü?"), "/a%20b/%C3%BC%3F");
    }

    #[test]
    fn reads_what_the_browser_takes() {
        let asked = |v: &'static str| HeaderMap::from_iter([(header::ACCEPT_ENCODING, HeaderValue::from_static(v))]);
        assert!(accepts(&asked("deflate, gzip;q=0.8, br"), "gzip"));
        assert!(!accepts(&asked("gzip;q=0, br"), "gzip") && !accepts(&asked("identity"), "gzip"));
    }
}

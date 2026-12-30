//! What all threads share: the settings in a form that answers quickly, the counters, and the seats for connections.

use crate::balance::{Group, Target};
use crate::cache::Cache;
use crate::gate::{self, KeyFile, Limiter};
use crate::places::Places;
use crate::seen::Seen;
use crate::settings::{Route, Settings, Site};
use crate::tls;
use rustls::ServerConfig;
use rustls::crypto::CryptoProvider;
use rustls::server::ProducesTickets;
use std::collections::HashMap;
use std::fs;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;
use tokio::sync::{Notify, Semaphore};

#[derive(Default)]
pub struct Count {
    pub requests: AtomicU64,
    /// Answers of 500 and above.
    pub errors: AtomicU64,
    /// Turned away: no key, or too many requests.
    pub refused: AtomicU64,
    pub cached: AtomicU64,
    pub bytes: AtomicU64,
}

/// What asks for a limit: a visitor, or somebody with a key.
#[derive(Clone, PartialEq, Eq, Hash)]
pub enum Who {
    Visitor(IpAddr),
    Key(String),
}

pub struct RoutePlan {
    pub route: Route,
    /// The path in small letters, without a / at the end.
    pub start: String,
    pub group: Group,
    pub limit: Option<Limiter<Who>>,
}

pub struct SitePlan {
    pub site: Site,
    /// The real place of the folder, without links.
    pub folder: Option<PathBuf>,
    /// The longest path first.
    pub routes: Vec<RoutePlan>,
    pub count: Arc<Count>,
}

pub struct ForwardPlan {
    pub group: Group,
    pub count: Arc<Count>,
}

#[derive(Clone)]
pub enum Role {
    Http,
    Https,
    Forward(Arc<ForwardPlan>),
}

pub struct Plan {
    pub settings: Settings,
    pub roles: HashMap<u16, Role>,
    sites: HashMap<String, Arc<SitePlan>>,
    /// For names that start with anything, such as "*.example.com".
    wild: Vec<(String, Arc<SitePlan>)>,
    any: Option<Arc<SitePlan>>,
    pub tls: Option<Arc<ServerConfig>>,
    /// Only there if a site uses a certificate of our own.
    pub trust: Option<tls::Trust>,
    /// The hash of each key, and its name.
    pub keys: HashMap<String, String>,
    pub targets: HashMap<String, Arc<Target>>,
    /// What does not work, although the settings are fine.
    pub problems: Vec<String>,
}

impl Plan {
    pub fn site(&self, host: &str) -> Option<&Arc<SitePlan>> {
        let wild = || self.wild.iter().find(|(end, _)| host.strip_suffix(end.as_str()).is_some_and(|l| !l.is_empty())).map(|(_, s)| s);
        self.sites.get(host).or_else(wild).or(self.any.as_ref())
    }
    pub fn all_sites(&self) -> impl Iterator<Item = &Arc<SitePlan>> {
        self.sites.values().chain(self.wild.iter().map(|(_, s)| s)).chain(&self.any)
    }
}

/// Things that stay for as long as Flue runs.
pub struct World {
    pub places: Places,
    pub started: Instant,
    plan: RwLock<Arc<Plan>>,
    pub cache: Arc<Cache>,
    pub seen: Seen,
    /// Two texts at a time. Each takes a quarter of a megabyte.
    pub squeezing: Arc<Semaphore>,
    pub open: AtomicU32,
    freed: Notify,
    visitors: Mutex<HashMap<IpAddr, u32>>,
    /// Visitors who came when no seat was free, or who took too many.
    pub turned_away: AtomicU64,
    /// Somebody was found to be down, so the one who looks after that should look.
    pub fell: Notify,
    /// Another program takes this one's place.
    pub followed: AtomicBool,
    provider: Arc<CryptoProvider>,
    tickets: Arc<dyn ProducesTickets>,
}

impl World {
    /// At the start, a site with a broken certificate must not keep the others from running.
    pub fn new(places: Places, settings: Settings) -> Result<Arc<World>, String> {
        let provider = Arc::new(tls::provider());
        let tickets = rustls::crypto::aws_lc_rs::Ticketer::new().map_err(|e| e.to_string())?;
        let empty = Plan {
            settings: Settings::default(), roles: HashMap::new(), sites: HashMap::new(), wild: Vec::new(), any: None, tls: None, trust: None, keys: HashMap::new(),
            targets: HashMap::new(), problems: Vec::new(),
        };
        let world = World {
            places, started: Instant::now(), plan: RwLock::new(Arc::new(empty)), cache: Arc::default(), seen: Seen::new(), squeezing: Arc::new(Semaphore::new(2)), open: AtomicU32::new(0),
            freed: Notify::new(), visitors: Mutex::default(), turned_away: AtomicU64::new(0), fell: Notify::new(), followed: AtomicBool::new(false), provider, tickets,
        };
        let plan = world.prepare(settings, false)?;
        world.follow(plan);
        Ok(Arc::new(world))
    }

    pub fn plan(&self) -> Arc<Plan> {
        self.plan.read().unwrap().clone()
    }

    /// Works out new settings. What is there already goes on counting. With `strict`, any problem is a reason to say no.
    pub fn prepare(&self, settings: Settings, strict: bool) -> Result<Plan, String> {
        let old = self.plan();
        let mut problems = Vec::new();
        let mut problem = |what: String| if strict { Err(what) } else { problems.push(what); Ok(()) };

        let mut targets: HashMap<String, Arc<Target>> = HashMap::new();
        let mut group = |to: &[String], balance| {
            let list = to.iter().map(|a| {
                targets.entry(a.clone()).or_insert_with(|| old.targets.get(a).cloned().unwrap_or_else(|| Arc::new(Target::new(a)))).clone()
            }).collect();
            Group::new(list, balance)
        };

        let mut roles = HashMap::new();
        for f in &settings.forwards {
            let count = match old.roles.get(&f.port) {
                Some(Role::Forward(o)) => o.count.clone(),
                _ => Arc::default(),
            };
            roles.insert(f.port, Role::Forward(Arc::new(ForwardPlan { group: group(&f.to, f.balance), count })));
        }

        let keys = match fs::read_to_string(&self.places.keys) {
            Ok(text) => match toml::from_str::<KeyFile>(&text) {
                Ok(file) => file.keys.into_iter().map(|k| (k.hash, k.name)).collect(),
                Err(e) => problem(format!("The keys can't be read: {}", e.message())).map(|()| HashMap::new())?,
            },
            Err(_) => HashMap::new(),
        };

        let (mut sites, mut wild, mut any) = (HashMap::new(), Vec::new(), None);
        let mut chooser = tls::Chooser::default();
        for site in &settings.sites {
            if let Some(name) = &site.certificate {
                match tls::load(&self.provider, &self.places, name, &site.host) {
                    Ok(key) => chooser.add(&site.host, key),
                    Err(e) => problem(e)?,
                }
            }
            let folder = match &site.files {
                None => None,
                Some(f) => match fs::canonicalize(f) {
                    Ok(real) if real.is_dir() => Some(real),
                    Ok(_) => problem(format!("{} is not a folder", f.display())).map(|()| None)?,
                    Err(e) => problem(format!("Flue can't open the folder {}: {e}", f.display())).map(|()| None)?,
                },
            };
            let mut routes: Vec<RoutePlan> = site.routes.iter().map(|r| RoutePlan {
                start: r.path.trim_end_matches('/').to_ascii_lowercase(), group: group(&r.to, r.balance), limit: r.requests_per_minute.map(Limiter::new), route: r.clone(),
            }).collect();
            routes.sort_by_key(|r| std::cmp::Reverse(r.start.len()));
            let count = old.all_sites().find(|o| o.site.host == site.host).map(|o| o.count.clone()).unwrap_or_default();
            let plan = Arc::new(SitePlan { site: site.clone(), folder, routes, count });
            match site.host.strip_prefix('*') {
                Some("") => any = Some(plan),
                Some(end) => wild.push((end.to_string(), plan)),
                None => drop(sites.insert(site.host.clone(), plan)),
            }
        }
        wild.sort_by_key(|(end, _): &(String, _)| std::cmp::Reverse(end.len()));
        let own = settings.sites.iter().find(|s| s.certificate.as_deref() == Some("home") && !s.host.contains('*')).filter(|_| settings.https != 0);
        let mut sure = settings.names && own.is_some_and(|s| s.host.ends_with(".local"));
        if sure {
            let host = format!("*{}", tls::CHECK);
            match tls::load(&self.provider, &self.places, "home", &host) {
                Ok(key) => chooser.add(&host, key),
                Err(e) => {
                    sure = false;
                    problem(e)?;
                }
            }
        }
        let tls = if chooser.is_empty() { None } else { Some(tls::config(&self.provider, &self.tickets, chooser)?) };
        let trust = match own.map(|s| tls::Trust::new(&self.places.state, &s.host, settings.https, sure)) {
            Some(Err(e)) => problem(e).map(|()| None)?,
            Some(Ok(trust)) => Some(trust),
            None => None,
        };
        if settings.http != 0 {
            roles.insert(settings.http, Role::Http);
        }
        if settings.https != 0 && settings.sites.iter().any(|s| s.certificate.is_some()) {
            roles.insert(settings.https, Role::Https);
        }
        Ok(Plan { settings, roles, sites, wild, any, tls, trust, keys, targets, problems })
    }

    pub fn follow(&self, plan: Plan) {
        self.cache.set_size(plan.settings.cache_mb as usize * 1024 * 1024);
        self.cache.clear(); // an old answer may belong to a route that is gone
        *self.plan.write().unwrap() = Arc::new(plan);
        self.freed.notify_waiters(); // there may be more seats now
        self.fell.notify_one();
    }

    fn is_full(&self) -> bool {
        self.open.load(Relaxed) >= self.plan().settings.max_connections
    }
    /// Then visitors who are done should go, and not stay in case they want more.
    pub fn is_crowded(&self) -> bool {
        self.open.load(Relaxed) >= self.plan().settings.max_connections / 4 * 3
    }

    /// Waits until there is room for one more. Until then, new visitors wait inside Linux, where they cost us nothing.
    pub async fn room(&self) {
        loop {
            let freed = self.freed.notified();
            if !self.is_full() {
                return;
            }
            freed.await;
        }
    }

    /// A seat for this visitor, if they don't have half of all already.
    pub fn seat(self: &Arc<Self>, ip: IpAddr) -> Option<Seat> {
        let mine = gate::visitor(ip);
        let most = self.plan().settings.max_connections / 2;
        let mut visitors = self.visitors.lock().unwrap();
        let has = visitors.entry(mine).or_insert(0);
        // Programs on the device itself bring visitors of their own.
        if *has >= most && !ip.is_loopback() {
            self.turned_away.fetch_add(1, Relaxed);
            return None;
        }
        *has += 1;
        self.open.fetch_add(1, Relaxed);
        Some(Seat { world: self.clone(), ip: mine })
    }
}

/// One open connection. Dropping it makes room for the next.
pub struct Seat {
    world: Arc<World>,
    ip: IpAddr,
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut visitors = self.world.visitors.lock().unwrap();
        if let Some(n) = visitors.get_mut(&self.ip) {
            *n -= 1;
            if *n == 0 {
                visitors.remove(&self.ip);
            }
        }
        drop(visitors);
        self.world.open.fetch_sub(1, Relaxed);
        self.world.freed.notify_one();
    }
}

/// Hashes a key and looks who it belongs to.
pub fn owner<'a>(plan: &'a Plan, key: &str) -> Option<&'a String> {
    plan.keys.get(&gate::hash(key))
}

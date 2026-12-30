//! https: which certificate belongs to which name, and the ones Flue makes itself for names at home.

use crate::places::{Places, write_whole};
use crate::settings::Site;
use aws_lc_rs::rand::{SecureRandom, SystemRandom};
use rcgen::{BasicConstraints, CertificateParams, CidrSubnet, DnType, ExtendedKeyUsagePurpose, GeneralSubtree, IsCa, Issuer, KeyPair, KeyUsagePurpose, NameConstraints, date_time_ymd};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, pem::PemObject};
use rustls::server::{ClientHello, NoServerSessionStorage, ProducesTickets, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use rustls::{CipherSuite, ServerConfig};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Seconds since 1970, as the library wants them.
macro_rules! date {
    ($seconds:expr) => {
        date_time_ymd(1970, 1, 1) + Duration::from_secs($seconds)
    };
}

const DAY: u64 = 86_400;
/// Any name that ends like this leads here too. A browser remembers for good that somebody went on despite its warning, so
/// only a name that it never met tells whether it trusts us.
pub const CHECK: &str = ".flue-check.local";
/// 2026-12-01. A Pi Zero has no clock of its own, so before it reached a time server it may think it is 1970.
const EARLIEST: u64 = 1_796_083_200;

pub fn provider() -> CryptoProvider {
    let mut p = rustls::crypto::aws_lc_rs::default_provider();
    // Without AES in the chip, which no Pi before the 5 has, ChaCha20 is several times faster.
    #[cfg(target_arch = "aarch64")]
    let aes = std::arch::is_aarch64_feature_detected!("aes");
    #[cfg(not(target_arch = "aarch64"))]
    let aes = cfg!(target_arch = "x86_64");
    if !aes {
        let chacha = |s: CipherSuite| format!("{s:?}").contains("CHACHA20");
        p.cipher_suites.sort_by_key(|s| !chacha(s.suite()));
    }
    // In the order of what they cost. The last one also holds against quantum computers, for those who insist on it.
    use rustls::crypto::aws_lc_rs::kx_group::{SECP256R1, X25519, X25519MLKEM768};
    p.kx_groups = vec![X25519, SECP256R1, X25519MLKEM768];
    p
}

/// Picks the certificate by the name the visitor asks for.
#[derive(Debug, Default)]
pub struct Chooser {
    exact: HashMap<String, Arc<CertifiedKey>>,
    /// For all names that end like this, such as ".example.com".
    wild: Vec<(String, Arc<CertifiedKey>)>,
    any: Option<Arc<CertifiedKey>>,
    first: Option<Arc<CertifiedKey>>,
}

impl Chooser {
    pub fn add(&mut self, host: &str, key: Arc<CertifiedKey>) {
        self.first.get_or_insert_with(|| key.clone());
        match host.strip_prefix('*') {
            Some("") => self.any = Some(key),
            Some(end) => self.wild.push((end.into(), key)),
            None => drop(self.exact.insert(host.into(), key)),
        }
    }
    pub fn is_empty(&self) -> bool {
        self.first.is_none()
    }
}

impl ResolvesServerCert for Chooser {
    fn resolve(&self, hello: ClientHello) -> Option<Arc<CertifiedKey>> {
        // Who comes by the bare address names nobody.
        let Some(name) = hello.server_name() else { return self.any.clone().or_else(|| self.first.clone()) };
        let name = name.to_ascii_lowercase();
        let wild = || self.wild.iter().find(|(end, _)| name.strip_suffix(end.as_str()).is_some_and(|l| !l.is_empty() && !l.contains('.')));
        self.exact.get(&name).or_else(|| wild().map(|(_, k)| k)).or(self.any.as_ref()).cloned()
    }
}

pub fn config(provider: &Arc<CryptoProvider>, tickets: &Arc<dyn ProducesTickets>, chooser: Chooser) -> Result<Arc<ServerConfig>, String> {
    let mut c = ServerConfig::builder_with_provider(provider.clone()).with_safe_default_protocol_versions().map_err(|e| e.to_string())?
        .with_no_client_auth().with_cert_resolver(Arc::new(chooser));
    c.alpn_protocols = vec![b"http/1.1".to_vec()];
    c.ignore_client_order = true;
    // The visitor keeps the ticket for the next time, so we have to remember nothing.
    c.session_storage = Arc::new(NoServerSessionStorage {});
    c.ticketer = tickets.clone();
    c.send_tls13_tickets = 1;
    Ok(Arc::new(c))
}

fn certified(provider: &CryptoProvider, certificate: &[u8], key: &[u8]) -> Result<CertifiedKey, String> {
    let chain = CertificateDer::pem_slice_iter(certificate).collect::<Result<Vec<_>, _>>().map_err(|e| format!("the certificate can't be read: {e}"))?;
    if chain.is_empty() {
        return Err("there is no certificate in the file".into());
    }
    let key = PrivateKeyDer::from_pem_slice(key).map_err(|_| "there is no key without a password in the file")?;
    CertifiedKey::from_der(chain, key, provider).map_err(|e| match e {
        rustls::Error::InconsistentKeys(_) => "the key does not belong to the certificate".into(),
        e => e.to_string(),
    })
}

/// The certificate for a site: a file, or one of our own.
pub fn load(provider: &CryptoProvider, places: &Places, name: &str, host: &str) -> Result<Arc<CertifiedKey>, String> {
    let of = |e: String| format!("The certificate for {host} can't be used: {e}");
    let (certificate, key) = if name == "home" {
        home(&places.state, host).map_err(of)?
    } else {
        let read = |end: &str| {
            let file = places.certificates.join(format!("{name}.{end}"));
            fs::read(&file).map_err(|e| of(format!("{}: {e}", file.display())))
        };
        (read("pem")?, read("key")?)
    };
    certified(provider, &certificate, &key).map(Arc::new).map_err(of)
}

/// Takes a certificate and its key, in one text, as programs that make them write it.
pub fn keep(places: &Places, name: &str, pem: &[u8]) -> Result<About, String> {
    if !crate::settings::is_file_name(name) || name == "home" {
        return Err(format!("\"{name}\" is not a name for a certificate"));
    }
    let good = certified(&provider(), pem, pem)?;
    let key = PrivateKeyDer::from_pem_slice(pem).map_err(|e| e.to_string())?;
    let kind = match &key {
        PrivateKeyDer::Pkcs1(_) => "RSA PRIVATE KEY",
        PrivateKeyDer::Sec1(_) => "EC PRIVATE KEY",
        _ => "PRIVATE KEY",
    };
    let chain: String = good.cert.iter().map(|c| to_pem("CERTIFICATE", c)).collect();
    let failed = |e: std::io::Error| format!("Can't save it: {e}");
    write_whole(&places.certificates.join(format!("{name}.key")), to_pem(kind, key.secret_der()).as_bytes()).map_err(failed)?;
    write_whole(&places.certificates.join(format!("{name}.pem")), chain.as_bytes()).map_err(failed)?;
    About::read(name, chain.as_bytes()).ok_or_else(|| "It is saved, but Flue can't read its dates".into())
}

fn to_pem(kind: &str, der: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::new();
    for three in der.chunks(3) {
        let n = three.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - three.len()));
        (0..4).for_each(|i| text.push(if i <= three.len() { LETTERS[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }));
    }
    let lines: Vec<&str> = text.as_bytes().chunks(64).map(|l| std::str::from_utf8(l).unwrap()).collect();
    format!("-----BEGIN {kind}-----\n{}\n-----END {kind}-----\n", lines.join("\n"))
}

// ---- Certificates of our own

/// What signs them all. Whoever trusts this one certificate trusts every site at home. It is only good for names at
/// home, so even a stolen one can't pretend to be a bank.
#[derive(Serialize, Deserialize)]
struct Root {
    name: String,
    key: String,
    certificate: String,
}

impl Root {
    fn params(name: &str) -> CertificateParams {
        let mut p = CertificateParams::default();
        p.distinguished_name.push(DnType::CommonName, name);
        p.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
        p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
        p.not_before = date!(EARLIEST);
        p.not_after = date!(EARLIEST + 3650 * DAY);
        p.name_constraints = Some(NameConstraints {
            permitted_subtrees: crate::settings::HOME.iter().map(|end| GeneralSubtree::DnsName(end[1..].into())).collect(),
            excluded_subtrees: vec![GeneralSubtree::IpAddress(CidrSubnet::V4([0; 4], [0; 4])), GeneralSubtree::IpAddress(CidrSubnet::V6([0; 16], [0; 16]))],
        });
        p
    }

    fn open(state: &Path) -> Result<Root, String> {
        let file = state.join("home.toml");
        if let Ok(text) = fs::read_to_string(&file) {
            return toml::from_str(&text).map_err(|e| format!("{}: {e}", file.display()));
        }
        let failed = |e: rcgen::Error| e.to_string();
        let device = fs::read_to_string("/etc/hostname").unwrap_or_default();
        let name = format!("Flue on {}", if device.trim().is_empty() { "this device" } else { device.trim() });
        let key = KeyPair::generate().map_err(failed)?;
        let certificate = Root::params(&name).self_signed(&key).map_err(failed)?.pem();
        let root = Root { name, key: key.serialize_pem(), certificate };
        write_whole(&file, toml::to_string(&root).unwrap().as_bytes()).map_err(|e| format!("{}: {e}", file.display()))?;
        Ok(root)
    }
}

/// The certificate people add to their computer once, so their browser trusts all sites at home.
pub fn home_root(state: &Path) -> Result<String, String> {
    Root::open(state).map(|r| r.certificate)
}

/// What a device at home needs to trust us: the certificate, and a page that tells how to add it.
pub struct Trust {
    /// The names of `CHECK` lead here.
    pub sure: bool,
    pub certificate: String,
    pub page: String,
}

impl Trust {
    /// `host` is a site with a certificate of ours. With `sure`, the names of `CHECK` lead here too.
    pub fn new(state: &Path, host: &str, port: u16, sure: bool) -> Result<Trust, String> {
        let root = Root::open(state)?;
        let safe = |s: &str| s.chars().filter(|c| c.is_alphanumeric() || " .-_".contains(*c)).collect::<String>();
        let name = safe(&root.name);
        let port = if port == 443 { String::new() } else { format!(":{port}") };
        let open = format!("https://{host}{port}");
        let check = if sure { format!("https://*{CHECK}{port}/.flue/ok") } else { String::new() };
        let page = include_str!("trust.html").replace("%DEVICE%", name.strip_prefix("Flue on ").unwrap_or(&name)).replace("%NAME%", &name)
            .replace("%CHECK%", &check).replace("%OPEN%", &open).replace("%HOST%", host);
        Ok(Trust { sure, certificate: root.certificate, page })
    }
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// Takes the one from last time, or makes a new one a month before it ends.
fn home(state: &Path, host: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let (file, key_file) = (state.join(format!("{}.pem", host.replace('*', "_"))), state.join(format!("{}.key", host.replace('*', "_"))));
    if let (Ok(certificate), Ok(key)) = (fs::read(&file), fs::read(&key_file))
        && About::read(host, &certificate).is_some_and(|a| a.until > now() + 30 * DAY)
    {
        return Ok((certificate, key));
    }
    let root = Root::open(state)?;
    let failed = |e: rcgen::Error| e.to_string();
    let issuer = Issuer::new(Root::params(&root.name), KeyPair::from_pem(&root.key).map_err(failed)?);
    let start = now().max(EARLIEST + 2 * DAY) - 2 * DAY;
    let mut p = CertificateParams::new(vec![host.to_string()]).map_err(failed)?;
    p.distinguished_name.push(DnType::CommonName, host);
    p.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    p.use_authority_key_identifier_extension = true;
    p.not_before = date!(start);
    p.not_after = date!(start + 397 * DAY); // browsers refuse longer ones
    // A number of its own for each, or browsers mix up the old and the new one.
    let mut serial = [0u8; 16];
    SystemRandom::new().fill(&mut serial).map_err(|_| "This system gives no random numbers")?;
    serial[0] = serial[0] & 0x7f | 1;
    p.serial_number = Some(rcgen::SerialNumber::from_slice(&serial));
    let key = KeyPair::generate().map_err(failed)?;
    let certificate = p.signed_by(&key, &issuer).map_err(failed)?.pem().into_bytes();
    let key = key.serialize_pem().into_bytes();
    let saved = write_whole(&key_file, &key).and_then(|()| write_whole(&file, &certificate));
    saved.map_err(|e| format!("Can't save the new certificate: {e}"))?;
    Ok((certificate, key))
}

// ---- What a certificate says about itself

#[derive(Debug, PartialEq, Serialize)]
pub struct About {
    pub name: String,
    pub hosts: Vec<String>,
    /// Seconds since 1970.
    pub from: u64,
    pub until: u64,
    /// Flue made it itself, and looks after it.
    pub home: bool,
}

/// One value of DER, and what comes after it.
fn value(der: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = der.split_first()?;
    let (&first, rest) = rest.split_first()?;
    let (length, rest) = if first < 128 {
        (first as usize, rest)
    } else {
        let (size, rest) = rest.split_at_checked((first & 127) as usize).filter(|(s, _)| s.len() <= 3)?;
        (size.iter().fold(0, |n, b| n << 8 | *b as usize), rest)
    };
    let (inside, rest) = rest.split_at_checked(length)?;
    Some((tag, inside, rest))
}

fn time(tag: u8, text: &[u8]) -> Option<u64> {
    let text = std::str::from_utf8(text).ok()?;
    let (year, rest) = text.split_at_checked(if tag == 0x17 { 2 } else { 4 })?;
    let year: i64 = year.parse().ok()?;
    let year = if tag == 0x17 { year + if year < 50 { 2000 } else { 1900 } } else { year };
    let n = |i: usize| rest.get(i * 2..i * 2 + 2)?.parse::<i64>().ok();
    let (month, day) = (n(0)?, n(1)?);
    // Days since 1970, counting years from March.
    let (y, m) = if month > 2 { (year, month - 3) } else { (year - 1, month + 9) };
    let days = y * 365 + y / 4 - y / 100 + y / 400 + (m * 153 + 2) / 5 + day - 1 - 719_468;
    u64::try_from(days * 86_400 + n(2)? * 3600 + n(3)? * 60 + n(4)?).ok()
}

impl About {
    pub fn read(name: &str, pem: &[u8]) -> Option<About> {
        let der = CertificateDer::from_pem_slice(pem).ok()?;
        let (_, certificate, _) = value(&der)?;
        let (_, mut rest, _) = value(certificate)?;
        if value(rest)?.0 == 0xa0 {
            rest = value(rest)?.2; // version
        }
        for _ in 0..3 {
            rest = value(rest)?.2; // serial number, kind of signature, who made it
        }
        let (_, dates, mut rest) = value(rest)?;
        let (tag, from, dates) = value(dates)?;
        let from = time(tag, from)?;
        let (tag, until, _) = value(dates)?;
        let until = time(tag, until)?;
        let mut hosts = Vec::new();
        while let Some((tag, inside, after)) = value(rest) {
            rest = after;
            if tag != 0xa3 {
                continue;
            }
            let mut all = value(inside)?.1;
            while let Some((_, one, after)) = value(all) {
                all = after;
                // The names have the number 2.5.29.17.
                let Some((6, [0x55, 0x1d, 0x11], mut last)) = value(one) else { continue };
                while let Some((tag, inside, after)) = value(last) {
                    last = after;
                    if tag != 4 {
                        continue;
                    }
                    let mut names = value(inside)?.1;
                    while let Some((tag, text, after)) = value(names) {
                        names = after;
                        if tag == 0x82 {
                            hosts.push(String::from_utf8_lossy(text).into_owned());
                        }
                    }
                }
            }
        }
        Some(About { name: name.into(), hosts, from, until, home: false })
    }
}

/// All certificates people gave us, and those we made for the sites there are.
pub fn list(places: &Places, sites: &[Site]) -> Vec<About> {
    let mut all: Vec<About> = fs::read_dir(&places.certificates).into_iter().flatten().flatten().filter_map(|e| {
        let file = e.file_name().into_string().ok()?;
        About::read(file.strip_suffix(".pem")?, &fs::read(e.path()).ok()?)
    }).collect();
    all.sort_by(|a, b| a.name.cmp(&b.name));
    for host in sites.iter().filter(|s| s.certificate.as_deref() == Some("home")).map(|s| &s.host) {
        let file = places.state.join(format!("{}.pem", host.replace('*', "_")));
        all.extend(fs::read(file).ok().and_then(|pem| About::read(host, &pem)).map(|a| About { home: true, ..a }));
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("flue-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn makes_certificates_and_reads_them() {
        let dir = folder("tls");
        let (first, key) = home(&dir, "weather.local").unwrap();
        let about = About::read("x", &first).unwrap();
        assert_eq!(about.hosts, ["weather.local"]);
        assert_eq!(about.until - about.from, 397 * DAY);
        assert!(about.from < now());
        certified(&provider(), &first, &key).unwrap();
        assert_eq!(home(&dir, "weather.local").unwrap().0, first, "it stays until it is old");
        let other = home(&dir, "*.pi.local").unwrap();
        assert!(certified(&provider(), &first, &other.1).unwrap_err().contains("does not belong"));
        let root = About::read("root", home_root(&dir).unwrap().as_bytes()).unwrap();
        assert_eq!((root.from, root.until), (EARLIEST, EARLIEST + 3650 * DAY));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn writes_pem_as_others_do() {
        let dir = folder("pem");
        let (certificate, key) = home(&dir, "a.local").unwrap();
        for text in [certificate, key] {
            let kind = if text.starts_with(b"-----BEGIN C") { "CERTIFICATE" } else { "PRIVATE KEY" };
            let der = if kind == "CERTIFICATE" { CertificateDer::from_pem_slice(&text).unwrap().to_vec() } else { PrivateKeyDer::from_pem_slice(&text).unwrap().secret_der().to_vec() };
            assert_eq!(to_pem(kind, &der).as_bytes(), String::from_utf8(text).unwrap().replace("\r\n", "\n").as_bytes());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_both_kinds_of_dates() {
        assert_eq!(time(0x17, b"261201000000Z"), Some(EARLIEST));
        assert_eq!(time(0x18, b"20261201000000Z"), Some(EARLIEST));
        assert_eq!(time(0x17, b"700101000001Z"), Some(1));
        assert_eq!(time(0x18, b"20000229120000Z"), Some(951_825_600));
        assert_eq!(time(0x17, b"x"), None);
    }
}

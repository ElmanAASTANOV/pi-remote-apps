//! https: a safe line to a server, what went wrong with it in plain words, and when its certificate ends.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::{Resumption, WebPkiServerVerifier};
use rustls::crypto::{CryptoProvider, ring, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, ClientConfig, ClientConnection, DigitallySignedStruct, Error, RootCertStore, SignatureScheme};
use serde::{Deserialize, Serialize};
use std::cell::{Cell, RefCell};
use std::io;
use std::net::IpAddr;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// What a certificate says, and what is wrong with it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Cert {
    /// From when to when it is valid, in seconds since 1970.
    pub begin: u64,
    pub end: u64,
    /// Who signed it. Empty if it signed itself.
    pub by: String,
    /// What it is for: the first ones, and how many there are.
    pub names: Vec<String>,
    pub count: usize,
    pub why: Option<String>,
}
/// Why a good certificate can't be checked. Whoever is asked has no part in it.
pub const CLOCK: &str = "The clock of your Pi is wrong, so its certificate can't be checked";
/// Some have hundreds of names.
const MOST_NAMES: usize = 12;

thread_local! {
    /// Whoever asks does so in a thread of their own, and a bad certificate ends the talk before anybody could ask for it.
    static SEEN: RefCell<Option<Cert>> = const { RefCell::new(None) };
    /// When it is at least, going by the certificates that this thread saw.
    static AFTER: Cell<Option<u64>> = const { Cell::new(None) };
}
/// The first certificate that this thread saw since the last time.
pub fn seen() -> Option<Cert> {
    SEEN.with(RefCell::take)
}
/// The clock is behind this moment, in seconds since 1970, and that is certain. None if nothing speaks against it.
pub fn after() -> Option<u64> {
    AFTER.take()
}


/// Looks at every certificate. If it is loose it takes a bad one too. The line is still secret then, but nobody knows to whom.
#[derive(Debug)]
struct Looks {
    strict: Arc<WebPkiServerVerifier>,
    provider: Arc<CryptoProvider>,
    loose: bool,
}
impl ServerCertVerifier for Looks {
    fn verify_server_cert(&self, cert: &CertificateDer, more: &[CertificateDer], name: &ServerName, ocsp: &[u8], now: UnixTime) -> Result<ServerCertVerified, Error> {
        let check = |at| self.strict.verify_server_cert(cert, more, name, ocsp, at);
        let mut says = check(now);
        // Nobody we trust signs one for later. So if it is right in all but the time, the clock is behind. It stays refused, only the reason is another one.
        if let Err(Error::InvalidCertificate(CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. })) = says
            && let Some(Cert { begin, .. }) = read(cert)
        {
            says = Err(match check(UnixTime::since_unix_epoch(Duration::from_secs(begin))) {
                Ok(_) => {
                    AFTER.set(AFTER.get().max(Some(begin)));
                    Error::General(CLOCK.into())
                }
                Err(e) => e,
            });
        }
        SEEN.with_borrow_mut(|seen| {
            if seen.is_none() {
                *seen = read(cert).map(|c| Cert { why: says.as_ref().err().map(words), ..c });
            }
        });
        if self.loose { Ok(ServerCertVerified::assertion()) } else { says }
    }
    fn verify_tls12_signature(&self, text: &[u8], cert: &CertificateDer, signed: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(text, cert, signed, &self.provider.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, text: &[u8], cert: &CertificateDer, signed: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(text, cert, signed, &self.provider.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// The newer one needs three times the room, and does not build for the chip of the Zero W.
#[allow(deprecated)]
fn provider() -> Arc<CryptoProvider> {
    Arc::new(ring::default_provider())
}

fn config(loose: bool) -> Result<Arc<ClientConfig>, Error> {
    static ALL: [OnceLock<Arc<ClientConfig>>; 2] = [OnceLock::new(), OnceLock::new()];
    let place = &ALL[usize::from(loose)];
    if let Some(ready) = place.get() {
        return Ok(Arc::clone(ready));
    }
    let provider = provider();
    let roots = RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    let strict = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), Arc::clone(&provider)).build().map_err(|e| Error::General(e.to_string()))?;
    let verifier = Arc::new(Looks { strict, provider: Arc::clone(&provider), loose });
    let mut config = ClientConfig::builder_with_provider(provider).with_safe_default_protocol_versions()?.dangerous().with_custom_certificate_verifier(verifier).with_no_client_auth();
    // Each look is a first visit, and has to see the certificate.
    config.resumption = Resumption::disabled();
    Ok(Arc::clone(place.get_or_init(|| Arc::new(config))))
}

pub fn begin(host: &str, loose: bool) -> Result<ClientConnection, String> {
    let name = ServerName::try_from(host.to_string()).map_err(|_| format!("“{host}” is no name for https"))?;
    config(loose).and_then(|c| ClientConnection::new(c, name)).map_err(|e| e.to_string())
}

/// None if it has nothing to do with https.
pub fn why(e: &io::Error) -> Option<String> {
    e.get_ref()?.downcast_ref::<Error>().map(words)
}
fn words(e: &Error) -> String {
    match e {
        Error::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. }) => "Its certificate is too old".into(),
        Error::InvalidCertificate(CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. }) => "Its certificate is not valid yet".into(),
        Error::InvalidCertificate(CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. }) => "Its certificate belongs to another name".into(),
        Error::InvalidCertificate(_) => "Nobody we trust signed its certificate".into(),
        Error::InvalidMessage(_) => "It does not speak https there".into(),
        Error::General(why) if why == CLOCK => CLOCK.into(),
        e => format!("https did not work: {e}"),
    }
}

/// None if it can't be read. What it says comes from the other side, so none of it is certain before somebody checked it.
fn read(cert: &[u8]) -> Option<Cert> {
    let (_, cert, _) = part(cert)?;
    let (_, mut rest, _) = part(cert)?;
    // The version may be left out. Then come the number and the way it is signed.
    if rest.first() == Some(&0xa0) {
        rest = part(rest)?.2;
    }
    for _ in 0..2 {
        rest = part(rest)?.2;
    }
    let (_, by, rest) = part(rest)?;
    let (_, times, rest) = part(rest)?;
    let (_, whose, rest) = part(rest)?;
    let (kind, begin, after) = part(times)?;
    let (begin, end) = (time(kind, begin)?, part(after).and_then(|(kind, end, _)| time(kind, end))?);
    let (_, _, mut rest) = part(rest)?; // the key
    let mut all = Vec::new();
    while let Some((kind, what, after)) = part(rest) {
        if kind == 0xa3 {
            all = part(what).map(|(_, list, _)| names(list)).unwrap_or_default();
        }
        rest = after;
    }
    // Old ones, and some that were made at home, have only this one.
    if all.is_empty() {
        all.extend(said(whose, 3));
    }
    let count = all.len();
    all.truncate(MOST_NAMES);
    let by = if by == whose {
        String::new()
    } else {
        match (said(by, 10), said(by, 3)) {
            (Some(who), Some(name)) if who != name => format!("{who} ({name})"),
            (who, name) => who.or(name).unwrap_or_else(|| "Somebody without a name".into()),
        }
    };
    Some(Cert { begin, end, by, names: all, count, why: None })
}
/// The names among the things that were added to it.
fn names(mut list: &[u8]) -> Vec<String> {
    let mut all = Vec::new();
    while let Some((_, one, after)) = part(list) {
        list = after;
        let Some((6, [0x55, 0x1d, 0x11], mut rest)) = part(one) else { continue };
        // Between them may be if it is important.
        while let Some((kind, what, after)) = part(rest) {
            rest = after;
            let Some((_, mut some, _)) = part(what).filter(|_| kind == 4) else { continue };
            while let Some((kind, name, after)) = part(some) {
                some = after;
                match (kind, name.len()) {
                    (0x82, _) => all.push(clean(&String::from_utf8_lossy(name))),
                    (0x87, 4) => all.extend(<[u8; 4]>::try_from(name).map(|ip| IpAddr::from(ip).to_string())),
                    (0x87, 16) => all.extend(<[u8; 16]>::try_from(name).map(|ip| IpAddr::from(ip).to_string())),
                    _ => {}
                }
            }
        }
    }
    all
}
/// One of the things that are said of somebody: 3 is the name, 10 the organisation.
fn said(mut of: &[u8], which: u8) -> Option<String> {
    while let Some((_, one, after)) = part(of) {
        of = after;
        let (_, one, _) = part(one)?;
        if let Some((6, [0x55, 4, w], rest)) = part(one)
            && *w == which
        {
            let (kind, text, _) = part(rest)?;
            let wide = || String::from_utf16_lossy(&text.as_chunks().0.iter().map(|c| u16::from_be_bytes(*c)).collect::<Vec<_>>());
            return Some(clean(&if kind == 0x1e { wide() } else { String::from_utf8_lossy(text).into_owned() })).filter(|t| !t.is_empty());
        }
    }
    None
}
fn clean(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(100).collect::<String>().trim().into()
}
/// In seconds since 1970.
fn time(kind: u8, text: &[u8]) -> Option<u64> {
    let text = std::str::from_utf8(text).ok().filter(|t| t.is_ascii())?;
    let (year, text) = match kind {
        0x17 => text.split_at_checked(2).and_then(|(y, t)| Some((y.parse::<u64>().ok()?, t))).map(|(y, t)| (if y < 50 { 2000 + y } else { 1900 + y }, t))?,
        0x18 => text.split_at_checked(4).and_then(|(y, t)| Some((y.parse::<u64>().ok()?, t)))?,
        _ => return None,
    };
    let two = |at: usize| text.get(at..at + 2)?.parse::<u64>().ok();
    Some(days(year, two(0)?, two(2)?)? * 86_400 + two(4)? * 3600 + two(6)? * 60 + two(8)?)
}
/// What it is, what is in it, and what comes after it.
fn part(from: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&kind, rest) = from.split_first()?;
    let (&first, rest) = rest.split_first()?;
    let (length, rest) = if first < 0x80 {
        (usize::from(first), rest)
    } else {
        let (long, rest) = rest.split_at_checked(usize::from(first & 0x7f)).filter(|(l, _)| l.len() <= 4)?;
        (long.iter().fold(0, |n, b| n << 8 | usize::from(*b)), rest)
    };
    let (mine, after) = rest.split_at_checked(length)?;
    Some((kind, mine, after))
}
/// Days since 1970.
fn days(year: u64, month: u64, day: u64) -> Option<u64> {
    if !(1970..=9999).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let y = if month <= 2 { year - 1 } else { year };
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    (y * 365 + y / 4 - y / 100 + y / 400 + of_year).checked_sub(719_468)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_days() {
        assert_eq!((days(1970, 1, 1), days(2000, 3, 1), days(2027, 1, 1)), (Some(0), Some(11_017), Some(20_819)));
        assert_eq!((days(2027, 13, 1), days(1969, 1, 1)), (None, None));
    }
    /// One for example.org that is valid in 2040, and who signed it. Nobody has the keys any more.
    #[test]
    fn knows_that_the_clock_is_behind() {
        let (ca, cert) = (CertificateDer::from(&include_bytes!("../tests/later/ca.der")[..]), CertificateDer::from(&include_bytes!("../tests/later/example.org.der")[..]));
        let begin = read(&cert).unwrap().begin;
        let looks = |loose, known: bool| {
            let mut roots = RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
            if known {
                roots.add(ca.clone()).unwrap();
            }
            Looks { strict: WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider()).build().unwrap(), provider: provider(), loose }
        };
        let ask = |looks: &Looks, name: &str, at: u64| {
            seen();
            after();
            let says = looks.verify_server_cert(&cert, &[], &ServerName::try_from(name.to_string()).unwrap(), &[], UnixTime::since_unix_epoch(Duration::from_secs(at)));
            (says.err().map(|e| words(&e)), seen().unwrap().why, after())
        };
        let clock = Some(CLOCK.to_string());
        // It is refused all the same, and taken only by whoever takes any.
        assert_eq!(ask(&looks(false, true), "example.org", begin - 9), (clock.clone(), clock.clone(), Some(begin)));
        assert_eq!(ask(&looks(true, true), "example.org", begin - 9), (None, clock, Some(begin)));
        assert_eq!(ask(&looks(false, true), "example.org", begin + 9), (None, None, None));
        // Anybody can write a date into one that nobody signed, or that is for another name. That says nothing about the clock.
        for (looks, name, at, reason) in [(looks(false, false), "example.org", begin - 9, "Nobody we trust signed its certificate"), (looks(false, true), "example.com", begin - 9, "Its certificate belongs to another name"), (looks(false, true), "example.org", begin + 400 * 86_400, "Its certificate is too old")] {
            let (says, why, after) = ask(&looks, name, at);
            assert!(says.as_deref() == Some(reason) && says == why && after.is_none(), "{name}: {says:?}");
        }
    }
    /// Puts something in its box.
    fn boxed(kind: u8, what: &[&[u8]]) -> Vec<u8> {
        let all = what.concat();
        [&[kind, 0x82][..], &(all.len() as u16).to_be_bytes(), &all].concat()
    }
    #[test]
    fn reads_certificates() {
        let person = |all: &[(u8, u8, &[u8])]| boxed(0x30, &all.iter().map(|(which, kind, text)| boxed(0x31, &[&boxed(0x30, &[&[6, 3, 0x55, 4, *which], &boxed(*kind, &[text])])])).collect::<Vec<_>>().iter().map(Vec::as_slice).collect::<Vec<_>>());
        let times = boxed(0x30, &[&boxed(0x17, &[b"260101000000Z"]), &boxed(0x18, &[b"20270101000010Z"])]);
        let make = |by: &[u8], whose: &[u8], more: &[u8]| boxed(0x30, &[&boxed(0x30, &[&[0xa0, 3, 2, 1, 2, 2, 1, 1, 0x30, 0], by, &times, whose, &[0x30, 0], more])]);
        let list = |all: &[&[u8]]| boxed(0xa3, &[&boxed(0x30, &[&[0x30, 5, 6, 3, 0x55, 0x1d, 0x0f], &boxed(0x30, &[&[6, 3, 0x55, 0x1d, 0x11, 1, 1, 0xff], &boxed(4, &[&boxed(0x30, all)])])])]);
        let (by, whose) = (person(&[(10, 0x13, b"Let's Sign"), (3, 0x0c, b"R1\n1")]), person(&[(3, 0x1e, &[0, b'a', 0, 0xe9])]));
        let whole = make(&by, &whose, &list(&[&boxed(0x82, &[b"example.org"]), &boxed(0x82, &[b"*.example.org"]), &[0x87, 4, 10, 0, 0, 1], &boxed(0x81, &[b"me@x"])]));
        let cert = read(&whole).unwrap();
        assert_eq!((cert.end, cert.end - cert.begin, cert.by.as_str(), cert.count), (20_819 * 86_400 + 10, 365 * 86_400 + 10, "Let's Sign (R11)", 3));
        assert_eq!(cert.names, ["example.org", "*.example.org", "10.0.0.1"]);
        // One that somebody made at home.
        let own = read(&make(&whose, &whose, &[])).unwrap();
        assert_eq!((own.by.as_str(), own.names), ("", vec!["aé".to_string()]));
        let name = boxed(0x82, &[b"a"]);
        let many = read(&make(&by, &whose, &list(&vec![name.as_slice(); 300]))).unwrap();
        assert_eq!((many.names.len(), many.count), (MOST_NAMES, 300));
        // Half of it does no harm, and neither does one with a fault.
        for n in 0..whole.len() {
            assert_eq!(read(&whole[..n]), None);
            let mut other = whole.clone();
            other[n] ^= 0xff;
            read(&other);
        }
    }
}

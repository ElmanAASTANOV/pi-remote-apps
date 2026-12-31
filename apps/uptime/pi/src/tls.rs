//! https: a safe line to a server, what went wrong with it in plain words, and when its certificate ends.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::{Resumption, WebPkiServerVerifier};
use rustls::crypto::{CryptoProvider, ring, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, ClientConfig, ClientConnection, DigitallySignedStruct, Error, RootCertStore, SignatureScheme};
use std::io;
use std::sync::{Arc, OnceLock};

/// Takes every certificate. The line is still secret, but nobody knows to whom.
#[derive(Debug)]
struct Anybody(Arc<CryptoProvider>);
impl ServerCertVerifier for Anybody {
    fn verify_server_cert(&self, _: &CertificateDer, _: &[CertificateDer], _: &ServerName, _: &[u8], _: UnixTime) -> Result<ServerCertVerified, Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(&self, text: &[u8], cert: &CertificateDer, signed: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(text, cert, signed, &self.0.signature_verification_algorithms)
    }
    fn verify_tls13_signature(&self, text: &[u8], cert: &CertificateDer, signed: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(text, cert, signed, &self.0.signature_verification_algorithms)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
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
    let verifier: Arc<dyn ServerCertVerifier> = if loose {
        Arc::new(Anybody(Arc::clone(&provider)))
    } else {
        let roots = RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        WebPkiServerVerifier::builder_with_provider(Arc::new(roots), Arc::clone(&provider)).build().map_err(|e| Error::General(e.to_string()))?
    };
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
    let e = e.get_ref()?.downcast_ref::<Error>()?;
    Some(match e {
        Error::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. }) => "Its certificate is too old".into(),
        Error::InvalidCertificate(CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. }) => "Its certificate is not valid yet, or the clock of this device is wrong".into(),
        Error::InvalidCertificate(CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. }) => "Its certificate belongs to another name".into(),
        Error::InvalidCertificate(_) => "Nobody we trust signed its certificate".into(),
        Error::InvalidMessage(_) => "It does not speak https there".into(),
        e => format!("https did not work: {e}"),
    })
}

/// When this certificate ends, in seconds since 1970.
pub fn end_of(cert: &[u8]) -> Option<u64> {
    let (_, cert, _) = part(cert)?;
    let (_, mut rest, _) = part(cert)?;
    // The version may be left out. Then come the number, the way it is signed, and who signed it.
    if rest.first() == Some(&0xa0) {
        rest = part(rest)?.2;
    }
    for _ in 0..3 {
        rest = part(rest)?.2;
    }
    let (_, times, _) = part(rest)?;
    let (kind, end, _) = part(part(times)?.2)?;
    let text = std::str::from_utf8(end).ok().filter(|t| t.is_ascii())?;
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
    #[test]
    fn half_a_certificate_does_no_harm() {
        let whole = [0x30, 0x24, 0x30, 0x22, 0x02, 0x01, 1, 0x30, 0, 0x30, 0, 0x30, 0x1e, 0x17, 13, b'2', b'6', b'0', b'1', b'0', b'1', b'0', b'0', b'0', b'0', b'0', b'0', b'Z', 0x17, 13, b'2', b'7', b'0', b'1', b'0', b'1', b'0', b'0', b'0', b'0', b'1', b'0', b'Z'];
        let mut whole = whole.to_vec();
        (whole[1], whole[3]) = ((whole.len() - 2) as u8, (whole.len() - 4) as u8);
        assert_eq!(end_of(&whole), Some(20_819 * 86_400 + 10));
        for n in 0..whole.len() {
            assert_eq!(end_of(&whole[..n]), None);
        }
    }
}

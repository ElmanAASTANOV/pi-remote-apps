//! https: a safe line to a server, and what went wrong with it in plain words.

use crate::Failure;
use rustls::client::WebPkiServerVerifier;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, ring, verify_tls12_signature, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime, pem::PemObject};
use rustls::{CertificateError, ClientConfig, ClientConnection, DigitallySignedStruct, Error, RootCertStore, SignatureScheme};
use std::io;
use std::sync::Arc;

/// Where Linux systems keep the certificates they trust, with those that somebody added. The last one is for ./try on a Mac.
const TRUSTED: [&str; 4] = ["/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem", "/etc/ssl/cert.pem"];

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

/// Those of this device. If it has none, those that browsers trust.
fn trusted() -> RootCertStore {
    let mut all = RootCertStore::empty();
    for file in TRUSTED {
        if let Ok(some) = CertificateDer::pem_file_iter(file) {
            all.add_parsable_certificates(some.flatten());
        }
        if !all.is_empty() {
            return all;
        }
    }
    RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() }
}

pub fn begin(host: &str, any: bool) -> Result<ClientConnection, Failure> {
    let name = ServerName::try_from(host.to_string()).map_err(|_| Failure::new("invalid", format!("“{host}” is no name for https")))?;
    // The newer one needs three times the room, and does not build for the chip of the Zero W.
    #[allow(deprecated)]
    let provider = Arc::new(ring::default_provider());
    let connect = || {
        let verifier: Arc<dyn ServerCertVerifier> = if any {
            Arc::new(Anybody(Arc::clone(&provider)))
        } else {
            WebPkiServerVerifier::builder_with_provider(Arc::new(trusted()), Arc::clone(&provider)).build().map_err(|e| Error::General(e.to_string()))?
        };
        let config = ClientConfig::builder_with_provider(Arc::clone(&provider)).with_safe_default_protocol_versions()?.dangerous().with_custom_certificate_verifier(verifier).with_no_client_auth();
        ClientConnection::new(Arc::new(config), name)
    };
    connect().map_err(|e| Failure::new("other", format!("https did not work: {e}")))
}

/// None if it has nothing to do with https.
pub fn why(host: &str, e: &io::Error) -> Option<Failure> {
    let e = e.get_ref()?.downcast_ref::<Error>()?;
    let denied = |text: String| Failure::new("denied", text);
    Some(match e {
        Error::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. }) => denied(format!("The certificate of {host} is too old")),
        Error::InvalidCertificate(CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. }) => denied(format!("The certificate of {host} is not valid yet, or the clock of this device is wrong")),
        Error::InvalidCertificate(CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. }) => denied(format!("The certificate of {host} belongs to another name")),
        Error::InvalidCertificate(_) => denied(format!("Nobody this device trusts signed the certificate of {host}")),
        Error::InvalidMessage(_) => Failure::new("other", format!("{host} does not speak https on this port. Try http://")),
        e => Failure::new("other", format!("https did not work with {host}: {e}")),
    })
}

//! Reads a web certificate to learn which key belongs to `trace.dataspace.copernicus.eu`.
//!
//! Copernicus changes its signing key at least every year. The certificate of each new key is signed
//! by a public certificate authority, so a contract that knows the authority can accept the new key
//! from anyone. This module reads the few fields it needs, strictly.

use crate::{date, rsa, Error, Result};

/// Certificates of the authorities that may vouch for Copernicus. Every computer already trusts
/// them for the web.
pub const AUTHORITIES: [&[u8]; 3] = [
    // GeoTrust TLS RSA CA G1 signed every key that Copernicus used for its receipts since 2023.
    // From <http://cacerts.geotrust.com/GeoTrustTLSRSACAG1.crt>.
    include_bytes!("geotrust.der"),
    // ISRG Root YR, of Let's Encrypt. The website of the same Copernicus service moved to it in
    // November 2026. From <https://letsencrypt.org/certs/gen-y/root-yr.der>.
    include_bytes!("isrg-root-yr.der"),
    // GeoTrust G5 TLS RSA4096 SHA384 2022 CA1, of DigiCert. It signed the key that Copernicus uses
    // for its receipts since December 2026. Its own certificate is signed with SHA-384, by DigiCert
    // TLS RSA4096 Root G5. From <http://cacerts.digicert.com/GeoTrustG5TLSRSA4096SHA3842022CA1.crt>,
    // SHA-256 fingerprint 00:30:C6:8C:...:7B:98:2B:61, as on geotrust.com.
    include_bytes!("geotrust-g5.der"),
];

/// Web domain whose key signs the receipts.
pub const DOMAIN: &[u8] = b"trace.dataspace.copernicus.eu";

const BOOLEAN: u8 = 0x01;
const INTEGER: u8 = 0x02;
const BIT_STRING: u8 = 0x03;
const OCTET_STRING: u8 = 0x04;
const NULL: u8 = 0x05;
const OBJECT_ID: u8 = 0x06;
const UTC_TIME: u8 = 0x17;
const SEQUENCE: u8 = 0x30;
const VERSION: u8 = 0xa0;
const EXTENSIONS: u8 = 0xa3;
const DNS_NAME: u8 = 0x82;

/// Algorithm sha256WithRSAEncryption (1.2.840.113549.1.1.11), without parameters.
const SHA256_RSA: &[u8] =
    &[OBJECT_ID, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b, NULL, 0];
/// Algorithm sha384WithRSAEncryption (1.2.840.113549.1.1.12), without parameters. Only found in the
/// certificate of a pinned authority, whose own signature is never checked.
const SHA384_RSA: &[u8] =
    &[OBJECT_ID, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0c, NULL, 0];
/// Algorithm rsaEncryption (1.2.840.113549.1.1.1), without parameters.
const RSA: &[u8] = &[OBJECT_ID, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, NULL, 0];
/// subjectAltName, 2.5.29.17
const ALTERNATIVE_NAMES: &[u8] = &[0x55, 0x1d, 0x11];
/// basicConstraints, 2.5.29.19
const BASIC_CONSTRAINTS: &[u8] = &[0x55, 0x1d, 0x13];
/// 65537
const EXPONENT: &[u8] = &[1, 0, 1];

/// The useful fields of a certificate.
#[derive(Clone, Copy, Debug)]
pub struct Certificate<'a> {
    /// Bytes covered by the signature of the authority.
    pub signed: &'a [u8],
    /// Signature of the authority.
    pub signature: &'a [u8],
    /// Name of the authority, in its original DER encoding.
    pub issuer: &'a [u8],
    /// Name of the owner, in its original DER encoding.
    pub subject: &'a [u8],
    /// Last day of validity, as the number `yyyymmdd`.
    pub valid_until: u32,
    /// RSA modulus of the certified key, without leading zeros.
    pub modulus: &'a [u8],
    /// Whether the owner may sign certificates for others.
    pub is_authority: bool,
    names: &'a [u8],
}

impl<'a> Certificate<'a> {
    /// Reads a certificate that its issuer signed with SHA-256, the only signature that
    /// [`Certificate::check_issuer`] can check.
    pub fn parse(der: &'a [u8]) -> Result<Self> {
        Self::signed_with(der, &[SHA256_RSA])
    }

    /// Reads one of the [`AUTHORITIES`]. It is trusted as it is, so its issuer may have used SHA-384.
    fn pinned(der: &'static [u8]) -> Result<Certificate<'static>> {
        Certificate::signed_with(der, &[SHA256_RSA, SHA384_RSA])
    }

    fn signed_with(der: &'a [u8], algorithms: &[&[u8]]) -> Result<Self> {
        let mut certificate = Der(der).only(SEQUENCE)?;
        let before = certificate.0;
        let mut fields = Der(certificate.next(SEQUENCE)?);
        let signed = &before[..before.len() - certificate.0.len()];
        let algorithm = certificate.next(SEQUENCE)?;
        if !algorithms.contains(&algorithm) {
            return Err(Error::InvalidCertificate);
        }
        let signature = whole_bytes(certificate.next(BIT_STRING)?)?;
        certificate.end()?;

        fields.next(VERSION)?;
        fields.next(INTEGER)?; // serial number
                               // The signed part names the algorithm too, and both must agree.
        fields.expect(SEQUENCE, algorithm)?;
        let issuer = fields.next(SEQUENCE)?;
        let valid_until = Self::last_day(fields.next(SEQUENCE)?)?;
        let subject = fields.next(SEQUENCE)?;
        let modulus = Self::modulus(fields.next(SEQUENCE)?)?;
        let extensions = fields.next(EXTENSIONS)?;
        fields.end()?;
        let (is_authority, names) = Self::extensions(extensions)?;
        Ok(Self { signed, signature, issuer, subject, valid_until, modulus, is_authority, names })
    }

    /// The pinned authority that this certificate says it comes from.
    pub fn authority(&self) -> Result<Certificate<'static>> {
        for der in AUTHORITIES {
            let authority = Certificate::pinned(der)?;
            if authority.subject == self.issuer {
                return Ok(authority);
            }
        }
        Err(Error::UnknownAuthority)
    }

    /// Checks that `authority` issued this certificate. `digest` is the SHA-256 of
    /// [`Certificate::signed`]: the caller computes it, because a contract has a faster way.
    pub fn check_issuer(&self, authority: &Certificate, digest: &[u8; 32]) -> Result<()> {
        if self.issuer != authority.subject || !authority.is_authority {
            return Err(Error::UnknownAuthority);
        }
        let mut r_squared = [0; 512];
        let r_squared = &mut r_squared[..authority.modulus.len().min(512)];
        rsa::r_squared(authority.modulus, r_squared)?;
        rsa::verify(authority.modulus, r_squared, self.signature, digest)
            .map_err(|_| Error::InvalidCertificate)
    }

    /// Whether the certificate was issued for exactly this web domain. Like browsers, this ignores
    /// the owner's name: only the list of alternative names counts.
    pub fn is_for(&self, domain: &[u8]) -> bool {
        let mut names = Der(self.names);
        while !names.0.is_empty() {
            match names.any() {
                Ok((DNS_NAME, name)) if name == domain => return true,
                Ok(_) => {}
                Err(_) => return false,
            }
        }
        false
    }

    fn last_day(validity: &[u8]) -> Result<u32> {
        let mut validity = Der(validity);
        validity.next(UTC_TIME)?; // first day
                                  // yymmddhhmmssZ. This form is mandatory until 2049.
        let end = validity.next(UTC_TIME)?;
        validity.end()?;
        if end.len() != 13 || !end[..12].iter().all(u8::is_ascii_digit) || end[12] != b'Z' {
            return Err(Error::InvalidCertificate);
        }
        let day = 20_000_000 + date::number(&end[..6]);
        date::days(day).map(|_| day).ok_or(Error::InvalidCertificate)
    }

    fn modulus(key: &'a [u8]) -> Result<&'a [u8]> {
        let mut key = Der(key);
        key.expect(SEQUENCE, RSA)?;
        let numbers = whole_bytes(key.next(BIT_STRING)?)?;
        key.end()?;
        let mut numbers = Der(numbers).only(SEQUENCE)?;
        // A leading zero marks a positive number whose top bit is set.
        let modulus = numbers.next(INTEGER)?.strip_prefix(&[0]).ok_or(Error::InvalidCertificate)?;
        numbers.expect(INTEGER, EXPONENT)?;
        numbers.end()?;
        Ok(modulus)
    }

    /// Whether the owner is an authority, and its alternative names.
    fn extensions(extensions: &'a [u8]) -> Result<(bool, &'a [u8])> {
        let mut is_authority = false;
        let mut names: &[u8] = &[];
        let mut list = Der(extensions).only(SEQUENCE)?;
        while !list.0.is_empty() {
            let mut extension = Der(list.next(SEQUENCE)?);
            let name = extension.next(OBJECT_ID)?;
            // An optional "critical" flag may come before the value.
            let value = loop {
                if let (OCTET_STRING, value) = extension.any()? {
                    break Der(value);
                }
            };
            if name == ALTERNATIVE_NAMES {
                names = value.only(SEQUENCE)?.0;
            } else if name == BASIC_CONSTRAINTS {
                // Absent means "no".
                let mut constraints = value.only(SEQUENCE)?;
                is_authority =
                    !constraints.0.is_empty() && constraints.any()? == (BOOLEAN, &[0xff]);
            }
        }
        Ok((is_authority, names))
    }
}

/// Content of a bit string made of whole bytes.
fn whole_bytes(bits: &[u8]) -> Result<&[u8]> {
    bits.strip_prefix(&[0]).ok_or(Error::InvalidCertificate)
}

/// Reads DER values one after the other.
struct Der<'a>(&'a [u8]);

impl<'a> Der<'a> {
    /// Tag and content of the next value.
    fn any(&mut self) -> Result<(u8, &'a [u8])> {
        let (tag, length, rest) = match *self.0 {
            [tag, length @ 0..=0x7f, ref rest @ ..] => (tag, length as usize, rest),
            // DER only allows a long form when a shorter one does not fit.
            [tag, 0x81, length, ref rest @ ..] if length >= 0x80 => (tag, length as usize, rest),
            [tag, 0x82, high, low, ref rest @ ..] if high > 0 => {
                (tag, (high as usize) << 8 | low as usize, rest)
            }
            _ => return Err(Error::InvalidCertificate),
        };
        let (content, rest) = rest.split_at_checked(length).ok_or(Error::InvalidCertificate)?;
        self.0 = rest;
        Ok((tag, content))
    }

    /// Content of the next value, which must have this tag.
    fn next(&mut self, tag: u8) -> Result<&'a [u8]> {
        match self.any()? {
            (found, content) if found == tag => Ok(content),
            _ => Err(Error::InvalidCertificate),
        }
    }

    /// Skips the next value, which must be exactly this one.
    fn expect(&mut self, tag: u8, content: &[u8]) -> Result<()> {
        if self.next(tag)? == content {
            Ok(())
        } else {
            Err(Error::InvalidCertificate)
        }
    }

    /// Enters a value that must be the only one.
    fn only(mut self, tag: u8) -> Result<Der<'a>> {
        let content = self.next(tag)?;
        self.end()?;
        Ok(Der(content))
    }

    fn end(&self) -> Result<()> {
        if self.0.is_empty() {
            Ok(())
        } else {
            Err(Error::InvalidCertificate)
        }
    }
}

//! Real receipts and certificates of the Copernicus Traceability Service, from 2023 to 2026.

use canopee_core::radar::product::{self as radar, Band, Product};
use canopee_core::receipt::{file_hash, find, product, File};
use canopee_core::x509::{Certificate, AUTHORITIES, DOMAIN};
use canopee_core::{rsa, Error};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf};

fn data(folder: &str) -> Vec<PathBuf> {
    let root = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/");
    let entries = fs::read_dir(format!("{root}{folder}")).unwrap();
    let mut paths: Vec<_> = entries.map(|entry| entry.unwrap().path()).collect();
    paths.sort();
    paths
}

fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

/// Certificates of the keys that signed receipts, from the oldest to the latest.
fn certificates() -> Vec<Vec<u8>> {
    let paths = data("certificates");
    let of_copernicus = paths.iter().filter(|path| path.to_str().unwrap().contains("/copernicus-"));
    of_copernicus.map(|path| fs::read(path).unwrap()).collect()
}

struct Key {
    modulus: Vec<u8>,
    r_squared: Vec<u8>,
    valid_until: u32,
}

fn keys() -> Vec<Key> {
    let read = |der: &Vec<u8>| {
        let certificate = Certificate::parse(der).unwrap();
        let mut r_squared = vec![0; certificate.modulus.len()];
        rsa::r_squared(certificate.modulus, &mut r_squared).unwrap();
        let modulus = certificate.modulus.to_vec();
        Key { modulus, r_squared, valid_until: certificate.valid_until }
    };
    certificates().iter().map(read).collect()
}

#[test]
fn the_authority_issued_every_certificate() {
    let authority = Certificate::parse(AUTHORITIES[0]).unwrap();
    assert_eq!(authority.valid_until, 20271102);
    assert!(authority.is_authority && !authority.is_for(DOMAIN));
    let mut ends = vec![];
    for der in &certificates()[..4] {
        let certificate = Certificate::parse(der).unwrap();
        assert_eq!(certificate.authority().unwrap().signed, authority.signed);
        certificate.check_issuer(&authority, &sha256(certificate.signed)).unwrap();
        assert!(certificate.is_for(DOMAIN) && !certificate.is_authority);
        assert!(!certificate.is_for(b"dataspace.copernicus.eu"));
        assert!(!certificate.is_for(b"race.dataspace.copernicus.eu"));
        ends.push((certificate.modulus.len(), certificate.valid_until));
    }
    assert_eq!(ends, [(256, 20240515), (512, 20250104), (256, 20251229), (512, 20261230)]);
}

/// Changing any byte must break either the reading or the signature. A panic would also fail.
#[test]
fn a_modified_certificate_is_refused() {
    for der in certificates() {
        let authority = Certificate::parse(&der).unwrap().authority().unwrap();
        for position in 0..der.len() {
            for flip in [0x01, 0x80] {
                let mut changed = der.clone();
                changed[position] ^= flip;
                let Ok(certificate) = Certificate::parse(&changed) else { continue };
                let digest = sha256(certificate.signed);
                // The signature takes longer to check: a few positions are enough.
                if digest == sha256(Certificate::parse(&der).unwrap().signed) || position % 97 == 0
                {
                    let result = certificate.check_issuer(&authority, &digest);
                    assert!(result.is_err(), "byte {position}");
                }
            }
        }
        for length in 0..der.len() {
            assert!(Certificate::parse(&der[..length]).is_err());
        }
        let mut longer = der.clone();
        longer.push(0);
        assert!(Certificate::parse(&longer).is_err());
    }
}

/// The key of December 2026 comes from another authority, whose own certificate uses SHA-384.
#[test]
fn the_new_authority_issued_the_latest_certificate() {
    // Only a pinned authority may be signed with SHA-384: anyone else is read strictly.
    assert_eq!(Certificate::parse(AUTHORITIES[2]).err(), Some(Error::InvalidCertificate));
    let der = certificates().pop().unwrap();
    let certificate = Certificate::parse(&der).unwrap();
    let authority = certificate.authority().unwrap();
    assert_eq!((authority.modulus.len(), authority.valid_until), (512, 20320525));
    assert!(authority.is_authority && !authority.is_for(DOMAIN));
    certificate.check_issuer(&authority, &sha256(certificate.signed)).unwrap();
    assert!(certificate.is_for(DOMAIN) && !certificate.is_authority);
    assert_eq!((certificate.modulus.len(), certificate.valid_until), (512, 20270709));

    let old = Certificate::parse(AUTHORITIES[0]).unwrap();
    let result = certificate.check_issuer(&old, &sha256(certificate.signed));
    assert_eq!(result, Err(Error::UnknownAuthority));
}

/// The root of the authority is a different one: a certificate cannot vouch for itself.
#[test]
fn another_issuer_is_refused() {
    let authority = Certificate::parse(AUTHORITIES[0]).unwrap();
    let result = authority.check_issuer(&authority, &sha256(authority.signed));
    assert_eq!(result, Err(Error::UnknownAuthority));
    assert_eq!(authority.authority().err(), Some(Error::UnknownAuthority));
}

/// The certificate that the website of the Traceability Service shows since November 2026.
#[test]
fn an_authority_can_vouch_for_another() {
    let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/certificates");
    let read = |name: &str| fs::read(format!("{folder}/{name}.der")).unwrap();
    let (website, intermediate) = (read("lets-encrypt-2026-11-27"), read("lets-encrypt-yr1"));
    let website = Certificate::parse(&website).unwrap();
    let intermediate = Certificate::parse(&intermediate).unwrap();
    let root = intermediate.authority().unwrap();
    assert_eq!((root.modulus.len(), root.valid_until), (512, 20450902));
    intermediate.check_issuer(&root, &sha256(intermediate.signed)).unwrap();
    website.check_issuer(&intermediate, &sha256(website.signed)).unwrap();
    assert!(website.is_for(DOMAIN) && website.valid_until == 20270225);
    assert!(intermediate.is_authority && !website.is_authority);

    // An ordinary certificate must never vouch for another one, whatever names it carries.
    let mut impostor = website;
    impostor.subject = intermediate.subject;
    impostor.modulus = intermediate.modulus;
    let result = website.check_issuer(&impostor, &sha256(website.signed));
    assert_eq!(result, Err(Error::UnknownAuthority));
    // Skipping the intermediate does not work either.
    assert_eq!(website.authority().err(), Some(Error::UnknownAuthority));
}

#[test]
fn receipts_are_signed_by_exactly_one_key() {
    let keys = keys();
    let mut sizes = vec![];
    for folder in data("images").into_iter().filter(|path| path.is_dir()) {
        let message = fs::read(folder.join("receipt.txt")).unwrap();
        let signature = fs::read(folder.join("receipt.sig")).unwrap();
        let digest = sha256(&message);
        let mut valid = keys
            .iter()
            .filter(|key| rsa::verify(&key.modulus, &key.r_squared, &signature, &digest).is_ok());
        let key = valid.next().unwrap();
        assert!(valid.next().is_none());
        sizes.push(8 * key.modulus.len());

        let at = File::ALL.map(|file| find(&message, file).unwrap());
        let image = product(&message, at[0]).unwrap();
        assert!([b"20LKP", b"22MDB"].contains(&&image.tile()));
        assert_eq!(image.acquired_on().to_string(), folder.file_name().unwrap().to_str().unwrap());
        assert!(image.acquired_on() <= key.valid_until);
        let hashes: Vec<_> = File::ALL
            .iter()
            .zip(at)
            .map(|(file, at)| file_hash(&message, at, &image, *file).unwrap())
            .collect();
        assert!(hashes[0] != hashes[1] && hashes[1] != hashes[2]);
        // Each file is only found at its own position.
        assert_eq!(file_hash(&message, at[1], &image, File::Classes), Err(Error::WrongFile));

        // One changed byte, in the text or in the signature, and nothing is accepted.
        for position in (0..message.len()).step_by(message.len() / 5) {
            let mut changed = message.clone();
            changed[position] ^= 1;
            let result = rsa::verify(&key.modulus, &key.r_squared, &signature, &sha256(&changed));
            assert_eq!(result, Err(Error::ReceiptModified));
        }
        for position in [0, 1, signature.len() / 2, signature.len() - 1] {
            let mut changed = signature.clone();
            changed[position] ^= 1;
            let result = rsa::verify(&key.modulus, &key.r_squared, &changed, &digest);
            assert_eq!(result, Err(Error::ReceiptModified));
        }
        // Signatures that are not reduced, or trivial.
        for other in [vec![0; signature.len()], key.modulus.clone(), vec![0xff; signature.len()]] {
            let result = rsa::verify(&key.modulus, &key.r_squared, &other, &digest);
            assert_eq!(result, Err(Error::ReceiptModified));
        }
        assert!(rsa::verify(&key.modulus, &key.r_squared, &signature[1..], &digest).is_err());
    }
    assert!(sizes.contains(&2048) && sizes.contains(&4096));
}

#[test]
fn radar_receipts_name_four_files() {
    let keys = keys();
    let folders: Vec<_> = data("radar").into_iter().filter(|path| path.is_dir()).collect();
    assert_eq!(folders.len(), 9);
    for folder in folders {
        let message = fs::read(folder.join("receipt.txt")).unwrap();
        let signature = fs::read(folder.join("receipt.sig")).unwrap();
        let digest = sha256(&message);
        let is_valid =
            |key: &&Key| rsa::verify(&key.modulus, &key.r_squared, &signature, &digest).is_ok();
        assert_eq!(keys.iter().filter(is_valid).count(), 1);

        let start = message.windows(7).position(|text| text == b"S1A_IW_").unwrap();
        let image = Product::parse(&message[start..start + radar::PRODUCT_LENGTH]).unwrap();
        assert_eq!(image.acquired_on().to_string(), folder.file_name().unwrap().to_str().unwrap());
        let mut hashes = vec![];
        for band in Band::ALL {
            for file in [radar::File::Measurement, radar::File::Calibration] {
                let at = radar::find(&message, &image, band, file).unwrap();
                hashes.push(radar::file_hash(&message, at, &image, band, file).unwrap());
                // Any other position is refused, and so is the entry of another file.
                for other in (0..message.len() + 100).filter(|other| *other != at) {
                    let result = radar::file_hash(&message, other, &image, band, file);
                    assert_eq!(result, Err(Error::WrongFile));
                }
            }
        }
        hashes.sort();
        hashes.dedup();
        assert_eq!(hashes.len(), 4);
    }
}

#[test]
fn weak_keys_are_refused() {
    let mut out = [0; 512];
    let odd = |length: usize, first: u8, last: u8| {
        let mut modulus = vec![0x55; length];
        (modulus[0], modulus[length - 1]) = (first, last);
        modulus
    };
    assert!(rsa::r_squared(&odd(256, 0x80, 1), &mut out[..256]).is_ok());
    for (modulus, length) in [
        (odd(128, 0x80, 1), 128),
        (odd(255, 0x80, 1), 255),
        (odd(256, 0x80, 2), 256),
        (odd(256, 0x7f, 1), 256),
        (odd(256, 0x80, 1), 512),
    ] {
        assert_eq!(rsa::r_squared(&modulus, &mut out[..length]), Err(Error::UnsupportedKey));
    }
}

//! Which keys may sign receipts.
//!
//! Copernicus uses a new key at least each year. Its certificate proves it, so anyone can add it, and
//! a new certificate for the same key makes it valid for longer. If Copernicus moves to an authority
//! that this contract does not know, the administrator can still announce a key, which is then marked
//! as not certified and only works after a public delay.

use crate::{config, keep_entry_alive, Storage};
use alloc::vec;
use canopee_core::x509::{Certificate, DOMAIN};
use canopee_core::{date, rsa};
use canopee_reader_interface::{Key, ReaderError};
use soroban_sdk::{contractevent, Bytes, BytesN, Env};

#[contractevent]
pub struct KeyAdded {
    #[topic]
    pub id: BytesN<32>,
    pub certified: bool,
    pub active_from: u64,
    pub valid_until: u32,
}

#[contractevent]
pub struct KeyCancelled {
    #[topic]
    pub id: BytesN<32>,
}

pub fn get(env: &Env, id: &BytesN<32>) -> Option<Key> {
    env.storage().persistent().get(&Storage::Key(id.clone()))
}

/// A key that may be used now.
pub fn active(env: &Env, id: &BytesN<32>) -> Result<Key, ReaderError> {
    let key = get(env, id).ok_or(ReaderError::UnknownKey)?;
    if key.active_from > env.ledger().timestamp() {
        return Err(ReaderError::KeyNotActive);
    }
    keep_entry_alive(env, &Storage::Key(id.clone()));
    Ok(key)
}

pub fn add_certificate(
    env: &Env,
    der: &Bytes,
    intermediate: Option<&Bytes>,
) -> Result<BytesN<32>, ReaderError> {
    let der = der.to_alloc_vec();
    let certificate = Certificate::parse(&der)?;
    if let Some(der) = intermediate {
        let der = der.to_alloc_vec();
        let intermediate = Certificate::parse(&der)?;
        check_issuer(env, &intermediate, &intermediate.authority()?)?;
        check_issuer(env, &certificate, &intermediate)?;
    } else {
        check_issuer(env, &certificate, &certificate.authority()?)?;
    }
    if !certificate.is_for(DOMAIN) {
        return Err(ReaderError::WrongDomain);
    }

    let modulus = Bytes::from_slice(env, certificate.modulus);
    let id = id(env, &modulus);
    // A certificate also confirms a key that the administrator had announced, and it renews a key
    // that an older certificate had proved.
    if get(env, &id).is_some_and(|key| key.certified && key.valid_until >= certificate.valid_until)
    {
        return Err(ReaderError::KeyExists);
    }
    let now = env.ledger().timestamp();
    store(env, &id, modulus, certificate.valid_until, true, now)?;
    Ok(id)
}

fn check_issuer(
    env: &Env,
    certificate: &Certificate,
    issuer: &Certificate,
) -> Result<(), ReaderError> {
    if date::from_unix(env.ledger().timestamp()) > issuer.valid_until {
        return Err(ReaderError::AuthorityExpired);
    }
    let digest = env.crypto().sha256(&Bytes::from_slice(env, certificate.signed)).to_array();
    Ok(certificate.check_issuer(issuer, &digest)?)
}

pub fn propose(env: &Env, modulus: Bytes, valid_until: u32) -> Result<BytesN<32>, ReaderError> {
    let config = config(env);
    config.admin.require_auth();
    let id = id(env, &modulus);
    if get(env, &id).is_some() {
        return Err(ReaderError::KeyExists);
    }
    let active_from = env.ledger().timestamp() + config.key_delay;
    store(env, &id, modulus, valid_until, false, active_from)?;
    Ok(id)
}

pub fn cancel(env: &Env, id: &BytesN<32>) -> Result<(), ReaderError> {
    config(env).admin.require_auth();
    let key = get(env, id).ok_or(ReaderError::UnknownKey)?;
    if key.certified || key.active_from <= env.ledger().timestamp() {
        return Err(ReaderError::KeyActive);
    }
    env.storage().persistent().remove(&Storage::Key(id.clone()));
    KeyCancelled { id: id.clone() }.publish(env);
    Ok(())
}

fn id(env: &Env, modulus: &Bytes) -> BytesN<32> {
    env.crypto().sha256(modulus).to_bytes()
}

fn store(
    env: &Env,
    id: &BytesN<32>,
    modulus: Bytes,
    valid_until: u32,
    certified: bool,
    active_from: u64,
) -> Result<(), ReaderError> {
    let mut r_squared = vec![0; modulus.len() as usize];
    rsa::r_squared(&modulus.to_alloc_vec(), &mut r_squared)?;
    let r_squared = Bytes::from_slice(env, &r_squared);
    let entry = Storage::Key(id.clone());
    let key = Key { modulus, r_squared, valid_until, certified, active_from };
    env.storage().persistent().set(&entry, &key);
    keep_entry_alive(env, &entry);
    KeyAdded { id: id.clone(), certified, active_from, valid_until }.publish(env);
    Ok(())
}

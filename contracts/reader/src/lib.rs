//! Reads pixels from signed Sentinel-2 images.
//!
//! This contract holds no money and makes no decision. It answers one question: what did the
//! satellite see on this parcel, on that day? The answer only depends on bytes that Copernicus
//! signed. See `canopee-core` for the checks and `canopee-reader-interface` to call this contract.
#![no_std]

extern crate alloc;

mod image;
mod keys;

use canopee_core::receipt::File;
use canopee_core::rule;
use canopee_reader_interface::{
    Config, Evidence, Key, Observation, Parcel, Pixels, Reader, ReaderError,
};
use image::Scene;
use soroban_sdk::{contract, contractimpl, contracttype, Address, Bytes, BytesN, Env, String};

/// Ledgers of 5 seconds in a day.
const DAY: u32 = 17_280;

#[contracttype]
enum Storage {
    Config,
    Key(BytesN<32>),
    /// Hashes of the files of an image, as signed with a key.
    Image(String, BytesN<32>),
}

#[contract]
pub struct ReaderContract;

#[contractimpl]
impl ReaderContract {
    pub fn __constructor(env: Env, admin: Address, key_delay: u64) {
        env.storage().instance().set(&Storage::Config, &Config { admin, key_delay });
    }
}

#[contractimpl]
impl Reader for ReaderContract {
    fn observe(env: Env, evidence: Evidence, parcel: Parcel) -> Result<Observation, ReaderError> {
        keep_alive(&env);
        let scene = Scene::read(&env, &evidence, &parcel)?;
        let area = parcel.area();
        let clear = bitmap(&env, area.pixels(), |pixel| {
            let (column, row) = (pixel % area.width, pixel / area.width);
            rule::is_clear_pixel(&scene.classes, area.width, column, row)
        });
        let mut values = scene.near.iter().zip(&scene.short);
        let forest = bitmap(&env, area.pixels(), |_| {
            values.next().is_some_and(|(near, short)| rule::is_forest(*near, *short))
        });
        Ok(Observation {
            acquired_on: scene.acquired_on,
            key: evidence.key,
            certified: scene.certified,
            clear,
            forest,
        })
    }

    fn pixels(env: Env, evidence: Evidence, parcel: Parcel) -> Result<Pixels, ReaderError> {
        let scene = Scene::read(&env, &evidence, &parcel)?;
        let bytes = |values: &[i32], file: File| {
            let size = if file == File::Classes { 1 } else { 2 };
            let bytes = values
                .iter()
                .flat_map(|value| (*value as u16).to_be_bytes().into_iter().skip(2 - size));
            Bytes::from_slice(&env, &bytes.collect::<alloc::vec::Vec<u8>>())
        };
        Ok(Pixels {
            classes: bytes(&scene.classes, File::Classes),
            near: bytes(&scene.near, File::NearInfrared),
            short: bytes(&scene.short, File::ShortWaveInfrared),
        })
    }

    fn add_certificate(
        env: Env,
        certificate: Bytes,
        intermediate: Option<Bytes>,
    ) -> Result<BytesN<32>, ReaderError> {
        keep_alive(&env);
        keys::add_certificate(&env, &certificate, intermediate.as_ref())
    }

    fn propose_key(env: Env, modulus: Bytes, valid_until: u32) -> Result<BytesN<32>, ReaderError> {
        keep_alive(&env);
        keys::propose(&env, modulus, valid_until)
    }

    fn cancel_key(env: Env, id: BytesN<32>) -> Result<(), ReaderError> {
        keep_alive(&env);
        keys::cancel(&env, &id)
    }

    fn key(env: Env, id: BytesN<32>) -> Option<Key> {
        keys::get(&env, &id)
    }

    fn is_recorded(env: Env, product: String, key: BytesN<32>) -> bool {
        env.storage().persistent().has(&Storage::Image(product, key))
    }

    fn config(env: Env) -> Config {
        config(&env)
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Storage::Config).unwrap()
}

/// Keeps the settings of the contract readable. Its code is much larger and its storage costs more:
/// a separate command pays for it (`npm run extend`), so that no caller gets a surprising bill.
fn keep_alive(env: &Env) {
    let contract = env.current_contract_address();
    env.deployer().extend_ttl_for_contract_instance(contract, 30 * DAY, 90 * DAY);
}

/// Same for one entry: images and keys must stay readable for the whole life of an agreement.
fn keep_entry_alive(env: &Env, entry: &Storage) {
    let longest = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(entry, longest / 2, longest);
}

/// One bit per pixel, highest bit first.
fn bitmap(env: &Env, pixels: u32, mut is_set: impl FnMut(u32) -> bool) -> Bytes {
    let mut bits = alloc::vec![0u8; pixels.div_ceil(8) as usize];
    for pixel in 0..pixels {
        if is_set(pixel) {
            bits[(pixel / 8) as usize] |= 0x80 >> (pixel % 8);
        }
    }
    Bytes::from_slice(env, &bits)
}

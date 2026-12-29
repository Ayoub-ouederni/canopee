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
    Config, Evidence, Key, Observation, Parcel, Photos, Picture, Pixels, Reader, ReaderError,
};
use image::Scene;
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contract, contractimpl, contracttype, Address, Bytes, BytesN, Env, String, Vec};

/// Ledgers of 5 seconds in a day.
const DAY: u32 = 17_280;
/// Days during which the reader remembers what a picture shows. Whoever needs it later reads the
/// picture again: the file stays public, and its signature too.
const MEMORY_DAYS: u32 = 30;

#[contracttype]
enum Storage {
    Config,
    Key(BytesN<32>),
    /// Hashes of the files of an image, as signed with a key.
    Image(String, BytesN<32>),
    /// What a picture shows of a parcel, by hash of their names, which are long.
    Seen(BytesN<32>),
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
impl Photos for ReaderContract {
    fn seen(env: Env, land: Vec<Parcel>, pictures: Vec<Picture>) -> Vec<Option<Observation>> {
        let mut answers = Vec::new(&env);
        for parcel in land.iter() {
            for picture in pictures.iter() {
                answers.push_back(env.storage().temporary().get(&seen(&env, &parcel, &picture)));
            }
        }
        answers
    }
}

#[contractimpl]
impl Reader for ReaderContract {
    fn read(env: Env, evidence: Evidence, parcel: Parcel) -> Result<Observation, ReaderError> {
        keep_alive(&env);
        let scene = Scene::read(&env, &evidence, &parcel)?;
        let area = parcel.area();
        let mut index = alloc::vec![rule::HIDDEN; area.pixels() as usize];
        for (pixel, value) in (0..).zip(&mut index) {
            if rule::is_clear_pixel(
                &scene.classes,
                area.width,
                pixel % area.width,
                pixel / area.width,
            ) {
                *value = rule::index(scene.near[pixel as usize], scene.short[pixel as usize]);
            }
        }
        let observation = Observation {
            acquired_on: scene.acquired_on,
            certified: scene.certified,
            index: Bytes::from_slice(&env, &index),
        };
        let picture = Picture { product: evidence.product, key: evidence.key };
        let entry = seen(&env, &parcel, &picture);
        env.storage().temporary().set(&entry, &observation);
        env.storage().temporary().extend_ttl(&entry, MEMORY_DAYS * DAY, MEMORY_DAYS * DAY);
        Ok(observation)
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

/// Storage entry of a parcel in a picture.
fn seen(env: &Env, parcel: &Parcel, picture: &Picture) -> Storage {
    let name = (parcel.clone(), picture.clone()).to_xdr(env);
    Storage::Seen(env.crypto().sha256(&name).to_bytes())
}

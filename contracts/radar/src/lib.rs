//! Measures how strong the echo of a forest is in signed radar images of Sentinel-1.
//!
//! This contract holds no money and makes no decision. A radar image weighs 870 MB, but the lines
//! that show a parcel fit in one to three transactions. Once they are all here, the contract keeps
//! the level of the echo of each pixel for some weeks, and compares the levels of nine images when
//! someone asks. See `canopee_core::radar` for the computation.
#![no_std]

extern crate alloc;

mod image;

use canopee_core::radar::change::{self, PASSES, REFERENCES};
use canopee_core::radar::level::same_view;
use canopee_reader_interface::radar::{
    Band, Change, Comparison, Level, Radar, RadarEvidence, RadarReader,
};
use canopee_reader_interface::{Parcel, Picture, ReaderError};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env, String, Vec};

/// Ledgers of 5 seconds in a day.
const DAY: u32 = 17_280;
/// Days during which the contract remembers a level. An answer needs nine images, and the last one
/// can come 100 days after the first one.
const MEMORY_DAYS: u32 = 120;

#[contracttype]
enum Storage {
    /// The contract that knows the keys of Copernicus.
    Keys,
    /// Hashes of the files of an image, as signed with a key.
    Image(String, BytesN<32>),
    /// Sums over the lines already read, by hash of the parcel, picture, band and window.
    Sums(BytesN<32>),
    /// Level of a parcel, by hash of the parcel, picture and band.
    Level(BytesN<32>),
}

#[contract]
pub struct RadarContract;

#[contractimpl]
impl RadarContract {
    pub fn __constructor(env: Env, keys: Address) {
        env.storage().instance().set(&Storage::Keys, &keys);
    }
}

#[contractimpl]
impl RadarReader for RadarContract {
    fn read(env: Env, evidence: RadarEvidence, parcel: Parcel) -> Result<u32, ReaderError> {
        let contract = env.current_contract_address();
        env.deployer().extend_ttl_for_contract_instance(contract, 30 * DAY, 90 * DAY);
        image::read(&env, evidence, &parcel)
    }

    fn level(env: Env, parcel: Parcel, picture: Picture, band: Band) -> Option<Level> {
        env.storage().temporary().get(&level_entry(&env, &parcel, &picture, band))
    }

    fn is_recorded(env: Env, product: String, key: BytesN<32>) -> bool {
        env.storage().persistent().has(&Storage::Image(product, key))
    }

    fn keys(env: Env) -> Address {
        env.storage().instance().get(&Storage::Keys).unwrap()
    }
}

#[contractimpl]
impl Radar for RadarContract {
    fn change(env: Env, comparison: Comparison) -> Result<Change, ReaderError> {
        let Comparison { parcel, forest, passes, references } = comparison;
        parcel.area().check()?;
        let pixels = parcel.area().pixels();
        if forest.len() != pixels.div_ceil(8) {
            return Err(ReaderError::InvalidParcel);
        }
        if (passes.len() as usize, references.len() as usize) != (PASSES, REFERENCES) {
            return Err(ReaderError::NotComparable);
        }
        let forest = forest.to_alloc_vec();
        let forest = |pixel: u32| forest[(pixel / 8) as usize] & (0x80 >> (pixel % 8)) != 0;

        let mut days = [0; PASSES + REFERENCES];
        let mut unproved = Vec::new(&env);
        let mut view = None;
        let mut amount = 0;
        for band in [Band::Vh, Band::Vv] {
            let mut levels: [alloc::vec::Vec<i16>; PASSES + REFERENCES] = Default::default();
            let pictures = passes.iter().chain(references.iter());
            for ((picture, day), levels) in pictures.zip(&mut days).zip(&mut levels) {
                let key = picture.key.clone();
                let level = Self::level(env.clone(), parcel.clone(), picture, band);
                let level = level.ok_or(ReaderError::LevelMissing)?;
                if !same_view(level.view, *view.get_or_insert(level.view)) {
                    return Err(ReaderError::DifferentView);
                }
                if !level.certified && !unproved.contains(&key) {
                    unproved.push_back(key);
                }
                *day = level.acquired_on;
                let bytes = level.levels.to_alloc_vec();
                levels.extend(bytes.as_chunks().0.iter().map(|level| i16::from_be_bytes(*level)));
            }
            let of = |at: usize| levels[at].as_slice();
            let changed = change::between(
                core::array::from_fn(of),
                core::array::from_fn(|at| of(PASSES + at)),
                (0..pixels).map(forest),
            );
            amount += changed.ok_or(ReaderError::TooFewPixels)?;
        }
        let passes: [u32; PASSES] = core::array::from_fn(|at| days[at]);
        let references: [u32; REFERENCES] = core::array::from_fn(|at| days[PASSES + at]);
        if !change::are_comparable(&passes, &references) {
            return Err(ReaderError::NotComparable);
        }
        Ok(Change {
            reference: references[REFERENCES - 1],
            first: passes[0],
            last: passes[PASSES - 1],
            unproved,
            amount: amount.try_into().unwrap_or(u32::MAX),
        })
    }
}

fn level_entry(env: &Env, parcel: &Parcel, picture: &Picture, band: Band) -> Storage {
    let name = (parcel.clone(), picture.clone(), band).to_xdr(env);
    Storage::Level(env.crypto().sha256(&name).to_bytes())
}

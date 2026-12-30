//! An example to copy: a contract that asks the reader of Canopée whether a forest stands, in one
//! place, on one day. It holds no money and only answers yes or no. Yours could pay, insure or vote.
//!
//! 1. Anyone brings a photo to the reader, which checks the signature of Copernicus and remembers what
//!    the photo shows for 30 days: `npm run look` does it.
//! 2. This contract asks the reader what it remembers. It never sees the photo.
#![no_std]

use canopee_core::rule::{FOREST, HIDDEN};
use canopee_reader_interface::{Parcel, PhotosClient, Picture};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, vec, Address, Env};

/// Share of the parcel that must be clear, and share of its clear pixels that must be a forest.
const ENOUGH: u32 = 90;

#[contracttype]
enum Storage {
    Reader,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ExampleError {
    /// Nobody showed this photo of this parcel to the reader in the last 30 days.
    NobodyLooked = 1,
    /// The photo was taken on another day.
    AnotherDay = 2,
    /// Clouds hide more than a tenth of the parcel: nobody can say.
    Clouds = 3,
}

#[contract]
pub struct ExampleContract;

#[contractimpl]
impl ExampleContract {
    /// `reader` is the contract that opens the photos: its address is in `deployments/testnet.json`.
    pub fn __constructor(env: Env, reader: Address) {
        env.storage().instance().set(&Storage::Reader, &reader);
    }

    /// Whether a dense forest covers a parcel on a day (`yyyymmdd`), as seen on a photo of that day.
    ///
    /// The caller chooses the photo, so check what matters to you: here, its day. A photo of today
    /// also says nothing of the past. An agreement that lasts compares each pixel with older photos,
    /// and lets others answer with another one: see `contracts/agreement`.
    pub fn is_standing(
        env: Env,
        parcel: Parcel,
        day: u32,
        picture: Picture,
    ) -> Result<bool, ExampleError> {
        let reader: Address = env.storage().instance().get(&Storage::Reader).unwrap();
        let answers =
            PhotosClient::new(&env, &reader).seen(&vec![&env, parcel], &vec![&env, picture]);
        let seen = answers.first().flatten().ok_or(ExampleError::NobodyLooked)?;
        if seen.acquired_on != day {
            return Err(ExampleError::AnotherDay);
        }
        // One byte per pixel: how green it is, or `HIDDEN` under a cloud.
        let clear = seen.index.iter().filter(|index| *index != HIDDEN).count() as u32;
        let forest = seen.index.iter().filter(|index| (FOREST..HIDDEN).contains(index)).count();
        if clear * 100 < seen.index.len() * ENOUGH {
            return Err(ExampleError::Clouds);
        }
        Ok(forest as u32 * 100 >= clear * ENOUGH)
    }
}

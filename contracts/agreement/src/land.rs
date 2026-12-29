//! What is known about the land, whoever pays for it: reference pictures and lost pixels.
//!
//! These records are public facts read from signed pictures. Anyone can add them, nobody can change
//! them, and every agreement on the same land shares them.

use crate::pixels::{is_forest, Pixels};
use crate::types::{AgreementError, Picture};
use crate::{keep_entry_alive, Storage};
use canopee_reader_interface::{Observation, Parcel};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{Bytes, BytesN, Env, Vec};

const MIN_REFERENCES: u32 = 3;
/// Lost pixels are stored by squares of 16 x 16.
const SQUARE: u32 = 16;

pub fn record(env: &Env, parcel: &Parcel, picture: &Picture, seen: &Observation) {
    let entry = sight(env, parcel, picture);
    env.storage().persistent().set(&entry, seen);
    keep_entry_alive(env, &entry);
}

/// Pixels that were clear and forest on all the references, and were never lost since.
pub fn forest(
    env: &Env,
    parcel: &Parcel,
    references: &Vec<Picture>,
    before: u32,
) -> Result<Pixels, AgreementError> {
    if references.len() < MIN_REFERENCES {
        return Err(AgreementError::TooFewReferences);
    }
    let pixels = parcel.width * parcel.height;
    let mut forest = Pixels::all(pixels).without(&lost(env, parcel));
    let mut years = Vec::new(env);
    for picture in references.iter() {
        let entry = sight(env, parcel, &picture);
        let seen: Observation =
            env.storage().persistent().get(&entry).ok_or(AgreementError::UnknownReference)?;
        keep_entry_alive(env, &entry);
        if !seen.certified {
            return Err(AgreementError::KeyNotAccepted);
        }
        if seen.acquired_on >= before {
            return Err(AgreementError::ReferenceTooRecent);
        }
        let year = seen.acquired_on / 10_000;
        if years.contains(year) {
            return Err(AgreementError::SameYear);
        }
        years.push_back(year);
        forest = forest.and(&Pixels::read(&seen.clear)).and(&Pixels::read(&seen.forest));
    }
    if !is_forest(pixels, &forest) {
        return Err(AgreementError::NotAForest);
    }
    Ok(forest)
}

/// Pixels of a parcel that were lost in any past agreement.
pub fn lost(env: &Env, parcel: &Parcel) -> Pixels {
    let mut lost = Pixels::none(parcel.width * parcel.height);
    for_each_square(parcel, |entry, inside| {
        if let Some(square) = env.storage().persistent().get::<_, BytesN<32>>(entry) {
            let square = square.to_array();
            for (pixel, bit) in inside {
                if square[(bit / 8) as usize] & (0x80 >> (bit % 8)) != 0 {
                    lost.insert(pixel);
                }
            }
        }
    });
    lost
}

/// Remembers for ever that these pixels of the parcel were lost.
pub fn record_lost(env: &Env, parcel: &Parcel, lost: &Pixels) {
    for_each_square(parcel, |entry, inside| {
        let known: Option<BytesN<32>> = env.storage().persistent().get(entry);
        let mut square = known.map_or([0; 32], |square| square.to_array());
        let before = square;
        for (pixel, bit) in inside {
            if lost.contains(pixel) {
                square[(bit / 8) as usize] |= 0x80 >> (bit % 8);
            }
        }
        if square != before {
            env.storage().persistent().set(entry, &BytesN::from_array(env, &square));
            keep_entry_alive(env, entry);
        }
    });
}

/// Calls `visit` for each square that the parcel touches, with the pixels of the parcel inside it:
/// their number in the parcel, and their number in the square.
fn for_each_square(
    parcel: &Parcel,
    mut visit: impl FnMut(&Storage, &mut dyn Iterator<Item = (u32, u32)>),
) {
    let (right, bottom) = (parcel.column + parcel.width, parcel.row + parcel.height);
    for square_row in parcel.row / SQUARE..bottom.div_ceil(SQUARE) {
        for square_column in parcel.column / SQUARE..right.div_ceil(SQUARE) {
            let (x, y) = (square_column * SQUARE, square_row * SQUARE);
            let columns = parcel.column.max(x)..right.min(x + SQUARE);
            let mut inside = (parcel.row.max(y)..bottom.min(y + SQUARE)).flat_map(|row| {
                columns.clone().map(move |column| {
                    let in_parcel =
                        (row - parcel.row) * parcel.width + column - parcel.column;
                    (in_parcel, (row - y) * SQUARE + column - x)
                })
            });
            let entry = Storage::Lost(parcel.tile.clone(), square_column, square_row);
            visit(&entry, &mut inside);
        }
    }
}

/// Storage entry of a parcel in a picture. The key is a hash because the names are long.
fn sight(env: &Env, parcel: &Parcel, picture: &Picture) -> Storage {
    let name: Bytes = (parcel.clone(), picture.clone()).to_xdr(env);
    Storage::Sight(env.crypto().sha256(&name).to_bytes())
}

//! What is known about the land, whoever pays for it: reference pictures and lost pixels.
//!
//! These records are public facts read from signed pictures. Anyone can add them, and every agreement
//! on the same land shares them. Only other pictures can correct a loss, never a person: one of the
//! next 30 days, or three later ones of different years, as for any other land.

use crate::pixels::{is_forest, Pixels};
use crate::types::{AgreementError, Loss, Picture};
use crate::{answers, keep_entry_alive, Storage};
use canopee_reader_interface::{Observation, Parcel, ReaderError};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{panic_with_error, Bytes, BytesN, Env, Vec};

const MIN_REFERENCES: u32 = 3;
/// Lost pixels are stored by squares of 16 x 16.
const SQUARE: u32 = 16;

pub fn record(env: &Env, parcel: &Parcel, picture: &Picture, seen: &Observation) {
    let entry = sight(env, parcel, picture);
    env.storage().persistent().set(&entry, seen);
    keep_entry_alive(env, &entry);
}

/// What the references of an agreement show.
pub struct Baseline {
    /// Pixels that were clear and forest on all of them, and were not lost since the first one.
    pub forest: Pixels,
    pub seen_on: Vec<u32>,
}

pub fn baseline(
    env: &Env,
    parcel: &Parcel,
    references: &Vec<Picture>,
    before: u32,
) -> Result<Baseline, AgreementError> {
    if references.len() < MIN_REFERENCES {
        return Err(AgreementError::TooFewReferences);
    }
    let pixels = parcel.width * parcel.height;
    let mut forest = Pixels::all(pixels);
    let mut seen_on = Vec::new(env);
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
        let year = |day: u32| day / 10_000;
        if seen_on.iter().any(|other| year(other) == year(seen.acquired_on)) {
            return Err(AgreementError::SameYear);
        }
        seen_on.push_back(seen.acquired_on);
        forest = forest.and(&Pixels::read(&seen.clear)).and(&Pixels::read(&seen.forest));
    }
    let first = seen_on.iter().min().unwrap_or(0);
    let forest = forest.without(&lost(env, parcel, first));
    if !is_forest(pixels, &forest) {
        return Err(AgreementError::NotAForest);
    }
    Ok(Baseline { forest, seen_on })
}

/// Pixels of a parcel that were lost in any past agreement, on this day or later.
pub fn lost(env: &Env, parcel: &Parcel, since: u32) -> Pixels {
    if let Err(error) = parcel.area().check() {
        panic_with_error!(env, ReaderError::from(error));
    }
    let mut lost = Pixels::none(parcel.width * parcel.height);
    for_each_square(parcel, |entry, inside| {
        let known = losses(env, entry);
        let recent = known.iter().filter(|loss| loss.day >= since);
        let square = recent.fold([0; 32], |all, loss| or(&all, &loss.pixels.to_array()));
        for (pixel, bit) in inside {
            if square[(bit / 8) as usize] & (0x80 >> (bit % 8)) != 0 {
                lost.insert(pixel);
            }
        }
    });
    lost
}

/// Remembers that a picture of this day proved the loss of these pixels.
pub fn record_lost(env: &Env, parcel: &Parcel, day: u32, lost: &Pixels) {
    for_each_square(parcel, |entry, inside| {
        let mut pixels = square_of(lost, inside);
        if pixels == [0; 32] {
            return;
        }
        let mut losses = losses(env, entry);
        if let Some(at) = losses.iter().position(|loss| loss.day == day) {
            pixels = or(&pixels, &losses.get_unchecked(at as u32).pixels.to_array());
            losses.remove(at as u32);
        }
        losses.push_back(Loss { day, pixels: BytesN::from_array(env, &pixels) });
        save_losses(env, entry, &losses);
    });
}

/// Forgets the losses that a picture of the forest answers, pixel by pixel. Returns whether there
/// were any.
pub fn restore(env: &Env, parcel: &Parcel, day: u32, standing: &Pixels) -> bool {
    let mut restored = false;
    for_each_square(parcel, |entry, inside| {
        let standing = square_of(standing, inside);
        let known = losses(env, entry);
        let mut left = Vec::new(env);
        for mut loss in known.iter() {
            if answers(day, loss.day) {
                let pixels = without(&loss.pixels.to_array(), &standing);
                loss.pixels = BytesN::from_array(env, &pixels);
            }
            if loss.pixels.to_array() != [0; 32] {
                left.push_back(loss);
            }
        }
        if left != known {
            restored = true;
            save_losses(env, entry, &left);
        }
    });
    restored
}

/// Losses known in a square, one per day.
fn losses(env: &Env, entry: &Storage) -> Vec<Loss> {
    env.storage().persistent().get(entry).unwrap_or_else(|| Vec::new(env))
}

fn save_losses(env: &Env, entry: &Storage, losses: &Vec<Loss>) {
    if losses.is_empty() {
        env.storage().persistent().remove(entry);
    } else {
        env.storage().persistent().set(entry, losses);
        keep_entry_alive(env, entry);
    }
}

/// The pixels of a parcel that are in a square, numbered as the square does.
fn square_of(pixels: &Pixels, inside: &mut dyn Iterator<Item = (u32, u32)>) -> [u8; 32] {
    let mut square = [0; 32];
    for (_, bit) in inside.filter(|(pixel, _)| pixels.contains(*pixel)) {
        square[(bit / 8) as usize] |= 0x80 >> (bit % 8);
    }
    square
}

fn or(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    core::array::from_fn(|i| a[i] | b[i])
}

fn without(a: &[u8; 32], b: &[u8; 32]) -> [u8; 32] {
    core::array::from_fn(|i| a[i] & !b[i])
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
                    let in_parcel = (row - parcel.row) * parcel.width + column - parcel.column;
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

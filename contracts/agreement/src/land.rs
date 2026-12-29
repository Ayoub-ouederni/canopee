//! What is known about the land, whoever pays for it: the pixels that were lost in a past agreement.
//!
//! These records are public facts read from signed pictures, and every agreement on the same land
//! shares them. A picture of the next 30 days can correct them, but no person can. Someone could
//! still mark the forest of someone else, with an agreement of their own on a day of haze. So a mark
//! warns but never forbids: the payer of a new agreement can accept it.

use crate::judge::ANSWER_DAYS;
use crate::pixels::Pixels;
use crate::types::{AgreementError, Loss};
use crate::{number, save, Storage, MAX_PLOTS};
use canopee_reader_interface::Parcel;
use soroban_sdk::{BytesN, Env, Vec};

/// Lost pixels are stored by squares of 64 x 64.
const SQUARE: u32 = 64;
const BYTES: usize = (SQUARE * SQUARE / 8) as usize;

/// Checks that the parcels of an agreement are in one tile and do not overlap.
pub fn check(land: &Vec<Parcel>) -> Result<(), AgreementError> {
    if land.is_empty() || land.len() > MAX_PLOTS {
        return Err(AgreementError::InvalidLand);
    }
    for (index, parcel) in (0..).zip(land.iter()) {
        let overlaps = |other: &Parcel| {
            let apart = |a: u32, a_length: u32, b: u32, b_length: u32| {
                a + a_length <= b || b + b_length <= a
            };
            !apart(parcel.column, parcel.width, other.column, other.width)
                && !apart(parcel.row, parcel.height, other.row, other.height)
        };
        let mut others = land.iter().take(index);
        if parcel.area().check().is_err()
            || others.any(|other| other.tile != parcel.tile || overlaps(&other))
        {
            return Err(AgreementError::InvalidLand);
        }
    }
    Ok(())
}

/// Pixels of a parcel that were lost in any past agreement, on this day or later.
pub fn lost(env: &Env, parcel: &Parcel, since: u32) -> Pixels {
    let mut lost = Pixels::NONE;
    for_each_square(parcel, |entry, inside| {
        let mut square = [0; BYTES];
        for loss in losses(env, entry).iter().filter(|loss| loss.day >= since) {
            let pixels = loss.pixels.to_array();
            square.iter_mut().zip(pixels).for_each(|(all, more)| *all |= more);
        }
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
    if lost.is_empty() {
        return;
    }
    for_each_square(parcel, |entry, inside| {
        let mut pixels = square_of(lost, inside);
        if pixels == [0; BYTES] {
            return;
        }
        let mut losses = losses(env, entry);
        if let Some(at) = losses.iter().position(|loss| loss.day == day) {
            let known = losses.get_unchecked(at as u32).pixels.to_array();
            pixels.iter_mut().zip(known).for_each(|(all, more)| *all |= more);
            losses.remove(at as u32);
        }
        losses.push_back(Loss { day, pixels: BytesN::from_array(env, &pixels) });
        save(env, entry, &losses);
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
            let mut pixels = loss.pixels.to_array();
            let (seen, lost) = (number(day), number(loss.day));
            if seen > lost && seen - lost <= ANSWER_DAYS {
                pixels.iter_mut().zip(standing).for_each(|(lost, still)| *lost &= !still);
                loss.pixels = BytesN::from_array(env, &pixels);
            }
            if pixels != [0; BYTES] {
                left.push_back(loss);
            }
        }
        if left != known {
            restored = true;
            if left.is_empty() {
                env.storage().persistent().remove(entry);
            } else {
                save(env, entry, &left);
            }
        }
    });
    restored
}

/// Losses known in a square, one per day.
fn losses(env: &Env, entry: &Storage) -> Vec<Loss> {
    env.storage().persistent().get(entry).unwrap_or_else(|| Vec::new(env))
}

/// The pixels of a parcel that are in a square, numbered as the square does.
fn square_of(pixels: &Pixels, inside: &mut dyn Iterator<Item = (u32, u32)>) -> [u8; BYTES] {
    let mut square = [0; BYTES];
    for (_, bit) in inside.filter(|(pixel, _)| pixels.contains(*pixel)) {
        square[(bit / 8) as usize] |= 0x80 >> (bit % 8);
    }
    square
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

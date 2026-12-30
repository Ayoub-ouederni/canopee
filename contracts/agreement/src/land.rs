//! What is known about the land, whoever pays for it: the pixels that were lost in a past agreement.
//!
//! These records are public facts read from signed pictures, and every agreement on the same land
//! shares them. A picture of the next 30 days can correct them, but no person can. Someone could
//! still mark the forest of someone else, with an agreement of their own on a day of haze. So a mark
//! warns but never forbids: the payer of a new agreement can accept it. Nor can anyone fill a square
//! until it has no room left, which would stop the payments on the land around.
//!
//! The tiles of the satellite overlap by 10 km, so a forest can have two addresses. Losses are kept
//! by their place on the ground, which is the same in both. Between two of the 60 zones of the globe
//! the pixels are not the same ones, so there a loss stays in its zone.

use crate::judge::ANSWER_DAYS;
use crate::pixels::Pixels;
use crate::types::{AgreementError, Loss};
use crate::{number, save, Storage, MAX_PLOTS};
use canopee_core::radar::ground::Grid;
use canopee_reader_interface::Parcel;
use soroban_sdk::{BytesN, Env, Vec};

/// Lost pixels are stored by squares of 64 x 64.
const SQUARE: u32 = 64;
const BYTES: usize = (SQUARE * SQUARE / 8) as usize;
/// Losses that a square remembers one by one. A parcel can touch four squares, and settling it writes
/// them all in one transaction.
const MOST_LOSSES: usize = 20;

/// Checks that the parcels of an agreement are in one tile and do not overlap.
pub fn check(env: &Env, land: &Vec<Parcel>) -> Result<(), AgreementError> {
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
            || Ground::of(env, &parcel).is_none()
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
    for_each_square(env, parcel, |entry, inside| {
        let mut square = [0; BYTES];
        for loss in load(env, entry).iter().filter(|loss| loss.day >= since) {
            add(&mut square, &loss.pixels);
        }
        for (pixel, bit) in inside {
            if square[(bit / 8) as usize] & (0x80 >> (bit % 8)) != 0 {
                lost.insert(*pixel);
            }
        }
    });
    lost
}

/// Remembers which pixels the picture of each of these days proved lost.
pub fn record_lost(env: &Env, parcel: &Parcel, proofs: &[(u32, Pixels)]) {
    for_each_square(env, parcel, |entry, inside| {
        let here = proofs.iter().map(|(day, lost)| (day, square_of(lost, inside)));
        let mut here = here.filter(|(_, pixels)| *pixels != [0; BYTES]).peekable();
        if here.peek().is_none() {
            return;
        }
        let mut losses = load(env, entry);
        for (day, pixels) in here {
            let at = losses.partition_point(|loss| loss.day < *day);
            match losses.get_mut(at).filter(|loss| loss.first_day <= *day) {
                Some(known) => add(&mut known.pixels, &pixels),
                None => losses.insert(at, Lost { first_day: *day, day: *day, pixels }),
            }
            if losses.len() > MOST_LOSSES {
                put_closest_together(&mut losses);
            }
        }
        store(env, entry, &losses);
    });
}

/// Makes one loss of two whose days are the closest. It has the day of the last one, so that no
/// reference from before it counts, and a picture that answers it must answer the first one too.
fn put_closest_together(losses: &mut alloc::vec::Vec<Lost>) {
    let days = |at: &usize| number(losses[at + 1].day) - number(losses[*at].first_day);
    if let Some(at) = (0..losses.len() - 1).min_by_key(days) {
        let first = losses.remove(at);
        losses[at].first_day = first.first_day;
        add(&mut losses[at].pixels, &first.pixels);
    }
}

/// Forgets the losses that a picture of the forest answers, pixel by pixel. Returns whether there
/// were any.
pub fn restore(env: &Env, parcel: &Parcel, day: u32, standing: &Pixels) -> bool {
    let mut restored = false;
    for_each_square(env, parcel, |entry, inside| {
        let standing = square_of(standing, inside);
        let mut losses = load(env, entry);
        let mut changed = false;
        for loss in &mut losses {
            if day > loss.day && number(day) - number(loss.first_day) <= ANSWER_DAYS {
                for (lost, still) in loss.pixels.iter_mut().zip(standing) {
                    changed |= *lost & still != 0;
                    *lost &= !still;
                }
            }
        }
        if changed {
            restored = true;
            losses.retain(|loss| loss.pixels != [0; BYTES]);
            store(env, entry, &losses);
        }
    });
    restored
}

/// The same as [`Loss`], out of the storage.
struct Lost {
    first_day: u32,
    day: u32,
    pixels: [u8; BYTES],
}

/// Losses known in a square, oldest first.
fn load(env: &Env, entry: &Storage) -> alloc::vec::Vec<Lost> {
    let known: Option<Vec<Loss>> = env.storage().persistent().get(entry);
    let read = |loss: Loss| Lost {
        first_day: loss.first_day,
        day: loss.day,
        pixels: loss.pixels.to_array(),
    };
    known.map_or_else(alloc::vec::Vec::new, |known| known.iter().map(read).collect())
}

fn store(env: &Env, entry: &Storage, losses: &[Lost]) {
    if losses.is_empty() {
        env.storage().persistent().remove(entry);
        return;
    }
    let write = |loss: &Lost| Loss {
        first_day: loss.first_day,
        day: loss.day,
        pixels: BytesN::from_array(env, &loss.pixels),
    };
    save(env, entry, &Vec::from_iter(env, losses.iter().map(write)));
}

fn add(all: &mut [u8; BYTES], more: &[u8; BYTES]) {
    all.iter_mut().zip(more).for_each(|(all, more)| *all |= more);
}

/// The pixels of a parcel that are in a square, numbered as the square does.
fn square_of(pixels: &Pixels, inside: &[(u32, u32)]) -> [u8; BYTES] {
    let mut square = [0; BYTES];
    for (_, bit) in inside.iter().filter(|(pixel, _)| pixels.contains(*pixel)) {
        square[(bit / 8) as usize] |= 0x80 >> (bit % 8);
    }
    square
}

/// Where a parcel is in its zone of the globe, in pixels.
struct Ground {
    /// Longitude of the middle of the zone.
    meridian: i32,
    /// From the reference of the zone, 500 km west of its middle.
    column: u32,
    /// From a line north of all the tiles.
    row: u32,
}

impl Ground {
    /// Nothing if no tile has this name.
    fn of(env: &Env, parcel: &Parcel) -> Option<Self> {
        /// Pixels from the equator to that line: 12,000 km.
        const NORTH: i64 = 200_000;
        let Grid { meridian, left, top } = Grid::of(&parcel.letters(env)?).ok()?;
        let column = parcel.column.checked_add(u32::try_from(left / 60).ok()?)?;
        let row = parcel.row.checked_add(u32::try_from(NORTH - top / 60).ok()?)?;
        Some(Self { meridian, column, row })
    }
}

/// Calls `visit` for each square that the parcel touches, with the pixels of the parcel inside it:
/// their number in the parcel, and their number in the square.
fn for_each_square(env: &Env, parcel: &Parcel, mut visit: impl FnMut(&Storage, &[(u32, u32)])) {
    // No picture can show a parcel of a tile that does not exist.
    let Some(Ground { meridian, column: left, row: top }) = Ground::of(env, parcel) else { return };
    let (right, bottom) = (left + parcel.width, top + parcel.height);
    for square_row in top / SQUARE..bottom.div_ceil(SQUARE) {
        for square_column in left / SQUARE..right.div_ceil(SQUARE) {
            let (x, y) = (square_column * SQUARE, square_row * SQUARE);
            let columns = left.max(x)..right.min(x + SQUARE);
            let inside = (top.max(y)..bottom.min(y + SQUARE)).flat_map(|row| {
                columns.clone().map(move |column| {
                    let in_parcel = (row - top) * parcel.width + column - left;
                    (in_parcel, (row - y) * SQUARE + column - x)
                })
            });
            let entry = Storage::Lost(meridian, square_column, square_row);
            visit(&entry, &inside.collect::<alloc::vec::Vec<_>>());
        }
    }
}

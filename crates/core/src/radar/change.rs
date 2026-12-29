//! Says whether a forest changed on the radar.
//!
//! A single image is grainy, and a forest looks different after a rain. So we compare the mean of
//! three images with the mean of six older ones of the same season. Thresholds come from a study on
//! parcels that the official maps of Brazil follow: see `docs/measurements.md`.

use super::level::UNKNOWN;
use crate::date;

/// Images that an answer needs.
pub const PASSES: usize = 3;
/// Images from before the agreement that they are compared with.
pub const REFERENCES: usize = 6;
/// Largest change of a forest that still stands, in hundredths of square decibels.
pub const STANDING: u64 = 80;

/// Days between two passes, at least and at most. Two images of the same week see the same weather.
const APART: u32 = 20;
const SPAN: u32 = 100;
/// Days between a reference and the anniversary of the second pass.
const SEASON: u32 = 45;
/// References come from three different years, two from each one, and no older than this.
const YEARS: usize = 3;
const OLDEST: u32 = 5;

/// Checks the days of the images, as numbers `yyyymmdd`. Passes go from the oldest to the newest, and
/// references too.
pub fn are_comparable(passes: &[u32; PASSES], references: &[u32; REFERENCES]) -> bool {
    let days = |list: &[u32]| -> Option<alloc::vec::Vec<u32>> {
        list.iter().map(|day| date::days(*day)).collect()
    };
    let (Some(passes), Some(references)) = (days(passes), days(references)) else {
        return false;
    };
    let apart = |pair: &[u32]| pair[1].checked_sub(pair[0]).is_some_and(|gap| gap >= APART);
    if !passes.windows(2).all(apart)
        || !references.windows(2).all(apart)
        || passes[PASSES - 1] - passes[0] > SPAN
    {
        return false;
    }
    // Years between a reference and the second pass, if they are of the same season. A year has 365.25
    // days, so we count in quarters.
    let years_before = |reference: u32| {
        let quarters = 4 * passes[1].checked_sub(reference)?;
        let years = (quarters + 730) / 1_461;
        let same_season = quarters.abs_diff(1_461 * years) <= 4 * SEASON;
        (same_season && (1..=OLDEST).contains(&years)).then_some(years)
    };
    let mut before = [None; YEARS];
    for (year, [one, other]) in before.iter_mut().zip(references.as_chunks().0) {
        *year = years_before(*one).filter(|years| years_before(*other) == Some(*years));
    }
    before.iter().all(Option::is_some) && before.windows(2).all(|pair| pair[0] != pair[1])
}

/// Mean square of the change of the forest pixels in one band, in hundredths of square decibels.
/// Nothing if more than a tenth of them were not seen. Levels are in hundredths of a decibel.
pub fn between<'a>(
    passes: [&'a [i16]; PASSES],
    references: [&'a [i16]; REFERENCES],
    forest: impl Iterator<Item = bool>,
) -> Option<u64> {
    let (mut size, mut seen, mut total) = (0, 0, 0);
    for (pixel, _) in forest.enumerate().filter(|(_, forest)| *forest) {
        size += 1;
        let sum = |levels: &[&[i16]]| {
            levels.iter().try_fold(0, |sum, levels| match levels.get(pixel) {
                Some(&UNKNOWN) | None => None,
                Some(level) => Some(sum + *level as i64),
            })
        };
        if let Some((now, before)) = sum(&passes).zip(sum(&references)) {
            // Six times the difference of the means.
            let moved = 2 * now - before;
            total += (moved * moved) as u64;
            seen += 1;
        }
    }
    if seen == 0 || 10 * seen < 9 * size {
        return None;
    }
    // From six times hundredths of decibels, squared, to hundredths of square decibels.
    Some(total.div_ceil(3_600 * seen))
}

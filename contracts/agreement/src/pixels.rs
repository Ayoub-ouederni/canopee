//! Sets of pixels, and the rule that compares a picture with the past. No storage and no money here.

use canopee_core::rule::{FOREST, GONE, HIDDEN, STILL};
use soroban_sdk::{Bytes, Env};

/// Pixels of the largest parcel.
pub const MOST: usize = 24 * 24;

const WORDS: usize = MOST / 64;
/// The bit of the first pixel of a word.
pub const FIRST: u64 = 1 << 63;

/// A set of pixels of a parcel: one bit each, row by row, highest bit first.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pixels {
    words: [u64; WORDS],
}

impl Pixels {
    pub const NONE: Self = Self { words: [0; WORDS] };

    pub fn read(bytes: &Bytes) -> Self {
        let mut bits = [[0; 8]; WORDS];
        bytes.copy_into_slice(&mut bits.as_flattened_mut()[..bytes.len() as usize]);
        Self { words: bits.map(u64::from_be_bytes) }
    }

    /// The set as bytes, for a parcel of `pixels` pixels.
    pub fn write(&self, env: &Env, pixels: u32) -> Bytes {
        let bits = self.words.map(u64::to_be_bytes);
        Bytes::from_slice(env, &bits.as_flattened()[..pixels.div_ceil(8) as usize])
    }

    pub fn insert(&mut self, pixel: u32) {
        self.words[(pixel / 64) as usize] |= FIRST >> (pixel % 64);
    }

    /// The numbers of the pixels of the set, in order.
    pub fn iter(&self) -> impl Iterator<Item = u32> + '_ {
        (0..).zip(self.words).flat_map(|(at, mut word)| {
            core::iter::from_fn(move || {
                let next = word.leading_zeros();
                word &= !FIRST.checked_shr(next)?;
                Some(64 * at + next)
            })
        })
    }

    pub fn count(&self) -> u32 {
        self.words.iter().map(|word| word.count_ones()).sum()
    }

    pub fn is_empty(&self) -> bool {
        *self == Self::NONE
    }

    pub fn and(&self, other: &Self) -> Self {
        Self { words: core::array::from_fn(|i| self.words[i] & other.words[i]) }
    }

    pub fn or(&self, other: &Self) -> Self {
        Self { words: core::array::from_fn(|i| self.words[i] | other.words[i]) }
    }

    pub fn without(&self, other: &Self) -> Self {
        Self { words: core::array::from_fn(|i| self.words[i] & !other.words[i]) }
    }
}

/// The index of each pixel of a picture, as a reader gives them. Beyond the parcel, all is hidden.
pub fn index(bytes: &Bytes) -> [u8; MOST] {
    values(bytes, HIDDEN)
}

/// The usual index of each pixel, as an agreement stores them. Beyond the parcel, nothing counts.
pub fn usual(bytes: &Bytes) -> [u8; MOST] {
    values(bytes, 0)
}

fn values(bytes: &Bytes, beyond: u8) -> [u8; MOST] {
    let mut values = [beyond; MOST];
    bytes.copy_into_slice(&mut values[..bytes.len() as usize]);
    values
}

/// What the references show together: the mean index of the pixels that are clear and forest on all
/// of them, and 0 for the others.
pub struct Usual {
    sums: [u32; MOST],
    count: u32,
}

impl Usual {
    pub fn new() -> Self {
        Self { sums: [0; MOST], count: 0 }
    }

    pub fn add(&mut self, index: &[u8; MOST]) {
        for (sum, index) in self.sums.iter_mut().zip(index) {
            let counts = *index != HIDDEN && *index >= FOREST && (self.count == 0 || *sum > 0);
            *sum = if counts { *sum + *index as u32 } else { 0 };
        }
        self.count += 1;
    }

    /// Rounded to the nearest whole number.
    pub fn mean(&self) -> [u8; MOST] {
        self.sums.map(|sum| ((2 * sum + self.count) / (2 * self.count).max(1)) as u8)
    }
}

/// The pixels that count.
pub fn forest(usual: &[u8; MOST]) -> Pixels {
    let mut forest = Pixels::NONE;
    (0..).zip(usual).filter(|(_, usual)| **usual > 0).for_each(|(pixel, _)| forest.insert(pixel));
    forest
}

/// Compares a picture with the past: the pixels that still stand, and those that are gone. A pixel
/// in none of the two is hidden, or in doubt: haze darkens a forest too.
pub fn compare(usual: &[u8; MOST], index: &[u8; MOST]) -> (Pixels, Pixels) {
    let (mut still, mut gone) = (Pixels::NONE, Pixels::NONE);
    for (pixel, (usual, index)) in (0..).zip(usual.iter().zip(index)) {
        if *usual == 0 || *index == HIDDEN {
            continue;
        }
        let fall = (*usual as u32).saturating_sub(*index as u32);
        if fall <= STILL {
            still.insert(pixel);
        } else if fall >= GONE {
            gone.insert(pixel);
        }
    }
    (still, gone)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(first: &[u8]) -> [u8; MOST] {
        core::array::from_fn(|i| first.get(i).copied().unwrap_or(HIDDEN))
    }

    fn list(pixels: Pixels) -> std::vec::Vec<u32> {
        pixels.iter().collect()
    }

    #[test]
    fn a_set_keeps_its_pixels() {
        let pixels = [0, 1, 62, 63, 64, 300, MOST as u32 - 1];
        let mut set = Pixels::NONE;
        assert!(set.is_empty() && list(set).is_empty());
        pixels.iter().for_each(|pixel| set.insert(*pixel));
        assert_eq!(list(set), pixels);
        assert_eq!(set.count(), 7);
        let env = Env::default();
        let bytes = set.write(&env, MOST as u32);
        assert_eq!((bytes.len(), bytes.get(0), bytes.get(8)), (72, Some(0xc0), Some(0x80)));
        assert_eq!(Pixels::read(&bytes), set);
    }

    #[test]
    fn a_pixel_counts_if_all_references_show_forest() {
        let mut usual = Usual::new();
        usual.add(&picture(&[170, 144, 170, HIDDEN, 145]));
        usual.add(&picture(&[171, 170, 170, 170, 145]));
        usual.add(&picture(&[171, 170, 100, 170, 146]));
        let mean = usual.mean();
        assert_eq!(mean[..6], [171, 0, 0, 0, 145, 0]);
        assert_eq!(list(forest(&mean)), [0, 4]);
    }

    #[test]
    fn a_pixel_is_compared_with_its_own_past() {
        let usual = picture(&[170; 8]).map(|value| if value == HIDDEN { 0 } else { value });
        let (still, gone) =
            compare(&usual, &picture(&[200, 170, 160, 159, 141, 140, 0, HIDDEN, 170]));
        assert_eq!(list(still), [0, 1, 2]);
        assert_eq!(list(gone), [5, 6]);
    }
}

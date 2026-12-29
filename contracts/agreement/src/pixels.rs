//! Decisions on sets of pixels. No storage and no money here.

use soroban_sdk::{Bytes, Env};

/// Share of the reference pixels that must still be forest, in percent.
const STANDING: u32 = 70;
/// Share of the reference pixels that must be clear, in percent.
const CLEAR: u32 = 90;
/// Share of the parcel that must be forest on the references, in percent.
const REFERENCE: u32 = 90;

/// Enough for the largest parcel.
const BYTES: usize = 24 * 24 / 8;

/// A set of pixels of a parcel: one bit each, row by row, highest bit first.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Pixels {
    bits: [u8; BYTES],
    length: usize,
}

impl Pixels {
    pub fn none(count: u32) -> Self {
        Self { bits: [0; BYTES], length: count.div_ceil(8) as usize }
    }

    pub fn all(count: u32) -> Self {
        let mut all = Self::none(count);
        (0..count).for_each(|pixel| all.insert(pixel));
        all
    }

    pub fn read(bytes: &Bytes) -> Self {
        let mut bits = [0; BYTES];
        let length = bytes.len() as usize;
        bytes.copy_into_slice(&mut bits[..length]);
        Self { bits, length }
    }

    pub fn write(&self, env: &Env) -> Bytes {
        Bytes::from_slice(env, &self.bits[..self.length])
    }

    pub fn insert(&mut self, pixel: u32) {
        self.bits[(pixel / 8) as usize] |= 0x80 >> (pixel % 8);
    }

    pub fn contains(&self, pixel: u32) -> bool {
        self.bits[(pixel / 8) as usize] & (0x80 >> (pixel % 8)) != 0
    }

    pub fn count(&self) -> u32 {
        self.bits.iter().map(|byte| byte.count_ones()).sum()
    }

    pub fn and(&self, other: &Self) -> Self {
        let bits = core::array::from_fn(|i| self.bits[i] & other.bits[i]);
        Self { bits, length: self.length }
    }

    pub fn without(&self, other: &Self) -> Self {
        let bits = core::array::from_fn(|i| self.bits[i] & !other.bits[i]);
        Self { bits, length: self.length }
    }
}

/// Whether the pixels that are forest on all references are enough to call the parcel a forest.
pub fn is_forest(parcel_pixels: u32, forest: &Pixels) -> bool {
    100 * forest.count() >= REFERENCE * parcel_pixels
}

pub struct Count {
    pub expected: u32,
    pub clear: u32,
    pub forest: u32,
    pub is_standing: bool,
    /// Expected pixels that are clear and not forest any more.
    pub lost: Pixels,
}

/// Compares a picture with the forest of the references. Returns nothing if clouds hide too much,
/// or if the hidden pixels could change the answer.
pub fn judge(expected: &Pixels, clear: &Pixels, forest: &Pixels) -> Option<Count> {
    let clear = expected.and(clear);
    let kept = clear.and(forest);
    let lost = clear.without(forest);
    let count = Count {
        expected: expected.count(),
        clear: clear.count(),
        forest: kept.count(),
        is_standing: 100 * kept.count() >= STANDING * expected.count(),
        lost,
    };
    let hidden = count.expected - count.clear;
    let could_stand = 100 * (count.forest + hidden) >= STANDING * count.expected;
    let is_clear = 100 * count.clear >= CLEAR * count.expected;
    (is_clear && count.is_standing == could_stand).then_some(count)
}

//! Random tests that are the same at each run.
//!
//! `CANOPEE_STORIES=5000 cargo test --release` tries more of them.

use soroban_sdk::Bytes;
use std::ops::Range;

/// Numbers that no honest evidence contains, at the edges of what 32 bits can hold.
pub const ABSURD: [u32; 8] =
    [0, 1 << 30, (1 << 31) - 1, 1 << 31, u32::MAX - 1024, u32::MAX - 21, u32::MAX - 1, u32::MAX];

/// Random numbers, always the same ones (xorshift).
pub struct Dice(u64);

/// Some stories, each with its own dice. A story that fails can be played alone.
pub fn stories(usual: u64) -> impl Iterator<Item = (u64, Dice)> {
    let count = std::env::var("CANOPEE_STORIES").ok().and_then(|count| count.parse().ok());
    (0..count.unwrap_or(usual)).map(|story| (story, Dice(0x9e37_79b9_7f4a_7c15 ^ (story << 20))))
}

impl Dice {
    pub fn roll(&mut self, faces: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 33) as u32 % faces
    }

    pub fn pick<T: Copy>(&mut self, choices: &[T]) -> T {
        choices[self.roll(choices.len() as u32) as usize]
    }

    pub fn range(&mut self, end: u32) -> Range<u32> {
        let (a, b) = (self.roll(end + 1), self.roll(end + 1));
        a.min(b)..a.max(b)
    }

    /// Changes, removes or adds one byte.
    pub fn damage(&mut self, bytes: &mut Bytes) {
        let at = self.roll(bytes.len());
        match self.roll(6) {
            0 => bytes.remove_unchecked(at),
            1 => bytes.insert(at, self.roll(256) as u8),
            _ => bytes.set(at, bytes.get_unchecked(at) ^ (1 << self.roll(8))),
        }
    }

    /// A number close to a good one, or any other.
    pub fn shift(&mut self, number: &mut u32) {
        let change = 1 + self.roll(3);
        *number = match self.roll(4) {
            0 => number.wrapping_add(change),
            1 => number.wrapping_sub(change),
            2 => self.roll(u32::MAX),
            _ => self.pick(&ABSURD),
        };
    }

    /// The same for a number of a list.
    pub fn shift_one(&mut self, numbers: &mut soroban_sdk::Vec<u32>) {
        let at = self.roll(numbers.len());
        let mut number = numbers.get_unchecked(at);
        self.shift(&mut number);
        numbers.set(at, number);
    }
}

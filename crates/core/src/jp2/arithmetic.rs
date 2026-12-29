//! MQ arithmetic decoder (annex C of the standard): turns bytes into yes/no decisions.
//!
//! This is the hot spot of the contract: a parcel takes tens of thousands of decisions. Soroban
//! charges for every instruction of a function or loop that is entered, even those behind a branch
//! that is not taken, and a call costs as much as 67 instructions. So [`Decoder::decide`] is inlined
//! and has almost no branch. Indexes are masked, for the compiler to see that they are in bounds.

/// Contexts used to code a block.
pub const CONTEXTS: usize = 19;
/// Context of the first decision on a column of four coefficients that are likely all zero.
pub const RUN_LENGTH: usize = 17;
/// Context of decisions with even odds.
pub const UNIFORM: usize = 18;

/// Probability states (table C.2): probability of the unlikely symbol, next state after the likely
/// one, next state after the unlikely one, and whether the likely symbol then changes.
const STATES: [(u16, u8, u8, bool); 47] = [
    (0x5601, 1, 1, true),
    (0x3401, 2, 6, false),
    (0x1801, 3, 9, false),
    (0x0ac1, 4, 12, false),
    (0x0521, 5, 29, false),
    (0x0221, 38, 33, false),
    (0x5601, 7, 6, true),
    (0x5401, 8, 14, false),
    (0x4801, 9, 14, false),
    (0x3801, 10, 14, false),
    (0x3001, 11, 17, false),
    (0x2401, 12, 18, false),
    (0x1c01, 13, 20, false),
    (0x1601, 29, 21, false),
    (0x5601, 15, 14, true),
    (0x5401, 16, 14, false),
    (0x5101, 17, 15, false),
    (0x4801, 18, 16, false),
    (0x3801, 19, 17, false),
    (0x3401, 20, 18, false),
    (0x3001, 21, 19, false),
    (0x2801, 22, 19, false),
    (0x2401, 23, 20, false),
    (0x2201, 24, 21, false),
    (0x1c01, 25, 22, false),
    (0x1801, 26, 23, false),
    (0x1601, 27, 24, false),
    (0x1401, 28, 25, false),
    (0x1201, 29, 26, false),
    (0x1101, 30, 27, false),
    (0x0ac1, 31, 28, false),
    (0x09c1, 32, 29, false),
    (0x08a1, 33, 30, false),
    (0x0521, 34, 31, false),
    (0x0441, 35, 32, false),
    (0x02a1, 36, 33, false),
    (0x0221, 37, 34, false),
    (0x0141, 38, 35, false),
    (0x0111, 39, 36, false),
    (0x0085, 40, 37, false),
    (0x0049, 41, 38, false),
    (0x0025, 42, 39, false),
    (0x0015, 43, 40, false),
    (0x0009, 44, 41, false),
    (0x0005, 45, 42, false),
    (0x0001, 45, 43, false),
    (0x5601, 46, 46, false),
];

/// `STATES` with the likely symbol folded in: entry `2 * state + likely symbol`.
///
/// Bits 48 to 63 hold the probability, bit 0 the likely symbol, bits 8 to 15 the next entry after
/// the likely symbol, and bits 16 to 23 the next entry after the unlikely one.
static TRANSITIONS: [u64; 128] = {
    let mut table = [0; 128];
    let mut state = 0;
    while state < STATES.len() {
        let (probability, likely, unlikely, switch) = STATES[state];
        let mut symbol = 0;
        while symbol < 2 {
            let other = if switch { 1 - symbol } else { symbol };
            table[2 * state + symbol] = (probability as u64) << 48
                | symbol as u64
                | (2 * likely as u64 + symbol as u64) << 8
                | (2 * unlikely as u64 + other as u64) << 16;
            symbol += 1;
        }
        state += 1;
    }
    table
};
const PROBABILITY: u64 = 0xffff << 48;

/// What was learned about each context: its entry of `TRANSITIONS`.
pub type Contexts = [u64; 32];

pub static INITIAL_CONTEXTS: Contexts = {
    let mut contexts = [TRANSITIONS[0]; 32];
    contexts[0] = TRANSITIONS[2 * 4];
    contexts[RUN_LENGTH] = TRANSITIONS[2 * 3];
    contexts[UNIFORM] = TRANSITIONS[2 * 46];
    contexts
};

/// The registers of the standard, moved to the top of 64-bit numbers. The low bits of `code` are
/// read ahead, so bytes are needed less often.
#[derive(Clone, Copy)]
pub struct Decoder<'a> {
    data: &'a [u8],
    /// Next byte to read.
    position: usize,
    /// Last byte read.
    last: u64,
    code: u64,
    interval: u64,
    /// Bits of `code` that are known, beyond the 16 bits that decisions look at.
    ahead: i32,
}

impl<'a> Decoder<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        // The first byte starts at the second bit of the register.
        let mut decoder =
            Self { data, position: 0, last: 0, code: 0, interval: 1 << 63, ahead: -15 };
        decoder.read_ahead();
        decoder
    }

    /// The next decision in this context: 0 or 1.
    #[inline(always)]
    pub fn decide(&mut self, contexts: &mut Contexts, context: usize) -> u64 {
        let entry = contexts[context & 31];
        let probability = entry & PROBABILITY;
        let rest = self.interval.wrapping_sub(probability);
        let below = self.code < probability;
        let unlikely = below ^ (rest < probability);
        self.interval = if below { probability } else { rest };
        self.code = self.code.wrapping_sub(if below { 0 } else { probability });
        // The interval is doubled until its top bit is set. Then the context has learned.
        let shift = self.interval.leading_zeros();
        if shift != 0 {
            let next = entry >> if unlikely { 16 } else { 8 };
            contexts[context & 31] = TRANSITIONS[(next & 127) as usize];
            self.interval <<= shift;
            self.code <<= shift;
            self.ahead = self.ahead.wrapping_sub(shift as i32);
            self.read_ahead();
        }
        (entry ^ unlikely as u64) & 1
    }

    #[inline(always)]
    fn read_ahead(&mut self) {
        while self.ahead < 0 {
            // The data is followed by as many 0xFF as needed.
            let byte = self.data.get(self.position).map_or(0xff, |byte| *byte as u64);
            // The encoder leaves a free bit after 0xFF, so that no marker (from 0xFF90) appears in
            // the data. A marker is not read: it stands for more 0xFF.
            let after_ff = self.last == 0xff;
            let marker = after_ff && byte > 0x8f;
            let free = (after_ff && !marker) as i32;
            let byte = if marker { 0xff } else { byte };
            let place = 40i32.wrapping_sub(self.ahead).wrapping_add(free);
            self.code = self.code.wrapping_add(byte.wrapping_shl(place as u32));
            self.ahead = self.ahead.wrapping_add(8).wrapping_sub(free);
            self.position = self.position.wrapping_add(!marker as usize);
            self.last = byte;
        }
    }
}

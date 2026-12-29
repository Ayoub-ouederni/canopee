//! Decodes a code block, bit plane by bit plane (annex D of the standard).
//!
//! Coefficients are read by stripes of four rows, one column of four after the other. Each decision
//! uses a context that depends on the eight neighbours. A 64-bit word describes each column and its
//! surroundings: a coefficient that stops being zero is written in the words around it, and
//! contexts are then read directly in one word.
//!
//! Copernicus limits the size of the infrared files, so their last bit planes may be missing. A
//! coefficient is then placed in the middle of the values it may have, as OpenJPEG does. To keep
//! that half, magnitudes are stored doubled until the end.

use super::arithmetic::{Contexts, Decoder, CONTEXTS, INITIAL_CONTEXTS, RUN_LENGTH, UNIFORM};
use super::packet::CodeBlock;
use super::wavelet::Plane;
use super::UNSUPPORTED;
use crate::Result;

// A word has three bits for each row, so `word >> 3 * row` describes one coefficient of the column:
//
//     bits 0 to 8     which of the 3 x 3 coefficients around it are not zero, itself in the middle
//     bits 18 to 26   which of them are negative
//     bit 36          whether this coefficient was already read in this bit plane
//     bit 37          whether it was already refined once
//
// The rows above and below the column are included: 6 rows of 3 bits, hence the step of 18.
const ITSELF: u32 = 4;
const NEIGHBOURS: u64 = 0b111_101_111;
const SURROUNDINGS: u64 = (1 << 18) - 1;
const NEGATIVE: u32 = 18;
const VISITED: u32 = 36;
const REFINED: u32 = 37;
/// One bit for each row of a column.
const ROWS: u64 = 0b001_001_001_001;

const SIGN: u32 = 1 << 31;

/// Decodes a block and writes the coefficients that are inside the area of `target`.
pub fn decode(code: &CodeBlock, target: &mut Plane) -> Result<()> {
    // The first bit plane has a single pass, the others have three.
    if code.bit_planes > 30 || code.passes + 2 > 3 * code.bit_planes {
        return Err(UNSUPPORTED);
    }
    // Arrays are larger than needed, so that a masked index is always inside.
    match code.area.width().max(code.area.height()) {
        0..=4 => Block::<32, 16>::decode(code, target),
        5..=8 => Block::<64, 64>::decode(code, target),
        9..=16 => Block::<128, 256>::decode(code, target),
        17..=32 => Block::<512, 1024>::decode(code, target),
        _ => return Err(UNSUPPORTED),
    }
    Ok(())
}

/// A block being decoded.
struct Block<'a, const WORDS: usize, const VALUES: usize> {
    decoder: Decoder<'a>,
    contexts: Contexts,
    zero_contexts: &'static [u8; 512],
    /// One word per column of each stripe, with a border of one word all around.
    words: [u64; WORDS],
    /// Twice the magnitude, with the sign in the top bit. Same order as the words, by fours.
    values: [u32; VALUES],
    width: usize,
    height: usize,
}

impl<'a, const WORDS: usize, const VALUES: usize> Block<'a, WORDS, VALUES> {
    fn decode(code: &CodeBlock<'a>, target: &mut Plane) {
        let mut block = Self {
            decoder: Decoder::new(code.data),
            contexts: INITIAL_CONTEXTS,
            zero_contexts: &ZERO_CONTEXTS[if code.lowest { 1 } else { code.band }],
            words: [0; WORDS],
            values: [0; VALUES],
            width: code.area.width() as usize,
            height: code.area.height() as usize,
        };
        let mut half = 1 << (code.bit_planes - 1);
        let mut left = code.passes;
        while left > 0 {
            block.clean_up(half);
            half >>= 1;
            if left > 1 {
                block.propagate(half);
            }
            if left > 2 {
                block.refine(half);
            }
            left = left.saturating_sub(3);
        }
        block.copy_to(code, target);
    }

    /// First pass: coefficients that are still zero but have a neighbour that is not.
    fn propagate(&mut self, half: u32) {
        self.each_column(|block, decoder, column, word| {
            let mut rows = column.rows;
            loop {
                // Is there anything around each row? Folds three columns, then three rows.
                let around = *word | *word >> 1 | *word >> 2;
                let around = around | around >> 3 | around >> 6;
                let candidates = around & !(*word >> ITSELF) & rows;
                if candidates == 0 {
                    return;
                }
                let row = candidates.trailing_zeros();
                rows &= !1 << row;
                block.read_zero(decoder, column, word, row, half);
                *word |= 1 << VISITED << row;
            }
        });
    }

    /// Second pass: one more bit for coefficients that were already not zero.
    fn refine(&mut self, half: u32) {
        self.each_column(|block, decoder, column, word| {
            let mut candidates = *word >> ITSELF & !(*word >> VISITED) & column.rows;
            while candidates != 0 {
                let row = candidates.trailing_zeros();
                candidates &= candidates.wrapping_sub(1);
                let here = *word >> row;
                let alone = (here & NEIGHBOURS == 0) as usize;
                let context = if here >> REFINED & 1 != 0 { 16 } else { 15 - alone };
                // Move to the middle of the upper or of the lower half.
                let up = decoder.decide(&mut block.contexts, context) as u32;
                let step = (half ^ up.wrapping_sub(1)).wrapping_add(1 ^ up);
                let value = &mut block.values[column.value(row) & (VALUES - 1)];
                *value = value.wrapping_add(step);
                *word |= 1 << REFINED << row;
            }
        });
    }

    /// Third pass: everything that the first two skipped. Also prepares the next bit plane.
    fn clean_up(&mut self, half: u32) {
        self.each_column(|block, decoder, column, word| {
            let mut candidates = !(*word >> ITSELF) & !(*word >> VISITED) & column.rows;
            if *word & SURROUNDINGS == 0 && candidates == ROWS {
                // Four zeros surrounded by zeros are coded together.
                candidates = 0;
                let not_zero = decoder.decide(&mut block.contexts, RUN_LENGTH) != 0;
                rarely(not_zero, || {
                    let high = decoder.decide(&mut block.contexts, UNIFORM) as u32;
                    let low = decoder.decide(&mut block.contexts, UNIFORM) as u32;
                    let row = high.wrapping_mul(6).wrapping_add(low.wrapping_mul(3));
                    block.read_sign(decoder, column, word, row, half);
                    candidates = ROWS & !1 << row;
                });
            }
            while candidates != 0 {
                let row = candidates.trailing_zeros();
                candidates &= candidates.wrapping_sub(1);
                block.read_zero(decoder, column, word, row, half);
            }
            *word &= !(ROWS << VISITED);
        });
    }

    /// Calls `read` for each column of four, in the order of the standard.
    #[inline(always)]
    fn each_column(&mut self, read: impl Fn(&mut Self, &mut Decoder<'a>, &Column, &mut u64)) {
        // In local variables, the registers of the decoder are cheaper to use.
        let mut decoder = self.decoder;
        let stride = self.width.wrapping_add(2);
        let mut first = stride;
        let mut value = 0;
        let mut left = self.height;
        while left > 0 {
            let height = left.min(4);
            let rows = ROWS >> (3 * (4 - height));
            for index in first.wrapping_add(1)..first.wrapping_add(1).wrapping_add(self.width) {
                let column = Column { index, stride, rows, value };
                let mut word = self.words[index & (WORDS - 1)];
                read(self, &mut decoder, &column, &mut word);
                self.words[index & (WORDS - 1)] = word;
                value = value.wrapping_add(4);
            }
            first = first.wrapping_add(stride);
            left -= height;
        }
        self.decoder = decoder;
    }

    /// Reads whether a coefficient is still zero.
    #[inline(always)]
    fn read_zero(
        &mut self,
        decoder: &mut Decoder,
        column: &Column,
        word: &mut u64,
        row: u32,
        half: u32,
    ) {
        let context = self.zero_contexts[(*word >> row & 511) as usize];
        let not_zero = decoder.decide(&mut self.contexts, context as usize) != 0;
        rarely(not_zero, || self.read_sign(decoder, column, word, row, half));
    }

    /// The coefficient is not zero any more: reads its sign and tells its neighbours.
    #[inline(always)]
    fn read_sign(
        &mut self,
        decoder: &mut Decoder,
        column: &Column,
        word: &mut u64,
        row: u32,
        half: u32,
    ) {
        // North, west, east and south: are they not zero (odd bits), are they negative (even bits)?
        let here = *word >> row;
        let sides = here & 0b1010_1010 | here >> (NEGATIVE + 1) & 0b0101_0101;
        let entry = SIGN_CONTEXTS[sides as usize & 255];
        let negative =
            decoder.decide(&mut self.contexts, (entry & 31) as usize) ^ (entry >> 7) as u64;
        self.values[column.value(row) & (VALUES - 1)] = (negative as u32) << 31 | half << 1 | half;

        // This coefficient is east of the column on its left, and west of the one on its right.
        let news = 1 | negative << NEGATIVE;
        let mut tell = |index: usize, bit: u32| self.words[index & (WORDS - 1)] |= news << bit;
        *word |= news << (row + ITSELF);
        tell(column.index.wrapping_sub(1), row + 5);
        tell(column.index.wrapping_add(1), row + 3);
        rarely(row == 0, || {
            let above = column.index.wrapping_sub(column.stride);
            tell(above.wrapping_sub(1), 17);
            tell(above, 16);
            tell(above.wrapping_add(1), 15);
        });
        rarely(row == 9, || {
            let below = column.index.wrapping_add(column.stride);
            tell(below.wrapping_sub(1), 2);
            tell(below, 1);
            tell(below.wrapping_add(1), 0);
        });
    }

    fn copy_to(&self, code: &CodeBlock, target: &mut Plane) {
        let shared = target.area.intersection(&code.area);
        for y in shared.y0..shared.y1 {
            let row = (y - code.area.y0) as usize;
            let first = row / 4 * self.width + (shared.x0 - code.area.x0) as usize;
            let coded = self.values[4 * first + row % 4..].iter().step_by(4);
            for (out, value) in target.row_mut(y, shared.x0, shared.x1).iter_mut().zip(coded) {
                let magnitude = ((value & !SIGN) >> 1) as i32;
                *out = if value & SIGN != 0 { -magnitude } else { magnitude };
            }
        }
    }
}

/// Does `work` if `condition` is true. Soroban charges for the whole body of a function or loop as
/// soon as it is entered, even for the branches that are skipped. Rare work is therefore written as
/// a loop of its own, which is only entered, and only charged, when it is needed.
#[inline(always)]
fn rarely(condition: bool, mut work: impl FnMut()) {
    let mut needed = condition;
    while needed {
        work();
        // The compiler must not see that this always ends the loop, or it would remove it.
        needed = core::hint::black_box(false);
    }
}

/// Place of a column of four coefficients. Rows are counted by steps of three, like bits in words.
struct Column {
    /// Its word.
    index: usize,
    /// Distance to the word of the column below.
    stride: usize,
    /// One bit for each row that exists: the last stripe may be cut.
    rows: u64,
    /// Its first value.
    value: usize,
}

impl Column {
    #[inline(always)]
    fn value(&self, row: u32) -> usize {
        // 0, 3, 6, 9 become 0, 1, 2, 3.
        self.value.wrapping_add((row.wrapping_mul(11) >> 5) as usize)
    }
}

/// Contexts of the "is it still zero" decision (table D.1), by sub-band (HL, then LH and LL, then
/// HH) and by neighbours that are not zero.
static ZERO_CONTEXTS: [[u8; 512]; 3] = {
    let mut table = [[0; 512]; 3];
    let mut band = 0;
    while band < 3 {
        let mut around = 0;
        while around < 512 {
            table[band][around] = zero_context(band, around);
            around += 1;
        }
        band += 1;
    }
    table
};

const fn zero_context(band: usize, around: usize) -> u8 {
    let vertical = (around & 0b010_000_010).count_ones();
    let horizontal = (around & 0b000_101_000).count_ones();
    let diagonal = (around & 0b101_000_101).count_ones();
    if band == 2 {
        let sides = vertical + horizontal;
        return match (diagonal, sides) {
            (3.., _) => 8,
            (2, 1..) => 7,
            (2, 0) => 6,
            (1, 2..) => 5,
            (1, 1) => 4,
            (1, 0) => 3,
            (0, 2..) => 2,
            (0, _) => sides as u8,
        };
    }
    // The horizontal detail band swaps the two directions.
    let (along, across) = if band == 0 { (vertical, horizontal) } else { (horizontal, vertical) };
    match (along, across, diagonal) {
        (2, _, _) => 8,
        (1, 1.., _) => 7,
        (1, 0, 1..) => 6,
        (1, 0, 0) => 5,
        (0, 2, _) => 4,
        (0, 1, _) => 3,
        (0, 0, 2..) => 2,
        (_, _, _) => diagonal as u8,
    }
}

/// Contexts of signs (tables D.2 and D.3). The index has two bits for each side, north, west, east
/// and south: is it negative, is it not zero? The top bit of an entry inverts the decision.
static SIGN_CONTEXTS: [u8; 256] = {
    const fn side(index: usize, side: usize) -> i32 {
        match index >> (2 * side) & 3 {
            2 => 1,
            3 => -1,
            _ => 0,
        }
    }
    const fn sign(value: i32) -> i32 {
        (value > 0) as i32 - (value < 0) as i32
    }
    let mut table = [0; 256];
    let mut index = 0;
    while index < 256 {
        let mut vertical = sign(side(index, 0) + side(index, 3));
        let mut horizontal = sign(side(index, 1) + side(index, 2));
        let invert = horizontal < 0 || horizontal == 0 && vertical < 0;
        if invert {
            (vertical, horizontal) = (-vertical, -horizontal);
        }
        let context = if horizontal == 1 { 12 + vertical } else { 9 + vertical };
        table[index] = context as u8 | (invert as u8) << 7;
        index += 1;
    }
    table
};

const _: () = assert!(CONTEXTS <= 32);

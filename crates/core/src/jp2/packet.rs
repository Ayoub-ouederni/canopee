//! Reads the header of a packet: which code blocks it contains and how long they are.

use super::format::Format;
use super::layout::{Packet, Rect};
use super::UNSUPPORTED;
use crate::Result;
use alloc::vec::Vec;

/// A precinct has at most 8 x 8 code blocks in each sub-band.
const BLOCKS_PER_SIDE: usize = 8;

/// A compressed square of coefficients.
#[derive(Clone, Copy, Debug)]
pub struct CodeBlock<'a> {
    /// Sub-band: 0 for HL (or LL at resolution 0), 1 for LH, 2 for HH.
    pub band: usize,
    /// Whether the block belongs to the smallest image, LL.
    pub lowest: bool,
    /// Position of the coefficients in the sub-band.
    pub area: Rect,
    /// Bit planes that are not entirely zero.
    pub bit_planes: u32,
    /// Coding passes: three per bit plane, except for the first one.
    pub passes: u32,
    pub data: &'a [u8],
}

/// What the header says about a block, before its position in the body is known.
struct Entry {
    length: usize,
    band: u8,
    column: u8,
    row: u8,
    bit_planes: u8,
    passes: u8,
}

/// Calls `visit` for each code block of a packet that is not empty.
pub fn visit_blocks<'a>(
    packet: &'a [u8],
    format: &Format,
    place: &Packet,
    mut visit: impl FnMut(CodeBlock<'a>) -> Result<()>,
) -> Result<()> {
    let mut bits = BitReader::new(packet);
    if bits.bit()? == 0 {
        return Ok(());
    }
    let mut entries: Vec<Entry> = Vec::with_capacity(16);
    let bands = &place.bands[..place.band_count];
    for (band, area) in bands.iter().enumerate() {
        if area.is_empty() {
            continue;
        }
        let all_planes = format.bit_planes(place.resolution, band);
        let columns = area.width().div_ceil(1 << format.block) as usize;
        let rows = area.height().div_ceil(1 << format.block) as usize;
        let mut included = TagTree::new(columns, rows)?;
        let mut empty_planes = TagTree::new(columns, rows)?;
        for row in 0..rows {
            for column in 0..columns {
                // There is a single layer: a block is in this packet (0) or it is all zeros (1).
                if included.read(&mut bits, column, row, 1)? == 1 {
                    continue;
                }
                let empty = empty_planes.read(&mut bits, column, row, all_planes as u8)? as u32;
                if empty == all_planes {
                    return Err(UNSUPPORTED);
                }
                let passes = read_passes(&mut bits)?;
                let mut length_bits = 3 + passes.ilog2();
                while bits.bit()? == 1 {
                    length_bits += 1;
                }
                entries.push(Entry {
                    length: bits.bits(length_bits)? as usize,
                    band: band as u8,
                    column: column as u8,
                    row: row as u8,
                    bit_planes: (all_planes - empty) as u8,
                    passes: passes as u8,
                });
            }
        }
    }

    let mut body = packet.get(bits.finish()..).ok_or(UNSUPPORTED)?;
    for entry in &entries {
        let (data, rest) = body.split_at_checked(entry.length).ok_or(UNSUPPORTED)?;
        body = rest;
        let band = entry.band as usize;
        let side = 1 << format.block;
        let (x, y) = (
            place.bands[band].x0 + entry.column as u32 * side,
            place.bands[band].y0 + entry.row as u32 * side,
        );
        visit(CodeBlock {
            band,
            lowest: place.resolution == 0,
            area: Rect::new((x, x + side), (y, y + side)).intersection(&place.bands[band]),
            bit_planes: entry.bit_planes as u32,
            passes: entry.passes as u32,
            data,
        })?;
    }
    Ok(())
}

/// Number of coding passes (table B.4 of the standard).
fn read_passes(bits: &mut BitReader) -> Result<u32> {
    if bits.bit()? == 0 {
        return Ok(1);
    }
    if bits.bit()? == 0 {
        return Ok(2);
    }
    let value = bits.bits(2)?;
    if value < 3 {
        return Ok(3 + value);
    }
    let value = bits.bits(5)?;
    if value < 31 {
        return Ok(6 + value);
    }
    Ok(37 + bits.bits(7)?)
}

/// Reads bits, most significant first. After a byte 0xFF, the next byte only holds seven bits.
struct BitReader<'a> {
    data: &'a [u8],
    next: usize,
    byte: u8,
    left: u32,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, next: 0, byte: 0, left: 0 }
    }

    #[inline]
    fn bit(&mut self) -> Result<u32> {
        if self.left == 0 {
            self.left = if self.byte == 0xff { 7 } else { 8 };
            self.byte = *self.data.get(self.next).ok_or(UNSUPPORTED)?;
            self.next += 1;
        }
        self.left = self.left.wrapping_sub(1);
        Ok((self.byte as u32).wrapping_shr(self.left) & 1)
    }

    fn bits(&mut self, count: u32) -> Result<u32> {
        let mut value = 0;
        for _ in 0..count {
            value = value << 1 | self.bit()?;
        }
        Ok(value)
    }

    /// Position of the first byte after the header.
    fn finish(self) -> usize {
        // A header never ends with 0xFF: a zero byte is added after it.
        self.next + (self.byte == 0xff) as usize
    }
}

/// Tag tree (section B.10.2): codes a grid of small numbers by sending minimums first.
///
/// The minimum of each square of 2 x 2 numbers makes a smaller grid, and so on up to a single one.
struct TagTree {
    levels: usize,
    /// Grids of 8 x 8, 4 x 4, 2 x 2 and 1 x 1, with rows of 8 nodes.
    nodes: [u8; 128],
}

impl TagTree {
    /// Where the grids start in `nodes`: the small ones share the rows below the large one.
    const STARTS: [usize; 4] = [0, 64, 68, 84];
    const UNKNOWN: u8 = 0xff;

    fn new(width: usize, height: usize) -> Result<Self> {
        let side = width.max(height);
        if side > BLOCKS_PER_SIDE {
            return Err(UNSUPPORTED);
        }
        Ok(Self {
            levels: 1 + side.next_power_of_two().ilog2() as usize,
            nodes: [Self::UNKNOWN; 128],
        })
    }

    fn node(level: usize, column: usize, row: usize) -> usize {
        (Self::STARTS[level & 3] + ((row >> level) << 3) + (column >> level)) & 127
    }

    /// Reads the number at `(column, row)`, or `max` if it is larger.
    fn read(&mut self, bits: &mut BitReader, column: usize, row: usize, max: u8) -> Result<u8> {
        // Climb to the first minimum that is already known.
        let mut level = 0;
        let mut value = 0;
        while level < self.levels {
            let known = self.nodes[Self::node(level, column, row)];
            if known != Self::UNKNOWN {
                value = known;
                break;
            }
            level += 1;
        }
        // Then read the way down: a minimum is at least the one above it.
        while level > 0 {
            level -= 1;
            while value < max && bits.bit()? == 0 {
                value += 1;
            }
            self.nodes[Self::node(level, column, row)] = value;
        }
        Ok(value)
    }
}

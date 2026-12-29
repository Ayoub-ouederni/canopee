//! Geometry of a tile: where its packets are, and which ones a window needs.
//!
//! The prover and the contract both use [`visit`]. They always agree on the pieces to send.

use super::format::{Format, LEVELS};
use super::UNSUPPORTED;
use crate::{Error, Result};

/// Resolutions of a tile, from 0 (sixteen times smaller) to `LEVELS` (full size).
const RESOLUTIONS: usize = LEVELS + 1;

/// Rectangle: from `(x0, y0)` included to `(x1, y1)` excluded.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub x0: u32,
    pub y0: u32,
    pub x1: u32,
    pub y1: u32,
}

impl Rect {
    pub fn new(x: (u32, u32), y: (u32, u32)) -> Self {
        Self { x0: x.0, y0: y.0, x1: x.1, y1: y.1 }
    }

    pub fn width(&self) -> u32 {
        self.x1.saturating_sub(self.x0)
    }

    pub fn height(&self) -> u32 {
        self.y1.saturating_sub(self.y0)
    }

    pub fn is_empty(&self) -> bool {
        self.x0 >= self.x1 || self.y0 >= self.y1
    }

    pub fn intersection(&self, other: &Rect) -> Rect {
        Rect {
            x0: self.x0.max(other.x0),
            y0: self.y0.max(other.y0),
            x1: self.x1.min(other.x1),
            y1: self.y1.min(other.y1),
        }
    }

    pub fn intersects(&self, other: &Rect) -> bool {
        !self.intersection(other).is_empty()
    }
}

/// One tile of an image.
#[derive(Clone, Copy, Debug)]
pub struct Tile {
    pub format: &'static Format,
    /// Number of the tile, row by row.
    pub index: u32,
    /// Position of the tile in the image.
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

impl Tile {
    /// The tiles that `window`, given in pixels of the image, touches: row by row.
    pub fn touching(format: &'static Format, window: &Rect) -> Result<impl Iterator<Item = Self>> {
        if window.is_empty() || window.x1 > format.side || window.y1 > format.side {
            return Err(Error::InvalidParcel);
        }
        let side = format.tile;
        let columns = window.x0 / side..window.x1.div_ceil(side);
        let rows = window.y0 / side..window.y1.div_ceil(side);
        Ok(rows.flat_map(move |row| {
            columns.clone().map(move |column| {
                let (x, y) = (column * side, row * side);
                Self {
                    format,
                    index: row * format.side.div_ceil(side) + column,
                    x,
                    y,
                    width: side.min(format.side - x),
                    height: side.min(format.side - y),
                }
            })
        }))
    }

    /// Area of the tile in the image.
    pub fn area(&self) -> Rect {
        Rect::new((self.x, self.x + self.width), (self.y, self.y + self.height))
    }

    /// Size of the tile at a resolution.
    pub fn size(&self, resolution: usize) -> (u32, u32) {
        let shift = LEVELS - resolution;
        (ceil_shift(self.width, shift), ceil_shift(self.height, shift))
    }

    /// Checks the start-of-tile marker and returns the length of the tile, marker included.
    fn check_start(&self, bytes: &[u8]) -> Result<usize> {
        // SOT marker, its size, tile number, tile length, part 0, one part in total.
        match *bytes {
            [0xff, 0x90, 0, 10, i1, i0, l3, l2, l1, l0, 0, 1, ..]
                if u16::from_be_bytes([i1, i0]) as u32 == self.index =>
            {
                Ok(u32::from_be_bytes([l3, l2, l1, l0]) as usize)
            }
            [_, _, _, _, _, _, _, _, _, _, _, _, ..] => Err(Error::WrongImageTile),
            _ => Err(Error::MissingPiece),
        }
    }
}

/// What must be known at each resolution to compute the pixels of a window.
///
/// Coordinates are relative to the tile. Undoing one wavelet level needs one more coefficient on
/// each side, so the areas grow a little at each step.
#[derive(Clone, Copy, Debug)]
pub struct Window {
    /// Pixels to compute at each resolution. For resolution 0 these are the LL coefficients.
    low: [Rect; RESOLUTIONS],
    /// HL, LH and HH coefficients that each resolution adds.
    high: [[Rect; 3]; RESOLUTIONS],
}

impl Window {
    /// `window` is given in pixels of the image. Only the part inside the tile counts.
    pub fn new(tile: &Tile, window: &Rect) -> Self {
        let window = window.intersection(&tile.area());
        let mut low = [Rect::default(); RESOLUTIONS];
        let mut high = [[Rect::default(); 3]; RESOLUTIONS];
        low[LEVELS] = Rect::new(
            (window.x0 - tile.x, window.x1 - tile.x),
            (window.y0 - tile.y, window.y1 - tile.y),
        );
        for resolution in (1..RESOLUTIONS).rev() {
            let (width, height) = tile.size(resolution);
            let area = low[resolution];
            let (low_x, high_x) = halves(area.x0, area.x1, width);
            let (low_y, high_y) = halves(area.y0, area.y1, height);
            low[resolution - 1] = Rect::new(low_x, low_y);
            high[resolution] =
                [Rect::new(high_x, low_y), Rect::new(low_x, high_y), Rect::new(high_x, high_y)];
        }
        Self { low, high }
    }

    pub fn low(&self, resolution: usize) -> Rect {
        self.low[resolution]
    }

    pub fn high(&self, resolution: usize) -> &[Rect; 3] {
        &self.high[resolution]
    }
}

/// Low and high coefficients needed to compute the samples `from .. to` of a line of `length`.
fn halves(from: u32, to: u32, length: u32) -> ((u32, u32), (u32, u32)) {
    let (lows, highs) = (length.div_ceil(2), length / 2);
    let low = (from / 2, lows.min(to / 2 + 1));
    let high = ((from / 2).saturating_sub(1), highs.min(to / 2 + 1));
    (low, high)
}

/// A packet: the coefficients of one precinct (a square region) at one resolution.
#[derive(Clone, Copy, Debug)]
pub struct Packet {
    /// Position from the start of the tile.
    pub offset: usize,
    pub length: usize,
    pub resolution: usize,
    /// Area that the packet covers in each sub-band, in coefficients.
    pub bands: [Rect; 3],
    /// Sub-bands in use: 1 at resolution 0, then 3.
    pub band_count: usize,
    /// Whether the window needs this packet.
    pub needed: bool,
}

/// Calls `packet` for every packet of a tile, in file order.
///
/// `bytes` starts at the tile and must contain its headers. They hold the length of each packet
/// (PLT marker), which is why the packets that the window does not need can be skipped unseen.
pub fn visit(
    bytes: &[u8],
    tile: &Tile,
    window: &Window,
    mut packet: impl FnMut(Packet) -> Result<()>,
) -> Result<()> {
    let tile_length = tile.check_start(bytes)?;
    let (mut lengths, mut offset) = PacketLengths::new(bytes)?;
    for resolution in 0..RESOLUTIONS {
        let shift = LEVELS - resolution;
        let (width, height) = tile.size(resolution);
        let (x, y) = (tile.x >> shift, tile.y >> shift);
        let precinct = tile.format.precinct;
        for row in y >> precinct..ceil_shift(y + height, precinct as usize) {
            for column in x >> precinct..ceil_shift(x + width, precinct as usize) {
                let length = lengths.next()?;
                let (bands, band_count) = precinct_bands(tile, resolution, column, row);
                let wanted = if resolution == 0 {
                    window.low[0].intersects(&bands[0])
                } else {
                    window.high[resolution].iter().zip(&bands).any(|(a, b)| a.intersects(b))
                };
                packet(Packet { offset, length, resolution, bands, band_count, needed: wanted })?;
                offset += length;
            }
        }
    }
    // The packets must fill the tile exactly.
    if offset == tile_length && lengths.is_finished() {
        Ok(())
    } else {
        Err(UNSUPPORTED)
    }
}

/// Length of the tile headers: everything before the first packet.
pub fn headers_length(bytes: &[u8]) -> Result<usize> {
    PacketLengths::new(bytes).map(|(_, length)| length)
}

/// Area of a precinct in each sub-band, relative to the part of the sub-band inside the tile.
fn precinct_bands(tile: &Tile, resolution: usize, column: u32, row: u32) -> ([Rect; 3], usize) {
    let (width, height) = tile.size(resolution);
    let area = |shift: usize, side: u32, band_width: u32, band_height: u32| {
        let (x, y) = (tile.x >> shift, tile.y >> shift);
        Rect {
            x0: (column * side).saturating_sub(x),
            y0: (row * side).saturating_sub(y),
            x1: ((column + 1) * side - x).min(band_width),
            y1: ((row + 1) * side - y).min(band_height),
        }
    };
    let side = 1 << tile.format.precinct;
    if resolution == 0 {
        return ([area(LEVELS, side, width, height), Rect::default(), Rect::default()], 1);
    }
    let shift = LEVELS - resolution + 1;
    let (low_width, low_height) = (width.div_ceil(2), height.div_ceil(2));
    let (high_width, high_height) = (width / 2, height / 2);
    let side = side / 2;
    (
        [
            area(shift, side, high_width, low_height),
            area(shift, side, low_width, high_height),
            area(shift, side, high_width, high_height),
        ],
        3,
    )
}

/// Reads the packet lengths of a tile: numbers of 7 bits per byte, spread over PLT markers.
struct PacketLengths<'a> {
    /// What follows the current marker segment.
    rest: &'a [u8],
    segment: &'a [u8],
}

impl<'a> PacketLengths<'a> {
    /// Also returns the length of the tile headers.
    fn new(bytes: &'a [u8]) -> Result<(Self, usize)> {
        const START_LENGTH: usize = 12;
        let rest = bytes.get(START_LENGTH..).ok_or(Error::MissingPiece)?;
        let mut length = START_LENGTH;
        let mut remaining = rest;
        loop {
            match *remaining {
                [0xff, 0x93, ..] => return Ok((Self { rest, segment: &[] }, length + 2)),
                [0xff, 0x58, high, low, ..] => {
                    let size = 2 + u16::from_be_bytes([high, low]) as usize;
                    remaining = remaining.get(size..).ok_or(Error::MissingPiece)?;
                    length += size;
                }
                [_, _, _, _, ..] => return Err(UNSUPPORTED),
                _ => return Err(Error::MissingPiece),
            }
        }
    }

    fn next(&mut self) -> Result<usize> {
        let mut length = 0;
        loop {
            let byte = self.next_byte()?;
            length = length << 7 | (byte & 0x7f) as usize;
            if byte < 0x80 {
                return Ok(length);
            }
        }
    }

    fn next_byte(&mut self) -> Result<u8> {
        if self.segment.is_empty() {
            // Marker (2 bytes), size (2 bytes), segment number (1 byte), then the lengths.
            let [0xff, 0x58, high, low, ..] = *self.rest else { return Err(UNSUPPORTED) };
            let size = 2 + u16::from_be_bytes([high, low]) as usize;
            let (segment, rest) = self.rest.split_at_checked(size).ok_or(UNSUPPORTED)?;
            self.segment = segment.get(5..).ok_or(UNSUPPORTED)?;
            self.rest = rest;
        }
        let (byte, segment) = self.segment.split_first().ok_or(UNSUPPORTED)?;
        self.segment = segment;
        Ok(*byte)
    }

    fn is_finished(&self) -> bool {
        self.segment.is_empty() && self.rest.starts_with(&[0xff, 0x93])
    }
}

fn ceil_shift(value: u32, shift: usize) -> u32 {
    value.div_ceil(1 << shift)
}

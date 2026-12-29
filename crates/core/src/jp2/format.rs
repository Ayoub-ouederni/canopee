//! The two kinds of images that we read, and how to recognise them.

use super::UNSUPPORTED;
use crate::parcel::IMAGE_SIDE;
use crate::{Error, Result};

/// Wavelet levels: each one halves the image.
pub const LEVELS: usize = 4;

/// Size of the start of the codestream that describes the image: SOC, SIZ, COD and QCD markers.
pub const HEADER_LENGTH: usize = 82;

/// Kind of image.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Infrared band at 60 m, 15 bits per pixel.
    Infrared,
    /// Scene classification at 20 m, 8 bits per pixel.
    Classes,
}

impl Kind {
    /// Pixels of this image across one 60 m pixel.
    pub fn scale(self) -> u32 {
        match self {
            Kind::Infrared => 1,
            Kind::Classes => 3,
        }
    }

    /// Reads the image header and returns the settings of the file.
    pub fn format(self, header: &[u8]) -> Result<&'static Format> {
        let known = match self {
            Kind::Infrared => &INFRARED,
            Kind::Classes => &CLASSES,
        };
        let header = header.get(..HEADER_LENGTH).ok_or(Error::MissingPiece)?;
        known.iter().find(|format| format.header == header).ok_or(UNSUPPORTED)
    }
}

/// Compression settings of a file.
#[derive(Debug, PartialEq, Eq)]
pub struct Format {
    /// Pixels on each side of the image.
    pub side: u32,
    /// Pixels on each side of a tile.
    pub tile: u32,
    /// Precincts have `2^precinct` samples on each side.
    pub precinct: u32,
    /// Code blocks have `2^block` coefficients on each side.
    pub block: u32,
    /// Bits per pixel.
    pub depth: u32,
    /// What the file must contain at the position of its header.
    header: [u8; HEADER_LENGTH],
}

/// Copernicus made its tiles and code blocks larger in processing version 05.13, on 21 September
/// 2026. References are older than that and new images are not, so both must be read.
pub(crate) static INFRARED: [Format; 2] = [infrared(192, 2), infrared(256, 4)];
static CLASSES: [Format; 2] = [classes(640, 3), classes(512, 5)];

const fn infrared(tile: u32, block: u32) -> Format {
    const EXPONENTS: [u8; 13] = [16, 17, 17, 18, 17, 17, 18, 17, 17, 17, 16, 16, 17];
    Format::new(IMAGE_SIDE, tile, 6, block, 15, EXPONENTS)
}

const fn classes(tile: u32, block: u32) -> Format {
    const EXPONENTS: [u8; 13] = [9, 10, 10, 11, 10, 10, 11, 10, 10, 10, 9, 9, 10];
    Format::new(3 * IMAGE_SIDE, tile, 7, block, 8, EXPONENTS)
}

impl Format {
    const fn new(
        side: u32,
        tile: u32,
        precinct: u32,
        block: u32,
        depth: u32,
        exponents: [u8; 13],
    ) -> Self {
        let header = header(side, tile, precinct, block, depth, exponents);
        Self { side, tile, precinct, block, depth, header }
    }

    /// Tiles across the image.
    pub fn tiles_across(&self) -> u32 {
        self.side.div_ceil(self.tile)
    }

    /// Bit planes of a sub-band, from the exponent written in the header (QCD marker) and the
    /// single guard bit. `band` is 0 for HL, 1 for LH and 2 for HH.
    pub fn bit_planes(&self, resolution: usize, band: usize) -> u32 {
        const EXPONENTS_AT: usize = HEADER_LENGTH - 13;
        let index = if resolution == 0 { 0 } else { 3 * resolution - 2 + band };
        (self.header[EXPONENTS_AT + index] >> 3) as u32
    }
}

/// Writes the header that a file with these settings starts with.
const fn header(
    side: u32,
    tile: u32,
    precinct: u32,
    block: u32,
    depth: u32,
    exponents: [u8; 13],
) -> [u8; HEADER_LENGTH] {
    let (side, tile) = (side.to_be_bytes(), tile.to_be_bytes());
    let block = block as u8 - 2;
    let precincts = [(precinct << 4 | precinct) as u8; LEVELS + 1];
    let parts: [&[u8]; 13] = [
        &[0xff, 0x4f],                       // SOC: start of codestream
        &[0xff, 0x51, 0, 41, 0, 0],          // SIZ: sizes
        &side,                               // width
        &side,                               // height
        &[0; 8],                             // the image starts at the origin
        &tile,                               // tile width
        &tile,                               // tile height
        &[0; 8],                             // the tiles start at the origin
        &[0, 1, depth as u8 - 1, 1, 1],      // one component, unsigned, not subsampled
        &[0xff, 0x52, 0, 17, 1, 0, 0, 1, 0], // COD: sorted by resolution, one layer
        &[LEVELS as u8, block, block, 0, 1], // wavelet levels, block size, 5/3 wavelet
        &precincts,
        &[0xff, 0x5c, 0, 16, 0x20], // QCD: no quantisation, one guard bit
    ];
    let mut out = [0; HEADER_LENGTH];
    let (mut at, mut part) = (0, 0);
    while part < parts.len() {
        let mut i = 0;
        while i < parts[part].len() {
            out[at] = parts[part][i];
            (at, i) = (at + 1, i + 1);
        }
        part += 1;
    }
    let mut i = 0;
    while i < exponents.len() {
        out[at + i] = exponents[i] << 3;
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headers_are_those_of_real_files() {
        // First bytes of the codestream of B8A_60m.jp2, 4 September 2026.
        let before: [u8; HEADER_LENGTH] = [
            0xff, 0x4f, 0xff, 0x51, 0, 41, 0, 0, 0, 0, 0x07, 0x26, 0, 0, 0x07, 0x26, 0, 0, 0, 0, 0,
            0, 0, 0, 0, 0, 0, 0xc0, 0, 0, 0, 0xc0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0x0e, 1, 1, 0xff,
            0x52, 0, 17, 1, 0, 0, 1, 0, 4, 0, 0, 0, 1, 0x66, 0x66, 0x66, 0x66, 0x66, 0xff, 0x5c, 0,
            16, 0x20, 0x80, 0x88, 0x88, 0x90, 0x88, 0x88, 0x90, 0x88, 0x88, 0x88, 0x80, 0x80, 0x88,
        ];
        assert_eq!(Kind::Infrared.format(&before).unwrap().tile, 192);
        assert_eq!(Kind::Classes.format(&before), Err(UNSUPPORTED));
        for position in 0..HEADER_LENGTH {
            let mut other = before;
            other[position] ^= 0x20;
            assert_eq!(Kind::Infrared.format(&other), Err(UNSUPPORTED), "byte {position}");
        }
        // Tiles of 256 pixels and blocks of 16, as in B8A_60m.jp2 of 29 September 2026.
        let mut after = before;
        (after[26], after[27], after[30], after[31]) = (1, 0, 1, 0);
        (after[55], after[56]) = (2, 2);
        assert_eq!(Kind::Infrared.format(&after).unwrap().tile, 256);
    }
}

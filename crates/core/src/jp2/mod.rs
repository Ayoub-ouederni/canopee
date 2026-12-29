//! JPEG 2000 decoder (ISO/IEC 15444-1) for small windows of Sentinel-2 images.
//!
//! It only supports the exact settings that Copernicus uses, and checks that the file has them. In
//! exchange it decodes a parcel without touching the rest of the image:
//!
//! - [`format`]: the settings, compared byte for byte with the file header;
//! - [`layout`]: where each packet of a tile is, and whether the window needs it;
//! - `packet`: which code blocks a packet contains;
//! - `arithmetic` and `block`: from compressed bits to wavelet coefficients;
//! - `wavelet`: from coefficients to pixels.

mod arithmetic;
mod block;
pub mod format;
pub mod layout;
mod packet;
mod wavelet;

use crate::blake3::VerifiedFile;
use crate::{Error, Result};
use alloc::vec::Vec;
use format::Kind;
use layout::{Rect, Tile, Window};
use wavelet::Plane;

/// Where to start reading a file. The caller finds these positions and the decoder checks them.
#[derive(Clone, Copy, Debug)]
pub struct Positions<'a> {
    /// Image header.
    pub header: u32,
    /// Tiles that the window touches, row by row.
    pub tiles: &'a [u32],
}

/// Decodes `window` (in pixels of the whole image) and returns its values row by row.
pub fn decode(
    file: &VerifiedFile,
    kind: Kind,
    positions: Positions,
    window: Rect,
) -> Result<Vec<i32>> {
    let format = kind.format(file.from(positions.header as usize)?)?;
    let mut image = Plane::new(window);
    let mut starts = positions.tiles.iter();
    for tile in Tile::touching(format, &window)? {
        let start = *starts.next().ok_or(Error::WrongImageTile)? as usize;
        let part = decode_tile(file, &tile, start, &Window::new(&tile, &window))?;
        let area = tile.area();
        image.fill((area.x0, area.y0), &part);
    }
    if starts.next().is_some() {
        return Err(Error::WrongImageTile);
    }
    // Values are stored around zero. Those that compression pushed slightly out of range, next to
    // areas without data, go back to the nearest valid one.
    let (middle, highest) = (1 << (format.depth - 1), (1 << format.depth) - 1);
    let mut values = image.values;
    values.iter_mut().for_each(|value| *value = (*value + middle).clamp(0, highest));
    Ok(values)
}

fn decode_tile(file: &VerifiedFile, tile: &Tile, start: usize, window: &Window) -> Result<Plane> {
    let mut plane = Plane::new(window.low(0));
    let mut bands = Plane::high_bands(window, 0);
    let mut resolution = 0;
    layout::visit(file.from(start)?, tile, window, |place| {
        if place.resolution != resolution {
            // Packets are sorted by resolution: the previous one is now complete.
            if resolution > 0 {
                plane = wavelet::combine(tile, window, resolution, &plane, &bands);
            }
            resolution = place.resolution;
            bands = Plane::high_bands(window, resolution);
        }
        if !place.needed || place.length == 0 {
            return Ok(());
        }
        let packet = file.slice(start + place.offset, place.length)?;
        packet::visit_blocks(packet, tile.format, &place, |code| {
            let target = if resolution == 0 { &mut plane } else { &mut bands[code.band] };
            if target.area.intersects(&code.area) {
                block::decode(&code, target)?;
            }
            Ok(())
        })
    })?;
    Ok(wavelet::combine(tile, window, resolution, &plane, &bands))
}

/// Error for data that the encoder of Copernicus never writes.
const UNSUPPORTED: Error = Error::UnsupportedImage;

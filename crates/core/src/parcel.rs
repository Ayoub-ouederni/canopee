//! A parcel on the 60 m grid of a Sentinel-2 image.

use crate::jp2::format::{Kind, INFRARED};
use crate::jp2::layout::Rect;
use crate::{Error, Result};

/// Pixels on each side of a 60 m image: a tile of 109.8 km.
pub const IMAGE_SIDE: u32 = 1830;
/// Longest side of a parcel, in pixels: 1.44 km. Beyond that, some images would take more
/// computation than one transaction allows.
pub const MAX_SIDE: u32 = 24;

/// A rectangle of 60 m pixels. Named fields, because swapping columns and rows silently gives a
/// plausible but wrong answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Parcel {
    /// Pixels from the west edge of the image to the west edge of the parcel.
    pub column: u32,
    /// Pixels from the north edge of the image to the north edge of the parcel.
    pub row: u32,
    /// Pixels from west to east.
    pub width: u32,
    /// Pixels from north to south.
    pub height: u32,
}

impl Parcel {
    /// Checks that a transaction can read this parcel in any image.
    ///
    /// Infrared images are made of tiles of 192 pixels, or 256 since September 2026. A parcel must
    /// be inside a single tile: two of them can weigh more than a transaction may. Refusing such a
    /// parcel at once is better than locking money for a place that nobody could read later.
    pub fn check(&self) -> Result<()> {
        let fits = |start: u32, length: u32| {
            (1..=MAX_SIDE).contains(&length) && start <= IMAGE_SIDE - length
        };
        if !fits(self.column, self.width) || !fits(self.row, self.height) {
            return Err(Error::InvalidParcel);
        }
        let crosses = |start: u32, length: u32| {
            INFRARED.iter().any(|format| start / format.tile != (start + length - 1) / format.tile)
        };
        if crosses(self.column, self.width) || crosses(self.row, self.height) {
            return Err(Error::ParcelOnEdge);
        }
        Ok(())
    }

    /// The same area in pixels of an image.
    pub fn window(&self, kind: Kind) -> Rect {
        let scale = kind.scale();
        let side = |start: u32, length: u32| (start * scale, (start + length) * scale);
        Rect::new(side(self.column, self.width), side(self.row, self.height))
    }

    pub fn pixels(&self) -> u32 {
        self.width * self.height
    }
}

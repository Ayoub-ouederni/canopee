//! How strong the echo of each pixel of a parcel is.
//!
//! The radar has a value every 10 m, along its own lines, which are not those of the photos. Each
//! value goes to the 60 m pixel that contains its middle, and the level of a pixel is the mean
//! strength of its values, in decibels.
//!
//! An image is too heavy for one transaction, so the sums are added up over several ones. What they
//! give in the end does not depend on the person who brings the lines: it only depends on the image.

use super::calibration;
use super::ground::{Grid, Position};
use super::tiff::{Cell, Image, FINE, POINTS_ACROSS};
use crate::parcel::Parcel;
use crate::{Error, Result};
use alloc::{vec, vec::Vec};
use core::ops::Range;

/// Level of a pixel without enough values.
pub const UNKNOWN: i16 = i16::MIN;
/// A 60 m pixel holds 36 values. Fewer than these ones mean that a part of it is missing.
const ENOUGH: u32 = 24;
/// Longest side of a window, in lines or in columns. The largest parcel needs about 180.
const LONGEST: u32 = 400;
/// Added to the column of a parcel when columns go to the east.
const EASTWARD: u32 = 100_000;
/// Largest distance between the columns of a place in two images of the same orbit. Satellites do not
/// start their lines at the same place: we saw 270 at most, and thousands between two orbits.
const SAME_VIEW: u32 = 500;

/// The part of an image that shows a parcel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Window {
    pub row: u32,
    pub column: u32,
    pub height: u32,
    pub width: u32,
}

/// Where an image shows a parcel.
pub struct Scene<'a> {
    pub image: &'a Image<'a>,
    /// Grid of the photos.
    pub grid: Grid,
    pub parcel: Parcel,
    pub window: Window,
    /// Tie point at the top left of the cell that contains the first pixel of the window.
    pub point: u32,
}

impl Scene<'_> {
    /// Checks that the window contains the parcel entirely.
    pub fn check(&self) -> Result<()> {
        let Self { image, grid, parcel, window, .. } = self;
        let sides = 3..=LONGEST;
        let inside = |start: u32, length, whole| {
            sides.contains(&length) && start.checked_add(length).is_some_and(|end| end <= whole)
        };
        if !inside(window.row, window.height, image.height)
            || !inside(window.column, window.width, image.width)
        {
            return Err(Error::ParcelElsewhere);
        }
        let mut cells = self.cells();
        // One pixel inside of the window, so that rounding never matters.
        let (top, bottom) = (window.row + 1, window.row + window.height - 2);
        let (left, right) = (window.column + 1, window.column + window.width - 2);
        let mut place = |row, column| {
            let cell = cells.at(row, column)?;
            let place = cell.line(row).at(column - cell.left);
            Ok::<_, Error>((place.east / FINE, place.north / FINE))
        };
        let window =
            [place(top, left)?, place(top, right)?, place(bottom, right)?, place(bottom, left)?];
        let corner = grid.corner(parcel);
        let (east, north) = (corner.east + side(parcel.width), corner.north - side(parcel.height));
        let ground = [
            (corner.east, corner.north),
            (east, corner.north),
            (east, north),
            (corner.east, north),
        ];
        // The parcel is inside if its corners are all on the same side of the four edges.
        let mut turns = (0..4).flat_map(|edge| {
            let (from, to) = (window[edge], window[(edge + 1) % 4]);
            ground.map(|corner| {
                let (dx, dy) = ((to.0 - from.0) as i128, (to.1 - from.1) as i128);
                (dx * (corner.1 - from.1) as i128 - dy * (corner.0 - from.0) as i128).signum()
            })
        });
        let first = turns.next().unwrap_or(0);
        if first != 0 && turns.all(|turn| turn == first) {
            Ok(())
        } else {
            Err(Error::ParcelElsewhere)
        }
    }

    fn cells(&self) -> Cells<'_> {
        Cells { image: self.image, grid: self.grid, known: Vec::new(), first: self.point }
    }
}

/// Millimetres along some 60 m pixels.
fn side(pixels: u32) -> i64 {
    60_000 * pixels as i64
}

/// The cells of an image that a window touches.
struct Cells<'a> {
    image: &'a Image<'a>,
    grid: Grid,
    /// Each cell with its first tie point.
    known: Vec<(u32, Cell)>,
    first: u32,
}

impl Cells<'_> {
    /// The cell that contains a pixel, which must be right of the first one, or below.
    fn at(&mut self, row: u32, column: u32) -> Result<&Cell> {
        let mut point = self.first;
        loop {
            let index = match self.known.iter().position(|(first, _)| *first == point) {
                Some(index) => index,
                None => {
                    self.known.push((point, self.image.cell(point, &self.grid)?));
                    self.known.len() - 1
                }
            };
            let cell = &self.known[index].1;
            if row < cell.top || column < cell.left {
                return Err(Error::ParcelElsewhere);
            }
            // The last line of points is on the last line of pixels, and the same goes for columns:
            // there, the cell before continues.
            let (last_row, last_column) =
                (cell.bottom + 1 == self.image.height, cell.right + 1 == self.image.width);
            if row >= cell.bottom && !last_row {
                point += POINTS_ACROSS;
            } else if column >= cell.right && !last_column {
                point += 1;
            } else {
                return Ok(&self.known[index].1);
            }
        }
    }
}

/// Values added up for each pixel of a parcel.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Sums {
    /// Strength of the echo, with [`calibration::BITS`] bits after the point.
    pub total: Vec<u64>,
    pub count: Vec<u32>,
    /// Columns of all these values, to know from where the radar sees the parcel.
    pub columns: u64,
    pub eastward: bool,
}

impl Sums {
    pub fn new(parcel: &Parcel) -> Self {
        let pixels = parcel.pixels() as usize;
        Self { total: vec![0; pixels], count: vec![0; pixels], ..Self::default() }
    }

    /// Adds some lines of a window. `factors` has one number for each column of the window.
    pub fn add(&mut self, scene: &Scene, rows: Range<u32>, factors: &[u64]) -> Result<()> {
        const PIXEL: i64 = 60_000 * FINE;
        let Scene { image, grid, parcel, window, .. } = scene;
        let corner = grid.corner(parcel);
        let (left, top) = (corner.east * FINE, corner.north * FINE);
        let mut cells = scene.cells();
        for row in rows {
            let mut values = image.line(row, window.column, window.width)?.zip(factors);
            let mut column = window.column;
            let end = window.column + window.width;
            while column < end {
                let cell = cells.at(row, column)?;
                let line = cell.line(row);
                let mut place = line.at(column - cell.left);
                let last = if cell.right + 1 == image.width { image.width } else { cell.right };
                let stop = end.min(last);
                self.eastward = line.step.east > 0;
                for column in column..stop {
                    let (value, factor) = values.next().ok_or(Error::MissingPiece)?;
                    let (east, south) = (place.east - left, top - place.north);
                    place = Position {
                        east: place.east + line.step.east,
                        north: place.north + line.step.north,
                    };
                    // Zero stands for places that the radar did not see.
                    if value == 0 || east < 0 || south < 0 {
                        continue;
                    }
                    let (x, y) = ((east / PIXEL) as u32, (south / PIXEL) as u32);
                    if x < parcel.width && y < parcel.height {
                        let pixel = (y * parcel.width + x) as usize;
                        self.total[pixel] += (value as u64 * value as u64).saturating_mul(*factor);
                        self.count[pixel] += 1;
                        self.columns += column as u64;
                    }
                }
                column = stop;
            }
        }
        Ok(())
    }

    /// Level of each pixel, in hundredths of a decibel.
    pub fn levels(&self) -> impl Iterator<Item = i16> + '_ {
        self.total.iter().zip(&self.count).map(|(total, count)| {
            if *count < ENOUGH || *total == 0 {
                return UNKNOWN;
            }
            let log = log2(*total) - log2(*count as u64) - ((calibration::BITS as i64) << LOG_BITS);
            // 1000 * log10(2), in ten-thousandths.
            const HUNDREDTHS: i64 = 3_010_300;
            let whole = 10_000 << LOG_BITS;
            (log * HUNDREDTHS + whole / 2).div_euclid(whole) as i16
        })
    }

    /// From where the radar sees the parcel.
    pub fn view(&self) -> u32 {
        let count: u32 = self.count.iter().sum();
        let column = self.columns.checked_div(count as u64).unwrap_or(0) as u32;
        column + if self.eastward { EASTWARD } else { 0 }
    }
}

/// Whether two images were taken from the same orbit. From another one, the same forest looks
/// different. The number of the orbit is not enough: satellites sometimes move to another orbit.
pub fn same_view(one: u32, other: u32) -> bool {
    one.abs_diff(other) <= SAME_VIEW
}

const LOG_BITS: u32 = 20;

/// Logarithm in base 2, with [`LOG_BITS`] bits after the point. The value cannot be zero.
fn log2(value: u64) -> i64 {
    let whole = value.ilog2();
    // Between 1 and 2, with 31 bits after the point.
    let mut part = value << (63 - whole) >> 32;
    let mut log = whole as i64;
    for _ in 0..LOG_BITS {
        part = (part * part) >> 31;
        let bit = part >> 32;
        part >>= bit;
        log = log << 1 | bit as i64;
    }
    log
}

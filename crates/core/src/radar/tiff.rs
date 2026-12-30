//! Reads some lines of a radar image: an uncompressed TIFF file whose values take 16 bits.
//!
//! A TIFF file starts with the position of a table of twelve-byte fields: tag, type, count, and the
//! value or its position. See the TIFF 6.0 specification, and the GeoTIFF one for the tie points.

use super::ground::{self, Grid, Position};
use crate::blake3::VerifiedFile;
use crate::{Error, Result};

/// Tie points on each line of points: they give the longitude and the latitude of some pixels.
pub const POINTS_ACROSS: u32 = 21;
/// Bytes of a tie point: column, line, zero, longitude, latitude, height.
const POINT: usize = 48;

pub struct Image<'a> {
    file: &'a VerifiedFile<'a>,
    pub width: u32,
    pub height: u32,
    /// Where the positions of the lines are written.
    lines: usize,
    /// Where the tie points are, and how many there are.
    points: usize,
    pub point_count: u32,
}

impl<'a> Image<'a> {
    pub fn open(file: &'a VerifiedFile<'a>) -> Result<Self> {
        let number = |at, bytes| Ok::<_, Error>(little_endian(file.slice(at, bytes)?));
        if file.slice(0, 4)? != b"II*\0" {
            return Err(Error::UnsupportedImage);
        }
        let table = number(4, 4)? as usize;
        let fields = file.slice(table + 2, 12 * number(table, 2)? as usize)?;

        // Value or position, and count, of a field with the given type.
        let field = |tag: u32, kind: &[u32]| {
            let (fields, _) = fields.as_chunks::<12>();
            let field = fields.iter().find(|field| little_endian(&field[..2]) == tag)?;
            let known = kind.contains(&little_endian(&field[2..4]));
            Some((known, little_endian(&field[4..8]), little_endian(&field[8..])))
        };
        const SHORT: u32 = 3;
        const LONG: u32 = 4;
        const DOUBLE: u32 = 12;
        let single = |tag, default: Option<u32>| match field(tag, &[SHORT, LONG]) {
            Some((true, 1, value)) => Ok(value),
            None => default.ok_or(Error::UnsupportedImage),
            _ => Err(Error::UnsupportedImage),
        };
        let array = |tag, kind| match field(tag, &[kind]) {
            Some((true, count, at)) => Ok((count, at as usize)),
            _ => Err(Error::UnsupportedImage),
        };

        let (width, height) = (single(256, None)?, single(257, None)?);
        let bits = single(258, None)?;
        let compression = single(259, Some(1))?;
        let per_pixel = single(277, Some(1))?;
        let lines_together = single(278, None)?;
        let format = single(339, Some(1))?;
        let plain = (bits, compression, per_pixel, lines_together, format) == (16, 1, 1, 1, 1);
        let (line_count, lines) = array(273, LONG)?;
        let (numbers, points) = array(33_922, DOUBLE)?;
        if !plain || line_count != height || numbers % 6 != 0 || height < 2 {
            return Err(Error::UnsupportedImage);
        }
        Ok(Self { file, width, height, lines, points, point_count: numbers / 6 })
    }

    /// Values of a line, from left to right.
    pub fn line(&self, row: u32, first: u32, count: u32) -> Result<impl Iterator<Item = u16> + 'a> {
        if row >= self.height || first >= self.width || count > self.width - first {
            return Err(Error::ParcelElsewhere);
        }
        let start = little_endian(self.file.slice(self.lines + 4 * row as usize, 4)?) as usize;
        let bytes = self.file.slice(start + 2 * first as usize, 2 * count as usize)?;
        Ok(bytes.as_chunks().0.iter().map(|value| u16::from_le_bytes(*value)))
    }

    /// Position in the file of the list of line positions. For provers.
    pub fn lines_at(&self) -> usize {
        self.lines
    }

    /// Position in the file of a tie point. For provers.
    pub fn point_at(&self, point: u32) -> usize {
        self.points + POINT * point as usize
    }

    /// The part of the image between a tie point, its right neighbour, and the two below.
    pub fn cell(&self, point: u32, grid: &Grid) -> Result<Cell> {
        if self.point_count.checked_sub(POINTS_ACROSS + 1).is_none_or(|end| point >= end) {
            return Err(Error::ParcelElsewhere);
        }
        let corners = [point, point + 1, point + POINTS_ACROSS, point + POINTS_ACROSS + 1];
        let mut pixels = [(0, 0); 4];
        let mut positions = [Position::default(); 4];
        for ((corner, pixel), position) in corners.iter().zip(&mut pixels).zip(&mut positions) {
            let numbers = self.file.slice(self.points + POINT * *corner as usize, POINT)?;
            let (numbers, _) = numbers.as_chunks::<8>();
            *pixel = (ground::whole(&numbers[0])?, ground::whole(&numbers[1])?);
            *position =
                grid.locate(ground::degrees(&numbers[3])?, ground::degrees(&numbers[4])?)?;
        }
        let ((left, top), (right, bottom)) = (pixels[0], pixels[3]);
        let square = pixels == [(left, top), (right, top), (left, bottom), (right, bottom)];
        // Real cells have about 1,300 columns and 2,000 lines.
        const LONGEST: u32 = 10_000;
        let sides = right.checked_sub(left).zip(bottom.checked_sub(top));
        let normal =
            |(width, height)| (1..LONGEST).contains(&width) && (1..LONGEST).contains(&height);
        if !square || !sides.is_some_and(normal) {
            return Err(Error::UnsupportedImage);
        }
        Ok(Cell { left, right, top, bottom, corners: positions })
    }
}

fn little_endian(bytes: &[u8]) -> u32 {
    bytes.iter().rev().fold(0, |value, byte| value << 8 | *byte as u32)
}

/// Four neighbouring tie points. Pixels between them are placed in proportion.
pub struct Cell {
    pub left: u32,
    pub right: u32,
    pub top: u32,
    pub bottom: u32,
    /// Top left, top right, bottom left, bottom right.
    corners: [Position; 4],
}

/// Fractions of a millimetre in the positions of [`Line`].
pub const FINE: i64 = 1 << 20;

/// Positions of the middles of the pixels of a line, in millimetres divided by [`FINE`].
pub struct Line {
    /// Middle of the first pixel of the cell.
    pub start: Position,
    /// From one pixel to the next one.
    pub step: Position,
}

impl Cell {
    pub fn line(&self, row: u32) -> Line {
        let part = 2 * (row as i64 - self.top as i64) + 1;
        let whole = 2 * (self.bottom - self.top) as i64;
        let columns = (self.right - self.left) as i64;
        let place = |axis: fn(&Position) -> i64| {
            let [top_left, top_right, bottom_left, bottom_right] =
                self.corners.each_ref().map(axis);
            let between = |top: i64, bottom: i64| top * FINE + (bottom - top) * part * FINE / whole;
            let (left, right) = (between(top_left, bottom_left), between(top_right, bottom_right));
            let step = (right - left) / columns;
            (left + step / 2, step)
        };
        let (east, east_step) = place(|position| position.east);
        let (north, north_step) = place(|position| position.north);
        Line {
            start: Position { east, north },
            step: Position { east: east_step, north: north_step },
        }
    }
}

impl Line {
    /// Middle of a pixel, counted from the first one of the cell.
    pub fn at(&self, column: u32) -> Position {
        let along = |start: i64, step: i64| start + step * column as i64;
        Position {
            east: along(self.start.east, self.step.east),
            north: along(self.start.north, self.step.north),
        }
    }
}

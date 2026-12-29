//! Reversible 5/3 wavelet (annex F): doubles the resolution of an image.

use super::layout::{Rect, Tile, Window};
use alloc::vec;
use alloc::vec::Vec;

/// Values over an area of a tile or of a sub-band.
#[derive(Clone, Debug)]
pub struct Plane {
    pub area: Rect,
    /// Row by row.
    pub values: Vec<i32>,
}

impl Plane {
    pub fn new(area: Rect) -> Self {
        Self { area, values: vec![0; (area.width() * area.height()) as usize] }
    }

    /// Empty HL, LH and HH bands of a resolution.
    pub fn high_bands(window: &Window, resolution: usize) -> [Self; 3] {
        window.high(resolution).map(Self::new)
    }

    /// Copies `part`, whose area is relative to `origin`.
    pub fn fill(&mut self, origin: (u32, u32), part: &Plane) {
        let width = part.area.width() as usize;
        for (y, row) in (part.area.y0..).zip(part.values.chunks_exact(width)) {
            let start = self.index(origin.0 + part.area.x0, origin.1 + y);
            self.values[start..start + width].copy_from_slice(row);
        }
    }

    /// Row `y` of the values between the columns `x0` and `x1`.
    pub fn row_mut(&mut self, y: u32, x0: u32, x1: u32) -> &mut [i32] {
        let start = self.index(x0, y);
        &mut self.values[start..start + (x1 - x0) as usize]
    }

    fn index(&self, x: u32, y: u32) -> usize {
        ((y - self.area.y0) * self.area.width() + x - self.area.x0) as usize
    }

    fn at(&self, x: u32, y: u32) -> i32 {
        self.values[self.index(x, y)]
    }
}

/// Builds the image at `resolution` from the image below it and the three bands of details.
pub fn combine(
    tile: &Tile,
    window: &Window,
    resolution: usize,
    low: &Plane,
    [hl, lh, hh]: &[Plane; 3],
) -> Plane {
    let area = window.low(resolution);
    let (width, height) = tile.size(resolution);
    // Rows first, then columns: rounding makes the order matter.
    let rows = |left: &Plane, right: &Plane| {
        let mut out = Plane::new(Rect { y0: left.area.y0, y1: left.area.y1, ..area });
        for y in left.area.y0..left.area.y1 {
            let start = out.index(area.x0, y);
            lift(
                width,
                (area.x0, area.x1),
                |i| left.at(i, y),
                |i| right.at(i, y),
                |x, value| out.values[start + x as usize] = value,
            );
        }
        out
    };
    let (top, bottom) = (rows(low, hl), rows(lh, hh));
    let mut out = Plane::new(area);
    let stride = area.width() as usize;
    for x in area.x0..area.x1 {
        let start = (x - area.x0) as usize;
        lift(
            height,
            (area.y0, area.y1),
            |i| top.at(x, i),
            |i| bottom.at(x, i),
            |y, value| out.values[start + y as usize * stride] = value,
        );
    }
    out
}

/// Computes the samples `from .. to` of a line of `length` samples from its `low` (even) and `high`
/// (odd) coefficients. `put` receives positions counted from `from`.
fn lift(
    length: u32,
    (from, to): (u32, u32),
    low: impl Fn(u32) -> i32,
    high: impl Fn(u32) -> i32,
    mut put: impl FnMut(u32, i32),
) {
    let last_high = length / 2 - 1;
    // Beyond its ends, a line continues as in a mirror.
    let even = |i: u32| {
        let (left, right) = (high(i.saturating_sub(1)), high(i.min(last_high)));
        low(i) - ((left + right + 2) >> 2)
    };
    let mut here = even(from / 2);
    for position in from..to {
        if position % 2 == 0 {
            put(position - from, here);
        } else {
            let next = if position + 1 < length { even(position / 2 + 1) } else { here };
            put(position - from, high(position / 2) + ((here + next) >> 1));
            here = next;
        }
    }
}

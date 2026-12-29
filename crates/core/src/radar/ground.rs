//! Where a point of the Earth falls on the grid of the photos, with whole numbers only: contracts
//! cannot use floating point.
//!
//! Numbers have 40 bits after the point. A projected position is right to a few millimetres.

use crate::parcel::Parcel;
use crate::{Error, Result};

const BITS: u32 = 40;
const ONE: i128 = 1 << BITS;

const fn fraction(numerator: i128, denominator: i128) -> i128 {
    (numerator << BITS) / denominator
}

fn times(a: i128, b: i128) -> i128 {
    (a * b) >> BITS
}

fn over(a: i128, b: i128) -> i128 {
    (a << BITS) / b
}

/// Degrees with 40 bits after the point, from the 8 bytes of a 64-bit floating point number.
pub fn degrees(bytes: &[u8; 8]) -> Result<i128> {
    let (sign, exponent, mantissa) = parts(bytes);
    // value = mantissa * 2^(exponent - 1075)
    let shift = 1075 - BITS as i32 - exponent;
    match shift {
        ..=0 => Err(Error::UnsupportedImage),
        1..64 => Ok(sign * (mantissa as i128 >> shift)),
        _ => Ok(0),
    }
}

/// A whole number written as a 64-bit floating point number.
pub fn whole(bytes: &[u8; 8]) -> Result<u32> {
    let (sign, exponent, mantissa) = parts(bytes);
    if mantissa == 0 || exponent == 0 {
        return Ok(0);
    }
    let shift = 1075 - exponent;
    if sign < 0 || !(21..=52).contains(&shift) || mantissa & ((1 << shift) - 1) != 0 {
        return Err(Error::UnsupportedImage);
    }
    Ok((mantissa >> shift) as u32)
}

/// Sign, exponent and mantissa. Numbers near zero that have no leading one count as zero.
fn parts(bytes: &[u8; 8]) -> (i128, i32, u64) {
    let bits = u64::from_le_bytes(*bytes);
    let sign = if bits >> 63 == 0 { 1 } else { -1 };
    let exponent = (bits >> 52 & 0x7ff) as i32;
    let mantissa = if exponent == 0 { 0 } else { bits & ((1 << 52) - 1) | 1 << 52 };
    (sign, exponent, mantissa)
}

/// A position on the grid of a zone, in millimetres: to the east, and to the north of the equator.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Position {
    pub east: i64,
    pub north: i64,
}

/// Transverse Mercator projection of the WGS 84 ellipsoid (UTM), from a latitude and the distance to
/// the central meridian, both in degrees with 40 bits after the point.
pub fn project(latitude: i128, from_meridian: i128) -> Position {
    /// Radius at the equator, in millimetres.
    const A: i128 = 6_378_137_000;
    /// Square of the eccentricity.
    const E2: i128 = fraction(669_437_999_014, 100_000_000_000_000);
    const E4: i128 = (E2 * E2) >> BITS;
    const E6: i128 = (E4 * E2) >> BITS;
    const SECOND: i128 = (E2 << BITS) / (ONE - E2);
    const SCALE: i128 = fraction(9_996, 10_000);
    const M0: i128 = ONE - E2 / 4 - 3 * E4 / 64 - 5 * E6 / 256;
    const M2: i128 = 3 * E2 / 8 + 3 * E4 / 32 + 45 * E6 / 1024;
    const M4: i128 = 15 * E4 / 256 + 45 * E6 / 1024;
    const M6: i128 = 35 * E6 / 3072;

    let (phi, lambda) = (radians(latitude), radians(from_meridian));
    let (sin, cos) = sin_cos(phi);
    let (sin2, cos2) = (2 * times(sin, cos), ONE - 2 * times(sin, sin));
    let (sin4, cos4) = (2 * times(sin2, cos2), ONE - 2 * times(sin2, sin2));
    let sin6 = times(sin4, cos2) + times(cos4, sin2);

    let n = over(A * ONE, root(ONE - times(E2, times(sin, sin))));
    let tan = over(sin, cos);
    let t = times(tan, tan);
    let c = times(SECOND, times(cos, cos));
    let x = times(cos, lambda);
    let x2 = times(x, x);

    let meridian = A * (times(M0, phi) - times(M2, sin2) + times(M4, sin4) - times(M6, sin6));
    let east = x
        + times(times(ONE - t + c, x2), x) / 6
        + times(times(times(5 * ONE - 18 * t + times(t, t) + 72 * c - 58 * SECOND, x2), x2), x)
            / 120;
    let north = x2 / 2
        + times(times(5 * ONE - t + 9 * c + 4 * times(c, c), x2), x2) / 24
        + times(times(times(61 * ONE - 58 * t + times(t, t) + 600 * c - 330 * SECOND, x2), x2), x2)
            / 720;
    let millimetres = |value: i128| ((times(SCALE, value) + ONE / 2) >> BITS) as i64;
    Position {
        east: 500_000_000 + millimetres(times(n, east)),
        north: millimetres(meridian + times(times(n, tan), north)),
    }
}

fn radians(degrees: i128) -> i128 {
    /// Pi / 180, with 60 bits after the point.
    const RADIAN: i128 = 20_122_276_272_436_452;
    (degrees * RADIAN) >> 60
}

/// Sine and cosine of an angle between -pi/2 and pi/2, from their series.
fn sin_cos(angle: i128) -> (i128, i128) {
    let square = times(angle, angle);
    let series = |first: i128, start: i128| {
        let (mut term, mut sum) = (first, first);
        for step in 0..9 {
            let next = start + 2 * step;
            term = -times(term, square) / (next * (next + 1));
            sum += term;
        }
        sum
    };
    (series(angle, 2), series(ONE, 1))
}

fn root(value: i128) -> i128 {
    ((value << BITS) as u128).isqrt() as i128
}

/// The grid of a photo tile.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Grid {
    /// Longitude of the middle of its zone, in degrees.
    pub meridian: i32,
    /// Top left corner of the tile, in metres.
    pub left: i64,
    pub top: i64,
}

impl Grid {
    /// Finds a tile such as `20LKP`: corners are multiples of 60 m, just outside the square of 100 km
    /// that the tile is named after.
    pub fn of(tile: &[u8; 5]) -> Result<Self> {
        const SQUARE: i64 = 100_000;
        const COLUMNS: [&[u8]; 3] = [b"STUVWXYZ", b"ABCDEFGH", b"JKLMNPQR"];
        let index = |letters: &[u8], letter: u8| {
            letters.iter().position(|other| *other == letter).ok_or(Error::WrongFile)
        };
        let digits = tile[..2].iter().all(u8::is_ascii_digit);
        let zone = crate::date::number(&tile[..2]) as i64;
        if !digits || !(1..=60).contains(&zone) {
            return Err(Error::WrongFile);
        }
        let column = index(COLUMNS[zone as usize % 3], tile[3])? as i64 + 1;
        // Letters of rows repeat every 2,000 km: the band of latitude tells which one it is.
        let band = index(b"CDEFGHJKLMNPQRSTUVWX", tile[2])? as i128 * 8 - 76;
        let about = project(band * ONE, 0).north / 1_000;
        let letter = index(b"ABCDEFGHJKLMNPQRSTUV", tile[4])? as i64;
        let row = (letter + 20 - if zone % 2 == 0 { 5 } else { 0 }) % 20;
        let cycle = 20 * SQUARE;
        let row = row + 20 * (about - row * SQUARE + cycle / 2).div_euclid(cycle);
        let down = |metres: i64| metres.div_euclid(60) * 60;
        Ok(Self {
            meridian: zone as i32 * 6 - 183,
            left: down(column * SQUARE),
            top: -down(-(row + 1) * SQUARE),
        })
    }

    /// Position of a point of the Earth, from its longitude and its latitude.
    pub fn locate(&self, longitude: i128, latitude: i128) -> Result<Position> {
        // From 180° to -180°, the Earth goes on.
        let turn = 360 * ONE;
        let from_meridian =
            (longitude - self.meridian as i128 * ONE + turn / 2).rem_euclid(turn) - turn / 2;
        // Far from its zone, or near a pole, this projection makes no sense.
        if from_meridian.abs() > 12 * ONE || latitude.abs() > 84 * ONE {
            return Err(Error::ParcelElsewhere);
        }
        Ok(project(latitude, from_meridian))
    }

    /// Top left corner of a parcel, in millimetres.
    pub fn corner(&self, parcel: &Parcel) -> Position {
        Position {
            east: 1_000 * (self.left + 60 * parcel.column as i64),
            north: 1_000 * (self.top - 60 * parcel.row as i64),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed(value: f64) -> i128 {
        degrees(&value.to_le_bytes()).unwrap()
    }

    #[test]
    fn reads_floating_point_numbers() {
        assert_eq!(fixed(1.0), ONE);
        assert_eq!(fixed(-65.5), -65 * ONE - ONE / 2);
        assert_eq!(fixed(0.0), 0);
        assert_eq!(fixed(1e-300), 0);
        assert!(degrees(&f64::INFINITY.to_le_bytes()).is_err());
        assert!(degrees(&1e300f64.to_le_bytes()).is_err());
        for value in [0f64, 1.0, 1365.0, 27_283.0, 4_294_967_295.0] {
            assert_eq!(whole(&value.to_le_bytes()), Ok(value as u32), "{value}");
        }
        for value in [0.5f64, -1.0, 1365.25, 4_294_967_296.0, f64::NAN, f64::INFINITY] {
            assert!(whole(&value.to_le_bytes()).is_err(), "{value}");
        }
    }

    /// Positions from PROJ (`pyproj`, EPSG:326xx and 327xx), in metres from the equator.
    #[test]
    fn projects_like_proj() {
        for (longitude, latitude, meridian, east, north) in PROJ {
            let here = project(fixed(latitude), fixed(longitude - meridian));
            let (dx, dy) = (here.east as f64 / 1e3 - east, here.north as f64 / 1e3 - north);
            assert!(dx.abs() < 0.02 && dy.abs() < 0.02, "{longitude} {latitude}: {dx} {dy}");
        }
    }

    #[test]
    fn finds_the_corner_of_a_tile() {
        for (tile, meridian, left, top) in [
            (b"20LKP", -63, 199_980, -1_099_980),
            (b"20MRT", -63, 799_980, -699_960),
            (b"33UUP", 15, 300_000, 5_400_000),
            (b"31TCJ", 3, 300_000, 4_900_020),
            (b"32TQM", 9, 699_960, 4_700_040),
            (b"33VXF", 15, 600_000, 6_600_000),
        ] {
            assert_eq!(Grid::of(tile), Ok(Grid { meridian, left, top }), "{tile:?}");
        }
        for wrong in [b"00LKP", b"61LKP", b"20IKP", b"20LIP", b"20LKW", b"2XLKP"] {
            assert_eq!(Grid::of(wrong), Err(Error::WrongFile));
        }
    }

    const PROJ: [(f64, f64, f64, f64, f64); 15] = [
        (-65.123456, -9.87654, -63.0, 267140.937, -1092502.761),
        (-63.0, -0.001, -63.0, 500000.000, -110.530),
        (-60.0, -13.5, -63.0, 824793.652, -1494416.250),
        (-66.9, -8.2, -63.0, 70114.517, -908497.453),
        (-59.2, -7.1, -57.0, 257001.554, -785380.386),
        (-49.5, -4.4, -51.0, 666442.708, -486508.971),
        (28.58, 1.42, 27.0, 675783.213, 157013.062),
        (117.8, 4.97, 117.0, 588690.359, 549401.788),
        (8.24, 48.6, 9.0, 443968.112, 5383269.992),
        (25.06, 61.24, 27.0, 395876.744, 6791065.658),
        (17.35, 59.88, 15.0, 631533.657, 6640380.902),
        (-71.72, -11.86, -69.0, 203648.743, -1312519.295),
        (-73.5, -52.0, -75.0, 602972.982, -5762100.490),
        (13.0, 75.5, 15.0, 444112.230, 8380339.362),
        (19.9, 43.0, 15.0, 899425.309, 4772477.901),
    ];
}

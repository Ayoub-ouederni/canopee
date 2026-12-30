//! Radar images for the tests.
//!
//! - [`echo`] gives the pieces of the real signed images of the demo.
//! - [`Scene`] makes small images in the format of Copernicus, signed with a test key. They show 6 x
//!   4 km around [`super::STANDING`]. A test says how strong the echo is at each place, so it knows
//!   what the contract must find.

use canopee_core::radar::ground::{project, Grid};
use canopee_core::radar::product::{self, find, File, Product};
use canopee_core::rsa;
use canopee_prover::radar::{ends, gains, Blocks, Outline, Plan, BLOCK};
use canopee_reader_interface::radar::{
    Band, Pieces, RadarEvidence, RadarOrigin, RadarReceipt, Window,
};
use canopee_reader_interface::{Key, Parcel, Picture};
use num_bigint::BigUint;
use sha2::{Digest, Sha256};
use soroban_sdk::{Bytes, BytesN, Env, String, Vec};
use std::f64::consts::PI;

/// The three passes of the demo over [`super::RAIN`] and [`super::CLEARING`], in the rainy season.
pub const PASSES: [u32; 3] = [20260116, 20260209, 20260305];
/// Older images of the same season.
pub const REFERENCES: [u32; 6] = [20230120, 20230213, 20240127, 20240220, 20250121, 20250214];

/// Everything that proves what a real image shows of a parcel of the demo, in one band.
pub fn echo(env: &Env, day: u32, parcel: (u32, u32), band: Band) -> RadarEvidence {
    let folder = format!("radar/{day}");
    let name = if parcel == super::RAIN { "rain" } else { "clearing" };
    let kind = if band == Band::Vh { "vh" } else { "vv" };
    let mut pack = Buffers(super::read(&format!("{folder}/{name}-{kind}.pack")), 0);
    let [row, column, height, width, point, gains] = pack.numbers();
    let calibration = pack.pieces(env);
    let [first_line, lines] = pack.numbers();

    let message = super::read(&format!("{folder}/receipt.txt"));
    let at = message.windows(8).position(|text| text == b"S1A_IW_G").unwrap();
    let product = std::str::from_utf8(&message[at..at + product::PRODUCT_LENGTH]).unwrap();
    let signature = super::read(&format!("{folder}/receipt.sig"));
    RadarEvidence {
        product: String::from_str(env, product),
        key: super::key(env, day),
        origin: RadarOrigin::Signed(receipt(env, product, &message, &signature)),
        band,
        window: Window { row, column, height, width, point },
        first_line,
        lines,
        image: pack.pieces(env),
        calibration,
        gains,
    }
}

/// All the numbers that say where to look, except the sizes of the files.
pub fn window_numbers(evidence: &mut RadarEvidence) -> [&mut u32; 8] {
    let Window { row, column, height, width, point } = &mut evidence.window;
    let RadarEvidence { first_line, lines, gains, .. } = evidence;
    [row, column, height, width, point, first_line, lines, gains]
}

/// A list of buffers, each of them after its length: see `packBand` in `sdk/radar.js`.
struct Buffers(std::vec::Vec<u8>, usize);

impl Buffers {
    fn next(&mut self) -> &[u8] {
        let start = self.1 + 4;
        let length = u32::from_le_bytes(self.0[self.1..start].try_into().unwrap());
        self.1 = start + length as usize;
        &self.0[start..self.1]
    }

    fn numbers<const N: usize>(&mut self) -> [u32; N] {
        let bytes = self.next();
        assert_eq!(bytes.len(), 4 * N);
        core::array::from_fn(|i| u32::from_le_bytes(bytes[4 * i..4 * i + 4].try_into().unwrap()))
    }

    fn pieces(&mut self, env: &Env) -> Pieces {
        let [chunks] = self.numbers();
        let [spans, data, siblings] = [(); 3].map(|()| Bytes::from_slice(env, self.next()));
        Pieces { chunks, spans, data, siblings }
    }
}

fn receipt(env: &Env, product: &str, message: &[u8], signature: &[u8]) -> RadarReceipt {
    let product = Product::parse(product.as_bytes()).unwrap();
    let entries = product::Band::ALL.into_iter().flat_map(|band| {
        [File::Measurement, File::Calibration]
            .map(|file| find(message, &product, band, file).unwrap() as u32)
    });
    RadarReceipt {
        message: Bytes::from_slice(env, message),
        signature: Bytes::from_slice(env, signature),
        entries: Vec::from_iter(env, entries),
    }
}

const TILE: &[u8; 5] = b"20LKP";
/// Columns and lines between two tie points.
const ACROSS: u32 = 30;
const DOWN: u32 = 200;
const WIDTH: u32 = 20 * ACROSS + 1;
const HEIGHT: u32 = 2 * DOWN + 1;

/// Where the satellite passes.
#[derive(Clone, Copy, PartialEq)]
pub enum Pass {
    /// Towards the south: lines go to the west.
    Down,
    /// Towards the north: lines go to the east.
    Up,
}

/// A signed image, with both bands.
pub struct Scene {
    pub product: std::string::String,
    pub message: std::string::String,
    pub signature: std::vec::Vec<u8>,
    pub images: [std::vec::Vec<u8>; 2],
    pub calibrations: [std::vec::Vec<u8>; 2],
}

impl Scene {
    /// An image of a day (`yyyymmdd`). `level` gives the strength of the echo in decibels, from the
    /// column and the line of a 60 m pixel of the photos.
    pub fn new(day: u32, pass: Pass, level: impl Fn(Band, i64, i64) -> f64) -> Self {
        let product = format!("S1D_IW_GRDH_1SDV_{day}T094836_{day}T094901_004149_007973_29A6");
        let images =
            [Band::Vh, Band::Vv].map(|band| image(pass, |column, row| level(band, column, row)));
        // The two files must not be the same.
        let calibrations = [0, 1].map(|band| calibration(5 * band));
        Self::sign(product, images, calibrations)
    }

    /// Any files, signed with the test key.
    pub fn sign(
        product: std::string::String,
        images: [std::vec::Vec<u8>; 2],
        calibrations: [std::vec::Vec<u8>; 2],
    ) -> Self {
        let mut entries = vec![];
        for (band, name) in [(0, "vh"), (1, "vv")] {
            let (satellite, times) = (&product[..3], &product[17..62]);
            let file = format!("{satellite}-iw-grd-{name}-{times}-00{}", 2 - band);
            let file = file.to_lowercase().replace('_', "-");
            let folder = format!("{product}.SAFE");
            let calibration = format!("annotation/calibration/calibration-{file}.xml");
            for (path, bytes) in [
                (format!("{folder}/measurement/{file}.tiff"), &images[band]),
                (format!("{folder}/{calibration}"), &calibrations[band]),
            ] {
                let hash = hex(&Outline::of(bytes)
                    .pick(&whole(bytes), std::iter::once(0..1))
                    .unwrap()
                    .root()
                    .unwrap());
                entries.push(format!("{{\"hash\":\"{hash}\",\"path\":\"{path}\"}}"));
            }
        }
        let message = format!("{{\"contents\":[{}]}}", entries.join(","));
        let signature = sign(message.as_bytes());
        Self { product, message, signature, images, calibrations }
    }

    pub fn picture(&self, env: &Env) -> Picture {
        Picture { product: String::from_str(env, &self.product), key: key_id(env) }
    }

    pub fn receipt(&self, env: &Env) -> RadarReceipt {
        receipt(env, &self.product, self.message.as_bytes(), &self.signature)
    }

    /// The lines that show a parcel, in some steps.
    pub fn evidence(
        &self,
        env: &Env,
        parcel: &Parcel,
        band: Band,
        steps: u32,
    ) -> std::vec::Vec<RadarEvidence> {
        let index = (band == Band::Vv) as usize;
        let (image, scale) = (&self.images[index], &self.calibrations[index]);
        let (outline, blocks) = (Outline::of(image), whole(image));
        let ends = ends(image, outline.chunks).unwrap();
        let ends = ends.into_iter().map(|index| (index, blocks[&index])).collect();
        let tile = parcel.tile.to_string().into_bytes().try_into().unwrap();
        let plan = Plan::new(&outline, &ends, &tile, &parcel.area()).unwrap();
        let (gains, calibration) = gains(scale).unwrap();
        let window = plan.window;
        let height = window.height.div_ceil(steps);
        (0..steps)
            .map(|step| {
                let first_line = window.row + step * height;
                let end = (first_line + height).min(window.row + window.height);
                RadarEvidence {
                    product: String::from_str(env, &self.product),
                    key: key_id(env),
                    origin: match step {
                        0 => RadarOrigin::Signed(self.receipt(env)),
                        _ => RadarOrigin::Recorded,
                    },
                    band,
                    window: Window {
                        row: window.row,
                        column: window.column,
                        height: window.height,
                        width: window.width,
                        point: plan.point,
                    },
                    first_line,
                    lines: end - first_line,
                    image: pieces(env, &plan.pieces(&outline, &blocks, first_line..end).unwrap()),
                    calibration: pieces(env, &calibration),
                    gains,
                }
            })
            .collect()
    }
}

/// The test key, as a reader stores it.
pub fn key(env: &Env, certified: bool) -> Key {
    let (modulus, _) = numbers();
    let modulus = modulus.to_bytes_be();
    let mut r_squared = [0; 256];
    rsa::r_squared(&modulus, &mut r_squared).unwrap();
    Key {
        modulus: Bytes::from_slice(env, &modulus),
        r_squared: Bytes::from_slice(env, &r_squared),
        valid_until: 20_301_231,
        certified,
        active_from: 0,
    }
}

pub fn key_id(env: &Env) -> BytesN<32> {
    env.crypto().sha256(&key(env, true).modulus).to_bytes()
}

/// Modulus and private exponent of a key made for these tests. It protects nothing.
fn numbers() -> (BigUint, BigUint) {
    let mut lines = include_str!("key.txt").lines();
    let mut number = || BigUint::parse_bytes(lines.next().unwrap().as_bytes(), 16).unwrap();
    (number(), number())
}

/// PKCS#1 v1.5 signature.
fn sign(message: &[u8]) -> std::vec::Vec<u8> {
    let (modulus, exponent) = numbers();
    let mut padded = vec![0xff; 256];
    padded[..2].copy_from_slice(&[0, 1]);
    padded[204] = 0;
    let prefix = b"\x30\x31\x30\x0d\x06\x09\x60\x86\x48\x01\x65\x03\x04\x02\x01\x05\x00\x04\x20";
    padded[205..224].copy_from_slice(prefix);
    padded[224..].copy_from_slice(&Sha256::digest(message));
    let signature = BigUint::from_bytes_be(&padded).modpow(&exponent, &modulus).to_bytes_be();
    [vec![0; 256 - signature.len()], signature].concat()
}

/// Gain of a column, as written in the calibration file.
fn gain(column: u32, shift: u32) -> f64 {
    700.0 - 0.25 * (column + shift) as f64
}

fn calibration(shift: u32) -> std::vec::Vec<u8> {
    let columns: std::vec::Vec<u32> = (0..WIDTH).step_by(40).collect();
    let list = |text: &dyn Fn(u32) -> std::string::String| {
        columns.iter().map(|column| text(*column)).collect::<std::vec::Vec<_>>().join(" ")
    };
    let count = columns.len();
    let numbers = list(&|column| column.to_string());
    let gains = list(&|column| {
        let digits = (gain(column, shift) * 10_000.0).round() as u32;
        format!("{}.{:06}e+02", digits / 1_000_000, digits % 1_000_000)
    });
    format!(
        "<calibration>\n<pixel count=\"{count}\">{numbers}</pixel>\n      \
         <sigmaNought count=\"{count}\">{gains}</sigmaNought>\n</calibration>\n"
    )
    .into_bytes()
}

/// A TIFF file as Copernicus writes them: one line after the other, then the table and its lists.
fn image(pass: Pass, level: impl Fn(i64, i64) -> f64) -> std::vec::Vec<u8> {
    let grid = Grid::of(TILE).unwrap();
    // Orbits pass 12 degrees to the west of the poles.
    let side = if pass == Pass::Down { -1.0 } else { 1.0 };
    let (sin, cos) = (-12.0 * side * PI / 180.0).sin_cos();
    let middle = (
        grid.left as f64 + 60.0 * (super::STANDING.0 as f64 + 4.5),
        grid.top as f64 - 60.0 * (super::STANDING.1 as f64 + 4.5),
    );
    let place = |column: f64, row: f64| {
        let along = side * 10.0 * (column - WIDTH as f64 / 2.0);
        let down = side * 10.0 * (row - HEIGHT as f64 / 2.0);
        (middle.0 + cos * along + sin * down, middle.1 - sin * along + cos * down)
    };

    let mut points = vec![];
    for row in (0..HEIGHT).step_by(DOWN as usize) {
        for column in (0..WIDTH).step_by(ACROSS as usize) {
            let (longitude, latitude) = degrees(&grid, place(column as f64, row as f64));
            points.extend([column as f64, row as f64, 0.0, longitude, latitude, 100.0]);
        }
    }
    let fields = 9;
    let lines = 8;
    let table = lines + 2 * WIDTH * HEIGHT;
    let positions = table + 2 + 12 * fields + 4;
    let tie = positions + 4 * HEIGHT;
    let mut file = b"II*\0".to_vec();
    file.extend(table.to_le_bytes());
    for row in 0..HEIGHT {
        for column in 0..WIDTH {
            let (east, north) = place(column as f64 + 0.5, row as f64 + 0.5);
            let pixel = |metres: f64| (metres / 60.0).floor() as i64;
            let level = level(pixel(east - grid.left as f64), pixel(grid.top as f64 - north));
            let value = 10f64.powf(level / 20.0) * gain(column, 0);
            file.extend((value.round() as u16).to_le_bytes());
        }
    }
    file.extend((fields as u16).to_le_bytes());
    for (tag, kind, count, value) in [
        (256u16, 3u16, 1u32, WIDTH),
        (257, 3, 1, HEIGHT),
        (258, 3, 1, 16),
        (259, 3, 1, 1),
        (273, 4, HEIGHT, positions),
        (277, 3, 1, 1),
        (278, 3, 1, 1),
        (339, 3, 1, 1),
        (33_922, 12, points.len() as u32, tie),
    ] {
        file.extend([tag.to_le_bytes(), kind.to_le_bytes()].concat());
        file.extend([count.to_le_bytes(), value.to_le_bytes()].concat());
    }
    file.extend([0; 4]);
    file.extend((0..HEIGHT).flat_map(|row| (lines + 2 * WIDTH * row).to_le_bytes()));
    file.extend(points.iter().flat_map(|number| number.to_le_bytes()));
    file
}

/// Longitude and latitude of a place of the grid, in metres.
fn degrees(grid: &Grid, (east, north): (f64, f64)) -> (f64, f64) {
    const ONE: f64 = (1u64 << 40) as f64;
    // Walks to the place whose projection is the good one.
    let (mut latitude, mut across) = (north / 111_000.0, 0.0);
    for _ in 0..20 {
        let here = project((latitude * ONE) as i128, (across * ONE) as i128);
        latitude += (north - here.north as f64 / 1000.0) / 111_000.0;
        across += (east - here.east as f64 / 1000.0) / (111_000.0 * (latitude * PI / 180.0).cos());
    }
    (grid.meridian as f64 + across, latitude)
}

fn whole(file: &[u8]) -> Blocks<'_> {
    (0..).zip(file.chunks(BLOCK)).collect()
}

fn pieces(env: &Env, pieces: &canopee_prover::radar::Pieces) -> Pieces {
    let spans = pieces.spans.iter().flat_map(|span| [span.start, span.end]);
    let spans: std::vec::Vec<u8> = spans.flat_map(u32::to_be_bytes).collect();
    Pieces {
        chunks: pieces.chunks,
        spans: Bytes::from_slice(env, &spans),
        data: Bytes::from_slice(env, &pieces.data),
        siblings: Bytes::from_slice(env, &pieces.siblings),
    }
}

fn hex(bytes: &[u8]) -> std::string::String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

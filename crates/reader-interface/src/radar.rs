//! How a contract asks Canopée whether the radar still sees a forest.
//!
//! The radar of Sentinel-1 sees through clouds, but a single image says little: we compare three of
//! them with six older ones. Anyone brings the images one by one to the radar reader, in small
//! pieces, and it remembers the level of the echo for each pixel. Then any contract can ask how much
//! the forest changed.

use crate::{Parcel, Picture, ReaderError};
use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env, String, Vec};

/// All that an agreement needs from a reader of radar images. A new contract with this single
/// function can replace it, whatever proofs it asks for.
#[contractclient(name = "RadarClient")]
pub trait Radar {
    /// How much a forest changed on the radar since older images of the same season.
    fn change(env: Env, comparison: Comparison) -> Result<Change, ReaderError>;
}

#[contractclient(name = "RadarReaderClient")]
pub trait RadarReader {
    /// Reads some lines of a radar image, and adds them to those already read. Open to anyone.
    /// Returns how many lines are still missing: at zero, the level of the parcel is known.
    ///
    /// Lines come from the top to the bottom. Lines that someone already brought are ignored, so two
    /// people who work on the same image help each other.
    fn read(env: Env, evidence: RadarEvidence, parcel: Parcel) -> Result<u32, ReaderError>;

    /// How strong the echo of a parcel is, if someone read it here in the last weeks.
    fn level(env: Env, parcel: Parcel, picture: Picture, band: Band) -> Option<Level>;

    /// Whether the receipt of this image was already checked with this key. If so, evidence for it
    /// does not need the receipt.
    fn is_recorded(env: Env, product: String, key: BytesN<32>) -> bool;

    /// The contract that knows the keys of Copernicus.
    fn keys(env: Env) -> Address;
}

/// How the wave was received: sent vertical, it comes back horizontal from leaves and branches (VH),
/// or vertical (VV).
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Band {
    Vh,
    Vv,
}

/// Some lines of a radar image, and what proves them.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RadarEvidence {
    /// Name of the image, for example
    /// `S1D_IW_GRDH_1SDV_20260816T094836_20260816T094901_004149_007973_29A6`.
    pub product: String,
    /// Identifier of the key that signed the receipt.
    pub key: BytesN<32>,
    pub origin: RadarOrigin,
    pub band: Band,
    /// The part of the image that shows the parcel.
    pub window: Window,
    /// Lines of the image that are given here: the first one, and how many.
    pub first_line: u32,
    pub lines: u32,
    /// Pieces of the image: its table, its tie points, and these lines.
    pub image: Pieces,
    /// Pieces of the calibration file: one list of columns and the gains that follow it.
    pub calibration: Pieces,
    /// Position of this list in the calibration file.
    pub gains: u32,
}

/// Where the hashes of the files come from.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[allow(clippy::large_enum_variant)] // Boxes do not exist in contract types.
pub enum RadarOrigin {
    /// From this receipt. Needed the first time that an image is used.
    Signed(RadarReceipt),
    /// From the storage of the reader, which already checked the receipt: this costs less.
    Recorded,
}

/// Text signed by the Copernicus Traceability Service.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RadarReceipt {
    pub message: Bytes,
    pub signature: Bytes,
    /// Where the message lists the image and the calibration file of VH, then those of VV.
    pub entries: Vec<u32>,
}

/// A rectangle of an image, in its own lines and columns of 10 m.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Window {
    pub row: u32,
    pub column: u32,
    pub height: u32,
    pub width: u32,
    /// Number of the tie point at the top left of the first pixel.
    pub point: u32,
}

/// Some 1 KiB pieces of a file, and the BLAKE3 hashes that link them to the hash of the file.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pieces {
    /// Number of pieces of the whole file.
    pub chunks: u32,
    /// Which pieces are given: pairs of 32-bit big-endian numbers, first piece and end.
    pub spans: Bytes,
    /// The pieces, one after the other.
    pub data: Bytes,
    /// Hashes of the branches that were left out, from left to right.
    pub siblings: Bytes,
}

/// How strong the echo of a parcel is in one image.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Level {
    /// Day of the image, as the number `yyyymmdd`.
    pub acquired_on: u32,
    /// Whether a certificate proved the key of the image.
    pub certified: bool,
    /// From where the satellite saw the parcel: see `canopee_core::radar::level::same_view`.
    pub view: u32,
    /// Hundredths of a decibel, as signed 16-bit big-endian numbers, row by row. The lowest number
    /// stands for a pixel that the image does not show entirely.
    pub levels: Bytes,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Comparison {
    pub parcel: Parcel,
    /// Pixels to compare: one bit per pixel, row by row, highest bit first.
    pub forest: Bytes,
    /// Three images, from the oldest to the newest: 20 days apart at least, 100 in all at most.
    pub passes: Vec<Picture>,
    /// Six images, from the oldest to the newest: two from each of three years, at most 45 days from
    /// the date of the second pass.
    pub references: Vec<Picture>,
}

/// How much a forest changed on the radar.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    /// Days of the newest reference, of the first pass and of the last one, as numbers `yyyymmdd`.
    pub reference: u32,
    pub first: u32,
    pub last: u32,
    /// Keys that signed some of these images, and that no certificate proves.
    pub unproved: Vec<BytesN<32>>,
    /// Mean square of the change of the pixels, both bands added, in hundredths of square decibels.
    /// Up to 80, the forest still stands: see `docs/measurements.md`.
    pub amount: u32,
}

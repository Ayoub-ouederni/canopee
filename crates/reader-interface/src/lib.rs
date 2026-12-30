//! How a contract asks Canopée what a satellite saw.
//!
//! ```ignore
//! // Anyone brings the proof to the reader, which remembers what the picture shows...
//! ReaderClient::new(&env, &reader).read(&evidence, &parcel);
//! // ... and any contract can ask for it afterwards.
//! let seen = PhotosClient::new(&env, &reader).seen(&vec![&env, parcel], &vec![&env, picture]);
//! ```
//!
//! The answer comes from the original Sentinel-2 file, checked against the signature of Copernicus.
//! Whoever brings the evidence cannot influence the answer.
#![no_std]

pub mod radar;

use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contractclient, contracterror, contracttype, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

/// All that an agreement needs from a reader of photos. If Copernicus changes its files one day, a
/// new contract with this single function can replace the reader, whatever proofs it asks for.
#[contractclient(name = "PhotosClient")]
pub trait Photos {
    /// What some pictures show of some parcels, if someone read them here in the last days: every
    /// picture of the first parcel, then every picture of the second one...
    fn seen(env: Env, land: Vec<Parcel>, pictures: Vec<Picture>) -> Vec<Option<Observation>>;
}

#[contractclient(name = "ReaderClient")]
pub trait Reader {
    /// Reads a parcel in a signed picture and remembers the answer for some days. Open to anyone.
    fn read(env: Env, evidence: Evidence, parcel: Parcel) -> Result<Observation, ReaderError>;

    /// Returns the raw pixel values. Meant for simulation: the result costs nothing to read.
    fn pixels(env: Env, evidence: Evidence, parcel: Parcel) -> Result<Pixels, ReaderError>;

    /// Accepts a new signing key of Copernicus, proved by its web certificate. Open to anyone.
    /// Returns the identifier of the key: the SHA-256 of its modulus.
    ///
    /// The certificate comes from one of the two pinned authorities, or from the authority of an
    /// `intermediate` certificate that one of them signed.
    fn add_certificate(
        env: Env,
        certificate: Bytes,
        intermediate: Option<Bytes>,
    ) -> Result<BytesN<32>, ReaderError>;

    /// Announces a key without certificate. Only for the administrator, in case Copernicus changes
    /// its certificate authority. The key works after a public delay.
    fn propose_key(env: Env, modulus: Bytes, valid_until: u32) -> Result<BytesN<32>, ReaderError>;

    /// Withdraws a proposed key before it becomes active. Only for the administrator.
    fn cancel_key(env: Env, id: BytesN<32>) -> Result<(), ReaderError>;

    fn key(env: Env, id: BytesN<32>) -> Option<Key>;

    /// Whether the receipt of this image was already checked with this key. If so, evidence for it
    /// does not need the receipt.
    fn is_recorded(env: Env, product: String, key: BytesN<32>) -> bool;

    fn config(env: Env) -> Config;
}

/// A rectangle of 60 m pixels in a Sentinel-2 tile.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Parcel {
    /// Tile of the military grid, for example `20LKP`.
    pub tile: Symbol,
    /// Pixels from the west edge of the tile.
    pub column: u32,
    /// Pixels from the north edge of the tile.
    pub row: u32,
    pub width: u32,
    pub height: u32,
}

impl Parcel {
    /// The same rectangle, for the image decoder.
    pub fn area(&self) -> canopee_core::parcel::Parcel {
        canopee_core::parcel::Parcel {
            column: self.column,
            row: self.row,
            width: self.width,
            height: self.height,
        }
    }

    /// The five letters of the name of the tile. The SDK only gives them inside of a serialised
    /// value: a type and a length of 4 bytes each, then the letters.
    pub fn letters(&self, env: &Env) -> Option<[u8; 5]> {
        let text = self.tile.clone().to_xdr(env);
        let mut start = [0; 13];
        if text.len() < start.len() as u32 {
            return None;
        }
        text.slice(..start.len() as u32).copy_into_slice(&mut start);
        match start {
            [_, _, _, _, 0, 0, 0, 5, letters @ ..] => Some(letters),
            _ => None,
        }
    }
}

/// A satellite picture, by its name and by the key that signed it.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Picture {
    pub product: String,
    pub key: BytesN<32>,
}

/// Everything that proves what one image shows.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Evidence {
    /// Name of the image, for example
    /// `S2B_MSIL2A_20240716T143749_N0510_R096_T20LKP_20240716T184539`.
    pub product: String,
    /// Identifier of the key that signed the receipt.
    pub key: BytesN<32>,
    pub origin: Origin,
    /// Pieces of the scene classification, at 20 m.
    pub classes: ImagePart,
    /// Pieces of band 8A, near infrared, at 60 m.
    pub near: ImagePart,
    /// Pieces of band 12, short-wave infrared, at 60 m.
    pub short: ImagePart,
}

/// Where the hashes of the three files come from.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[allow(clippy::large_enum_variant)] // Boxes do not exist in contract types.
pub enum Origin {
    /// From this receipt. Needed the first time that an image is used.
    Signed(Receipt),
    /// From the storage of the reader, which already checked the receipt: this costs less.
    Recorded,
}

/// Text signed by the Copernicus Traceability Service.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub message: Bytes,
    pub signature: Bytes,
    /// Where the message lists the classification, band 8A and band 12.
    pub entries: Vec<u32>,
}

/// Some 1 KiB pieces of a file, and the BLAKE3 hashes that link them to the hash of the file.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImagePart {
    /// Number of pieces of the whole file.
    pub chunks: u32,
    /// Which pieces are given: pairs of 32-bit big-endian numbers, first piece and end.
    pub spans: Bytes,
    /// The pieces, one after the other.
    pub data: Bytes,
    /// Hashes of the branches that were left out, from left to right.
    pub siblings: Bytes,
    /// Position of the image header in the file.
    pub header: u32,
    /// Positions of the image tiles that the parcel touches, row by row.
    pub tiles: Vec<u32>,
}

/// What one image shows of a parcel.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Observation {
    /// Day of the picture, as the number `yyyymmdd`.
    pub acquired_on: u32,
    /// Whether a certificate proved the key of the picture. Otherwise the administrator added it.
    pub certified: bool,
    /// One byte per pixel, row by row: from 0, bare ground, to 200, dense leaves. 255 is a pixel
    /// that clouds or their shadows hide. See `canopee_core::rule::index`.
    pub index: Bytes,
}

/// Raw values, row by row.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pixels {
    /// One byte per 20 m pixel: nine for each pixel of the parcel.
    pub classes: Bytes,
    /// 16-bit big-endian numbers.
    pub near: Bytes,
    /// 16-bit big-endian numbers.
    pub short: Bytes,
}

/// A key that signs receipts.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Key {
    pub modulus: Bytes,
    /// Constant computed once to make signature checks cheaper.
    pub r_squared: Bytes,
    /// Images taken after this day (`yyyymmdd`) are refused, so an old stolen key is of no use.
    pub valid_until: u32,
    /// Proved by a certificate of a pinned authority, or else added by the administrator.
    pub certified: bool,
    /// Unix time from which the key can be used.
    pub active_from: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    /// Can only propose keys, after a public delay.
    pub admin: Address,
    /// Seconds between the announcement of a key without certificate and its first use.
    pub key_delay: u64,
}

/// Why the reader refused. Codes 1 to 49 are reserved for this contract.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum ReaderError {
    /// The receipt is not the text that Copernicus signed.
    ReceiptModified = 1,
    /// The receipt does not list the expected file at the given position.
    WrongFile = 2,
    /// The image was made by a processing version whose values are not understood.
    UnsupportedProcessing = 3,
    /// The pieces of the image do not match the hash in the receipt.
    ImageModified = 4,
    /// The list of pieces is inconsistent.
    MalformedProof = 5,
    /// A piece of the image that covers the parcel was left out.
    MissingPiece = 6,
    /// The image is not compressed the way Sentinel-2 files are.
    UnsupportedImage = 7,
    /// The given position is not the image tile that contains the parcel.
    WrongImageTile = 8,
    /// The parcel is empty, too large, or outside the image.
    InvalidParcel = 9,
    /// The image does not show the parcel, or not entirely.
    ParcelElsewhere = 10,
    /// This image was never recorded: its receipt is needed.
    ReceiptNeeded = 11,
    /// The parcel crosses the edge of a tile of the infrared images. Move it by a few pixels.
    ParcelOnEdge = 12,

    /// The certificate cannot be read, or it was modified.
    InvalidCertificate = 20,
    /// The certificate was not issued by a pinned authority, nor by one that it vouches for.
    UnknownAuthority = 21,
    /// The authority is too old to accept new certificates.
    AuthorityExpired = 22,
    /// The certificate belongs to another web domain.
    WrongDomain = 23,

    /// The key is not an RSA key of 2048 or 4096 bits.
    UnsupportedKey = 30,
    /// No such key.
    UnknownKey = 31,
    /// The public delay of the key is not over.
    KeyNotActive = 32,
    /// The image was taken after the key expired.
    KeyExpired = 33,
    /// The key is already known.
    KeyExists = 34,
    /// The key can no longer be withdrawn.
    KeyActive = 35,

    /// Lines above these ones are missing.
    LinesMissing = 40,
    /// Nobody read this radar image for this parcel in the last weeks. Bring it to the reader first.
    LevelMissing = 41,
    /// These radar images cannot be compared: see `radar::Comparison` for the days.
    NotComparable = 42,
    /// The satellite did not see the parcel from the same place in all these images.
    DifferentView = 43,
    /// The images show less than 90 % of the forest.
    TooFewPixels = 44,
}

impl From<canopee_core::Error> for ReaderError {
    fn from(error: canopee_core::Error) -> Self {
        use canopee_core::Error;
        match error {
            Error::ReceiptModified => Self::ReceiptModified,
            Error::WrongFile => Self::WrongFile,
            Error::UnsupportedProcessing => Self::UnsupportedProcessing,
            Error::ImageModified => Self::ImageModified,
            Error::MalformedProof => Self::MalformedProof,
            Error::MissingPiece => Self::MissingPiece,
            Error::UnsupportedImage => Self::UnsupportedImage,
            Error::WrongImageTile => Self::WrongImageTile,
            Error::InvalidParcel => Self::InvalidParcel,
            Error::ParcelOnEdge => Self::ParcelOnEdge,
            Error::InvalidCertificate => Self::InvalidCertificate,
            Error::UnknownAuthority => Self::UnknownAuthority,
            Error::WrongDomain => Self::WrongDomain,
            Error::ParcelElsewhere => Self::ParcelElsewhere,
            Error::UnsupportedKey => Self::UnsupportedKey,
        }
    }
}

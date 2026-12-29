//! From the evidence to the level of each pixel.

use crate::{level_entry, Storage, DAY, MEMORY_DAYS};
use alloc::vec::Vec;
use canopee_core::blake3::{Proof, Span, VerifiedFile};
use canopee_core::radar::calibration;
use canopee_core::radar::ground::Grid;
use canopee_core::radar::level::{self, Scene, Sums};
use canopee_core::radar::product::{self, File, Product, PRODUCT_LENGTH};
use canopee_core::radar::tiff::Image;
use canopee_core::{rsa, Error};
use canopee_reader_interface::radar::{
    self, Band, Level, Pieces, RadarEvidence, RadarOrigin, RadarReceipt,
};
use canopee_reader_interface::{Parcel, Picture, ReaderClient, ReaderError};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contractevent, contracttype, Address, Bytes, BytesN, Env, String, Symbol};

/// An image whose receipt was checked.
#[contractevent]
pub struct ImageRecorded {
    #[topic]
    pub key: BytesN<32>,
    pub product: String,
}

/// The level of a parcel is known in one band of one image.
#[contractevent]
pub struct LevelKnown {
    #[topic]
    pub tile: Symbol,
    pub parcel: Parcel,
    pub picture: Picture,
    pub band: Band,
}

/// BLAKE3 hashes of the files of an image, as Copernicus signed them.
#[contracttype]
struct Files {
    vh: BandFiles,
    vv: BandFiles,
    certified: bool,
}

#[contracttype]
struct BandFiles {
    image: BytesN<32>,
    calibration: BytesN<32>,
}

/// Lines added up so far.
#[contracttype]
struct Progress {
    /// Next line of the image.
    next: u32,
    /// For each pixel, a sum of 8 bytes and a count of 4 bytes, big-endian.
    pixels: Bytes,
    columns: u64,
    eastward: bool,
}

/// Bytes of a pixel in [`Progress`].
const PIXEL: usize = 12;

/// Returns how many lines are still missing.
pub fn read(env: &Env, evidence: RadarEvidence, parcel: &Parcel) -> Result<u32, ReaderError> {
    let area = parcel.area();
    area.check()?;
    let mut name = [0; PRODUCT_LENGTH];
    if evidence.product.len() as usize != PRODUCT_LENGTH {
        return Err(ReaderError::WrongFile);
    }
    evidence.product.copy_into_slice(&mut name);
    let product = Product::parse(&name)?;
    let grid = Grid::of(&letters(env, &parcel.tile)?)?;
    let files = files(env, &evidence, &product)?;

    let picture = Picture { product: evidence.product.clone(), key: evidence.key.clone() };
    let done = level_entry(env, parcel, &picture, evidence.band);
    let temporary = env.storage().temporary();
    if temporary.has(&done) {
        return Ok(0);
    }
    let of_band = match evidence.band {
        Band::Vh => files.vh,
        Band::Vv => files.vv,
    };
    let opened = Opened::new(&evidence.image)?;
    let file = opened.check(&of_band.image)?;
    let image = Image::open(&file)?;
    let radar::Window { row, column, height, width, point } = evidence.window;
    let window = level::Window { row, column, height, width };
    let scene = Scene { image: &image, grid, parcel: area, window, point };

    let name =
        (parcel.clone(), picture.clone(), evidence.band, evidence.window.clone()).to_xdr(env);
    let entry = Storage::Sums(env.crypto().sha256(&name).to_bytes());
    let known: Option<Progress> = temporary.get(&entry);
    let (mut sums, next) = match known {
        Some(progress) => restore(&progress),
        None => {
            scene.check()?;
            (Sums::new(&area), row)
        }
    };
    let end = row + height;
    let stop = evidence.first_line.saturating_add(evidence.lines).min(end);
    if evidence.first_line > next {
        return Err(ReaderError::LinesMissing);
    }
    if stop <= next {
        return Ok(end - next);
    }
    let opened = Opened::new(&evidence.calibration)?;
    let gains = opened.check(&of_band.calibration)?;
    let columns = column..column + width;
    let factors = calibration::factors(&gains, evidence.gains as usize, columns)?;
    sums.add(&scene, next..stop, &factors)?;

    if stop < end {
        temporary.set(&entry, &save(env, &sums, stop));
        temporary.extend_ttl(&entry, 2 * DAY, 2 * DAY);
        return Ok(end - stop);
    }
    let levels: Vec<u8> = sums.levels().flat_map(i16::to_be_bytes).collect();
    let level = Level {
        acquired_on: product.acquired_on(),
        certified: files.certified,
        view: sums.view(),
        levels: Bytes::from_slice(env, &levels),
    };
    temporary.set(&done, &level);
    temporary.extend_ttl(&done, MEMORY_DAYS * DAY, MEMORY_DAYS * DAY);
    temporary.remove(&entry);
    let (tile, parcel, band) = (parcel.tile.clone(), parcel.clone(), evidence.band);
    LevelKnown { tile, parcel, picture, band }.publish(env);
    Ok(0)
}

/// The five letters of the name of a tile. The SDK only gives them inside of a serialised value:
/// a type and a length of 4 bytes each, then the letters.
fn letters(env: &Env, tile: &Symbol) -> Result<[u8; 5], ReaderError> {
    let text = tile.to_xdr(env).to_alloc_vec();
    match text.get(7..13) {
        Some([5, letters @ ..]) => letters.try_into().map_err(|_| ReaderError::ParcelElsewhere),
        _ => Err(ReaderError::ParcelElsewhere),
    }
}

fn save(env: &Env, sums: &Sums, next: u32) -> Progress {
    let mut pixels = Vec::with_capacity(PIXEL * sums.total.len());
    for (total, count) in sums.total.iter().zip(&sums.count) {
        pixels.extend(total.to_be_bytes());
        pixels.extend(count.to_be_bytes());
    }
    let pixels = Bytes::from_slice(env, &pixels);
    Progress { next, pixels, columns: sums.columns, eastward: sums.eastward }
}

fn restore(progress: &Progress) -> (Sums, u32) {
    let pixels = progress.pixels.to_alloc_vec();
    let mut sums =
        Sums { columns: progress.columns, eastward: progress.eastward, ..Sums::default() };
    for pixel in pixels.as_chunks::<PIXEL>().0 {
        let [a, b, c, d, e, f, g, h, i, j, k, l] = *pixel;
        sums.total.push(u64::from_be_bytes([a, b, c, d, e, f, g, h]));
        sums.count.push(u32::from_be_bytes([i, j, k, l]));
    }
    (sums, progress.next)
}

/// Hashes of the files of an image: from its receipt, or from an earlier check of that receipt.
fn files(env: &Env, evidence: &RadarEvidence, product: &Product) -> Result<Files, ReaderError> {
    let persistent = env.storage().persistent();
    let entry = Storage::Image(evidence.product.clone(), evidence.key.clone());
    let known: Option<Files> = persistent.get(&entry);
    let files = match &evidence.origin {
        RadarOrigin::Recorded => known.ok_or(ReaderError::ReceiptNeeded)?,
        // A receipt is always checked, even when the image is known: evidence is all true or refused.
        RadarOrigin::Signed(receipt) => {
            let files = check_receipt(env, receipt, product, &evidence.key)?;
            if known.is_none() {
                persistent.set(&entry, &files);
                let (key, product) = (evidence.key.clone(), evidence.product.clone());
                ImageRecorded { key, product }.publish(env);
            }
            files
        }
    };
    let longest = env.storage().max_ttl();
    persistent.extend_ttl(&entry, longest / 2, longest);
    Ok(files)
}

fn check_receipt(
    env: &Env,
    receipt: &RadarReceipt,
    product: &Product,
    key: &BytesN<32>,
) -> Result<Files, ReaderError> {
    let keys: Address = env.storage().instance().get(&Storage::Keys).unwrap();
    let key = ReaderClient::new(env, &keys).key(key).ok_or(ReaderError::UnknownKey)?;
    if key.active_from > env.ledger().timestamp() {
        return Err(ReaderError::KeyNotActive);
    }
    if product.acquired_on() > key.valid_until {
        return Err(ReaderError::KeyExpired);
    }
    let digest = env.crypto().sha256(&receipt.message).to_array();
    let (modulus, r_squared) = (key.modulus.to_alloc_vec(), key.r_squared.to_alloc_vec());
    rsa::verify(&modulus, &r_squared, &receipt.signature.to_alloc_vec(), &digest)?;

    let message = receipt.message.to_alloc_vec();
    let mut entries = receipt.entries.iter();
    let mut hash = |band, file| {
        let at = entries.next().ok_or(Error::WrongFile)? as usize;
        let hash = product::file_hash(&message, at, product, band, file)?;
        Ok::<_, Error>(BytesN::from_array(env, &hash))
    };
    let mut both = |band| {
        let image = hash(band, File::Measurement)?;
        Ok::<_, Error>(BandFiles { image, calibration: hash(band, File::Calibration)? })
    };
    let (vh, vv) = (both(product::Band::Vh)?, both(product::Band::Vv)?);
    Ok(Files { vh, vv, certified: key.certified })
}

/// Pieces of a file, in the memory of the contract.
struct Opened {
    chunks: u32,
    spans: Vec<Span>,
    data: Vec<u8>,
    siblings: Vec<u8>,
}

impl Opened {
    fn new(pieces: &Pieces) -> Result<Self, Error> {
        Ok(Self {
            chunks: pieces.chunks,
            spans: Span::list(&pieces.spans.to_alloc_vec())?,
            data: pieces.data.to_alloc_vec(),
            siblings: pieces.siblings.to_alloc_vec(),
        })
    }

    fn check(&self, hash: &BytesN<32>) -> Result<VerifiedFile<'_>, Error> {
        let Self { chunks, spans, data, siblings } = self;
        VerifiedFile::new(Proof { chunks: *chunks, spans, data, siblings }, &hash.to_array())
    }
}

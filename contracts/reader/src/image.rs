//! From the evidence to the pixel values.

use crate::{keep_entry_alive, keys, Storage};
use alloc::vec::Vec;
use canopee_core::blake3::{Proof, Span, VerifiedFile};
use canopee_core::jp2::{decode, Positions};
use canopee_core::receipt::{self, File, Product, PRODUCT_LENGTH};
use canopee_core::{rsa, Error};
use canopee_reader_interface::{Evidence, ImagePart, Key, Origin, Parcel, ReaderError, Receipt};
use soroban_sdk::{contractevent, contracttype, BytesN, Env, String, Symbol};

/// An image whose receipt was checked.
#[contractevent]
pub struct ImageRecorded {
    #[topic]
    pub key: BytesN<32>,
    pub product: String,
}

/// BLAKE3 hashes of the three files of an image, as Copernicus signed them.
#[contracttype]
struct Files {
    classes: BytesN<32>,
    near: BytesN<32>,
    short: BytesN<32>,
}

/// Pixel values of a parcel in one image.
pub struct Scene {
    pub acquired_on: u32,
    pub certified: bool,
    pub classes: Vec<i32>,
    pub near: Vec<i32>,
    pub short: Vec<i32>,
}

impl Scene {
    pub fn read(env: &Env, evidence: &Evidence, parcel: &Parcel) -> Result<Self, ReaderError> {
        parcel.area().check()?;
        let mut name = [0; PRODUCT_LENGTH];
        if evidence.product.len() as usize != PRODUCT_LENGTH {
            return Err(ReaderError::WrongFile);
        }
        evidence.product.copy_into_slice(&mut name);
        let product = Product::parse(&name)?;
        let tile = product.tile();
        let tile = core::str::from_utf8(&tile).map_err(|_| ReaderError::WrongFile)?;
        if parcel.tile != Symbol::new(env, tile) {
            return Err(ReaderError::ParcelElsewhere);
        }

        let key = keys::active(env, &evidence.key)?;
        let files = files(env, evidence, &product, &key)?;
        let read = |file, part, hash| read_file(file, part, hash, parcel);
        Ok(Self {
            acquired_on: product.acquired_on(),
            certified: key.certified,
            classes: read(File::Classes, &evidence.classes, &files.classes)?,
            near: read(File::NearInfrared, &evidence.near, &files.near)?,
            short: read(File::ShortWaveInfrared, &evidence.short, &files.short)?,
        })
    }
}

/// Hashes of the files of an image: from its receipt, or from an earlier check of that receipt.
fn files(
    env: &Env,
    evidence: &Evidence,
    product: &Product,
    key: &Key,
) -> Result<Files, ReaderError> {
    // The key is part of the entry. A key that the administrator added can therefore never replace
    // what a certified key signed.
    let entry = Storage::Image(evidence.product.clone(), evidence.key.clone());
    let known: Option<Files> = env.storage().persistent().get(&entry);
    let files = match &evidence.origin {
        Origin::Recorded => known.ok_or(ReaderError::ReceiptNeeded)?,
        // A receipt is always checked, even when the image is known: evidence is all true or refused.
        Origin::Signed(receipt) => {
            if product.acquired_on() > key.valid_until {
                return Err(ReaderError::KeyExpired);
            }
            let files = check_receipt(env, receipt, product, key)?;
            if known.is_none() {
                env.storage().persistent().set(&entry, &files);
                let (key, product) = (evidence.key.clone(), evidence.product.clone());
                ImageRecorded { key, product }.publish(env);
            }
            files
        }
    };
    keep_entry_alive(env, &entry);
    Ok(files)
}

fn check_receipt(
    env: &Env,
    receipt: &Receipt,
    product: &Product,
    key: &Key,
) -> Result<Files, ReaderError> {
    let digest = env.crypto().sha256(&receipt.message).to_array();
    let (modulus, r_squared) = (key.modulus.to_alloc_vec(), key.r_squared.to_alloc_vec());
    rsa::verify(&modulus, &r_squared, &receipt.signature.to_alloc_vec(), &digest)?;

    let message = receipt.message.to_alloc_vec();
    let hash = |index: u32, file| {
        let at = receipt.entries.get(index).ok_or(Error::WrongFile)? as usize;
        let hash = receipt::file_hash(&message, at, product, file)?;
        Ok::<_, Error>(BytesN::from_array(env, &hash))
    };
    Ok(Files {
        classes: hash(0, File::Classes)?,
        near: hash(1, File::NearInfrared)?,
        short: hash(2, File::ShortWaveInfrared)?,
    })
}

fn read_file(
    file: File,
    part: &ImagePart,
    hash: &BytesN<32>,
    parcel: &Parcel,
) -> Result<Vec<i32>, ReaderError> {
    let spans = part.spans.to_alloc_vec();
    let (numbers, rest) = spans.as_chunks();
    let (pairs, odd) = numbers.as_chunks::<2>();
    if !rest.is_empty() || !odd.is_empty() {
        return Err(ReaderError::MalformedProof);
    }
    let span = |pair: &[[u8; 4]; 2]| {
        let [start, end] = pair.map(u32::from_be_bytes);
        Span { start, end }
    };
    let spans: Vec<Span> = pairs.iter().map(span).collect();
    let (data, siblings) = (part.data.to_alloc_vec(), part.siblings.to_alloc_vec());
    let proof = Proof { chunks: part.chunks, spans: &spans, data: &data, siblings: &siblings };
    let checked = VerifiedFile::new(proof, &hash.to_array())?;
    let tiles: Vec<u32> = part.tiles.iter().collect();
    let positions = Positions { header: part.header, tiles: &tiles };
    let kind = file.kind();
    Ok(decode(&checked, kind, positions, parcel.area().window(kind))?)
}

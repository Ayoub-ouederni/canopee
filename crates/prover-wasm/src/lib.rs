//! The proof maker, for browsers and Node.
//!
//! JavaScript writes a message in memory, calls [`run`] and reads the answer. A message is a list
//! of buffers, each after its length. An answer is a status, a length and the result. All numbers
//! are 32-bit little-endian. See `sdk/prover.js` for the other side.
#![allow(unsafe_code)] // Only for the two functions that exchange memory with JavaScript.

use canopee_core::jp2::format::Kind;
use canopee_core::parcel::Parcel;
use canopee_core::x509::Certificate;
use canopee_core::{rule, Error, Result};
use canopee_prover::Pack;

/// Reserves `length` bytes for a message. [`run`] frees them.
#[no_mangle]
pub extern "C" fn reserve(length: usize) -> *mut u8 {
    Box::leak(vec![0u8; length].into_boxed_slice()).as_mut_ptr()
}

/// Runs an operation. The answer stays in memory until [`release`].
///
/// # Safety
/// `message` and `length` must come from [`reserve`], and may only be used once.
#[no_mangle]
pub unsafe extern "C" fn run(operation: u32, message: *mut u8, length: usize) -> *mut u8 {
    // SAFETY: the caller promises that this is the buffer that `reserve` leaked.
    let message = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(message, length)) };
    let (status, result) = match answer(operation, &message) {
        Ok(result) => (0, result),
        Err(error) => (1, format!("{error:?}").into_bytes()),
    };
    let mut out = Vec::with_capacity(8 + result.len());
    out.extend(u32::to_le_bytes(status));
    out.extend((result.len() as u32).to_le_bytes());
    out.extend(result);
    Box::leak(out.into_boxed_slice()).as_mut_ptr()
}

/// Frees an answer of `length` bytes, its first 8 included.
///
/// # Safety
/// `answer` must come from [`run`], with its real length, and may only be used once.
#[no_mangle]
pub unsafe extern "C" fn release(answer: *mut u8, length: usize) {
    // SAFETY: the caller promises that this is the buffer that `run` leaked.
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(answer, length)) });
}

fn answer(operation: u32, message: &[u8]) -> Result<Vec<u8>> {
    let mut input = Input(message);
    match operation {
        // Cuts a complete file into a pack for some parcels.
        0 => {
            let kind = input.kind()?;
            let file = input.bytes()?;
            cut(&Pack::whole(kind, file)?, &input.parcels()?).map(|pack| pack.to_bytes())
        }
        // Cuts a pack into a smaller one.
        1 => {
            let pack = Pack::from_bytes(input.bytes()?)?;
            cut(&pack, &input.parcels()?).map(|pack| pack.to_bytes())
        }
        // Hash of the file that a pack comes from.
        2 => Pack::from_bytes(input.bytes()?)?.root().map(|hash| hash.to_vec()),
        // Positions of the tiles that a parcel touches.
        3 => {
            let pack = Pack::from_bytes(input.bytes()?)?;
            let window = input.parcel()?.window(pack.kind);
            Ok(pack.tiles_of(&window)?.iter().flat_map(|tile| tile.to_le_bytes()).collect())
        }
        // What the contract will see: for each pixel, whether it is clear, whether it is forest,
        // and its two infrared values.
        4 => {
            let packs = [input.bytes()?, input.bytes()?, input.bytes()?];
            look(packs, input.parcel()?)
        }
        // Hash of a complete file.
        5 => {
            let kind = input.kind()?;
            Pack::whole(kind, input.bytes()?)?.root().map(|hash| hash.to_vec())
        }
        // Whether the contract accepts to read a parcel. An error says why not.
        6 => input.parcel()?.check().map(|()| vec![]),
        // RSA modulus of a certificate.
        7 => Certificate::parse(input.bytes()?).map(|found| found.modulus.to_vec()),
        // The classification that comes with an image: nine classes for each pixel of a parcel.
        8 => {
            let pack = Pack::from_bytes(input.bytes()?)?;
            let classes = pack.pixels(input.parcel()?.window(pack.kind))?;
            Ok(classes.iter().map(|class| *class as u8).collect())
        }
        _ => Err(Error::MalformedProof),
    }
}

fn cut(pack: &Pack, parcels: &[Parcel]) -> Result<Pack> {
    let windows: Vec<_> = parcels.iter().map(|parcel| parcel.window(pack.kind)).collect();
    pack.keep(&windows)
}

fn look(packs: [&[u8]; 3], parcel: Parcel) -> Result<Vec<u8>> {
    let read = |bytes: &[u8]| {
        let pack = Pack::from_bytes(bytes)?;
        pack.pixels(parcel.window(pack.kind))
    };
    let (classes, near, short) = (read(packs[0])?, read(packs[1])?, read(packs[2])?);
    if classes.len() != 9 * near.len() || short.len() != near.len() {
        return Err(Error::WrongFile);
    }
    let mut out = vec![];
    for (index, (near, short)) in (0..).zip(near.iter().zip(&short)) {
        let (column, row) = (index % parcel.width, index / parcel.width);
        let clear = rule::is_clear_pixel(&classes, parcel.width, column, row);
        let values = [clear as i32, rule::is_forest(*near, *short) as i32, *near, *short];
        out.extend(values.iter().flat_map(|value| value.to_le_bytes()));
    }
    Ok(out)
}

struct Input<'a>(&'a [u8]);

impl<'a> Input<'a> {
    fn bytes(&mut self) -> Result<&'a [u8]> {
        let (length, rest) = self.0.split_first_chunk::<4>().ok_or(Error::MalformedProof)?;
        let length = u32::from_le_bytes(*length) as usize;
        let (bytes, rest) = rest.split_at_checked(length).ok_or(Error::MalformedProof)?;
        self.0 = rest;
        Ok(bytes)
    }

    fn numbers(&mut self) -> Result<Vec<u32>> {
        let numbers = self.bytes()?.as_chunks().0;
        Ok(numbers.iter().map(|number| u32::from_le_bytes(*number)).collect())
    }

    fn kind(&mut self) -> Result<Kind> {
        Ok(if self.numbers()? == [1] { Kind::Classes } else { Kind::Infrared })
    }

    /// Parcels of any size: the web page also asks for the whole demo area at once.
    fn parcels(&mut self) -> Result<Vec<Parcel>> {
        let numbers = self.numbers()?;
        let parcel =
            |&[column, row, width, height]: &[u32; 4]| Parcel { column, row, width, height };
        Ok(numbers.as_chunks().0.iter().map(parcel).collect())
    }

    fn parcel(&mut self) -> Result<Parcel> {
        self.parcels()?.first().copied().ok_or(Error::InvalidParcel)
    }
}

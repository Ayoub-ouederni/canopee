//! The proof maker, for browsers and Node.
//!
//! JavaScript writes a message in memory, calls [`run`] and reads the answer. A message is a list
//! of buffers, each after its length. An answer is a status, a length and the result. All numbers
//! are 32-bit little-endian. See `sdk/prover.js` for the other side.
#![allow(unsafe_code)] // Only for the two functions that exchange memory with JavaScript.

use canopee_core::blake3::{to_bytes, VerifiedFile};
use canopee_core::jp2::format::Kind;
use canopee_core::parcel::Parcel;
use canopee_core::radar::change::{self, PASSES, REFERENCES};
use canopee_core::radar::ground::Grid;
use canopee_core::radar::level::{Scene, Sums, Window};
use canopee_core::radar::{calibration, product::Band, tiff::Image};
use canopee_core::x509::Certificate;
use canopee_core::{rule, Error, Result};
use canopee_prover::radar::{self, Blocks, Outline, Pieces, Plan};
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
        // What the contract will see: for each pixel, whether it is clear, its index and its two
        // infrared values.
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
        // Radar: hash of a block of a large file, from its position.
        9 => {
            let index = input.number()?;
            Ok(to_bytes(&radar::hash_block(input.bytes()?, index)).to_vec())
        }
        // Radar: blocks that the next operations need, from the first one and the number of chunks.
        10 => {
            let chunks = input.number()?;
            radar::ends(input.bytes()?, chunks).map(to_message)
        }
        // Radar: the window that shows a parcel, its tie point, and the blocks that hold it.
        11 => {
            let (outline, ends) = (input.outline()?, input.blocks()?);
            let (_, plan) = input.plan(&outline, &ends)?;
            let Window { row, column, height, width } = plan.window;
            let blocks = plan.blocks_of(row..row + height);
            Ok(to_message([row, column, height, width, plan.point, blocks.start, blocks.end]))
        }
        // Radar: the pieces that prove some lines.
        12 => {
            let (outline, blocks) = (input.outline()?, input.blocks()?);
            let (_, plan) = input.plan(&outline, &blocks)?;
            let (start, end) = (input.number()?, input.number()?);
            plan.pieces(&outline, &blocks, start..end).and_then(pack)
        }
        // Radar: where the calibration file gives its numbers, and the pieces that prove them.
        13 => {
            let (at, pieces) = radar::gains(input.bytes()?)?;
            Ok([at.to_le_bytes().to_vec(), pack(pieces)?].concat())
        }
        // Radar: the view and the levels of a parcel, as the contract will find them.
        14 => {
            let (outline, blocks) = (input.outline()?, input.blocks()?);
            let (parcel, plan) = input.plan(&outline, &blocks)?;
            levels(&outline, &blocks, &plan, parcel, input.bytes()?)
        }
        // Radar: how much a forest changed. Nothing if these images cannot be compared.
        15 => {
            let days = input.numbers()?;
            let (passes, references) =
                days.split_at_checked(PASSES).ok_or(Error::MalformedProof)?;
            let wrong = |_| Error::MalformedProof;
            let passes: &[u32; PASSES] = passes.try_into().map_err(wrong)?;
            let references: &[u32; REFERENCES] = references.try_into().map_err(wrong)?;
            let forest = input.bytes()?;
            let mut total = 0;
            for _ in Band::ALL {
                let mut list = || -> Result<Vec<i16>> {
                    let levels = input.bytes()?.as_chunks().0;
                    Ok(levels.iter().map(|level| i16::from_be_bytes(*level)).collect())
                };
                let mut images: Vec<_> = vec![];
                for _ in 0..PASSES + REFERENCES {
                    images.push(list()?);
                }
                let forest = forest.iter().map(|counts| *counts == 1);
                let passes = std::array::from_fn(|i| &images[i][..]);
                let references = std::array::from_fn(|i| &images[PASSES + i][..]);
                match change::between(passes, references, forest) {
                    Some(more) => total += more as u32,
                    None => return Ok(vec![]),
                }
            }
            let comparable = change::are_comparable(passes, references);
            Ok(if comparable { to_message([total]) } else { vec![] })
        }
        _ => Err(Error::MalformedProof),
    }
}

/// Reads all the lines of a parcel in a radar image, through proofs, as the contract does.
fn levels(
    outline: &Outline,
    blocks: &Blocks,
    plan: &Plan,
    parcel: (Grid, Parcel),
    calibration: &[u8],
) -> Result<Vec<u8>> {
    let ((grid, parcel), window) = (parcel, plan.window);
    let (rows, columns) =
        (window.row..window.row + window.height, window.column..window.column + window.width);
    let pieces = plan.pieces(outline, blocks, rows.clone())?;
    let file = VerifiedFile::new(pieces.proof(), &pieces.root()?)?;
    let (at, pieces) = radar::gains(calibration)?;
    let calibration = VerifiedFile::new(pieces.proof(), &pieces.root()?)?;
    let factors = calibration::factors(&calibration, at as usize, columns)?;
    let image = Image::open(&file)?;
    let scene = Scene { image: &image, grid, parcel, window, point: plan.point };
    scene.check()?;
    let mut sums = Sums::new(&parcel);
    sums.add(&scene, rows, &factors)?;
    let levels = sums.levels().flat_map(i16::to_be_bytes);
    Ok(sums.view().to_le_bytes().into_iter().chain(levels).collect())
}

fn to_message(numbers: impl IntoIterator<Item = u32>) -> Vec<u8> {
    numbers.into_iter().flat_map(u32::to_le_bytes).collect()
}

/// Pieces of a file as five buffers: its hash, the number of its chunks, spans as the contract wants
/// them, data and hashes.
fn pack(pieces: Pieces) -> Result<Vec<u8>> {
    let root = pieces.root()?;
    let spans = pieces.spans.iter().flat_map(|span| [span.start, span.end]);
    let spans: Vec<u8> = spans.flat_map(u32::to_be_bytes).collect();
    let chunks = pieces.chunks.to_le_bytes().to_vec();
    let parts = [root.to_vec(), chunks, spans, pieces.data, pieces.siblings];
    let with_length = |part: Vec<u8>| [(part.len() as u32).to_le_bytes().to_vec(), part].concat();
    Ok(parts.into_iter().flat_map(with_length).collect())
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
        let values = [clear as i32, rule::index(*near, *short) as i32, *near, *short];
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

    fn number(&mut self) -> Result<u32> {
        self.numbers()?.first().copied().ok_or(Error::MalformedProof)
    }

    /// The number of chunks of a large file, then the hashes of its blocks.
    fn outline(&mut self) -> Result<Outline> {
        let chunks = self.number()?;
        let hashes = self.bytes()?.as_chunks::<32>().0;
        let hashes = hashes.iter().map(|hash| {
            let (words, _) = hash.as_chunks::<4>();
            std::array::from_fn(|i| u32::from_le_bytes(words[i]))
        });
        Outline::new(chunks, hashes.collect())
    }

    /// Positions of some blocks, then each of them.
    fn blocks(&mut self) -> Result<Blocks<'a>> {
        self.numbers()?.into_iter().map(|index| Ok((index, self.bytes()?))).collect()
    }

    /// The name of a tile and a parcel in it.
    fn plan(&mut self, outline: &Outline, blocks: &Blocks) -> Result<((Grid, Parcel), Plan)> {
        let tile = self.bytes()?.try_into().map_err(|_| Error::InvalidParcel)?;
        let parcel = self.parcel()?;
        parcel.check()?;
        Ok(((Grid::of(tile)?, parcel), Plan::new(outline, blocks, tile, &parcel)?))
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

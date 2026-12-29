//! Makes proofs for random parcels of complete images, cutting one pack from another.
//!
//! It uses the original files of the repository, or those of another folder:
//! `CANOPEE_IMAGES=<folder> cargo test -p canopee-prover --test images`

use canopee_core::jp2::{decode, format::Kind, Positions};
use canopee_core::parcel::{Parcel, IMAGE_SIDE, MAX_SIDE};
use canopee_core::{blake3::VerifiedFile, Error};
use canopee_prover::Pack;
use std::{env, fs, path::PathBuf, thread};

struct Random(u64);

impl Random {
    fn below(&mut self, limit: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % limit as u64) as u32
    }

    fn parcel(&mut self) -> Parcel {
        let (width, height) = (1 + self.below(MAX_SIDE), 1 + self.below(MAX_SIDE));
        let column = self.below(IMAGE_SIDE - width + 1);
        let row = self.below(IMAGE_SIDE - height + 1);
        Parcel { column, row, width, height }
    }
}

/// Returns the largest number of bytes that a parcel needed.
fn check_image(path: &PathBuf) -> usize {
    let name = path.file_name().unwrap().to_str().unwrap();
    let kind = if name.starts_with("SCL") { Kind::Classes } else { Kind::Infrared };
    let file = fs::read(path).unwrap();
    let hash = *blake3::hash(&file).as_bytes();
    let whole = Pack::whole(kind, &file).unwrap();
    assert_eq!(whole.root().unwrap(), hash);

    let mut random = Random(file.len() as u64);
    let mut largest = 0;
    for _ in 0..4 {
        // A pack for a few parcels, as on the web page, then one proof for each parcel.
        let parcels: Vec<Parcel> = (0..5).map(|_| random.parcel()).collect();
        let windows: Vec<_> = parcels.iter().map(|parcel| parcel.window(kind)).collect();
        let area = whole.keep(&windows).unwrap();
        assert_eq!(Pack::from_bytes(&area.to_bytes()).unwrap(), area);
        assert_eq!(area.root().unwrap(), hash);
        // The same proof comes out of the whole file, but hashing it again each time is slow.
        assert_eq!(area.keep(&windows[..1]).unwrap(), whole.keep(&windows[..1]).unwrap());
        assert_eq!(area.pixels(windows[1]).unwrap(), whole.pixels(windows[1]).unwrap());
        for window in windows {
            let pack = area.keep(&[window]).unwrap();
            let checked = VerifiedFile::new(pack.proof(), &hash).unwrap();
            let tiles = pack.tiles_of(&window).unwrap();
            let positions = Positions { header: pack.header, tiles: &tiles };
            let pixels = decode(&checked, kind, positions, window).unwrap();
            assert_eq!(pixels, area.pixels(window).unwrap());
            largest = largest.max(pack.data.len() + pack.siblings.len());

            // Nothing is sent for nothing: without any one of its chunks, the parcel is unreadable.
            let count = pack.data.len().div_ceil(1024);
            for missing in [0, random.below(count as u32) as usize, count - 1] {
                let result = without(&area, &pack, missing).pixels(window);
                assert_eq!(result.unwrap_err(), Error::MissingPiece, "{name}");
            }
        }
    }
    largest
}

/// The same pack without one of its chunks. Built by hand: `keep` never forgets one.
fn without(area: &Pack, pack: &Pack, missing: usize) -> Pack {
    let chunks = pack.spans.iter().flat_map(|span| span.start..span.end);
    let kept: Vec<u32> =
        chunks.enumerate().filter(|(i, _)| *i != missing).map(|(_, c)| c).collect();
    area.with_chunks(kept).unwrap()
}

#[test]
fn proves_random_parcels() {
    let data = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/originals/20260822");
    let folder = env::var("CANOPEE_IMAGES").unwrap_or(data.into());
    let mut images: Vec<PathBuf> = fs::read_dir(folder)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "jp2"))
        .collect();
    images.sort();
    let largest = thread::scope(|scope| {
        let work = images.chunks(images.len().div_ceil(3));
        let threads: Vec<_> =
            work.map(|part| scope.spawn(|| part.iter().map(check_image).max())).collect();
        threads.into_iter().filter_map(|thread| thread.join().unwrap()).max()
    });
    println!(
        "{} images, {} parcels, largest file proof {largest:?} bytes",
        images.len(),
        20 * images.len()
    );
}

/// Next to an area without data, compression leaves values slightly below zero. OpenJPEG gives zero
/// there. This is tile 58 of band 12 of `S2A_MSIL2A_20260819T104651_N0512_R051_T31TDJ`.
#[test]
fn values_out_of_range_are_clamped() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/originals/no-data-edge.pack");
    let pack = Pack::from_bytes(&fs::read(path).unwrap()).unwrap();
    let tile = Parcel { column: 1536, row: 960, width: 192, height: 192 };
    let pixels = pack.pixels(tile.window(Kind::Infrared)).unwrap();
    let bytes: Vec<u8> = pixels.iter().flat_map(|value| (*value as u16).to_le_bytes()).collect();
    // Made by `tools/python/openjpeg_digests.py`.
    let expected = "f13bab169d77ecd2d42bc125be946b3d328ae6e76a1f6981934e650a6827d0d8";
    assert_eq!(blake3::hash(&bytes).to_hex().as_str(), expected);
}

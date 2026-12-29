//! Compares the decoder with OpenJPEG on a complete image: the three original files of 22 August
//! 2026. To compare other images, make a file of digests with `tools/python/openjpeg_digests.py`:
//!
//! ```sh
//! CANOPEE_IMAGES=<folder> CANOPEE_DIGESTS=<file> cargo test -p canopee-core --test openjpeg
//! ```

use canopee_core::blake3::{Proof, Span, VerifiedFile};
use canopee_core::jp2::{
    decode,
    format::Kind,
    layout::{Rect, Tile},
    Positions,
};
use std::{collections::BTreeMap, env, fs, path::Path, thread};

const HEADER_START: [u8; 4] = [0xff, 0x4f, 0xff, 0x51];

/// Positions of the image header and of every tile.
fn positions(file: &[u8]) -> (u32, Vec<u32>) {
    let header = file.windows(4).position(|bytes| bytes == HEADER_START).unwrap();
    let mut tiles = vec![];
    let mut at = header + 2;
    loop {
        let number = |from: usize, length: usize| {
            file[from..from + length].iter().fold(0, |n, byte| n << 8 | *byte as usize)
        };
        match (file[at], file[at + 1]) {
            (0xff, 0xd9) => return (header as u32, tiles),
            (0xff, 0x90) => {
                tiles.push(at as u32);
                at += number(at + 6, 4);
            }
            _ => at += 2 + number(at + 2, 2),
        }
    }
}

/// Checks all the tiles of an image, then small windows at random places. Returns their number.
fn check_image(path: &Path, digests: &[String]) -> (usize, usize) {
    let bytes = fs::read(path).unwrap();
    let chunks = bytes.len().div_ceil(1024) as u32;
    let spans = [Span { start: 0, end: chunks }];
    let proof = Proof { chunks, spans: &spans, data: &bytes, siblings: &[] };
    let file = VerifiedFile::new(proof, blake3::hash(&bytes).as_bytes()).unwrap();
    let name = path.file_name().unwrap().to_str().unwrap();
    let kind = if name.starts_with("SCL") { Kind::Classes } else { Kind::Infrared };
    let (header, tiles) = positions(&bytes);
    assert_eq!(tiles.len(), digests.len(), "{name}");
    let format = kind.format(&bytes[header as usize..]).unwrap();
    let image = Rect::new((0, format.side), (0, format.side));
    let mut pixels = vec![0u16; (format.side * format.side) as usize];
    for (tile, (at, digest)) in
        Tile::touching(format, &image).unwrap().zip(tiles.iter().zip(digests))
    {
        let area = tile.area();
        let values = decode(&file, kind, Positions { header, tiles: &[*at] }, area).unwrap();
        let bytes: Vec<u8> = values.iter().flat_map(|v| (*v as u16).to_le_bytes()).collect();
        assert_eq!(blake3::hash(&bytes).to_hex().as_str(), digest, "{name} tile {}", tile.index);
        for (y, row) in (area.y0..).zip(values.chunks(area.width() as usize)) {
            for (x, value) in (area.x0..).zip(row) {
                pixels[(y * format.side + x) as usize] = *value as u16;
            }
        }
    }

    // Small windows anywhere, often across several tiles.
    let mut random = bytes.len() as u64;
    let mut below = |limit: u32| {
        random ^= random << 13;
        random ^= random >> 7;
        random ^= random << 17;
        (random % limit as u64) as u32
    };
    let windows = 400;
    for _ in 0..windows {
        let (width, height) = (1 + below(96), 1 + below(96));
        let (x, y) = (below(format.side - width + 1), below(format.side - height + 1));
        let window = Rect::new((x, x + width), (y, y + height));
        let starts: Vec<u32> = Tile::touching(format, &window)
            .unwrap()
            .map(|tile| tiles[tile.index as usize])
            .collect();
        let part = decode(&file, kind, Positions { header, tiles: &starts }, window).unwrap();
        for (i, value) in (0..).zip(part) {
            let at = (y + i / width) * format.side + x + i % width;
            assert_eq!(value, pixels[at as usize] as i32, "{name} {window:?}");
        }
    }
    (tiles.len(), windows)
}

#[test]
fn decodes_like_openjpeg() {
    let data = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/originals");
    let folder = env::var("CANOPEE_IMAGES").unwrap_or(format!("{data}/20260822"));
    let digests = env::var("CANOPEE_DIGESTS").unwrap_or(format!("{data}/openjpeg.txt"));
    let mut expected: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for line in fs::read_to_string(digests).unwrap().lines() {
        let mut words = line.split(' ');
        let (name, _, digest) =
            (words.next().unwrap(), words.next().unwrap(), words.next().unwrap());
        expected.entry(name.into()).or_default().push(digest.into());
    }
    let images: Vec<_> = expected.iter().collect();
    let totals: Vec<(usize, usize)> = thread::scope(|scope| {
        let workers: Vec<_> = (0..3)
            .map(|worker| {
                let (images, folder) = (&images, &folder);
                scope.spawn(move || {
                    let mine = images.iter().skip(worker).step_by(3);
                    mine.map(|(name, digests)| check_image(&Path::new(folder).join(name), digests))
                        .fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1))
                })
            })
            .collect();
        workers.into_iter().map(|worker| worker.join().unwrap()).collect()
    });
    let (tiles, windows) = totals.iter().fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
    println!("{} images, {tiles} tiles and {windows} windows are identical", images.len());
    assert!(tiles > 0);
}

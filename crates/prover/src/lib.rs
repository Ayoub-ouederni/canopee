//! Picks the pieces of a satellite image that the contract needs to check one parcel.
//!
//! An image weighs 3 to 4 MB and a transaction holds 128 KB. A [`Pack`] is a part of an image that
//! still proves its origin: some 1 KiB chunks, and the BLAKE3 hashes of the skipped branches. The
//! whole file is a pack too, and a smaller pack can be cut from a larger one. That is how the web
//! page makes a proof for any parcel of the demo area without the original files.
#![forbid(unsafe_code)]

mod bytes;
pub mod radar;

use canopee_core::blake3::{left_size, spans, to_bytes, Hash, Proof, Span, VerifiedFile, CHUNK};
use canopee_core::jp2::format::{Kind, HEADER_LENGTH};
use canopee_core::jp2::layout::{self, Rect, Tile, Window};
use canopee_core::jp2::{decode, Positions};
use canopee_core::{Error, Result};
use std::collections::{BTreeSet, HashMap};

/// Part of an image, with what is needed to check it against the hash of the whole file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pack {
    pub kind: Kind,
    /// Position of the image header in the file.
    pub header: u32,
    /// Positions of all the tiles of the image, even those that are not in this pack.
    pub tiles: Vec<u32>,
    /// Number of 1 KiB chunks of the whole file.
    pub chunks: u32,
    /// Chunks that are in this pack.
    pub spans: Vec<Span>,
    pub data: Vec<u8>,
    /// Hashes of the skipped branches, from left to right.
    pub siblings: Vec<u8>,
}

impl Pack {
    /// Makes a pack from a complete file.
    pub fn whole(kind: Kind, file: &[u8]) -> Result<Self> {
        let (header, tiles) = positions(file).ok_or(Error::UnsupportedImage)?;
        let chunks = file.len().div_ceil(CHUNK) as u32;
        Ok(Self {
            kind,
            header,
            tiles,
            chunks,
            spans: vec![Span { start: 0, end: chunks }],
            data: file.to_vec(),
            siblings: vec![],
        })
    }

    /// Cuts a smaller pack with only the pieces that these windows need.
    pub fn keep(&self, windows: &[Rect]) -> Result<Self> {
        let file = VerifiedFile::new(self.proof(), &self.root()?)?;
        let mut kept = BTreeSet::new();
        for window in windows {
            self.needed(&file, window, &mut kept)?;
        }
        self.with_chunks(kept)
    }

    /// Cuts a smaller pack with exactly these chunks, which must all be in this pack.
    pub fn with_chunks(&self, chunks: impl IntoIterator<Item = u32>) -> Result<Self> {
        let kept: BTreeSet<u32> = chunks.into_iter().collect();
        let mut hashes = HashMap::new();
        let root = self.proof().visit(|start, end, hash| {
            hashes.insert((start, end), *hash);
        })?;
        let file = VerifiedFile::new(self.proof(), &to_bytes(&root))?;
        let mut data = Vec::with_capacity(kept.len() * CHUNK);
        for chunk in &kept {
            let bytes = file.from(*chunk as usize * CHUNK)?;
            data.extend_from_slice(&bytes[..bytes.len().min(CHUNK)]);
        }
        let mut siblings = vec![];
        skipped(0, self.chunks, &kept, &hashes, &mut siblings);
        Ok(Self { tiles: self.tiles.clone(), spans: spans(kept), data, siblings, ..*self })
    }

    /// BLAKE3 hash of the complete file.
    pub fn root(&self) -> Result<[u8; 32]> {
        self.proof().visit(|_, _, _| {}).map(|root| to_bytes(&root))
    }

    /// Positions of the tiles that a window touches, as the contract expects them.
    pub fn tiles_of(&self, window: &Rect) -> Result<Vec<u32>> {
        let format = self.kind.format(self.header_bytes()?)?;
        Tile::touching(format, window)?.map(|tile| self.tile_at(&tile)).collect()
    }

    /// Pixels of a window, read exactly as the contract reads them.
    pub fn pixels(&self, window: Rect) -> Result<Vec<i32>> {
        let file = VerifiedFile::new(self.proof(), &self.root()?)?;
        let tiles = self.tiles_of(&window)?;
        decode(&file, self.kind, Positions { header: self.header, tiles: &tiles }, window)
    }

    pub fn proof(&self) -> Proof<'_> {
        Proof {
            chunks: self.chunks,
            spans: &self.spans,
            data: &self.data,
            siblings: &self.siblings,
        }
    }

    fn header_bytes(&self) -> Result<&[u8]> {
        // The header is in one of the first chunks, so it is always in the first span.
        let first = self.spans.first().ok_or(Error::MissingPiece)?.start as usize * CHUNK;
        let at = (self.header as usize).checked_sub(first).ok_or(Error::MissingPiece)?;
        self.data.get(at..).ok_or(Error::MissingPiece)
    }

    fn tile_at(&self, tile: &Tile) -> Result<u32> {
        self.tiles.get(tile.index as usize).copied().ok_or(Error::WrongImageTile)
    }

    /// Adds the chunks that the decoder reads for a window.
    fn needed(&self, file: &VerifiedFile, window: &Rect, kept: &mut BTreeSet<u32>) -> Result<()> {
        let mut keep = |from: usize, length: usize| {
            kept.extend((from / CHUNK) as u32..(from + length).div_ceil(CHUNK) as u32);
        };
        let header = self.header as usize;
        keep(header, HEADER_LENGTH);
        let format = self.kind.format(file.from(header)?)?;
        for tile in Tile::touching(format, window)? {
            let start = self.tile_at(&tile)? as usize;
            let bytes = file.from(start)?;
            keep(start, layout::headers_length(bytes)?);
            layout::visit(bytes, &tile, &Window::new(&tile, window), |packet| {
                if packet.needed && packet.length > 0 {
                    keep(start + packet.offset, packet.length);
                }
                Ok(())
            })?;
        }
        Ok(())
    }
}

/// Adds the hashes of the branches without any kept chunk.
fn skipped(
    start: u32,
    end: u32,
    kept: &BTreeSet<u32>,
    hashes: &HashMap<(u32, u32), Hash>,
    out: &mut Vec<u8>,
) {
    if kept.range(start..end).next().is_none() {
        out.extend(to_bytes(&hashes[&(start, end)]));
    } else if end - start > 1 {
        let middle = start + left_size(end - start);
        skipped(start, middle, kept, hashes, out);
        skipped(middle, end, kept, hashes, out);
    }
}

/// Finds the image header and every tile by jumping from one marker to the next.
fn positions(file: &[u8]) -> Option<(u32, Vec<u32>)> {
    const HEADER_START: [u8; 4] = [0xff, 0x4f, 0xff, 0x51];
    let header = file.windows(4).position(|bytes| bytes == HEADER_START)?;
    let mut tiles = vec![];
    let mut at = header + 2;
    loop {
        at = match *file.get(at..at + 10)? {
            [0xff, 0x90, _, _, _, _, a, b, c, d] => {
                tiles.push(at as u32);
                at.checked_add(u32::from_be_bytes([a, b, c, d]).max(1) as usize)?
            }
            [0xff, _, high, low, ..] => at + 2 + u16::from_be_bytes([high, low]) as usize,
            _ => return None,
        };
        if file.get(at..at + 2) == Some(&[0xff, 0xd9]) {
            return Some((header as u32, tiles));
        }
    }
}

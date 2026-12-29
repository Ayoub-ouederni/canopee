//! Checks some pieces of a file against the BLAKE3 hash of the whole file.
//!
//! BLAKE3 cuts a file into 1 KiB chunks and combines them in a binary tree. Knowing the hashes of
//! the branches that we skip is enough to recompute the root, so a contract can check 40 KiB of a
//! 4 MB image without seeing the rest.

use crate::{Error, Result};
use alloc::vec::Vec;

/// Size of a leaf of the BLAKE3 tree.
pub const CHUNK: usize = 1024;

const BLOCK: usize = 64;
const CHUNK_START: u32 = 1;
const CHUNK_END: u32 = 2;
const PARENT: u32 = 4;
const ROOT: u32 = 8;
const IV: Hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

/// Internal value of a node of the tree.
pub type Hash = [u32; 8];

/// Consecutive chunks of a file: from `start` included to `end` excluded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}

impl Span {
    /// Reads pairs of 32-bit big-endian numbers.
    pub fn list(bytes: &[u8]) -> Result<Vec<Self>> {
        let (numbers, rest) = bytes.as_chunks();
        let (pairs, odd) = numbers.as_chunks::<2>();
        if !rest.is_empty() || !odd.is_empty() {
            return Err(Error::MalformedProof);
        }
        let span = |pair: &[[u8; 4]; 2]| {
            let [start, end] = pair.map(u32::from_be_bytes);
            Self { start, end }
        };
        Ok(pairs.iter().map(span).collect())
    }
}

/// Some chunks of a file, with what is needed to check them.
#[derive(Clone, Copy, Debug)]
pub struct Proof<'a> {
    /// Number of chunks of the whole file.
    pub chunks: u32,
    /// Which chunks are given, in increasing order, without two spans touching each other.
    pub spans: &'a [Span],
    /// The given chunks, one after the other.
    pub data: &'a [u8],
    /// Hashes of the skipped branches, 32 bytes each, from left to right.
    pub siblings: &'a [u8],
}

/// Pieces of a file whose hash was checked. There is no other way to build this type, so the
/// decoder can only ever read bytes that Copernicus signed.
#[derive(Debug)]
pub struct VerifiedFile<'a> {
    spans: &'a [Span],
    data: &'a [u8],
}

impl<'a> VerifiedFile<'a> {
    /// Recomputes the root of the tree and compares it with `expected`.
    pub fn new(proof: Proof<'a>, expected: &[u8; 32]) -> Result<Self> {
        let root = proof.visit(|_, _, _| {})?;
        if to_bytes(&root) != *expected {
            return Err(Error::ImageModified);
        }
        Ok(Self { spans: proof.spans, data: proof.data })
    }

    /// Checked bytes from file position `offset` to the end of the span that contains it.
    pub fn from(&self, offset: usize) -> Result<&'a [u8]> {
        let chunk = offset / CHUNK;
        let mut before = 0;
        for span in self.spans {
            let (start, end) = (span.start as usize, span.end as usize);
            if chunk < end {
                if chunk < start {
                    break;
                }
                let first = before * CHUNK + (offset - start * CHUNK);
                let last = ((before + end - start) * CHUNK).min(self.data.len());
                return self.data.get(first..last).ok_or(Error::MissingPiece);
            }
            before += end - start;
        }
        Err(Error::MissingPiece)
    }

    /// Checked bytes `offset .. offset + length` of the file.
    pub fn slice(&self, offset: usize, length: usize) -> Result<&'a [u8]> {
        self.from(offset)?.get(..length).ok_or(Error::MissingPiece)
    }
}

impl Proof<'_> {
    /// Recomputes the root, calling `node(first chunk, end chunk, hash)` for every node on the way.
    pub fn visit(&self, node: impl FnMut(u32, u32, &Hash)) -> Result<Hash> {
        self.check_shape()?;
        let mut walk =
            Walk { proof: self, node, span: 0, data: self.data, siblings: self.siblings };
        let root = walk.node(0, self.chunks, true)?;
        // Nothing may be left over: every given byte takes part in the root.
        if walk.data.is_empty() && walk.siblings.is_empty() {
            Ok(root)
        } else {
            Err(Error::MalformedProof)
        }
    }

    fn check_shape(&self) -> Result<()> {
        let mut previous = None;
        let mut count = 0;
        for span in self.spans {
            if span.start >= span.end || previous.is_some_and(|end| span.start <= end) {
                return Err(Error::MalformedProof);
            }
            previous = Some(span.end);
            count += (span.end - span.start) as u64;
        }
        // Only the last chunk of the file may be shorter than the others.
        let last = previous.ok_or(Error::MissingPiece)?;
        let (given, full) = (self.data.len() as u64, count * CHUNK as u64);
        let short = last == self.chunks && given < full && full - given < CHUNK as u64;
        if last > self.chunks || !(given == full || short && given > 0) {
            return Err(Error::MalformedProof);
        }
        Ok(())
    }
}

struct Walk<'a, F> {
    proof: &'a Proof<'a>,
    node: F,
    /// First span that is not entirely behind us.
    span: usize,
    data: &'a [u8],
    siblings: &'a [u8],
}

impl<F: FnMut(u32, u32, &Hash)> Walk<'_, F> {
    fn node(&mut self, start: u32, end: u32, root: bool) -> Result<Hash> {
        while self.proof.spans.get(self.span).is_some_and(|span| span.end <= start) {
            self.span += 1;
        }
        let given = self.proof.spans.get(self.span).is_some_and(|span| span.start < end);
        let hash = if !given {
            let (sibling, rest) =
                self.siblings.split_first_chunk::<32>().ok_or(Error::MalformedProof)?;
            self.siblings = rest;
            from_bytes(sibling)
        } else if end - start == 1 {
            let (chunk, rest) = self.data.split_at(self.data.len().min(CHUNK));
            self.data = rest;
            hash_chunk(chunk, start, root)
        } else {
            let middle = start + left_size(end - start);
            let left = self.node(start, middle, false)?;
            let right = self.node(middle, end, false)?;
            hash_parent(&left, &right, root)
        };
        (self.node)(start, end, &hash);
        Ok(hash)
    }
}

/// Number of chunks in the left branch: the largest power of two below `chunks`.
pub fn left_size(chunks: u32) -> u32 {
    1 << (31 - (chunks - 1).leading_zeros())
}

/// Hash of one chunk, at position `index` in the file.
pub fn hash_chunk(chunk: &[u8], index: u32, root: bool) -> Hash {
    let mut hash = IV;
    let blocks = chunk.len().div_ceil(BLOCK).max(1);
    for block in 0..blocks {
        let bytes = &chunk[block * BLOCK..chunk.len().min((block + 1) * BLOCK)];
        let mut flags = 0;
        if block == 0 {
            flags |= CHUNK_START;
        }
        if block == blocks - 1 {
            flags |= CHUNK_END | if root { ROOT } else { 0 };
        }
        hash = compress(&hash, &words(bytes), index, bytes.len() as u32, flags);
    }
    hash
}

/// Hash of a node from the hashes of its two branches.
pub fn hash_parent(left: &Hash, right: &Hash, root: bool) -> Hash {
    let mut message = [0; 16];
    message[..8].copy_from_slice(left);
    message[8..].copy_from_slice(right);
    compress(&IV, &message, 0, BLOCK as u32, PARENT | if root { ROOT } else { 0 })
}

/// Bytes of a hash, as they are written in a proof.
pub fn to_bytes(hash: &Hash) -> [u8; 32] {
    let mut out = [0; 32];
    for (bytes, word) in out.as_chunks_mut().0.iter_mut().zip(hash) {
        *bytes = word.to_le_bytes();
    }
    out
}

fn from_bytes(bytes: &[u8; 32]) -> Hash {
    let mut hash = [0; 8];
    for (word, chunk) in hash.iter_mut().zip(bytes.as_chunks().0) {
        *word = u32::from_le_bytes(*chunk);
    }
    hash
}

fn words(bytes: &[u8]) -> [u32; 16] {
    let mut out = [0; 16];
    if bytes.len() == BLOCK {
        for (word, chunk) in out.iter_mut().zip(bytes.as_chunks().0) {
            *word = u32::from_le_bytes(*chunk);
        }
    } else {
        for (position, byte) in bytes.iter().enumerate() {
            out[position / 4] |= (*byte as u32) << (8 * (position % 4));
        }
    }
    out
}

/// Order in which each of the seven rounds reads the message.
const SCHEDULE: [[usize; 16]; 7] = {
    const NEXT: [usize; 16] = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
    let mut table = [[0; 16]; 7];
    let mut i = 0;
    while i < 16 {
        table[0][i] = i;
        i += 1;
    }
    let mut round = 1;
    while round < 7 {
        i = 0;
        while i < 16 {
            table[round][i] = table[round - 1][NEXT[i]];
            i += 1;
        }
        round += 1;
    }
    table
};

fn compress(hash: &Hash, m: &[u32; 16], counter: u32, length: u32, flags: u32) -> Hash {
    let [h0, h1, h2, h3, h4, h5, h6, h7] = *hash;
    let mut v =
        [h0, h1, h2, h3, h4, h5, h6, h7, IV[0], IV[1], IV[2], IV[3], counter, 0, length, flags];

    macro_rules! mix {
        ($a:literal, $b:literal, $c:literal, $d:literal, $x:expr, $y:expr) => {
            v[$a] = v[$a].wrapping_add(v[$b]).wrapping_add($x);
            v[$d] = (v[$d] ^ v[$a]).rotate_right(16);
            v[$c] = v[$c].wrapping_add(v[$d]);
            v[$b] = (v[$b] ^ v[$c]).rotate_right(12);
            v[$a] = v[$a].wrapping_add(v[$b]).wrapping_add($y);
            v[$d] = (v[$d] ^ v[$a]).rotate_right(8);
            v[$c] = v[$c].wrapping_add(v[$d]);
            v[$b] = (v[$b] ^ v[$c]).rotate_right(7);
        };
    }
    // Written out round by round: the message order is then known when compiling, and the contract
    // does not pay for reading it from a table.
    macro_rules! round {
        ($r:literal) => {
            mix!(0, 4, 8, 12, m[SCHEDULE[$r][0]], m[SCHEDULE[$r][1]]);
            mix!(1, 5, 9, 13, m[SCHEDULE[$r][2]], m[SCHEDULE[$r][3]]);
            mix!(2, 6, 10, 14, m[SCHEDULE[$r][4]], m[SCHEDULE[$r][5]]);
            mix!(3, 7, 11, 15, m[SCHEDULE[$r][6]], m[SCHEDULE[$r][7]]);
            mix!(0, 5, 10, 15, m[SCHEDULE[$r][8]], m[SCHEDULE[$r][9]]);
            mix!(1, 6, 11, 12, m[SCHEDULE[$r][10]], m[SCHEDULE[$r][11]]);
            mix!(2, 7, 8, 13, m[SCHEDULE[$r][12]], m[SCHEDULE[$r][13]]);
            mix!(3, 4, 9, 14, m[SCHEDULE[$r][14]], m[SCHEDULE[$r][15]]);
        };
    }
    round!(0);
    round!(1);
    round!(2);
    round!(3);
    round!(4);
    round!(5);
    round!(6);

    core::array::from_fn(|i| v[i] ^ v[i + 8])
}

/// Groups chunk numbers, given in increasing order, into spans.
pub fn spans(chunks: impl IntoIterator<Item = u32>) -> Vec<Span> {
    let mut out: Vec<Span> = Vec::new();
    for chunk in chunks {
        match out.last_mut() {
            Some(span) if span.end == chunk => span.end += 1,
            _ => out.push(Span { start: chunk, end: chunk + 1 }),
        }
    }
    out
}

//! Compares our hashing with the official BLAKE3 crate, on files and proofs of all shapes.

use canopee_core::blake3::{self as ours, left_size, spans, to_bytes, Hash, Proof, VerifiedFile};
use canopee_core::Error;
use std::collections::BTreeSet;

fn file(length: usize) -> Vec<u8> {
    (0..length).map(|i| (i * i / 7 + i) as u8).collect()
}

fn hash_node(data: &[u8], start: u32, end: u32, root: bool) -> Hash {
    if end - start == 1 {
        let from = start as usize * 1024;
        return ours::hash_chunk(&data[from..data.len().min(from + 1024)], start, root);
    }
    let middle = start + left_size(end - start);
    let (left, right) =
        (hash_node(data, start, middle, false), hash_node(data, middle, end, false));
    ours::hash_parent(&left, &right, root)
}

fn siblings(data: &[u8], start: u32, end: u32, kept: &BTreeSet<u32>, out: &mut Vec<u8>) {
    if kept.range(start..end).next().is_none() {
        out.extend(to_bytes(&hash_node(data, start, end, false)));
    } else if end - start > 1 {
        let middle = start + left_size(end - start);
        siblings(data, start, middle, kept, out);
        siblings(data, middle, end, kept, out);
    }
}

struct Pieces {
    chunks: u32,
    spans: Vec<ours::Span>,
    data: Vec<u8>,
    siblings: Vec<u8>,
}

impl Pieces {
    fn of(file: &[u8], kept: &BTreeSet<u32>) -> Self {
        let chunks = file.len().div_ceil(1024) as u32;
        let mut hashes = vec![];
        siblings(file, 0, chunks, kept, &mut hashes);
        let data = kept
            .iter()
            .flat_map(|c| file.iter().skip(*c as usize * 1024).take(1024).copied())
            .collect();
        Self { chunks, spans: spans(kept.iter().copied()), data, siblings: hashes }
    }

    fn proof(&self) -> Proof<'_> {
        Proof {
            chunks: self.chunks,
            spans: &self.spans,
            data: &self.data,
            siblings: &self.siblings,
        }
    }
}

#[test]
fn proofs_match_the_official_hash() {
    for length in [1, 63, 64, 65, 1023, 1024, 1025, 2048, 2049, 5000, 9 * 1024, 70_001] {
        let file = file(length);
        let expected = *blake3::hash(&file).as_bytes();
        let chunks = length.div_ceil(1024) as u32;
        for step in 1..=chunks.min(7) {
            for first in 0..step.min(chunks) {
                let kept: BTreeSet<u32> = (first..chunks).step_by(step as usize).collect();
                let pieces = Pieces::of(&file, &kept);
                let checked = VerifiedFile::new(pieces.proof(), &expected).unwrap();
                for chunk in 0..chunks {
                    let at = chunk as usize * 1024;
                    let size = (length - at).min(1024);
                    if kept.contains(&chunk) {
                        assert_eq!(checked.slice(at, size).unwrap(), &file[at..at + size]);
                    } else {
                        assert_eq!(checked.slice(at, size), Err(Error::MissingPiece));
                    }
                }
                assert_eq!(checked.slice(length, 1), Err(Error::MissingPiece));
            }
        }
    }
}

#[test]
fn any_change_is_refused() {
    let file = file(20_000);
    let expected = *blake3::hash(&file).as_bytes();
    let good = || Pieces::of(&file, &BTreeSet::from([2, 3, 9, 19]));
    assert!(VerifiedFile::new(good().proof(), &expected).is_ok());

    let refuse = |change: &dyn Fn(&mut Pieces), error: Error| {
        let mut pieces = good();
        change(&mut pieces);
        assert_eq!(VerifiedFile::new(pieces.proof(), &expected).unwrap_err(), error);
    };
    for position in [0, 1023, 1024, 2047, 3071, 3100] {
        refuse(&|p| p.data[position] ^= 1, Error::ImageModified);
    }
    for position in [0, 31, 32, 64] {
        refuse(&|p| p.siblings[position] ^= 0x80, Error::ImageModified);
    }
    // Same bytes, but claimed to be elsewhere in the file.
    refuse(&|p| p.spans[1] = ours::Span { start: 8, end: 9 }, Error::ImageModified);
    refuse(&|p| p.spans.swap(0, 1), Error::MalformedProof);
    refuse(&|p| p.spans[1] = p.spans[0], Error::MalformedProof);
    refuse(&|p| p.spans[2].end = 25, Error::MalformedProof);
    refuse(&|p| p.data.truncate(p.data.len() - 1), Error::ImageModified);
    refuse(&|p| p.data.truncate(3 * 1024), Error::MalformedProof);
    refuse(&|p| p.data.push(0), Error::ImageModified);
    refuse(&|p| p.siblings.extend([0; 32]), Error::MalformedProof);
    refuse(&|p| p.siblings.truncate(32), Error::MalformedProof);
    refuse(&|p| p.spans.clear(), Error::MissingPiece);
    // A claim so large that its size in bytes does not fit in 32 bits.
    refuse(&|p| p.spans[2].end = u32::MAX, Error::MalformedProof);
}

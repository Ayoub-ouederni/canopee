//! Storage format of a pack: a list of big-endian 32-bit numbers, then the raw bytes.
//!
//! ```text
//! "CNP1" | kind | header | tile count | tiles .. | chunks | span count | (start, end) .. |
//! data length | sibling length | data | siblings
//! ```

use crate::Pack;
use canopee_core::blake3::Span;
use canopee_core::jp2::format::Kind;
use canopee_core::{Error, Result};

const MAGIC: u32 = u32::from_be_bytes(*b"CNP1");

impl Pack {
    pub fn to_bytes(&self) -> Vec<u8> {
        let kind = match self.kind {
            Kind::Infrared => 0,
            Kind::Classes => 1,
        };
        let mut numbers = vec![MAGIC, kind, self.header, self.tiles.len() as u32];
        numbers.extend(&self.tiles);
        numbers.extend([self.chunks, self.spans.len() as u32]);
        numbers.extend(self.spans.iter().flat_map(|span| [span.start, span.end]));
        numbers.extend([self.data.len() as u32, self.siblings.len() as u32]);
        let mut out: Vec<u8> = numbers.iter().flat_map(|number| number.to_be_bytes()).collect();
        out.extend(&self.data);
        out.extend(&self.siblings);
        out
    }

    /// Reads a pack. This checks its shape only: [`Pack::root`] tells which file it comes from.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self> {
        let mut reader = Reader(bytes);
        if reader.number()? != MAGIC {
            return Err(Error::MalformedProof);
        }
        let kind = match reader.number()? {
            0 => Kind::Infrared,
            1 => Kind::Classes,
            _ => return Err(Error::MalformedProof),
        };
        let header = reader.number()?;
        let count = reader.number()?;
        let tiles = reader.numbers(count)?;
        let chunks = reader.number()?;
        let count = reader.number()?.checked_mul(2).ok_or(Error::MalformedProof)?;
        let ends = reader.numbers(count)?;
        let spans = ends.chunks(2).map(|span| Span { start: span[0], end: span[1] }).collect();
        let (data, siblings) = (reader.number()?, reader.number()?);
        let data = reader.take(data)?.to_vec();
        let siblings = reader.take(siblings)?.to_vec();
        if !reader.0.is_empty() {
            return Err(Error::MalformedProof);
        }
        Ok(Self { kind, header, tiles, chunks, spans, data, siblings })
    }
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, length: u32) -> Result<&'a [u8]> {
        let (taken, rest) =
            self.0.split_at_checked(length as usize).ok_or(Error::MalformedProof)?;
        self.0 = rest;
        Ok(taken)
    }

    fn numbers(&mut self, count: u32) -> Result<Vec<u32>> {
        let bytes = self.take(count.checked_mul(4).ok_or(Error::MalformedProof)?)?;
        Ok(bytes.as_chunks().0.iter().map(|number| u32::from_be_bytes(*number)).collect())
    }

    fn number(&mut self) -> Result<u32> {
        Ok(self.numbers(1)?[0])
    }
}

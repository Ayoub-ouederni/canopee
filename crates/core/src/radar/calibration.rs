//! Turns the values of a radar image into the strength of the echo.
//!
//! Copernicus gives, for every 40th column, the number by which a value must be divided before it is
//! squared:
//!
//! ```text
//! <pixel count="647">0 40 80 ... 25821</pixel>
//! <sigmaNought count="647">7.107432e+02 7.104485e+02 ... 6.082210e+02</sigmaNought>
//! ```
//!
//! The same lists come again for every second of the image. They hold the same numbers, so we read
//! any one of them.

use crate::blake3::VerifiedFile;
use crate::{Error, Result};
use alloc::vec::Vec;
use core::ops::Range;

/// Bits after the point in the strength of an echo.
pub const BITS: u32 = 36;

/// Characters of a number such as `7.107432e+02`, with the space that follows.
const NUMBER: usize = 13;

/// By how much to multiply the square of the values of some columns to get the strength of the echo,
/// with [`BITS`] bits after the point. `at` is where the list of columns starts in the file.
pub fn factors(file: &VerifiedFile, at: usize, columns: Range<u32>) -> Result<Vec<u64>> {
    let mut text = Reader { file, at, rest: file.from(at)? };
    text.expect(b"<pixel count=\"")?;
    let count = text.number(b'"')?;
    text.expect(b">")?;
    // The two known columns around each column, from the first one that is asked for.
    let mut known: Vec<u32> = Vec::new();
    let mut first = 0;
    for index in 0..count {
        let column = text.number(if index + 1 == count { b'<' } else { b' ' })?;
        if known.last().is_some_and(|last| column <= *last) {
            return Err(Error::UnsupportedImage);
        }
        if column <= columns.start {
            known.clear();
            first = index;
        }
        if known.last().is_none_or(|last| *last < columns.end) {
            known.push(column);
        }
    }
    text.expect(b"/pixel>")?;
    text.skip_spaces()?;
    text.expect(b"<sigmaNought count=\"")?;
    if text.number(b'"')? != count {
        return Err(Error::UnsupportedImage);
    }
    text.expect(b">")?;
    let gains = file.slice(text.at + NUMBER * first as usize, NUMBER * known.len())?;
    let gains: Vec<u64> = gains.as_chunks().0.iter().map(gain).collect::<Result<_>>()?;

    let mut at = 0;
    let factor = |column: u32| {
        while known.get(at + 1).is_some_and(|next| *next <= column) {
            at += 1;
        }
        let gain = match known.get(at..at + 2) {
            Some([left, right]) if *left <= column => {
                let (after, before) = ((column - left) as u64, (right - column) as u64);
                (gains[at] * before + gains[at + 1] * after) / (before + after)
            }
            _ if known.get(at) == Some(&column) => gains[at],
            _ => return Err(Error::ParcelElsewhere),
        };
        // Gains count in ten-thousandths, and their squares in hundred-millionths.
        Ok((100_000_000 << BITS) / (gain * gain))
    };
    columns.map(factor).collect()
}

/// Reads `7.107432e+02 ` in ten-thousandths. Real numbers are between 100 and 1000.
fn gain(text: &[u8; NUMBER]) -> Result<u64> {
    let digits = |part: &[u8]| {
        part.iter().try_fold(0, |value, digit| match digit {
            b'0'..=b'9' => Ok(value * 10 + (digit - b'0') as u64),
            _ => Err(Error::UnsupportedImage),
        })
    };
    let value = digits(&text[..1])? * 1_000_000 + digits(&text[2..8])?;
    if text[1] != b'.' || &text[8..12] != b"e+02" || !matches!(text[12], b' ' | b'<') || value == 0
    {
        return Err(Error::UnsupportedImage);
    }
    Ok(value)
}

struct Reader<'a> {
    file: &'a VerifiedFile<'a>,
    at: usize,
    rest: &'a [u8],
}

impl Reader<'_> {
    fn next(&mut self) -> Result<u8> {
        let (byte, rest) = self.rest.split_first().ok_or(Error::MissingPiece)?;
        (self.at, self.rest) = (self.at + 1, rest);
        Ok(*byte)
    }

    fn expect(&mut self, expected: &[u8]) -> Result<()> {
        for byte in expected {
            if self.next()? != *byte {
                return Err(Error::UnsupportedImage);
            }
        }
        Ok(())
    }

    /// Reads a whole number and the character that ends it.
    fn number(&mut self, end: u8) -> Result<u32> {
        let mut value = None;
        loop {
            match self.next()? {
                digit @ b'0'..=b'9' if value < Some(1_000_000) => {
                    value = Some(value.unwrap_or(0) * 10 + (digit - b'0') as u32);
                }
                byte if byte == end => return value.ok_or(Error::UnsupportedImage),
                _ => return Err(Error::UnsupportedImage),
            }
        }
    }

    fn skip_spaces(&mut self) -> Result<()> {
        let spaces = self.rest.iter().take_while(|byte| byte.is_ascii_whitespace()).count();
        (self.at, self.rest) = (self.at + spaces, &self.rest[spaces..]);
        // The end of what was given is not the end of the file.
        if self.rest.is_empty() {
            self.file.from(self.at).map(|_| ())
        } else {
            Ok(())
        }
    }
}

//! Finds file hashes in the text signed by the Copernicus Traceability Service.
//!
//! The signed text lists every file of a product:
//!
//! ```text
//! {"contents":[{"hash":"<64 hex digits>","path":"<product>.SAFE/GRANULE/.../<file>.jp2"}, ...
//! ```
//!
//! The caller says where an entry starts and this module checks every character of it. The product
//! name is part of each path, so the three files are proved to belong to the same image.

use crate::jp2::format::Kind;
use crate::{date, Error, Result};

/// Length of a product name, for example
/// `S2B_MSIL2A_20240716T143749_N0510_R096_T20LKP_20240716T184539`.
pub const PRODUCT_LENGTH: usize = 60;

const HASH_FIELD: &[u8] = b"{\"hash\":\"";
const PATH_FIELD: &[u8] = b"\",\"path\":\"";
const HASH_DIGITS: usize = 64;

/// Name of a Sentinel-2 product, after its format was checked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Product([u8; PRODUCT_LENGTH]);

impl Product {
    /// Accepts level 2A products of processing versions 05.xx only. Those versions store
    /// reflectance with an offset of 1000, which [`crate::rule`] removes; older ones do not.
    pub fn parse(name: &[u8]) -> Result<Self> {
        let name: [u8; PRODUCT_LENGTH] = name.try_into().map_err(|_| Error::WrongFile)?;
        // '9' stands for any digit, 'A' for any capital letter, a small letter for its capital.
        const SHAPE: &[u8; PRODUCT_LENGTH] =
            b"s2A_msil2a_99999999t999999_n9999_r999_t99AAA_99999999t999999";
        for (byte, shape) in name.iter().zip(SHAPE) {
            let matches = match shape {
                b'9' => byte.is_ascii_digit(),
                b'A' => byte.is_ascii_uppercase(),
                other => *byte == other.to_ascii_uppercase(),
            };
            if !matches {
                return Err(Error::WrongFile);
            }
        }
        if &name[28..30] != b"05" {
            return Err(Error::UnsupportedProcessing);
        }
        date::days(date::number(&name[11..19])).ok_or(Error::WrongFile)?;
        Ok(Self(name))
    }

    pub fn as_bytes(&self) -> &[u8; PRODUCT_LENGTH] {
        &self.0
    }

    /// Military grid tile, for example `20LKP`.
    pub fn tile(&self) -> [u8; 5] {
        core::array::from_fn(|i| self.0[39 + i])
    }

    /// Day the satellite took the picture, as the number `yyyymmdd`.
    pub fn acquired_on(&self) -> u32 {
        date::number(&self.0[11..19])
    }

    /// Date and time of the picture, as written in file names.
    fn sensing_time(&self) -> &[u8] {
        &self.0[11..26]
    }
}

/// The three files that a check needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum File {
    /// Scene classification at 20 m: says which pixels are clouds.
    Classes,
    /// Band 8A at 60 m: near infrared, bright on leaves.
    NearInfrared,
    /// Band 12 at 60 m: short-wave infrared, bright on bare or burnt ground.
    ShortWaveInfrared,
}

impl File {
    pub const ALL: [File; 3] = [File::Classes, File::NearInfrared, File::ShortWaveInfrared];

    fn folder(self) -> &'static [u8] {
        match self {
            File::Classes => b"/IMG_DATA/R20m/T",
            File::NearInfrared | File::ShortWaveInfrared => b"/IMG_DATA/R60m/T",
        }
    }

    pub fn kind(self) -> Kind {
        match self {
            File::Classes => Kind::Classes,
            File::NearInfrared | File::ShortWaveInfrared => Kind::Infrared,
        }
    }

    /// End of the file name.
    pub fn suffix(self) -> &'static [u8] {
        match self {
            File::Classes => b"_SCL_20m.jp2",
            File::NearInfrared => b"_B8A_60m.jp2",
            File::ShortWaveInfrared => b"_B12_60m.jp2",
        }
    }
}

/// Position of the entry of `file` in a receipt. For provers: the contract only checks positions.
pub fn find(message: &[u8], file: File) -> Option<usize> {
    let suffix = file.suffix();
    let suffix_at = message.windows(suffix.len()).position(|window| window == suffix)?;
    message[..suffix_at].windows(HASH_FIELD.len()).rposition(|window| window == HASH_FIELD)
}

/// Name of the product that the entry at position `at` belongs to.
pub fn product(message: &[u8], at: usize) -> Result<Product> {
    let mut text = Text::at(message, at)?;
    text.expect(HASH_FIELD)?;
    text.take(HASH_DIGITS)?;
    text.expect(PATH_FIELD)?;
    Product::parse(text.take(PRODUCT_LENGTH)?)
}

/// BLAKE3 hash of `file`, read from the entry at position `at` of a receipt for `product`.
pub fn file_hash(message: &[u8], at: usize, product: &Product, file: File) -> Result<[u8; 32]> {
    let mut text = Text::at(message, at)?;
    let hash = text.hash_of_path()?;

    // <product>.SAFE/GRANULE/L2A_T20LKP_A038446_20240716T144126/IMG_DATA/R60m/
    //     T20LKP_20240716T143749_B8A_60m.jp2
    let tile = product.tile();
    text.expect(product.as_bytes())?;
    text.expect(b".SAFE/GRANULE/L2A_T")?;
    text.expect(&tile)?;
    text.expect(b"_A")?;
    text.digits(6)?;
    text.expect(b"_")?;
    text.digits(8)?;
    text.expect(b"T")?;
    text.digits(6)?;
    text.expect(file.folder())?;
    text.expect(&tile)?;
    text.expect(b"_")?;
    text.expect(product.sensing_time())?;
    text.expect(file.suffix())?;
    text.expect(b"\"}")?;
    Ok(hash)
}

fn parse_hash(digits: &[u8]) -> Result<[u8; 32]> {
    let mut hash = [0; 32];
    for (byte, [high, low]) in hash.iter_mut().zip(digits.as_chunks().0) {
        *byte = hex_digit(*high)? << 4 | hex_digit(*low)?;
    }
    Ok(hash)
}

fn hex_digit(digit: u8) -> Result<u8> {
    match digit {
        b'0'..=b'9' => Ok(digit - b'0'),
        b'a'..=b'f' => Ok(digit - b'a' + 10),
        _ => Err(Error::WrongFile),
    }
}

/// Reads a text from left to right.
pub(crate) struct Text<'a>(&'a [u8]);

impl<'a> Text<'a> {
    pub fn at(message: &'a [u8], position: usize) -> Result<Self> {
        message.get(position..).map(Self).ok_or(Error::WrongFile)
    }

    pub fn take(&mut self, length: usize) -> Result<&'a [u8]> {
        let (taken, rest) = self.0.split_at_checked(length).ok_or(Error::WrongFile)?;
        self.0 = rest;
        Ok(taken)
    }

    pub fn expect(&mut self, expected: &[u8]) -> Result<()> {
        if self.take(expected.len())? == expected {
            Ok(())
        } else {
            Err(Error::WrongFile)
        }
    }

    /// Same, for a name in capital letters that the text writes in small ones.
    pub fn expect_small(&mut self, expected: &[u8]) -> Result<()> {
        let taken = self.take(expected.len())?;
        if taken.iter().zip(expected).all(|(byte, other)| *byte == other.to_ascii_lowercase()) {
            Ok(())
        } else {
            Err(Error::WrongFile)
        }
    }

    /// Start of an entry, until the path of its file: returns the hash.
    pub fn hash_of_path(&mut self) -> Result<[u8; 32]> {
        self.expect(HASH_FIELD)?;
        let hash = parse_hash(self.take(HASH_DIGITS)?)?;
        self.expect(PATH_FIELD)?;
        Ok(hash)
    }

    pub fn digits(&mut self, count: usize) -> Result<()> {
        if self.take(count)?.iter().all(u8::is_ascii_digit) {
            Ok(())
        } else {
            Err(Error::WrongFile)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::{format, string::String};

    const PRODUCT: &str = "S2B_MSIL2A_20240716T143749_N0510_R096_T20LKP_20240716T184539";

    fn entry(product: &str, folder: &str, name: &str) -> String {
        let hash = "0123456789abcdef".repeat(4);
        format!(
            "{{\"hash\":\"{hash}\",\"path\":\"{product}.SAFE/GRANULE/\
             L2A_T20LKP_A038446_20240716T144126/IMG_DATA/{folder}/{name}\"}}"
        )
    }

    #[test]
    fn reads_a_product_name() {
        let product = Product::parse(PRODUCT.as_bytes()).unwrap();
        assert_eq!(&product.tile(), b"20LKP");
        assert_eq!(product.acquired_on(), 20240716);
    }

    #[test]
    fn refuses_other_products() {
        for (name, error) in [
            (PRODUCT.replace("MSIL2A", "MSIL1C"), Error::WrongFile),
            (PRODUCT.replace("S2B", "S3B"), Error::WrongFile),
            (PRODUCT.replace("N0510", "N0214"), Error::UnsupportedProcessing),
            (PRODUCT.replace("N0510", "N0400"), Error::UnsupportedProcessing),
            (PRODUCT.replace("N0510", "N0600"), Error::UnsupportedProcessing),
            (PRODUCT[1..].into(), Error::WrongFile),
        ] {
            assert_eq!(Product::parse(name.as_bytes()), Err(error), "{name}");
        }
    }

    #[test]
    fn reads_only_the_exact_file() {
        let product = Product::parse(PRODUCT.as_bytes()).unwrap();
        let good = entry(PRODUCT, "R60m", "T20LKP_20240716T143749_B8A_60m.jp2");
        let text = format!("[{good},");
        let at = find(text.as_bytes(), File::NearInfrared).unwrap();
        assert_eq!(at, 1);
        let hash = file_hash(text.as_bytes(), at, &product, File::NearInfrared).unwrap();
        assert_eq!(hash[..4], [0x01, 0x23, 0x45, 0x67]);

        let other = "S2A_MSIL2A_20240716T143749_N0510_R096_T20LKP_20240716T184539";
        for wrong in [
            entry(PRODUCT, "R60m", "T20LKP_20240716T143749_B12_60m.jp2"),
            entry(PRODUCT, "R20m", "T20LKP_20240716T143749_B8A_60m.jp2"),
            entry(PRODUCT, "R60m", "T20LKQ_20240716T143749_B8A_60m.jp2"),
            entry(PRODUCT, "R60m", "T20LKP_20240717T143749_B8A_60m.jp2"),
            entry(other, "R60m", "T20LKP_20240716T143749_B8A_60m.jp2"),
        ] {
            let result = file_hash(wrong.as_bytes(), 0, &product, File::NearInfrared);
            assert_eq!(result, Err(Error::WrongFile), "{wrong}");
        }
        for at in [0, 2, 10, text.len(), usize::MAX] {
            let result = file_hash(text.as_bytes(), at, &product, File::NearInfrared);
            assert_eq!(result, Err(Error::WrongFile));
        }
    }
}

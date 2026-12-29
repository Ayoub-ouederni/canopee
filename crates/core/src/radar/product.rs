//! Names of Sentinel-1 images, and their files in the text signed by Copernicus.

use crate::receipt::Text;
use crate::{date, Error, Result};

/// Length of a product name, for example
/// `S1D_IW_GRDH_1SDV_20260816T094836_20260816T094901_004149_007973_29A6`.
pub const PRODUCT_LENGTH: usize = 67;

/// Name of a Sentinel-1 image of the ground at 10 m, in both polarisations, after its format was
/// checked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Product([u8; PRODUCT_LENGTH]);

impl Product {
    pub fn parse(name: &[u8]) -> Result<Self> {
        let name: [u8; PRODUCT_LENGTH] = name.try_into().map_err(|_| Error::WrongFile)?;
        // '9' stands for any digit, 'A' for any capital letter, 'F' for any digit of base 16, a small
        // letter for its capital.
        const SHAPE: &[u8; PRODUCT_LENGTH] =
            b"s1A_iw_grdh_1sdv_99999999t999999_99999999t999999_999999_FFFFFF_FFFF";
        for (byte, shape) in name.iter().zip(SHAPE) {
            let matches = match shape {
                b'9' => byte.is_ascii_digit(),
                b'A' => byte.is_ascii_uppercase(),
                b'F' => matches!(byte, b'0'..=b'9' | b'A'..=b'F'),
                // Small letters and digits stand for themselves. No digit of the shape but 1 does.
                other => *byte == other.to_ascii_uppercase(),
            };
            if !matches {
                return Err(Error::WrongFile);
            }
        }
        date::days(date::number(&name[17..25])).ok_or(Error::WrongFile)?;
        Ok(Self(name))
    }

    pub fn as_bytes(&self) -> &[u8; PRODUCT_LENGTH] {
        &self.0
    }

    /// Day the satellite took the image, as the number `yyyymmdd`.
    pub fn acquired_on(&self) -> u32 {
        date::number(&self.0[17..25])
    }
}

/// How the wave was received: sent vertical, it comes back horizontal from leaves and branches (VH),
/// or vertical (VV).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Band {
    Vh,
    Vv,
}

impl Band {
    pub const ALL: [Band; 2] = [Band::Vh, Band::Vv];

    fn name(self) -> &'static [u8] {
        match self {
            Band::Vh => b"vh",
            Band::Vv => b"vv",
        }
    }
}

/// The files of one band.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum File {
    /// The image itself.
    Measurement,
    /// The numbers that turn its values into the strength of the echo.
    Calibration,
}

impl File {
    fn folder(self) -> &'static [u8] {
        match self {
            File::Measurement => b".SAFE/measurement/",
            File::Calibration => b".SAFE/annotation/calibration/calibration-",
        }
    }

    fn extension(self) -> &'static [u8] {
        match self {
            File::Measurement => b".tiff",
            File::Calibration => b".xml",
        }
    }
}

/// Position of the entry of a file in a receipt. For provers: the contract only checks positions.
pub fn find(message: &[u8], product: &Product, band: Band, file: File) -> Option<usize> {
    (0..message.len()).find(|at| file_hash(message, *at, product, band, file).is_ok())
}

/// BLAKE3 hash of a file, read from the entry at position `at` of a receipt for `product`.
pub fn file_hash(
    message: &[u8],
    at: usize,
    product: &Product,
    band: Band,
    file: File,
) -> Result<[u8; 32]> {
    let mut text = Text::at(message, at)?;
    let hash = text.hash_of_path()?;
    // <product>.SAFE/measurement/
    //     s1d-iw-grd-vh-20260816t094836-20260816t094901-004149-007973-002.tiff
    let name = product.as_bytes();
    text.expect(name)?;
    text.expect(file.folder())?;
    text.expect_small(&name[..3])?;
    text.expect(b"-iw-grd-")?;
    text.expect(band.name())?;
    for part in [17..32, 33..48, 49..55, 56..62] {
        text.expect(b"-")?;
        text.expect_small(&name[part])?;
    }
    text.expect(b"-")?;
    text.digits(3)?;
    text.expect(file.extension())?;
    text.expect(b"\"}")?;
    Ok(hash)
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::{format, string::String};

    const PRODUCT: &str = "S1D_IW_GRDH_1SDV_20260816T094836_20260816T094901_004149_007973_29A6";
    const NAME: &str = "s1d-iw-grd-vh-20260816t094836-20260816t094901-004149-007973-002";

    fn entry(path: &str) -> String {
        format!("{{\"hash\":\"{}\",\"path\":\"{path}\"}}", "0123456789abcdef".repeat(4))
    }

    #[test]
    fn reads_a_product_name() {
        let product = Product::parse(PRODUCT.as_bytes()).unwrap();
        assert_eq!(product.acquired_on(), 20_260_816);
        for wrong in [
            PRODUCT.replace("S1D", "S2D"),
            PRODUCT.replace("GRDH", "GRDM"),
            PRODUCT.replace("1SDV", "1SDH"),
            PRODUCT.replace("_IW_", "_EW_"),
            PRODUCT.replace("0816T0948", "0832T0948"),
            PRODUCT.replace("29A6", "29a6"),
            PRODUCT[1..].into(),
        ] {
            assert_eq!(Product::parse(wrong.as_bytes()), Err(Error::WrongFile), "{wrong}");
        }
    }

    #[test]
    fn reads_only_the_exact_file() {
        let product = Product::parse(PRODUCT.as_bytes()).unwrap();
        let image = entry(&format!("{PRODUCT}.SAFE/measurement/{NAME}.tiff"));
        let scale = format!("{PRODUCT}.SAFE/annotation/calibration/calibration-{NAME}.xml");
        let text = format!("[{},{image}", entry(&scale));
        let find = |band, file| find(text.as_bytes(), &product, band, file);
        assert_eq!(find(Band::Vh, File::Calibration), Some(1));
        let at = find(Band::Vh, File::Measurement).unwrap();
        assert_eq!(&text[at..], image);
        let hash = file_hash(text.as_bytes(), at, &product, Band::Vh, File::Measurement).unwrap();
        assert_eq!(hash[..4], [0x01, 0x23, 0x45, 0x67]);
        assert_eq!(find(Band::Vv, File::Measurement), None);

        let other = PRODUCT.replace("29A6", "29A7");
        for wrong in [
            entry(&format!("{PRODUCT}.SAFE/measurement/{NAME}.tif")),
            entry(&format!("{other}.SAFE/measurement/{NAME}.tiff")),
            entry(&format!("{PRODUCT}.SAFE/measurement/{}.tiff", NAME.replace("s1d", "s1a"))),
            entry(&format!("{PRODUCT}.SAFE/measurement/{}.tiff", NAME.replace("-vh-", "-vv-"))),
            entry(&format!("{PRODUCT}.SAFE/annotation/calibration/noise-{NAME}.xml")),
            entry(&scale),
        ] {
            let read = file_hash(wrong.as_bytes(), 0, &product, Band::Vh, File::Measurement);
            assert_eq!(read, Err(Error::WrongFile), "{wrong}");
        }
    }
}

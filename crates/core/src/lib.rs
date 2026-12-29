//! Reads Sentinel-2 pixels that Copernicus signed, and nothing else.
//!
//! The chain of checks, from the signature to the pixel:
//!
//! 1. [`x509`] shows that a public key belongs to `trace.dataspace.copernicus.eu`;
//! 2. [`rsa`] checks the signature of a receipt with that key;
//! 3. [`receipt`] finds, in the signed text, the BLAKE3 hash of the exact files we need;
//! 4. [`blake3`] checks a few 1 KiB pieces of those files against the hash;
//! 5. [`jp2`] decodes one small window of the image from the checked pieces;
//! 6. [`rule`] says whether each pixel is clear and whether it is forest.
//!
//! The crate has no dependency and no `unsafe`. It runs in the Soroban contract, in the browser and
//! in native tests, so all three always read the same pixels.
#![no_std]
#![forbid(unsafe_code)]

extern crate alloc;

pub mod blake3;
pub mod date;
mod error;
pub mod jp2;
pub mod parcel;
pub mod radar;
pub mod receipt;
pub mod rsa;
pub mod rule;
pub mod x509;

pub use error::Error;

/// Result of every check in this crate.
pub type Result<T> = core::result::Result<T, Error>;

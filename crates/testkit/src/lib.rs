//! Real evidence from `data/`, for the tests of the contracts.
//!
//! The parcels are those of the demo of the web page. Only [`radar::Scene`] makes images of its own.

pub mod dice;
pub mod radar;

use canopee_core::receipt::{find, product, File, PRODUCT_LENGTH};
use canopee_core::x509::Certificate;
use canopee_prover::Pack;
use canopee_reader_interface::{Evidence, ImagePart, Origin, Parcel, Receipt};
use soroban_sdk::testutils::EnvTestConfig;
use soroban_sdk::{Bytes, BytesN, Env, String, Symbol, Vec};
use std::fs;

/// Forest on every clear image from 2019 to 2026.
pub const STANDING: (u32, u32) = (1647, 1224);
/// Forest until 2021, cleared in 2023, 1.3 km from the standing one.
pub const LOST: (u32, u32) = (1644, 1245);
/// Forest until September 2025, cleared in 2026.
pub const CUT: (u32, u32) = (1179, 1614);
/// Forest that seems to be gone on 16 July 2026, under a haze that Copernicus did not see.
pub const HAZE: (u32, u32) = (1612, 1174);
/// Farmland. One clear image out of ten looks like forest.
pub const FIELD: (u32, u32) = (945, 1383);

/// Forest of the east of Pará, that clouds hide from December to April.
pub const RAIN: (u32, u32) = (729, 261);
/// Forest cleared in 2025, 3 km from this one.
pub const CLEARING: (u32, u32) = (783, 279);

/// The photos of the demo that show the first five parcels. The last one is cloudy.
pub const DAYS: [u32; 11] = [
    20190807, 20201010, 20210717, 20230722, 20240716, 20250904, 20260716, 20260731, 20260822,
    20260904, 20261004,
];

/// Days of images signed by each of the four keys.
pub const KEY_DAYS: [u32; 4] = [20230722, 20240716, 20250904, 20260822];

/// An environment without limits: `tests/costs.rs` checks the limits on the compiled contracts.
pub fn env() -> Env {
    let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
    env.cost_estimate().budget().reset_unlimited();
    env.cost_estimate().disable_resource_limits();
    env
}

/// An environment with the limits of the real network, for the contracts of `artifacts/`.
pub fn metered_env() -> Env {
    Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false })
}

/// A compiled contract, exactly as it was deployed.
pub fn artifact(name: &str) -> std::vec::Vec<u8> {
    read(&format!("../artifacts/{name}.wasm"))
}

pub fn read(path: &str) -> std::vec::Vec<u8> {
    let path = format!("{}/../../data/{path}", env!("CARGO_MANIFEST_DIR"));
    fs::read(&path).unwrap_or_else(|error| panic!("{path}: {error}"))
}

/// A square of 81 pixels: 29 hectares.
pub fn parcel(env: &Env, (column, row): (u32, u32)) -> Parcel {
    let tile = if [RAIN, CLEARING].contains(&(column, row)) { "22MDB" } else { "20LKP" };
    Parcel { tile: Symbol::new(env, tile), column, row, width: 9, height: 9 }
}

/// Certificate of the key that signed the image of a day.
pub fn certificate(day: u32) -> std::vec::Vec<u8> {
    let start = match day {
        ..20240515 => "2023-05-16",
        20240515..20250101 => "2024-07-09",
        20250101..20251219 => "2024-12-30",
        _ => "2025-12-19",
    };
    read(&format!("certificates/copernicus-{start}.der"))
}

/// Identifier of the key that signed the image of a day.
pub fn key(env: &Env, day: u32) -> BytesN<32> {
    let der = certificate(day);
    let modulus = Bytes::from_slice(env, Certificate::parse(&der).unwrap().modulus);
    env.crypto().sha256(&modulus).to_bytes()
}

pub fn receipt(env: &Env, day: u32) -> Receipt {
    let message = read(&format!("images/{day}/receipt.txt"));
    let entries = File::ALL.map(|file| find(&message, file).unwrap() as u32);
    Receipt {
        message: Bytes::from_slice(env, &message),
        signature: Bytes::from_slice(env, &read(&format!("images/{day}/receipt.sig"))),
        entries: Vec::from_array(env, entries),
    }
}

/// Complete evidence for a parcel on a day, with the receipt.
pub fn evidence(env: &Env, day: u32, parcel: &Parcel) -> Evidence {
    let message = read(&format!("images/{day}/receipt.txt"));
    let name = product(&message, find(&message, File::Classes).unwrap()).unwrap();
    let name: &[u8; PRODUCT_LENGTH] = name.as_bytes();
    Evidence {
        product: String::from_str(env, std::str::from_utf8(name).unwrap()),
        key: key(env, day),
        origin: Origin::Signed(receipt(env, day)),
        classes: part(env, day, "classes", parcel),
        near: part(env, day, "near", parcel),
        short: part(env, day, "short", parcel),
    }
}

fn part(env: &Env, day: u32, name: &str, parcel: &Parcel) -> ImagePart {
    let pack = Pack::from_bytes(&read(&format!("images/{day}/{name}.pack"))).unwrap();
    let window = parcel.area().window(pack.kind);
    let small = pack.keep(&[window]).unwrap();
    let spans: std::vec::Vec<u8> = small
        .spans
        .iter()
        .flat_map(|span| [span.start.to_be_bytes(), span.end.to_be_bytes()].concat())
        .collect();
    ImagePart {
        chunks: small.chunks,
        spans: Bytes::from_slice(env, &spans),
        data: Bytes::from_slice(env, &small.data),
        siblings: Bytes::from_slice(env, &small.siblings),
        header: small.header,
        tiles: Vec::from_slice(env, &small.tiles_of(&window).unwrap()),
    }
}

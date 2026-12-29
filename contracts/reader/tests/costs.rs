//! Cost of the compiled contract, on the images and parcels of the demo.
//!
//! `cargo test -p canopee-reader --test costs -- --nocapture` prints the table.

use canopee_reader_interface::{Origin, Parcel, ReaderClient};
use canopee_testkit::{self as testkit, DAYS, LOST, STANDING};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{Address, Bytes};

/// What we allow for a parcel of 29 hectares. The network allows 400 million.
const LIMIT: i64 = 200_000_000;

#[test]
fn a_check_fits_in_one_transaction() {
    let env = testkit::metered_env();
    env.ledger().set_timestamp(1_798_502_400);
    let admin = Address::generate(&env);
    let id = env.register(testkit::artifact("canopee_reader").as_slice(), (&admin, 0u64));
    let reader = ReaderClient::new(&env, &id);
    let cost = || env.cost_estimate().resources().instructions;
    for year in [2023, 2024, 2025, 2026] {
        let der = Bytes::from_slice(&env, &testkit::certificate(year * 10_000));
        reader.add_certificate(&der);
        println!("certificate of {year}: {} M", cost() / 1_000_000);
        assert!(cost() < LIMIT);
    }
    for place in [STANDING, LOST] {
        for day in DAYS {
            let mut line = format!("{day} {place:?}");
            for side in [9, 16, 24] {
                let parcel = Parcel { width: side, height: side, ..testkit::parcel(&env, place) };
                let mut evidence = testkit::evidence(&env, day, &parcel);
                if side > 9 || place == LOST {
                    evidence.origin = Origin::Recorded;
                }
                env.cost_estimate().budget().reset_unlimited();
                reader.observe(&evidence, &parcel);
                line += &format!("  {side}: {} M", cost() / 1_000_000);
                assert!(side > 9 || cost() < LIMIT, "{line}");
            }
            println!("{line}");
        }
    }
}

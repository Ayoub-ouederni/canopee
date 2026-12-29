//! Cost of the compiled contracts for the whole life of an agreement.
//!
//! `cargo test -p canopee-agreement --test costs -- --nocapture` prints the table.

use canopee_agreement::{AgreementContractClient, Picture, Terms};
use canopee_reader_interface::{Origin, ReaderClient};
use canopee_testkit::{self as testkit, LOST};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{Address, Bytes, Vec};

/// What we allow for a parcel of 29 hectares. The network allows 400 million.
const LIMIT: i64 = 250_000_000;

#[test]
fn every_step_fits_in_one_transaction() {
    let env = testkit::metered_env();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_798_502_400);
    let step = |name: &str| {
        let used = env.cost_estimate().resources();
        println!(
            "{name:28} {:>4} M instructions, {:>3} KiB written, {:>2} MiB of memory",
            used.instructions / 1_000_000,
            used.write_bytes / 1024,
            used.mem_bytes >> 20
        );
        assert!(used.instructions < LIMIT, "{name}");
    };

    let [admin, payer, village, reporter] = core::array::from_fn(|_| Address::generate(&env));
    let reader = env.register(testkit::artifact("canopee_reader").as_slice(), (&admin, 0u64));
    for year in [2023, 2024, 2025, 2026] {
        let der = Bytes::from_slice(&env, &testkit::certificate(year * 10_000));
        ReaderClient::new(&env, &reader).add_certificate(&der, &None);
    }
    let code = testkit::artifact("canopee_agreement");
    let agreement = env.register(code.as_slice(), (&reader, 60u64));
    let agreement = AgreementContractClient::new(&env, &agreement);
    let token = env.register_stellar_asset_contract_v2(admin).address();
    StellarAssetClient::new(&env, &token).mint(&payer, &1_000);

    let parcel = testkit::parcel(&env, LOST);
    let mut references = Vec::new(&env);
    let mut pictures = Vec::new(&env);
    for day in [20190807, 20201010, 20210717] {
        let mut evidence = testkit::evidence(&env, day, &parcel);
        ReaderClient::new(&env, &reader).observe(&evidence, &parcel);
        step(&format!("first use of image {day}"));
        references
            .push_back(Picture { product: evidence.product.clone(), key: evidence.key.clone() });
        evidence.origin = Origin::Recorded;
        pictures.push_back(evidence);
    }
    agreement.record(&parcel, &pictures);
    step("three references");
    let terms = Terms {
        payer,
        beneficiary: village,
        token,
        references,
        first_day: 20260101,
        last_day: 20260930,
        amount: 900,
        advance_bps: 2_000,
        bounty: 100,
        answer_time: 60,
        search_time: 60,
        parcel: parcel.clone(),
    };
    let id = agreement.create(&terms, &0);
    step("create");
    agreement.submit(&id, &testkit::evidence(&env, 20260822, &parcel), &reporter);
    step("submit a picture");
    env.ledger().set_timestamp(1_798_502_400 + 60);
    agreement.settle(&id);
    step("settle a loss");
}

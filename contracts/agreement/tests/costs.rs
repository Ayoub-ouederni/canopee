//! Cost of the compiled contracts for the whole life of an agreement.
//!
//! `cargo test -p canopee-agreement --test costs -- --nocapture` prints the table.

mod world;

use canopee_agreement::{AgreementContractClient, Readers, Terms};
use canopee_reader_interface::radar::{Band, RadarReaderClient};
use canopee_reader_interface::{Parcel, Picture, ReaderClient};
use canopee_testkit::radar::{key, Pass, Scene};
use canopee_testkit::{self as testkit, LOST, STANDING};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{Address, Bytes, Env, Vec};
use world::DAY;

/// What we allow. The network allows 400 million instructions, 132,096 bytes written, 65,536 bytes
/// in an entry, and 16,384 bytes of events.
const LIMIT: i64 = 250_000_000;
const WRITTEN: u32 = 100_000;
/// 29 December 2026.
const NOW: u64 = 1_798_502_400;

struct World {
    env: Env,
    reader: ReaderClient<'static>,
    radar: RadarReaderClient<'static>,
    agreement: AgreementContractClient<'static>,
    token: Address,
    payer: Address,
}

fn real_world() -> World {
    let env = testkit::metered_env();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let [admin, payer] = core::array::from_fn(|_| Address::generate(&env));
    let photos = env.register(testkit::artifact("canopee_reader").as_slice(), (&admin, 0u64));
    let reader = ReaderClient::new(&env, &photos);
    for day in testkit::KEY_DAYS {
        let der = Bytes::from_slice(&env, &testkit::certificate(day));
        reader.add_certificate(&der, &None);
    }
    reader.propose_key(&key(&env, false).modulus, &20_301_231);
    let radar = env.register(testkit::artifact("canopee_radar").as_slice(), (&photos,));
    let readers = Readers { photos, radar: radar.clone() };
    let code = testkit::artifact("canopee_agreement");
    let agreement = env.register(code.as_slice(), (readers, 60u64));
    let token = env.register_stellar_asset_contract_v2(admin).address();
    StellarAssetClient::new(&env, &token).mint(&payer, &10_000);
    let (radar, agreement) =
        (RadarReaderClient::new(&env, &radar), AgreementContractClient::new(&env, &agreement));
    World { env, reader, radar, agreement, token, payer }
}

/// Prints what the last call used, and checks the limits.
fn step(env: &Env, name: &str) {
    let used = env.cost_estimate().resources();
    println!(
        "{name:28} {:>4} M instructions, {:>3} entries and {:>6} bytes written",
        used.instructions / 1_000_000,
        used.write_entries,
        used.write_bytes,
    );
    assert!(used.instructions < LIMIT && used.write_bytes < WRITTEN, "{name}");
}

impl World {
    fn read(&self, day: u32, parcel: &Parcel) -> Picture {
        let evidence = testkit::evidence(&self.env, day, parcel);
        self.reader.read(&evidence, parcel);
        Picture { product: evidence.product, key: evidence.key }
    }

    fn terms(&self, land: Vec<Parcel>, references: Vec<Picture>, radar: bool) -> Terms {
        Terms {
            payer: self.payer.clone(),
            beneficiary: Address::generate(&self.env),
            token: self.token.clone(),
            land,
            references,
            first_day: 20_260_101,
            last_day: 20_260_930,
            evergreen: true,
            amount: 900,
            advance_bps: 2_000,
            bounty: 100,
            answer_time: 60,
            radar,
            despite_losses: false,
        }
    }
}

/// A parcel of 29 hectares on real images: a part of it is lost.
#[test]
fn every_step_fits_in_one_transaction() {
    let world = real_world();
    let env = &world.env;
    let parcel = testkit::parcel(env, LOST);
    let references = [20190807, 20201010, 20210717].map(|day| world.read(day, &parcel));
    let references = Vec::from_array(env, references);
    let land = Vec::from_array(env, [parcel.clone()]);
    env.cost_estimate().budget().reset_default();
    let terms = world.terms(land, references, false);
    let terms = Terms { first_day: 20_220_801, last_day: 20_230_731, ..terms };
    let id = world.agreement.create(&terms, &0);
    step(env, "create, one parcel");
    env.cost_estimate().budget().reset_unlimited();
    let picture = world.read(20230722, &parcel);
    let reporter = Address::generate(env);
    world.agreement.submit(&id, &0, &picture, &reporter);
    step(env, "submit a picture");
    env.ledger().set_timestamp(NOW + 120);
    world.agreement.settle(&id, &Vec::from_array(env, [0]));
    step(env, "settle");
}

/// Nine images, and the forest did not move.
#[test]
fn the_radar_fits_in_one_transaction() {
    let world = real_world();
    let env = &world.env;
    let parcel = testkit::parcel(env, STANDING);
    let photos = [20230722, 20240716, 20250904].map(|day| world.read(day, &parcel));
    let land = Vec::from_array(env, [parcel.clone()]);
    let terms = world.terms(land, Vec::from_array(env, photos), true);
    let id = world.agreement.create(&terms, &0);
    world.agreement.accept_key(&id, &canopee_testkit::radar::key_id(env));

    env.cost_estimate().budget().reset_unlimited();
    let read = |day: u32| {
        let scene = Scene::new(day, Pass::Down, |_, _, _| -10.0);
        for band in [Band::Vh, Band::Vv] {
            for evidence in scene.evidence(env, &parcel, band, 1) {
                world.radar.read(&evidence, &parcel);
            }
        }
        scene.picture(env)
    };
    let references = [20230810, 20230903, 20240804, 20240828, 20250811, 20250904].map(read);
    let passes = [20260730, 20260823, 20260916].map(read);
    step(env, "last line of a radar image");
    env.cost_estimate().budget().reset_default();
    let kept = world.agreement.submit_radar(
        &id,
        &0,
        &Vec::from_array(env, passes),
        &Vec::from_array(env, references),
    );
    step(env, "submit nine radar images");
    assert_eq!((kept.kept, kept.unseen), (81, 0));
    env.ledger().set_timestamp(NOW + 60 * DAY);
    world.agreement.settle(&id, &Vec::from_array(env, [0]));
    step(env, "settle");
}

/// The largest agreement: 10,000 hectares in 50 parcels. The images of the demo do not cover it, so a
/// stand-in answers for the reader, and its own cost is included.
#[test]
fn a_large_forest_fits_in_one_transaction() {
    let world = world::World::new();
    let (env, first) = (&world.env, world.land().get_unchecked(0));
    // A parcel must not cross the edges of the tiles in the images: every 192 and 256 pixels.
    let parcel = |plot: u32| Parcel {
        column: 64 * (plot % 10 / 2) + 24 * (plot % 2),
        row: 64 * (plot / 10),
        width: 24,
        height: 24,
        ..first.clone()
    };
    let land = Vec::from_iter(env, (0..50).map(parcel));
    let references = world.references(&land, &[20240915, 20251115, 20260110]);
    let terms = Terms { land: land.clone(), references, amount: 900_000, ..world.terms() };
    let code = testkit::artifact("canopee_agreement");
    let agreement = env.register(code.as_slice(), (world::readers(&world.reader.address), DAY));
    let agreement = AgreementContractClient::new(env, &agreement);
    let id = agreement.create(&terms, &0);
    step(env, "create, 50 large parcels");

    world.at(340);
    let mut most = (0, 0, 0);
    for (plot, day) in
        (0..50).flat_map(|plot| [20271001, 20271101, 20271120].map(|day| (plot, day)))
    {
        let gone = if day == 20271001 { 0..288 } else { 0..200 };
        let picture = world.signed_by(1, true, &land, day, 288..576, gone);
        agreement.submit(&id, &plot, &picture, &world.reporter);
        let used = env.cost_estimate().resources();
        most = most.max((used.instructions, used.write_entries, used.write_bytes));
    }
    println!("submit, at most: {most:?}");
    world.at(700);
    for some in [1, 5, 10] {
        let plots = Vec::from_iter(env, (0..some).map(|plot| some + plot));
        agreement.settle(&id, &plots);
        step(env, &format!("settle {some} large parcels"));
    }
}

/// Someone floods an agreement to block its money: every day of the year, a picture that proves the
/// loss of a new pixel, under another name each time, on a parcel that lies on four squares of the
/// memory. The money must still move, and a large agreement must still fit on this land.
#[test]
fn nobody_can_flood_an_agreement() {
    let world = world::World::new();
    let env = &world.env;
    let first = world.land().get_unchecked(0);
    let parcel = Parcel { column: 52, row: 23, width: 24, height: 24, ..first.clone() };
    let land = Vec::from_array(env, [parcel.clone()]);
    let code = testkit::artifact("canopee_agreement");
    let agreement = env.register(code.as_slice(), (world::readers(&world.reader.address), DAY));
    let agreement = AgreementContractClient::new(env, &agreement);
    // Photos of all seasons, so that the memory of the land keeps every loss.
    let seasons = [20210114, 20220315, 20230515, 20240715, 20250914, 20261114];
    let references = world.references(&land, &seasons);
    let terms = Terms { land: land.clone(), references, amount: 800_000, ..world.terms() };
    let terms = Terms { bounty: 99_999, radar: true, ..terms };
    let id = agreement.create(&terms, &0);

    world.at(364);
    let mut most = (0, 0, 0);
    for at in 0..365 + 60 {
        let day = world::day(at);
        // After the period, a picture can only confirm the last losses, or show the forest.
        let gone = if at < 365 { at..at + 1 } else { 340..365 };
        let picture = world.signed_by(1, true, &land, day, 504..576, gone);
        agreement.submit(&id, &0, &picture, &Address::generate(env));
        let used = env.cost_estimate().resources();
        most = most.max((used.instructions, used.write_entries, used.write_bytes));
    }
    println!("submit, at most: {most:?}");
    assert!(most.0 < LIMIT && most.2 < 65_536);
    assert_eq!(agreement.plot(&id, &0).unwrap().sights.len(), 425);
    world.at(700);
    let outcome = agreement.settle(&id, &Vec::from_array(env, [0])).get_unchecked(0);
    step(env, "settle after a flood");
    assert_eq!((outcome.kept, outcome.lost), (72, 365));
    println!("{} bytes of events", env.cost_estimate().resources().contract_events_size_bytes);
    assert_eq!(world::count(&agreement.lost(&parcel)), 365);

    // Everywhere on these four squares, except on the lost land.
    let around = (0..49).map(|plot| (16 * (plot % 7), 16 * (plot / 7)));
    let around =
        around.filter(|(column, row)| !(48..=64).contains(column) || !(16..=32).contains(row));
    let around =
        around.map(|(column, row)| Parcel { column, row, width: 16, height: 16, ..first.clone() });
    let land = Vec::from_iter(env, around);
    let references = world.references(&land, &seasons[3..]);
    agreement.create(&Terms { land, references, amount: 90_000, bounty: 100, ..terms }, &1);
    step(env, "create next to it");
}

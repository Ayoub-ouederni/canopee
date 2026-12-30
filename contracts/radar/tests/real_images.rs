//! The radar reader with the real signed images of the demo, and with random damage to them.

use canopee_radar::{RadarContract, RadarContractClient};
use canopee_reader::ReaderContract;
use canopee_reader_interface::radar::{Band, Comparison, Pieces, RadarEvidence, RadarOrigin};
use canopee_reader_interface::{Parcel, Picture, ReaderClient};
use canopee_testkit::dice::{stories, Dice};
use canopee_testkit::radar::{echo, PASSES, REFERENCES};
use canopee_testkit::{self as testkit, CLEARING, RAIN};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{Address, Bytes, Env, Vec};

/// 29 December 2026.
const NOW: u64 = 1_798_502_400;
const BANDS: [Band; 2] = [Band::Vh, Band::Vv];

struct World {
    env: Env,
    radar: RadarContractClient<'static>,
}

fn world() -> World {
    let env = testkit::env();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let reader = env.register(ReaderContract, (Address::generate(&env), 30 * 86_400u64));
    for day in testkit::KEY_DAYS {
        let der = Bytes::from_slice(&env, &testkit::certificate(day));
        ReaderClient::new(&env, &reader).add_certificate(&der, &None);
    }
    let radar = env.register(RadarContract, (reader,));
    World { radar: RadarContractClient::new(&env, &radar), env }
}

impl World {
    fn parcel(&self, place: (u32, u32)) -> Parcel {
        testkit::parcel(&self.env, place)
    }

    fn read(&self, days: &[u32], place: (u32, u32)) -> Vec<Picture> {
        let pictures = days.iter().map(|day| {
            for band in BANDS {
                let evidence = echo(&self.env, *day, place, band);
                assert_eq!(self.radar.read(&evidence, &self.parcel(place)), 0);
            }
            let evidence = echo(&self.env, *day, place, Band::Vh);
            Picture { product: evidence.product, key: evidence.key }
        });
        Vec::from_iter(&self.env, pictures)
    }
}

/// From January to March 2026, clouds hide both parcels.
#[test]
fn tells_a_forest_from_a_clearing_under_the_clouds() {
    let world = world();
    for (place, expected) in [(RAIN, 71), (CLEARING, 1_313)] {
        let comparison = Comparison {
            parcel: world.parcel(place),
            passes: world.read(&PASSES, place),
            references: world.read(&REFERENCES, place),
            forest: Bytes::from_array(&world.env, &[0xff; 11]),
        };
        let change = world.radar.change(&comparison);
        assert_eq!(change.amount, expected);
    }
}

fn damage_pieces(dice: &mut Dice, pieces: &mut Pieces) {
    match dice.roll(4) {
        0 => dice.shift(&mut pieces.chunks),
        1 => dice.damage(&mut pieces.spans),
        2 => dice.damage(&mut pieces.data),
        _ => dice.damage(&mut pieces.siblings),
    }
}

fn damage(dice: &mut Dice, evidence: &mut RadarEvidence) {
    match dice.roll(6) {
        0 => damage_pieces(dice, &mut evidence.image),
        1 => damage_pieces(dice, &mut evidence.calibration),
        2 => {
            let chosen = dice.roll(8) as usize;
            dice.shift(testkit::radar::window_numbers(evidence).into_iter().nth(chosen).unwrap());
        }
        3 => evidence.band = if evidence.band == Band::Vh { Band::Vv } else { Band::Vh },
        _ => {
            let RadarOrigin::Signed(receipt) = &mut evidence.origin else { unreachable!() };
            match dice.roll(3) {
                0 => dice.damage(&mut receipt.message),
                1 => dice.damage(&mut receipt.signature),
                _ => dice.shift_one(&mut receipt.entries),
            }
        }
    }
}

/// Whatever the damage, the reader says why it refuses, or finds exactly the same echo. It never
/// stops without a reason, and never believes something else.
#[test]
fn damaged_evidence_never_changes_the_echo() {
    let (mut refused, mut harmless) = (0, 0);
    let world = world();
    let parcel = world.parcel(RAIN);
    let good = echo(&world.env, PASSES[0], RAIN, Band::Vh);
    let picture = Picture { product: good.product.clone(), key: good.key.clone() };
    world.radar.read(&good, &parcel);
    let expected = world.radar.level(&parcel, &picture, &Band::Vh);
    assert!(expected.is_some());
    for (story, mut dice) in stories(400) {
        // A contract that has read nothing.
        let radar = world.env.register(RadarContract, (world.radar.keys(),));
        let radar = RadarContractClient::new(&world.env, &radar);
        let mut evidence = good.clone();
        for _ in 0..1 + dice.roll(2) {
            damage(&mut dice, &mut evidence);
        }
        match radar.try_read(&evidence, &parcel) {
            Ok(left) => {
                harmless += 1;
                if left == Ok(0) && evidence.band == Band::Vh {
                    assert_eq!(radar.level(&parcel, &picture, &Band::Vh), expected, "{story}");
                }
            }
            Err(Ok(_)) => refused += 1,
            Err(Err(error)) => panic!("story {story}: {error:?}"),
        }
        world.env.cost_estimate().budget().reset_unlimited();
    }
    assert!(refused > 10 * harmless, "{refused} refused, {harmless} harmless");
}

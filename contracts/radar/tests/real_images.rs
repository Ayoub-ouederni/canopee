//! The radar reader with the real signed images of the demo, and with random damage to them.

use canopee_radar::{RadarContract, RadarContractClient};
use canopee_reader::ReaderContract;
use canopee_reader_interface::radar::{Band, Comparison, Pieces, RadarEvidence, RadarOrigin};
use canopee_reader_interface::{Parcel, Picture, ReaderClient};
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

/// The same numbers at each run (xorshift).
struct Dice(u64);

impl Dice {
    fn roll(&mut self, faces: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 33) as u32 % faces
    }

    /// Changes, removes or adds one byte.
    fn damage(&mut self, bytes: &mut Bytes) {
        let at = self.roll(bytes.len());
        match self.roll(6) {
            0 => bytes.remove_unchecked(at),
            1 => bytes.insert(at, self.roll(256) as u8),
            _ => bytes.set(at, bytes.get_unchecked(at) ^ (1 << self.roll(8))),
        }
    }

    /// A number close to a good one, or any other.
    fn shift(&mut self, number: &mut u32) {
        let change = 1 + self.roll(3);
        *number = match self.roll(4) {
            0 => number.wrapping_add(change),
            1 => number.wrapping_sub(change),
            2 => self.roll(u32::MAX),
            _ => u32::MAX - self.roll(3),
        };
    }

    fn damage_pieces(&mut self, pieces: &mut Pieces) {
        match self.roll(4) {
            0 => self.shift(&mut pieces.chunks),
            1 => self.damage(&mut pieces.spans),
            2 => self.damage(&mut pieces.data),
            _ => self.damage(&mut pieces.siblings),
        }
    }

    fn damage_evidence(&mut self, evidence: &mut RadarEvidence) {
        match self.roll(6) {
            0 => self.damage_pieces(&mut evidence.image),
            1 => self.damage_pieces(&mut evidence.calibration),
            2 => {
                let window = &mut evidence.window;
                let numbers = [
                    &mut window.row,
                    &mut window.column,
                    &mut window.height,
                    &mut window.width,
                    &mut window.point,
                    &mut evidence.first_line,
                    &mut evidence.lines,
                    &mut evidence.gains,
                ];
                let chosen = self.roll(8) as usize;
                self.shift(numbers.into_iter().nth(chosen).unwrap());
            }
            3 => evidence.band = if evidence.band == Band::Vh { Band::Vv } else { Band::Vh },
            _ => {
                let RadarOrigin::Signed(receipt) = &mut evidence.origin else { unreachable!() };
                match self.roll(3) {
                    0 => self.damage(&mut receipt.message),
                    1 => self.damage(&mut receipt.signature),
                    _ => {
                        let at = self.roll(4);
                        let mut entry = receipt.entries.get_unchecked(at);
                        self.shift(&mut entry);
                        receipt.entries.set(at, entry);
                    }
                }
            }
        }
    }
}

/// Whatever the damage, the reader says why it refuses, or finds exactly the same echo. It never
/// stops without a reason, and never believes something else.
///
/// `CANOPEE_STORIES=5000 cargo test --release -p canopee-radar --test real_images` tries more.
#[test]
fn damaged_evidence_never_changes_the_echo() {
    let count = std::env::var("CANOPEE_STORIES").ok().and_then(|count| count.parse().ok());
    let mut dice = Dice(0x9e37_79b9_7f4a_7c15);
    let (mut refused, mut harmless) = (0, 0);
    let world = world();
    let parcel = world.parcel(RAIN);
    let good = echo(&world.env, PASSES[0], RAIN, Band::Vh);
    let picture = Picture { product: good.product.clone(), key: good.key.clone() };
    world.radar.read(&good, &parcel);
    let expected = world.radar.level(&parcel, &picture, &Band::Vh);
    assert!(expected.is_some());
    for story in 0..count.unwrap_or(400) {
        // A contract that has read nothing.
        let radar = world.env.register(RadarContract, (world.radar.keys(),));
        let radar = RadarContractClient::new(&world.env, &radar);
        let mut evidence = good.clone();
        for _ in 0..1 + dice.roll(2) {
            dice.damage_evidence(&mut evidence);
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

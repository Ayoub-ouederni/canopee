//! The radar reader with small images made for the tests: see `canopee_testkit::radar`.

use canopee_radar::{RadarContract, RadarContractClient};
use canopee_reader_interface::radar::{
    Band, Change, Comparison, Level, RadarEvidence, RadarOrigin, Window,
};
use canopee_reader_interface::{Key, Parcel, Picture, ReaderError};
use canopee_testkit as testkit;
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::{contract, contractimpl, vec, Bytes, BytesN, Env, Vec};
use testkit::radar::{key, key_id, Pass, Scene};

/// 1 January 2027.
const NEW_YEAR: u64 = 1_798_761_600;
/// Echo of a dense forest.
const FOREST: fn(Band, i64, i64) -> f64 = |band, _, _| match band {
    Band::Vh => -13.0,
    Band::Vv => -7.0,
};

/// Stands for the reader of photos, which knows the keys.
#[contract]
struct Keys;

#[contractimpl]
impl Keys {
    pub fn set(env: Env, key: Key) {
        env.storage().instance().set(&0, &key);
    }

    pub fn key(env: Env, id: BytesN<32>) -> Option<Key> {
        let key: Option<Key> = env.storage().instance().get(&0);
        key.filter(|key| env.crypto().sha256(&key.modulus).to_bytes() == id)
    }
}

struct World {
    env: Env,
    keys: KeysClient<'static>,
    radar: RadarContractClient<'static>,
}

impl World {
    fn new() -> Self {
        let env = testkit::env();
        env.ledger().set_timestamp(NEW_YEAR);
        let keys = env.register(Keys, ());
        let radar = env.register(RadarContract, (keys.clone(),));
        let keys = KeysClient::new(&env, &keys);
        keys.set(&key(&env, true));
        Self { radar: RadarContractClient::new(&env, &radar), keys, env }
    }

    /// A second contract that has read nothing yet.
    fn other(&self) -> Self {
        let radar = self.env.register(RadarContract, (self.keys.address.clone(),));
        let keys = KeysClient::new(&self.env, &self.keys.address);
        Self { radar: RadarContractClient::new(&self.env, &radar), keys, env: self.env.clone() }
    }

    fn parcel(&self) -> Parcel {
        testkit::parcel(&self.env, testkit::STANDING)
    }

    fn read(&self, scene: &Scene, parcel: &Parcel) -> Picture {
        for band in [Band::Vh, Band::Vv] {
            let mut left = 0;
            for evidence in scene.evidence(&self.env, parcel, band, 1) {
                left = self.radar.read(&evidence, parcel);
            }
            assert_eq!(left, 0);
        }
        scene.picture(&self.env)
    }

    fn refuse(&self, evidence: &RadarEvidence, parcel: &Parcel, error: ReaderError) {
        assert_eq!(self.radar.try_read(evidence, parcel), Err(Ok(error)));
    }

    /// The first evidence for the usual parcel, all lines at once.
    fn evidence(&self, scene: &Scene) -> RadarEvidence {
        scene.evidence(&self.env, &self.parcel(), Band::Vh, 1).remove(0)
    }

    fn compare(&self, comparison: &Comparison) -> Result<Change, ReaderError> {
        match self.radar.try_change(comparison) {
            Ok(change) => Ok(change.unwrap()),
            Err(error) => Err(error.unwrap()),
        }
    }
}

fn decibels(level: &Level) -> std::vec::Vec<f64> {
    let bytes = level.levels.to_alloc_vec();
    bytes.chunks(2).map(|two| i16::from_be_bytes([two[0], two[1]]) as f64 / 100.0).collect()
}

fn scene() -> Scene {
    // Each pixel has its own echo, so that a mistake of one pixel shows.
    Scene::new(20_260_816, Pass::Down, |band, column, row| {
        FOREST(band, column, row) + (column * 7 + row * 3).rem_euclid(11) as f64 / 2.0
    })
}

#[test]
fn measures_the_echo_of_each_pixel() {
    let world = World::new();
    let (scene, parcel) = (scene(), world.parcel());
    let picture = world.read(&scene, &parcel);
    for band in [Band::Vh, Band::Vv] {
        let level = world.radar.level(&parcel, &picture, &band).unwrap();
        assert_eq!((level.acquired_on, level.certified), (20_260_816, true));
        assert!((290..312).contains(&level.view), "{}", level.view);
        for (pixel, level) in (0..).zip(decibels(&level)) {
            let (column, row): (i64, i64) = (1647 + pixel % 9, 1224 + pixel / 9);
            let expected = FOREST(band, 0, 0) + (column * 7 + row * 3).rem_euclid(11) as f64 / 2.0;
            assert!((level - expected).abs() < 0.08, "{band:?} {pixel}: {level} {expected}");
        }
    }
    assert!(world.radar.is_recorded(&picture.product, &picture.key));
}

#[test]
fn lines_can_come_in_several_steps_and_from_several_people() {
    let world = World::new();
    let (env, scene, parcel) = (&world.env, scene(), world.parcel());
    let picture = world.read(&scene, &parcel);
    let whole = world.radar.level(&parcel, &picture, &Band::Vh).unwrap();

    let other = world.other();
    let three = scene.evidence(env, &parcel, Band::Vh, 3);
    let two = scene.evidence(env, &parcel, Band::Vh, 2);
    let height = three[0].window.height;
    // Nothing is known of this image yet.
    other.refuse(&three[1], &parcel, ReaderError::ReceiptNeeded);
    let third = three[0].lines;
    assert_eq!(other.radar.read(&three[0], &parcel), height - third);
    other.refuse(&three[2], &parcel, ReaderError::LinesMissing);
    // Someone else cut the image in two. Lines that are already known are ignored.
    assert_eq!(other.radar.read(&two[0], &parcel), height - two[0].lines);
    assert_eq!(other.radar.read(&three[0], &parcel), height - two[0].lines);
    assert_eq!(other.radar.level(&parcel, &picture, &Band::Vh), None);
    assert_eq!(other.radar.read(&three[1], &parcel), height - 2 * third);
    assert_eq!(other.radar.read(&two[1], &parcel), 0);
    assert_eq!(other.radar.level(&parcel, &picture, &Band::Vh).unwrap(), whole);
    assert_eq!(other.radar.read(&three[0], &parcel), 0);
    // The other band and the parcel next to it are not known.
    assert_eq!(other.radar.level(&parcel, &picture, &Band::Vv), None);
    let next = Parcel { column: parcel.column + 1, ..parcel };
    assert_eq!(other.radar.level(&next, &picture, &Band::Vh), None);
}

#[test]
fn refuses_a_false_image() {
    let world = World::new();
    let (env, scene, parcel) = (&world.env, scene(), world.parcel());
    let good = world.evidence(&scene);

    let change = |bytes: &Bytes, at: u32| {
        let mut bytes = bytes.clone();
        bytes.set(at, bytes.get(at).unwrap() ^ 1);
        bytes
    };
    for at in [0, 1_500, good.image.data.len() - 1] {
        let mut bad = good.clone();
        bad.image.data = change(&good.image.data, at);
        world.refuse(&bad, &parcel, ReaderError::ImageModified);
    }
    let mut bad = good.clone();
    bad.calibration.data = change(&good.calibration.data, 40);
    world.refuse(&bad, &parcel, ReaderError::ImageModified);

    // The files of the other band are signed too, but they are not these ones.
    let other = scene.evidence(env, &parcel, Band::Vv, 1).remove(0);
    let bad = RadarEvidence { image: other.image, ..good.clone() };
    world.refuse(&bad, &parcel, ReaderError::ImageModified);
    let bad = RadarEvidence { calibration: other.calibration, ..good.clone() };
    world.refuse(&bad, &parcel, ReaderError::ImageModified);
    let bad = RadarEvidence { band: Band::Vv, ..good.clone() };
    world.refuse(&bad, &parcel, ReaderError::ImageModified);

    // Another image, with the receipt of this one.
    let product = Scene::new(20_260_828, Pass::Down, FOREST).picture(env).product;
    world.refuse(&RadarEvidence { product, ..good.clone() }, &parcel, ReaderError::WrongFile);

    let RadarOrigin::Signed(receipt) = good.origin.clone() else { unreachable!() };
    let mut bad = receipt.clone();
    bad.message = change(&receipt.message, 30);
    let bad = RadarEvidence { origin: RadarOrigin::Signed(bad), ..good.clone() };
    world.refuse(&bad, &parcel, ReaderError::ReceiptModified);
    let mut bad = receipt.clone();
    bad.entries = vec![env, bad.entries.get(2).unwrap(), 0, 0, 0];
    let bad = RadarEvidence { origin: RadarOrigin::Signed(bad), ..good.clone() };
    world.refuse(&bad, &parcel, ReaderError::WrongFile);
    assert!(!world.radar.is_recorded(&good.product, &good.key));
    assert_eq!(world.radar.read(&good, &parcel), 0);
}

#[test]
fn refuses_a_window_that_does_not_show_the_whole_parcel() {
    let world = World::new();
    let (scene, parcel) = (scene(), world.parcel());
    let good = world.evidence(&scene);
    let Window { row, column, height, width, point } = good.window;
    for window in [
        Window { row: row + 6, height: height - 6, ..good.window },
        Window { height: height - 6, ..good.window },
        Window { column: column + 6, width: width - 6, ..good.window },
        Window { width: width - 6, ..good.window },
        Window { width: 2, ..good.window },
        Window { width: 401, ..good.window },
        Window { width: u32::MAX, ..good.window },
        Window { point: point + 1, ..good.window },
        Window { point: 1_000, ..good.window },
    ] {
        let bad = RadarEvidence { window, ..good.clone() };
        world.refuse(&bad, &parcel, ReaderError::ParcelElsewhere);
    }
    // Lines that were announced but not given.
    let mut some = scene.evidence(&world.env, &parcel, Band::Vh, 2).remove(0);
    some.lines += 10;
    world.refuse(&some, &parcel, ReaderError::MissingPiece);
    // A parcel out of the image, and one of another tile.
    let far = Parcel { column: parcel.column + 60, ..parcel.clone() };
    world.refuse(&good, &far, ReaderError::ParcelElsewhere);
    let north = Parcel { tile: soroban_sdk::symbol_short!("20LKQ"), ..parcel.clone() };
    world.refuse(&good, &north, ReaderError::ParcelElsewhere);
    let strange = Parcel { tile: soroban_sdk::symbol_short!("forest"), ..parcel.clone() };
    world.refuse(&good, &strange, ReaderError::ParcelElsewhere);
    let large = Parcel { width: 25, ..parcel };
    world.refuse(&good, &large, ReaderError::InvalidParcel);
}

#[test]
fn any_window_gives_the_same_level() {
    let world = World::new();
    let (scene, parcel) = (scene(), world.parcel());
    let picture = world.read(&scene, &parcel);
    let level = world.radar.level(&parcel, &picture, &Band::Vh).unwrap();
    // The window of a larger parcel shows this one too.
    let large = Parcel { column: parcel.column - 2, width: 13, height: 12, ..parcel.clone() };
    let evidence = scene.evidence(&world.env, &large, Band::Vh, 1).remove(0);
    let other = world.other();
    assert_eq!(other.radar.read(&evidence, &parcel), 0);
    assert_eq!(other.radar.level(&parcel, &picture, &Band::Vh).unwrap(), level);
}

#[test]
fn only_trusts_the_keys_of_the_reader() {
    let world = World::new();
    let (env, scene, parcel) = (&world.env, scene(), world.parcel());
    let good = world.evidence(&scene);
    let unknown = RadarEvidence { key: BytesN::from_array(env, &[1; 32]), ..good.clone() };
    world.refuse(&unknown, &parcel, ReaderError::UnknownKey);
    let usual = key(env, true);
    world.keys.set(&Key { active_from: NEW_YEAR + 1, ..usual.clone() });
    world.refuse(&good, &parcel, ReaderError::KeyNotActive);
    world.keys.set(&Key { valid_until: 20_260_815, ..usual.clone() });
    world.refuse(&good, &parcel, ReaderError::KeyExpired);
    world.keys.set(&Key { certified: false, valid_until: 20_260_816, ..usual });
    assert_eq!(world.radar.read(&good, &parcel), 0);
    let picture = Picture { product: good.product, key: key_id(env) };
    assert!(!world.radar.level(&parcel, &picture, &Band::Vh).unwrap().certified);
}

/// Two images of each August from 2023 to 2025, then three from August to October 2026.
const REFERENCES: [u32; 6] =
    [20_230_810, 20_230_903, 20_240_804, 20_240_828, 20_250_811, 20_250_904];
const PASSES: [u32; 3] = [20_260_730, 20_260_823, 20_260_916];

struct Forest {
    world: World,
    good: Comparison,
}

impl Forest {
    /// Images of a forest, and what they show later.
    fn new(later: impl Fn(Band, i64, i64) -> f64 + Copy) -> Self {
        let world = World::new();
        let parcel = world.parcel();
        let read = |day: &u32, level: &dyn Fn(Band, i64, i64) -> f64| {
            world.read(&Scene::new(*day, Pass::Down, level), &parcel)
        };
        // A rain makes everything brighter for some days, and it says nothing of the trees.
        let references =
            REFERENCES.iter().zip([0.0, 0.6, -0.6, 0.0, 0.3, -0.3]).map(|(day, rain)| {
                read(day, &move |band, column, row| FOREST(band, column, row) + rain)
            });
        let references = Vec::from_iter(&world.env, references);
        let passes = Vec::from_iter(&world.env, PASSES.iter().map(|day| read(day, &later)));
        let mut forest = [0xff; 11];
        forest[10] = 0x80;
        let forest = Bytes::from_array(&world.env, &forest);
        Self { good: Comparison { parcel, forest, passes, references }, world }
    }
}

#[test]
fn a_forest_that_stands_does_not_change() {
    let forest = Forest::new(|band, column, row| FOREST(band, column, row) + 0.3);
    let change = forest.world.compare(&forest.good).unwrap();
    // 0.3 dB in both bands: 0.09 + 0.09.
    assert!((17..=22).contains(&change.amount), "{}", change.amount);
    let Change { reference, first, last, unproved, .. } = change;
    assert_eq!((reference, first, last), (20_250_904, PASSES[0], PASSES[2]));
    assert!(unproved.is_empty());
}

#[test]
fn a_forest_that_was_cut_changes() {
    // Two fifths of the parcel lose 4 dB in VH, and 1 dB in VV.
    let forest = Forest::new(|band, column, row| {
        let fall = if band == Band::Vh { 4.0 } else { 1.0 };
        FOREST(band, column, row) - if column < 1647 + 4 { fall } else { 0.0 }
    });
    let change = forest.world.compare(&forest.good).unwrap();
    assert!((740..=780).contains(&change.amount), "{}", change.amount);
    // Only the pixels of the forest count: without the first four columns, nothing moved.
    let mut kept = [0u8; 11];
    for pixel in (0..81).filter(|pixel| pixel % 9 >= 4) {
        kept[pixel / 8] |= 0x80 >> (pixel % 8);
    }
    let kept = Bytes::from_array(&forest.world.env, &kept);
    let change = forest.world.compare(&Comparison { forest: kept, ..forest.good.clone() }).unwrap();
    assert!(change.amount <= 3, "{}", change.amount);
}

#[test]
fn only_compares_images_of_the_same_season_and_orbit() {
    let forest = Forest::new(FOREST);
    let Forest { world, good } = &forest;
    let env = &world.env;
    let read = |day, pass| world.read(&Scene::new(day, pass, FOREST), &good.parcel);
    let refuse = |comparison: Comparison, error| {
        assert_eq!(world.compare(&comparison), Err(error));
    };
    let with_pass = |at, picture| {
        let mut passes = good.passes.clone();
        passes.set(at, picture);
        Comparison { passes, ..good.clone() }
    };
    let with_reference = |at, picture| {
        let mut references = good.references.clone();
        references.set(at, picture);
        Comparison { references, ..good.clone() }
    };
    use ReaderError::*;
    // Too close, too far, twice the same, or in another order.
    refuse(with_pass(2, read(20_260_911, Pass::Down)), NotComparable);
    refuse(with_pass(2, read(20_261_108, Pass::Down)), NotComparable);
    refuse(with_pass(1, good.passes.get(0).unwrap()), NotComparable);
    refuse(with_pass(0, good.passes.get(2).unwrap()), NotComparable);
    refuse(with_reference(1, good.references.get(0).unwrap()), NotComparable);
    // Another season, another year, or a pass instead of a reference.
    refuse(with_reference(0, read(20_230_701, Pass::Down)), NotComparable);
    refuse(with_reference(1, read(20_240_710, Pass::Down)), NotComparable);
    refuse(with_reference(5, good.passes.get(0).unwrap()), NotComparable);
    // A missing image, or one that nobody read.
    let short = Comparison { references: good.references.slice(1..), ..good.clone() };
    refuse(short, NotComparable);
    refuse(Comparison { passes: vec![env], ..good.clone() }, NotComparable);
    let unknown = Scene::new(20_260_915, Pass::Down, FOREST).picture(env);
    refuse(with_pass(2, unknown), LevelMissing);
    // From the other side, the same forest looks different.
    refuse(with_pass(2, read(20_260_917, Pass::Up)), DifferentView);
    refuse(Comparison { forest: good.forest.slice(1..), ..good.clone() }, InvalidParcel);
    assert!(world.compare(good).unwrap().amount <= 3);
}

#[test]
fn a_place_that_the_radar_did_not_see_is_not_compared() {
    // No echo at all on one fifth of the parcel.
    let forest = Forest::new(
        |band, column, row| {
            if column < 1649 {
                -200.0
            } else {
                FOREST(band, column, row)
            }
        },
    );
    assert_eq!(forest.world.compare(&forest.good), Err(ReaderError::TooFewPixels));
}

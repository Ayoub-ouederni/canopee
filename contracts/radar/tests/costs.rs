//! Cost of the compiled contract.
//!
//! The real images weigh 870 MB, so they are not in the repository. To measure them, put some made by
//! `tools/python/radar_check.py` in a folder and give the path of one of them, without its extension:
//!
//! `CANOPEE_RADAR=cache/radar/original/S1D_..._00841F-vh:21MYS:900:900 \
//!     cargo test -p canopee-radar --test costs -- --nocapture`

use canopee_reader_interface::radar::{Band, RadarReaderClient};
use canopee_reader_interface::{Key, Parcel};
use canopee_testkit as testkit;
use soroban_sdk::testutils::Ledger as _;
use soroban_sdk::{contract, contractimpl, BytesN, Env, Symbol};
use testkit::dice::ABSURD;
use testkit::radar::{key, window_numbers, Pass, Scene};

/// The network allows 400 million instructions and 132,096 bytes. A step must leave some room.
const LIMIT: i64 = 200_000_000;
const HEAVIEST: u32 = 125_000;

#[contract]
struct Keys;

#[contractimpl]
impl Keys {
    pub fn key(env: Env, _id: BytesN<32>) -> Option<Key> {
        Some(key(&env, true))
    }
}

fn measure(scene: &Scene, tile: &str, (column, row): (u32, u32), sides: &[(u32, u32)]) {
    let env = testkit::metered_env();
    env.ledger().set_timestamp(1_798_502_400);
    let keys = env.register(Keys, ());
    let id = env.register(testkit::artifact("canopee_radar").as_slice(), (keys,));
    let radar = RadarReaderClient::new(&env, &id);
    for (side, steps) in sides {
        let tile = Symbol::new(&env, tile);
        let parcel = Parcel { tile, column, row, width: *side, height: *side };
        env.cost_estimate().budget().reset_unlimited();
        for evidence in scene.evidence(&env, &parcel, Band::Vh, *steps) {
            let pieces = [&evidence.image, &evidence.calibration];
            let weight: u32 = pieces.map(|part| part.data.len() + part.siblings.len()).iter().sum();
            radar.read(&evidence, &parcel);
            let cost = env.cost_estimate().resources();
            println!(
                "side {side}: {} lines, {weight} bytes, {} M instructions, {} bytes written",
                evidence.lines,
                cost.instructions / 1_000_000,
                cost.write_bytes
            );
            assert!(cost.instructions < LIMIT && weight < HEAVIEST);
        }
        assert!(radar.level(&parcel, &scene.picture(&env), &Band::Vh).is_some());
    }
}

#[test]
fn a_step_fits_in_one_transaction() {
    let scene = Scene::new(20_260_816, Pass::Down, |_, _, _| -10.0);
    measure(&scene, "20LKP", testkit::STANDING, &[(9, 1), (16, 2), (24, 3)]);
    let Ok(real) = std::env::var("CANOPEE_RADAR") else { return };
    let words: Vec<&str> = real.split(':').collect();
    let read = |end| std::fs::read(format!("{}{end}", words[0])).unwrap();
    let (image, calibration) = (read(".tiff"), read(".xml"));
    let name = words[0].rsplit('/').next().unwrap();
    let product = format!("{}_29A6", &name[..62]);
    let scene = Scene::sign(product, [image, vec![0]], [calibration, vec![0]]);
    let place = (words[2].parse().unwrap(), words[3].parse().unwrap());
    measure(&scene, words[1], place, &[(9, 1), (16, 2), (24, 3)]);
}

/// Numbers so large that a sum with them does not fit in 32 bits, as in the compiled contract.
#[test]
fn absurd_numbers_get_a_named_refusal() {
    let env = testkit::metered_env();
    env.ledger().set_timestamp(1_798_502_400);
    let keys = env.register(Keys, ());
    // A contract that has read nothing: it does not open again what it knows.
    let radar = || {
        let code = testkit::artifact("canopee_radar");
        RadarReaderClient::new(&env, &env.register(code.as_slice(), (keys.clone(),)))
    };
    let tile = Symbol::new(&env, "20LKP");
    let (column, row) = testkit::STANDING;
    let parcel = Parcel { tile, column, row, width: 9, height: 9 };
    let scene = Scene::new(20_260_816, Pass::Down, |_, _, _| -10.0);
    let good = scene.evidence(&env, &parcel, Band::Vh, 1).into_iter().next().unwrap();
    let mut refused = 0;
    for absurd in ABSURD {
        for place in 0..10 {
            let mut evidence = good.clone();
            let changed = match place {
                8 => &mut evidence.image.chunks,
                9 => &mut evidence.calibration.chunks,
                _ => window_numbers(&mut evidence).into_iter().nth(place).unwrap(),
            };
            *changed = absurd;
            env.cost_estimate().budget().reset_unlimited();
            match radar().try_read(&evidence, &parcel) {
                Ok(_) => {}
                Err(Ok(_)) => refused += 1,
                Err(Err(error)) => panic!("number {place} is {absurd}: {error:?}"),
            }
        }
    }
    // Reading no line, or more lines than there are, is not a mistake.
    assert!(refused >= 60, "{refused}");
    env.cost_estimate().budget().reset_unlimited();
    assert_eq!(radar().read(&good, &parcel), 0);
}

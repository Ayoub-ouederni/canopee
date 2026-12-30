//! The example on real photos, with the real reader.

use canopee_example::{ExampleContract, ExampleContractClient, ExampleError};
use canopee_reader::ReaderContract;
use canopee_reader_interface::{Parcel, Picture, ReaderClient};
use canopee_testkit::{self as testkit, LOST, STANDING};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{Address, Bytes, Env};

struct World {
    env: Env,
    reader: ReaderClient<'static>,
    example: ExampleContractClient<'static>,
}

fn world() -> World {
    let env = testkit::env();
    // 29 December 2026.
    env.ledger().set_timestamp(1_798_502_400);
    let id = env.register(ReaderContract, (Address::generate(&env), 86_400_u64));
    let reader = ReaderClient::new(&env, &id);
    for day in testkit::KEY_DAYS {
        reader.add_certificate(&Bytes::from_slice(&env, &testkit::certificate(day)), &None);
    }
    let example = env.register(ExampleContract, (&id,));
    let example = ExampleContractClient::new(&env, &example);
    World { env, reader, example }
}

impl World {
    /// Shows a photo to the reader, as anyone can.
    fn look(&self, place: (u32, u32), day: u32) -> (Parcel, Picture) {
        let parcel = testkit::parcel(&self.env, place);
        let evidence = testkit::evidence(&self.env, day, &parcel);
        self.reader.read(&evidence, &parcel);
        (parcel, Picture { product: evidence.product, key: evidence.key })
    }

    fn ask(&self, place: (u32, u32), day: u32) -> Result<bool, ExampleError> {
        let (parcel, picture) = self.look(place, day);
        self.refusal(&parcel, day, &picture)
    }

    fn refusal(&self, parcel: &Parcel, day: u32, picture: &Picture) -> Result<bool, ExampleError> {
        let answer = self.example.try_is_standing(parcel, &day, picture);
        answer.map(Result::unwrap).map_err(Result::unwrap)
    }
}

#[test]
fn tells_a_forest_from_a_clearing() {
    let world = world();
    assert_eq!(world.ask(STANDING, 20260822), Ok(true));
    assert_eq!(world.ask(LOST, 20260822), Ok(false));
    // The same place, before the trees fell.
    assert_eq!(world.ask(LOST, 20210717), Ok(true));
}

#[test]
fn does_not_guess() {
    let world = world();
    assert_eq!(world.ask(STANDING, 20261004), Err(ExampleError::Clouds));
    // An old photo cannot pass for a new one.
    let (parcel, picture) = world.look(LOST, 20210717);
    assert_eq!(world.refusal(&parcel, 20260822, &picture), Err(ExampleError::AnotherDay));
    // The reader only answers for the parcel that it was shown.
    let elsewhere = Parcel { row: parcel.row + 1, ..parcel };
    assert_eq!(world.refusal(&elsewhere, 20210717, &picture), Err(ExampleError::NobodyLooked));
}

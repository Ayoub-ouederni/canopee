//! The stories of the demo, with the real readers and real signed images.

mod world;

use canopee_agreement::{
    AgreementContract, AgreementContractClient, AgreementError, Outcome, Readers, Terms,
};
use canopee_radar::{RadarContract, RadarContractClient};
use canopee_reader::ReaderContract;
use canopee_reader_interface::radar::Band;
use canopee_reader_interface::{Parcel, Picture, ReaderClient};
use canopee_test_dollar::{TestDollar, TestDollarClient};
use canopee_testkit::radar::{echo, PASSES, REFERENCES};
use canopee_testkit::{self as testkit, CLEARING, CUT, FIELD, HAZE, LOST, RAIN, STANDING};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::TokenClient;
use soroban_sdk::{vec, Address, Bytes, BytesN, Env, Vec};
use world::{count, outcome, refusal, Refusal, DAY};

const DOLLAR: i128 = 10_000_000;
/// 29 December 2026.
const NOW: u64 = 1_798_502_400;

struct Story {
    env: Env,
    reader: ReaderClient<'static>,
    radar: RadarContractClient<'static>,
    agreement: AgreementContractClient<'static>,
    money: TokenClient<'static>,
    fund: Address,
    village: Address,
    neighbour: Address,
}

fn story() -> Story {
    let env = testkit::env();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let [admin, fund, village, neighbour] = core::array::from_fn(|_| Address::generate(&env));
    let reader = env.register(ReaderContract, (&admin, 30 * DAY));
    let radar = env.register(RadarContract, (&reader,));
    let readers = Readers { photos: reader.clone(), radar: radar.clone() };
    let agreement = env.register(AgreementContract, (readers, 3 * DAY));
    let reader = ReaderClient::new(&env, &reader);
    let radar = RadarContractClient::new(&env, &radar);
    for day in testkit::KEY_DAYS {
        let der = Bytes::from_slice(&env, &testkit::certificate(day));
        reader.add_certificate(&der, &None);
    }
    let dollar = env.register(TestDollar, ());
    TestDollarClient::new(&env, &dollar).mint(&fund, &(10_000 * DOLLAR));
    let agreement = AgreementContractClient::new(&env, &agreement);
    let money = TokenClient::new(&env, &dollar);
    Story { reader, radar, agreement, money, env, fund, village, neighbour }
}

impl Story {
    fn parcel(&self, place: (u32, u32)) -> Parcel {
        testkit::parcel(&self.env, place)
    }

    /// Has a picture read for a parcel, and returns its name.
    fn read(&self, day: u32, parcel: &Parcel) -> Picture {
        let evidence = testkit::evidence(&self.env, day, parcel);
        self.reader.read(&evidence, parcel);
        Picture { product: evidence.product, key: evidence.key }
    }

    fn references(&self, parcel: &Parcel, days: &[u32]) -> Vec<Picture> {
        Vec::from_iter(&self.env, days.iter().map(|day| self.read(*day, parcel)))
    }

    /// 1,000 dollars for the community, 200 of them in advance, and 50 for whoever proves a loss.
    fn terms(&self, land: &[(u32, u32)], references: &[u32], period: (u32, u32)) -> Terms {
        let land = Vec::from_iter(&self.env, land.iter().map(|place| self.parcel(*place)));
        // The same photos for every parcel, and someone must read them for each one.
        let mut names = Vec::new(&self.env);
        for parcel in land.iter() {
            names = self.references(&parcel, references);
        }
        Terms {
            payer: self.fund.clone(),
            beneficiary: self.village.clone(),
            token: self.money.address.clone(),
            references: names,
            land,
            first_day: period.0,
            last_day: period.1,
            evergreen: true,
            amount: 1_000 * DOLLAR,
            advance_bps: 2_000,
            bounty: 50 * DOLLAR,
            answer_time: 10 * DAY,
            radar: false,
            despite_losses: false,
        }
    }

    fn submit(
        &self,
        id: &BytesN<32>,
        plot: u32,
        day: u32,
        who: &Address,
    ) -> Result<Outcome, Refusal> {
        let parcel = self.agreement.agreement(id).unwrap().terms.land.get_unchecked(plot);
        let picture = self.read(day, &parcel);
        self.agreement.try_submit(id, &plot, &picture, who).map(Result::unwrap)
    }

    /// Has both bands of some radar images read for a parcel, and returns their names.
    fn echoes(&self, days: &[u32], place: (u32, u32)) -> Vec<Picture> {
        let pictures = days.iter().map(|day| {
            let [vh, vv] = [Band::Vh, Band::Vv].map(|band| echo(&self.env, *day, place, band));
            self.radar.read(&vh, &self.parcel(place));
            self.radar.read(&vv, &self.parcel(place));
            Picture { product: vh.product, key: vh.key }
        });
        Vec::from_iter(&self.env, pictures)
    }

    fn settle(&self, id: &BytesN<32>, plots: &[u32]) -> Result<Vec<Outcome>, AgreementError> {
        let result = self.agreement.try_settle(id, &Vec::from_slice(&self.env, plots));
        result.map(Result::unwrap).map_err(Result::unwrap)
    }

    fn wait(&self, days: u64) {
        self.env.ledger().set_timestamp(self.env.ledger().timestamp() + days * DAY);
    }

    /// Dollars of the fund, the village, the neighbour and the contract.
    fn balances(&self) -> [i128; 4] {
        [&self.fund, &self.village, &self.neighbour, &self.agreement.address]
            .map(|owner| self.money.balance(owner) / DOLLAR)
    }
}

/// References for an agreement that starts in 2022, and for one of 2026.
const EARLY: [u32; 3] = [20190807, 20201010, 20210717];
const LATE: [u32; 3] = [20230722, 20240716, 20250904];

#[test]
fn pays_for_the_part_of_a_forest_that_stands() {
    let story = story();
    // Two parcels, 1.3 km apart. One of them was being cleared in July 2023.
    let terms = story.terms(&[STANDING, LOST], &EARLY, (20220801, 20230731));
    let id = story.agreement.create(&terms, &0);
    assert_eq!(story.balances(), [8_950, 200, 0, 850]);

    assert_eq!(story.submit(&id, 0, 20230722, &story.village), Ok(outcome(81, 0, 0)));
    // Some pixels still stand, and nobody can say for those at the edge of the clearing.
    let rest = outcome(7, 61, 13);
    assert_eq!(story.submit(&id, 1, 20230722, &story.neighbour), Ok(rest));

    assert_eq!(story.settle(&id, &[0]), Err(AgreementError::TooEarly));
    story.wait(10);
    assert_eq!(story.settle(&id, &[0]), Ok(vec![&story.env, outcome(81, 0, 0)]));
    assert_eq!(story.settle(&id, &[1]), Err(AgreementError::TooEarly));
    story.wait(10);
    assert_eq!(story.settle(&id, &[1]), Ok(vec![&story.env, rest]));
    // Half of the money is for each parcel: 500 for the first one, 43 for what remains of the second
    // one, but its advance was already 100. The neighbour showed 61 of the 162 pixels: 18 dollars.
    assert_eq!(story.balances(), [9_381, 600, 18, 0]);
    assert_eq!(story.settle(&id, &[0]), Err(AgreementError::AlreadySettled));

    // The old pictures still show a forest, but the contract remembers that this land was cleared.
    let again = story.terms(&[LOST], &EARLY, (20220801, 20230731));
    let refused = story.agreement.try_create(&again, &0);
    assert_eq!(refused, Err(Ok(AgreementError::NotAForest)));
    assert_eq!(count(&story.agreement.lost(&story.parcel(LOST))), rest.lost);
    assert_eq!(count(&story.agreement.lost(&story.parcel(STANDING))), 0);
    // A payer who knows it can sign anyway.
    let despite = Terms { despite_losses: true, ..again };
    assert!(story.agreement.try_create(&despite, &0).is_ok());
}

#[test]
fn a_good_photo_does_not_hide_a_later_loss() {
    let story = story();
    let references = [20210717, 20230722, 20240716];
    let id = story.agreement.create(&story.terms(&[CUT], &references, (20250801, 20260731)), &0);
    let forest = story.agreement.agreement(&id).unwrap().forest.get_unchecked(0);
    // The forest still stood on 4 September 2025, but a year is not proved by its first week.
    let first = story.submit(&id, 0, 20250904, &story.village);
    assert_eq!(first, Ok(outcome(0, 0, forest)));
    let later = story.submit(&id, 0, 20260716, &story.neighbour);
    assert_eq!((forest, later), (78, Ok(outcome(2, 70, 6))));
}

/// On the last day of the agreement, a haze that the map of clouds misses hides the forest. The
/// picture that shows it again was taken after the end.
#[test]
fn haze_on_the_last_day_can_be_answered() {
    let story = story();
    let id = story.agreement.create(&story.terms(&[HAZE], &LATE, (20260601, 20260716)), &0);
    let hidden = story.submit(&id, 0, 20260716, &story.neighbour).unwrap();
    assert!(hidden.kept < 81);
    // More than 30 days later, the picture could show something else that grew there.
    let late = story.submit(&id, 0, 20260822, &story.village);
    assert_eq!(late, refusal(AgreementError::OutsidePeriod));
    assert_eq!(story.submit(&id, 0, 20260731, &story.village), Ok(outcome(81, 0, 0)));
    story.wait(10);
    assert_eq!(story.settle(&id, &[0]), Ok(vec![&story.env, outcome(81, 0, 0)]));
    assert_eq!(story.balances(), [9_000, 1_000, 0, 0]);
}

#[test]
fn a_field_is_not_a_forest() {
    let story = story();
    // One picture shows this farmland as a forest. That is why there must be three.
    let mut terms = story.terms(&[FIELD], &[20240716], (20260101, 20260930));
    let refuse = |terms: &Terms, error| {
        assert_eq!(story.agreement.try_create(terms, &0), Err(Ok(error)));
    };
    refuse(&terms, AgreementError::TooFewReferences);
    let parcel = story.parcel(FIELD);
    terms.references = story.references(&parcel, &[20210717, 20230722, 20250904]);
    refuse(&terms, AgreementError::NotAForest);
    let twice = terms.references.get_unchecked(2);
    terms.references = vec![&story.env, twice.clone(), twice.clone(), twice];
    refuse(&terms, AgreementError::SameYear);
    assert_eq!(story.balances(), [10_000, 0, 0, 0]);
}

#[test]
fn clouds_decide_nothing() {
    let story = story();
    let id = story.agreement.create(&story.terms(&[STANDING], &LATE, (20260101, 20261031)), &0);
    // Without the check of clouds, this picture would show that half of the forest is gone.
    let seen = story.submit(&id, 0, 20261004, &story.fund);
    assert!(matches!(seen, Err(Ok(AgreementError::NothingToSee))) || seen.unwrap().lost == 0);

    // Nobody brings a clear picture: the fund gets everything back except the advance.
    story.wait(20);
    assert_eq!(story.settle(&id, &[0]).unwrap().get_unchecked(0).lost, 0);
    let [fund, village, neighbour, contract] = story.balances();
    assert!((9_780..=9_800).contains(&fund), "{fund}");
    assert!((200..=220).contains(&village) && neighbour == 0 && contract == 0);
}

#[test]
fn a_picture_must_be_read_first() {
    let story = story();
    let id = story.agreement.create(&story.terms(&[HAZE], &LATE, (20260101, 20260930)), &0);
    let evidence = testkit::evidence(&story.env, 20260822, &story.parcel(HAZE));
    let picture = Picture { product: evidence.product.clone(), key: evidence.key.clone() };
    let submit = || {
        let result = story.agreement.try_submit(&id, &0, &picture, &story.village);
        result.map(Result::unwrap)
    };
    assert_eq!(submit(), refusal(AgreementError::PictureNotRead));
    // Read for another parcel, it says nothing of this one.
    story.read(20260822, &story.parcel(STANDING));
    assert_eq!(submit(), refusal(AgreementError::PictureNotRead));
    story.read(20260822, &story.parcel(HAZE));
    assert_eq!(submit(), Ok(outcome(81, 0, 0)));
    let other = story.submit(&id, 0, 20250904, &story.fund);
    assert_eq!(other, refusal(AgreementError::OutsidePeriod));
}

/// In the east of Pará, 37 photos from December to April did not show this forest: the radar did.
#[test]
fn the_radar_sees_the_forest_under_the_rain() {
    let story = story();
    let references = [20210811, 20230930, 20240825];
    let mut terms = story.terms(&[RAIN, CLEARING], &references, (20250801, 20260320));
    terms.radar = true;
    let id = story.agreement.create(&terms, &0);
    let nothing = |plot| {
        let photo = story.submit(&id, plot, 20260117, &story.village);
        assert_eq!(photo, refusal(AgreementError::NothingToSee));
    };
    nothing(0);
    nothing(1);
    let ask = |plot, place| {
        let (passes, older) = (story.echoes(&PASSES, place), story.echoes(&REFERENCES, place));
        let result = story.agreement.try_submit_radar(&id, &plot, &passes, &older);
        result.map(Result::unwrap)
    };
    assert_eq!(ask(0, RAIN), Ok(outcome(81, 0, 0)));
    // The second parcel was cleared in the summer. The radar proves nothing for it, and a photo of
    // August shows the loss.
    assert_eq!(ask(1, CLEARING), refusal(AgreementError::ChangedOnRadar));
    let loss = outcome(0, 54, 27);
    assert_eq!(story.submit(&id, 1, 20250812, &story.neighbour), Ok(loss));

    story.wait(20);
    assert_eq!(story.settle(&id, &[0, 1]).unwrap(), vec![&story.env, outcome(81, 0, 0), loss]);
    // 500 dollars for the forest, and the advance of the other parcel, which is never taken back. The
    // neighbour gets 16.67 dollars.
    assert_eq!(story.balances(), [9_383, 600, 16, 0]);
}

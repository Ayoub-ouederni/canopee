//! The stories of the demo, with the real reader and real signed images.

use canopee_agreement::{
    AgreementContract, AgreementContractClient, AgreementError, Picture, Status, Terms, Verdict,
};
use canopee_reader::ReaderContract;
use canopee_reader_interface::{Origin, Parcel, ReaderClient, ReaderError};
use canopee_test_dollar::{TestDollar, TestDollarClient};
use canopee_testkit::{self as testkit, CUT, FIELD, HAZE, LOST, STANDING};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::token::TokenClient;
use soroban_sdk::{Address, Bytes, BytesN, Env, InvokeError, Vec};

const DAY: u64 = 86_400;
const DOLLAR: i128 = 10_000_000;
/// 29 December 2026.
const NOW: u64 = 1_798_502_400;

struct World {
    env: Env,
    agreement: AgreementContractClient<'static>,
    money: TokenClient<'static>,
    fund: Address,
    village: Address,
    neighbour: Address,
}

fn world() -> World {
    let env = testkit::env();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let [admin, fund, village, neighbour] = core::array::from_fn(|_| Address::generate(&env));
    let reader = env.register(ReaderContract, (&admin, 30 * DAY));
    for year in [2023, 2024, 2025, 2026] {
        let der = Bytes::from_slice(&env, &testkit::certificate(year * 10_000));
        ReaderClient::new(&env, &reader).add_certificate(&der, &None);
    }
    let agreement = env.register(AgreementContract, (&reader, 3 * DAY));
    let dollar = env.register(TestDollar, ());
    TestDollarClient::new(&env, &dollar).mint(&fund, &(10_000 * DOLLAR));
    World {
        agreement: AgreementContractClient::new(&env, &agreement),
        money: TokenClient::new(&env, &dollar),
        env,
        fund,
        village,
        neighbour,
    }
}

type Refusal = Result<AgreementError, InvokeError>;

impl World {
    fn parcel(&self, place: (u32, u32)) -> Parcel {
        testkit::parcel(&self.env, place)
    }

    /// Records the reference pictures of a parcel and returns their names.
    fn references(&self, parcel: &Parcel, days: &[u32]) -> Vec<Picture> {
        let mut references = Vec::new(&self.env);
        let mut pictures = Vec::new(&self.env);
        for day in days {
            let evidence = testkit::evidence(&self.env, *day, parcel);
            references.push_back(Picture {
                product: evidence.product.clone(),
                key: evidence.key.clone(),
            });
            pictures.push_back(evidence);
        }
        assert_eq!(self.agreement.record(parcel, &pictures).len(), days.len() as u32);
        references
    }

    /// 1,000 dollars for the community, 200 of them in advance, and 50 for whoever proves a loss.
    fn terms(&self, place: (u32, u32), references: &[u32], period: (u32, u32)) -> Terms {
        let parcel = self.parcel(place);
        Terms {
            payer: self.fund.clone(),
            beneficiary: self.village.clone(),
            token: self.money.address.clone(),
            references: self.references(&parcel, references),
            parcel,
            first_day: period.0,
            last_day: period.1,
            amount: 1_000 * DOLLAR,
            advance_bps: 2_000,
            bounty: 50 * DOLLAR,
            answer_time: 10 * DAY,
            search_time: 30 * DAY,
        }
    }

    fn submit(&self, id: &BytesN<32>, day: u32, who: &Address) -> Result<Verdict, Refusal> {
        let parcel = self.agreement.agreement(id).unwrap().terms.parcel;
        let evidence = testkit::evidence(&self.env, day, &parcel);
        self.agreement.try_submit(id, &evidence, who).map(Result::unwrap)
    }

    fn wait(&self, seconds: u64) {
        self.env.ledger().set_timestamp(self.env.ledger().timestamp() + seconds);
    }

    /// Dollars of the fund, the village, the neighbour and the contract.
    fn balances(&self) -> [i128; 4] {
        [&self.fund, &self.village, &self.neighbour, &self.agreement.address]
            .map(|owner| self.money.balance(owner) / DOLLAR)
    }
}

const EARLY: [u32; 3] = [20190807, 20201010, 20210717];

#[test]
fn pays_for_a_standing_forest() {
    let world = world();
    let id = world.agreement.create(&world.terms(STANDING, &EARLY, (20260101, 20260930)), &0);
    assert_eq!(world.balances(), [8_950, 200, 0, 850]);

    let verdict = world.submit(&id, 20260822, &world.neighbour).unwrap();
    assert!(verdict.is_standing);
    assert_eq!((verdict.expected, verdict.clear, verdict.forest), (81, 81, 81));
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::TooEarly)));

    // A second picture of the forest is welcome and does not delay the payment.
    world.wait(9 * DAY);
    assert!(world.submit(&id, 20260904, &world.village).unwrap().is_standing);
    world.wait(DAY);
    assert_eq!(world.submit(&id, 20250904, &world.fund), Err(Ok(AgreementError::TooLate)));
    assert_eq!(world.agreement.settle(&id), Status::Paid);
    assert_eq!(world.balances(), [9_000, 1_000, 0, 0]);
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::AlreadySettled)));
}

#[test]
fn refunds_a_lost_forest_and_remembers_it() {
    let world = world();
    let terms = world.terms(LOST, &EARLY, (20260101, 20260930));
    let id = world.agreement.create(&terms, &0);
    let verdict = world.submit(&id, 20260822, &world.neighbour).unwrap();
    assert!(!verdict.is_standing);
    assert_eq!((verdict.expected, verdict.clear, verdict.forest), (81, 81, 1));

    // The next picture is no answer: the forest is still missing.
    let answer = world.submit(&id, 20260904, &world.village);
    assert_eq!(answer, Err(Ok(AgreementError::AlreadyReported)));
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::TooEarly)));
    world.wait(10 * DAY);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    assert_eq!(world.balances(), [9_750, 200, 50, 0]);

    // The old pictures still show a forest, but this land cannot be sold twice.
    assert_eq!(world.agreement.try_create(&terms, &0), Err(Ok(AgreementError::NotAForest)));
    let shifted = world.terms((LOST.0 + 1, LOST.1 - 1), &EARLY, (20260101, 20260930));
    assert_eq!(world.agreement.try_create(&shifted, &0), Err(Ok(AgreementError::NotAForest)));
    let lost: u32 = world.agreement.lost(&terms.parcel).iter().map(u8::count_ones).sum();
    assert_eq!(lost, 80);
    // The next picture shows bare land too: it corrects nothing.
    let next = testkit::evidence(&world.env, 20260904, &terms.parcel);
    let restored = world.agreement.try_restore(&terms.parcel, &next);
    assert_eq!(restored, Err(Ok(AgreementError::NotAnAnswer)));
    // The forest next to it is not affected.
    let next = world.terms(STANDING, &EARLY, (20260101, 20260930));
    assert!(world.agreement.try_create(&next, &0).is_ok());
}

#[test]
fn a_good_photo_does_not_hide_a_later_loss() {
    let world = world();
    let references = [20190807, 20210717, 20230722];
    let id = world.agreement.create(&world.terms(CUT, &references, (20250901, 20260831)), &0);
    assert!(world.submit(&id, 20250904, &world.village).unwrap().is_standing);
    world.wait(9 * DAY);

    // One day before the payment, a neighbour brings the picture that the village left out.
    let verdict = world.submit(&id, 20260822, &world.neighbour).unwrap();
    assert!(!verdict.is_standing);
    assert_eq!(world.agreement.agreement(&id).unwrap().status, Status::Alert);
    world.wait(DAY);
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::TooEarly)));
    world.wait(9 * DAY);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    assert_eq!(world.balances(), [9_750, 200, 50, 0]);
}

/// On the last day of the agreement, a haze that the map of clouds misses hides the forest. The
/// picture that shows it again was taken after the end.
#[test]
fn haze_on_the_last_day_can_be_answered() {
    let world = world();
    let id = world.agreement.create(&world.terms(HAZE, &EARLY, (20260601, 20260716)), &0);
    let verdict = world.submit(&id, 20260716, &world.neighbour).unwrap();
    assert!(!verdict.is_standing);
    assert_eq!((verdict.expected, verdict.clear, verdict.forest), (81, 78, 32));

    // More than 30 days later, the picture could show something else that grew there.
    let late = world.submit(&id, 20260822, &world.village);
    assert_eq!(late, Err(Ok(AgreementError::OutsidePeriod)));
    assert!(world.submit(&id, 20260731, &world.village).unwrap().is_standing);
    world.wait(10 * DAY);
    assert_eq!(world.agreement.settle(&id), Status::Paid);
    assert_eq!(world.balances(), [9_000, 1_000, 0, 0]);
}

#[test]
fn an_unanswered_haze_can_still_be_corrected() {
    let world = world();
    let terms = world.terms(HAZE, &EARLY, (20260716, 20260716));
    let id = world.agreement.create(&terms, &0);
    world.submit(&id, 20260716, &world.neighbour).unwrap();
    world.wait(10 * DAY);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    let honest = world.terms(HAZE, &EARLY, (20260101, 20260930));
    let refused = world.agreement.try_create(&honest, &0);
    assert_eq!(refused, Err(Ok(AgreementError::NotAForest)));

    let answer = testkit::evidence(&world.env, 20260731, &terms.parcel);
    let left = world.agreement.restore(&terms.parcel, &answer);
    assert!(left.iter().all(|byte| byte == 0));
    assert!(world.agreement.try_create(&honest, &0).is_ok());
}

#[test]
fn a_field_is_not_a_forest() {
    let world = world();
    // One picture shows this farmland as 100 % forest. That is why there must be three.
    let mut terms = world.terms(FIELD, &[20240716], (20260101, 20260930));
    let refuse = |terms: &Terms, error| {
        assert_eq!(world.agreement.try_create(terms, &0), Err(Ok(error)));
    };
    refuse(&terms, AgreementError::TooFewReferences);
    terms.references = world.references(&terms.parcel, &[20190807, 20210717, 20240716]);
    refuse(&terms, AgreementError::NotAForest);
    let twice = terms.references.get_unchecked(2);
    terms.references = Vec::from_array(&world.env, [twice.clone(), twice.clone(), twice]);
    refuse(&terms, AgreementError::SameYear);
    assert_eq!(world.balances(), [10_000, 0, 0, 0]);
}

#[test]
fn clouds_decide_nothing() {
    let world = world();
    let id = world.agreement.create(&world.terms(STANDING, &EARLY, (20260101, 20261031)), &0);
    // Without the check of clouds, this picture would show that half of the forest is gone.
    let verdict = world.submit(&id, 20261004, &world.fund);
    assert_eq!(verdict, Err(Ok(AgreementError::NoDecision)));
    let agreement = world.agreement.agreement(&id).unwrap();
    assert_eq!((agreement.status, agreement.verdicts.len()), (Status::Waiting, 0));

    // Nobody brings a clear picture: the fund gets everything back except the advance.
    world.wait(30 * DAY - 1);
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::TooEarly)));
    world.wait(1);
    assert_eq!(world.agreement.settle(&id), Status::Refunded);
    assert_eq!(world.balances(), [9_800, 200, 0, 0]);
}

#[test]
fn refusals_of_the_reader_keep_their_name() {
    let world = world();
    let id = world.agreement.create(&world.terms(LOST, &EARLY, (20260101, 20260930)), &0);
    let good = testkit::evidence(&world.env, 20260822, &world.parcel(LOST));
    let refused = |evidence, error: ReaderError| {
        let result = world.agreement.try_submit(&id, &evidence, &world.village);
        assert_eq!(result, Err(Err(InvokeError::Contract(error as u32))));
    };

    // A changed pixel, a changed receipt, an image that nobody recorded, another place.
    let mut evidence = good.clone();
    evidence.near.data.set(3000, evidence.near.data.get_unchecked(3000) ^ 1);
    refused(evidence, ReaderError::ImageModified);
    let mut evidence = good.clone();
    if let Origin::Signed(receipt) = &mut evidence.origin {
        receipt.message.set(500, receipt.message.get_unchecked(500) ^ 1);
    }
    refused(evidence, ReaderError::ReceiptModified);
    let mut evidence = good.clone();
    evidence.origin = Origin::Recorded;
    refused(evidence, ReaderError::ReceiptNeeded);
    let elsewhere = testkit::evidence(&world.env, 20260822, &world.parcel(CUT));
    refused(elsewhere, ReaderError::WrongImageTile);
    let too_large = Parcel { width: 40, height: 40, ..world.parcel(LOST) };
    let result = world.agreement.try_lost(&too_large);
    assert_eq!(result, Err(Ok(ReaderError::InvalidParcel.into())));

    assert_eq!(world.submit(&id, 20250904, &world.fund), Err(Ok(AgreementError::OutsidePeriod)));
    assert_eq!(world.agreement.agreement(&id).unwrap().verdicts.len(), 0);
    assert!(world.agreement.try_submit(&id, &good, &world.village).is_ok());
}

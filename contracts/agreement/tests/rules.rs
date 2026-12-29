//! The rules and the money, with a stand-in for the reader that says what each test needs.

use canopee_agreement::{
    AgreementContract, AgreementContractClient, AgreementError, Picture, Status, Terms, Verdict,
};
use canopee_reader_interface::{Evidence, ImagePart, Observation, Origin, Parcel, ReaderError};
use canopee_testkit as testkit;
use soroban_sdk::testutils::{Address as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{
    contract, contractimpl, vec, Address, Bytes, BytesN, Env, IntoVal, InvokeError, String, Vec,
};

const DAY: u64 = 86_400;
/// 1 January 2027.
const NEW_YEAR: u64 = 1_798_761_600;
const ANSWER_TIME: u64 = 40 * DAY;
const SEARCH_TIME: u64 = 60 * DAY;

/// Repeats what the test announced for a picture.
#[contract]
struct StandIn;

#[contractimpl]
impl StandIn {
    pub fn announce(env: Env, product: String, seen: Observation) {
        env.storage().persistent().set(&product, &seen);
    }

    pub fn observe(
        env: Env,
        evidence: Evidence,
        _parcel: Parcel,
    ) -> Result<Observation, ReaderError> {
        env.storage().persistent().get(&evidence.product).ok_or(ReaderError::UnknownKey)
    }
}

struct World {
    env: Env,
    reader: StandInClient<'static>,
    agreement: AgreementContractClient<'static>,
    money: TokenClient<'static>,
    issuer: soroban_sdk::testutils::StellarAssetIssuer,
    payer: Address,
    village: Address,
    reporter: Address,
}

fn world() -> World {
    let env = testkit::env();
    env.mock_all_auths();
    env.ledger().set_timestamp(NEW_YEAR);
    let reader = env.register(StandIn, ());
    let agreement = env.register(AgreementContract, (&reader, DAY));
    let [issuer, payer, village, reporter] = core::array::from_fn(|_| Address::generate(&env));
    let asset = env.register_stellar_asset_contract_v2(issuer);
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    StellarAssetClient::new(&env, &asset.address()).mint(&payer, &1_000_000);
    World {
        reader: StandInClient::new(&env, &reader),
        agreement: AgreementContractClient::new(&env, &agreement),
        money: TokenClient::new(&env, &asset.address()),
        issuer: asset.issuer(),
        env,
        payer,
        village,
        reporter,
    }
}

type Refusal = Result<AgreementError, InvokeError>;

impl World {
    /// A picture of a parcel of 100 pixels: the first `clear` are clear, the first `forest` are
    /// forest.
    fn picture(&self, day: u32, clear: u32, forest: u32) -> Evidence {
        self.signed_by(1, true, day, clear, forest)
    }

    fn signed_by(&self, key: u8, certified: bool, day: u32, clear: u32, forest: u32) -> Evidence {
        let env = &self.env;
        let first = |count: u32| {
            let byte =
                |i: u32| (0..8).filter(|bit| i * 8 + bit < count).map(|bit| 0x80 >> bit).sum();
            Bytes::from_slice(env, &core::array::from_fn::<u8, 13, _>(|i| byte(i as u32)))
        };
        let name = format!("{day}-{key}-{clear}-{forest}");
        let product = String::from_str(env, &name);
        let key = BytesN::from_array(env, &[key; 32]);
        let (clear, forest) = (first(clear), first(forest));
        let seen = Observation { acquired_on: day, key: key.clone(), certified, clear, forest };
        self.reader.announce(&product, &seen);
        let empty = ImagePart {
            chunks: 0,
            spans: Bytes::new(env),
            data: Bytes::new(env),
            siblings: Bytes::new(env),
            header: 0,
            tiles: Vec::new(env),
        };
        let [classes, near, short] = [&empty; 3].map(Clone::clone);
        Evidence { product, key, origin: Origin::Recorded, classes, near, short }
    }

    fn references(&self, parcel: &Parcel, days: &[u32]) -> Vec<Picture> {
        let mut references = Vec::new(&self.env);
        for day in days {
            let evidence = self.picture(*day, 100, 100);
            self.agreement.record(parcel, &vec![&self.env, evidence.clone()]);
            references.push_back(Picture { product: evidence.product, key: evidence.key });
        }
        references
    }

    /// An agreement for 2027: 1,000 for the community, 300 in advance, and 100 for a proof of loss.
    /// Its references show a forest that keeps its leaves all year long.
    fn terms(&self) -> Terms {
        let parcel = testkit::parcel(&self.env, (100, 200));
        let parcel = Parcel { width: 10, height: 10, ..parcel };
        let days = [20200115, 20210316, 20220516, 20230716, 20240915, 20251115];
        Terms {
            payer: self.payer.clone(),
            beneficiary: self.village.clone(),
            token: self.money.address.clone(),
            references: self.references(&parcel, &days),
            parcel,
            first_day: 20270101,
            last_day: 20271231,
            amount: 1_000,
            advance_bps: 3_000,
            bounty: 100,
            answer_time: ANSWER_TIME,
            search_time: SEARCH_TIME,
        }
    }

    fn create(&self) -> BytesN<32> {
        self.agreement.create(&self.terms(), &0)
    }

    fn submit(&self, id: &BytesN<32>, evidence: &Evidence) -> Result<Verdict, Refusal> {
        self.agreement.try_submit(id, evidence, &self.reporter).map(Result::unwrap)
    }

    /// Brings a fully clear picture and returns whether the forest stands.
    fn show(&self, id: &BytesN<32>, day: u32, forest: u32) -> Result<bool, Refusal> {
        self.submit(id, &self.picture(day, 100, forest)).map(|verdict| verdict.is_standing)
    }

    /// Corrects a past loss with a picture, and returns how many pixels stay lost.
    fn restore(&self, evidence: &Evidence) -> Result<u32, Refusal> {
        let result = self.agreement.try_restore(&self.terms().parcel, evidence);
        result.map(|lost| count(&lost.unwrap()))
    }

    fn lost(&self) -> u32 {
        count(&self.agreement.lost(&self.terms().parcel))
    }

    fn status(&self, id: &BytesN<32>) -> Status {
        self.agreement.agreement(id).unwrap().status
    }

    fn at(&self, days: u64) {
        self.env.ledger().set_timestamp(NEW_YEAR + days * DAY);
    }

    fn balances(&self) -> [i128; 4] {
        [&self.payer, &self.village, &self.reporter, &self.agreement.address]
            .map(|owner| self.money.balance(owner))
    }
}

fn count(bits: &Bytes) -> u32 {
    bits.iter().map(u8::count_ones).sum()
}

fn refusal<T>(error: AgreementError) -> Result<T, Refusal> {
    Err(Ok(error))
}

#[test]
fn a_false_alarm_can_be_answered() {
    let world = world();
    let id = world.create();
    world.at(200);
    assert_eq!(world.show(&id, 20270710, 20), Ok(false));
    assert_eq!(world.status(&id), Status::Alert);

    // Not with an older picture, nor with one that leaves time to plant something else.
    assert_eq!(world.show(&id, 20270709, 100), refusal(AgreementError::NotAnAnswer));
    assert_eq!(world.show(&id, 20270810, 100), refusal(AgreementError::NotAnAnswer));
    assert_eq!(world.show(&id, 20270809, 100), Ok(true));
    assert_eq!(world.status(&id), Status::Standing);

    // The same loss cannot be reported again, nor one that this picture already answers.
    assert_eq!(world.show(&id, 20270710, 20), refusal(AgreementError::AlreadyUsed));
    assert_eq!(world.show(&id, 20270711, 20), refusal(AgreementError::AlreadyAnswered));
    // A new loss can.
    world.at(300);
    assert_eq!(world.show(&id, 20271001, 20), Ok(false));
    world.at(340);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    assert_eq!(world.balances(), [998_900 + 700, 300, 100, 0]);
}

#[test]
fn an_alert_waits_for_the_pictures_that_could_answer_it() {
    let world = world();
    let mut terms = world.terms();
    terms.answer_time = DAY;
    let id = world.agreement.create(&terms, &0);
    // 10 July 2027 is day 190 of the year, counted from zero. Reported the next day.
    world.at(191);
    assert_eq!(world.show(&id, 20270710, 0), Ok(false));
    // The answer time is one day, but the pictures of the next 30 days do not exist yet.
    let end = NEW_YEAR + (191 + 30 + 5) * DAY;
    assert_eq!(world.agreement.takes_effect(&id), end);
    world.env.ledger().set_timestamp(end - 1);
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::TooEarly)));
    assert_eq!(world.show(&id, 20270809, 100), Ok(true));
}

#[test]
fn a_standing_forest_is_paid_after_the_period_only() {
    let world = world();
    let id = world.create();
    world.at(20);
    assert_eq!(world.show(&id, 20270110, 100), Ok(true));
    world.at(365 + 39);
    assert_eq!(world.agreement.try_settle(&id), Err(Ok(AgreementError::TooEarly)));
    // Until the last day, someone can still show a loss.
    assert_eq!(world.show(&id, 20271231, 69), Ok(false));
    world.at(365 + 39 + 40);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
}

#[test]
fn a_loss_of_the_last_days_can_be_answered_after_the_period() {
    let world = world();
    let id = world.create();
    world.at(364);
    // Without an alert, only pictures of the period count.
    assert_eq!(world.show(&id, 20261231, 100), refusal(AgreementError::OutsidePeriod));
    assert_eq!(world.show(&id, 20280103, 100), refusal(AgreementError::OutsidePeriod));
    assert_eq!(world.show(&id, 20271229, 20), Ok(false));
    world.at(368);
    assert_eq!(world.show(&id, 20280129, 100), refusal(AgreementError::OutsidePeriod));
    assert_eq!(world.show(&id, 20280102, 20), refusal(AgreementError::AlreadyReported));
    assert_eq!(world.show(&id, 20280103, 100), Ok(true));
    assert_eq!(world.status(&id), Status::Standing);
    // The same picture also answers the losses seen just before it, and none can be new after it.
    assert_eq!(world.show(&id, 20271231, 0), refusal(AgreementError::AlreadyAnswered));
    assert_eq!(world.show(&id, 20280120, 0), refusal(AgreementError::OutsidePeriod));
    world.at(365 + 45);
    assert_eq!(world.agreement.settle(&id), Status::Paid);
    assert_eq!(world.balances(), [999_000, 1_000, 0, 0]);
}

/// Someone locks money for a single day of haze on the forest of someone else, and lets it end.
#[test]
fn a_false_loss_leaves_no_mark_for_ever() {
    let world = world();
    let mut terms = world.terms();
    (terms.first_day, terms.last_day) = (20261116, 20261116);
    (terms.answer_time, terms.search_time) = (DAY, DAY);
    let id = world.agreement.create(&terms, &0);
    assert_eq!(world.show(&id, 20261116, 20), Ok(false));
    assert_eq!(world.lost(), 0);
    world.at(1);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    assert_eq!(world.lost(), 80);
    let honest = world.terms();
    let refused = world.agreement.try_create(&honest, &0);
    assert_eq!(refused, Err(Ok(AgreementError::NotAForest)));

    // Only a picture of the next 30 days can correct it, and only a key with a certificate counts.
    let picture = |day, clear, forest| world.picture(day, clear, forest);
    let late = AgreementError::NotAnAnswer;
    assert_eq!(world.restore(&picture(20261116, 100, 100)), refusal(late));
    assert_eq!(world.restore(&picture(20261217, 100, 100)), refusal(late));
    let unproved = world.signed_by(2, false, 20261120, 100, 100);
    assert_eq!(world.restore(&unproved), refusal(AgreementError::KeyNotAccepted));
    // Pixel by pixel: under a cloud, or still bare, it stays lost.
    assert_eq!(world.restore(&picture(20261118, 100, 20)), refusal(late));
    assert_eq!(world.restore(&picture(20261120, 50, 100)), Ok(50));
    assert_eq!(world.restore(&picture(20261122, 100, 95)), Ok(5));
    assert_eq!(world.restore(&picture(20261122, 100, 95)), refusal(late));
    assert_eq!(world.lost(), 5);
    assert!(world.agreement.try_create(&honest, &0).is_ok());
}

/// A forest that loses its leaves in winter, and pictures of three summers.
#[test]
fn bare_trees_in_winter_are_not_a_loss() {
    let world = world();
    let mut terms = world.terms();
    terms.references = world.references(&terms.parcel, &[20240229, 20250801, 20261215]);
    let id = world.agreement.create(&terms, &0);
    world.at(360);
    for day in [20270115, 20270331, 20270701, 20270901, 20271114] {
        assert_eq!(world.show(&id, day, 0), refusal(AgreementError::OutOfSeason), "{day}");
        // Leaves prove a forest at any time.
        assert_eq!(world.show(&id, day, 100), Ok(true), "{day}");
    }
    // 30 days before or after the date of a reference, even across the end of a year.
    for (nonce, day) in
        [20270114, 20270129, 20270330, 20270702, 20270831, 20271115].iter().enumerate()
    {
        let id = world.agreement.create(&terms, &(nonce as u64 + 1));
        assert_eq!(world.show(&id, *day, 0), Ok(false), "{day}");
    }
}

/// A year with a 29 February has one more day between two seasons.
#[test]
fn a_season_can_turn_around_29_february() {
    let world = world();
    let mut terms = world.terms();
    terms.references = world.references(&terms.parcel, &[20240229, 20250801, 20260802]);
    (terms.first_day, terms.last_day) = (20280101, 20280330);
    world.at(365 + 100);
    let id = world.agreement.create(&terms, &0);
    assert_eq!(world.show(&id, 20280129, 0), refusal(AgreementError::OutOfSeason));
    assert_eq!(world.show(&id, 20280330, 0), Ok(false));
    let id = world.agreement.create(&terms, &1);
    assert_eq!(world.show(&id, 20280130, 0), Ok(false));
}

/// The community cannot wait for the end of the season, cut the forest, and still be paid.
#[test]
fn a_period_ends_when_a_loss_can_be_shown() {
    let world = world();
    let mut terms = world.terms();
    terms.references = world.references(&terms.parcel, &[20240801, 20250715, 20260720]);
    let mut try_until = |last_day| {
        terms.last_day = last_day;
        world.agreement.try_create(&terms, &0).map(Result::unwrap)
    };
    let too_late = Err(Ok(AgreementError::EndsOutOfSeason));
    for last_day in [20270331, 20270614, 20270901, 20271231] {
        assert_eq!(try_until(last_day), too_late, "{last_day}");
    }
    assert!(try_until(20270615).is_ok());
    // Cut in the middle of the winter, shown on the last day.
    let id = try_until(20270831).unwrap();
    world.at(243);
    assert_eq!(world.show(&id, 20270110, 100), Ok(true));
    assert_eq!(world.show(&id, 20270301, 0), refusal(AgreementError::OutOfSeason));
    assert_eq!(world.show(&id, 20270831, 0), Ok(false));
}

/// Lost land can become a forest again: three later pictures prove it, as for any other land.
#[test]
fn only_later_pictures_prove_that_lost_land_is_a_forest_again() {
    let world = world();
    let id = world.create();
    world.at(200);
    assert_eq!(world.show(&id, 20270710, 20), Ok(false));
    world.at(245);
    assert_eq!(world.agreement.settle(&id), Status::Lost);

    let mut terms = world.terms();
    (terms.first_day, terms.last_day) = (20310101, 20310731);
    let mut try_with = |days| {
        terms.references = world.references(&terms.parcel, days);
        world.agreement.try_create(&terms, &0).map(|_| ())
    };
    let not_a_forest = Err(Ok(AgreementError::NotAForest));
    assert_eq!(try_with(&[20260710, 20280710, 20290710, 20300710]), not_a_forest);
    assert_eq!(try_with(&[20270710, 20280710, 20290710]), not_a_forest);
    assert_eq!(try_with(&[20270711, 20280710, 20290710]), Ok(()));
    // The past stays readable.
    assert_eq!(world.lost(), 80);
}

#[test]
fn each_loss_needs_its_own_answer() {
    let world = world();
    let lose = |day: u32, forest: u32, nonce: u64| {
        let mut terms = world.terms();
        (terms.first_day, terms.last_day) = (day, day);
        (terms.answer_time, terms.search_time) = (DAY, DAY);
        // References older than the first loss, for land that is not marked yet.
        let id = world.agreement.create(&terms, &nonce);
        assert_eq!(world.show(&id, day, forest), Ok(false));
        id
    };
    // Three agreements see the same land without its forest, on two different days.
    let ids = [lose(20261101, 20, 0), lose(20261101, 40, 1), lose(20261210, 60, 2)];
    world.at(15);
    for id in &ids {
        assert_eq!(world.agreement.settle(id), Status::Lost);
    }
    assert_eq!(world.lost(), 80);
    // The first picture answers November, the second one answers December.
    assert_eq!(world.restore(&world.picture(20261110, 100, 100)), Ok(40));
    assert_eq!(world.restore(&world.picture(20261220, 100, 100)), Ok(0));
}

#[test]
fn thresholds() {
    let cases = [
        // clear, forest, expected answer
        (100, 70, Ok(true)),
        (100, 69, Ok(false)),
        // Clouds on 10 % of the forest are fine if they cannot change the answer.
        (90, 70, Ok(true)),
        (90, 59, Ok(false)),
        (90, 60, refusal(AgreementError::NoDecision)),
        (90, 69, refusal(AgreementError::NoDecision)),
        (89, 89, refusal(AgreementError::NoDecision)),
        (89, 0, refusal(AgreementError::NoDecision)),
        // Hidden pixels never count as forest, whatever the image says.
        (90, 100, Ok(true)),
    ];
    for (clear, forest, expected) in cases {
        let world = world();
        let id = world.create();
        let verdict = world.submit(&id, &world.picture(20270601, clear, forest));
        assert_eq!(verdict.clone().map(|v| v.is_standing), expected, "{clear} {forest}");
        if let Ok(verdict) = verdict {
            assert_eq!((verdict.clear, verdict.forest), (clear, forest.min(clear)));
        }
    }
}

#[test]
fn references() {
    let world = world();
    let good = world.terms();
    let refuse = |change: &dyn Fn(&mut Terms), error| {
        let mut terms = good.clone();
        change(&mut terms);
        assert_eq!(world.agreement.try_create(&terms, &0), Err(Ok(error)));
    };
    let with = |terms: &mut Terms, evidence: Evidence| {
        world.agreement.record(&terms.parcel, &vec![&world.env, evidence.clone()]);
        terms.references.push_back(Picture { product: evidence.product, key: evidence.key });
    };
    refuse(&|t| t.references = t.references.slice(..2), AgreementError::TooFewReferences);
    refuse(&|t| with(t, world.picture(20250901, 100, 100)), AgreementError::SameYear);
    refuse(&|t| with(t, world.picture(20270101, 100, 100)), AgreementError::ReferenceTooRecent);
    refuse(
        &|t| with(t, world.signed_by(2, false, 20190801, 100, 100)),
        AgreementError::KeyNotAccepted,
    );
    refuse(&|t| with(t, world.picture(20190801, 89, 100)), AgreementError::NotAForest);
    refuse(&|t| with(t, world.picture(20190801, 100, 89)), AgreementError::NotAForest);
    refuse(&|t| t.parcel.column += 1, AgreementError::UnknownReference);
    refuse(
        &|t| {
            let evidence = world.picture(20190801, 100, 100);
            t.references.push_back(Picture { product: evidence.product, key: evidence.key });
        },
        AgreementError::UnknownReference,
    );

    // Ten more pixels were bare in 2019: they are left out, and the others must stand.
    let mut terms = good.clone();
    with(&mut terms, world.picture(20190801, 100, 90));
    let id = world.agreement.create(&terms, &0);
    let verdict = world.submit(&id, &world.picture(20270601, 100, 63)).unwrap();
    assert_eq!((verdict.expected, verdict.forest, verdict.is_standing), (90, 63, true));
}

#[test]
fn terms_must_make_sense() {
    let world = world();
    let good = world.terms();
    let changes: [&dyn Fn(&mut Terms); 18] = [
        &|t| t.amount = 0,
        &|t| t.amount = -1,
        &|t| t.amount = i128::MAX,
        &|t| t.bounty = -1,
        &|t| t.bounty = i128::MAX,
        // As much as what the community still expects: it could gain by reporting its own loss.
        &|t| t.bounty = 700,
        &|t| t.advance_bps = 5_001,
        &|t| t.first_day = 20270230,
        &|t| t.last_day = 20261231,
        &|t| t.last_day = 20280103,
        &|t| t.answer_time = DAY - 1,
        &|t| t.answer_time = u64::MAX,
        &|t| t.search_time = 0,
        &|t| t.search_time = 400 * DAY,
        &|t| t.beneficiary = t.payer.clone(),
        &|t| t.parcel.width = 0,
        &|t| t.parcel.height = 25,
        &|t| t.parcel.column = 185,
    ];
    for (i, change) in changes.iter().enumerate() {
        let mut terms = good.clone();
        change(&mut terms);
        let result = world.agreement.try_create(&terms, &0);
        assert_eq!(result, Err(Ok(AgreementError::InvalidTerms)), "change {i}");
    }
    assert_eq!(world.balances(), [1_000_000, 0, 0, 0]);
    let unknown = BytesN::from_array(&world.env, &[0; 32]);
    assert_eq!(world.agreement.try_settle(&unknown), Err(Ok(AgreementError::UnknownAgreement)));

    let first = world.agreement.create(&good, &0);
    assert_eq!(world.agreement.try_create(&good, &0), Err(Ok(AgreementError::AlreadyExists)));
    assert_ne!(world.agreement.create(&good, &1), first);
}

#[test]
fn a_key_without_certificate_needs_both_sides() {
    let world = world();
    let id = world.create();
    let evidence = world.signed_by(2, false, 20270601, 100, 100);
    assert_eq!(world.submit(&id, &evidence), refusal(AgreementError::KeyNotAccepted));

    let sign = |who: &[&Address]| {
        let invoke = MockAuthInvoke {
            contract: &world.agreement.address,
            fn_name: "accept_key",
            args: (id.clone(), evidence.key.clone()).into_val(&world.env),
            sub_invokes: &[],
        };
        let auths: std::vec::Vec<_> =
            who.iter().map(|address| MockAuth { address, invoke: &invoke }).collect();
        world.env.mock_auths(&auths);
        world.agreement.try_accept_key(&id, &evidence.key).is_ok()
    };
    assert!(!sign(&[&world.payer]));
    assert!(!sign(&[&world.village]));
    assert!(!sign(&[&world.reporter, &world.payer]));
    assert!(sign(&[&world.payer, &world.village]));
    assert_eq!(world.submit(&id, &evidence).map(|verdict| verdict.is_standing), Ok(true));

    // The two sides can lose their money with this key, but not mark the land of everyone.
    let evidence = world.signed_by(2, false, 20270901, 100, 0);
    assert_eq!(world.submit(&id, &evidence).map(|verdict| verdict.is_standing), Ok(false));
    world.at(300);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    world.env.mock_all_auths();
    assert_eq!(world.lost(), 0);
}

#[test]
fn only_the_payer_can_lock_its_money() {
    let world = world();
    let terms = world.terms();
    world.env.mock_auths(&[]);
    assert!(world.agreement.try_create(&terms, &0).is_err());
    assert_eq!(world.balances(), [1_000_000, 0, 0, 0]);
}

#[test]
fn nobody_can_block_a_payment() {
    let world = world();
    let id = world.create();
    assert_eq!(world.show(&id, 20270601, 0), Ok(false));
    world.at(300);

    // The reporter cannot receive money. The payer still gets its refund.
    let asset = StellarAssetClient::new(&world.env, &world.money.address);
    asset.set_authorized(&world.reporter, &false);
    assert_eq!(world.agreement.settle(&id), Status::Lost);
    assert_eq!(world.balances(), [998_900 + 700, 300, 0, 100]);
    let token = &world.money.address;
    assert_eq!(world.agreement.credit(token, &world.reporter), 100);
    let withdraw = |owner| world.agreement.try_withdraw(token, owner).map(Result::unwrap);
    assert_eq!(withdraw(&world.reporter), refusal(AgreementError::NothingToWithdraw));
    assert_eq!(withdraw(&world.village), refusal(AgreementError::NothingToWithdraw));

    asset.set_authorized(&world.reporter, &true);
    assert_eq!(withdraw(&world.reporter), Ok(100));
    assert_eq!(withdraw(&world.reporter), refusal(AgreementError::NothingToWithdraw));
    assert_eq!(world.balances(), [998_900 + 700, 300, 100, 0]);
    let _ = &world.issuer;
}

/// A community without an account yet: the advance waits, and the agreement still works.
#[test]
fn a_community_without_an_account() {
    let world = world();
    let mut terms = world.terms();
    let stranger = "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
    terms.beneficiary = Address::from_str(&world.env, stranger);
    world.agreement.create(&terms, &0);
    assert_eq!(world.agreement.credit(&terms.token, &terms.beneficiary), 300);
    assert_eq!(world.balances(), [998_900, 0, 0, 1_100]);
}

/// 300 stories of 50 random actions. After each one, the contract holds exactly what it owes.
#[test]
fn random_actions_neither_create_nor_lose_money() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut random = |limit: u32| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 33) as u32 % limit
    };
    let mut ends = [0; 6];
    for story in 0..300 {
        let world = world();
        let asset = StellarAssetClient::new(&world.env, &world.money.address);
        let mut terms = world.terms();
        terms.amount = 1 + random(5_000) as i128;
        terms.advance_bps = random(5_001);
        terms.bounty = random(3) as i128 * 37;
        let mut known: std::vec::Vec<(BytesN<32>, Status)> = std::vec![];
        let mut today = 0;
        for _ in 0..50 {
            let unknown = || BytesN::from_array(&world.env, &[0; 32]);
            let id = known.get(random(4) as usize).map_or_else(unknown, |(id, _)| id.clone());
            match random(10) {
                0 | 1 if known.len() < 3 => {
                    if let Ok(Ok(id)) = world.agreement.try_create(&terms, &(known.len() as u64)) {
                        known.push((id, Status::Waiting));
                    }
                }
                0..=4 => {
                    // One day out of thirteen is after the period, in January 2028.
                    let month = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 101][random(13) as usize];
                    let day = 20270001 + month * 100 + random(28);
                    let forest = [100, 100, 80, 65, 0][random(5) as usize];
                    let clear = [100, 100, 95, 50][random(4) as usize];
                    let _ = world.submit(&id, &world.picture(day, clear, forest));
                }
                5 | 6 => {
                    let _ = world.agreement.try_settle(&id);
                }
                7 => {
                    let owner = [&world.village, &world.reporter][random(2) as usize];
                    asset.set_authorized(owner, &(random(2) == 0));
                }
                8 => {
                    let owner = [&world.village, &world.reporter][random(2) as usize];
                    let _ = world.agreement.try_withdraw(&world.money.address, owner);
                }
                _ => {
                    today += random(200) as u64;
                    world.at(today);
                }
            }

            let mut owed: i128 = [&world.village, &world.reporter, &world.payer]
                .map(|owner| world.agreement.credit(&world.money.address, owner))
                .iter()
                .sum();
            for (id, before) in known.iter_mut() {
                let agreement = world.agreement.agreement(id).unwrap();
                assert!(!before.is_final() || *before == agreement.status, "story {story}");
                *before = agreement.status;
                if !agreement.status.is_final() {
                    let terms = &agreement.terms;
                    let advance = terms.amount * terms.advance_bps as i128 / 10_000;
                    owed += terms.amount - advance + terms.bounty;
                }
            }
            let balances = world.balances();
            assert_eq!(balances[3], owed, "story {story}");
            assert_eq!(balances.iter().sum::<i128>(), 1_000_000, "story {story}");
        }
        known.iter().for_each(|(_, status)| ends[*status as usize] += 1);
    }
    // The stories really visit every status.
    assert!(ends.iter().all(|count| *count > 5), "{ends:?}");
}

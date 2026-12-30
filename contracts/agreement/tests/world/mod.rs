//! A small world for the tests: people, money, and readers that repeat what a test announced.
#![allow(dead_code)] // Each test file uses a part of it.

use canopee_agreement::{
    AgreementContract, AgreementContractClient, AgreementError, Outcome, Readers, Terms,
};
use canopee_reader_interface::radar::{Change, Comparison};
use canopee_reader_interface::{Observation, Parcel, Picture};
use canopee_testkit as testkit;
use soroban_sdk::testutils::{Address as _, IssuerFlags, Ledger as _};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{
    contract, contractimpl, vec, Address, Bytes, BytesN, Env, InvokeError, String, Vec,
};
use std::ops::Range;

pub const DAY: u64 = 86_400;
/// 1 January 2027.
pub const NEW_YEAR: u64 = 1_798_761_600;
pub const ANSWER_TIME: u64 = 20 * DAY;

/// A day of 2027 or later, as `yyyymmdd`, from its number after New Year's Day.
pub fn day(after: u32) -> u32 {
    let start = canopee_core::date::days(20270101).unwrap();
    let is_it = |day: &u32| canopee_core::date::days(*day) == Some(start + after);
    (2027..2030)
        .flat_map(|year| {
            (1..=12).flat_map(move |month| (1..=31).map(move |day| (year, month, day)))
        })
        .map(|(year, month, day)| year * 10_000 + month * 100 + day)
        .find(is_it)
        .unwrap()
}

/// Repeats what the test announced for a picture.
#[contract]
pub struct StandIn;

#[contractimpl]
impl StandIn {
    pub fn announce(env: Env, land: Vec<Parcel>, picture: Picture, seen: Observation) {
        for parcel in land.iter() {
            env.storage().persistent().set(&(parcel, picture.clone()), &seen);
        }
    }

    /// Same for the radar: the first pass stands for the nine images.
    pub fn announce_change(env: Env, first: Picture, change: Change) {
        env.storage().persistent().set(&first, &change);
    }

    pub fn change(env: Env, comparison: Comparison) -> Change {
        env.storage().persistent().get(&comparison.passes.get_unchecked(0)).unwrap()
    }

    pub fn seen(env: Env, land: Vec<Parcel>, pictures: Vec<Picture>) -> Vec<Option<Observation>> {
        let mut answers = Vec::new(&env);
        for parcel in land.iter() {
            for picture in pictures.iter() {
                let known: Option<Observation> =
                    env.storage().persistent().get(&(parcel.clone(), picture));
                let size = parcel.width * parcel.height;
                answers.push_back(
                    known.map(|seen| Observation { index: seen.index.slice(..size), ..seen }),
                );
            }
        }
        answers
    }
}

pub struct World {
    pub env: Env,
    pub reader: StandInClient<'static>,
    pub agreement: AgreementContractClient<'static>,
    pub money: TokenClient<'static>,
    pub payer: Address,
    pub village: Address,
    pub reporter: Address,
}

pub type Refusal = Result<AgreementError, InvokeError>;

/// Index of a pixel on the references, and on later pictures.
const USUAL: u8 = 170;
const DOUBT: u8 = 150;
const BARE: u8 = 90;

impl World {
    /// New Year's Day 2027, and one agreement away from all the rules.
    pub fn new() -> Self {
        let env = testkit::env();
        env.mock_all_auths();
        env.ledger().set_timestamp(NEW_YEAR);
        let reader = env.register(StandIn, ());
        let agreement = env.register(AgreementContract, (readers(&reader), DAY));
        let [issuer, payer, village, reporter] = core::array::from_fn(|_| Address::generate(&env));
        let asset = env.register_stellar_asset_contract_v2(issuer);
        asset.issuer().set_flag(IssuerFlags::RevocableFlag);
        StellarAssetClient::new(&env, &asset.address()).mint(&payer, &1_000_000);
        World {
            reader: StandInClient::new(&env, &reader),
            agreement: AgreementContractClient::new(&env, &agreement),
            money: TokenClient::new(&env, &asset.address()),
            env,
            payer,
            village,
            reporter,
        }
    }

    /// A picture where some pixels still stand, others are gone, and nobody can say for the rest.
    pub fn signed_by(
        &self,
        key: u8,
        certified: bool,
        land: &Vec<Parcel>,
        day: u32,
        still: Range<u32>,
        gone: Range<u32>,
    ) -> Picture {
        self.announce(&self.reader, (key, certified), land, day, still, gone)
    }

    fn announce(
        &self,
        reader: &StandInClient,
        (key, certified): (u8, bool),
        land: &Vec<Parcel>,
        day: u32,
        still: Range<u32>,
        gone: Range<u32>,
    ) -> Picture {
        let env = &self.env;
        let index: [u8; 576] = core::array::from_fn(|pixel| {
            let pixel = pixel as u32;
            match (still.contains(&pixel), gone.contains(&pixel)) {
                (true, _) => USUAL,
                (_, true) => BARE,
                _ => DOUBT,
            }
        });
        let product = String::from_str(env, &format!("{day}-{still:?}-{gone:?}"));
        let picture = Picture { product, key: BytesN::from_array(env, &[key; 32]) };
        let index = Bytes::from_array(env, &index);
        reader.announce(land, &picture, &Observation { acquired_on: day, certified, index });
        picture
    }

    pub fn other_reader(&self) -> Address {
        self.env.register(StandIn, ())
    }

    pub fn picture_on(&self, reader: &Address, day: u32, still: Range<u32>) -> Picture {
        let reader = StandInClient::new(&self.env, reader);
        self.announce(&reader, (9, true), &self.land(), day, still, 0..0)
    }

    pub fn loss_on(&self, reader: &Address, day: u32, gone: Range<u32>) -> Picture {
        let reader = StandInClient::new(&self.env, reader);
        self.announce(&reader, (9, true), &self.land(), day, 0..0, gone)
    }

    /// A reference on which the first `forest` pixels are forest, and the others bare.
    pub fn reference(&self, land: &Vec<Parcel>, day: u32, forest: u32) -> Picture {
        self.signed_by(1, true, land, day, 0..forest, forest..576)
    }

    pub fn references(&self, land: &Vec<Parcel>, days: &[u32]) -> Vec<Picture> {
        Vec::from_iter(&self.env, days.iter().map(|day| self.reference(land, *day, 576)))
    }

    /// One parcel of 100 pixels.
    pub fn land(&self) -> Vec<Parcel> {
        let parcel = testkit::parcel(&self.env, (100, 200));
        vec![&self.env, Parcel { width: 10, height: 10, ..parcel }]
    }

    /// An agreement for 2027: 1,000 for the community, 300 in advance, and 100 for a proof of loss.
    /// Its references show a forest that keeps its leaves all year long.
    pub fn terms(&self) -> Terms {
        let land = self.land();
        let days = [20200115, 20210316, 20220516, 20230716, 20240915, 20251115, 20260110];
        Terms {
            payer: self.payer.clone(),
            beneficiary: self.village.clone(),
            token: self.money.address.clone(),
            references: self.references(&land, &days),
            land,
            first_day: 20270101,
            last_day: 20271231,
            evergreen: true,
            amount: 1_000,
            advance_bps: 3_000,
            bounty: 100,
            answer_time: ANSWER_TIME,
            radar: false,
            despite_losses: false,
        }
    }

    pub fn create(&self) -> BytesN<32> {
        self.agreement.create(&self.terms(), &0)
    }

    pub fn bring(&self, id: &BytesN<32>, plot: u32, picture: &Picture) -> Result<Outcome, Refusal> {
        self.agreement.try_submit(id, &plot, picture, &self.reporter).map(Result::unwrap)
    }

    pub fn show_plot(
        &self,
        id: &BytesN<32>,
        plot: u32,
        day: u32,
        still: Range<u32>,
        gone: Range<u32>,
    ) -> Result<Outcome, Refusal> {
        let land = self.agreement.agreement(id).unwrap().terms.land;
        self.bring(id, plot, &self.signed_by(1, true, &land, day, still, gone))
    }

    /// Brings a picture of the first parcel, and returns what the money would do.
    pub fn show(
        &self,
        id: &BytesN<32>,
        day: u32,
        still: Range<u32>,
        gone: Range<u32>,
    ) -> Result<Outcome, Refusal> {
        self.show_plot(id, 0, day, still, gone)
    }

    /// An agreement that listens to the radar.
    pub fn create_with_radar(&self) -> BytesN<32> {
        self.agreement.create(&Terms { radar: true, ..self.terms() }, &0)
    }

    /// Shows a parcel on the radar, from a day on.
    pub fn stand(
        &self,
        id: &BytesN<32>,
        plot: u32,
        (day, amount): (u32, u32),
    ) -> Result<Outcome, Refusal> {
        let (reference, unproved) = (20261001, Vec::new(&self.env));
        self.show_change(id, plot, Change { reference, first: day, last: day, unproved, amount })
    }

    pub fn show_change(
        &self,
        id: &BytesN<32>,
        plot: u32,
        change: Change,
    ) -> Result<Outcome, Refusal> {
        let product = String::from_str(&self.env, &format!("radar {change:?}"));
        let first = Picture { product, key: BytesN::from_array(&self.env, &[2; 32]) };
        self.reader.announce_change(&first, &change);
        let (passes, references) = (vec![&self.env, first], Vec::new(&self.env));
        self.agreement.try_submit_radar(id, &plot, &passes, &references).map(Result::unwrap)
    }

    /// Settles the first parcel.
    pub fn settle(&self, id: &BytesN<32>) -> Result<Outcome, AgreementError> {
        let result = self.agreement.try_settle(id, &vec![&self.env, 0]);
        result.map(|all| all.unwrap().get_unchecked(0)).map_err(Result::unwrap)
    }

    /// Lost pixels of the usual parcel.
    pub fn lost(&self) -> u32 {
        count(&self.agreement.lost(&self.land().get_unchecked(0)))
    }

    /// Goes to some days after New Year's Day.
    pub fn at(&self, days: u64) {
        self.env.ledger().set_timestamp(NEW_YEAR + days * DAY);
    }

    /// Money of the payer, the village, the reporter and the contract.
    pub fn balances(&self) -> [i128; 4] {
        [&self.payer, &self.village, &self.reporter, &self.agreement.address]
            .map(|owner| self.money.balance(owner))
    }
}

/// One contract for both kinds of images.
pub fn readers(both: &Address) -> Readers {
    Readers { photos: both.clone(), radar: both.clone() }
}

pub fn count(bits: &Bytes) -> u32 {
    bits.iter().map(u8::count_ones).sum()
}

pub fn outcome(kept: u32, lost: u32, unseen: u32) -> Outcome {
    Outcome { kept, lost, unseen }
}

pub fn refusal<T>(error: AgreementError) -> Result<T, Refusal> {
    Err(Ok(error))
}

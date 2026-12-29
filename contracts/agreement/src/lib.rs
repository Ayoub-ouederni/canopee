//! Pays a community if its forest still stands.
//!
//! A payer locks money for a parcel. Later, anyone brings signed satellite pictures and the
//! contract decides alone:
//!
//! - a clear picture with the forest: the community is paid, unless someone objects in time;
//! - a clear picture without it: the money is frozen, and anyone can answer with a clear picture
//!   taken in the next 30 days, even after the period. Haze can hide a forest for a day, but no
//!   forest grows back in a month. Without an answer in time, the money goes back;
//! - bare trees in winter are not a loss: a picture without the forest only counts at the time of the
//!   year when the reference pictures show its leaves, and every period ends at such a time;
//! - no clear picture at all: the money goes back too.
//!
//! There is no administrator, and the code cannot be replaced.
#![no_std]

mod land;
mod money;
mod pixels;
mod types;

use canopee_core::date;
use canopee_reader_interface::{Evidence, Observation, Parcel, ReaderClient};
use pixels::{judge, Pixels};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, panic_with_error, Address, Bytes, BytesN,
    Env, InvokeError, Symbol, Vec,
};
pub use types::*;

/// Ledgers of 5 seconds in a day.
const DAY: u32 = 17_280;
const DAY_SECONDS: u64 = 86_400;
/// Days after a loss during which a picture of the forest shows that it was a false alarm.
const ANSWER_DAYS: u32 = 30;
/// Days that Copernicus may need to publish a picture. An alert never ends before all the pictures
/// that could answer it are public.
const PUBLICATION_DAYS: u32 = 5;
/// Days around the date of a reference, in any year, during which the trees must have their leaves.
const SEASON_DAYS: u32 = 30;
/// The community may get at most half of the money in advance.
const MAX_ADVANCE_BPS: u32 = 5_000;
const MAX_PERIOD_DAYS: u32 = 366;
/// Longest delays, in seconds.
const MAX_TIME: u64 = 366 * DAY_SECONDS;

#[contracttype]
enum Storage {
    Config,
    Agreement(BytesN<32>),
    /// What a picture shows of a parcel, by hash of their names.
    Sight(BytesN<32>),
    /// Losses in a square of 16 x 16 pixels: tile, column and row of the square.
    Lost(Symbol, u32, u32),
    /// Money waiting for someone: token and owner.
    Credit(Address, Address),
}

#[contractevent]
pub struct Created {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub payer: Address,
    #[topic]
    pub beneficiary: Address,
    pub amount: i128,
    pub advance: i128,
    pub bounty: i128,
}

/// A picture was accepted.
#[contractevent]
pub struct Judged {
    #[topic]
    pub id: BytesN<32>,
    pub verdict: Verdict,
    pub status: Status,
    pub deadline: u64,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub id: BytesN<32>,
    pub status: Status,
    pub to_community: i128,
    pub to_payer: i128,
    pub to_reporter: i128,
}

/// A picture showed that a past loss was a false alarm.
#[contractevent]
pub struct Restored {
    #[topic]
    pub tile: Symbol,
    pub parcel: Parcel,
    pub acquired_on: u32,
}

#[contractevent]
pub struct KeyAccepted {
    #[topic]
    pub id: BytesN<32>,
    pub key: BytesN<32>,
}

#[contract]
pub struct AgreementContract;

#[contractimpl]
impl AgreementContract {
    pub fn __constructor(env: Env, reader: Address, shortest_answer_time: u64) {
        let config = Config { reader, shortest_answer_time };
        env.storage().instance().set(&Storage::Config, &config);
    }

    /// Reads pictures of a parcel and keeps the results, to serve as references. Open to anyone.
    /// Three pictures of 29 hectares fit in one transaction once the reader knows their receipts.
    pub fn record(
        env: Env,
        parcel: Parcel,
        evidence: Vec<Evidence>,
    ) -> Result<Vec<Observation>, AgreementError> {
        keep_alive(&env);
        let mut observations = Vec::new(&env);
        for evidence in evidence.iter() {
            let picture = Picture { product: evidence.product.clone(), key: evidence.key.clone() };
            let seen = observe(&env, &evidence, &parcel)?;
            land::record(&env, &parcel, &picture, &seen);
            observations.push_back(seen);
        }
        Ok(observations)
    }

    /// The forest that an agreement would protect with these references: one bit per pixel.
    pub fn forest(
        env: Env,
        parcel: Parcel,
        references: Vec<Picture>,
        first_day: u32,
    ) -> Result<Bytes, AgreementError> {
        let baseline = land::baseline(&env, &parcel, &references, first_day)?;
        Ok(baseline.forest.write(&env))
    }

    /// Locks the money of the payer, pays the advance, and returns the identifier of the agreement.
    ///
    /// The identifier is a hash of the terms and of `nonce`, any number that tells apart several
    /// agreements with the same terms. There is no shared counter: two people who create an
    /// agreement at the same moment do not disturb each other.
    pub fn create(env: Env, terms: Terms, nonce: u64) -> Result<BytesN<32>, AgreementError> {
        terms.payer.require_auth();
        keep_alive(&env);
        check(&terms, &config(&env))?;
        let baseline = land::baseline(&env, &terms.parcel, &terms.references, terms.first_day)?;
        // Otherwise a forest cut after the last season would be paid: no picture could show it.
        if !in_season(terms.last_day, &baseline.seen_on) {
            return Err(AgreementError::EndsOutOfSeason);
        }

        let id = env.crypto().sha256(&(terms.clone(), nonce).to_xdr(&env)).to_bytes();
        if Self::agreement(env.clone(), id.clone()).is_some() {
            return Err(AgreementError::AlreadyExists);
        }
        let agreement = Agreement {
            created_at: env.ledger().timestamp(),
            status: Status::Waiting,
            deadline: 0,
            forest: baseline.forest.write(&env),
            seen_on: baseline.seen_on,
            verdicts: Vec::new(&env),
            lost: Bytes::new(&env),
            accepted_keys: Vec::new(&env),
            terms,
        };
        save(&env, &id, &agreement);

        let terms = &agreement.terms;
        let advance = advance(terms);
        money::lock(&env, &terms.token, &terms.payer, terms.amount + terms.bounty);
        money::pay(&env, &terms.token, &terms.beneficiary, advance);
        Created {
            id: id.clone(),
            payer: terms.payer.clone(),
            beneficiary: terms.beneficiary.clone(),
            amount: terms.amount,
            advance,
            bounty: terms.bounty,
        }
        .publish(&env);
        Ok(id)
    }

    /// Brings a picture of the period, or a later one that answers an alert. Open to anyone: the
    /// picture speaks, not its sender. The `reporter` gets the bounty if the picture ends up
    /// proving a loss.
    pub fn submit(
        env: Env,
        id: BytesN<32>,
        evidence: Evidence,
        reporter: Address,
    ) -> Result<Verdict, AgreementError> {
        keep_alive(&env);
        let mut agreement = load(&env, &id)?;
        if agreement.status.is_final() {
            return Err(AgreementError::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        if now >= takes_effect(&agreement) {
            return Err(AgreementError::TooLate);
        }

        let terms = &agreement.terms;
        let seen = observe(&env, &evidence, &terms.parcel)?;
        if !seen.certified && !agreement.accepted_keys.contains(&seen.key) {
            return Err(AgreementError::KeyNotAccepted);
        }
        let day = seen.acquired_on;
        let loss = open_loss(&agreement);
        // A loss of the last days can only be answered by a picture taken after the period.
        let is_answer = loss.is_some_and(|loss| answers(day, loss));
        if !is_answer && !(terms.first_day..=terms.last_day).contains(&day) {
            return Err(AgreementError::OutsidePeriod);
        }
        if agreement.verdicts.iter().any(|verdict| verdict.acquired_on == day) {
            return Err(AgreementError::AlreadyUsed);
        }
        let [forest, clear, still] =
            [&agreement.forest, &seen.clear, &seen.forest].map(Pixels::read);
        let count = judge(&forest, &clear, &still).ok_or(AgreementError::NoDecision)?;

        let answer_until = now + terms.answer_time;
        if count.is_standing {
            if loss.is_some() && !is_answer {
                return Err(AgreementError::NotAnAnswer);
            }
            if agreement.status != Status::Standing {
                agreement.status = Status::Standing;
                agreement.deadline = answer_until;
            }
        } else {
            if !in_season(day, &agreement.seen_on) {
                return Err(AgreementError::OutOfSeason);
            }
            if loss.is_some() {
                return Err(AgreementError::AlreadyReported);
            }
            let mut others = agreement.verdicts.iter();
            if others.any(|other| other.is_standing && answers(other.acquired_on, day)) {
                return Err(AgreementError::AlreadyAnswered);
            }
            agreement.status = Status::Alert;
            agreement.deadline =
                answer_until.max(end_of(day) + days(ANSWER_DAYS + PUBLICATION_DAYS));
            agreement.lost = if seen.certified { count.lost.write(&env) } else { Bytes::new(&env) };
        }

        let verdict = Verdict {
            acquired_on: day,
            expected: count.expected,
            clear: count.clear,
            forest: count.forest,
            is_standing: count.is_standing,
            reporter,
        };
        agreement.verdicts.push_back(verdict.clone());
        save(&env, &id, &agreement);
        let (status, deadline) = (agreement.status, takes_effect(&agreement));
        Judged { id, verdict: verdict.clone(), status, deadline }.publish(&env);
        Ok(verdict)
    }

    /// Moves the money once the time to answer is over. Open to anyone.
    pub fn settle(env: Env, id: BytesN<32>) -> Result<Status, AgreementError> {
        keep_alive(&env);
        let mut agreement = load(&env, &id)?;
        if agreement.status.is_final() {
            return Err(AgreementError::AlreadySettled);
        }
        if env.ledger().timestamp() < takes_effect(&agreement) {
            return Err(AgreementError::TooEarly);
        }

        let terms = agreement.terms.clone();
        let rest = terms.amount - advance(&terms);
        let (status, to_community, to_payer, to_reporter) = match agreement.status {
            Status::Standing => (Status::Paid, rest, terms.bounty, 0),
            Status::Alert => (Status::Lost, 0, rest, terms.bounty),
            _ => (Status::Refunded, 0, rest + terms.bounty, 0),
        };
        // The new status is saved before any payment.
        agreement.status = status;
        save(&env, &id, &agreement);
        if status == Status::Lost {
            // The last picture is the one that opened the alert.
            let loss = agreement.verdicts.last_unchecked();
            let lost = Pixels::read(&agreement.lost);
            land::record_lost(&env, &terms.parcel, loss.acquired_on, &lost);
            money::pay(&env, &terms.token, &loss.reporter, to_reporter);
        }
        money::pay(&env, &terms.token, &terms.beneficiary, to_community);
        money::pay(&env, &terms.token, &terms.payer, to_payer);
        Settled { id, status, to_community, to_payer, to_reporter }.publish(&env);
        Ok(status)
    }

    /// Corrects a loss that nobody answered in time: the pixels that a picture of the next 30 days
    /// shows as forest can be references again. Open to anyone, and no money moves. Returns the
    /// pixels of the parcel that stay lost.
    ///
    /// Without this, anyone could lock money for a day of haze, let it end, and leave a mark on the
    /// forest of someone else.
    pub fn restore(env: Env, parcel: Parcel, evidence: Evidence) -> Result<Bytes, AgreementError> {
        keep_alive(&env);
        let seen = observe(&env, &evidence, &parcel)?;
        if !seen.certified {
            return Err(AgreementError::KeyNotAccepted);
        }
        let standing = Pixels::read(&seen.clear).and(&Pixels::read(&seen.forest));
        if !land::restore(&env, &parcel, seen.acquired_on, &standing) {
            return Err(AgreementError::NotAnAnswer);
        }
        let tile = parcel.tile.clone();
        Restored { tile, parcel: parcel.clone(), acquired_on: seen.acquired_on }.publish(&env);
        Ok(Self::lost(env, parcel))
    }

    /// Lets an agreement use pictures signed with a key that no certificate proves. Both sides must
    /// sign, so neither the payer nor the administrator of the reader can impose a key.
    pub fn accept_key(env: Env, id: BytesN<32>, key: BytesN<32>) -> Result<(), AgreementError> {
        keep_alive(&env);
        let mut agreement = load(&env, &id)?;
        agreement.terms.payer.require_auth();
        agreement.terms.beneficiary.require_auth();
        if !agreement.accepted_keys.contains(&key) {
            agreement.accepted_keys.push_back(key.clone());
            save(&env, &id, &agreement);
            KeyAccepted { id, key }.publish(&env);
        }
        Ok(())
    }

    /// Sends the money that waits for `owner`, after a payment that it could not receive.
    pub fn withdraw(env: Env, token: Address, owner: Address) -> Result<i128, AgreementError> {
        keep_alive(&env);
        money::withdraw(&env, &token, &owner).ok_or(AgreementError::NothingToWithdraw)
    }

    /// Keeps an agreement readable for 180 more days. Open to anyone, for long agreements.
    pub fn keep_alive(env: Env, id: BytesN<32>) -> Result<(), AgreementError> {
        keep_alive(&env);
        load(&env, &id)?;
        keep_entry_alive(&env, &Storage::Agreement(id));
        Ok(())
    }

    pub fn agreement(env: Env, id: BytesN<32>) -> Option<Agreement> {
        env.storage().persistent().get(&Storage::Agreement(id))
    }

    /// When the agreement can be settled if nothing new happens, in Unix time.
    pub fn takes_effect(env: Env, id: BytesN<32>) -> Result<u64, AgreementError> {
        load(&env, &id).map(|agreement| takes_effect(&agreement))
    }

    pub fn credit(env: Env, token: Address, owner: Address) -> i128 {
        money::credit(&env, &token, &owner)
    }

    /// Pixels of a parcel that were lost: one bit per pixel. Pictures taken before the loss cannot
    /// be references for them any more.
    pub fn lost(env: Env, parcel: Parcel) -> Bytes {
        land::lost(&env, &parcel, 0).write(&env)
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }
}

fn check(terms: &Terms, config: &Config) -> Result<(), AgreementError> {
    let number = |day| date::days(day).ok_or(AgreementError::InvalidTerms);
    let (first, last) = (number(terms.first_day)?, number(terms.last_day)?);
    let valid = terms.parcel.area().check().is_ok()
        && first <= last
        && last - first <= MAX_PERIOD_DAYS
        && terms.amount > 0
        && terms.bounty >= 0
        && terms.amount.checked_add(terms.bounty).is_some()
        && terms.amount.checked_mul(MAX_ADVANCE_BPS as i128).is_some()
        && terms.advance_bps <= MAX_ADVANCE_BPS
        && terms.bounty < terms.amount - advance(terms)
        && (config.shortest_answer_time..=MAX_TIME).contains(&terms.answer_time)
        && (config.shortest_answer_time..=MAX_TIME).contains(&terms.search_time)
        && terms.payer != terms.beneficiary;
    valid.then_some(()).ok_or(AgreementError::InvalidTerms)
}

fn advance(terms: &Terms) -> i128 {
    terms.amount * terms.advance_bps as i128 / 10_000
}

/// Asks the reader what a picture shows. Its refusals keep their own names.
fn observe(env: &Env, evidence: &Evidence, parcel: &Parcel) -> Result<Observation, AgreementError> {
    match ReaderClient::new(env, &config(env).reader).try_observe(evidence, parcel) {
        Ok(Ok(seen)) => Ok(seen),
        Err(Ok(refusal)) => panic_with_error!(env, refusal),
        Err(Err(InvokeError::Contract(code))) => {
            panic_with_error!(env, soroban_sdk::Error::from_contract_error(code))
        }
        _ => Err(AgreementError::ReaderFailed),
    }
}

/// When the current status becomes final: from then on, pictures are refused and money moves.
fn takes_effect(agreement: &Agreement) -> u64 {
    let terms = &agreement.terms;
    // A period in the past is allowed: it starts to count when the agreement is created.
    let period_end = end_of(terms.last_day).max(agreement.created_at);
    match agreement.status {
        Status::Waiting => period_end + terms.search_time,
        // Not before the end of the period: the forest must stand until then.
        Status::Standing => agreement.deadline.max(period_end + terms.answer_time),
        _ => agreement.deadline,
    }
}

/// During an alert, the day of the picture that opened it.
fn open_loss(agreement: &Agreement) -> Option<u32> {
    let last = agreement.verdicts.last().filter(|_| agreement.status == Status::Alert);
    last.map(|loss| loss.acquired_on)
}

/// Whether a picture of the forest shows that a loss seen some days earlier was a false alarm.
fn answers(standing_day: u32, loss_day: u32) -> bool {
    match (date::days(standing_day), date::days(loss_day)) {
        (Some(standing), Some(loss)) => standing > loss && standing - loss <= ANSWER_DAYS,
        _ => false,
    }
}

/// Whether a day is at most [`SEASON_DAYS`] from the date of one of the references, in any year.
fn in_season(day: u32, references: &Vec<u32>) -> bool {
    let Some(number) = date::days(day) else { return false };
    let year = day / 10_000;
    references.iter().any(|reference| {
        (year - 1..=year + 1).any(|year| {
            // Most years have no 29 February: the day before stands for it.
            let same_date = date::days(year * 10_000 + reference % 10_000);
            let same_date = same_date.or(date::days(year * 10_000 + 228));
            same_date.is_some_and(|same_date| number.abs_diff(same_date) <= SEASON_DAYS)
        })
    })
}

fn days(count: u32) -> u64 {
    count as u64 * DAY_SECONDS
}

/// Last second of a day, in Unix time. Days are checked before they are stored.
fn end_of(day: u32) -> u64 {
    days(date::days(day).unwrap_or(0) + 1)
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Storage::Config).unwrap()
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Agreement, AgreementError> {
    let entry = Storage::Agreement(id.clone());
    env.storage().persistent().get(&entry).ok_or(AgreementError::UnknownAgreement)
}

fn save(env: &Env, id: &BytesN<32>, agreement: &Agreement) {
    let entry = Storage::Agreement(id.clone());
    env.storage().persistent().set(&entry, agreement);
    keep_entry_alive(env, &entry);
}

/// Keeps the settings of the contract readable. Its code is paid for by a separate command.
fn keep_alive(env: &Env) {
    let contract = env.current_contract_address();
    env.deployer().extend_ttl_for_contract_instance(contract, 30 * DAY, 90 * DAY);
}

fn keep_entry_alive(env: &Env, entry: &Storage) {
    let longest = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(entry, longest / 2, longest);
}

//! Pays a community for the part of its forest that still stands.
//!
//! A payer locks money for a forest. Later, anyone brings signed satellite pictures and the contract
//! decides alone, pixel by pixel (60 m, a third of a hectare):
//!
//! - seen standing in the last 90 days of the period: the community is paid for this pixel;
//! - seen gone at any time of the period: it is lost, and its money goes back. But a picture of the
//!   next 30 days can answer. Haze can hide a forest for a day, but no forest grows back in a month;
//! - when clouds hide the forest, the radar can prove that it stands. It never takes money away;
//! - not seen at the end, because of clouds or because nobody looked: its money goes back too.
//!
//! The order in which people bring the pictures changes nothing. The dates when money moves are known
//! from the first day. There is no administrator, and the code cannot be replaced.
#![no_std]

extern crate alloc;
#[cfg(test)]
extern crate std;

mod judge;
mod land;
mod money;
mod pixels;
mod types;

use canopee_core::date;
use canopee_core::radar::change::STANDING;
use canopee_reader_interface::radar::{Comparison, RadarClient};
use canopee_reader_interface::{Observation, Parcel, PhotosClient, Picture};
use judge::{judge, Seen, Verdict, AGAIN_DAYS, ANSWER_DAYS};
use pixels::{compare, forest, index, usual, Pixels, Usual};
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, vec, Address, Bytes, BytesN, Env, Symbol,
    Vec,
};
pub use types::*;

/// Ledgers of 5 seconds in a day.
const DAY: u32 = 17_280;
const DAY_SECONDS: u64 = 86_400;
/// Days that Copernicus may need to publish a picture.
const PUBLICATION_DAYS: u32 = 5;
/// Days that three passes of the radar take after the first one. A satellite comes back every 12 days.
const RADAR_DAYS: u32 = 60;
/// Days around the date of a reference, in any year, during which the trees must have their leaves.
const SEASON_DAYS: u32 = 30;
/// Longest time between the latest reference and the period.
const REFERENCE_DAYS: u32 = 400;
const MIN_REFERENCES: u32 = 3;
/// Share of a parcel that must be forest on the references, in percent.
const FOREST_SHARE: u32 = 90;
/// More parcels would not fit in the transaction that creates the agreement.
const MAX_PLOTS: u32 = 50;
/// The community may get at most half of the money in advance.
const MAX_ADVANCE_BPS: u32 = 5_000;
const MAX_PERIOD_DAYS: u32 = 366;
/// The pictures of more days would not fit in one entry of the storage, if there was one every day.
const PAGE_DAYS: u32 = 100;
/// Longest `answer_time`, in seconds.
const MAX_TIME: u64 = 366 * DAY_SECONDS;

#[contracttype]
enum Storage {
    Config,
    Agreement(BytesN<32>),
    /// One parcel of an agreement, without what the pictures showed.
    Plot(BytesN<32>, u32),
    /// What the pictures of [`PAGE_DAYS`] days showed of a parcel, from the first day of the period.
    Sights(BytesN<32>, u32, u32),
    /// Losses in a square of 64 x 64 pixels: zone of the globe, column and row of the square.
    Lost(i32, u32, u32),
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
    pub plots: u32,
    pub amount: i128,
    pub advance: i128,
    pub bounty: i128,
}

/// A picture was accepted. `outcome` is what the money would do without any other picture.
#[contractevent]
pub struct Shown {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub plot: u32,
    pub day: u32,
    /// Pixels that still stand on this picture, and pixels that are gone.
    pub still: u32,
    pub gone: u32,
    pub outcome: Outcome,
}

/// The radar saw a whole parcel standing.
#[contractevent]
pub struct Stood {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub plot: u32,
    /// Day of the first of the three images.
    pub day: u32,
    /// How much the forest changed, in hundredths of square decibels.
    pub change: u32,
    pub outcome: Outcome,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub id: BytesN<32>,
    #[topic]
    pub plot: u32,
    pub outcome: Outcome,
    pub to_community: i128,
    pub to_payer: i128,
    pub to_reporters: i128,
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

#[contractevent]
pub struct ReadersAccepted {
    #[topic]
    pub id: BytesN<32>,
    pub readers: Readers,
}

#[contract]
pub struct AgreementContract;

#[contractimpl]
impl AgreementContract {
    pub fn __constructor(env: Env, readers: Readers, shortest_answer_time: u64) {
        let config = Config { readers, shortest_answer_time };
        env.storage().instance().set(&Storage::Config, &config);
    }

    /// The forest that an agreement would protect: one bit per pixel. Someone must have read all the
    /// references for this parcel in the last days.
    pub fn forest(
        env: Env,
        parcel: Parcel,
        references: Vec<Picture>,
    ) -> Result<Bytes, AgreementError> {
        let land = vec![&env, parcel.clone()];
        let past = past(&env, &config(&env).readers, &land, &references)?;
        Ok(forest(&past.usual[0]).write(&env, size(&parcel)))
    }

    /// Locks the money of the payer, pays the advance, and returns the identifier of the agreement.
    ///
    /// The identifier is a hash of the terms and of `nonce`, any number that tells apart several
    /// agreements with the same terms. There is no shared counter: two people who create an
    /// agreement at the same moment do not disturb each other.
    pub fn create(env: Env, terms: Terms, nonce: u64) -> Result<BytesN<32>, AgreementError> {
        terms.payer.require_auth();
        keep_alive(&env);
        let config = config(&env);
        land::check(&env, &terms.land)?;
        check(&terms, &config)?;
        let id = env.crypto().sha256(&(terms.clone(), nonce).to_xdr(&env)).to_bytes();
        if Self::agreement(env.clone(), id.clone()).is_some() {
            return Err(AgreementError::AlreadyExists);
        }

        let mut past = past(&env, &config.readers, &terms.land, &terms.references)?;
        check_dates(&terms, &past.seen_on)?;
        let mut counts = Vec::new(&env);
        for (index, parcel) in (0..).zip(terms.land.iter()) {
            let usual = &mut past.usual[index as usize];
            if !terms.despite_losses {
                let lost = land::lost(&env, &parcel, past.seen_on.iter().min().unwrap_or(0));
                lost.iter().for_each(|pixel| usual[pixel as usize] = 0);
            }
            let count = forest(usual).count();
            if 100 * count < FOREST_SHARE * size(&parcel) {
                return Err(AgreementError::NotAForest);
            }
            counts.push_back(count);
            let usual = Bytes::from_slice(&env, &usual[..size(&parcel) as usize]);
            let (sights, stood) = (Vec::new(&env), Vec::new(&env));
            let plot = Plot { usual, sights, stood, settled: false };
            save(&env, &Storage::Plot(id.clone(), index), &plot);
        }
        let agreement = Agreement {
            created_at: env.ledger().timestamp(),
            seen_on: past.seen_on,
            forest: counts,
            accepted_keys: Vec::new(&env),
            readers: config.readers,
            own_readers: false,
            terms,
        };
        save(&env, &Storage::Agreement(id.clone()), &agreement);

        let terms = &agreement.terms;
        let advance = money::advance(terms);
        money::lock(&env, &terms.token, &terms.payer, terms.amount + terms.bounty);
        money::pay(&env, &terms.token, &terms.beneficiary, advance);
        Created {
            id: id.clone(),
            payer: terms.payer.clone(),
            beneficiary: terms.beneficiary.clone(),
            plots: terms.land.len(),
            amount: terms.amount,
            advance,
            bounty: terms.bounty,
        }
        .publish(&env);
        Ok(id)
    }

    /// Brings a picture of a parcel, that someone read at the reader in the last days. Open to
    /// anyone: the picture speaks, not its sender. The `reporter` gets a part of the bounty if this
    /// picture ends up being the first proof of a loss.
    pub fn submit(
        env: Env,
        id: BytesN<32>,
        plot: u32,
        picture: Picture,
        reporter: Address,
    ) -> Result<Outcome, AgreementError> {
        keep_alive(&env);
        let (agreement, mut state) = load_open(&env, &id, plot)?;
        let terms = &agreement.terms;
        let parcel = terms.land.get(plot).ok_or(AgreementError::UnknownPlot)?;
        let seen = look(&env, &agreement.readers, &parcel, &picture)?;
        if !seen.certified && !agreement.accepted_keys.contains(&picture.key) {
            return Err(AgreementError::KeyNotAccepted);
        }
        let day = seen.acquired_on;
        let after = number(day).saturating_sub(number(terms.last_day));
        if day < terms.first_day || after > if terms.radar { AGAIN_DAYS } else { ANSWER_DAYS } {
            return Err(AgreementError::OutsidePeriod);
        }
        let (mut still, mut gone) = compare(&usual(&state.plot.usual), &index(&seen.index));
        if after > ANSWER_DAYS {
            still = Pixels::NONE;
        }
        // The first reason why this picture cannot show a new loss.
        let refusal = if !terms.evergreen && !in_season(day, &agreement.seen_on) {
            Some(AgreementError::OutOfSeason)
        } else if after > 0 {
            Some(AgreementError::OutsidePeriod)
        } else if env.ledger().timestamp() >= losses_until(&agreement) {
            Some(AgreementError::TooLateForLosses)
        } else {
            None
        };
        let mut again = Pixels::NONE;
        if let Some(refusal) = refusal {
            // It can still confirm a known loss, against an answer of the radar.
            if terms.radar && refusal != AgreementError::OutOfSeason {
                again = gone;
            }
            let confirms = !again.and(&lost_before(&state.looks, day)).is_empty();
            if still.is_empty() && !confirms && !gone.is_empty() {
                return Err(refusal);
            }
            gone = Pixels::NONE;
        }
        if still.is_empty() && gone.is_empty() && again.is_empty() {
            return Err(AgreementError::NothingToSee);
        }

        let certified = seen.certified && !agreement.own_readers;
        let shown = Seen { day: number(day), still, gone, again };
        remember(&mut state.looks, Look { day, shown, by: reporter, certified });
        save_looks(&env, &id, plot, terms, &state, day);
        let (outcome, _) = outcome(terms, &state);
        let (still, gone) = (still.count(), gone.count());
        Shown { id, plot, day, still, gone, outcome }.publish(&env);
        Ok(outcome)
    }

    /// Shows on the radar that a whole parcel stands, even under clouds. Open to anyone.
    ///
    /// Three images of the period are compared with six older ones: see `radar::Comparison`. Someone
    /// must have read them all at the radar reader in the last weeks.
    pub fn submit_radar(
        env: Env,
        id: BytesN<32>,
        plot: u32,
        passes: Vec<Picture>,
        references: Vec<Picture>,
    ) -> Result<Outcome, AgreementError> {
        keep_alive(&env);
        let (agreement, mut state) = load_open(&env, &id, plot)?;
        let terms = &agreement.terms;
        if !terms.radar {
            return Err(AgreementError::NoRadar);
        }
        let parcel = terms.land.get(plot).ok_or(AgreementError::UnknownPlot)?;
        let forest = forest(&usual(&state.plot.usual)).write(&env, size(&parcel));
        let change = RadarClient::new(&env, &agreement.readers.radar).change(&Comparison {
            parcel,
            forest,
            passes,
            references,
        });
        if change.unproved.iter().any(|key| !agreement.accepted_keys.contains(&key)) {
            return Err(AgreementError::KeyNotAccepted);
        }
        if change.reference >= terms.first_day {
            return Err(AgreementError::ReferenceTooRecent);
        }
        let day = change.first;
        if day < terms.first_day || number(day) > number(terms.last_day) + ANSWER_DAYS {
            return Err(AgreementError::OutsidePeriod);
        }
        if change.amount as u64 > STANDING {
            return Err(AgreementError::ChangedOnRadar);
        }
        if let Err(at) = state.plot.stood.binary_search(day) {
            state.plot.stood.insert(at, day);
            save(&env, &Storage::Plot(id.clone(), plot), &state.plot);
        }
        let (outcome, _) = outcome(terms, &state);
        Stood { id, plot, day, change: change.amount, outcome }.publish(&env);
        Ok(outcome)
    }

    /// Moves the money of some parcels once the time to answer is over, or sooner if they were
    /// entirely kept. Open to anyone.
    pub fn settle(
        env: Env,
        id: BytesN<32>,
        plots: Vec<u32>,
    ) -> Result<Vec<Outcome>, AgreementError> {
        keep_alive(&env);
        let agreement = load(&env, &id)?;
        let terms = &agreement.terms;
        let now = env.ledger().timestamp();
        let mut outcomes = Vec::new(&env);
        let mut bill = money::Bill::new(&agreement);
        for index in plots.iter() {
            let mut state = load_state(&env, &id, terms, index)?;
            if state.plot.settled {
                return Err(AgreementError::AlreadySettled);
            }
            let (outcome, verdict) = outcome(terms, &state);
            if now < settles_at(&agreement, &outcome, &verdict) {
                return Err(AgreementError::TooEarly);
            }
            state.plot.settled = true;
            save(&env, &Storage::Plot(id.clone(), index), &state.plot);

            let parcel = terms.land.get(index).ok_or(AgreementError::UnknownPlot)?;
            let proofs = || {
                let all = state.looks.iter().zip(&verdict.proved);
                all.filter(|(_, lost)| !lost.is_empty())
            };
            let reporters = proofs().map(|(look, lost)| (look.by.clone(), lost.count())).collect();
            let (to_community, to_payer, to_reporters) = bill.add(index, outcome, reporters);
            // The memory of the land is for everyone, so it asks for more than the money does.
            let sure = |look: &Look| look.certified && in_season(look.day, &agreement.seen_on);
            let losses: alloc::vec::Vec<(u32, Pixels)> = proofs()
                .filter(|(look, _)| sure(look))
                .map(|(look, lost)| (look.day, *lost))
                .collect();
            land::record_lost(&env, &parcel, &losses);
            Settled { id: id.clone(), plot: index, outcome, to_community, to_payer, to_reporters }
                .publish(&env);
            outcomes.push_back(outcome);
        }
        // Everything is saved before any payment.
        bill.pay(&env, terms);
        Ok(outcomes)
    }

    /// Corrects a loss that nobody answered in time: the pixels that a picture of the next 30 days
    /// shows standing are forgotten. Open to anyone, and no money moves. Returns the pixels of the
    /// parcel that stay lost.
    pub fn restore(
        env: Env,
        parcel: Parcel,
        references: Vec<Picture>,
        picture: Picture,
    ) -> Result<Bytes, AgreementError> {
        keep_alive(&env);
        let readers = config(&env).readers;
        let past = past(&env, &readers, &vec![&env, parcel.clone()], &references)?;
        let seen = look(&env, &readers, &parcel, &picture)?;
        if !seen.certified {
            return Err(AgreementError::KeyNotAccepted);
        }
        if past.seen_on.iter().any(|day| day >= seen.acquired_on) {
            return Err(AgreementError::ReferenceTooRecent);
        }
        let (still, _) = compare(&past.usual[0], &index(&seen.index));
        if !land::restore(&env, &parcel, seen.acquired_on, &still) {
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
        let mut agreement = signed_by_both(&env, &id)?;
        if !agreement.accepted_keys.contains(&key) {
            agreement.accepted_keys.push_back(key.clone());
            save(&env, &Storage::Agreement(id.clone()), &agreement);
            KeyAccepted { id, key }.publish(&env);
        }
        Ok(())
    }

    /// Lets an agreement ask other contracts what the pictures show, for example if Copernicus
    /// changes its files in the middle of the period. Both sides must sign. What was already shown
    /// stays.
    pub fn accept_readers(
        env: Env,
        id: BytesN<32>,
        readers: Readers,
    ) -> Result<(), AgreementError> {
        keep_alive(&env);
        let mut agreement = signed_by_both(&env, &id)?;
        (agreement.readers, agreement.own_readers) = (readers.clone(), true);
        save(&env, &Storage::Agreement(id.clone()), &agreement);
        ReadersAccepted { id, readers }.publish(&env);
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
        let agreement = load(&env, &id)?;
        keep_entry_alive(&env, &Storage::Agreement(id.clone()));
        for plot in 0..agreement.terms.land.len() {
            keep_entry_alive(&env, &Storage::Plot(id.clone(), plot));
            for entry in page_entries(&id, &agreement.terms, plot) {
                if env.storage().persistent().has(&entry) {
                    keep_entry_alive(&env, &entry);
                }
            }
        }
        Ok(())
    }

    pub fn agreement(env: Env, id: BytesN<32>) -> Option<Agreement> {
        env.storage().persistent().get(&Storage::Agreement(id))
    }

    pub fn plot(env: Env, id: BytesN<32>, plot: u32) -> Option<Plot> {
        let terms = Self::agreement(env.clone(), id.clone())?.terms;
        let mut known: Plot = env.storage().persistent().get(&Storage::Plot(id.clone(), plot))?;
        for page in pages(&env, &id, &terms, plot) {
            known.sights.append(&page);
        }
        Some(known)
    }

    /// What is known of a parcel today, and when its money can move.
    pub fn report(env: Env, id: BytesN<32>, plot: u32) -> Result<Report, AgreementError> {
        let agreement = load(&env, &id)?;
        let state = load_state(&env, &id, &agreement.terms, plot)?;
        let (outcome, verdict) = outcome(&agreement.terms, &state);
        let usual = usual(&state.plot.usual);
        let bits = |pixels: &Pixels| pixels.write(&env, state.plot.usual.len());
        Ok(Report {
            outcome,
            forest: bits(&forest(&usual)),
            kept: bits(&verdict.kept),
            lost: bits(&verdict.lost),
            losses_until: losses_until(&agreement),
            answers_until: answers_until(&agreement),
            settles_at: settles_at(&agreement, &outcome, &verdict),
        })
    }

    pub fn credit(env: Env, token: Address, owner: Address) -> i128 {
        money::credit(&env, &token, &owner)
    }

    /// Pixels of a parcel that were lost in a past agreement: one bit per pixel. They do not count
    /// in an agreement with references from before the loss, unless its payer accepts it.
    pub fn lost(env: Env, parcel: Parcel) -> Bytes {
        land::lost(&env, &parcel, 0).write(&env, size(&parcel))
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }
}

fn check(terms: &Terms, config: &Config) -> Result<(), AgreementError> {
    let number = |day| date::days(day).ok_or(AgreementError::InvalidTerms);
    let (first, last) = (number(terms.first_day)?, number(terms.last_day)?);
    let pixels: u32 = terms.land.iter().map(|parcel| size(&parcel)).sum();
    let valid = first <= last
        && last - first <= MAX_PERIOD_DAYS
        // At least one unit for each pixel. With less, the share of a parcel could be smaller than its
        // advance, because of the rounding.
        && terms.amount >= pixels as i128
        && terms.bounty >= 0
        && terms.amount.checked_add(terms.bounty).is_some_and(|all| all <= money::MOST)
        && terms.advance_bps <= MAX_ADVANCE_BPS
        && terms.bounty < terms.amount - money::advance(terms)
        && (config.shortest_answer_time..=MAX_TIME).contains(&terms.answer_time)
        && terms.payer != terms.beneficiary;
    valid.then_some(()).ok_or(AgreementError::InvalidTerms)
}

fn check_dates(terms: &Terms, seen_on: &Vec<u32>) -> Result<(), AgreementError> {
    let latest = seen_on.iter().max().unwrap_or(0);
    if latest >= terms.first_day {
        return Err(AgreementError::ReferenceTooRecent);
    }
    if number(terms.first_day) - number(latest) > REFERENCE_DAYS {
        return Err(AgreementError::ReferencesTooOld);
    }
    // Otherwise a forest cut after the last season would be paid: no picture could show it.
    if !terms.evergreen && !in_season(terms.last_day, seen_on) {
        return Err(AgreementError::EndsOutOfSeason);
    }
    Ok(())
}

/// What the references show.
struct Past {
    /// For each parcel, the usual index of its pixels.
    usual: alloc::vec::Vec<[u8; pixels::MOST]>,
    seen_on: Vec<u32>,
}

fn past(
    env: &Env,
    readers: &Readers,
    land: &Vec<Parcel>,
    references: &Vec<Picture>,
) -> Result<Past, AgreementError> {
    if references.len() < MIN_REFERENCES {
        return Err(AgreementError::TooFewReferences);
    }
    let answers = PhotosClient::new(env, &readers.photos).seen(land, references);
    let mut answers = answers.iter();
    let mut seen_on = Vec::new(env);
    let mut all = alloc::vec::Vec::with_capacity(land.len() as usize);
    for parcel in 0..land.len() {
        let mut usual = Usual::new();
        for _ in references.iter() {
            let seen = answers.next().flatten().ok_or(AgreementError::PictureNotRead)?;
            if !seen.certified {
                return Err(AgreementError::KeyNotAccepted);
            }
            if parcel == 0 {
                let year = |day: u32| day / 10_000;
                if seen_on.iter().any(|other| year(other) == year(seen.acquired_on)) {
                    return Err(AgreementError::SameYear);
                }
                seen_on.push_back(seen.acquired_on);
            }
            usual.add(&index(&seen.index));
        }
        all.push(usual.mean());
    }
    Ok(Past { usual: all, seen_on })
}

/// Asks a reader what one picture shows of one parcel.
fn look(
    env: &Env,
    readers: &Readers,
    parcel: &Parcel,
    picture: &Picture,
) -> Result<Observation, AgreementError> {
    let (land, pictures) = (vec![env, parcel.clone()], vec![env, picture.clone()]);
    let answers = PhotosClient::new(env, &readers.photos).seen(&land, &pictures);
    answers.first().flatten().ok_or(AgreementError::PictureNotRead)
}

/// A parcel, out of the storage. Reading what the pictures showed costs a lot, so it is done once.
struct State {
    /// Its `sights` are empty: they are in `looks`.
    plot: Plot,
    /// Oldest day first, each day once.
    looks: alloc::vec::Vec<Look>,
}

/// The same as [`Sight`], out of the storage.
struct Look {
    day: u32,
    shown: Seen,
    by: Address,
    certified: bool,
}

/// Adds what a picture shows, in the order of the days. Pictures of the same day complete each other.
fn remember(looks: &mut alloc::vec::Vec<Look>, new: Look) {
    let at = looks.partition_point(|look| look.day < new.day);
    match looks.get_mut(at).filter(|look| look.day == new.day) {
        Some(known) => {
            let (shown, more) = (&mut known.shown, new.shown);
            shown.still = shown.still.or(&more.still);
            shown.gone = shown.gone.or(&more.gone);
            shown.again = shown.again.or(&more.again);
            known.certified &= new.certified;
        }
        None => looks.insert(at, new),
    }
}

/// Pixels that a picture of the [`AGAIN_DAYS`] before a day showed gone.
fn lost_before(looks: &[Look], day: u32) -> Pixels {
    let recent = |look: &&Look| look.day < day && number(day) - look.shown.day <= AGAIN_DAYS;
    looks.iter().filter(recent).fold(Pixels::NONE, |all, look| all.or(&look.shown.gone))
}

/// What the pictures brought so far say.
fn outcome(terms: &Terms, state: &State) -> (Outcome, Verdict) {
    let forest = forest(&usual(&state.plot.usual));
    let days: alloc::vec::Vec<Seen> = state.looks.iter().map(|look| look.shown).collect();
    let stood: alloc::vec::Vec<u32> = state.plot.stood.iter().map(number).collect();
    let verdict = judge(&forest, &days, &stood, number(terms.last_day));
    let (kept, lost) = (verdict.kept.count(), verdict.lost.count());
    (Outcome { kept, lost, unseen: forest.count() - kept - lost }, verdict)
}

/// End of the time to show a loss: all the pictures that could answer the last one are public. A
/// period in the past is allowed, and then this time starts when the agreement is created.
fn losses_until(agreement: &Agreement) -> u64 {
    let terms = &agreement.terms;
    let published = number(terms.last_day) + 1 + ANSWER_DAYS + PUBLICATION_DAYS;
    (published as u64 * DAY_SECONDS).max(agreement.created_at + terms.answer_time)
}

/// End of the time to answer: from then on, pictures are refused and money moves.
fn answers_until(agreement: &Agreement) -> u64 {
    let terms = &agreement.terms;
    let end = losses_until(agreement) + terms.answer_time;
    if !terms.radar {
        return end;
    }
    // The radar needs three passes, and the first one can come 30 days after a loss.
    let days = number(terms.last_day) + 1 + ANSWER_DAYS + RADAR_DAYS + PUBLICATION_DAYS;
    end.max(days as u64 * DAY_SECONDS)
}

/// When the money of a parcel can move. A parcel that was entirely kept does not need any answer.
fn settles_at(agreement: &Agreement, outcome: &Outcome, verdict: &Verdict) -> u64 {
    if outcome.lost == 0 && outcome.unseen == 0 && !verdict.open {
        losses_until(agreement)
    } else {
        answers_until(agreement)
    }
}

/// Whether a day is at most [`SEASON_DAYS`] from the date of one of the references, in any year.
fn in_season(day: u32, references: &Vec<u32>) -> bool {
    let year = day / 10_000;
    references.iter().any(|reference| {
        (year - 1..=year + 1).any(|year| {
            // Most years have no 29 February: the day before stands for it.
            let same_date = date::days(year * 10_000 + reference % 10_000);
            let same_date = same_date.or(date::days(year * 10_000 + 228));
            same_date.is_some_and(|same_date| number(day).abs_diff(same_date) <= SEASON_DAYS)
        })
    })
}

/// Number of a day, in Unix time. Readers and [`check`] only let real days in.
fn number(day: u32) -> u32 {
    date::days(day).unwrap_or(0)
}

fn size(parcel: &Parcel) -> u32 {
    parcel.width * parcel.height
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Storage::Config).unwrap()
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Agreement, AgreementError> {
    let entry = Storage::Agreement(id.clone());
    env.storage().persistent().get(&entry).ok_or(AgreementError::UnknownAgreement)
}

fn load_state(
    env: &Env,
    id: &BytesN<32>,
    terms: &Terms,
    plot: u32,
) -> Result<State, AgreementError> {
    let known: Option<Plot> = env.storage().persistent().get(&Storage::Plot(id.clone(), plot));
    let read = |sight: Sight| Look {
        day: sight.day,
        shown: Seen {
            day: number(sight.day),
            still: Pixels::read(&sight.still),
            gone: Pixels::read(&sight.gone),
            again: Pixels::read(&sight.again),
        },
        by: sight.by,
        certified: sight.certified,
    };
    Ok(State {
        plot: known.ok_or(AgreementError::UnknownPlot)?,
        looks: pages(env, id, terms, plot).flat_map(|page| page.into_iter().map(read)).collect(),
    })
}

/// Saves what the pictures showed, in the page of this day.
fn save_looks(env: &Env, id: &BytesN<32>, plot: u32, terms: &Terms, state: &State, day: u32) {
    let bits = |pixels: &Pixels| pixels.write(env, state.plot.usual.len());
    let write = |look: &Look| Sight {
        day: look.day,
        still: bits(&look.shown.still),
        gone: bits(&look.shown.gone),
        again: if look.shown.again.is_empty() { Bytes::new(env) } else { bits(&look.shown.again) },
        by: look.by.clone(),
        certified: look.certified,
    };
    let page_of = |day: u32| (day - number(terms.first_day)) / PAGE_DAYS;
    let page = page_of(number(day));
    let looks = state.looks.iter().filter(|look| page_of(look.shown.day) == page);
    let sights = Vec::from_iter(env, looks.map(write));
    save(env, &Storage::Sights(id.clone(), plot, page), &sights);
}

/// What the pictures showed of a parcel, in pages of [`PAGE_DAYS`] days, oldest first.
fn pages<'a>(
    env: &'a Env,
    id: &'a BytesN<32>,
    terms: &Terms,
    plot: u32,
) -> impl Iterator<Item = Vec<Sight>> + 'a {
    page_entries(id, terms, plot).filter_map(|entry| env.storage().persistent().get(&entry))
}

fn page_entries<'a>(
    id: &'a BytesN<32>,
    terms: &Terms,
    plot: u32,
) -> impl Iterator<Item = Storage> + 'a {
    let days = number(terms.last_day) + AGAIN_DAYS - number(terms.first_day);
    (0..=days / PAGE_DAYS).map(move |page| Storage::Sights(id.clone(), plot, page))
}

/// A parcel that still accepts pictures.
fn load_open(env: &Env, id: &BytesN<32>, plot: u32) -> Result<(Agreement, State), AgreementError> {
    let agreement = load(env, id)?;
    let state = load_state(env, id, &agreement.terms, plot)?;
    if state.plot.settled {
        return Err(AgreementError::AlreadySettled);
    }
    if env.ledger().timestamp() >= answers_until(&agreement) {
        return Err(AgreementError::TooLate);
    }
    Ok((agreement, state))
}

fn signed_by_both(env: &Env, id: &BytesN<32>) -> Result<Agreement, AgreementError> {
    let agreement = load(env, id)?;
    agreement.terms.payer.require_auth();
    agreement.terms.beneficiary.require_auth();
    Ok(agreement)
}

fn save<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, entry: &Storage, value: &T) {
    env.storage().persistent().set(entry, value);
    keep_entry_alive(env, entry);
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

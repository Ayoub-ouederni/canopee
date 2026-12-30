//! How much everyone gets, and every payment of the contract.

use crate::types::{Agreement, Outcome, Terms};
use crate::{save, Storage};
use alloc::vec::Vec;
use core::cmp::Reverse;
use core::ops::AddAssign;
use soroban_sdk::{contractevent, token::TokenClient, Address, Env};

/// People who can share the bounty of one parcel. Without a limit, someone could prove a few pixels
/// each day under a hundred names, and the payments would not fit in a transaction any more.
const MOST_REPORTERS: usize = 10;
/// Largest amount of an agreement. Multiplied by a number of pixels, it still fits in 128 bits.
pub const MOST: i128 = i128::MAX >> 16;

/// A payment that the receiver could not take, for example because it has no trustline yet. The
/// money waits for it, and the agreement goes on.
#[contractevent]
pub struct Credited {
    #[topic]
    pub owner: Address,
    pub token: Address,
    pub amount: i128,
}

/// Money that the community gets at once.
pub fn advance(terms: &Terms) -> i128 {
    terms.amount / 10_000 * terms.advance_bps as i128
        + terms.amount % 10_000 * terms.advance_bps as i128 / 10_000
}

/// Adds up what some parcels of an agreement cost.
pub struct Bill<'a> {
    agreement: &'a Agreement,
    /// Pixels of the whole forest.
    forest: u32,
    to_community: i128,
    to_payer: i128,
    to_reporters: Vec<(Address, i128)>,
}

impl<'a> Bill<'a> {
    pub fn new(agreement: &'a Agreement) -> Self {
        let forest = agreement.forest.iter().sum();
        Self { agreement, forest, to_community: 0, to_payer: 0, to_reporters: Vec::new() }
    }

    /// Adds a parcel, and returns the money that goes to the community, to the payer and to the
    /// reporters. The three together are always the whole money locked for this parcel. `proofs` has
    /// one line per picture that proved a loss, the oldest first: who brought it, and how many pixels.
    pub fn add(
        &mut self,
        plot: u32,
        outcome: Outcome,
        proofs: Vec<(Address, u32)>,
    ) -> (i128, i128, i128) {
        let terms = &self.agreement.terms;
        let before: u32 = self.agreement.forest.iter().take(plot as usize).sum();
        let pixels = self.agreement.forest.get(plot).unwrap_or(0);
        // The parts of all the parcels add up to the whole, whatever the rounding.
        let up_to = |total: i128, count: u32| total * count as i128 / self.forest as i128;
        let part = |total| up_to(total, before + pixels) - up_to(total, before);
        let share = |total: i128, count: u32| total * count as i128 / pixels as i128;

        let (amount, advance, bounty) =
            (part(terms.amount), part(advance(terms)), part(terms.bounty));
        // The advance is never taken back, even if less of the forest remains.
        let to_community = (share(amount, outcome.kept) - advance).max(0);
        let mut to_reporters = 0;
        for (reporter, lost) in best(proofs) {
            let reward = share(bounty, lost);
            to_reporters += reward;
            add(&mut self.to_reporters, &reporter, reward);
        }
        let to_payer = amount - advance + bounty - to_community - to_reporters;
        self.to_community += to_community;
        self.to_payer += to_payer;
        (to_community, to_payer, to_reporters)
    }

    pub fn pay(self, env: &Env, terms: &Terms) {
        pay(env, &terms.token, &terms.beneficiary, self.to_community);
        pay(env, &terms.token, &terms.payer, self.to_payer);
        for (reporter, reward) in self.to_reporters {
            pay(env, &terms.token, &reporter, reward);
        }
    }
}

/// How many lost pixels each reporter proved, for those who proved the most.
fn best(proofs: Vec<(Address, u32)>) -> Vec<(Address, u32)> {
    let mut proofs: Vec<(usize, (Address, u32))> = proofs.into_iter().enumerate().collect();
    // Once sorted, the proofs of a person are side by side. Looking for each person among all the
    // others would cost too much: there can be one per day.
    proofs.sort_by(|(_, (a, _)), (_, (b, _))| a.cmp(b));
    let mut reporters: Vec<(usize, (Address, u32))> = Vec::new();
    for (at, (by, lost)) in proofs {
        match reporters.last_mut() {
            Some((_, (known, total))) if *known == by => *total += lost,
            _ => reporters.push((at, (by, lost))),
        }
    }
    // With as many pixels, whoever has the oldest picture comes first.
    reporters.sort_by_key(|(at, (_, lost))| (Reverse(*lost), *at));
    reporters.into_iter().take(MOST_REPORTERS).map(|(_, reporter)| reporter).collect()
}

fn add<T: AddAssign>(totals: &mut Vec<(Address, T)>, owner: &Address, more: T) {
    match totals.iter_mut().find(|(known, _)| known == owner) {
        Some((_, total)) => *total += more,
        None => totals.push((owner.clone(), more)),
    }
}

pub fn lock(env: &Env, token: &Address, from: &Address, amount: i128) {
    TokenClient::new(env, token).transfer(from, env.current_contract_address(), &amount);
}

pub fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount == 0 || transfer(env, token, to, amount) {
        return;
    }
    let entry = Storage::Credit(token.clone(), to.clone());
    save(env, &entry, &(credit(env, token, to) + amount));
    Credited { owner: to.clone(), token: token.clone(), amount }.publish(env);
}

pub fn credit(env: &Env, token: &Address, owner: &Address) -> i128 {
    let entry = Storage::Credit(token.clone(), owner.clone());
    env.storage().persistent().get(&entry).unwrap_or(0)
}

/// Sends the money that waits for `owner`. Returns nothing if there is none or if it still fails.
pub fn withdraw(env: &Env, token: &Address, owner: &Address) -> Option<i128> {
    let amount = credit(env, token, owner);
    if amount == 0 || !transfer(env, token, owner, amount) {
        return None;
    }
    env.storage().persistent().remove(&Storage::Credit(token.clone(), owner.clone()));
    Some(amount)
}

fn transfer(env: &Env, token: &Address, to: &Address, amount: i128) -> bool {
    let from = env.current_contract_address();
    matches!(TokenClient::new(env, token).try_transfer(&from, to, &amount), Ok(Ok(())))
}

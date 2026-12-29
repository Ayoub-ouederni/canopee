//! Every payment of the contract goes through here.

use crate::{keep_entry_alive, Storage};
use soroban_sdk::{contractevent, token::TokenClient, Address, Env};

/// A payment that the receiver could not take, for example because it has no trustline yet. The
/// money waits for it, and the agreement goes on.
#[contractevent]
pub struct Credited {
    #[topic]
    pub owner: Address,
    pub token: Address,
    pub amount: i128,
}

pub fn lock(env: &Env, token: &Address, from: &Address, amount: i128) {
    TokenClient::new(env, token).transfer(from, env.current_contract_address(), &amount);
}

pub fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    if amount == 0 || transfer(env, token, to, amount) {
        return;
    }
    let entry = Storage::Credit(token.clone(), to.clone());
    env.storage().persistent().set(&entry, &(credit(env, token, to) + amount));
    keep_entry_alive(env, &entry);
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

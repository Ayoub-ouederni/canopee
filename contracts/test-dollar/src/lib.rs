//! Play money for the demo: anyone can create some, so it is worth nothing. The agreements accept
//! any Stellar token, such as USDC; this one saves visitors from asking a faucet.
#![no_std]

use soroban_sdk::token::TokenInterface;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, MuxedAddress,
    String,
};

const DAY: u32 = 17_280;
/// Most money that one call creates: 10,000 dollars.
const MAX_MINT: i128 = 10_000 * 10_000_000;

#[contracttype]
enum Storage {
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
struct Allowance {
    amount: i128,
    live_until_ledger: u32,
}

#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum DollarError {
    /// Amounts are positive, and one call creates at most 10,000 dollars.
    InvalidAmount = 200,
    InsufficientBalance = 201,
    InsufficientAllowance = 202,
    /// The end of the allowance is in the past, or too far away.
    InvalidExpiration = 203,
}

#[contractevent(data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

/// A transfer to one customer of an exchange or of a wallet.
#[contractevent(topics = ["transfer"])]
pub struct TransferMuxed {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub to_muxed_id: u64,
}

#[contractevent(data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent(data_format = "vec")]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contract]
pub struct TestDollar;

#[contractimpl]
impl TestDollar {
    /// Creates play money for anyone.
    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), DollarError> {
        if !(1..=MAX_MINT).contains(&amount) {
            return Err(DollarError::InvalidAmount);
        }
        add(&env, &to, amount);
        Mint { to, amount }.publish(&env);
        Ok(())
    }
}

#[contractimpl]
impl TokenInterface for TestDollar {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        allowance(&env, &from, &spender)
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        check_amount(&env, amount);
        let now = env.ledger().sequence();
        let entry = Storage::Allowance(from.clone(), spender.clone());
        if amount > 0 {
            if live_until_ledger < now || live_until_ledger > env.ledger().max_live_until_ledger() {
                env.panic_with_error(DollarError::InvalidExpiration);
            }
            env.storage().temporary().set(&entry, &Allowance { amount, live_until_ledger });
            let life = live_until_ledger - now;
            env.storage().temporary().extend_ttl(&entry, life, life);
        } else {
            env.storage().temporary().remove(&entry);
        }
        Approve { from, spender, amount, live_until_ledger }.publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        balance(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        let receiver = to.address();
        take(&env, &from, amount);
        add(&env, &receiver, amount);
        match to.id() {
            Some(to_muxed_id) => {
                TransferMuxed { from, to: receiver, amount, to_muxed_id }.publish(&env);
            }
            None => Transfer { from, to: receiver, amount }.publish(&env),
        }
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        spend(&env, &from, &spender, amount);
        take(&env, &from, amount);
        add(&env, &to, amount);
        Transfer { from, to, amount }.publish(&env);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        take(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        spend(&env, &from, &spender, amount);
        take(&env, &from, amount);
        Burn { from, amount }.publish(&env);
    }

    fn decimals(_env: Env) -> u32 {
        7
    }

    fn name(env: Env) -> String {
        String::from_str(&env, "Canopee test dollar, worth nothing")
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "tUSD")
    }
}

fn check_amount(env: &Env, amount: i128) {
    if amount < 0 {
        env.panic_with_error(DollarError::InvalidAmount);
    }
}

fn balance(env: &Env, owner: &Address) -> i128 {
    env.storage().persistent().get(&Storage::Balance(owner.clone())).unwrap_or(0)
}

fn set_balance(env: &Env, owner: &Address, amount: i128) {
    let entry = Storage::Balance(owner.clone());
    env.storage().persistent().set(&entry, &amount);
    env.storage().persistent().extend_ttl(&entry, 60 * DAY, 120 * DAY);
    let contract = env.current_contract_address();
    env.deployer().extend_ttl_for_contract_instance(contract, 30 * DAY, 90 * DAY);
}

fn add(env: &Env, owner: &Address, amount: i128) {
    match balance(env, owner).checked_add(amount) {
        Some(total) => set_balance(env, owner, total),
        None => env.panic_with_error(DollarError::InvalidAmount),
    }
}

fn take(env: &Env, owner: &Address, amount: i128) {
    check_amount(env, amount);
    let owned = balance(env, owner);
    if owned < amount {
        env.panic_with_error(DollarError::InsufficientBalance);
    }
    set_balance(env, owner, owned - amount);
}

fn allowance(env: &Env, from: &Address, spender: &Address) -> i128 {
    let entry = Storage::Allowance(from.clone(), spender.clone());
    let known: Option<Allowance> = env.storage().temporary().get(&entry);
    known.filter(|a| a.live_until_ledger >= env.ledger().sequence()).map_or(0, |a| a.amount)
}

fn spend(env: &Env, from: &Address, spender: &Address, amount: i128) {
    check_amount(env, amount);
    let allowed = allowance(env, from, spender);
    if allowed < amount {
        env.panic_with_error(DollarError::InsufficientAllowance);
    }
    let entry = Storage::Allowance(from.clone(), spender.clone());
    if let Some(known) = env.storage().temporary().get::<_, Allowance>(&entry) {
        let amount = allowed - amount;
        env.storage().temporary().set(&entry, &Allowance { amount, ..known });
    }
}

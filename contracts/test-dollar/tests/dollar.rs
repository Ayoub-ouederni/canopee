use canopee_test_dollar::{DollarError, TestDollar, TestDollarClient};
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{Address, Env, Error};

#[test]
fn behaves_like_money() {
    let env = Env::default();
    env.mock_all_auths();
    let dollar = TestDollarClient::new(&env, &env.register(TestDollar, ()));
    let [ann, bob, shop] = core::array::from_fn(|_| Address::generate(&env));
    let refused = |error: DollarError| Err(Ok(Error::from_contract_error(error as u32)));

    assert_eq!(dollar.try_mint(&ann, &0), Err(Ok(DollarError::InvalidAmount)));
    assert_eq!(dollar.try_mint(&ann, &100_000_000_001), Err(Ok(DollarError::InvalidAmount)));
    dollar.mint(&ann, &100);
    dollar.transfer(&ann, &bob, &40);
    assert_eq!(dollar.try_transfer(&ann, &bob, &61), refused(DollarError::InsufficientBalance));
    assert_eq!(dollar.try_transfer(&ann, &bob, &-1), refused(DollarError::InvalidAmount));
    dollar.transfer(&ann, &ann, &60);
    assert_eq!((dollar.balance(&ann), dollar.balance(&bob)), (60, 40));

    let now = env.ledger().sequence();
    assert_eq!(
        dollar.try_transfer_from(&shop, &ann, &shop, &1),
        refused(DollarError::InsufficientAllowance)
    );
    dollar.approve(&ann, &shop, &30, &(now + 100));
    dollar.transfer_from(&shop, &ann, &shop, &10);
    dollar.burn_from(&shop, &ann, &5);
    assert_eq!((dollar.allowance(&ann, &shop), dollar.balance(&ann)), (15, 45));
    env.ledger().set_sequence_number(now + 101);
    assert_eq!(dollar.allowance(&ann, &shop), 0);
    let past = dollar.try_approve(&ann, &shop, &30, &now);
    assert_eq!(past, refused(DollarError::InvalidExpiration));

    dollar.burn(&ann, &45);
    assert_eq!(dollar.balance(&ann) + dollar.balance(&bob) + dollar.balance(&shop), 50);
}

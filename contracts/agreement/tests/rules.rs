//! The rules and the money, with a stand-in for the reader that says what each test needs.

mod world;

use canopee_agreement::{AgreementError, Outcome, Terms};
use canopee_reader_interface::radar::Change;
use canopee_reader_interface::{Parcel, Picture};
use soroban_sdk::testutils::{Address as _, MockAuth, MockAuthInvoke};
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{vec, Address, BytesN, IntoVal, Vec};
use world::{outcome, readers, refusal, World, DAY};

/// Days after New Year's Day 2027 when money can move in the agreement of `terms`.
const LOSSES_UNTIL: u64 = 365 + 35;
const ANSWERS_UNTIL: u64 = LOSSES_UNTIL + 20;

#[test]
fn a_standing_forest_is_paid_after_the_period() {
    let world = World::new();
    let id = world.create();
    assert_eq!(world.balances(), [998_900, 300, 0, 800]);
    // Standing in June: nobody knows yet what happens until December.
    world.at(160);
    assert_eq!(world.show(&id, 20270601, 0..100, 0..0), Ok(outcome(0, 0, 100)));
    world.at(340);
    assert_eq!(world.show(&id, 20271003, 0..100, 0..0), Ok(outcome(100, 0, 0)));
    // Until 35 days after the period, someone can still show a loss.
    world.at(LOSSES_UNTIL - 1);
    assert_eq!(world.settle(&id), Err(AgreementError::TooEarly));
    world.at(LOSSES_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(100, 0, 0)));
    assert_eq!(world.balances(), [999_000, 1_000, 0, 0]);
    assert_eq!(world.settle(&id), Err(AgreementError::AlreadySettled));
    let more = world.show(&id, 20271101, 0..100, 0..0);
    assert_eq!(more, refusal(AgreementError::AlreadySettled));
}

#[test]
fn the_community_is_paid_for_the_part_that_remains() {
    let world = World::new();
    let id = world.create();
    world.at(340);
    assert_eq!(world.show(&id, 20270710, 20..100, 0..20), Ok(outcome(0, 20, 80)));
    assert_eq!(world.show(&id, 20271110, 0..95, 0..0), Ok(outcome(75, 20, 5)));
    world.at(ANSWERS_UNTIL - 1);
    assert_eq!(world.settle(&id), Err(AgreementError::TooEarly));
    world.at(ANSWERS_UNTIL);
    let late = world.show(&id, 20271110, 0..100, 0..0);
    assert_eq!(late, refusal(AgreementError::TooLate));
    assert_eq!(world.settle(&id), Ok(outcome(75, 20, 5)));
    // 75 % of 1,000 for the community, advance included, and 20 % of the bounty for the reporter.
    assert_eq!(world.balances(), [998_900 + 250 + 80, 750, 20, 0]);
}

#[test]
fn the_advance_is_never_taken_back() {
    let world = World::new();
    let id = world.create();
    world.at(340);
    assert_eq!(world.show(&id, 20271110, 0..10, 10..100), Ok(outcome(10, 90, 0)));
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(10, 90, 0)));
    assert_eq!(world.balances(), [998_900 + 700 + 10, 300, 90, 0]);
}

#[test]
fn a_forest_that_nobody_shows_is_not_paid() {
    let world = World::new();
    let id = world.create();
    world.at(300);
    assert_eq!(world.show(&id, 20271002, 0..100, 0..0), Ok(outcome(0, 0, 100)));
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(0, 0, 100)));
    assert_eq!(world.balances(), [998_900 + 800, 300, 0, 0]);
}

#[test]
fn a_false_alarm_can_be_answered() {
    let world = World::new();
    let id = world.create();
    world.at(LOSSES_UNTIL - 1);
    assert_eq!(world.show(&id, 20271215, 0..100, 0..0), Ok(outcome(100, 0, 0)));
    // Haze on the last day of the period, shown at the last moment.
    assert_eq!(world.show(&id, 20271231, 0..0, 0..100), Ok(outcome(0, 100, 0)));
    world.at(LOSSES_UNTIL);
    // Too late for more losses, not for an answer. It can be younger than the period.
    let loss = world.show(&id, 20271230, 0..0, 0..100);
    assert_eq!(loss, refusal(AgreementError::TooLateForLosses));
    let late = world.show(&id, 20280131, 0..100, 0..0);
    assert_eq!(late, refusal(AgreementError::OutsidePeriod));
    assert_eq!(world.show(&id, 20280130, 0..60, 60..100), Ok(outcome(60, 40, 0)));
    assert_eq!(world.settle(&id), Err(AgreementError::TooEarly));
    assert_eq!(world.show(&id, 20280102, 60..100, 0..0), Ok(outcome(100, 0, 0)));
    // Nothing is left to answer: no need to wait.
    assert_eq!(world.settle(&id), Ok(outcome(100, 0, 0)));
}

#[test]
fn only_pictures_of_the_period_count() {
    let world = World::new();
    let id = world.create();
    world.at(LOSSES_UNTIL - 1);
    let outside = || refusal(AgreementError::OutsidePeriod);
    assert_eq!(world.show(&id, 20261231, 0..100, 0..0), outside());
    assert_eq!(world.show(&id, 20261231, 0..0, 0..100), outside());
    // The forest can fall on the day after.
    assert_eq!(world.show(&id, 20280101, 0..0, 0..100), outside());
    assert_eq!(world.show(&id, 20280101, 0..10, 10..100), Ok(outcome(10, 0, 90)));
    assert_eq!(world.show(&id, 20270101, 0..0, 0..5), Ok(outcome(5, 5, 90)));
    // Clouds, or pixels in doubt.
    assert_eq!(world.show(&id, 20270601, 0..0, 0..0), refusal(AgreementError::NothingToSee));
}

/// A forest that loses its leaves in winter, and pictures of three summers.
#[test]
fn bare_trees_in_winter_are_not_a_loss() {
    let world = World::new();
    let mut terms = world.terms();
    terms.evergreen = false;
    terms.references = world.references(&terms.land, &[20240229, 20250801, 20261215]);
    let id = world.agreement.create(&terms, &0);
    world.at(360);
    for day in [20270115, 20270331, 20270701, 20270901, 20271114] {
        let bare = world.show(&id, day, 0..0, 0..100);
        assert_eq!(bare, refusal(AgreementError::OutOfSeason), "{day}");
        // Leaves prove a forest at any time.
        assert_eq!(world.show(&id, day, 0..10, 10..100).unwrap().lost, 0, "{day}");
    }
    // 30 days before or after the date of a reference, even across the end of a year.
    for (nonce, day) in (1..).zip([20270114, 20270129, 20270330, 20270702, 20270831, 20271115]) {
        let id = world.agreement.create(&terms, &nonce);
        assert_eq!(world.show(&id, day, 0..0, 0..100).unwrap().lost, 100, "{day}");
    }
}

/// A year with a 29 February has one more day between two seasons.
#[test]
fn a_season_can_turn_around_29_february() {
    let world = World::new();
    let mut terms = world.terms();
    terms.evergreen = false;
    terms.references = world.references(&terms.land, &[20240229, 20250801, 20270802]);
    (terms.first_day, terms.last_day) = (20280101, 20280330);
    let id = world.agreement.create(&terms, &0);
    let bare = world.show(&id, 20280129, 0..0, 0..100);
    assert_eq!(bare, refusal(AgreementError::OutOfSeason));
    assert!(world.show(&id, 20280330, 0..0, 0..100).is_ok());
    assert!(world.show(&id, 20280130, 0..0, 0..100).is_ok());
}

/// The community cannot wait for the end of the season, cut the forest, and still be paid.
#[test]
fn a_period_ends_when_a_loss_can_be_shown() {
    let world = World::new();
    let mut terms = world.terms();
    terms.references = world.references(&terms.land, &[20240801, 20250715, 20260720]);
    let mut try_until = |last_day, evergreen| {
        (terms.last_day, terms.evergreen) = (last_day, evergreen);
        world.agreement.try_create(&terms, &0).map(|_| ())
    };
    for last_day in [20270331, 20270614, 20270901, 20271231] {
        let late = try_until(last_day, false);
        assert_eq!(late, Err(Ok(AgreementError::EndsOutOfSeason)), "{last_day}");
    }
    assert_eq!(try_until(20270615, false), Ok(()));
    assert_eq!(try_until(20270831, false), Ok(()));
    assert_eq!(try_until(20271231, true), Ok(()));
}

#[test]
fn a_large_forest_is_one_agreement() {
    let world = World::new();
    let mut terms = world.terms();
    // Three parcels of 100, 50 and 60 pixels, and money that cannot be divided by 210.
    let parcel = |column, height| Parcel { column, height, ..terms.land.get_unchecked(0) };
    let land = vec![&world.env, parcel(100, 10), parcel(110, 5), parcel(120, 6)];
    terms.references = world.references(&land, &[20240801, 20250715, 20260720]);
    terms.land = land;
    let id = world.agreement.create(&terms, &0);
    world.at(340);
    let show = |plot, still, gone| world.show_plot(&id, plot, 20271110, still, gone);
    assert_eq!(show(0, 0..100, 0..0), Ok(outcome(100, 0, 0)));
    assert_eq!(show(1, 0..0, 0..50), Ok(outcome(0, 50, 0)));
    assert_eq!(show(2, 0..30, 0..0), Ok(outcome(30, 0, 30)));
    assert_eq!(show(3, 0..30, 0..0), refusal(AgreementError::UnknownPlot));

    world.at(LOSSES_UNTIL);
    let settle = |plots: &[u32]| {
        let plots = Vec::from_slice(&world.env, plots);
        world.agreement.try_settle(&id, &plots).map(Result::unwrap)
    };
    assert_eq!(settle(&[0, 1]), refusal(AgreementError::TooEarly));
    assert_eq!(settle(&[0, 0]), refusal(AgreementError::AlreadySettled));
    // 1,000 x 100 / 210 = 476 for the first parcel, 142 of them in advance.
    assert_eq!(settle(&[0]).unwrap().get(0), Some(outcome(100, 0, 0)));
    assert_eq!(world.balances(), [998_900 + 47, 300 + 334, 0, 1_100 - 300 - 334 - 47]);
    world.at(ANSWERS_UNTIL);
    assert_eq!(settle(&[2, 1]).unwrap().len(), 2);
    // Then 286 for the last one, half of it kept, 86 of them in advance.
    assert_eq!(world.balances(), [998_900 + 47 + 700 - 334 - 57 + 29, 634 + 57, 24, 0]);
}

#[test]
fn land() {
    let world = World::new();
    let good = world.terms();
    let first = good.land.get_unchecked(0);
    let try_land = |land: std::vec::Vec<Parcel>| {
        let land = Vec::from_iter(&world.env, land);
        let references = world.references(&land, &[20240801, 20250715, 20260720]);
        let terms = Terms { land, references, amount: 10_000, ..good.clone() };
        world.agreement.try_create(&terms, &0).map(|_| ())
    };
    let row = |count: u32| {
        (0..count).map(|i| Parcel { row: 10 * (i / 17), column: 10 * (i % 17), ..first.clone() })
    };
    let refused = Err(Ok(AgreementError::InvalidLand));
    assert_eq!(try_land(row(50).collect()), Ok(()));
    assert_eq!(try_land(row(51).collect()), refused);
    assert_eq!(try_land(std::vec![]), refused);
    let beside = |column, row| Parcel { column, row, ..first.clone() };
    assert_eq!(try_land(std::vec![first.clone(), beside(110, 200)]), Ok(()));
    assert_eq!(try_land(std::vec![first.clone(), beside(109, 209)]), refused);
    assert_eq!(try_land(std::vec![first.clone(), beside(91, 191)]), refused);
    let elsewhere = soroban_sdk::Symbol::new(&world.env, "20LKQ");
    assert_eq!(
        try_land(std::vec![first.clone(), Parcel { tile: elsewhere, ..beside(110, 200) }]),
        refused
    );
    assert_eq!(try_land(std::vec![Parcel { width: 0, ..first.clone() }]), refused);
    assert_eq!(try_land(std::vec![Parcel { height: 25, ..first.clone() }]), refused);
    assert_eq!(try_land(std::vec![beside(185, 200)]), refused);
}

#[test]
fn references() {
    let world = World::new();
    let good = world.terms();
    let refuse = |change: &dyn Fn(&mut Terms), error| {
        let mut terms = good.clone();
        change(&mut terms);
        assert_eq!(world.agreement.try_create(&terms, &0), Err(Ok(error)));
    };
    let with = |terms: &mut Terms, picture: Picture| terms.references.push_back(picture);
    let forest = |day, count| world.reference(&good.land, day, count);
    refuse(&|t| t.references = t.references.slice(..2), AgreementError::TooFewReferences);
    refuse(&|t| with(t, forest(20250901, 100)), AgreementError::SameYear);
    refuse(&|t| with(t, forest(20270101, 100)), AgreementError::ReferenceTooRecent);
    refuse(&|t| with(t, forest(20190801, 89)), AgreementError::NotAForest);
    refuse(
        &|t| with(t, world.signed_by(2, false, &good.land, 20190801, 0..100, 0..0)),
        AgreementError::KeyNotAccepted,
    );
    refuse(&|t| t.land = moved(&good.land), AgreementError::PictureNotRead);
    refuse(&|t| (t.first_day, t.last_day) = (20280101, 20281231), AgreementError::ReferencesTooOld);

    // Ten pixels were bare in 2019: they do not count.
    let mut terms = good.clone();
    with(&mut terms, forest(20190801, 90));
    assert_eq!(world.agreement.forest(&terms.land.get_unchecked(0), &terms.references).len(), 13);
    let id = world.agreement.create(&terms, &0);
    assert_eq!(world.show(&id, 20271201, 0..60, 60..100), Ok(outcome(60, 30, 0)));
}

fn moved(land: &Vec<Parcel>) -> Vec<Parcel> {
    let parcel = land.get_unchecked(0);
    vec![land.env(), Parcel { column: parcel.column + 1, ..parcel }]
}

#[test]
fn terms_must_make_sense() {
    let world = World::new();
    let good = world.terms();
    let changes: [&dyn Fn(&mut Terms); 15] = [
        &|t| t.amount = 0,
        &|t| t.amount = -1,
        // Less than one unit for each pixel.
        &|t| (t.amount, t.advance_bps, t.bounty) = (99, 0, 0),
        &|t| t.amount = i128::MAX,
        &|t| t.amount = 1 << 111,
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
        &|t| t.beneficiary = t.payer.clone(),
    ];
    for (i, change) in changes.iter().enumerate() {
        let mut terms = good.clone();
        change(&mut terms);
        let result = world.agreement.try_create(&terms, &0);
        assert_eq!(result, Err(Ok(AgreementError::InvalidTerms)), "change {i}");
    }
    assert_eq!(world.balances(), [1_000_000, 0, 0, 0]);
    let unknown = BytesN::from_array(&world.env, &[0; 32]);
    assert_eq!(world.settle(&unknown), Err(AgreementError::UnknownAgreement));

    let first = world.agreement.create(&good, &0);
    assert_eq!(world.agreement.try_create(&good, &0), Err(Ok(AgreementError::AlreadyExists)));
    assert_ne!(world.agreement.create(&good, &1), first);
}

/// Someone locks money for a single day of haze on the forest of someone else, and lets it end.
#[test]
fn a_false_loss_does_not_stop_anyone() {
    let world = World::new();
    let mut terms = world.terms();
    (terms.first_day, terms.last_day, terms.answer_time) = (20261116, 20261116, DAY);
    let id = world.agreement.create(&terms, &0);
    assert_eq!(world.show(&id, 20261116, 0..20, 20..100), Ok(outcome(20, 80, 0)));
    assert_eq!(world.lost(), 0);
    world.at(2);
    assert_eq!(world.settle(&id), Ok(outcome(20, 80, 0)));
    assert_eq!(world.lost(), 80);

    // A new payer is warned. If it knows that the forest stands, it can say so.
    let mut honest = world.terms();
    let refused = world.agreement.try_create(&honest, &0);
    assert_eq!(refused, Err(Ok(AgreementError::NotAForest)));
    honest.despite_losses = true;
    let id = world.agreement.create(&honest, &0);
    assert_eq!(world.show(&id, 20271201, 0..100, 0..0), Ok(outcome(100, 0, 0)));
    honest.despite_losses = false;

    // Or anyone erases the mark with a picture of the next 30 days and a certified key.
    let restore = |picture: Picture| {
        let parcel = honest.land.get_unchecked(0);
        let result = world.agreement.try_restore(&parcel, &honest.references, &picture);
        result.map(|lost| world::count(&lost.unwrap()))
    };
    let picture = |day, still, gone| world.signed_by(1, true, &honest.land, day, still, gone);
    let late = || refusal(AgreementError::NotAnAnswer);
    assert_eq!(restore(picture(20261116, 0..100, 0..0)), late());
    assert_eq!(restore(picture(20261217, 0..100, 0..0)), late());
    let unproved = world.signed_by(2, false, &honest.land, 20261120, 0..100, 0..0);
    assert_eq!(restore(unproved), refusal(AgreementError::KeyNotAccepted));
    // Pixel by pixel: under a cloud, or still bare, it stays lost.
    assert_eq!(restore(picture(20261118, 0..20, 20..100)), late());
    assert_eq!(restore(picture(20261120, 0..50, 0..0)), Ok(50));
    assert_eq!(restore(picture(20261122, 0..95, 95..100)), Ok(5));
    assert_eq!(world.lost(), 5);
    let id = world.agreement.create(&honest, &1);
    assert_eq!(world.show(&id, 20271201, 0..100, 0..0), Ok(outcome(95, 0, 0)));
    assert_eq!(restore(picture(20261216, 0..100, 0..0)), Ok(0));
    assert_eq!(restore(picture(20261216, 0..100, 0..0)), late());
}

/// Someone proves losses on many days, to fill the memory of the land.
#[test]
fn the_closest_losses_are_put_together() {
    let world = World::new();
    let id = world.create();
    world.at(LOSSES_UNTIL - 1);
    // One pixel on 16 June, then one a day in July and August: more than the memory keeps apart.
    let days = (0..31).map(|at| 20270701 + at).chain((0..9).map(|at| 20270801 + at));
    for (pixel, day) in (0..).zip([20270616].into_iter().chain(days)) {
        world.show(&id, day, 0..0, pixel..pixel + 1).unwrap();
    }
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(0, 41, 59)));
    assert_eq!(world.lost(), 41);

    // References of the first year do not count any more, even for the oldest losses.
    let mut terms = world.terms();
    (terms.first_day, terms.last_day) = (20280101, 20280731);
    terms.references = world.references(&terms.land, &[20250710, 20260710, 20270615]);
    let refused = world.agreement.try_create(&terms, &0);
    assert_eq!(refused, Err(Ok(AgreementError::NotAForest)));
    let restore = |day| {
        let picture = world.signed_by(1, true, &terms.land, day, 0..100, 0..0);
        let parcel = terms.land.get_unchecked(0);
        let restored = world.agreement.try_restore(&parcel, &world.terms().references, &picture);
        restored.map(|lost| world::count(&lost.unwrap()))
    };
    // The loss of June is far from the others: it kept its day, and a picture still answers it.
    assert_eq!(restore(20270617), Ok(40));
    // Losses of a few days in a row share an answer.
    let left = restore(20270731).unwrap();
    assert!((9..15).contains(&left), "{left}");
    assert_eq!(restore(20270815), Ok(0));
}

/// Two tiles of the satellite overlap: the same land has two addresses, and one memory.
#[test]
fn a_loss_is_known_in_the_next_tile_too() {
    let world = World::new();
    let parcel = |tile: &str, column| {
        let first = world.land().get_unchecked(0);
        Parcel { tile: soroban_sdk::Symbol::new(&world.env, tile), column, row: 70, ..first }
    };
    // 20LLP starts 1,667 pixels east of 20LKP.
    let (west, east) = (parcel("20LKP", 1_707), parcel("20LLP", 40));
    let mut terms = world.terms();
    terms.land = vec![&world.env, west];
    terms.references = world.references(&terms.land, &[20240801, 20250715, 20260720]);
    let id = world.agreement.create(&terms, &0);
    world.at(LOSSES_UNTIL - 1);
    let picture = world.signed_by(1, true, &terms.land, 20270710, 0..70, 70..100);
    world.bring(&id, 0, &picture).unwrap();
    world.at(ANSWERS_UNTIL);
    world.settle(&id).unwrap();

    let lost = |parcel| world::count(&world.agreement.lost(&parcel));
    assert_eq!([lost(east.clone()), lost(parcel("20LLP", 45))], [30, 15]);
    assert_eq!(lost(parcel("26LLP", 40)), 0);
    let land = vec![&world.env, east];
    let references = world.references(&land, &[20240801, 20250715, 20260720]);
    let sold_twice = world.agreement.try_create(&Terms { land, references, ..terms }, &0);
    assert_eq!(sold_twice, Err(Ok(AgreementError::NotAForest)));
    // Nobody can make an agreement about a tile that does not exist.
    let land = vec![&world.env, parcel("20LIP", 40)];
    let references = world.references(&land, &[20240801, 20250715, 20260720]);
    let nowhere = world.agreement.try_create(&Terms { land, references, ..world.terms() }, &0);
    assert_eq!(nowhere, Err(Ok(AgreementError::InvalidLand)));
}

/// Lost land can become a forest again: three later pictures prove it, as for any other land.
#[test]
fn only_later_pictures_prove_that_lost_land_is_a_forest_again() {
    let world = World::new();
    let id = world.create();
    world.at(LOSSES_UNTIL - 1);
    assert_eq!(world.show(&id, 20270710, 0..20, 20..100), Ok(outcome(0, 80, 20)));
    world.at(ANSWERS_UNTIL);
    assert!(world.settle(&id).is_ok());

    let mut terms = world.terms();
    (terms.first_day, terms.last_day) = (20310101, 20310731);
    let mut try_with = |days: &[u32]| {
        terms.references = world.references(&terms.land, days);
        world.agreement.try_create(&terms, &0).map(|_| ())
    };
    let not_a_forest = Err(Ok(AgreementError::NotAForest));
    assert_eq!(try_with(&[20260710, 20280710, 20290710, 20300710]), not_a_forest);
    assert_eq!(try_with(&[20270710, 20280710, 20300710]), not_a_forest);
    assert_eq!(try_with(&[20270711, 20280710, 20300710]), Ok(()));
    // The past stays readable.
    assert_eq!(world.lost(), 80);
}

#[test]
fn a_key_without_certificate_needs_both_sides() {
    let world = World::new();
    let id = world.create();
    let land = world.terms().land;
    let picture = world.signed_by(2, false, &land, 20271201, 0..100, 0..0);
    assert_eq!(world.bring(&id, 0, &picture), refusal(AgreementError::KeyNotAccepted));

    let args = (id.clone(), picture.key.clone()).into_val(&world.env);
    let accept = || world.agreement.try_accept_key(&id, &picture.key).is_ok();
    needs_both_sides(&world, "accept_key", args, accept);
    assert_eq!(world.bring(&id, 0, &picture), Ok(outcome(100, 0, 0)));

    // The two sides can lose their money with this key, but not mark the land of everyone.
    let picture = world.signed_by(2, false, &land, 20270901, 0..0, 0..100);
    assert_eq!(world.bring(&id, 0, &picture), Ok(outcome(0, 100, 0)));
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(0, 100, 0)));
    assert_eq!(world.lost(), 0);
}

/// Copernicus changes its files in the middle of the year, and the reader cannot open them.
#[test]
fn another_reader_needs_both_sides() {
    let world = World::new();
    let id = world.create();
    assert_eq!(world.show(&id, 20270601, 5..100, 0..5), Ok(outcome(0, 5, 95)));

    let other = world.other_reader();
    let picture = world.picture_on(&other, 20271201, 0..100);
    assert_eq!(world.bring(&id, 0, &picture), refusal(AgreementError::PictureNotRead));
    let readers = readers(&other);
    let args = (id.clone(), readers.clone()).into_val(&world.env);
    let accept = || world.agreement.try_accept_readers(&id, &readers).is_ok();
    needs_both_sides(&world, "accept_readers", args, accept);
    // What was shown before stays, and the other agreements keep the usual reader.
    assert_eq!(world.bring(&id, 0, &picture), Ok(outcome(95, 5, 0)));
    let other_id = world.agreement.create(&world.terms(), &1);
    let refused = world.bring(&other_id, 0, &picture);
    assert_eq!(refused, refusal(AgreementError::PictureNotRead));

    // Only the usual reader writes in the memory of the land.
    let picture = world.loss_on(&readers.photos, 20271001, 0..50);
    assert_eq!(world.bring(&id, 0, &picture), Ok(outcome(50, 50, 0)));
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(50, 50, 0)));
    assert_eq!(world.lost(), 5);
}

fn needs_both_sides(
    world: &World,
    fn_name: &str,
    args: Vec<soroban_sdk::Val>,
    act: impl Fn() -> bool,
) {
    let sign = |who: &[&Address]| {
        let contract = &world.agreement.address;
        let invoke = MockAuthInvoke { contract, fn_name, args: args.clone(), sub_invokes: &[] };
        let auths: std::vec::Vec<_> =
            who.iter().map(|address| MockAuth { address, invoke: &invoke }).collect();
        world.env.mock_auths(&auths);
        act()
    };
    assert!(!sign(&[&world.payer]));
    assert!(!sign(&[&world.village]));
    assert!(!sign(&[&world.reporter, &world.payer]));
    assert!(sign(&[&world.payer, &world.village]));
    world.env.mock_all_auths();
}

#[test]
fn only_the_payer_can_lock_its_money() {
    let world = World::new();
    let terms = world.terms();
    world.env.mock_auths(&[]);
    assert!(world.agreement.try_create(&terms, &0).is_err());
    assert_eq!(world.balances(), [1_000_000, 0, 0, 0]);
}

/// The first day of a loss is the proof, whoever came first. Two reporters share the bounty.
#[test]
fn reporters_share_the_bounty() {
    let world = World::new();
    let id = world.create();
    world.at(300);
    assert_eq!(world.show(&id, 20270801, 0..0, 0..50), Ok(outcome(0, 50, 50)));
    let early = Address::generate(&world.env);
    let land = world.terms().land;
    let picture = world.signed_by(1, true, &land, 20270701, 20..100, 0..20);
    assert_eq!(world.agreement.submit(&id, &0, &picture, &early), outcome(0, 50, 50));
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(0, 50, 50)));
    assert_eq!((world.money.balance(&early), world.money.balance(&world.reporter)), (20, 30));
}

/// Twelve people prove a loss: the ten who prove the most are paid, and the payer keeps the rest.
#[test]
fn ten_reporters_at_most_share_the_bounty() {
    let world = World::new();
    let id = world.create();
    world.at(300);
    let land = world.terms().land;
    let reporters: std::vec::Vec<Address> =
        (0..12).map(|_| Address::generate(&world.env)).collect();
    // The first two prove a single pixel, the others nine.
    let mut end = 0;
    for (at, reporter) in (0..).zip(&reporters) {
        let start = end;
        end += if at < 2 { 1 } else { 9 };
        let picture = world.signed_by(1, true, &land, 20270601 + at, 0..0, start..end);
        world.agreement.submit(&id, &0, &picture, reporter);
    }
    world.at(ANSWERS_UNTIL);
    assert_eq!(world.settle(&id), Ok(outcome(0, 92, 8)));
    let paid = |at: usize| world.money.balance(&reporters[at]);
    assert_eq!((paid(0), paid(1), paid(2), paid(11)), (0, 0, 9, 9));
    assert_eq!(world.balances(), [998_900 + 710, 300, 0, 0]);
    assert_eq!(world.lost(), 92, "the land remembers them all");
}

#[test]
fn nobody_can_block_a_payment() {
    let world = World::new();
    let id = world.create();
    assert_eq!(world.show(&id, 20270601, 0..0, 0..100), Ok(outcome(0, 100, 0)));
    world.at(ANSWERS_UNTIL);

    // The reporter cannot receive money. The payer still gets its refund.
    let asset = StellarAssetClient::new(&world.env, &world.money.address);
    asset.set_authorized(&world.reporter, &false);
    assert_eq!(world.settle(&id), Ok(outcome(0, 100, 0)));
    assert_eq!(world.balances(), [998_900 + 700, 300, 0, 100]);
    let token = &world.money.address;
    assert_eq!(world.agreement.credit(token, &world.reporter), 100);
    let withdraw = |owner| world.agreement.try_withdraw(token, owner).map(Result::unwrap);
    let nothing = || refusal(AgreementError::NothingToWithdraw);
    assert_eq!(withdraw(&world.reporter), nothing());
    assert_eq!(withdraw(&world.village), nothing());

    asset.set_authorized(&world.reporter, &true);
    assert_eq!(withdraw(&world.reporter), Ok(100));
    assert_eq!(withdraw(&world.reporter), nothing());
    assert_eq!(world.balances(), [998_900 + 700, 300, 100, 0]);
}

/// A community without an account yet: the advance waits, and the agreement still works.
#[test]
fn a_community_without_an_account() {
    let world = World::new();
    let mut terms = world.terms();
    let stranger = "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
    terms.beneficiary = Address::from_str(&world.env, stranger);
    world.agreement.create(&terms, &0);
    assert_eq!(world.agreement.credit(&terms.token, &terms.beneficiary), 300);
    assert_eq!(world.balances(), [998_900, 0, 0, 1_100]);
}

/// A picture every day, until the last one that counts.
#[test]
fn a_parcel_has_room_for_all_the_pictures_of_a_year() {
    let world = World::new();
    let mut terms = world.terms();
    let parcel = Parcel { column: 0, row: 0, width: 24, height: 24, ..terms.land.get_unchecked(0) };
    terms.land = vec![&world.env, parcel];
    terms.references = world.references(&terms.land, &[20240801, 20250715, 20260720]);
    terms.radar = true;
    let id = world.agreement.create(&terms, &0);
    world.at(LOSSES_UNTIL - 1);
    let mut last = Outcome::default();
    // The other way round, because the order changes nothing.
    for at in (0..365 + 60).rev() {
        let picture = world.signed_by(1, true, &terms.land, world::day(at), 0..500, 500..576);
        if let Ok(after) = world.bring(&id, 0, &picture) {
            last = after;
        }
    }
    assert_eq!(last, outcome(500, 76, 0));
    let plot = world.agreement.plot(&id, &0).unwrap();
    // The last thirty only confirm losses, and there was none yet.
    assert_eq!(plot.sights.len(), 365 + 30);
    let days: std::vec::Vec<u32> = plot.sights.iter().map(|sight| sight.day).collect();
    assert!(days.is_sorted());
    // A hundred of them share an entry of the storage, of 65,536 bytes at most.
    let size = soroban_sdk::xdr::ToXdr::to_xdr(plot.sights, &world.env).len();
    assert!(size / 395 * 101 < 65_536, "{size}");
}

#[test]
fn the_radar_shows_the_forest_under_clouds() {
    let world = World::new();
    let id = world.create_with_radar();
    let stand = |day, amount| world.stand(&id, 0, (day, amount));
    // Only the end of the period counts, and only a forest that did not move.
    assert_eq!(stand(20270601, 40), Ok(outcome(0, 0, 100)));
    assert_eq!(stand(20271101, 81), refusal(AgreementError::ChangedOnRadar));
    assert_eq!(stand(20271101, 80), Ok(outcome(100, 0, 0)));
    assert_eq!(stand(20271101, 80), Ok(outcome(100, 0, 0)));
    assert_eq!(stand(20261231, 10), refusal(AgreementError::OutsidePeriod));
    assert_eq!(stand(20280131, 10), refusal(AgreementError::OutsidePeriod));
    assert_eq!(stand(20280130, 10), Ok(outcome(100, 0, 0)));
    let stood = world.agreement.plot(&id, &0).unwrap().stood;
    assert_eq!(stood, vec![&world.env, 20270601, 20271101, 20280130]);
    assert_eq!(world.stand(&id, 1, (20271101, 10)), refusal(AgreementError::UnknownPlot));
    // The village gets its money as soon as after a photo.
    world.at(365 + 35);
    assert_eq!(world.settle(&id), Ok(outcome(100, 0, 0)));
    assert_eq!(world.balances(), [999_000, 1_000, 0, 0]);
    assert_eq!(stand(20271102, 10), refusal(AgreementError::AlreadySettled));
}

#[test]
fn the_radar_needs_the_agreement_of_the_payer() {
    let world = World::new();
    let id = world.create();
    assert_eq!(world.stand(&id, 0, (20271101, 10)), refusal(AgreementError::NoRadar));
}

#[test]
fn a_second_photo_has_the_last_word_on_the_radar() {
    let world = World::new();
    let id = world.create_with_radar();
    let june = 20270601;
    world.show(&id, june, 40..100, 0..40).unwrap();
    assert_eq!(world.stand(&id, 0, (june, 10)), Ok(outcome(0, 40, 60)), "the same day");
    assert_eq!(world.stand(&id, 0, (20270702, 10)), Ok(outcome(0, 40, 60)), "31 days later");
    assert_eq!(world.stand(&id, 0, (20270701, 10)), Ok(outcome(0, 0, 100)));
    // Twenty pixels are really gone.
    assert_eq!(world.show(&id, 20270731, 0..0, 0..20), Ok(outcome(0, 20, 80)));
    world.stand(&id, 0, (20271201, 10)).unwrap();
    // The other ones could still be confirmed: the money waits for the end of the answers.
    let report = world.agreement.report(&id, &0);
    assert_eq!(report.outcome, outcome(80, 20, 0));
    assert_eq!(report.settles_at, report.answers_until);
}

#[test]
fn a_photo_from_after_the_period_can_confirm_a_loss() {
    let world = World::new();
    let id = world.create_with_radar();
    let show = |day, still, gone| world.show(&id, day, still, gone);
    // Without a known loss, it says nothing.
    assert_eq!(show(20280120, 0..0, 0..50), refusal(AgreementError::OutsidePeriod));
    show(20271220, 0..0, 0..30).unwrap();
    assert_eq!(world.stand(&id, 0, (20280105, 10)), Ok(outcome(100, 0, 0)));
    let report = world.agreement.report(&id, &0);
    assert_eq!((report.outcome, report.settles_at), (outcome(100, 0, 0), report.answers_until));
    // Sixty days after the loss, and not one more.
    assert_eq!(show(20280219, 0..0, 0..50), refusal(AgreementError::OutsidePeriod));
    assert_eq!(show(20280218, 0..0, 0..10), Ok(outcome(90, 10, 0)));
    assert_eq!(show(20280120, 0..0, 5..50), Ok(outcome(70, 30, 0)));
    // On this day too late to be an answer, green pixels change nothing.
    assert_eq!(show(20280215, 0..100, 0..0), refusal(AgreementError::NothingToSee));
    // 1 January 2028 is day 365. Three passes of the radar can take until day 460.
    assert_eq!(report.answers_until, world::NEW_YEAR + (365 + 95) * world::DAY);
    world.at(459);
    assert_eq!(world.settle(&id), Err(AgreementError::TooEarly));
    world.at(460);
    assert_eq!(show(20280121, 0..0, 0..50), refusal(AgreementError::TooLate));
    assert_eq!(world.settle(&id), Ok(outcome(70, 30, 0)));
}

#[test]
fn the_radar_is_as_strict_as_the_photos() {
    let world = World::new();
    let id = world.create_with_radar();
    let key = BytesN::from_array(&world.env, &[7; 32]);
    let good = Change {
        reference: 20261231,
        first: 20271101,
        last: 20271225,
        unproved: vec![&world.env, key.clone()],
        amount: 10,
    };
    let show = |change: &Change| world.show_change(&id, 0, change.clone());
    assert_eq!(show(&good), refusal(AgreementError::KeyNotAccepted));
    world.agreement.accept_key(&id, &key);
    let recent = Change { reference: 20270101, ..good.clone() };
    assert_eq!(show(&recent), refusal(AgreementError::ReferenceTooRecent));
    assert_eq!(show(&good), Ok(outcome(100, 0, 0)));
}

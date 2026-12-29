//! Random stories, always the same ones: what must hold whatever people do.
//!
//! `CANOPEE_STORIES=5000 cargo test --release -p canopee-agreement --test random` plays more of them.

mod world;

use canopee_agreement::{Outcome, Terms};
use canopee_reader_interface::Parcel;
use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::{vec, BytesN, Vec};
use std::ops::Range;
use world::World;

/// The same numbers at each run (xorshift).
struct Dice(u64);

impl Dice {
    fn roll(&mut self, faces: u32) -> u32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 33) as u32 % faces
    }

    fn pick<T: Copy>(&mut self, choices: &[T]) -> T {
        choices[self.roll(choices.len() as u32) as usize]
    }

    fn range(&mut self, end: u32) -> Range<u32> {
        let (a, b) = (self.roll(end + 1), self.roll(end + 1));
        a.min(b)..a.max(b)
    }

    /// A day of 2027 or of the next two months, more often near the end.
    fn day(&mut self) -> u32 {
        let month = self.pick(&[1, 3, 6, 9, 10, 11, 12, 12, 101, 102]);
        20270001 + 100 * month + self.roll(28)
    }
}

fn stories(usual: u64) -> impl Iterator<Item = (u64, Dice)> {
    let count = std::env::var("CANOPEE_STORIES").ok().and_then(|count| count.parse().ok());
    (0..count.unwrap_or(usual)).map(|story| (story, Dice(0x9e37_79b9_7f4a_7c15 ^ (story << 20))))
}

fn all(outcome: Outcome) -> u32 {
    outcome.kept + outcome.lost + outcome.unseen
}

#[test]
fn the_order_of_the_pictures_changes_nothing() {
    for (story, mut dice) in stories(200) {
        let world = World::new();
        let terms = Terms { radar: dice.roll(2) == 0, ..world.terms() };
        let ids = [0, 1].map(|nonce| world.agreement.create(&terms, &nonce));
        world.at(365);
        let pictures: std::vec::Vec<_> = (0..1 + dice.roll(12))
            .map(|_| {
                let (day, still, gone) = (dice.day(), dice.range(100), dice.range(100));
                world.signed_by(1, true, &world.land(), day, still, gone)
            })
            .collect();
        let looks: std::vec::Vec<_> =
            (0..dice.roll(4)).map(|_| (dice.day(), dice.pick(&[20, 80, 90]))).collect();
        for look in &looks {
            let _ = world.stand(&ids[0], 0, *look);
        }
        // Twice, because a picture from after the period needs a known loss to confirm.
        for picture in pictures.iter().chain(&pictures) {
            let _ = world.bring(&ids[0], 0, picture);
        }
        // Each picture once or more, in another order.
        let mut left = pictures.clone();
        while !left.is_empty() {
            let at = dice.roll(left.len() as u32) as usize;
            let _ = world.bring(&ids[1], 0, &left[at]);
            if dice.roll(3) > 0 {
                left.remove(at);
            }
        }
        for picture in &pictures {
            let _ = world.bring(&ids[1], 0, picture);
        }
        for look in looks.iter().rev() {
            let _ = world.stand(&ids[1], 0, *look);
        }
        let [one, other] = ids.map(|id| world.agreement.plot(&id, &0).unwrap());
        assert_eq!(one, other, "story {story}");
    }
}

#[test]
fn a_picture_only_acts_in_its_own_direction() {
    for (story, mut dice) in stories(200) {
        let world = World::new();
        let id = world.create_with_radar();
        world.at(365);
        let mut before = Outcome { kept: 0, lost: 0, unseen: 100 };
        for _ in 0..15 {
            let (day, pixels) = (dice.day(), dice.range(100));
            let is_loss = dice.roll(2) == 0;
            let shown = if is_loss {
                world.show(&id, day, 0..0, pixels)
            } else if dice.roll(3) == 0 {
                world.stand(&id, 0, (day, 80))
            } else {
                world.show(&id, day, pixels, 0..0)
            };
            let Ok(after) = shown else { continue };
            assert_eq!(all(after), 100, "story {story}");
            if is_loss {
                // A loss never helps the community.
                assert!(after.kept <= before.kept && after.lost >= before.lost, "story {story}");
            } else {
                // The forest never hurts it.
                assert!(after.kept >= before.kept && after.lost <= before.lost, "story {story}");
            }
            before = after;
        }
    }
}

/// After each action, the contract holds exactly what it owes.
#[test]
fn money_is_neither_created_nor_lost() {
    let mut visited = [0; 4];
    for (story, mut dice) in stories(200) {
        let world = World::new();
        let asset = StellarAssetClient::new(&world.env, &world.money.address);
        let mut terms = world.terms();
        terms.amount = 1 + dice.roll(5_000) as i128;
        terms.advance_bps = dice.roll(5_001);
        terms.bounty = dice.roll(3) as i128 * 37;
        terms.radar = dice.roll(2) == 0;
        let parcel = |column, width| Parcel { column, width, ..terms.land.get_unchecked(0) };
        let widths = [1 + dice.roll(10), 1 + dice.roll(10), 1 + dice.roll(10)];
        let land = [parcel(100, widths[0]), parcel(110, widths[1]), parcel(120, widths[2])];
        terms.land = Vec::from_array(&world.env, land);
        terms.references = world.references(&terms.land, &[20240801, 20250715, 20260720]);
        let mut known: std::vec::Vec<(BytesN<32>, Terms)> = std::vec![];
        let (mut today, mut settled) = (0, 0);
        for _ in 0..40 {
            let unknown = || BytesN::from_array(&world.env, &[0; 32]);
            let id = known.get(dice.roll(3) as usize).map_or_else(unknown, |(id, _)| id.clone());
            let plot = dice.roll(4);
            match dice.roll(12) {
                0 | 1 if known.len() < 2 => {
                    let nonce = known.len() as u64;
                    if let Ok(Ok(id)) = world.agreement.try_create(&terms, &nonce) {
                        known.push((id, terms.clone()));
                    }
                }
                5 if known.iter().any(|(other, _)| *other == id) => {
                    let _ = world.stand(&id, plot, (dice.day(), dice.pick(&[50, 100])));
                }
                0..=4 if known.iter().any(|(other, _)| *other == id) => {
                    let still =
                        dice.pick(&[0..100, 0..60, 20..100].each_ref().map(|r| (r.start, r.end)));
                    let gone = dice.range(100);
                    let _ = world.show_plot(&id, plot, dice.day(), still.0..still.1, gone);
                }
                6..=8 => {
                    let plots = vec![&world.env, plot];
                    if let Ok(Ok(_)) = world.agreement.try_settle(&id, &plots) {
                        settled += 1;
                    }
                }
                9 => {
                    let owner = dice.pick(&[&world.village, &world.reporter]);
                    asset.set_authorized(owner, &(dice.roll(2) == 0));
                }
                10 => {
                    let owner = dice.pick(&[&world.village, &world.reporter]);
                    let _ = world.agreement.try_withdraw(&world.money.address, owner);
                }
                _ => {
                    today += dice.roll(200) as u64;
                    world.at(today);
                }
            }

            let waiting: i128 = [&world.village, &world.reporter, &world.payer]
                .map(|owner| world.agreement.credit(&world.money.address, owner))
                .iter()
                .sum();
            let owed: i128 = known.iter().map(|(id, terms)| locked(&world, id, terms)).sum();
            let balances = world.balances();
            assert_eq!(balances[3], waiting + owed, "story {story}");
            assert_eq!(balances.iter().sum::<i128>(), 1_000_000, "story {story}");
        }
        visited[settled.min(3)] += 1;
    }
    // The stories really reach the end of the agreements.
    assert!(visited.iter().all(|count| *count > 0), "{visited:?}");
}

/// Money that an agreement still holds: that of the parcels that are not settled.
fn locked(world: &World, id: &BytesN<32>, terms: &Terms) -> i128 {
    let forest = world.agreement.agreement(id).unwrap().forest;
    let all: u32 = forest.iter().sum();
    let advance = terms.amount * terms.advance_bps as i128 / 10_000;
    let part = |total: i128, plot: u32| {
        let up_to = |plots: u32| {
            total * forest.iter().take(plots as usize).sum::<u32>() as i128 / all as i128
        };
        up_to(plot + 1) - up_to(plot)
    };
    (0..forest.len())
        .filter(|plot| !world.agreement.plot(id, plot).unwrap().settled)
        .map(|plot| part(terms.amount, plot) - part(advance, plot) + part(terms.bounty, plot))
        .sum()
}

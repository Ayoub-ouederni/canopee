//! The decision: what a set of pictures says about a parcel. The order in which people brought them
//! changes nothing. No storage and no money here.

use crate::pixels::Pixels;
use alloc::vec::Vec;

/// Days after a loss during which a picture of the forest shows that it was a false alarm. Haze can
/// hide a forest for a day, but no forest grows back in a month.
pub const ANSWER_DAYS: u32 = 30;
/// The radar can answer too, but only for the whole parcel. So a second photo that shows a pixel gone,
/// at most this number of days after the first one, has the last word on this pixel.
pub const AGAIN_DAYS: u32 = 60;
/// The forest must be seen in the last days of the period, or in the [`ANSWER_DAYS`] after it.
pub const PROOF_DAYS: u32 = 90;

/// What the pictures of one day show.
#[derive(Clone, Copy)]
pub struct Seen {
    /// Number of the day.
    pub day: u32,
    pub still: Pixels,
    /// Pixels that are gone. Always empty after the period: later losses do not count.
    pub gone: Pixels,
    /// Pixels that are gone, on pictures that came too late to show a new loss.
    pub again: Pixels,
}

pub struct Verdict {
    /// Seen standing at the end of the period, and never lost.
    pub kept: Pixels,
    pub lost: Pixels,
    /// For each day in the list, the pixels whose loss it was the first to prove.
    pub proved: Vec<Pixels>,
    /// The radar alone answered a loss, and another photo could still confirm it.
    pub open: bool,
}

/// Judges the pixels of `forest`. The days must be in order, each of them only once. `stood` are the
/// days from which the radar saw the whole parcel standing. `last` is the last day of the period.
pub fn judge(forest: &Pixels, days: &[Seen], stood: &[u32], last: u32) -> Verdict {
    let (kept, lost, proved) = (Pixels::NONE, Pixels::NONE, Vec::with_capacity(days.len()));
    let mut verdict = Verdict { kept, lost, proved, open: false };
    let at_the_end = last.saturating_sub(PROOF_DAYS - 1)..=last + ANSWER_DAYS;
    for (at, seen) in days.iter().enumerate() {
        let mut gone = seen.gone.and(forest).without(&seen.still);
        let next = |delay| days[at + 1..].iter().take_while(move |day| day.day - seen.day <= delay);
        for answer in next(ANSWER_DAYS) {
            gone = gone.without(&answer.still);
        }
        let answers = seen.day + 1..=seen.day + ANSWER_DAYS;
        if stood.iter().any(|day| answers.contains(day)) {
            let again = next(AGAIN_DAYS).fold(Pixels::NONE, |all, day| {
                all.or(&day.gone.or(&day.again).without(&day.still))
            });
            let confirmed = gone.and(&again);
            verdict.open |= confirmed != gone;
            gone = confirmed;
        }
        verdict.proved.push(gone.without(&verdict.lost));
        verdict.lost = verdict.lost.or(&gone);
        if at_the_end.contains(&seen.day) {
            verdict.kept = verdict.kept.or(&seen.still);
        }
    }
    if stood.iter().any(|day| at_the_end.contains(day)) {
        verdict.kept = *forest;
    }
    verdict.kept = verdict.kept.and(forest).without(&verdict.lost);
    verdict
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAST: u32 = 1000;

    fn set(pixels: &[u32]) -> Pixels {
        let mut set = Pixels::NONE;
        pixels.iter().for_each(|pixel| set.insert(*pixel));
        set
    }

    fn seen(day: u32, still: &[u32], gone: &[u32]) -> Seen {
        Seen { day, still: set(still), gone: set(gone), again: Pixels::NONE }
    }

    /// Kept and lost, among the pixels 0 to 3.
    fn judged(days: &[Seen]) -> (Pixels, Pixels) {
        judged_with(&[], days)
    }

    /// Same, with days from which the radar saw the parcel standing.
    fn judged_with(stood: &[u32], days: &[Seen]) -> (Pixels, Pixels) {
        let verdict = judge(&set(&[0, 1, 2, 3]), days, stood, LAST);
        let proved = verdict.proved.iter().fold(Pixels::NONE, |all, more| all.or(more));
        assert_eq!(proved, verdict.lost);
        let twice: u32 = verdict.proved.iter().map(Pixels::count).sum();
        assert_eq!(twice, verdict.lost.count(), "a loss has a single proof");
        (verdict.kept, verdict.lost)
    }

    #[test]
    fn only_the_end_of_the_period_proves_that_the_forest_stands() {
        let kept = |day| judged(&[seen(day, &[0, 1, 9], &[])]).0;
        assert_eq!(kept(LAST - 90), set(&[]));
        assert_eq!(kept(LAST - 89), set(&[0, 1]));
        assert_eq!(kept(LAST + 30), set(&[0, 1]));
        assert_eq!(kept(LAST + 31), set(&[]));
        // Two pictures with clouds at different places complete each other.
        let both = [seen(LAST - 50, &[0], &[]), seen(LAST - 40, &[1, 2, 3], &[])];
        assert_eq!(judged(&both).0, set(&[0, 1, 2, 3]));
    }

    #[test]
    fn a_picture_of_the_next_30_days_answers_a_loss() {
        let end = seen(LAST, &[0, 1, 2, 3], &[]);
        let lost = |day| judged(&[seen(500, &[], &[0, 1, 9]), seen(day, &[0], &[]), end]);
        assert_eq!(lost(501), (set(&[0, 2, 3]), set(&[1])));
        assert_eq!(lost(530), (set(&[0, 2, 3]), set(&[1])));
        assert_eq!(lost(531), (set(&[2, 3]), set(&[0, 1])));
        // Not an earlier picture, even of the day before.
        let before = [seen(499, &[0], &[]), seen(500, &[], &[0]), end];
        assert_eq!(judged(&before).1, set(&[0]));
        // Another picture of the same day is as good.
        assert_eq!(judged(&[seen(500, &[0], &[0, 1]), end]).1, set(&[1]));
    }

    #[test]
    fn the_first_picture_of_a_loss_is_the_proof() {
        let days = [
            seen(400, &[], &[0]),
            seen(420, &[0], &[1]),
            seen(500, &[], &[0, 1, 2]),
            seen(900, &[], &[0, 1, 2]),
        ];
        let verdict = judge(&set(&[0, 1, 2, 3]), &days, &[], LAST);
        assert_eq!(verdict.proved, [set(&[]), set(&[1]), set(&[0, 2]), set(&[])]);
        // Green again after a year of growing back: too late.
        let green = [seen(400, &[], &[0]), seen(LAST, &[0, 1], &[])];
        assert_eq!(judged(&green), (set(&[1]), set(&[0])));
    }

    #[test]
    fn the_radar_proves_that_the_whole_parcel_stands() {
        let all = set(&[0, 1, 2, 3]);
        let kept = |day| judged_with(&[day], &[]).0;
        assert_eq!(kept(LAST - 90), set(&[]));
        assert_eq!(kept(LAST - 89), all);
        assert_eq!(kept(LAST + 30), all);
        assert_eq!(kept(LAST + 31), set(&[]));
        // It does not hide what a photo showed long before.
        assert_eq!(judged_with(&[LAST], &[seen(500, &[], &[0])]), (set(&[1, 2, 3]), set(&[0])));
    }

    #[test]
    fn the_radar_answers_a_loss_until_a_second_photo_confirms_it() {
        let loss = seen(500, &[], &[0, 1]);
        let lost = |stood, days: &[Seen]| judged_with(&[stood], days).1;
        for (stood, answered) in [(500, false), (501, true), (530, true), (531, false)] {
            assert_eq!(lost(stood, &[loss]).is_empty(), answered, "{stood}");
        }
        assert_eq!(lost(510, &[loss, seen(560, &[], &[1, 2])]), set(&[1, 2]));
        assert_eq!(lost(510, &[loss, seen(561, &[], &[1])]), set(&[1]), "a new loss");
        // A picture that came too late to show a new loss can only confirm.
        let late = |day| Seen { again: set(&[1, 2]), ..seen(day, &[3], &[]) };
        assert_eq!(lost(510, &[loss, late(560)]), set(&[1]));
        assert_eq!(lost(510, &[loss, late(561)]), set(&[]));
        assert_eq!(judged(&[late(560)]).1, set(&[]));
        // The money waits as long as another photo could confirm a loss.
        let open = |stood: &[u32], days: &[Seen]| judge(&set(&[0, 1]), days, stood, LAST).open;
        assert!(open(&[510], &[loss]));
        assert!(!open(&[510], &[loss, seen(520, &[], &[0, 1])]));
        assert!(!open(&[510], &[loss, seen(520, &[0, 1], &[])]));
        assert!(!open(&[], &[loss]) && !open(&[400], &[loss]));
    }
}

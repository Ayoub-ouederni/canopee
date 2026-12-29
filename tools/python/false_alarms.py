"""How often does one clear picture wrongly say that a forest is gone?

Usage: python false_alarms.py [--parts 9] <folder of an image> [<folder of an image> ...]
Each folder is named after its image and holds B8A_60m.jp2, B12_60m.jp2 and SCL_20m.jp2.
`npm run study` downloads and checks the images, then runs this file. `--parts` is the number of
clear 20 m pixels that make a 60 m pixel clear: the contract asks for all nine.

There is no ground truth. A loss is called false when a clear picture taken in the next 30 days
shows the forest, because no forest grows back in a month. This finds some false alarms, not all.

As in the contract, a loss only counts at most 30 days from the date of a reference, in any year.
"""
import argparse
import itertools
import pathlib
from datetime import date

import imagecodecs
import numpy as np

SIDE = 9  # pixels of 60 m
IMAGE = 1830
COUNT = IMAGE // SIDE
ANSWER_DAYS = 30
SEASON_DAYS = 30


def read(folder, parts):
    """The two maps of the rule of the contract: forest pixels and clear pixels."""
    load = lambda name: imagecodecs.jpeg2k_decode((folder / f"{name}.jp2").read_bytes())
    near, short = (load(name).astype("i4") - 1000 for name in ("B8A_60m", "B12_60m"))
    classes = np.isin(load("SCL_20m"), [4, 5, 6]).reshape(IMAGE, 3, IMAGE, 3)
    return 100 * (near - short) > 45 * (near + short), classes.sum((1, 3)) >= parts


def per_parcel(pixels):
    end = COUNT * SIDE
    return pixels[:end, :end].reshape(COUNT, SIDE, COUNT, SIDE).sum((1, 3))


def judge(reference, forest, clear):
    """1 if a parcel stands, -1 if it is lost, 0 if the picture cannot decide."""
    expected = per_parcel(reference)
    visible = per_parcel(reference & clear)
    still = per_parcel(reference & clear & forest)
    decided = visible * 10 >= expected * 9
    standing = still * 10 >= expected * 7
    lost = (still + expected - visible) * 10 < expected * 7
    return np.where(decided & standing, 1, np.where(decided & lost, -1, 0))


def days_between(first, second):
    number = lambda day: date.fromisoformat(day).toordinal()
    return number(second) - number(first)


def in_season(day, references):
    """Whether the trees must have their leaves: a reference shows them at this time of a year."""
    return any(abs(days_between(day, day[:4] + known[4:])) <= SEASON_DAYS for known in references)


def main(folders, parts):
    maps = {folder.name[11:19]: read(folder, parts) for folder in folders}
    days = sorted(maps)
    references, period = [d for d in days if d < "2026"], [d for d in days if d >= "2026"]

    single = np.logical_and.reduce([maps[d][0] & maps[d][1] for d in references])
    known = per_parcel(single) * 10 >= SIDE * SIDE * 9
    print(f"{known.sum()} parcels of 29 ha were forest on the pictures of {', '.join(references)}\n")

    verdicts = {d: np.where(known, judge(single, *maps[d]), 0) for d in period}
    answers = lambda loss, d: 0 < days_between(loss, d) <= ANSWER_DAYS
    alerts, hit = np.zeros_like(known), np.zeros_like(known)
    print("picture     decided   lost   of which false")
    for loss in period:
        lost = verdicts[loss] == -1
        decided = verdicts[loss] != 0
        later = [verdicts[d] == 1 for d in period if answers(loss, d)]
        false = lost & np.logical_or.reduce([np.zeros_like(lost), *later])
        note = ""
        if in_season(loss, references):
            alerts |= lost
            hit |= false
        else:
            verdicts[loss] = np.maximum(verdicts[loss], 0)
            note = "  out of season: these losses do not count"
        print(f"{loss}  {decided.sum():8} {lost.sum():6} {false.sum():8}{note}")
    print(
        f"\nIf one picture made a loss final, {alerts.sum()} parcels could lose their money "
        f"and {hit.sum()} of them wrongly."
    )

    pairs, wrong = np.zeros_like(known), np.zeros_like(known)
    for first, second in itertools.combinations(period, 2):
        both = (verdicts[first] == -1) & (verdicts[second] == -1)
        later = [verdicts[d] == 1 for d in period if answers(second, d)]
        pairs |= both
        wrong |= both & np.logical_or.reduce([np.zeros_like(both), *later])
    print(
        f"If a second picture made a loss final, {pairs.sum()} parcels could lose their money "
        f"and {wrong.sum()} of them wrongly.\n"
        "So the contract never closes on pictures alone: it leaves time to answer a loss."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--parts", type=int, default=9)
    parser.add_argument("folders", type=pathlib.Path, nargs="+")
    options = parser.parse_args()
    main(options.folders, options.parts)

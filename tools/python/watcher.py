"""Measures how often a watcher wrongly accuses a forest, with the photos of the study.

The contract believes every loss that no image of the next 30 days answers. `any loss` brings them
all. `careful` does what `sdk/plan.js` does at the end of the period: it brings a photo if it
accuses more pixels that nobody saw standing later than pixels that somebody did.

Usage: uv run --no-project --with numpy --with rasterio watcher.py <folder> <tile> ...
"""
import pathlib
import sys
import warnings

import numpy as np

from agreements import AGAIN, ANSWER, LATE, Year
from radar_study import STANDING, Radar


def proved(year):
    seen = year.still[:, year.days >= year.end - LATE].any(1)
    for first, _, change in year.looks:
        if year.end - LATE <= first < year.end + ANSWER:
            seen |= (change <= STANDING)[:, None]
    return seen


def losses(year):
    """For each photo of the period: the pixels that the contract would count as lost if someone
    brought it, and what the watcher thinks of them: 1 lost, -1 still standing, 0 answered."""
    for at in np.flatnonzero(year.days < year.end):
        when = year.days[at]
        gone = year.gone[:, at] & year.forest
        by_radar = np.zeros(len(gone), bool)
        for first, _, change in year.looks:
            if when < first <= when + ANSWER:
                by_radar |= change <= STANDING
        answered = year.between(year.still, when, ANSWER)
        again = year.between(year.gone, when, AGAIN)
        lost = gone & ~answered & ~(by_radar[:, None] & ~again)
        later = year.still[:, at + 1 :].any(1)
        verdict = np.where(lost & ~later, 1, np.where(gone & later & ~answered, -1, 0))
        # The radar warns the watcher that this photo only shows haze.
        yield lost, np.where(by_radar[:, None], np.minimum(verdict, 0), verdict)


def careful(lost, verdicts):
    """Pixels of one parcel that count as lost after the photos that the watcher brings."""
    known, counted = np.zeros((2, lost.shape[1]), bool)
    while True:
        worth = (verdicts * ~known).sum(1)
        best = worth.argmax()
        if worth[best] <= 0:
            return counted
        known |= verdicts[best] != 0
        counted |= lost[best]


def main(folder, tiles):
    for tile in tiles:
        radar = Radar(tile, folder)
        years = [Year(radar, year, "all") for year in range(2022, 2026)]
        cut = np.concatenate([year.cut for year in years])
        shares = {"any loss": [], "careful": []}
        for year in years:
            lost, verdicts = (np.stack(parts, 1) for parts in zip(*losses(year)))
            seen, count = proved(year), year.forest.sum(1)
            chosen = np.stack([careful(*parcel) for parcel in zip(lost, verdicts)])
            for name, taken in [("any loss", lost.any(1)), ("careful", chosen)]:
                paid = (seen & ~taken & year.forest).sum(1) / count
                shares[name].append(np.stack([taken.sum(1) / count, paid], 1))
        print(f"\n{tile}: {(~cut).sum()} agreements on standing parcels, {cut.sum()} on cut ones")
        for name, parts in shares.items():
            accused, paid = np.concatenate(parts).T
            print(f"{name:9} standing: {accused[~cut].mean():6.2%} accused, {paid[~cut].mean():6.1%} paid"
                  f" | cut: {accused[cut].mean():6.1%} accused, {paid[cut].mean():6.1%} paid")


if __name__ == "__main__":
    warnings.filterwarnings("ignore", "Mean of empty slice|All-NaN|invalid value")
    main(pathlib.Path(sys.argv[1]), sys.argv[2:])

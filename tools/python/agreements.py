"""Plays whole agreements on real parcels, pixel by pixel, with the rule of the contract.

- A pixel is lost if a photo of the year shows it gone, unless an image of the next 30 days answers:
  a photo that shows the pixel standing, or the radar for the whole parcel. The radar cannot answer
  if a second photo shows the pixel gone in the next 60 days.
- A pixel is paid if it is not lost and an image of the last 90 days of the year, or of the 30 days
  after it, shows it standing.

`watched`: someone brings every loss. Otherwise the village brings its best images and nobody looks.
The study has one photo and one radar image per month. The real satellites take five times more.

Usage: uv run --no-project --with numpy --with rasterio agreements.py <folder> <tile:side> ...
"""
import pathlib
import sys
import warnings

import numpy as np

from radar_study import LOST, PASSES, STANDING, Radar, references
from study_data import day

ANSWER, AGAIN, LATE = 31, 62, 90
RULES = {
    "photo alone": (None, None),
    "photo, and the radar can answer": (STANDING, None),
    "the same, and the radar can accuse": (STANDING, LOST),
}


class Year:
    """What the satellites saw of the parcels during one agreement, and what the maps say."""

    def __init__(self, radar, year, side):
        region = radar.region
        self.start, self.end = day(f"{year}0801"), day(f"{year + 1}0801")
        gone = (region.lost > 0) & (region.lost <= self.start)
        early = (region.lost > self.start) & (region.stood < self.start - 40)
        whole = region.known & ~((gone | early | region.burnt) & region.forest).any(1)
        if side != "all":
            whole &= region.side == int(side)
        intact = (region.untouched.mean(1) == 1) & ~region.burnt.any(1)
        cut = whole & (region.state(self.end - 30)[0] >= 0.4)
        chosen = np.flatnonzero((whole & intact) | cut)
        self.cut, self.remains = cut[chosen], 1 - region.state(self.end)[0][chosen]
        self.forest = region.forest[chosen]
        photos = np.flatnonzero((region.photo_days >= self.start) & (region.photo_days < self.end + ANSWER))
        self.days = region.photo_days[photos]
        self.still, self.gone = (seen[np.ix_(chosen, photos)] for seen in (region.still, region.gone))
        self.looks = []
        judged = np.flatnonzero((radar.days >= self.start) & (radar.days < self.end + 100))
        for at in range(len(judged) - PASSES + 1):
            passes = judged[at : at + PASSES]
            first, middle, last = radar.days[passes]
            known = references(radar.days, self.start, middle)
            if last - first <= 100 and known:
                self.looks.append((first, last, radar.change(known, passes, region.forest)[chosen]))

    def paid(self, low, high, watched):
        """Share of the forest of each parcel that is paid."""
        lost, proved = np.zeros_like(self.forest), np.zeros_like(self.forest)
        for at in np.flatnonzero(self.days >= self.end - LATE):
            proved |= self.still[:, at]
        stood = [(first, change <= low) for first, _, change in self.looks] if low else []
        for first, standing in stood:
            if self.end - LATE <= first < self.end + ANSWER:
                proved |= standing[:, None]
        accused = [(when, self.gone[:, at]) for at, when in enumerate(self.days) if when < self.end]
        if high:
            whole = lambda change: np.repeat((change > high)[:, None], self.forest.shape[1], 1)
            accused += [(last, whole(change)) for _, last, change in self.looks if last < self.end]
        for when, pixels in accused if watched else []:
            again = self.between(self.gone, when, AGAIN)
            answered = self.between(self.still, when, ANSWER)
            for first, standing in stood:
                if when < first <= when + ANSWER:
                    answered |= standing[:, None] & ~again
            lost |= pixels & ~answered
        return (proved & ~lost & self.forest).sum(1) / self.forest.sum(1)

    def between(self, seen, when, delay):
        return seen[:, (self.days > when) & (self.days <= when + delay)].any(1)


def main(folder, regions):
    for name in regions:
        tile, side = name.split(":")
        radar = Radar(tile, folder)
        years = [Year(radar, year, side) for year in range(2022, 2026)]
        cut = np.concatenate([year.cut for year in years])
        remains = np.concatenate([year.remains for year in years])[cut].mean()
        print(f"\n{tile}, side {side}: {(~cut).sum()} agreements on standing parcels, {cut.sum()} on cut ones")
        print(f"{'mean share paid':38} standing: watched  not watched | cut ({remains:.0%} remains): watched  not watched")
        for rule, limits in RULES.items():
            shares = [np.concatenate([year.paid(*limits, watched) for year in years]) for watched in (True, False)]
            print(f"{rule:38} {shares[0][~cut].mean():17.1%} {shares[1][~cut].mean():12.1%} |"
                  f" {shares[0][cut].mean():26.1%} {shares[1][cut].mean():12.1%}"
                  f"   standing paid nothing: {np.mean(shares[0][~cut] == 0):.1%}")


if __name__ == "__main__":
    warnings.filterwarnings("ignore", "Mean of empty slice|All-NaN|invalid value")
    main(pathlib.Path(sys.argv[1]), sys.argv[2:])

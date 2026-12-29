"""Plays yearly agreements on real parcels: what do the photo and the radar say, and who is right?

One radar image is grainy, and a forest looks different in a dry spell. So the radar answers with the
mean of three passes, compared with six images of the same season, two in each of the three years
before the agreement.

The yearly map of Brazil counts from August to July. So each agreement starts on 1 August, from 2022
to 2025, and we judge it until December of the next year. Its references are images of the three years
before that we have. A parcel is cut if the official maps show a clearing of 40 % or more since the
start, and standing if they never show anything there. See `docs/measurements.md`.

Usage: uv run --no-project --with numpy --with rasterio radar_study.py <folder> <tile:side> ...
Side 0 is where the rule was made, side 1 is where it is checked, and `all` takes both.
"""
import pathlib
import sys
import warnings

import numpy as np

import cells
from study_data import Region, day

warnings.filterwarnings("ignore", "Mean of empty slice|All-NaN|invalid value")
PASSES = 3  # images of the radar for one answer
SEASON = 45  # days around the date of the middle one, in the years before
EACH = 2  # images of each of these years, the nearest to that date
#: The rule: below the first, nothing moved; above the second, the forest is gone.
STANDING, LOST = 0.8, 2.0


def decibels(power):
    return (10 * np.log10(power)).astype("f4")


class Radar:
    """Both bands of the radar on every parcel, in decibels, for the days that have both."""

    def __init__(self, tile, folder):
        bands = [Region(tile, folder, band) for band in ("vh", "vv")]
        self.region = bands[0]
        common = [d for d in bands[0].radar_dates if d in set(bands[1].radar_dates)]
        take = lambda band: [list(band.radar_dates).index(d) for d in common]
        self.dates = np.array(common)
        self.days = np.array([day(d) for d in common])
        self.satellites = bands[0].satellites[take(bands[0])]
        self.levels = [decibels(band.power[:, take(band)]) for band in bands]

    def change(self, references, passes, forest):
        """How much the forest pixels moved since the references: mean square, both bands added."""
        total = 0
        for levels in self.levels:
            moved = levels[:, passes].mean(1) - levels[:, references].mean(1)
            moved = np.where(forest, moved, np.nan) ** 2
            seen = np.isfinite(moved).sum(1) >= 0.9 * forest.sum(1)
            total = total + np.where(seen, np.nanmean(moved, 1), np.nan)
        return total


def references(days, start, when):
    """Images of the same season, from the last three years before the start that have some."""
    years = {}
    for k in np.flatnonzero(days < start):
        ago = round((when - days[k]) / 365.25)
        distance = abs(when - days[k] - ago * 365.25)
        if ago >= 1 and distance <= SEASON:
            years.setdefault(ago, []).append((distance, k))
    if len(years) < 3:
        return []
    return [k for ago in sorted(years)[:3] for _, k in sorted(years[ago])[:EACH]]


def play(tile, side, folder):
    """One line per parcel and radar day: truth, change on the radar, answer of the nearest photo."""
    radar = Radar(tile, folder)
    region = radar.region
    chosen = region.known & (True if side == "all" else region.side == int(side))
    intact = (region.untouched.mean(1) == 1) & ~region.burnt.any(1)
    size = region.forest.sum(1)
    lines = []
    for year in range(2022, 2026):
        start = day(f"{year}0801")
        judged = np.flatnonzero((radar.days >= start) & (radar.days < start + 516))
        gone = (region.lost > 0) & (region.lost <= start)
        # What a map shows as cut later was still there at the start, give or take a month.
        early = (region.lost > start) & (region.stood < start - 40)
        whole = chosen & ~((gone | early | region.burnt) & region.forest).any(1)
        cut_later = region.state(start + 516)[0] >= 0.4
        photos = np.flatnonzero((region.photo_days >= start) & (region.photo_days < start + 516))
        for at, k in enumerate(judged[PASSES - 1 :]):
            when, passes = radar.days[k], judged[at : at + PASSES]
            known = references(radar.days, start, radar.days[passes[PASSES // 2]])
            if when - radar.days[passes[0]] > 100 or not known:
                continue
            change = radar.change(known, passes, region.forest)
            share, doubt = region.state(radar.days[passes[0]])
            truth = np.where(intact, 0, np.where((share >= 0.4) & (doubt <= 0.1), 1, -1))
            near = photos[np.argmin(np.abs(region.photo_days[photos] - when))]
            still, lost = (region.forest & seen[:, near] for seen in (region.still, region.gone))
            recent = abs(region.photo_days[near] - when) <= 31
            photo = np.where(recent & (10 * still.sum(1) >= 7 * size), 0,
                             np.where(recent & (10 * lost.sum(1) >= 3 * size), 1, -1))
            age = when - np.where(region.lost > 0, region.lost, 1 << 20).min(1)
            month = int(str(radar.dates[k])[4:6])
            # Looks from before the clearing are kept too, with a truth of -1.
            for p in np.flatnonzero(whole & (intact | cut_later) & np.isfinite(change)):
                lines.append((p, year, month, truth[p], change[p], photo[p], share[p], age[p], when))
    names = "parcel year month truth change photo share age day"
    return np.array(lines, dtype=[(n, "f4" if n in ("change", "share") else "i4") for n in names.split()])


def table(lines, low, high):
    lines = lines[lines["truth"] >= 0]
    radar = np.where(lines["change"] <= low, 0, np.where(lines["change"] > high, 1, -1))
    rows = {"photo alone": lines["photo"], "radar alone": radar}
    rows["radar when the photo is blind"] = np.where(lines["photo"] == -1, radar, -2)
    rows["photo, else radar"] = np.where(lines["photo"] == -1, radar, lines["photo"])
    agree = np.where(lines["photo"] == radar, radar, -1)
    rows["both must agree"] = np.where(radar == -1, -1, np.where(lines["photo"] == -1, radar, agree))
    print(f"{'':32}  standing: decided  called lost | cut: decided  called standing")
    for name, answer in rows.items():
        parts = []
        for truth in (0, 1):
            mine = (lines["truth"] == truth) & (answer > -2)
            decided = mine & (answer >= 0)
            wrong = decided & (answer != truth)
            parts.append(f"{decided.sum() / max(mine.sum(), 1):7.0%} {wrong.sum() / max(decided.sum(), 1):11.1%} ({decided.sum()})")
        print(f"{name:32}  {parts[0]} | {parts[1]}")


def main(folder, regions):
    for name in regions:
        tile, side = name.split(":")
        lines = play(tile, side, folder)
        lines = lines[lines["truth"] >= 0]
        cut = lines["truth"] == 1
        print(f"\n{tile}, side {side}: {len(set(lines['parcel'][~cut]))} standing parcels, "
              f"{len(set(lines['parcel'][cut]))} cut ones, {len(lines)} looks")
        table(lines, STANDING, LOST)


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), sys.argv[2:])

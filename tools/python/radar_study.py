"""Plays yearly agreements on real parcels: what do the photo and the radar say, and who is right?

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
#: The rule: below the first, nothing moved; above the second, the forest is gone.
STANDING, LOST = 1.6, 2.9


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

    def change(self, references, judged, forest):
        """How much the forest pixels moved since the references: mean square, both bands added."""
        total = 0
        for levels in self.levels:
            base = levels[:, references].mean(1)
            moved = np.where(forest[:, None], levels[:, judged] - base[:, None], np.nan) ** 2
            seen = np.isfinite(moved).sum(2) >= 0.9 * forest.sum(1)[:, None]
            total = total + np.where(seen, np.nanmean(moved, 2), np.nan)
        return total


def references(days, dates, start, count):
    """The last images before the start, `count` in all, shared between three years."""
    slots = {}
    for k in np.flatnonzero(days < start):
        slots.setdefault((start - days[k] - 1) // 365, []).append(k)
    return sorted(k for slot in sorted(slots)[:3] for k in slots[slot][-(count // 3):])


def play(tile, side, folder, count=6):
    """One line per parcel and radar day: truth, change on the radar, answer of the nearest photo."""
    radar = Radar(tile, folder)
    region = radar.region
    chosen = region.known & (True if side == "all" else region.side == int(side))
    intact = (region.untouched.mean(1) == 1) & ~region.burnt.any(1)
    size = region.forest.sum(1)
    lines = []
    for year in range(2022, 2026):
        start = day(f"{year}0801")
        known = references(radar.days, radar.dates, start, count)
        judged = np.flatnonzero((radar.days >= start) & (radar.days < start + 516))
        change = radar.change(known, judged, region.forest)
        gone = (region.lost > 0) & (region.lost <= start)
        # What a map shows as cut later was still there at the start, give or take a month.
        early = (region.lost > start) & (region.stood < start - 40)
        whole = chosen & ~((gone | early | region.burnt) & region.forest).any(1)
        cut_later = region.state(start + 516)[0] >= 0.4
        photos = np.flatnonzero((region.photo_days >= start) & (region.photo_days < start + 516))
        for at, k in enumerate(judged):
            when = radar.days[k]
            share, doubt = region.state(when)
            truth = np.where(intact, 0, np.where((share >= 0.4) & (doubt <= 0.1), 1, -1))
            near = photos[np.argmin(np.abs(region.photo_days[photos] - when))]
            clear = region.forest & region.clear[:, near]
            seen, still = clear.sum(1), (clear & (region.index[:, near] > 0.45)).sum(1)
            decided = 10 * seen >= 9 * size
            photo = np.where(decided & (10 * still >= 7 * size), 0,
                             np.where(decided & (10 * (still + size - seen) < 7 * size), 1, -1))
            age = when - np.where(region.lost > 0, region.lost, 1 << 20).min(1)
            month = int(str(radar.dates[k])[4:6])
            # Looks from before the clearing are kept too, with a truth of -1.
            for p in np.flatnonzero(whole & (intact | cut_later) & np.isfinite(change[:, at])):
                lines.append((p, year, month, truth[p], change[p, at], photo[p], share[p], age[p], when))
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

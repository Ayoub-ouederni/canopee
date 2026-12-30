"""Could the radar follow a savanna, where the photo cannot?

The same comparison as in the forests (three images against six of the same season, limit 0.8) on the
savanna of Maranhão, with the official map of its clearings.

A whole agreement is paid if one comparison of the last 90 days, or of the 30 days after, stays below
the limit.

Usage: uv run --no-project --with numpy savanna.py <folder> <tile>
"""
import pathlib
import sys
import warnings

import numpy as np

import cells
from study_data import day, flat, parcels

warnings.filterwarnings("ignore", "Mean of empty slice|All-NaN")
YEARS = ["2021-2022", "2023-2024", "2025-2026"]
LIMIT = 0.8


def main(folder, tile):
    labels = np.load(folder / f"labels-{tile}.npz")
    bands = [[np.load(folder / f"radar-{tile}-{band}-{y}.npz") for y in YEARS] for band in ("vh", "vv")]
    places = bands[0][0]["places"]
    window = lambda grid: np.stack([grid[r : r + cells.SIDE, c : c + cells.SIDE] for r, c, _ in places])
    share = lambda mask: flat(parcels(window(cells.small(mask.astype(float))))).mean(1)
    lost, _, marked, burnt = cells.truth(labels)
    recent = (lost < 1 << 20) & (lost >= day("20230101"))
    latest = np.where(lost < 1 << 20, lost, 0).reshape(1830, 3, 1830, 3).max((1, 3))
    when = flat(parcels(window(latest))).max(1)
    kinds = {"standing": share(marked) == 0, "old field": share(labels["old"] > 0) >= 0.9}
    cut = (share(recent) >= 0.6) & (share(burnt) < 0.1)

    dates = [np.concatenate([file["days"] for file in band]).astype(str) for band in bands]
    common = np.array([date for date in dates[0] if date in set(dates[1])])
    levels = []
    for band, known in zip(bands, dates):
        power = flat(parcels(np.concatenate([file["power"] for file in band], 1)))
        levels.append(10 * np.log10(power[:, [list(known).index(date) for date in common]]))
    days = np.array([day(date) for date in common])

    changes = {name: [] for name in (*kinds, "cut")}
    looks = []
    for now in range(2, len(days)):
        passes = [now - 2, now - 1, now]
        middle = days[now - 1]
        if days[now] - days[now - 2] > 100 or days[now - 2] < day("20240101"):
            continue
        ago = np.round((middle - days) / 365.25)
        near = np.abs(middle - days - ago * 365.25) <= 45
        references = [k for a in (1, 2, 3) for k in np.flatnonzero(near & (ago == a))[:2]]
        if len(references) < 6:
            continue
        moved = [band[:, passes].mean(1) - band[:, references].mean(1) for band in levels]
        change = sum(np.nanmean(one**2, 1) for one in moved)
        looks.append((days[now - 2], change))
        for name, those in kinds.items():
            changes[name].append(change[those])
        # Cleared before the images, and after the references of two years at least.
        fresh = cut & (when < days[now - 2]) & (when > days[now - 2] - 365)
        changes["cut"].append(change[fresh])
    paid = {name: [] for name in changes}
    for last in range(day("20250101"), day("20270101"), 30):
        recent = [change for start, change in looks if last - 90 < start <= last + 30]
        if len(recent) < 2:
            continue
        stood = (np.array(recent) <= LIMIT).any(0)
        gone = cut & (when < last - 90) & (when > last - 90 - 365)
        for name, those in (*kinds.items(), ("cut", gone)):
            paid[name].append(stood[those])
    print(f"{tile}       looks  median change  below {LIMIT}  agreements paid")
    for name, values in changes.items():
        values = np.concatenate(values)
        values = values[np.isfinite(values)]
        below, whole = (values <= LIMIT).mean(), np.concatenate(paid[name]).mean()
        print(f"{name:10} {len(values):6} {np.median(values):14.2f} {below:10.0%} {whole:16.0%}")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), sys.argv[2])

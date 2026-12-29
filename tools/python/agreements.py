"""Plays whole agreements on real parcels, with two sides that each bring their best images.

A watcher brings every image that shows a loss, the village every image that shows the forest. An
alert is over if an image of the next 35 days answers it. At the end of the year, an open alert means
lost, one image of the forest means paid, and no answer at all means that the fund is refunded.

Usage: uv run --no-project --with numpy --with rasterio agreements.py <folder> <tile:side> ...
"""
import collections
import pathlib
import sys

import numpy as np

from radar_study import LOST, STANDING, play

ANSWER = 35


def looks(lines):
    """The looks at each parcel in each agreement, in order."""
    found = collections.defaultdict(list)
    for line in lines:
        found[int(line["parcel"]), int(line["year"])].append(line)
    return found


def end_of(year):
    return int((np.datetime64(f"{year + 1}-08-01") - np.datetime64("2000-01-01")).astype(int))


def outcome(series, rule, watched=True):
    end = end_of(int(series[0]["year"]))
    alerts, stands = [], []
    for line in series:
        photo, change, when = int(line["photo"]), float(line["change"]), int(line["day"])
        if when >= end + ANSWER:
            continue
        if when < end and watched:
            alerts += [(when, kind) for kind in rule.losses(photo, change)]
        stands += [(when, kind) for kind in rule.standings(photo, change)]
    for when, kind in alerts:
        if not any(0 <= day - when <= ANSWER and rule.answers(kind, by) for day, by in stands):
            return "lost"
    inside = {kind for day, kind in stands if end - rule.late <= day < end}
    return "paid" if rule.enough(inside) else "refunded"


class Rule:
    """Photo and radar. `strict` is what the radar needs to answer a loss that a photo shows."""

    def __init__(self, name, low, high, strict, photo=True, radar=True, needs_both=False, late=366):
        self.late = late
        self.name, self.low, self.high, self.strict = name, low, high, strict
        self.photo, self.radar, self.needs_both = photo, radar, needs_both

    def losses(self, photo, change):
        return ["photo"] * (self.photo and photo == 1) + ["radar"] * (self.radar and change > self.high)

    def standings(self, photo, change):
        found = ["photo"] * (self.photo and photo == 0)
        found += ["radar"] * (self.radar and change <= self.low)
        return found + ["surely"] * (self.radar and change <= self.strict)

    def answers(self, loss, by):
        # Each satellite can correct itself. To correct a photo, the radar must be very sure.
        return by == loss or (loss == "photo" and by == "surely") or (loss == "radar" and by == "photo" and not self.needs_both)

    def enough(self, kinds):
        return {"photo", "radar"} <= kinds if self.needs_both else bool({"photo", "radar"} & kinds)


def report(lines, rules):
    games = looks(lines)
    print(f"{'':42} kept: paid refunded  lost | cut, watched: paid refunded  lost | cut, nobody watches: paid")
    for rule in rules:
        count = collections.defaultdict(collections.Counter)
        for (_, year), series in games.items():
            truths = [int(line["truth"]) for line in series]
            if 0 in truths:
                count["kept"][outcome(series, rule)] += 1
                continue
            cut_on = min((line["day"] - line["age"] for line in series if line["truth"] == 1), default=1 << 30)
            if cut_on < end_of(year) - 30:
                count["cut"][outcome(series, rule)] += 1
                count["alone"][outcome(series, rule, False)] += 1
        share = lambda who, what: f"{count[who][what] / max(sum(count[who].values()), 1):7.1%}"
        print(f"{rule.name:42} " + " | ".join(
            " ".join(share(who, what) for what in ("paid", "refunded", "lost")[: 1 if who == "alone" else 3])
            for who in ("kept", "cut", "alone")), f"  ({sum(count['kept'].values())}, {sum(count['cut'].values())})")


RULES = [
    Rule("photo alone, as today", 0, 99, 0, radar=False),
    Rule("photo alone, proof in the last 90 days", 0, 99, 0, radar=False, late=90),
    Rule("radar alone, proof in the last 90 days", STANDING, LOST, STANDING, photo=False, late=90),
    Rule("photo and radar", STANDING, LOST, STANDING),
    Rule("photo and radar, proof in the last 90 days", STANDING, LOST, STANDING, late=90),
]


if __name__ == "__main__":
    for name in sys.argv[2:]:
        tile, side = name.split(":")
        print(f"\n{tile}, side {side}")
        report(play(tile, side, pathlib.Path(sys.argv[1])), RULES)

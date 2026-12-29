"""Chooses the places of the study: squares of 45 x 45 pixels of 60 m, or 25 parcels each.

They are drawn at random, with a fixed seed: most of them among the squares where the official maps
show clearings since 2023, the others among untouched forest. A chessboard of 19 km splits them: the
rule is made on black squares and checked on white ones.
"""
import numpy as np

SIDE, PIXELS = 45, 1830
PARCEL = 9
BOARD = 7  # cells on each side of a square of the chessboard
START = (np.datetime64("2023-01-01") - np.datetime64("2000-01-01")).astype(int)


def small(mask):
    """Share of each 60 m pixel, from a map of 20 m."""
    return mask.reshape(PIXELS, 3, PIXELS, 3).mean((1, 3))


def truth(labels):
    """Day of the loss of each 60 m pixel (0: none), last day when it surely stood, and forest that
    nobody ever marked."""
    prodes, alert = (labels[k].astype(int) for k in ("prodes_seen", "deter_seen"))
    far = 1 << 20
    lost = np.minimum(np.where(prodes, prodes, far), np.where(alert, alert, far))
    # People mark a clearing on a picture. It can be older: up to a year on the
    # yearly map, some weeks for an alert.
    stood = np.minimum(np.where(prodes, prodes - 365, far), np.where(alert, alert - 60, far))
    stood = np.where((alert > 0) & (alert <= prodes), alert - 60, stood)
    never = ("old", "no_forest", "hydrography", "residual", "deter_any")
    marked = np.logical_or.reduce([labels[k] > 0 for k in never if k in labels]) | (lost < far)
    return lost, stood, marked, labels["deter_other"] > 0


def per_parcel(values):
    count = PIXELS // PARCEL
    end = count * PARCEL
    return values[:end, :end].reshape(count, PARCEL, count, PARCEL).mean((1, 3))


def choose(labels, seed, clearings=25, forests=10):
    lost, _, marked, _ = truth(labels)
    recent = (lost >= START) & (lost < 1 << 20)
    old = marked & ~recent
    parcels = per_parcel(small(recent)), per_parcel(small(old)), per_parcel(small(marked))
    count = PIXELS // SIDE
    group = lambda parcels: parcels[: count * 5, : count * 5].reshape(count, 5, count, 5).sum((1, 3))
    cut = group((parcels[0] >= 0.4) & (parcels[1] <= 0.1))
    intact = group(parcels[2] == 0)
    generator = np.random.default_rng(seed)
    chosen = []
    row, column = np.indices((count, count))
    colour = (row // BOARD + column // BOARD) % 2
    for side in (0, 1):
        for wanted, good in ((clearings, cut >= 2), (forests, (intact >= 20) & (cut == 0))):
            places = np.argwhere(good & (colour == side))
            generator.shuffle(places)
            chosen += [(int(r) * SIDE, int(c) * SIDE, side) for r, c in places[:wanted]]
    return chosen, int(cut.sum()), int(intact.sum())

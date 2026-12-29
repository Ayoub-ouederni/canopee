"""Puts together what the study knows of each parcel: official maps, photos and radar."""
import numpy as np

import cells

SIDE, PARCEL = cells.SIDE, cells.PARCEL
FAR = 1 << 20
CONTROL = ("21MYS",)  # a whole region that the rule was never tuned on


def day(text):
    text = str(text)
    return (np.datetime64(f"{text[:4]}-{text[4:6]}-{text[6:8]}") - np.datetime64("2000-01-01")).astype(int)


def parcels(values):
    """(..., 45, 45) pixels as (..., 25 parcels, 81 pixels)."""
    count = SIDE // PARCEL
    split = values.reshape(*values.shape[:-2], count, PARCEL, count, PARCEL)
    split = np.moveaxis(split, -2, -3)
    return split.reshape(*values.shape[:-2], count * count, PARCEL * PARCEL)


def flat(values):
    """Places and parcels as one first axis: (place, day, parcel, pixel) to (parcel, day, pixel)."""
    if values.ndim == 3:
        return values.reshape(-1, values.shape[-1])
    return np.moveaxis(values, 1, 2).reshape(-1, values.shape[1], values.shape[-1])


class Region:
    def __init__(self, tile, folder, band="vh"):
        labels = np.load(folder / f"labels-{tile}.npz")
        photo = np.load(folder / f"photo-{tile}.npz")
        places = photo["places"]
        window = lambda grid: np.stack([grid[r : r + SIDE, c : c + SIDE] for r, c, _ in places])
        lost, stood, marked, burnt = cells.truth(labels)
        # The first of the nine map pixels to be lost gives the day, if a third of them are.
        part = cells.small((lost < FAR).astype(float))
        fine = lambda grid, pick: pick(grid.reshape(1830, 3, 1830, 3), (1, 3))
        self.share = flat(parcels(window(part)))
        self.lost = flat(parcels(window(fine(np.where(lost < FAR, lost, 0), np.max))))
        self.stood = flat(parcels(window(fine(stood, np.min))))
        near = np.zeros_like(marked)
        for shift in range(-3, 4):
            near |= np.roll(marked, shift, 0) | np.roll(marked, shift, 1)
        self.untouched = ~flat(parcels(window(fine(near, np.max)))).astype(bool)
        self.burnt = flat(parcels(window(fine(burnt, np.max)))).astype(bool)
        self.side = np.repeat(places[:, 2], 25)
        self.place = np.repeat(np.arange(len(places)), 25)
        self.photo_days = np.array([day(d) for d in photo["days"]])
        self.index, self.clear = flat(parcels(photo["index"])), flat(parcels(photo["clear"]))
        files = [np.load(f) for f in sorted(folder.glob(f"radar-{tile}-{band}-20??-20??.npz"))
                 if f.stem[-9:] in ("2019-2021", "2023-2024", "2025-2026")]
        self.radar_dates = np.concatenate([f["days"] for f in files])
        self.satellites = np.concatenate([f["satellites"] for f in files])
        self.radar_days = np.array([day(d) for d in self.radar_dates])
        self.power = flat(parcels(np.concatenate([f["power"] for f in files], 1)))
        start = day("20220101")
        old = self.photo_days < start
        # As in the contract: a pixel counts if it is clear and forest on the three references.
        self.forest = ((self.index[:, old] > 0.45) & self.clear[:, old]).all(1)
        self.known = self.forest.mean(1) >= 0.9
        self.references = self.radar_days < start

    def state(self, when):
        """Share of each parcel that the maps say is lost on a day, and whether they are sure of it.
        Only pixels of the references count."""
        gone = (self.lost > 0) & (self.lost <= when)
        unsure = ((self.lost > when) & (self.stood <= when)) | self.burnt
        n = np.maximum(self.forest.sum(1), 1)
        share = (gone * self.share * self.forest).sum(1) / n
        return share, (unsure & self.forest).sum(1) / n

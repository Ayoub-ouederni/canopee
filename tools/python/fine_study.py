"""Would pixels of 20 m be better than those of 60 m? The same rule at both sizes, on the same photos,
against the official maps of clearings.

`folder` holds the labels of `labels.py`, and `fine` the 20 m bands: `<day>-T<tile>-near.jp2` and
`-short.jp2`. The 60 m files are those of the other studies, in the parent of `folder`.

`npm run study -- <tile> --fine <days>` downloads everything, then runs this file.
"""
import pathlib
import sys

import imagecodecs
import numpy as np
from scipy import ndimage

import cells
from study_data import FAR, GONE, STILL, day

COUNT = cells.PIXELS
#: Sizes of the clearings, in hectares.
SIZES = [(0, 1), (1, 3), (3, 6.25), (6.25, 25), (25, 1e9)]


def big(values):
    """Each 60 m pixel as nine pixels of 20 m."""
    return values.repeat(3, 0).repeat(3, 1)


def index(near, short):
    near, short = (np.maximum(imagecodecs.jpeg2k_decode(f.read_bytes()).astype("f4") - 1000, 0) for f in (near, short))
    return (near - short) / np.maximum(near + short, 1)


def photo(folder, fine, tile, when):
    [scene] = folder.parent.glob(f"S2?_MSIL2A_{when}T*_T{tile}_*")
    classes = imagecodecs.jpeg2k_decode((scene / "SCL_20m.jp2").read_bytes())
    # The same cloud rule at both sizes: the nine pixels around are clear.
    clear = big(np.isin(classes, [4, 5, 6]).reshape(COUNT, 3, COUNT, 3).all((1, 3)))
    coarse = big(index(scene / "B8A_60m.jp2", scene / "B12_60m.jp2"))
    near, short = (fine / f"{when}-T{tile}-{name}.jp2" for name in ("near", "short"))
    return clear, coarse, index(near, short)


def main(tile, folder, fine):
    days = sorted({file.name[:8] for file in fine.glob(f"*-T{tile}-near.jp2")})
    past, tests = days[:3], days[3:]
    lost, _, marked, burnt = cells.truth(np.load(folder / f"labels-{tile}.npz"))
    # Far from any clearing that people ever drew.
    quiet = ~ndimage.binary_dilation(marked | burnt, iterations=15)
    references = [photo(folder, fine, tile, when) for when in past]
    usual = [np.mean([reference[size] for reference in references], 0) for size in (1, 2)]
    forest = [
        np.all([reference[0] & (reference[size] > 0.45) for reference in references], 0) for size in (1, 2)
    ]
    del references
    both = forest[0] & forest[1]
    print(f"{tile}: references {', '.join(past)}")
    for when in tests:
        clear, *views = photo(folder, fine, tile, when)
        known = both & clear
        recent = (lost > day(past[-1])) & (lost <= day(when))
        parts, count = ndimage.label(recent)
        hectares = np.bincount(parts.ravel(), minlength=count + 1)[parts] * 0.04
        # A pixel inside a clearing, not on its edge, where the map itself is not exact.
        inside = ndimage.binary_erosion(recent)
        print(f"\n{when}: {(known & quiet).sum() * 0.04:,.0f} ha of quiet forest, {(known & recent).sum() * 0.04:,.0f} ha cut")
        falls = [mean - view for mean, view in zip(usual, views)]
        print("                                     60 m             20 m")
        line = lambda name, where, test: print(
            f"{name:<30}" + "".join(f"{test(fall)[where].mean():>12.2%}     " for fall in falls)
            + f"({where.sum() * 0.04:,.0f} ha)"
        )
        line("quiet forest, called gone", known & quiet, lambda fall: fall >= GONE)
        line("quiet forest, called standing", known & quiet, lambda fall: fall <= STILL)
        for low, high in SIZES:
            size = (hectares >= low) & (hectares < high) & known & recent
            if size.sum() < 100:
                continue
            name = f"cut, {low} to {high} ha" if high < 1e9 else f"cut, more than {low} ha"
            line(f"{name}, called gone", size, lambda fall: fall >= GONE)
            line(f"{name}, called standing", size, lambda fall: fall <= STILL)
        line("inside clearings, gone", inside & known, lambda fall: fall >= GONE)
        # Money: the share of each parcel of 29 hectares that is called gone, against the map.
        side = 27 * (cells.PIXELS * 3 // 27)
        parcel = lambda values: values[:side, :side].reshape(side // 27, 27, side // 27, 27).mean((1, 3))
        good = (parcel(known) > 0.9) & (parcel(recent) > 0.02) & (parcel(recent) < 0.98)
        truth = parcel(recent)[good]
        errors = [parcel((fall >= GONE) & known)[good] - truth for fall in falls]
        print(f"{'mean error on a cut parcel':<30}" + "".join(f"{np.abs(e).mean():>12.1%}     " for e in errors) + f"({good.sum()} parcels)")


if __name__ == "__main__":
    main(sys.argv[1], pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3]))

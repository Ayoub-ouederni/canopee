"""Cuts the places of the study out of the photos that `tools/study-photos.mjs` downloaded.

Usage: uv run --no-project --with numpy --with imagecodecs --with rasterio photo_windows.py <tile> <folder>
"""
import concurrent.futures as pool
import json
import pathlib
import sys

import imagecodecs
import numpy as np

import cells

SIDE, PIXELS = cells.SIDE, cells.PIXELS


def cut(job):
    folder, places = job
    load = lambda name: imagecodecs.jpeg2k_decode((folder / f"{name}.jp2").read_bytes())
    near, short = (load(name).astype("i4") - 1000 for name in ("B8A_60m", "B12_60m"))
    clear = (np.isin(load("SCL_20m"), [4, 5, 6]).reshape(PIXELS, 3, PIXELS, 3).sum((1, 3)) == 9) & (near > -1000)
    index = np.where(near + short > 0, (near - short) / np.maximum(near + short, 1), -1).astype("f4")
    window = lambda values: np.stack([values[r : r + SIDE, c : c + SIDE] for r, c, _ in places])
    return window(index), window(clear)


def main(tile, folder):
    names = sorted(
        {name for file in folder.glob(f"photos-{tile}-*.json") for name in json.loads(file.read_text())},
        key=lambda name: name[11:19],
    )
    places, _, _ = cells.choose(np.load(folder / f"labels-{tile}.npz"), seed=1)
    with pool.ProcessPoolExecutor(4) as workers:
        read = list(workers.map(cut, [(folder.parent / name, places) for name in names]))
    index, clear = (np.stack(values, 1) for values in zip(*read))
    days = [name[11:19] for name in names]
    np.savez_compressed(folder / f"photo-{tile}.npz", index=index, clear=clear, days=days, places=places)
    print(tile, len(days), "photos", days[:4], f"clear: {clear.mean():.1%}")


if __name__ == "__main__":
    main(sys.argv[1], pathlib.Path(sys.argv[2]))

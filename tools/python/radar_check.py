"""Compares what the contract reads in a radar image with what the study measured.

It takes an image of the study from its public copy, writes it again as Copernicus does (a plain TIFF
file with one line after the other), and lets `crates/prover/examples/radar_levels.rs` read all the
places of the study that the image shows, through the same proofs and the same code as the contract.

Usage: uv run --no-project --with numpy --with rasterio radar_check.py <tile> <folder> <band> <day>
"""
import concurrent.futures as pool
import json
import pathlib
import struct
import subprocess
import sys

import numpy as np
import rasterio
from rasterio.warp import transform
from rasterio.windows import Window

from labels import TILES
from radar_windows import API, SIDE, get, images


def write(path, values, points):
    """A TIFF file: its table, the positions of the lines, their sizes, the tie points, the lines."""
    height, width = values.shape
    numbers = np.array([(p.col, p.row, 0, p.x, p.y, p.z) for p in points], "<f8").tobytes()
    fields = 12
    positions = 8 + 2 + 12 * fields + 4
    sizes, tie = positions + 4 * height, positions + 8 * height
    lines = tie + len(numbers)
    short, long, double = 3, 4, 12
    table = [(256, short, 1, width), (257, short, 1, height), (258, short, 1, 16), (259, short, 1, 1),
             (262, short, 1, 1), (273, long, height, positions), (277, short, 1, 1), (278, short, 1, 1),
             (279, long, height, sizes), (284, short, 1, 1), (339, short, 1, 1),
             (33922, double, len(numbers) // 8, tie)]
    with open(path, "wb") as file:
        file.write(b"II*\0" + struct.pack("<IH", 8, fields))
        file.writelines(struct.pack("<HHII", *field) for field in table)
        file.write(bytes(4))
        file.write((lines + 2 * width * np.arange(height)).astype("<u4").tobytes())
        file.write(np.full(height, 2 * width, "<u4").tobytes())
        file.write(numbers)
        file.write(values.astype("<u2").tobytes())


def overlap(box, tile):
    zone, left, top = TILES[tile]
    x, y = [left, left + 109_800], [top - 109_800, top]
    (west, east), (south, north) = transform(f"EPSG:327{zone}", "EPSG:4326", x, y)
    return max(0, min(box[2], east) - max(box[0], west)) * max(0, min(box[3], north) - max(box[1], south))


def fetch(image, band, folder):
    path = folder / f"{image['id']}-{band}.tiff"
    scale = path.with_suffix(".xml")
    token = json.loads(get(f"{API}/sas/v1/token/sentinel-1-grd"))["token"]
    scale.write_bytes(get(image["assets"][f"schema-calibration-{band}"]["href"] + "?" + token))
    address = "/vsicurl/" + image["assets"][band]["href"] + "?" + token
    with rasterio.open(address) as file:
        points, (height, width), step = file.gcps[0], file.shape, 4 * file.block_shapes[0][0]
    values = np.zeros((height, width), "u2")

    def part(row):
        with rasterio.open(address) as file:
            values[row : row + step] = file.read(1, window=Window(0, row, width, min(step, height - row)))

    with pool.ThreadPoolExecutor(16) as threads:
        list(threads.map(part, range(0, height, step)))
    write(path, values, points)
    return path, scale


def main(tile, folder, band, day):
    known = next(np.load(p) for p in sorted(folder.glob(f"radar-{tile}-{band}-*.npz")) if day in np.load(p)["days"])
    original = folder / "original"
    original.mkdir(exist_ok=True)
    image = max(images(tile, int(day[:4]))[day], key=lambda image: overlap(image["bbox"], tile))
    path, scale = original / f"{image['id']}-{band}.tiff", original / f"{image['id']}-{band}.xml"
    if not path.exists():
        fetch(image, band, original)
    # Each place has 45 x 45 pixels: parcels of 15 pixels cover it.
    side, at = SIDE // 3, list(known["days"]).index(day)
    parcels = {(int(c) + side * x, int(r) + side * y): (p, x, y)
               for p, (r, c, _) in enumerate(known["places"]) for x in range(3) for y in range(3)}
    text = "".join(f"{column} {row}\n" for column, row in parcels)
    reader = "target/release/examples/radar_levels"
    answer = subprocess.run([reader, path, scale, tile, str(side)], input=text, capture_output=True, text=True, check=True)
    errors, weights, views = [], [], []
    elsewhere = only_mine = only_theirs = partial = 0
    for line in answer.stdout.splitlines():
        words = line.split()
        if not words[2].isdigit():
            elsewhere += 1
            continue
        place, x, y = parcels[int(words[0]), int(words[1])]
        study = known["power"][place, at, side * y : side * (y + 1), side * x : side * (x + 1)]
        levels = np.array(words[5:], float).reshape(side, side)
        mine = np.where(levels == -32768, np.nan, levels / 100)
        theirs = 10 * np.log10(study)
        # The study also takes pixels from the next image when a parcel is on the edge.
        only_mine += int((np.isfinite(mine) & np.isnan(theirs)).sum())
        only_theirs += int((np.isnan(mine) & np.isfinite(theirs)).sum())
        partial += int(np.isnan(mine).any())
        errors.append(mine - theirs)
        weights.append(int(words[2]))
        views.append(int(words[4]))
    errors = np.abs(np.array(errors))
    print(f"{image['id']} {band}: {len(errors)} parcels read, {elsewhere} not in this image")
    print(f"  difference with the study: {np.nanmean(errors):.4f} dB on average, {np.nanmax(errors):.4f} at most, "
          f"{(errors > 0.02).sum() / np.isfinite(errors).sum():.3%} of the pixels above 0.02")
    print(f"  pixels known here and not in the study: {only_mine}; the opposite: {only_theirs}, in {partial} parcels")
    print(f"  proofs of {min(weights) / 1000:.0f} to {max(weights) / 1000:.0f} KB, columns {min(views)} to {max(views)}")


if __name__ == "__main__":
    settings = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "GDAL_HTTP_MAX_RETRY": 5, "GDAL_HTTP_RETRY_DELAY": 1}
    with rasterio.Env(**settings):
        main(sys.argv[1], pathlib.Path(sys.argv[2]), *sys.argv[3:5])

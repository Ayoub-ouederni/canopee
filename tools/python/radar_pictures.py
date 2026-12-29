"""Draws the radar images of the demo for the web page, in `data/backgrounds/`.

They are only there for people: the contract never sees them. Radar images look like sand, so the page
shows the mean of the three passes, and the mean of the six references, as the contract compares them.
Dense leaves send the wave back in all directions, which is bright in VH. Cut ground is dark.

Usage: uv run --no-project --with numpy --with rasterio --with pillow tools/python/radar_pictures.py
"""
import concurrent.futures as pool
import json
import pathlib

import numpy as np
import rasterio
from PIL import Image

from labels import TILES
from radar_windows import API, Frame, get

ROOT = pathlib.Path(__file__).resolve().parents[2]
CELL = 20  # metres
SIZE = 768  # pixels of the pictures, as for the photos
BANDS = ("vh", "vv")
# Dark and bright ends of each channel, in decibels.
RANGES = {"vh": (-21, -11.5), "vv": (-14.5, -5)}


def echo(product, band, area, token):
    """Mean power of the radar in cells of 20 m, and nothing where no pixel falls."""
    zone, left, top = TILES[area["tile"]]
    left, top = left + 60 * area["column"], top - 60 * area["row"]
    side = 60 * area["width"] // CELL
    frame = Frame(json.loads(get(f"{API}/stac/v1/collections/sentinel-1-grd/items/{product[:62]}")), band, token, zone)
    corners = [frame.find(left + x, top - y) for x in (0, side * CELL) for y in (0, side * CELL)]
    low = np.floor(np.min(corners, 0)).astype(int) - 3
    high = np.ceil(np.max(corners, 0)).astype(int) + 4
    with rasterio.open(frame.address) as file:
        values = file.read(1, window=((low[0], high[0]), (low[1], high[1]))).astype(float)
    row, column = np.mgrid[low[0] : high[0], low[1] : high[1]]
    ground = frame.place(row + 0.5, column + 0.5)
    x = np.floor((ground[..., 0] - left) / CELL).astype(int)
    y = np.floor((top - ground[..., 1]) / CELL).astype(int)
    good = (x >= 0) & (x < side) & (y >= 0) & (y < side) & (values > 0)
    at = y[good] * side + x[good]
    power = (values[good] / np.interp(column[good], *frame.gain)) ** 2
    total, count = (np.bincount(at, weights, side * side) for weights in (power, None))
    return np.divide(total, count, np.full(side * side, np.nan), where=count > 0).reshape(side, side)


def draw(echoes, target):
    """Bright leaves in green, bare ground in dark violet."""
    channels = {}
    for band in BANDS:
        low, high = RANGES[band]
        mean = 10 * np.log10(np.nanmean(echoes[band], 0))
        channels[band] = np.clip((mean - low) / (high - low), 0, 1)
    leaves, ground = channels["vh"], channels["vv"]
    colours = np.stack([0.16 + 0.62 * ground * leaves + 0.1 * (1 - leaves), 0.08 + 0.84 * leaves, 0.2 + 0.42 * leaves], -1)
    picture = Image.fromarray((255 * np.clip(colours, 0, 1)).astype("u1"))
    picture.resize((SIZE, SIZE), Image.Resampling.BICUBIC).save(target, quality=88, optimize=True)
    print(target.name)


def main():
    demo = json.loads((ROOT / "data/demo.json").read_text())
    place = next(p for p in demo["parcels"] if p["id"] == demo["radar"]["parcels"][0])
    area = next(a for a in demo["areas"] if a["name"] == place["area"])
    token = json.loads(get(f"{API}/sas/v1/token/sentinel-1-grd"))["token"]
    passes, references = demo["radar"]["passes"], demo["radar"]["references"]
    with pool.ThreadPoolExecutor(6) as threads:
        jobs = {(p, b): threads.submit(echo, p, b, area, token) for p in passes + references for b in BANDS}
        found = {key: job.result() for key, job in jobs.items()}
    for name, products in (("now", passes), ("before", references), ("single", passes[:1])):
        echoes = {band: np.stack([found[product, band] for product in products]) for band in BANDS}
        draw(echoes, ROOT / f"data/backgrounds/{area['name']}-radar-{name}.jpg")


if __name__ == "__main__":
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=4, GDAL_HTTP_RETRY_DELAY=1):
        main()

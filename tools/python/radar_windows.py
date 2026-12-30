"""Reads Sentinel-1 on the places of the study, from the public copy of Planetary Computer.

Usage: uv run --no-project --with numpy --with rasterio radar_windows.py <tile> <folder> <band> <years>
The result holds, for each place and each day, the mean power of the 10 m pixels of the radar in each
60 m pixel of the photos, after the calibration that Copernicus signs with the image.
"""
import collections
import concurrent.futures as pool
import json
import pathlib
import re
import sys
import urllib.request

import numpy as np
import rasterio
from rasterio.warp import transform

import cells
from labels import TILES

API = "https://planetarycomputer.microsoft.com/api"
ORBITS = {"20LKP": 156, "20LKQ": 156, "20MRT": 10, "21MYS": 39, "22MDB": 68, "19LFK": 54, "23MLN": 24}
SIDE = cells.SIDE
STEPS = (1, 2, 3)  # one line in 1, 2 or 3


def get(url, body=None):
    request = urllib.request.Request(url, body and json.dumps(body).encode(), {"content-type": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=60) as answer:
                return answer.read()
        except OSError:
            if attempt == 3:
                raise


def images(tile, year):
    """The first pass of each month, as a list of frames per day."""
    zone, left, top = TILES[tile]
    x = [left, left + 109_800, left, left + 109_800]
    y = [top, top, top - 109_800, top - 109_800]
    longitudes, latitudes = transform(f"EPSG:327{zone}", "EPSG:4326", x, y)
    box = [min(longitudes), min(latitudes), max(longitudes), max(latitudes)]
    found = {}
    for start, end in (("01-01", "03-31"), ("04-01", "06-30"), ("07-01", "09-30"), ("10-01", "12-31")):
        query = {"collections": ["sentinel-1-grd"], "bbox": box, "limit": 500,
                 "datetime": f"{year}-{start}T00:00:00Z/{year}-{end}T23:59:59Z"}
        answer = json.loads(get(f"{API}/stac/v1/search", query))["features"]
        assert len(answer) < 500, "too many images in one search"
        found |= {image["id"]: image for image in answer}
    days = collections.defaultdict(list)
    for image in found.values():
        if image["properties"]["sat:relative_orbit"] == ORBITS[tile] and "vh" in image["assets"]:
            days[image["id"][17:25]].append(image)
    covered = max(map(len, days.values()), default=0)
    first = {}
    for day in sorted(days):
        if len(days[day]) >= covered - 1:
            first.setdefault(day[4:6], day)
    return {day: days[day] for day in first.values()}


class Frame:
    """An image: its pixels, and where they are on the ground."""

    def __init__(self, image, band, token, zone):
        self.address = "/vsicurl/" + image["assets"][band]["href"] + "?" + token
        with rasterio.open(self.address) as file:
            points, self.shape = file.gcps[0], file.shape
        rows = sorted({p.row for p in points})
        columns = sorted({p.col for p in points})
        east, north = transform("EPSG:4326", f"EPSG:327{zone}", [p.x for p in points], [p.y for p in points])
        ground = {(p.row, p.col): (e, n) for p, e, n in zip(points, east, north)}
        self.rows, self.columns = np.array(rows), np.array(columns)
        self.ground = np.array([[ground[r, c] for c in columns] for r in rows])
        text = get(image["assets"][f"schema-calibration-{band}"]["href"] + "?" + token).decode()
        numbers = lambda name: np.array(re.search(rf"<{name}[^>]*>([^<]+)<", text)[1].split(), float)
        self.gain = numbers("pixel"), numbers("sigmaNought")

    def place(self, row, column):
        """Position on the ground, between the four points around, as the contract would do."""
        i = np.clip(np.searchsorted(self.rows, row, "right") - 1, 0, len(self.rows) - 2)
        j = np.clip(np.searchsorted(self.columns, column, "right") - 1, 0, len(self.columns) - 2)
        v = ((row - self.rows[i]) / (self.rows[i + 1] - self.rows[i]))[..., None]
        u = ((column - self.columns[j]) / (self.columns[j + 1] - self.columns[j]))[..., None]
        g = self.ground
        return (1 - v) * ((1 - u) * g[i, j] + u * g[i, j + 1]) + v * ((1 - u) * g[i + 1, j] + u * g[i + 1, j + 1])

    def find(self, east, north):
        """The pixel at a position, or nothing if it is outside."""
        at = np.array([self.shape[0] / 2, self.shape[1] / 2])
        for _ in range(12):
            here = self.place(*np.split(at, 2))[0]
            down = self.place(np.array([at[0] + 50]), np.array([at[1]]))[0] - here
            right = self.place(np.array([at[0]]), np.array([at[1] + 50]))[0] - here
            step = np.linalg.solve(np.column_stack([down, right]) / 50, np.array([east, north]) - here)
            at = np.clip(at + step, 0, np.array(self.shape) - 1)
        return at if np.abs(self.place(*np.split(at, 2))[0] - (east, north)).max() < 5 else None

    def read(self, left, top):
        corners = [self.find(left + x, top - y) for x in (0, SIDE * 60) for y in (0, SIDE * 60)]
        if any(c is None for c in corners):
            return None
        low = np.maximum(np.floor(np.min(corners, 0)).astype(int) - 2, 0)
        high = np.minimum(np.ceil(np.max(corners, 0)).astype(int) + 3, self.shape)
        with rasterio.open(self.address) as file:
            values = file.read(1, window=((low[0], high[0]), (low[1], high[1]))).astype(float)
        row, column = np.mgrid[low[0] : high[0], low[1] : high[1]]
        ground = self.place(row + 0.5, column + 0.5)
        x = np.floor((ground[..., 0] - left) / 60).astype(int)
        y = np.floor((top - ground[..., 1]) / 60).astype(int)
        good = (x >= 0) & (x < SIDE) & (y >= 0) & (y < SIDE) & (values > 0)
        at = y[good] * SIDE + x[good]
        gain = np.interp(column[good], *self.gain)
        power = (values[good] / gain) ** 2
        line = row[good]
        result = []
        # Neighbouring lines see nearly the same ground: a contract can save half of them, or more.
        for step in STEPS:
            kept = line % step == 0
            total = np.bincount(at[kept], power[kept], SIDE * SIDE)
            count = np.bincount(at[kept], minlength=SIDE * SIDE)
            with np.errstate(invalid="ignore", divide="ignore"):
                mean = np.where(count * step >= 24, total / count, np.nan)
            result.append(mean.reshape(SIDE, SIDE))
        return np.stack(result)


def main(tile, folder, band, years):
    zone, left, top = TILES[tile]
    token = json.loads(get(f"{API}/sas/v1/token/sentinel-1-grd"))["token"]
    places, _, _ = cells.choose(np.load(folder / f"labels-{tile}.npz"), seed=1)
    with pool.ThreadPoolExecutor(24) as threads:
        days = {}
        for found in threads.map(lambda year: images(tile, year), years):
            days |= found
        frames = [(day, image) for day in sorted(days) for image in days[day]]
        opened = list(threads.map(lambda f: Frame(f[1], band, token, zone), frames))
        order = sorted(days)
        result = np.full((len(places), len(order), len(STEPS), SIDE, SIDE), np.nan, "f4")

        def one(job):
            (day, _), frame, place = job
            row, column, _ = places[place]
            read = frame.read(left + column * 60, top - row * 60)
            if read is not None:
                kept = result[place, order.index(day)]
                kept[:] = np.where(np.isnan(kept), read, kept)

        jobs = [(f, o, p) for f, o in zip(frames, opened) for p in range(len(places))]
        list(threads.map(one, jobs))
    satellites = [days[day][0]["id"][:3] for day in order]
    name = folder / f"radar-{tile}-{band}-{years[0]}-{years[-1]}.npz"
    np.savez_compressed(name, power=result[:, :, 0], half=result[:, :, 1], third=result[:, :, 2], days=order, satellites=satellites, places=places)
    print(tile, band, f"{len(places)} places, {len(order)} days, {np.isnan(result).mean():.1%} missing")


if __name__ == "__main__":
    settings = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "GDAL_HTTP_MAX_RETRY": 4, "GDAL_HTTP_RETRY_DELAY": 1,
                "GDAL_HTTP_TIMEOUT": 60, "GDAL_CACHEMAX": 256}
    with rasterio.Env(**settings):
        first, last = map(int, sys.argv[4].split("-"))
        main(sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3], range(first, last + 1))

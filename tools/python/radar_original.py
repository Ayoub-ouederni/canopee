"""Makes the exact file that Copernicus signed, from a public copy that needs no account.

Copernicus gives its radar images as plain TIFF files. The Planetary Computer of Microsoft gives the
same values to everyone, but in another order and compressed, so the signed hash does not match. This
module puts them back where they were, byte for byte. Nobody has to trust it, nor Microsoft: a single
wrong value would change the hash.

Usage: uv run --no-project --with numpy --with rasterio --with blake3 radar_original.py <image> [folder]
"""
import concurrent.futures as pool
import json
import pathlib
import struct
import sys
import time
import urllib.request

import numpy as np
import rasterio
from rasterio.windows import Window

API = "https://planetarycomputer.microsoft.com/api"
TRACES = "https://trace.dataspace.copernicus.eu/api/v1/traces/name/"
GDAL = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "GDAL_HTTP_MAX_RETRY": 5, "GDAL_HTTP_RETRY_DELAY": 1}

TEXT, SHORT, LONG, DOUBLE = 2, 3, 4, 12
FORMATS = {SHORT: "H", LONG: "I", DOUBLE: "d"}
# GeoTIFF keys for longitudes and latitudes of WGS 84: number, place, count, value. The file is first
# written with fewer of them.
FEW = [(1025, 0, 1, 1), (1026, 34737, 25, 0), (2048, 0, 1, 4326), (2049, 34737, 7, 25), (2054, 0, 1, 9102),
       (2057, 34736, 1, 1), (2059, 34736, 1, 0), (3076, 0, 1, 9001)]
ALL = sorted(FEW + [(1024, 0, 1, 2), (2052, 0, 1, 9001), (2056, 0, 1, 4326), (2058, 34736, 1, 2)])
ELLIPSOID = [298.2572235604902, 6378137.0, 6356752.314245]
PLACE = b"Geo-referenced SAR image|WGS 84|\0"


def table(at, single, lists):
    """A TIFF table written at a place, then its long values in the order of `lists`."""
    fields = [(tag, SHORT, 1, value) for tag, value in single]
    start = at + 2 + 12 * (len(single) + len(lists)) + 4
    values = b""
    for tag, kind, numbers in lists:
        data = numbers if kind == TEXT else np.asarray(numbers, "<" + FORMATS[kind]).tobytes()
        count = len(data) if kind == TEXT else len(numbers)
        values += bytes(len(values) % 2 if at % 2 == 0 and kind != LONG else 0)
        fields.append((tag, kind, count, start + len(values)))
        values += data
    packed = b"".join(struct.pack("<HHII", *field) for field in sorted(fields))
    return struct.pack("<H", len(fields)) + packed + bytes(4) + values


def frame(width, height, tags, points):
    """The bytes before the lines of an image, and those after them."""
    single = [(256, width), (257, height), (258, 16), (259, 1), (262, 1), (274, 1), (277, 1), (278, 1), (284, 1), (339, 1)]
    keys = lambda some: [1, 1, 0, len(some)] + [number for key in some for number in key]
    nothing = np.zeros(height, "u4")
    # A first table, without any position yet. A second one replaces it at the end.
    before = b"II*\0" + bytes(4) + table(8, single, [
        (279, LONG, nothing), (273, LONG, nothing), (34735, SHORT, keys(FEW)), (34736, DOUBLE, ELLIPSOID[:2]), (34737, TEXT, PLACE)])
    end = len(before) + 2 * width * height
    text = lambda name: tags["TIFFTAG_" + name].encode() + b"\0"
    positions = len(before) + 2 * width * np.arange(height, dtype="u4")
    after = bytes(end % 2) + table(end + end % 2, single, [
        (279, LONG, np.full(height, 2 * width)), (273, LONG, positions), (34735, SHORT, keys(ALL)), (34736, DOUBLE, ELLIPSOID),
        (34737, TEXT, PLACE), (270, TEXT, text("IMAGEDESCRIPTION")), (305, TEXT, text("SOFTWARE")), (306, TEXT, text("DATETIME")),
        (33922, DOUBLE, [number for p in points for number in (p.col, p.row, 0, p.x, p.y, p.z)])])
    return before[:4] + struct.pack("<I", end + end % 2) + before[8:], after


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "canopee-study"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=60) as answer:
                return answer.read()
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 * attempt + 1)


def address(image, asset):
    """Where the public copy of a file is, with the free pass that anyone gets."""
    item = json.loads(get(f"{API}/stac/v1/collections/sentinel-1-grd/items/{image[:62]}"))
    token = json.loads(get(f"{API}/sas/v1/token/sentinel-1-grd"))["token"]
    return f"{item['assets'][asset]['href']}?{token}"


def original(image, band, threads=12):
    """The complete signed file, as an array of bytes."""
    url = "/vsicurl/" + address(image, band)
    with rasterio.open(url) as file:
        (height, width), step = file.shape, file.block_shapes[0][0]
        before, after = frame(width, height, file.tags(), file.gcps[0])
    data = np.empty(len(before) + 2 * width * height + len(after), "u1")
    data[: len(before)] = np.frombuffer(before, "u1")
    data[len(data) - len(after) :] = np.frombuffer(after, "u1")

    def lines(row):
        with rasterio.open(url) as file:
            values = file.read(1, window=Window(0, row, width, min(step, height - row)))
        start = len(before) + 2 * width * row
        data[start : start + 2 * values.size] = np.frombuffer(values.astype("<u2").tobytes(), "u1")

    with pool.ThreadPoolExecutor(threads) as workers:
        list(workers.map(lines, range(0, height, step)))
    return data


def signed_hashes(image):
    """Hashes that Copernicus signed for an image, by path."""
    traces = json.loads(get(f"{TRACES}{image}.SAFE.zip"))
    found = [t["signature"]["message"] for t in traces if t["event"] == "CREATE" and "/measurement/" in t["signature"]["message"]]
    return [{entry["path"]: entry["hash"] for entry in json.loads(message)["contents"]} for message in found]


def main(image, folder=None):
    from blake3 import blake3
    receipts = signed_hashes(image)
    for band in ["vh", "vv"]:
        start = time.time()
        with rasterio.Env(**GDAL):
            data = original(image, band)
        mine = blake3(data, max_threads=4).hexdigest()
        signed = [value for receipt in receipts for path, value in receipt.items() if f"measurement/{image[:3].lower()}-iw-grd-{band}" in path]
        print(f"{image} {band}: {len(data):,} bytes in {time.time() - start:.0f} s, {mine[:16]}…",
              "IS THE SIGNED FILE" if mine in signed else f"differs from {[s[:16] for s in signed]}")
        if folder:
            pathlib.Path(folder).mkdir(parents=True, exist_ok=True)
            data.tofile(pathlib.Path(folder) / f"{image}-{band}.tiff")


if __name__ == "__main__":
    main(*sys.argv[1:])

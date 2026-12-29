# /// script
# requires-python = ">=3.11"
# dependencies = ["rasterio", "pillow", "numpy", "pyproj"]
# ///
"""Cuts the background pictures of the web page out of the true colour images of Sentinel-2.

They are only there for people: the contract never sees them. Run it with
`uv run tools/python/backgrounds.py`. It also writes where each area is on Earth.
"""

import json
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import rasterio
from PIL import Image
from pyproj import Transformer
from rasterio.windows import Window

ROOT = Path(__file__).resolve().parents[2]
BUCKET = "https://storage.googleapis.com/gcp-public-data-sentinel-2/"
LIST = "https://storage.googleapis.com/storage/v1/b/gcp-public-data-sentinel-2/o"
FINE = 6  # 10 m pixels in a 60 m pixel

demo = json.loads((ROOT / "data/demo.json").read_text())
output = ROOT / "data/backgrounds"
output.mkdir(exist_ok=True)


def true_colour(product):
    zone, band, square = product[39:41], product[41], product[42:44]
    prefix = f"L2/tiles/{zone}/{band}/{square}/{product}.SAFE/GRANULE/"
    query = urllib.parse.urlencode({"prefix": prefix, "maxResults": 500, "fields": "items(name)"})
    with urllib.request.urlopen(f"{LIST}?{query}") as answer:
        names = [item["name"] for item in json.load(answer)["items"]]
    return "/vsicurl/" + BUCKET + next(name for name in names if name.endswith("_TCI_10m.jp2"))


def areas_of(tile):
    return [area for area in demo["areas"] if area["tile"] == tile]


def cut(product):
    day = product[11:19]
    with rasterio.open(true_colour(product)) as image:
        for area in areas_of(product[39:44]):
            x, y, width, height = (area[key] * FINE for key in ("column", "row", "width", "height"))
            pixels = image.read(window=Window(x, y, width, height)).transpose(1, 2, 0)
            target = output / f"{area['name']}-{day}.jpg"
            Image.fromarray(pixels).save(target, quality=88, optimize=True)
        print(day, "done", flush=True)
        return product[39:44], (image.transform, image.crs)


with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_CHUNK_SIZE=1_048_576):
    with ThreadPoolExecutor(3) as pool:
        grids = dict(pool.map(cut, demo["images"]))

tiles = {area["name"]: area["tile"] for area in demo["areas"]}
places = {}
for place in [{**area, "id": area["name"], "area": area["name"]} for area in demo["areas"]] + demo["parcels"]:
    transform, crs = grids[tiles[place["area"]]]
    to_degrees = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    column = (place["column"] + place["width"] / 2) * FINE
    row = (place["row"] + place["height"] / 2) * FINE
    longitude, latitude = to_degrees.transform(*(transform * (column, row)))
    places[place["id"]] = {"latitude": round(latitude, 5), "longitude": round(longitude, 5)}
(output / "places.json").write_text(json.dumps(places, indent=2) + "\n")
print(json.dumps(places))

"""Official maps of clearings on a satellite tile, on the 20 m grid of its images.

PRODES is the yearly map of Brazil: people look at pictures and draw every clearing. DETER is its
daily alert system: less exact, but dated, and it goes up to this month. Both are public and need no
account (INPE, TerraBrasilis).

Usage: uv run --no-project --with numpy --with rasterio labels.py <tile> <folder>
"""
import concurrent.futures as pool
import json
import pathlib
import sys
import urllib.parse
import urllib.request

import numpy as np
from rasterio.features import rasterize
from rasterio.transform import from_origin

SIZE, PIXEL = 5490, 20
#: Zone, and top left corner in units of 100 km, of the tiles of the study (all south of the equator).
CORNERS = {
    "20LKP": (20, 2, 89), "20LKQ": (20, 2, 90), "20MRT": (20, 8, 93), "21MYS": (21, 7, 97),
    "22MDB": (22, 4, 97), "19LFK": (19, 6, 90), "23MLN": (23, 3, 93),
}
#: Tiles of the savanna, which has its own map.
SAVANNA = ("23MLN",)
#: The same in metres: images start on a multiple of 60 m.
TILES = {
    name: (zone, east * 100_000 // 60 * 60, 10_000_000 - (100 - north) * 100_000 // 60 * 60)
    for name, (zone, east, north) in CORNERS.items()
}
SERVER = "https://terrabrasilis.dpi.inpe.br/geoserver"


def features(layer, tile, condition=None):
    zone, left, top = TILES[tile]
    box = [left, top - SIZE * PIXEL, left + SIZE * PIXEL, top]
    west, south, east, north = degrees(zone, box)
    shape = "st_multi" if layer == "deter-cerrado-nb:deter_cerrado" else "geom"
    query = f"BBOX({shape},{west},{south},{east},{north})"
    if condition:
        query += f" AND {condition}"
    paged = "yearly" in layer or layer.startswith("deter")

    def ask(start, count):
        parameters = {
            "service": "WFS", "version": "1.0.0", "request": "GetFeature", "typeName": layer,
            "outputFormat": "application/json", "srsName": f"EPSG:327{zone}", "CQL_FILTER": query,
        }
        if paged:
            order = "uuid" if "yearly" in layer else "gid"
            parameters |= {"maxFeatures": count, "startIndex": start, "sortBy": order}
        address = f"{SERVER}/{layer.split(':')[0]}/ows?" + urllib.parse.urlencode(parameters)
        with urllib.request.urlopen(address, timeout=100) as answer:
            return json.load(answer)

    if not paged:
        return ask(0, 0)["features"]
    total = ask(0, 1)["totalFeatures"]
    with pool.ThreadPoolExecutor(6) as threads:
        pages = threads.map(lambda start: ask(start, 1000)["features"], range(0, total, 1000))
        return [feature for page in pages for feature in page]


def degrees(zone, box):
    from rasterio.warp import transform_bounds

    return transform_bounds(f"EPSG:327{zone}", "EPSG:4674", *box)


def burn(tile, shapes, kind="uint16"):
    _, left, top = TILES[tile]
    grid = from_origin(left, top, PIXEL, PIXEL)
    if not shapes:
        return np.zeros((SIZE, SIZE), kind)
    return rasterize(shapes, (SIZE, SIZE), transform=grid, dtype=kind)


def days(text):
    return (np.datetime64(text[:10]) - np.datetime64("2000-01-01")).astype(int)


def main(tile, folder):
    folder.mkdir(parents=True, exist_ok=True)
    maps = {}
    prodes, deter, past = "prodes-legal-amz", "deter-amz:deter_amz", "accumulated_deforestation_2007"
    if tile in SAVANNA:
        prodes, deter, past = "prodes-cerrado-nb", "deter-cerrado-nb:deter_cerrado", "accumulated_deforestation_2000"
    yearly = features(f"{prodes}:yearly_deforestation", tile)
    yearly.sort(key=lambda f: -f["properties"]["year"])  # the first clearing is drawn last
    maps["prodes"] = burn(tile, [(f["geometry"], f["properties"]["year"]) for f in yearly])
    maps["prodes_seen"] = burn(tile, [(f["geometry"], days(f["properties"]["image_date"])) for f in yearly])
    for name in (past, "no_forest", "hydrography", "residual"):
        if name == "no_forest" and tile in SAVANNA:
            continue
        shapes = features(f"{prodes}:{name}", tile)
        maps["old" if name == past else name] = burn(tile, [(f["geometry"], 1) for f in shapes], "uint8")
        print(name, len(shapes))
    alerts = features(deter, tile)
    is_cut = lambda f: f["properties"]["classname"].startswith("DESMATAMENTO")
    recent = [f for f in alerts if is_cut(f) and f["properties"]["view_date"] >= "2021-08-01"]
    recent.sort(key=lambda f: f["properties"]["view_date"], reverse=True)
    maps["deter_seen"] = burn(tile, [(f["geometry"], days(f["properties"]["view_date"])) for f in recent])
    maps["deter_any"] = burn(tile, [(f["geometry"], 1) for f in alerts if is_cut(f)], "uint8")
    maps["deter_other"] = burn(tile, [(f["geometry"], 1) for f in alerts if not is_cut(f)], "uint8")
    np.savez_compressed(folder / f"labels-{tile}.npz", **maps)
    print("prodes", len(yearly), "alerts", len(alerts), "recent cuts", len(recent))
    for year in range(2019, 2027):
        print(year, f"{(maps['prodes'] == year).sum() * 0.04:.0f} ha")
    print("recent alerts", f"{(maps['deter_seen'] > 0).sum() * 0.04:.0f} ha")


if __name__ == "__main__":
    main(sys.argv[1], pathlib.Path(sys.argv[2]))

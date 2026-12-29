"""Reference pixels from OpenJPEG, to test our own decoder.

Usage: python openjpeg_digests.py <folder of .jp2 files> > digests.txt
One line per tile: <file> <tile number> <BLAKE3 of the pixels, 16-bit little endian, row by row>.
Needs: pip install numpy imagecodecs blake3
"""
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor

import blake3
import imagecodecs


def digests(path):
    data = path.read_bytes()
    image = imagecodecs.jpeg2k_decode(data).astype("<u2")
    # The size of the tiles is in the SIZ segment. It changed in September 2026.
    sizes = data.index(b"\xff\x4f\xff\x51") + 4
    side = int.from_bytes(data[sizes + 20 : sizes + 24], "big")
    rows = range(0, image.shape[0], side)
    tiles = [image[y : y + side, x : x + side] for y in rows for x in rows]
    return [f"{path.name} {i} {blake3.blake3(t.tobytes()).hexdigest()}" for i, t in enumerate(tiles)]


if __name__ == "__main__":
    files = sorted(pathlib.Path(sys.argv[1]).glob("*.jp2"))
    with ThreadPoolExecutor(3) as pool:
        for lines in pool.map(digests, files):
            print("\n".join(lines))

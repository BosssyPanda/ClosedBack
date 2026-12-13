"""Cuts the game map's height image out of a world height image.

Usage: python3 scripts/build-relief.py <earth-topology.png>

Input: a 2048x1024 equirectangular grey height image of the world (sea = 0), such as
example/img/earth-topology.png in the MIT-licensed three-globe npm package
(https://www.npmjs.com/package/three-globe). Output: src/map/relief.png, heights at twice the
game's tile resolution, in the same projection as scripts/build-map.mjs. The browser turns it
into hill shading; the game rules do not use it yet.
"""
import math
import os
import sys

import numpy as np
from PIL import Image

LON0, LON1, LAT0, LAT1 = -12, 42, 33, 62
WIDTH = 480
COS = math.cos(math.radians((LAT0 + LAT1) / 2))
PX_PER_DEG = WIDTH / ((LON1 - LON0) * COS)
HEIGHT = round((LAT1 - LAT0) * PX_PER_DEG)
SCALE = 2


def main() -> None:
    src = Image.open(sys.argv[1]).convert("F")
    sw, sh = src.size
    w, h = WIDTH * SCALE, HEIGHT * SCALE
    # Crop the source a little wider than the map, then resample it to the map grid.
    lon_a = LON0 - 1
    lon_b = LON0 + (WIDTH / (COS * PX_PER_DEG)) + 1
    lat_a = LAT1 + 1
    lat_b = LAT1 - HEIGHT / PX_PER_DEG - 1
    box = ((lon_a + 180) / 360 * sw, (90 - lat_a) / 180 * sh, (lon_b + 180) / 360 * sw, (90 - lat_b) / 180 * sh)
    crop_w = box[2] - box[0]
    crop_h = box[3] - box[1]
    # Map pixel centres to source coordinates inside the crop.
    xs = (np.arange(w) + 0.5) / SCALE / (COS * PX_PER_DEG) + LON0
    ys = LAT1 - (np.arange(h) + 0.5) / SCALE / PX_PER_DEG
    big = src.crop(tuple(int(round(v)) for v in box)).resize((int(crop_w * 8), int(crop_h * 8)), Image.BICUBIC)
    a = np.asarray(big, dtype=np.float32)
    bx = ((xs - lon_a) / (lon_b - lon_a) * a.shape[1]).astype(int).clip(0, a.shape[1] - 1)
    by = ((lat_a - ys) / (lat_a - lat_b) * a.shape[0]).astype(int).clip(0, a.shape[0] - 1)
    out = a[by[:, None], bx[None, :]]
    out = np.clip(out, 0, 255).astype(np.uint8)
    dest = os.path.join(os.path.dirname(__file__), "..", "src", "map", "relief.png")
    Image.fromarray(out, "L").save(dest, optimize=True)
    print(f"wrote {dest}: {w}x{h}, max {out.max()}")


if __name__ == "__main__":
    main()

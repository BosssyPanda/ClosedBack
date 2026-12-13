"""Turns the world images the map builder needs into raw bytes Node can read without libraries.

Usage: python3 scripts/prep-rasters.py <three-globe img folder> <output folder>

Inputs (from the MIT-licensed three-globe npm package, example/img/):
  earth-topology.png    2048x1024 grey heights, sea = 0 (equirectangular)
  earth-blue-marble.jpg 4096x2048 NASA Blue Marble colours (public domain imagery)
Outputs: topology.bin (1 byte per pixel), bluemarble.bin (RGB, 3 bytes per pixel), sizes.json.
Needs Python 3 with Pillow.
"""
import json
import os
import sys

from PIL import Image


def main() -> None:
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    topo = Image.open(os.path.join(src, "earth-topology.png")).convert("L")
    marble = Image.open(os.path.join(src, "earth-blue-marble.jpg")).convert("RGB")
    with open(os.path.join(out, "topology.bin"), "wb") as f:
        f.write(topo.tobytes())
    with open(os.path.join(out, "bluemarble.bin"), "wb") as f:
        f.write(marble.tobytes())
    sizes = {"topology": list(topo.size), "bluemarble": list(marble.size)}
    with open(os.path.join(out, "sizes.json"), "w") as f:
        json.dump(sizes, f)
    print("wrote", out, sizes)


if __name__ == "__main__":
    main()

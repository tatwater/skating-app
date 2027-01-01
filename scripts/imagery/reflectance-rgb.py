#!/usr/bin/env python3
"""Three reflectance bands into one 8-bit picture: false color and shortwave (A06e).

    reflectance-rgb.py <red.tif> <green.tif> <blue.tif> <out.tif> --offsets R G B [--white 0.4]

The arguments are the picture's channels, not the sensor's: false color puts near-infrared in red,
red in green and green in blue.

## The stretch is Copernicus's own

Reflectance times 2.5, so 0.4 and above is full brightness. It is what the Copernicus Browser's
"False color" layer draws, and skaters already trade links to that layer, so ours should look the same.

## Why this is not `gdal_translate -scale`

The tiler makes a pixel transparent when it reads 0, which is how the part of the frame the satellite
never saw stays clear (see the nodata note in `cut-granule.sh`). Two things follow, and a plain scale
gets one or the other wrong:

- **A pixel that was seen is never 0.** Water is nearly black in the infrared, so an ordinary scale
  rounds the darkest lakes to 0 and punches holes in them. Seen pixels are held to 1 and up.
- **A pixel that was not seen is always 0.** Scaling onto 1..255 would turn the unseen part black and
  opaque: a lake-shaped black blob. "Not seen" is all three bands at 0, never one, because a single
  band can bottom out over dark water.
"""

import argparse
import sys

import numpy as np
from osgeo import gdal

gdal.UseExceptions()

ROWS_PER_WINDOW = 512
# L2A stores reflectance as an integer, 10,000 to 1.0.
SCALE = 0.0001


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("bands", nargs=3, metavar="BAND")
    parser.add_argument("out")
    parser.add_argument("--offsets", type=float, nargs=3, required=True)
    parser.add_argument("--white", type=float, default=0.4)
    args = parser.parse_args()

    sources = [gdal.Open(path) for path in args.bands]
    width, height = sources[0].RasterXSize, sources[0].RasterYSize
    for path, ds in zip(args.bands, sources):
        if (ds.RasterXSize, ds.RasterYSize) != (width, height):
            print(
                f"grid mismatch: {path} is {ds.RasterXSize}x{ds.RasterYSize}, "
                f"{args.bands[0]} is {width}x{height}",
                file=sys.stderr,
            )
            return 1

    out = gdal.GetDriverByName("GTiff").Create(
        args.out, width, height, 3, gdal.GDT_Byte, ["COMPRESS=DEFLATE", "INTERLEAVE=BAND"]
    )
    out.SetGeoTransform(sources[0].GetGeoTransform())
    out.SetProjection(sources[0].GetProjection())
    for i in range(3):
        out.GetRasterBand(i + 1).SetNoDataValue(0)

    for y in range(0, height, ROWS_PER_WINDOW):
        rows = min(ROWS_PER_WINDOW, height - y)
        raw = [ds.GetRasterBand(1).ReadAsArray(0, y, width, rows) for ds in sources]
        seen = (raw[0] > 0) | (raw[1] > 0) | (raw[2] > 0)
        for i, (values, offset) in enumerate(zip(raw, args.offsets)):
            reflectance = values.astype(np.float32) * SCALE + offset
            byte = np.clip(np.rint(reflectance / args.white * 255), 1, 255).astype(np.uint8)
            byte[~seen] = 0
            out.GetRasterBand(i + 1).WriteArray(byte, 0, y)

    out.FlushCache()
    return 0


if __name__ == "__main__":
    sys.exit(main())

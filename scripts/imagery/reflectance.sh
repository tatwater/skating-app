# shellcheck shell=bash
# The offset that turns a stored Sentinel-2 value into reflectance, read from the STAC item.
#
#   reflectance_offset <asset> <item.json>     → e.g. `-0.1`, `0`, or nothing when the item won't say
#
# ## ⚠ The item's `offset` is not always still to be applied
#
# Reflectance is `DN * 0.0001 + offset`. ESA's processing baseline 04.00 (January 2022) added an offset
# of −0.1, and Earth Search **already subtracts it from the pixels** it republishes, says so in
# `earthsearch:boa_offset_applied: true`, and goes on listing `offset: -0.1` beside each band. Reading
# only the second takes it off twice. We did, from 2026-08-25 to 2027-01-01, and every NDSI figure
# stored in that time is wrong: most of a lake's pixels came out below zero. Nothing displayed them.
#
# So the flag decides: applied already → 0; otherwise the band's own figure. Older items carry
# `offset: 0` and a false flag, and a recent item whose flag is false still needs its −0.1.
reflectance_offset() {
  jq -r --arg k "$1" '
    .assets[$k]["raster:bands"][0].offset as $offset
    | if $offset == null then empty
      elif .properties["earthsearch:boa_offset_applied"] == true then 0
      else $offset end
  ' "$2"
}

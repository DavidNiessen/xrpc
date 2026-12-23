"""
Cuts the fonts down to what the site needs. Run it after an update of the
packages, with fonttools and brotli installed:

    python3 scripts/fonts.py

Writes the subset of Anybody that every page loads, its letter widths (so that
headlines can be fitted without measuring) and the static cuts for the pictures
that are shown when a link is shared.
"""

import json
import string
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root = Path(__file__).parent.parent
packages = root / "node_modules/@fontsource-variable"
out = root / "src/fonts"
letters = string.printable[:95] + "·•…’×"
WEIGHT = 800
# Letter widths are linear between these two.
NARROW, WIDE = 50, 150


def cut(font, flavor=None):
    options = subset.Options(flavor=flavor, layout_features=["kern"], notdef_outline=True)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=letters)
    subsetter.subset(font)
    font.flavor = flavor
    return font


anybody = packages / "anybody/files/anybody-latin-standard-normal.woff2"
geist = packages / "geist/files/geist-latin-wght-normal.woff2"

cut(TTFont(anybody), "woff2").save(out / "anybody.woff2")
advances = {letter: [] for letter in letters}
for width in (NARROW, WIDE):
    font = instantiateVariableFont(TTFont(anybody), {"wdth": width, "wght": WEIGHT})
    names, metrics = font.getBestCmap(), font["hmtx"]
    for letter in letters:
        advances[letter].append(round(metrics[names[ord(letter)]][0] / font["head"].unitsPerEm, 4))
(out / "anybody-widths.json").write_text(
    json.dumps(advances, ensure_ascii=False) + "\n"
)

for name, source, axes in [
    ("anybody-wide", anybody, {"wdth": 125, "wght": WEIGHT}),
    ("anybody-narrow", anybody, {"wdth": 60, "wght": WEIGHT}),
    ("geist", geist, {"wght": 450}),
]:
    cut(instantiateVariableFont(TTFont(source), axes)).save(out / f"{name}.ttf")

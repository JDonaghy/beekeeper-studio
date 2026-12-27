#!/usr/bin/env python3
# Writes `parity/<screen>/compare.png`: the Electron screenshot on the left,
# the quadraui one on the right, each labelled, for every screen that has
# both. One image per screen is what a reviewer (human or model) looks at.
#
#     compose.py <parity-dir>
import pathlib
import sys

from PIL import Image, ImageDraw

LABEL_H = 28
GAP = 12
BG = (40, 40, 40)
FG = (230, 230, 230)


def main() -> int:
    parity = pathlib.Path(sys.argv[1])
    for screen in sorted(p for p in parity.iterdir() if p.is_dir()):
        left, right = screen / "electron.png", screen / "quadraui.png"
        if not (left.exists() and right.exists()):
            continue
        a, b = Image.open(left).convert("RGB"), Image.open(right).convert("RGB")
        width = a.width + GAP + b.width
        height = LABEL_H + max(a.height, b.height)
        out = Image.new("RGB", (width, height), BG)
        out.paste(a, (0, LABEL_H))
        out.paste(b, (a.width + GAP, LABEL_H))
        draw = ImageDraw.Draw(out)
        draw.text((8, 8), f"Electron  ({screen.name})", fill=FG)
        draw.text((a.width + GAP + 8, 8), f"quadraui  ({screen.name})", fill=FG)
        out.save(screen / "compare.png")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
# Grabs one rectangle of an X11 display and writes it to a PNG -- the one
# piece of parity-shots that isn't TypeScript, because Pillow's XCB-backed
# `ImageGrab.grab(xdisplay=...)` is a reliable, dependency-light way to
# read pixels off a *specific* (usually off-screen, Xvfb) display without
# a window manager, a running desktop session, or a screenshot utility
# like `import`/`maim`/`gnome-screenshot` being installed.
#
# Untrusted input note: this file is read and run by a trusted script in
# this same repo, with arguments that same script built -- it does not
# process any downloaded or untrusted data itself.
#
#     capture.py <display> <x> <y> <width> <height> <outfile>
import sys


def main() -> int:
    if len(sys.argv) != 7:
        print(f"usage: {sys.argv[0]} <display> <x> <y> <width> <height> <outfile>", file=sys.stderr)
        return 2
    display, x, y, width, height, outfile = sys.argv[1:7]
    x, y, width, height = int(x), int(y), int(width), int(height)

    from PIL import ImageGrab

    image = ImageGrab.grab(bbox=(x, y, x + width, y + height), xdisplay=display)
    image.save(outfile)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

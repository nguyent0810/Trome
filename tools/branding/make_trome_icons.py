"""Draw the Trome "Đại Lâm Mộc" logo and rewrite every raster in a branding dir.

The mark: a rounded square with a jade -> deep water gradient (Mộc on Thủy),
a very faint band of dragon scales along the bottom, and a pale "T" whose
crossbar is a young leaf and whose stem coils at the foot like a fern
fiddlehead (a young leaf curled like a dragon's body).

One geometry feeds both outputs: the strokes are sampled into outline
polygons, drawn with Pillow for rasters and written as SVG path data, so the
PNG/ICO icons, about-logo.svg and the inline mark in libs/ui/brand.tsx match.

Usage:
    python -I tools/branding/make_trome_icons.py <branding_dir> [extra.svg ...]
    python -I tools/branding/make_trome_icons.py --print-paths

Each raster keeps its file name, size and format; only the pixels change.
Extra .svg paths (page favicons) are overwritten with the small-size logo
SVG, and
libs/ui/trome-mark-paths.ts is regenerated for the inline React mark.
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

# Palette: keep in sync with libs/ui/palette.ts.
JADE = (0x2B, 0xB3, 0x84)  # gradient start (top left), a touch lighter than #1FA67A
LAKE = (0x1A, 0x67, 0x88)  # middle
WATER = (0x0C, 0x34, 0x4A)  # gradient end (bottom right), deep water
GLYPH = (0xEE, 0xFA, 0xF3)  # pale leaf cream, not pure white
SCALE = (0xEE, 0xFA, 0xF3)

S = 1024  # design grid
RADIUS = 232  # corner radius on the grid

Point = tuple[float, float]


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------
def quad(p0: Point, p1: Point, p2: Point, n: int) -> list[Point]:
    out = []
    for i in range(n + 1):
        t = i / n
        a, b, c = (1 - t) ** 2, 2 * (1 - t) * t, t * t
        out.append((a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]))
    return out


def outline(points: list[Point], widths: list[float]) -> list[Point]:
    """Closed polygon around a centre line with a width per point."""
    left, right = [], []
    for i, (x, y) in enumerate(points):
        ax, ay = points[max(i - 1, 0)]
        bx, by = points[min(i + 1, len(points) - 1)]
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / length, dx / length
        h = widths[i] / 2
        left.append((x + nx * h, y + ny * h))
        right.append((x - nx * h, y - ny * h))
    return left + right[::-1]


def round_cap(center: Point, radius: float, n: int = 24) -> list[Point]:
    return [
        (center[0] + radius * math.cos(2 * math.pi * i / n), center[1] + radius * math.sin(2 * math.pi * i / n))
        for i in range(n)
    ]


def glyph(weight: float = 1.0, small: bool = False) -> list[list[Point]]:
    """Polygons of the leaf-T. `weight` > 1 thickens strokes for tiny sizes.

    `small` (16-32 px) draws a simplified, unmistakable "T": a wide, nearly
    flat leaf bar with blunt tips and a straight stem that ends in a short
    hook instead of the full coil, which reads as a "tau" at that size.
    """
    shapes: list[list[Point]] = []

    if small:
        bar = quad((176, 318), (512, 286), (848, 300), 60)
        bar_w = [max(96.0, 172 * math.sin(math.pi * i / 60) ** 0.35) for i in range(61)]
        shapes.append(outline(bar, bar_w))
        shapes.append(round_cap(bar[0], bar_w[0] / 2))
        shapes.append(round_cap(bar[-1], bar_w[-1] / 2))
        stem_w = 168.0
        x0, y_top, y_foot = 512.0, 300.0, 700.0
        line = [(x0, y_top + (y_foot - y_top) * i / 24) for i in range(25)]
        widths = [stem_w] * len(line)
        # A short hook to the right: a hint of the coil, not a loop.
        r = 96.0
        cx, cy = x0 + r, y_foot
        for i in range(1, 25):
            theta = math.pi - 0.75 * math.pi * i / 24
            line.append((cx + r * math.cos(theta), cy + r * math.sin(theta)))
            widths.append(stem_w * (1 - 0.35 * i / 24))
        shapes.append(outline(line, widths))
        shapes.append(round_cap(line[-1], widths[-1] / 2))
        return shapes

    # Crossbar: a young leaf, pointed at both tips, rising to the right.
    bar = quad((226, 384), (500, 262), (806, 300), 60)
    bar_w = [max(8.0, 124 * weight * math.sin(math.pi * i / 60) ** 0.8) for i in range(61)]
    shapes.append(outline(bar, bar_w))

    # Stem and fiddlehead coil as one centre line, so the joint is smooth:
    # straight down from the leaf, then it sweeps down, right and up and
    # closes inward with a tapering tail, like a dragon curled at rest.
    stem_w = 112 * weight
    x0, y_top, y_foot = 512.0, 330.0, 612.0
    line = [(x0, y_top + (y_foot - y_top) * i / 24) for i in range(24)]
    widths = [stem_w] * len(line)
    r0, r1 = 104.0, 34.0
    cx, cy = x0 + r0, y_foot
    sweep = 1.62 * math.pi
    n = 80
    for i in range(n + 1):
        t = i / n
        theta = math.pi - sweep * t
        r = r0 + (r1 - r0) * t
        line.append((cx + r * math.cos(theta), cy + r * math.sin(theta)))
        widths.append(stem_w * (1 - 0.55 * t ** 1.2))
    shapes.append(outline(line, widths))
    shapes.append(round_cap(line[-1], widths[-1] / 2))
    return shapes


def midrib() -> list[list[Point]]:
    """The leaf's central vein, cut out of the crossbar at larger sizes."""
    bar = quad((226, 384), (500, 262), (806, 300), 60)
    pts = bar[5:56]
    n = len(pts) - 1
    widths = [max(1.0, 16 * math.sin(math.pi * i / n) ** 0.7) for i in range(n + 1)]
    return [outline(pts, widths)]


def scales() -> list[list[Point]]:
    """Rows of dragon-scale arcs along the bottom edge (drawn very faint)."""
    arcs: list[list[Point]] = []
    r = 64.0
    for row, y in enumerate((900.0, 960.0, 1020.0)):
        offset = 0.0 if row % 2 == 0 else r
        x = -r + offset
        while x < S + r:
            pts = [(x + r * math.cos(math.pi + math.pi * i / 16), y + r * math.sin(math.pi + math.pi * i / 16)) for i in range(17)]
            arcs.append(outline(pts, [10.0] * len(pts)))
            x += 2 * r
    return arcs


# ---------------------------------------------------------------------------
# Raster
# ---------------------------------------------------------------------------
def gradient(size: int) -> Image.Image:
    """Diagonal jade -> lake -> deep water."""
    line = Image.new("RGB", (512, 1))
    px = line.load()
    for i in range(512):
        t = i / 511
        if t < 0.18:
            a, b, u = JADE, JADE, 0.0
        elif t < 0.68:
            a, b, u = JADE, LAKE, (t - 0.18) / 0.5
        else:
            a, b, u = LAKE, WATER, (t - 0.68) / 0.32
        px[i, 0] = tuple(round(x + (y - x) * u) for x, y in zip(a, b))
    # Rotate a horizontal ramp to 45 degrees and crop the middle.
    big = line.resize((size * 2, size * 2), Image.BILINEAR).rotate(-45, resample=Image.BICUBIC)
    off = size // 2
    return big.crop((off, off, off + size, off + size)).convert("RGBA")


def logo(size: int) -> Image.Image:
    """The app icon at `size` px, supersampled from the design grid."""
    ss = max(4, math.ceil(2048 / size))
    big = size * ss
    k = big / S
    weight = 1.18 if size <= 24 else 1.08 if size <= 48 else 1.0

    out = gradient(big)
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=RADIUS * k, fill=255)

    if size >= 48:
        layer = Image.new("L", (big, big), 0)
        d = ImageDraw.Draw(layer)
        for poly in scales():
            d.polygon([(x * k, y * k) for x, y in poly], fill=255)
        tint = Image.new("RGBA", (big, big), SCALE + (0,))
        tint.putalpha(layer.point(lambda v: v * 22 // 255))  # ~9% opacity
        out.alpha_composite(tint)

    glyph_mask = Image.new("L", (big, big), 0)
    d = ImageDraw.Draw(glyph_mask)
    for poly in glyph(weight, small=size <= 32):
        d.polygon([(x * k, y * k) for x, y in poly], fill=255)
    fill = Image.new("RGBA", (big, big), GLYPH + (255,))
    background = out.copy()
    out.paste(fill, (0, 0), glyph_mask)
    if size >= 64:
        vein = Image.new("L", (big, big), 0)
        d = ImageDraw.Draw(vein)
        for poly in midrib():
            d.polygon([(x * k, y * k) for x, y in poly], fill=255)
        out.paste(background, (0, 0), vein)

    out.putalpha(mask)
    return out.resize((size, size), Image.LANCZOS)


def framed(w: int, h: int, bg=(0, 0, 0, 0), scale: float = 0.62) -> Image.Image:
    img = Image.new("RGBA", (w, h), bg)
    side = max(8, int(min(w, h) * scale))
    img.alpha_composite(logo(side), ((w - side) // 2, (h - side) // 2))
    return img


# Installer bitmaps sit on a pale leaf cream, not pure white.
INSTALLER_BG = (0xF3, 0xF8, 0xF4, 255)


def rewrite(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".ico":
        with Image.open(path) as old:
            sizes = sorted(old.info.get("sizes") or {old.size})
        # Pillow scales one image for every size; give it the largest and
        # let small entries come from it, then replace the tiny ones with
        # hinted renders via append_images.
        frames = [logo(w) for w, _ in sizes]
        frames[-1].save(path, format="ICO", sizes=sizes, append_images=frames[:-1])
        return f"ico {sizes}"
    if ext == ".icns":
        logo(1024).save(path, format="ICNS")
        return "icns"
    with Image.open(path) as old:
        w, h = old.size
        mode = old.mode
    if ext in (".bmp", ".jpg", ".jpeg"):
        framed(w, h, bg=INSTALLER_BG, scale=0.55).convert("RGB").save(path)
        return f"{ext} {w}x{h}"
    opaque = mode not in ("RGBA", "LA", "P")
    # Opaque images get the leaf cream instead of black behind the logo.
    bg = INSTALLER_BG if opaque else (0, 0, 0, 0)
    if w == h and not opaque:
        img = logo(w)
    elif abs(w - h) <= 2:
        img = framed(w, h, bg=bg, scale=1.0)
    else:
        # Wide tiles and backgrounds: logo centred.
        img = framed(w, h, bg=bg, scale=0.6)
    if opaque:
        img = img.convert("RGB")
    img.save(path)
    return f"png {w}x{h}"


# ---------------------------------------------------------------------------
# SVG
# ---------------------------------------------------------------------------
def path_data(polys: list[list[Point]]) -> str:
    parts = []
    for poly in polys:
        pts = " ".join(f"{x:.0f} {y:.0f}" for x, y in poly)
        parts.append(f"M{pts}Z")
    return "".join(parts)


GLYPH_PATH = path_data(glyph())
GLYPH_SMALL_PATH = path_data(glyph(small=True))
MIDRIB_PATH = path_data(midrib())
SCALES_PATH = path_data(scales())


def hex_rgb(c: tuple[int, int, int]) -> str:
    return "#" + "".join(f"{v:02X}" for v in c)


SVG = f"""<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset=".18" stop-color="{hex_rgb(JADE)}"/><stop offset=".68" stop-color="{hex_rgb(LAKE)}"/><stop offset="1" stop-color="{hex_rgb(WATER)}"/>
    </linearGradient>
    <clipPath id="c"><rect width="1024" height="1024" rx="{RADIUS}"/></clipPath>
  </defs>
  <g clip-path="url(#c)">
    <rect width="1024" height="1024" fill="url(#g)"/>
    <path d="{SCALES_PATH}" fill="{hex_rgb(SCALE)}" fill-opacity=".09"/>
    <path d="{GLYPH_PATH}" fill="{hex_rgb(GLYPH)}"/>
    <path d="{MIDRIB_PATH}" fill="url(#g)"/>
  </g>
</svg>
"""

# Page favicons are shown at 16-32 px: the simplified "T", no scales.
FAVICON_SVG = f"""<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset=".18" stop-color="{hex_rgb(JADE)}"/><stop offset=".68" stop-color="{hex_rgb(LAKE)}"/><stop offset="1" stop-color="{hex_rgb(WATER)}"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" rx="{RADIUS}" fill="url(#g)"/>
  <path d="{GLYPH_SMALL_PATH}" fill="{hex_rgb(GLYPH)}"/>
</svg>
"""

WORDMARK = """<svg xmlns="http://www.w3.org/2000/svg" width="172" height="42" viewBox="0 0 172 42">
  <text x="0" y="34" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="38" font-weight="700" fill="context-fill #0E2620">Trome</text>
</svg>
"""


MARK_TS = f"""// SPDX-License-Identifier: MPL-2.0
// Generated by tools/branding/make_trome_icons.py. Do not edit by hand.

/** Gradient stops of the Trome mark: jade -> lake -> deep water. */
export const MARK_STOPS = [
  {{ offset: 0.18, color: "{hex_rgb(JADE)}" }},
  {{ offset: 0.68, color: "{hex_rgb(LAKE)}" }},
  {{ offset: 1, color: "{hex_rgb(WATER)}" }},
] as const;
export const MARK_RADIUS = {RADIUS};
export const MARK_GLYPH_COLOR = "{hex_rgb(GLYPH)}";
/** The leaf-T with its fiddlehead coil, on a 1024 grid. */
export const MARK_GLYPH_PATH =
  "{GLYPH_PATH}";
/** Simplified wide-bar "T" for 32 px and below. */
export const MARK_GLYPH_SMALL_PATH =
  "{GLYPH_SMALL_PATH}";
/** The leaf's vein, filled with the background gradient. */
export const MARK_MIDRIB_PATH =
  "{MIDRIB_PATH}";
"""


def main() -> None:
    if sys.argv[1:] == ["--print-paths"]:
        print("GLYPH", GLYPH_PATH)
        print("SCALES", SCALES_PATH)
        print("MIDRIB", MIDRIB_PATH)
        return
    root = Path(sys.argv[1])
    for path in sorted(root.rglob("*")):
        if path.suffix.lower() in (".png", ".bmp", ".jpg", ".jpeg", ".ico", ".icns"):
            print(path.relative_to(root), rewrite(path))
    (root / "content/about-logo.svg").write_text(SVG, encoding="utf-8")
    for svg in ("content/about-wordmark.svg", "content/firefox-wordmark.svg"):
        (root / svg).write_text(WORDMARK, encoding="utf-8")
    repo = Path(__file__).resolve().parents[2]
    (repo / "libs/ui/trome-mark-paths.ts").write_text(MARK_TS, encoding="utf-8")
    for extra in sys.argv[2:]:
        Path(extra).write_text(FAVICON_SVG, encoding="utf-8")
        print(extra, "svg")


if __name__ == "__main__":
    main()

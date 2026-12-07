"""Render the redesigned T3 Deck standby artwork at the Neo's full LCD size (480x320)."""

from pathlib import Path
import math
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "screensaver"
SIZE = (480, 320)
SCALE = 2
W, H = SIZE[0] * SCALE, SIZE[1] * SCALE

BG_EDGE = (11, 14, 19)
BG_CENTER = (22, 28, 37)
TRACK = (28, 34, 44)
TRACK_BORDER = (46, 55, 68)
CRIMSON = (200, 16, 46)
CRIMSON_HOT = (255, 92, 122)
WHITE_BASE = (232, 238, 246)

T_POLY = [(44, 48), (220, 48), (220, 84), (152, 84), (152, 220), (112, 220), (112, 84), (44, 84)]
THREE_POLY = [
    (268, 48), (436, 48), (436, 82), (373, 121), (399, 121), (436, 151),
    (436, 189), (400, 220), (268, 220), (268, 184), (384, 184), (397, 174),
    (397, 165), (384, 155), (318, 155), (318, 124), (383, 84), (268, 84),
]


def scale_pts(points, dx=0, dy=0):
    return [((x + dx) * SCALE, (y + dy) * SCALE) for x, y in points]


def build_backdrop():
    """Radial slate vignette matching T3 Deck's dark matte hardware palette."""
    low = Image.new("RGB", SIZE, BG_EDGE)
    buf = bytearray(SIZE[0] * SIZE[1] * 3)
    cx, cy = SIZE[0] * 0.5, SIZE[1] * 0.44
    max_r = math.hypot(cx, SIZE[1] - cy)
    idx = 0
    for y in range(SIZE[1]):
        dy = y - cy
        for x in range(SIZE[0]):
            d = min(1.0, math.hypot(x - cx, dy) / max_r)
            t = (1.0 - d) ** 1.65
            buf[idx] = round(BG_EDGE[0] + (BG_CENTER[0] - BG_EDGE[0]) * t)
            buf[idx + 1] = round(BG_EDGE[1] + (BG_CENTER[1] - BG_EDGE[1]) * t)
            buf[idx + 2] = round(BG_EDGE[2] + (BG_CENTER[2] - BG_EDGE[2]) * t)
            idx += 3
    low = Image.frombytes("RGB", SIZE, bytes(buf))
    return low.resize((W, H), Image.Resampling.BICUBIC).convert("RGBA")


def build_logo_layers():
    """Pre-render anti-aliased T3 letterform mask and soft drop shadow."""
    mask = Image.new("L", (W, H), 0)
    draw = ImageDraw.Draw(mask)
    draw.polygon(scale_pts(T_POLY), fill=255)
    draw.polygon(scale_pts(THREE_POLY), fill=255)

    shadow_mask = Image.new("L", (W, H), 0)
    sdraw = ImageDraw.Draw(shadow_mask)
    sdraw.polygon(scale_pts(T_POLY, 0, 5), fill=150)
    sdraw.polygon(scale_pts(THREE_POLY, 0, 5), fill=150)
    shadow_mask = shadow_mask.filter(ImageFilter.GaussianBlur(radius=7 * SCALE))
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    shadow.paste((4, 6, 9, 255), (0, 0), shadow_mask)

    halo_mask = Image.new("L", (W, H), 0)
    hdraw = ImageDraw.Draw(halo_mask)
    hdraw.ellipse((70 * SCALE, 34 * SCALE, 410 * SCALE, 248 * SCALE), fill=255)
    halo_mask = halo_mask.filter(ImageFilter.GaussianBlur(radius=48 * SCALE))
    return mask, shadow, halo_mask


BACKDROP = build_backdrop()
LOGO_MASK, LOGO_SHADOW, HALO_MASK = build_logo_layers()

# 4x2 key-matrix grid cells mirroring the Stream Deck Neo keypad layout.
KEY_CELLS = [
    (24 + col * 112, 24 + row * 108, 24 + col * 112 + 96, 24 + row * 108 + 94)
    for row in range(2)
    for col in range(4)
]


def frame(phase):
    angle = phase * 2.0 * math.pi
    img = BACKDROP.copy()

    # 1. Breathing ambient crimson halo behind the T3 monolith.
    breath = 0.5 - 0.5 * math.cos(angle)
    halo_alpha = HALO_MASK.point(lambda p: round(p * (0.14 + 0.14 * breath)))
    halo = Image.new("RGBA", (W, H), (*CRIMSON, 255))
    halo.putalpha(halo_alpha)
    img = Image.alpha_composite(img, halo)

    # 2. Subtle 4x2 Neo key-matrix lattice illuminated by a slow diagonal wave.
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(grid)
    for idx, (x0, y0, x1, y1) in enumerate(KEY_CELLS):
        col = idx % 4
        row = idx // 4
        wave = 0.5 + 0.5 * math.cos(angle - (col * 0.72 + row * 0.95))
        wave = wave ** 2.2
        stroke = (
            round(34 + 92 * wave * 0.45),
            round(41 + 12 * wave),
            round(52 + 18 * wave),
            round(95 + 85 * wave),
        )
        fill = (20, 25, 33, round(38 + 30 * wave))
        gdraw.rounded_rectangle(
            (x0 * SCALE, y0 * SCALE, x1 * SCALE, y1 * SCALE),
            radius=11 * SCALE,
            fill=fill,
            outline=stroke,
            width=max(1, SCALE // 2),
        )
    img = Image.alpha_composite(img, grid)

    # 3. Floating T3 letterforms with a subtle diagonal specular sheen.
    img = Image.alpha_composite(img, LOGO_SHADOW)
    letter_fill = Image.new("RGBA", (W, H), (*WHITE_BASE, 255))
    sheen = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    shdraw = ImageDraw.Draw(sheen)
    sweep_x = -120 + (phase * 760)
    shdraw.polygon(
        [
            ((sweep_x - 36) * SCALE, 0),
            ((sweep_x + 36) * SCALE, 0),
            ((sweep_x - 54) * SCALE, H),
            ((sweep_x - 126) * SCALE, H),
        ],
        fill=(255, 255, 255, 210),
    )
    sheen = sheen.filter(ImageFilter.GaussianBlur(radius=16 * SCALE))
    letter_lit = Image.alpha_composite(letter_fill, sheen)
    logo_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    logo_layer.paste(letter_lit, (0, 0), LOGO_MASK)
    img = Image.alpha_composite(img, logo_layer)

    # 4. Lower Neo telemetry rail with crimson comet glow + 4 column ticks.
    rail = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    rdraw = ImageDraw.Draw(rail)
    rdraw.rounded_rectangle(
        (44 * SCALE, 268 * SCALE, 436 * SCALE, 278 * SCALE),
        radius=3 * SCALE,
        fill=(*TRACK, 240),
        outline=(*TRACK_BORDER, 220),
        width=SCALE,
    )
    for tx in (72, 184, 296, 408):
        rdraw.rectangle(
            ((tx - 1) * SCALE, 261 * SCALE, (tx + 1) * SCALE, 265 * SCALE),
            fill=(74, 86, 102, 150),
        )

    centre = 240.0 + 150.0 * math.sin(angle)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow)
    glow_draw.rounded_rectangle(
        (max(46, centre - 54) * SCALE, 267 * SCALE, min(434, centre + 54) * SCALE, 279 * SCALE),
        radius=3 * SCALE,
        fill=(*CRIMSON, 180),
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=8 * SCALE))
    img = Image.alpha_composite(img, glow)
    img = Image.alpha_composite(img, rail)

    # Crisp comet bar + bright hot core inside the recessed rail.
    comet = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    cdraw = ImageDraw.Draw(comet)
    for x in range(46, 435):
        dist = abs(x - centre)
        if dist > 64:
            continue
        s = (1.0 - dist / 64.0) ** 2.0
        hot = max(0.0, 1.0 - dist / 18.0) ** 2.2
        r = round(TRACK[0] + (CRIMSON[0] - TRACK[0]) * s + (CRIMSON_HOT[0] - CRIMSON[0]) * hot)
        g = round(TRACK[1] + (CRIMSON[1] - TRACK[1]) * s + (CRIMSON_HOT[1] - CRIMSON[1]) * hot)
        b = round(TRACK[2] + (CRIMSON[2] - TRACK[2]) * s + (CRIMSON_HOT[2] - CRIMSON[2]) * hot)
        cdraw.rectangle((x * SCALE, 270 * SCALE, (x + 1) * SCALE, 276 * SCALE), fill=(r, g, b, round(255 * min(1.0, s * 1.4))))
    img = Image.alpha_composite(img, comet)

    return img.convert("RGB").resize(SIZE, Image.Resampling.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    frames = [frame(i / 80) for i in range(80)]
    frames[12].save(OUT / "t3-deck-neo.png")
    palette_source = Image.new("RGB", (480, 320 * 4))
    for slot, idx in enumerate((0, 20, 40, 60)):
        palette_source.paste(frames[idx], (0, slot * 320))
    palette = palette_source.quantize(colors=240, method=Image.Quantize.FASTOCTREE)
    indexed = [image.quantize(palette=palette, dither=Image.Dither.NONE) for image in frames]
    indexed[0].save(OUT / "t3-deck-neo.gif", save_all=True, append_images=indexed[1:], duration=100, loop=0, optimize=True, disposal=2)
    with Image.open(OUT / "t3-deck-neo.gif") as result:
        assert result.size == SIZE and result.n_frames == 80
        assert sum(result.seek(i) or result.info["duration"] for i in range(result.n_frames)) == 8000
    print("Validated: 480x320 PNG and 80-frame, 8-second GIF.")

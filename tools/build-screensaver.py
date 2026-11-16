"""Render the T3 Deck standby artwork at the Neo's full LCD size."""

from pathlib import Path
import math
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "screensaver"
SIZE = (480, 320)
SCALE = 3
BACKGROUND = (17, 20, 24)
TRACK = (42, 48, 56)
CRIMSON = (200, 16, 46)


def frame(phase):
    image = Image.new("RGB", (SIZE[0] * SCALE, SIZE[1] * SCALE), BACKGROUND)
    draw = ImageDraw.Draw(image)

    def polygon(points, fill):
        draw.polygon([(x * SCALE, y * SCALE) for x, y in points], fill=fill)

    # Keep the two letterforms separate across the central column gap.
    polygon([(42, 44), (222, 44), (222, 82), (152, 82), (152, 222), (112, 222), (112, 82), (42, 82)], (245, 247, 250))
    polygon([(266, 44), (438, 44), (438, 79), (373, 120), (399, 120), (438, 151), (438, 190), (401, 222), (266, 222), (266, 184), (385, 184), (398, 174), (398, 165), (385, 155), (318, 155), (318, 123), (384, 82), (266, 82)], (245, 247, 250))

    # A quiet underline echoes the plugin's status rings without implying live usage.
    draw.line([(40 * SCALE, 273 * SCALE), (440 * SCALE, 273 * SCALE)], fill=TRACK, width=3 * SCALE)
    centre = 240 + 165 * math.sin(phase * 2 * math.pi)
    for x in range(40, 441):
        strength = max(0, 1 - abs(x - centre) / 65) ** 2
        colour = tuple(round(a + (b - a) * strength) for a, b in zip(TRACK, CRIMSON))
        draw.line([(x * SCALE, 272 * SCALE), (x * SCALE, 275 * SCALE)], fill=colour, width=SCALE)
    return image.resize(SIZE, Image.Resampling.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    frames = [frame(i / 80) for i in range(80)]
    frames[0].save(OUT / "t3-deck-neo.png")
    palette_source = Image.new("RGB", (480, 640))
    palette_source.paste(frames[0], (0, 0))
    palette_source.paste(frames[20], (0, 320))
    palette = palette_source.quantize(colors=128)
    indexed = [image.quantize(palette=palette, dither=Image.Dither.NONE) for image in frames]
    indexed[0].save(OUT / "t3-deck-neo.gif", save_all=True, append_images=indexed[1:], duration=100, loop=0, optimize=False, disposal=2)
    with Image.open(OUT / "t3-deck-neo.gif") as result:
        assert result.size == SIZE and result.n_frames == 80
        assert sum(result.seek(i) or result.info["duration"] for i in range(result.n_frames)) == 8000
    print("Validated: 480x320 PNG and 80-frame, 8-second GIF.")

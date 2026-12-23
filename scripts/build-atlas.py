"""Generate responsive derivatives of the original map. Requires Pillow with WebP."""
from pathlib import Path
from PIL import Image

images = Path(__file__).resolve().parents[1] / "images"
with Image.open(images / "world-map.png") as original:
    for width in (1440, 2160, 2880):
        height = round(width * original.height / original.width)
        resized = original.resize((width, height), Image.Resampling.LANCZOS)
        resized.save(images / f"atlas-v1-{width}.webp", lossless=True, method=6)
        if width == 1440:
            resized.save(images / "atlas-v1.png", optimize=True)

"""CI check for the homepage image budget. Run with Python and Pillow."""
from html.parser import HTMLParser
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1]


class Atlas(HTMLParser):
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if "atlas-v1-" in values.get("imagesrcset", ""):
            self.preload = values["imagesrcset"], values["imagesizes"]
        if "atlas-v1-" in values.get("srcset", ""):
            self.source = values["srcset"], values["sizes"]
        if values.get("class") == "v-atlas__map":
            self.fallback = values["src"]


page = Atlas()
page.feed((root / "index.html").read_text())
assert page.preload == page.source
assert "world-map.png" not in (root / "index.html").read_text()
assert Image.open(root / page.fallback).size == (1440, 710)
for entry, width, budget in zip(page.source[0].split(","), (1440, 2160, 2880),
                                (205000, 325000, 450000), strict=True):
    path, descriptor = entry.split()
    image = Image.open(root / path)
    assert image.width == width and descriptor == f"{width}w"
    assert image.height == round(width * 6064 / 12302)
    assert (root / path).stat().st_size <= budget

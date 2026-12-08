#!/usr/bin/env python3
"""Generate TewwwwyTyper extension icons: indigo rounded tile + white I-beam caret."""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), "..", "icons")
os.makedirs(OUT, exist_ok=True)

INDIGO = (79, 70, 229, 255)   # #4F46E5
WHITE = (255, 255, 255, 255)

def make(size):
    S = size * 4  # supersample for smooth edges
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # rounded tile
    r = int(S * 0.22)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=INDIGO)
    # I-beam caret: vertical bar + top/bottom serifs
    bar_w = int(S * 0.11)
    bar_h = int(S * 0.52)
    serif_w = int(S * 0.36)
    serif_h = int(S * 0.09)
    cx = S // 2
    top = (S - bar_h) // 2
    bot = top + bar_h
    # vertical bar
    d.rectangle([cx - bar_w // 2, top, cx + bar_w // 2 - 1, bot - 1], fill=WHITE)
    # top serif
    d.rectangle([cx - serif_w // 2, top, cx + serif_w // 2 - 1, top + serif_h - 1], fill=WHITE)
    # bottom serif
    d.rectangle([cx - serif_w // 2, bot - serif_h, cx + serif_w // 2 - 1, bot - 1], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)

for s in (16, 48, 128):
    make(s).save(os.path.join(OUT, f"icon{s}.png"))
    print(f"icon{s}.png written")
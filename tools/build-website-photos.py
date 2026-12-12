#!/usr/bin/env python3
"""Turns the website's five photographs into website/photos.js.

Each photo is cropped so that the ring sits at (0, 0) with radius 1, and becomes a map of
dot sizes (bright = big dot): one set for the light page, one for the dark page. The five
maps are stacked in one small WebP. site.js draws one dot per sample (dots.js).

    python3 tools/build-website-photos.py      needs Pillow and NumPy
"""
import base64, io, pathlib
import numpy as np
from PIL import Image, ImageFilter, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent
PHOTOS = ROOT / "previews/website/d-ring-then-page/photos"
X0, X1, Y0, Y1 = -3.2, 3.2, -1.85, 2.2   # what a map covers, in ring radii
W, H = 288, 182

# cx, cy: where in the photo the ring's middle sits (0 to 1). w: how much of its width shows.
# light, dark: (gamma, gain) for how big the dots get.
SCENES = [
    ("shamsa", dict(cx=.588, cy=.527, w=.80, light=(1.0, .86), dark=(1.0, .80))),    # opening
    ("nasir", dict(cx=.505, cy=.43, w=1.0, light=(2.4, .64), dark=(1.2, .72))),      # Focus
    ("ripples", dict(cx=.46, cy=.63, w=.84, light=(1.9, .66), dark=(2.1, .72))),     # Recite
    ("istanbul", dict(cx=.50, cy=.42, w=.97, light=(1.7, .58), dark=(1.9, .50))),    # Listen
    ("kairouan", dict(cx=.55, cy=.49, w=.89, light=(2.1, .66), dark=(1.5, .72))),    # Built on
]


def crop(name, cx, cy, w, **_):
    im = Image.open(PHOTOS / f"{name}.jpg").convert("L")
    iw, ih = im.size
    cw = w * iw
    ch = cw * (Y1 - Y0) / (X1 - X0)
    x, y = cx * iw - cw * -X0 / (X1 - X0), cy * ih - ch * -Y0 / (Y1 - Y0)
    pad = int(max(0, -x, -y, x + cw - iw, y + ch - ih)) + 2          # past its edge, mirror the photo
    im = Image.fromarray(np.pad(np.asarray(im), pad, mode="reflect"))
    im = im.crop((int(x + pad), int(y + pad), int(x + pad + cw), int(y + pad + ch)))
    im = ImageOps.autocontrast(im.resize((W * 3, H * 3), Image.LANCZOS), cutoff=(1.5, 1.5))
    a = np.asarray(im, float) / 255
    soft = np.asarray(im.filter(ImageFilter.GaussianBlur(W * .163)), float) / 255
    a = np.clip(a + (a - soft) * .45, 0, 1)                          # bring out local contrast
    return np.asarray(Image.fromarray((a * 255).astype("uint8")).resize((W, H), Image.LANCZOS), float) / 255


def ease(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


x, y = np.meshgrid(np.linspace(X0, X1, W), np.linspace(Y0, Y1, H))
radius = np.hypot(x, y)
light, dark = [], []
for name, s in SCENES:
    a = crop(name, **s)
    if name == "shamsa":
        # Only the petals: the middle of the medallion is writing, so it is left out.
        petals = np.clip((1 - a - .3) / .55, 0, 1) ** 1.15 * ease(.95, 1, radius) * (1 - ease(1.56, 1.66, radius))
        light.append(petals); dark.append(petals * s["dark"][1])
    else:
        light.append((1 - a) ** s["light"][0] * s["light"][1]); dark.append(a ** s["dark"][0] * s["dark"][1])


def webp(maps):
    b = io.BytesIO()
    Image.fromarray((np.clip(np.vstack(maps), 0, 1) * 255).round().astype("uint8")).save(b, "WEBP", quality=80, method=6)
    return "data:image/webp;base64," + base64.b64encode(b.getvalue()).decode()


out = ROOT / "website/photos.js"
out.write_text(
    "// Made by tools/build-website-photos.py: the five photographs as dot sizes, stacked top to bottom.\n"
    f'window.PHOTOS = {{\n  width: {W}, height: {H},\n  light: "{webp(light)}",\n  dark: "{webp(dark)}",\n}};\n')
print(out.relative_to(ROOT), out.stat().st_size, "bytes")

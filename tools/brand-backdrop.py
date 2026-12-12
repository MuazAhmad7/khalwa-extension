# Puts a real screenshot into the laptop screen of a desk photo: the page is warped onto
# the display's four corners (found once, by fitting lines to the display's edges), toned
# a little towards the photo, and the result is cropped to the picture's frame.
# Usage: python3 -I tools/brand-backdrop.py <scene.json> <content.png> <out.png>
import sys, json
import numpy as np
from PIL import Image, ImageFilter

scene = json.load(open(sys.argv[1]))
content = Image.open(sys.argv[2]).convert("RGB")
cx, cy, cw, ch = scene["crop"]
W, H = scene["out"]
k = W / cw
photo = Image.open(scene["photo"]).convert("RGB").crop((cx, cy, cx + cw, cy + ch)).resize((W, H), Image.LANCZOS)

# The whole display: the page, under a black strip where a notch's menu bar would be.
strip = int(round(content.height * scene.get("strip", 0)))
screen = Image.new("RGB", (content.width, content.height + strip), (0, 0, 0))
screen.paste(content, (0, strip))
sw, sh = screen.size

SS = 2  # warp at twice the size, then halve: clean edges and no shimmer in the text
quad = np.array([[(x - cx) * k * SS, (y - cy) * k * SS] for x, y in (scene["quad"][n] for n in ("tl", "tr", "br", "bl"))])
# A hair past the fitted edges, so nothing of the photo's own screen shows around the page.
centre = quad.mean(0)
grow = scene.get("grow", 1.2) * SS
quad = np.array([p + (p - centre) / np.linalg.norm(p - centre) * grow * 1.4 for p in quad])
src = np.array([[0, 0], [sw, 0], [sw, sh], [0, sh]], float)

def coeffs(dst, src):  # maps a point of the picture back to a point of the screenshot
    A, b = [], []
    for (x, y), (u, v) in zip(dst, src):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); b.append(v)
    return np.linalg.solve(np.array(A, float), np.array(b, float))

c = coeffs(quad, src)
rgba = screen.convert("RGBA")
warped = rgba.transform((W * SS, H * SS), Image.PERSPECTIVE, tuple(c), Image.BICUBIC).resize((W, H), Image.LANCZOS)
alpha = np.asarray(warped)[..., 3:4].astype(np.float32) / 255
page = np.asarray(warped.convert("RGB").filter(ImageFilter.GaussianBlur(scene.get("soften", 0.45)))).astype(np.float32)

# Tone: a lit screen in a room is a little under paper white, and takes a trace of the room's color.
page *= scene.get("brightness", 0.95)
tint = np.array(scene.get("tint", [1, 1, 1]), np.float32)
page *= tint
# A faint sheen across the glass, from the top left.
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
sheen = np.clip(1 - (xx / W * 0.9 + yy / H * 1.3), 0, 1)[..., None] * scene.get("sheen", 0.05) * 255
page = page + sheen
rng = np.random.default_rng(7)
page += rng.normal(0, scene.get("grain", 1.2), page.shape[:2])[..., None]

base = np.asarray(photo).astype(np.float32)
# What the photo's old screen left around it (its glow in the trackpad, say) is brought down to
# the level of what surrounds it: "dim" is a list of [x0, y0, x1, y1, level] in the photo's pixels.
for x0, y0, x1, y1, level in scene.get("dim", []):
    box = Image.new("L", (W, H), 0)
    box.paste(255, tuple(int(round(v)) for v in ((x0 - cx) * k, (y0 - cy) * k, (x1 - cx) * k, (y1 - cy) * k)))
    m = np.asarray(box.filter(ImageFilter.GaussianBlur(2.5))).astype(np.float32)[..., None] / 255
    lum = base.mean(2, keepdims=True)
    to = np.where(lum > level, level + (lum - level) * 0.12, lum)
    flat = lum + (base - lum) * 0.6                      # and a little of its color goes with it
    base = base * (1 - m) + flat * (to / np.maximum(lum, 1)) * m
# The old screen's glow in the bezel just outside the page: "rim" is [width, level], in the picture's pixels.
if "rim" in scene:
    width, level = scene["rim"]
    on = Image.fromarray((alpha[..., 0] > 0.02).astype(np.uint8) * 255)
    ring = np.asarray(on.filter(ImageFilter.MaxFilter(2 * int(width) + 1)).filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32)[..., None] / 255
    lum = base.mean(2, keepdims=True)
    to = np.where(lum > level, level + (lum - level) * 0.1, lum)
    flat = lum + (base - lum) * 0.25
    base = base * (1 - ring) + flat * (to / np.maximum(lum, 1)) * ring
out = base * (1 - alpha) + np.clip(page, 0, 255) * alpha
Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(sys.argv[3])
box = [float(quad[:, 0].min() / SS), float(quad[:, 1].min() / SS), float(quad[:, 0].max() / SS), float(quad[:, 1].max() / SS)]
print(json.dumps({"screen": box, "quad": (quad / SS).tolist()}))

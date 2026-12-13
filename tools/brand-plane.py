# Glass that floats in front of a photographed screen, in the photo's own perspective.
#
# The display's four corners and its shape give the camera (lens and where the screen is).
# A pane is then a plane parallel to the screen, a little nearer the camera: its picture is
# found by the same camera, so its edges run to the same vanishing points as the screen's.
# The glass itself is the extension's own: the photo is un-warped into the pane's flat
# frame ("rectify"), the browser lays the real piece over that, and the result is warped
# back onto the pane ("compose"), with an edge, a shadow, and the photo's focus and grain.
#
# Usage: python3 -I tools/brand-plane.py test
#        python3 -I tools/brand-plane.py front <photo name>
#        python3 -I tools/brand-plane.py backdrop|rectify|compose|grid <job.json>
import sys, json, os
import numpy as np
from PIL import Image, ImageFilter, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PHOTOS = os.path.join(ROOT, "brand", "photos")
Image.MAX_IMAGE_PIXELS = None


# ---------------------------------------------------------------- the maths
def homography(src, dst):
    """The 3x3 that takes each src point to its dst point (four of each)."""
    A = []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y, -u])
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y, -v])
    h = np.linalg.svd(np.array(A, float))[2][-1]
    return (h / h[8]).reshape(3, 3)


def apply(H, pts):
    p = np.c_[np.asarray(pts, float), np.ones(len(pts))] @ H.T
    return p[:, :2] / p[:, 2:3]


def focal_estimates(Hs, c):
    """What the screen's own perspective says the focal length is, two ways (None when it
    can't say: a screen seen nearly square-on has its vanishing points too far away)."""
    a1, b1, g1 = Hs[0, 0] - c[0] * Hs[2, 0], Hs[1, 0] - c[1] * Hs[2, 0], Hs[2, 0]
    a2, b2, g2 = Hs[0, 1] - c[0] * Hs[2, 1], Hs[1, 1] - c[1] * Hs[2, 1], Hs[2, 1]
    out = []
    for num, den in ((-(a1 * a2 + b1 * b2), g1 * g2), (a2 * a2 + b2 * b2 - a1 * a1 - b1 * b1, g1 * g1 - g2 * g2)):
        f2 = num / den if abs(den) > 1e-14 else -1
        out.append(float(np.sqrt(f2)) if f2 > 0 else None)
    return out


def camera(quad, aspect, c, f):
    """quad: the display's corners in the picture (tl, tr, br, bl). The screen's own
    coordinates are (u, v) with its width 1 and its height 1/aspect. Returns Hs (screen to
    picture) and `lift`: what one screen-width towards the camera adds to Hs's last column."""
    h = 1 / aspect
    Hs = homography([(0, 0), (1, 0), (1, h), (0, h)], quad)
    K = np.array([[f, 0, c[0]], [0, f, c[1]], [0, 0, 1]], float)
    M = np.linalg.inv(K) @ Hs
    if M[2, 2] < 0: M, Hs = -M, -Hs                       # the screen is in front of the camera
    mu = np.sqrt(np.linalg.norm(M[:, 0]) * np.linalg.norm(M[:, 1]))
    n = np.cross(M[:, 0], M[:, 1]); n /= np.linalg.norm(n)
    t = M[:, 2] / mu
    if n @ t > 0: n = -n                                  # the normal that points at the camera
    return Hs, mu * (K @ n), {"f": f, "normal": n.tolist(), "distance": float(np.linalg.norm(t)), "estimates": focal_estimates(Hs, c)}


def pane_h(Hs, lift, d):
    Hp = Hs.copy(); Hp[:, 2] = Hs[:, 2] + d * lift
    return Hp


def page_to_pane(view_w, pane):
    """A point of the page (CSS px) to its place on the pane's plane (u, v): the piece is
    `scale` times its size on the screen about `anchor`, and moved by `shift`."""
    s = pane.get("scale", 1); ax, ay = pane["anchor"]; sx, sy = pane.get("shift", [0, 0])
    k = s / view_w
    return np.array([[k, 0, ax + sx - s * ax], [0, k, ay + sy - s * ay], [0, 0, 1]], float)


def coeffs(M):
    M = M / M[2, 2]
    return tuple(M.reshape(9)[:8])


def warp(img, M, size, box=None, ss=2, resample=Image.BICUBIC):
    """img seen through M (a point of the result to a point of img), `size` big, or only
    its `box` (x0, y0, x1, y1). Made at `ss` times the size and brought down: smooth edges."""
    x0, y0, x1, y1 = box or (0, 0, size[0], size[1])
    w, h = x1 - x0, y1 - y0
    T = np.array([[1 / ss, 0, x0], [0, 1 / ss, y0], [0, 0, 1]], float)      # the big result's px to the picture's
    big = img.transform((w * ss, h * ss), Image.PERSPECTIVE, coeffs(M @ T), resample)
    return big.resize((w, h), Image.LANCZOS) if ss != 1 else big


def arr(img): return np.asarray(img).astype(np.float32)
def blur(a, r): return arr(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))) if r > 0 else a


def shapes_mask(size, shapes, k, grow=0, aa=2):
    """The rounded boxes (CSS px, times k) as a mask."""
    m = Image.new("L", (int(size[0] * aa), int(size[1] * aa)), 0)
    d = ImageDraw.Draw(m)
    for s in shapes:
        x, y, w, h, r = (s["x"] - grow) * k * aa, (s["y"] - grow) * k * aa, (s["w"] + 2 * grow) * k * aa, (s["h"] + 2 * grow) * k * aa, (s.get("r", 0) + grow) * k * aa
        d.rounded_rectangle([x, y, x + w, y + h], radius=min(r, w / 2, h / 2), fill=255)
    return m.resize((int(size[0]), int(size[1])), Image.LANCZOS) if aa != 1 else m


# ---------------------------------------------------------------- what stands in front
# The things nearer the camera than the laptop (a leaf, a pen): a mask of them, made once
# for a photo, from their color where that tells them apart and from an outline where it
# doesn't. Half the photo's size.
def front(name):
    im = Image.open(os.path.join(PHOTOS, name + ".jpg")).convert("RGB")
    a = arr(im); R, G, B = a[..., 0], a[..., 1], a[..., 2]
    H, W = a.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W]
    if name == "plants":
        # The big leaf across the top left of the screen is green over red and far over blue.
        m = np.clip((G - R * 0.98) / np.maximum(G, 12) * 6, 0, 1) * np.clip(((G - B) / np.maximum(G, 12) - 0.25) * 4, 0, 1)
        m[(xx > 1950) | (yy > 3660) | (yy < 2300)] = 0
        m = blur(m * 255, 5) / 255
        solid = Image.fromarray(((m > 0.3) * 255).astype(np.uint8)).resize((W // 4, H // 4), Image.BILINEAR)
        solid = solid.filter(ImageFilter.MaxFilter(21)).filter(ImageFilter.MinFilter(27))      # its darker patches are leaf too; and a little in from its edge
        m = arr(solid.resize((W, H), Image.BILINEAR).filter(ImageFilter.GaussianBlur(11))) / 255   # the leaf is out of focus: a soft edge
        m = np.clip((m - 0.08) / 0.84, 0, 1)
        # The dark leaf across the bottom left corner: by its outline.
        poly = [(300, 3420), (580, 3520), (900, 3680), (1100, 3820), (1240, 3960), (1340, 4080), (1440, 4190), (1580, 4270), (1740, 4320), (1860, 4420), (2000, 4700), (300, 4700)]
        p = Image.new("L", (W, H), 0); ImageDraw.Draw(p).polygon(poly, fill=255)
        m = np.maximum(m, arr(p.filter(ImageFilter.GaussianBlur(16))) / 255)
    elif name == "book":
        # Pens and the cup in front of a black screen: anything lit, in their corner.
        lum = a.mean(2)
        m = np.clip((lum - 26) / 30, 0, 1)
        m[(xx > 1210) | (yy < 3600) | (yy > 4700)] = 0
        m = blur(m * 255, 2.5) / 255
        m = np.clip((m - 0.2) / 0.6, 0, 1)
    else:
        m = np.zeros((H, W), np.float32)
    out = Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)).resize((W // 2, H // 2), Image.LANCZOS)
    out.save(os.path.join(PHOTOS, name + "-front.png"))
    print(name, "front:", out.size, "covers", round(float(m.mean()) * 100, 1), "%")


# ---------------------------------------------------------------- the page onto the screen
def backdrop(job):
    cx, cy, cw, ch = job["crop"]; W, H = job["out"]; k = W / cw
    full = Image.open(os.path.join(PHOTOS, job["photo"] + ".jpg")).convert("RGB")
    photo = full.crop((cx, cy, cx + cw, cy + ch)).resize((W, H), Image.LANCZOS)
    content = Image.open(job["content"]).convert("RGB")
    vw = job["view"][0]; dsf = content.width / vw
    # The piece that stays on the screen is put out of focus: the one in the room came from it.
    for b in job.get("ghosts", []):
        soft = content.filter(ImageFilter.GaussianBlur(b.get("blur", 5) * dsf))
        mask = shapes_mask(content.size, b["shapes"], dsf, grow=b.get("grow", 6), aa=1).filter(ImageFilter.GaussianBlur(b.get("feather", 5) * dsf))
        content = Image.composite(soft, content, mask)
    sw, sh = content.size
    quad = np.array([[(x - cx) * k, (y - cy) * k] for x, y in (job["quad"][n] for n in ("tl", "tr", "br", "bl"))])
    c = [(full.width / 2 - cx) * k, (full.height / 2 - cy) * k]
    Hs, lift, cam = camera(quad, job["view"][0] / job["view"][1], c, job["f"] * k)
    # A hair past the fitted edges, so nothing of the photo's own screen shows round the page.
    centre = quad.mean(0)
    grown = np.array([p + (p - centre) / np.linalg.norm(p - centre) * job.get("grow", 1.2) * 1.4 for p in quad])
    M = homography(grown, [(0, 0), (sw, 0), (sw, sh), (0, sh)])
    warped = warp(content.convert("RGBA"), M, (W, H))
    alpha = arr(warped)[..., 3:4] / 255
    page = blur(arr(warped.convert("RGB")), job.get("soften", 0.45))
    page *= job.get("brightness", 0.95)
    page *= np.array(job.get("tint", [1, 1, 1]), np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    page += np.clip(1 - (xx / W * 0.9 + yy / H * 1.3), 0, 1)[..., None] * job.get("sheen", 0.05) * 255
    page += job.get("glow", 0)                                 # a lit screen's black is not black
    page += np.random.default_rng(7).normal(0, job.get("grain", 1.2), page.shape[:2])[..., None]
    base = arr(photo)
    if "rim" in job:                                           # the old screen's glow just outside the page
        width, level = job["rim"]
        on = Image.fromarray((alpha[..., 0] > 0.02).astype(np.uint8) * 255)
        ring = arr(on.filter(ImageFilter.MaxFilter(2 * int(width) + 1)).filter(ImageFilter.GaussianBlur(1.2)))[..., None] / 255
        lum = base.mean(2, keepdims=True)
        to = np.where(lum > level, level + (lum - level) * 0.1, lum)
        base = base * (1 - ring) + (lum + (base - lum) * 0.25) * (to / np.maximum(lum, 1)) * ring
    plate = base * (1 - alpha) + np.clip(page, 0, 255) * alpha
    work = job["work"]
    Image.fromarray(np.clip(plate, 0, 255).astype(np.uint8)).save(os.path.join(work, "plate.png"))
    photo.save(os.path.join(work, "photo.png"))
    Image.fromarray((alpha[..., 0] * 255).astype(np.uint8)).save(os.path.join(work, "screen.png"))
    fr = os.path.join(PHOTOS, job["photo"] + "-front.png")
    if os.path.exists(fr):
        f = Image.open(fr).resize(full.size, Image.BILINEAR).crop((cx, cy, cx + cw, cy + ch)).resize((W, H), Image.LANCZOS)
        f.save(os.path.join(work, "front.png"))
    cam.update({"Hs": Hs.tolist(), "lift": lift.tolist(), "quad": quad.tolist(), "out": [W, H], "view": job["view"]})
    json.dump(cam, open(os.path.join(work, "camera.json"), "w"))
    print(json.dumps({"quad": quad.tolist(), "f": cam["f"], "estimates": cam["estimates"], "normal": cam["normal"]}))


def pane_maps(cam, pane):
    """For one pane: the page (CSS px) to the picture, on the pane's plane; the same for
    its back face; and for its shadow on the screen."""
    Hs, lift = np.array(cam["Hs"]), np.array(cam["lift"])
    P = page_to_pane(cam["view"][0], pane)
    d = pane["d"]
    return pane_h(Hs, lift, d) @ P, pane_h(Hs, lift, d - pane.get("thick", 0.008)) @ P, P


# The photo as the pane's plane sees it, laid out as the page: the browser puts the real
# piece of glass over this, so the glass bends what really is behind it.
def rectify(job):
    cam = json.load(open(os.path.join(job["work"], "camera.json")))
    plate = Image.open(os.path.join(job["work"], "plate.png")).convert("RGB")
    front_face, _, _ = pane_maps(cam, job["pane"])
    q = job.get("q", 2)
    vw, vh = cam["view"]
    M = front_face @ np.diag([1 / q, 1 / q, 1])
    out = plate.transform((int(vw * q), int(vh * q)), Image.PERSPECTIVE, coeffs(M), Image.BICUBIC)
    out.save(job["to"])


def compose(job):
    work = job["work"]
    cam = json.load(open(os.path.join(work, "camera.json")))
    W, H = cam["out"]; vw = cam["view"][0]
    plate = arr(Image.open(os.path.join(work, "plate.png")).convert("RGB"))
    photo = arr(Image.open(os.path.join(work, "photo.png")).convert("RGB"))
    screen = arr(Image.open(os.path.join(work, "screen.png")))[..., None] / 255
    Hs = np.array(cam["Hs"])
    light = job.get("light", {})
    tone = job.get("tone", {})
    comp = plate.copy()
    changed = screen[..., 0].copy()
    layers = []
    # The lid: the screen and the bezel round it, which is what a pane's shadow can fall on.
    lid = blur(arr(Image.fromarray((screen[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * int(light.get("lid", 28) * W / 2400) + 1))), 5)[..., None] / 255
    for pane in job["panes"]:
        face_h, back_h, P = pane_maps(cam, pane)
        stage = Image.open(pane["stage"]).convert("RGB")
        dsf = stage.width / vw
        D = np.diag([dsf, dsf, 1.0])                                  # the page's CSS px to the stage picture's px
        matte = shapes_mask(stage.size, pane["shapes"], dsf)
        corners = np.array([[s["x"], s["y"]] for s in pane["shapes"]] + [[s["x"] + s["w"], s["y"] + s["h"]] for s in pane["shapes"]] +
                           [[s["x"] + s["w"], s["y"]] for s in pane["shapes"]] + [[s["x"], s["y"] + s["h"]] for s in pane["shapes"]], float)
        pts = np.r_[apply(face_h, corners), apply(back_h, corners)]
        pad = 140
        box = (int(max(0, pts[:, 0].min() - pad)), int(max(0, pts[:, 1].min() - pad)), int(min(W, pts[:, 0].max() + pad)), int(min(H, pts[:, 1].max() + pad)))
        if box[2] <= box[0] or box[3] <= box[1]: continue
        sl = (slice(box[1], box[3]), slice(box[0], box[2]))
        to_stage = D @ np.linalg.inv(face_h)
        face = arr(warp(stage, to_stage, (W, H), box))
        a_face = arr(warp(matte, to_stage, (W, H), box))[..., None] / 255
        a_back = arr(warp(matte, D @ np.linalg.inv(back_h), (W, H), box))[..., None] / 255

        # Its shadow on the lid: the pane's outline on the screen's own plane, moved along the
        # light and soft with distance, only where there is lid to fall on.
        if light.get("shadow", 0) > 0:
            d = pane["d"]
            lu, lv = light.get("dir", [0.25, 0.45])
            S = np.array([[1, 0, d * lu], [0, 1, d * lv], [0, 0, 1]], float)
            sh = arr(warp(matte, D @ np.linalg.inv(Hs @ S @ P), (W, H), ss=1))
            sh = blur(sh, light.get("soft", 28) * (d / 0.2) * W / 2400)[..., None] / 255
            dark = sh * lid * light["shadow"] * (1 - screen * (1 - light.get("on_screen", 0.6)))
            comp = comp * (1 - dark) + comp * dark * np.array(light.get("tint", [0.16, 0.13, 0.11]), np.float32)

        # The glass's edge, where its back shows beyond its face: brighter where it turns to the light.
        side = np.clip(a_back - a_face, 0, 1)
        if side.max() > 0.01:
            behind = blur(comp[sl], 3)
            edge = behind * tone.get("edge_keep", 0.62) + np.array(tone.get("edge", [255, 255, 255]), np.float32) * tone.get("edge_light", 0.3)
            comp[sl] = comp[sl] * (1 - side) + edge * side

        # The face: the browser's own glass, in the photo's focus, tone and grain.
        face = blur(face, tone.get("blur", 0.5))
        a_soft = blur(a_face[..., 0] * 255, tone.get("blur", 0.5))[..., None] / 255
        face = face * np.array(tone.get("tint", [1, 1, 1]), np.float32) * tone.get("gain", 1) + tone.get("lift", 0)
        yy, xx = np.mgrid[box[1]:box[3], box[0]:box[2]].astype(np.float32)
        ang = np.deg2rad(tone.get("sheen_angle", 35))
        ramp = xx * np.cos(ang) + yy * np.sin(ang)                    # 0 on the side the light comes from, 1 opposite
        inside = a_soft[..., 0] > 0.5
        lo, hi = (ramp[inside].min(), ramp[inside].max()) if inside.any() else (0, 1)
        ramp = (ramp - lo) / max(1, hi - lo)
        face += (np.clip(1 - ramp * 1.6, 0, 1) ** 2)[..., None] * tone.get("sheen", 0.05) * 255
        # A line of light along the rim that faces the light, a darker one opposite.
        gx = np.gradient(a_soft[..., 0], axis=1); gy = np.gradient(a_soft[..., 0], axis=0)
        rim = -(gx * np.cos(ang) + gy * np.sin(ang))
        rimw = tone.get("rim", 0.5)
        face += (np.clip(blur(np.clip(-rim, 0, 1) * 255 * 6, 1.2) / 255, 0, 1) * 255 * rimw)[..., None]
        face -= (np.clip(blur(np.clip(rim, 0, 1) * 255 * 6, 1.2) / 255, 0, 1) * 60 * rimw)[..., None]
        comp[sl] = comp[sl] * (1 - a_soft) + np.clip(face, 0, 255) * a_soft
        changed[sl] = np.maximum(changed[sl], np.maximum(a_back[..., 0], a_soft[..., 0]))
        layers.append((pane["name"], box, np.clip(face, 0, 255), a_soft))

    g = tone.get("grain", 0)
    if g > 0:
        noise = np.random.default_rng(11).normal(0, g, (H, W)).astype(np.float32)
        comp += (blur(noise * 20 + 128, 0.6) - 128)[..., None] / 20 * 1.6 * blur(changed * 255, 2)[..., None] / 255 * (1 - screen)

    # What stands in front of the laptop stays in front: its own color, clear of what the
    # old screen had mixed into its soft edges, over everything that was put in.
    fr = os.path.join(work, "front.png")
    if os.path.exists(fr):
        a = arr(Image.open(fr))[..., None] / 255
        core = (a > 0.9).astype(np.float32)
        den = blur(core[..., 0] * 255, 22)[..., None] / 255
        fore = np.where(den > 0.02, blur(photo * core, 22) / np.maximum(den, 0.02), photo)
        fore = np.where(core > 0, photo, fore)
        w = np.clip(blur(arr(Image.fromarray((changed * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(9))), 4)[..., None] / 255, 0, 1)
        comp = comp * (1 - w) + (fore * a + comp * (1 - a)) * w
    out = Image.fromarray(np.clip(comp, 0, 255).astype(np.uint8))
    out.save(job["final"])
    if job.get("jpg"): out.save(job["jpg"], quality=93)
    for name, box, face, a in layers:                                 # each pane by itself, for retouching
        rgba = np.dstack([face, a[..., 0] * 255]).astype(np.uint8)
        full = Image.new("RGBA", (W, H), (0, 0, 0, 0)); full.paste(Image.fromarray(rgba), (box[0], box[1]))
        full.save(os.path.join(work, f"layer-{name}.png"))
    print("composed", job["final"])


# A grid on the screen's plane and on a pane's, over the picture: their lines must run to
# the same vanishing points.
def grid(job):
    work = job["work"]
    cam = json.load(open(os.path.join(work, "camera.json")))
    im = Image.open(os.path.join(work, "plate.png")).convert("RGB")
    d = ImageDraw.Draw(im)
    Hs, lift = np.array(cam["Hs"]), np.array(cam["lift"])
    h = cam["view"][1] / cam["view"][0]
    for depth, color in ((0, (255, 60, 60)), (job.get("d", 0.2), (60, 220, 255))):
        Hp = pane_h(Hs, lift, depth)
        for i in range(11):
            for a, b in (((i / 10, 0), (i / 10, h)), ((0, i / 10 * h), (1, i / 10 * h))):
                p = apply(Hp, [a, b]); d.line([tuple(p[0]), tuple(p[1])], fill=color, width=2)
    im.save(job["to"])


def test():
    rng = np.random.default_rng(3)
    for trial in range(200):
        f = rng.uniform(1500, 9000); c = np.array([1200.0, 900.0])
        yaw, pitch, roll = rng.uniform(0.25, 0.9) * rng.choice([-1, 1]), rng.uniform(0.1, 0.5) * rng.choice([-1, 1]), rng.uniform(-0.1, 0.1)
        Ry = np.array([[np.cos(yaw), 0, np.sin(yaw)], [0, 1, 0], [-np.sin(yaw), 0, np.cos(yaw)]])
        Rx = np.array([[1, 0, 0], [0, np.cos(pitch), -np.sin(pitch)], [0, np.sin(pitch), np.cos(pitch)]])
        Rz = np.array([[np.cos(roll), -np.sin(roll), 0], [np.sin(roll), np.cos(roll), 0], [0, 0, 1]])
        R = Rz @ Rx @ Ry; t = np.array([rng.uniform(-0.6, 0.2), rng.uniform(-0.4, 0.2), rng.uniform(2.5, 6)])
        K = np.array([[f, 0, c[0]], [0, f, c[1]], [0, 0, 1]])
        aspect = 1.6; hh = 1 / aspect
        def proj(u, v, d=0):
            n = R[:, 2] if R[:, 2] @ t < 0 else -R[:, 2]
            X = K @ (R[:, 0] * u + R[:, 1] * v + t + n * d)
            return X[:2] / X[2]
        quad = [proj(0, 0), proj(1, 0), proj(1, hh), proj(0, hh)]
        Hs, lift, cam = camera(quad, aspect, c, f)
        for est in cam["estimates"]:
            assert est is not None and abs(est - f) / f < 1e-4, ("focal", est, f)
        Hp = pane_h(Hs, lift, 0.2)
        for u, v in ((0.1, 0.1), (0.9, 0.5), (0.5, 0.3)):
            assert np.allclose(apply(Hp, [(u, v)])[0], proj(u, v, 0.2), atol=1e-4), "pane"
            assert np.allclose(apply(Hs, [(u, v)])[0], proj(u, v), atol=1e-6), "screen"
        assert np.linalg.norm(apply(Hp, [(0.5, 0.3)])[0] - c) != 0
    # A pane nearer the camera is bigger in the picture.
    a = np.linalg.norm(apply(Hp, [(0, 0)])[0] - apply(Hp, [(1, 0)])[0]); b = np.linalg.norm(apply(Hs, [(0, 0)])[0] - apply(Hs, [(1, 0)])[0])
    assert a > b
    print("camera, focal length and pane: 200 made-up cameras come back right")


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "test": test()
    elif cmd == "front": front(sys.argv[2])
    else: {"backdrop": backdrop, "rectify": rectify, "compose": compose, "grid": grid}[cmd](json.load(open(sys.argv[2])))

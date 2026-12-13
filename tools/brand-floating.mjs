// Khalwa's glass floating a couple of inches in front of a photographed screen, in the
// photo's own perspective: the real quran.com page on the display, and the extension's real
// glass on a plane parallel to it, a little nearer the camera and a little bigger, bending
// what is behind it. The piece left on the screen is put out of focus. Nothing is generated.
// The 3D is tools/brand-plane.py; the pictures go to brand/floating/.
// Usage: node tools/brand-floating.mjs [photo | scene | photo-scene ...] [--grid]
import fs from "fs"; import path from "path";
import { ROOT, BRAND, WORK, sleep, until, python, heads, changed, ikhlas, serve, unserve, scene } from "./brand-harness.mjs";
const OUT = path.join(BRAND, "floating");
fs.mkdirSync(OUT, { recursive: true });
const PLANE = path.join(ROOT, "tools/brand-plane.py");
const GRID = process.argv.includes("--grid");

// ---- The photos (brand/photos, credits in brand/credits.md).
// quad: the display's corners in the photo, fitted to its edges. f: the lens, in the
// photo's pixels (what the screen's own perspective says, where it can). view: the page's
// window, in the display's shape. crop/out: the part of the photo the picture shows.
// screen: how the page sits in the photo's light. light: where the pane's shadow falls on
// the lid (in screen widths per width of distance) and how dark. tone: the pane in the
// photo's focus, color and grain; sheen_angle points away from the light.
const PHOTOS = {
  plants: {
    quad: { tl: [1130, 3024], tr: [2218, 2850], br: [2449, 3930], bl: [1383, 4229] }, f: 10500, view: [1120, 700], scheme: "light",
    crop: [800, 2450, 2200, 2750], out: [2400, 3000],
    screen: { soften: 0.7, brightness: 0.84, tint: [0.97, 1, 0.955], sheen: 0.03, glow: 3, grain: 2.2, grow: 2.2 },
    light: { dir: [-0.12, 0.3], shadow: 0.4, soft: 26, on_screen: 0.55, lid: 30 },
    tone: { blur: 0.65, grain: 2.4, tint: [0.985, 1, 0.97], gain: 0.95, lift: 2, sheen: 0.045, sheen_angle: 140, rim: 0.4, edge_light: 0.3, edge_keep: 0.66 },
  },
  // The same photo with the page in its dark theme, for one scene, to compare.
  "plants-dark": { file: "plants", scenes: ["session-verse"], scheme: "dark" },
  // The display's edges are measured, not judged by eye: with the screen off, the glass is only
  // two or three levels darker than the bezel, so each edge is the step in brightness averaged
  // along it (top, left, right) and the bright lip under the glass (bottom).
  // A 16:9 laptop seen almost square-on, its screen off: the vanishing points are too far
  // away to say what the lens was, so a portrait lens is assumed (50 mm on full frame).
  book: {
    quad: { tl: [1028, 3237], tr: [3106, 3143], br: [3168, 4320], bl: [1081, 4437] }, f: 8333, view: [1280, 720], scheme: "light",
    crop: [600, 2150, 3000, 3750], out: [2400, 3000],
    screen: { soften: 0.6, brightness: 0.9, tint: [1, 0.995, 0.97], sheen: 0.02, glow: 9, grain: 1.6, grow: 1.6 },
    light: { dir: [0.07, 0.2], shadow: 0.34, soft: 22, on_screen: 0.6, lid: 70 },
    tone: { blur: 0.55, grain: 1.8, tint: [1, 0.995, 0.975], gain: 0.97, lift: 5, sheen: 0.05, sheen_angle: 150, rim: 0.4, edge_light: 0.34, edge_keep: 0.66 },
  },
  // A monitor seen from far to its side, out of focus, its top right corner outside the
  // photo: the corners that can't be seen come from its edges, the middle of its dock and
  // its 16:9 shape, and the lens (about 60 mm) is the one both of those agree on.
  lamp: {
    quad: { tl: [4303, 407], tr: [6530, -337], br: [6367, 2071], bl: [4138, 2176] }, f: 10000, view: [1024, 576], scheme: "dark",
    crop: [1700, 0, 4300, 3225], out: [2800, 2100],
    // The right of this monitor is outside the photo, so the panel is where a user would have dragged it: the left.
    places: { panel: [-680, 30] },
    screen: { soften: 3.3, brightness: 0.8, tint: [1, 0.97, 0.93], sheen: 0.02, glow: 5, grain: 2.6, grow: 2 },
    light: { dir: [0.24, 0.1], shadow: 0.36, soft: 20, on_screen: 0.5, lid: 9 },
    tone: { blur: 0.45, grain: 2.2, tint: [1, 0.97, 0.93], gain: 0.92, lift: 3, sheen: 0.05, sheen_angle: 20, rim: 0.4, edge_light: 0.3, edge_keep: 0.66 },
  },
};

// One picture: the page as it is now goes on the photo's screen (with `panes` out of
// focus on it), then each pane is drawn by the browser over the photo as its own plane
// sees it, and put back into the photo on that plane.
// pane: { name, host, pieces, d (screen widths towards the camera), scale, shift [u, v], anchor [0..1, 0..1] of its box, again() }
async function float(t, photoName, panes) {
  const photo = PHOTOS[photoName], [vw, vh] = photo.view;
  const work = path.join(WORK, t.name);
  fs.mkdirSync(work, { recursive: true });
  const job = (name, body) => { const f = path.join(work, `${name}.json`); fs.writeFileSync(f, JSON.stringify(body)); return f; };
  const shapes = async (p) => {
    const b = await t.box(p.host, p.pieces);
    if (!b) throw new Error(`nothing of ${p.host} (${p.pieces}) is showing`);
    return { box: b, shapes: b.each.map((e) => ({ x: e.l, y: e.t, w: e.w, h: e.h, r: e.radius })) };
  };
  for (const p of panes) Object.assign(p, await shapes(p));
  const content = path.join(work, "content.png");
  await t.page.screenshot({ path: content });
  const said = python(PLANE, "backdrop", job("backdrop", { photo: photo.file || photoName, crop: photo.crop, out: photo.out, quad: photo.quad, f: photo.f, view: photo.view, content, work,
    ghosts: panes.filter((p) => p.ghost !== false).map((p) => ({ shapes: p.shapes, blur: p.ghostBlur ?? 5 })), ...photo.screen }));
  console.log("  ", t.name, "camera:", said.trim());
  if (GRID) python(PLANE, "grid", job("grid", { work, d: panes[0]?.d ?? 0.2, to: path.join(work, "grid.png") }));

  const hosts = [...new Set(panes.map((p) => p.host))];
  const all = ["hifz-focus-dock", "hifz-focus-panel", "hifz-focus-note", "hifz-focus-captions"];
  const list = [];
  for (const p of panes) {
    const b = p.box, ax = p.anchor?.[0] ?? 0.5, ay = p.anchor?.[1] ?? 0.5;
    const pane = { name: p.name, d: p.d ?? 0.2, scale: p.scale ?? 1.2, shift: p.shift ?? [0, 0], thick: p.thick ?? 0.008,
      anchor: [(b.l + (b.r - b.l) * ax) / vw, (b.t + (b.b - b.t) * ay) / vw] };
    const under = path.join(work, `under-${p.name}.png`);
    python(PLANE, "rectify", job(`rectify-${p.name}`, { work, pane, to: under, q: 2 }));
    await t.under(under, [vw, vh]);
    await t.page.evaluate(([show, all]) => {
      // Only what has to change is touched, and as !important: a host that resets itself with
      // `all: initial !important` (the captions) loses its own z-index to a plain setProperty.
      for (const id of all) {
        const el = document.getElementById(id); if (!el) continue;
        const cs = getComputedStyle(el);
        if (id !== show) el.style.setProperty("visibility", "hidden", "important");
        else {
          if (cs.visibility !== "visible") el.style.setProperty("visibility", "visible", "important");
          if (!(+cs.zIndex >= 2147483001)) el.style.setProperty("z-index", "2147483001", "important");
        }
      }
    }, [p.host, all]);
    if (p.again) await p.again();
    await sleep(p.wait ?? 1200);
    const now = await shapes(p);
    const stage = path.join(work, `stage-${p.name}.png`);
    await t.page.screenshot({ path: stage });
    list.push({ ...pane, stage, shapes: now.shapes });
  }
  await t.page.evaluate((all) => { for (const id of all) document.getElementById(id)?.style.removeProperty("visibility"); document.getElementById("khalwa-backdrop")?.remove(); }, all);
  const final = path.join(OUT, `${t.name}.png`);
  python(PLANE, "compose", job("compose", { work, panes: list, light: photo.light, tone: photo.tone, final, jpg: final.replace(/\.png$/, ".jpg") }));
  console.log(t.name, "->", path.relative(ROOT, final));
}

// Where each piece floats, for each photo: d is how far in front of the screen (in screen
// widths: 0.2 is about 6 cm on a 13-inch laptop), scale its size against the one on the
// screen, shift how far it is moved across the screen's plane (in screen widths).
const PLACE = {
  plants: {
    card: { d: 0.2, scale: 1.22, shift: [0.03, -0.05] },
    bar: { d: 0.17, scale: 1.2, shift: [0, 0.01] },
    panel: { d: 0.2, scale: 1.16, shift: [0.05, -0.03] },
    strip: { d: 0.2, scale: 1.14, shift: [0.02, 0.02] },
  },
  book: {
    card: { d: 0.2, scale: 1.2, shift: [0.03, -0.04] },
    bar: { d: 0.17, scale: 1.18, shift: [0, 0.01] },
    panel: { d: 0.2, scale: 1.14, shift: [0.04, -0.02] },
    strip: { d: 0.2, scale: 1.14, shift: [0, 0.02] },
  },
  lamp: {
    // (A monitor is twice a laptop's width: 0.12 of it is the same couple of inches.)
    // The glass is in focus (the monitor behind it is not) and a third bigger, so it can be read.
    card: { d: 0.12, scale: 1.24, shift: [-0.14, -0.01] },
    bar: { d: 0.1, scale: 1.3, shift: [-0.05, 0] },
    panel: { d: 0.12, scale: 1.3, shift: [0.02, 0] },
    strip: { d: 0.12, scale: 1.22, shift: [-0.05, 0.02] },
  },
};
PLACE["plants-dark"] = PLACE.plants;
for (const [k, v] of Object.entries(PHOTOS)) if (v.file) PHOTOS[k] = { ...PHOTOS[v.file], ...v, screen: { ...PHOTOS[v.file].screen, brightness: 0.8 } };
const place = (photo, name, more = {}) => ({ name, ...PLACE[photo][name], ...more });

await serve();
const WANT = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const only = (name) => Object.keys(PHOTOS).filter((photo) => !PHOTOS[photo].scenes || PHOTOS[photo].scenes.includes(name)).map((photo) => [photo, `${photo}-${name}`, PHOTOS[photo]]);
const opts = (P, more = {}) => ({ viewport: P.view, dsf: 3, scheme: P.scheme, out: OUT, ...more });

// quran.com's two layouts: Verse by Verse (each ayah with its translation) is how it opens;
// Reading is the mushaf's own lines.
async function layout(t, kind, word) {
  if (kind !== "mushaf") return;
  await t.page.getByRole("tab", { name: "Reading" }).first().click();
  await t.page.waitForURL(/readingMode/, { timeout: 15000 }).catch(() => {});
  await t.page.waitForSelector(`[data-word-location="${word}"]`, { timeout: 25000 });
  await t.page.evaluate(() => document.fonts.ready);
  await sleep(2500);
}
const MARKS = /^[ؕ-ؚۖ-ۭ࣓-ࣿ]+$/;
const mulk = (await (await fetch("https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=67")).json()).verses;
const words = {};
for (const v of mulk) words[v.verse_key] = v.text_uthmani.trim().split(/\s+/).filter((w) => w && !MARKS.test(w)).length;

for (const kind of ["verse", "mushaf"]) {
  // ---- A session: the panel and the bar.
  for (const [photo, name, P] of only(`session-${kind}`)) {
    await scene(name, {}, { plan: { chapter: 67, memorized: 12, goal: 30 }, sprint: { chapter: 67, from: 13, to: 15, done: 12, startedAt: Date.now() }, progress: { 67: 12 }, blocklist: [], places: P.places || {} }, async (t) => {
      await t.quran("https://quran.com/67?startingVerse=11", "67:11:1");
      await layout(t, kind, "67:13:1");
      await t.page.waitForSelector('[data-word-location="67:13:1"]', { timeout: 20000 });
      await sleep(2000);
      await t.bring("67:13:1", kind === "mushaf" ? 250 : 230);
      await t.page.mouse.move(420, 300);
      await t.page.mouse.wheel(0, 60);                             // scrolling down puts quran.com's own bars away
      await sleep(2000);
      await t.panel();
      await sleep(1800);
      await float(t, photo, [
        place(photo, "panel", { host: "hifz-focus-panel", pieces: ".view > .tile, .view > .p-body > .card" }),
        place(photo, "bar", { host: "hifz-focus-dock", pieces: ".dock" }),
      ]);
    }, opts(P));
  }

  // ---- Reciting from memory, midway: the page hidden, what has been recited clear again.
  for (const [photo, name, P] of only(`reciting-${kind}`)) {
    await scene(name, { words, pushed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((a) => [67, a]), gap: 30 }, { plan: { chapter: 67, memorized: 0, goal: 30 } }, async (t) => {
      await t.quran("https://quran.com/67", "67:1:1");
      await layout(t, kind, "67:1:1");
      await t.bring("67:1:1", kind === "mushaf" ? 150 : 190);
      await t.dock.locator('.dock [data-act="test"]').click();
      await sleep(1200);
      await t.dock.locator('.dock [data-act="recite"]').click();
      await until(async () => (await t.blur(kind === "mushaf" ? "67:3:4" : "67:2:3")) === "none", 90000);
      await float(t, photo, [place(photo, "bar", { host: "hifz-focus-dock", pieces: ".dock", wait: 300 })]);
    }, opts(P));
  }

  // ---- A word that was heard differently, and the card that says how.
  for (const [photo, name, P] of only(`heard-${kind}`)) {
    await scene(name, ikhlas, { plan: { chapter: 112, memorized: 0, goal: 4 } }, async (t) => {
      await t.quran("https://quran.com/112", "112:1:1");
      await layout(t, kind, "112:1:1");
      await t.dock.locator('.dock [data-act="test"]').click();
      const bridge = await t.bridge();
      await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });
      await bridge.evaluate((h) => (window.__stub.finishHeads = [h]), heads(changed));
      await t.dock.locator('.dock [data-act="recite"]').click();
      await until(async () => (await t.blur("112:1:3")) === "none");
      await until(async () => ((await t.store("marks")) || {})[112]);
      await t.dock.locator('.dock [data-act="recite"]').click();
      await sleep(1500);
      await t.bring("112:1:1", kind === "mushaf" ? 330 : 190);
      const hover = async () => { await t.page.mouse.move(300, 420); await sleep(300); await t.page.hover('[data-word-location="112:1:2"]'); await sleep(3500); };
      await hover();
      await float(t, photo, [
        place(photo, "card", { host: "hifz-focus-note", pieces: ".n", again: hover }),
        place(photo, "bar", { host: "hifz-focus-dock", pieces: ".dock" }),
      ]);
    }, opts(P));
  }
}

// ---- Captions over a recitation playing on YouTube. The page is the real one; the frame
// of the video is covered by a photo of ours (Nasir al-Mulk Mosque, CC0), so that nobody's
// face or artwork is in the picture, and what is "heard" is the stand-in model's Al-Mulk.
const VIDEO = "https://www.youtube.com/watch?v=ifGIMi82aFE";
const STILL = fs.readFileSync(path.join(ROOT, "previews/website/d-ring-then-page/photos/nasir.jpg")).toString("base64");
for (const [photo, name, P] of only("captions")) {
  await scene(name, { words, pushed: [[67, 1], [67, 2], [67, 3]] }, { captions: true }, async (t) => {
    await t.page.goto(VIDEO, { waitUntil: "domcontentloaded", timeout: 40000 });
    await t.page.waitForSelector("#movie_player video", { timeout: 30000 });
    // Any advertisement first is waited out (skipped where it can be).
    await until(async () => {
      await t.page.evaluate(() => document.querySelector(".ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button")?.click());
      return t.page.evaluate(() => { const p = document.getElementById("movie_player"), v = p.querySelector("video"); return !p.classList.contains("ad-showing") && v.readyState >= 2 && v.currentTime > 0.5; });
    }, 150000);
    await t.page.evaluate(() => { const w = document.querySelector("ytd-watch-flexy"); if (w && !w.hasAttribute("theater") && !w.hasAttribute("full-bleed-player")) document.querySelector(".ytp-size-button")?.click(); });
    await sleep(2500);
    await t.page.evaluate((b64) => {
      const cover = document.createElement("div");
      cover.id = "khalwa-still";
      // Over the video (z-index 10 in the player) and under the player's own controls (25 and up).
      cover.style.cssText = `position:absolute;inset:0;z-index:11;pointer-events:none;background:#000 url(data:image/jpeg;base64,${b64}) 50% 62%/cover;`;
      document.getElementById("movie_player").appendChild(cover);
      const css = document.createElement("style");
      // Out of the picture: YouTube's own pop-ups and advertisements, the other videos it
      // recommends (their thumbnails are other people's faces and artwork) and the channel's picture.
      css.textContent = `.ytp-ce-element, .ytp-cards-teaser, .ytp-paid-content-overlay, .iv-branding, .ytp-suggested-action, .ytp-unmute, .video-ads, .ytp-ad-module,
        tp-yt-paper-dialog, ytd-popup-container, #masthead-ad, #player-ads, ytd-engagement-panel-section-list-renderer { display: none !important; }
        #secondary, #owner #avatar, ytd-video-owner-renderer #avatar { visibility: hidden !important; }`;
      document.head.appendChild(css);
      const v = document.querySelector("#movie_player video"); if (v.paused) v.play();
    }, STILL);
    const now = () => t.page.evaluate(() => {
      const s = document.getElementById("hifz-focus-captions")?.shadowRoot.querySelector(".strip.in");
      return s && /67:[12]/.test(s.querySelector(".where")?.textContent || "") && [...s.querySelectorAll(".w")].findIndex((w) => w.classList.contains("now"));
    });
    await until(async () => (await now()) >= 3, 90000);
    await t.page.mouse.move(8, 400);
    await float(t, photo, [place(photo, "strip", { host: "hifz-focus-captions", pieces: ".strip", wait: 200 })]);
  }, opts(P));
}

unserve();

// Brand pictures (LinkedIn and the like): a real photo of a laptop on a desk, the real page
// on its screen, and Khalwa's real glass lifted out in front of it. Nothing is drawn by
// hand or generated: the page is a screenshot of quran.com (or of the website) with the
// extension running, placed on the photo's display by tools/brand-backdrop.py, and the
// glass in front is the extension's own, laid over that picture, so it bends the desk.
// Usage: node tools/brand-pictures.mjs [session] [heard] [site]
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT = path.join(ROOT, "hifz-focus"), BRIDGE = path.join(ROOT, "bridge"), LISTEN = path.join(ROOT, "tests/listen");
const BRAND = path.join(ROOT, "brand"), OUT = path.join(BRAND, "linkedin"), WORK = path.join(BRAND, ".work");
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(WORK, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await fn().catch(() => null);
    if (got) return got;
    await sleep(150);
  }
  throw new Error("waited too long for " + fn);
}
const want = process.argv.slice(2);
const wanted = (name) => !want.length || want.includes(name);

// ---- The photos (brand/photos, credits in brand/credits.md). `quad` is the display's four
// corners in the photo, `crop` the part of the photo the picture shows, `out` its size.
const PHOTOS = {
  "light-wood": { quad: { tl: [1188, 703], tr: [2392, 696], br: [2403, 1428], bl: [1182, 1432] }, soften: 0.5, brightness: 0.93, tint: [1, 0.985, 0.955], sheen: 0.04 },
  "wooden-table": { quad: { tl: [419.41, 790.88], tr: [1562.38, 701.91], br: [1802.94, 1482.17], bl: [666.01, 1706.59] }, strip: 32 / 800, soften: 0.55, brightness: 0.97, sheen: 0.05 },
  "sun-streaks": { quad: { tl: [1521.71, 913.68], tr: [2548.75, 905.92], br: [2558.46, 1549.16], bl: [1524.03, 1556.14] }, soften: 0.8, brightness: 0.9, tint: [1, 0.97, 0.93], sheen: 0.03, grain: 2.2,
    grow: 3.4, rim: [7, 13], dim: [[1826, 1652, 2318, 1716, 38]] },   // the photo's own bright page showed round the edge and in the trackpad
};

// The page on the screen, into the photo. Returns where the screen ended up in the picture.
function backdrop(name, photo, crop, out, content) {
  const scene = { photo: path.join(BRAND, "photos", `${photo}.jpg`), crop, out, ...PHOTOS[photo] };
  const file = path.join(WORK, `${name}-scene.json`), png = path.join(WORK, `${name}-backdrop.png`);
  fs.writeFileSync(file, JSON.stringify(scene));
  const said = execFileSync("python3", ["-I", path.join(ROOT, "tools/brand-backdrop.py"), file, content, png]).toString();
  return { png, ...JSON.parse(said.trim().split("\n").pop()) };
}

// ---- What the stand-in model hears (as in tools/store-pictures.mjs)
const VECTORS = path.join(LISTEN, "fixtures/engine-vectors");
const file = JSON.parse(fs.readFileSync(path.join(VECTORS, "index.json"), "utf8")).files.find((f) => f.version === "4.0.0");
const vectors = JSON.parse(fs.readFileSync(path.join(VECTORS, `${file.calibration_sha256}.json`), "utf8"));
const context = vectors.model.default_context;
const caseOf = (clip, kind) => vectors.cases.find((c) => c.clip === clip && c.kind === kind && c.context === context && c.heads);
const heads = (c) => Object.fromEntries(Object.entries(c.heads).map(([name, h]) => [name, { frames: h.frames, classes: h.classes, b64: h.float32le_base64 }]));
const changed = caseOf("Husary_112001_vsub2", "planted"), clean = caseOf("Husary_112001", "clean"), second = caseOf("Abdul_112002", "clean");

const PORT = 8794;
let stub = {};
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  const dir = url.startsWith("/site/") ? path.join(ROOT, "website") : BRIDGE;
  const rel = url.startsWith("/site/") ? url.slice(6) : url;
  const f = path.join(dir, rel === "/" || rel === "" ? "index.html" : rel);
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end("no");
  const type = { ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".html": "text/html" }[path.extname(f)] || "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

// A browser of its own for every picture, with the extension in it.
async function scene(name, hears, state, run, { scheme = "light", viewport = [1280, 800] } = {}) {
  if (!wanted(name)) return;
  stub = hears;
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "khalwa-brand-")), {
    channel: "chromium", headless: true, viewport: { width: viewport[0], height: viewport[1] }, deviceScaleFactor: 2, permissions: ["microphone"], colorScheme: scheme,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}`,
      "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await worker.evaluate((s) => chrome.storage.local.set(s), { captionsAsked: true, ...state });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const HOSTS = ["hifz-focus-dock", "hifz-focus-panel", "hifz-focus-note"];
  const t = {
    page, worker, dock: page.locator("#hifz-focus-dock"),
    store: (k) => worker.evaluate((k) => chrome.storage.local.get(k).then((s) => s[k]), k),
    bridge: () => until(async () => ctx.pages().find((p) => p.url().startsWith("http://localhost"))),
    blur: (at) => page.evaluate((at) => getComputedStyle(document.querySelector(`[data-word-location="${at}"]`)).filter, at),
    async quran(url, word) {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 40000 });
      await page.waitForSelector(`[data-word-location="${word}"]`, { timeout: 25000 });
      await page.addStyleTag({ content: '[class*="floatingReaderPrompt"]{display:none!important}' }); // quran.com's newsletter box
      await page.evaluate(() => document.fonts.ready);
      await sleep(3000);
    },
    async bring(word, y) {
      await page.evaluate(([at, y]) => scrollTo({ top: document.querySelector(`[data-word-location="${at}"]`).getBoundingClientRect().top + scrollY - y }), [word, y]);
      await sleep(1500);
    },
    panel: () => worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: "https://quran.com/*" });
      return chrome.tabs.sendMessage(tab.id, { type: "hf-panel" });
    }),
    // The page alone, as the laptop shows it: Khalwa's floating glass is left out, since
    // that is what comes out of the screen.
    async screen(keep = []) {
      const hide = HOSTS.filter((h) => !keep.includes(h));
      await page.evaluate((ids) => ids.forEach((id) => document.getElementById(id)?.style.setProperty("visibility", "hidden")), hide);
      await sleep(300);
      const png = path.join(WORK, `${name}-screen.png`);
      await page.screenshot({ path: png });
      await page.evaluate((ids) => ids.forEach((id) => document.getElementById(id)?.style.removeProperty("visibility")), hide);
      return png;
    },
    // The picture: the photo fills the window, under Khalwa's glass.
    async stage(back, [W, H]) {
      await page.setViewportSize({ width: W, height: H });
      await sleep(1200);
      // Drawn on a canvas from the file's own bytes, so the site's rules about where
      // pictures may come from don't matter.
      const b64 = fs.readFileSync(back.png).toString("base64");
      await page.evaluate(async ([W, H, b64]) => {
        const b = document.createElement("div");
        b.id = "khalwa-backdrop";
        b.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;z-index:2147482000;background:#000;pointer-events:none;`;
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const c = document.createElement("canvas");
        c.width = bitmap.width; c.height = bitmap.height;
        c.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
        c.getContext("2d").drawImage(bitmap, 0, 0);
        b.appendChild(c);
        document.documentElement.appendChild(b);
      }, [W, H, b64]);
      await sleep(600);
    },
    // Lifts one of Khalwa's floating pieces out of the screen: `scale` times its size on the
    // page, with the point (ax, ay) of its box (0 to 1) put at (x, y) of the picture.
    async lift(id, pieces, { scale, x, y, ax = 0.5, ay = 0.5, shadow = 1 }) {
      const box = () => page.evaluate(([id, pieces]) => {
        const root = document.getElementById(id).shadowRoot;
        const shown = [...root.querySelectorAll(pieces)].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 4 && b.height > 4 && +getComputedStyle(el).opacity > 0.5; });
        const r = shown.map((el) => el.getBoundingClientRect());
        if (!r.length) return null;
        return { l: Math.min(...r.map((b) => b.left)), t: Math.min(...r.map((b) => b.top)), r: Math.max(...r.map((b) => b.right)), b: Math.max(...r.map((b) => b.bottom)),
          each: shown.map((el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 }; }) };
      }, [id, pieces]);
      const set = (tx, ty) => page.evaluate(([id, s, tx, ty]) => {
        document.getElementById(id).style.cssText = `position:fixed;left:0;top:0;width:100vw;height:100vh;transform-origin:0 0;transform:translate(${tx}px,${ty}px) scale(${s});z-index:2147483001;`;
      }, [id, scale, tx, ty]);
      await set(0, 0);
      await sleep(400);
      const b = await box();
      if (!b) { console.log("   nothing of", id, "is showing"); return null; }
      await set(x - (b.l + (b.r - b.l) * ax), y - (b.t + (b.b - b.t) * ay));
      await sleep(500);
      const now = await box();
      // What it throws on the desk behind it: a soft shadow below, as a thing in the room has.
      await page.evaluate(([each, s, k]) => {
        const back = document.getElementById("khalwa-backdrop");
        for (const p of each) {
          const sh = document.createElement("div");
          sh.style.cssText = `position:absolute;left:${p.l}px;top:${p.t}px;width:${p.w}px;height:${p.h}px;border-radius:${p.radius * s}px;` +
            `box-shadow:0 ${46 * s * k}px ${90 * s}px rgba(20,12,4,${0.3 * k}), 0 ${14 * s * k}px ${28 * s}px rgba(20,12,4,${0.2 * k});`;
          back.appendChild(sh);
        }
      }, [now.each, scale, shadow]);
      return now;
    },
    async shot() {
      await sleep(900);
      const raw = path.join(WORK, `${name}-raw.png`), png = path.join(OUT, `khalwa-${name}.png`);
      await page.screenshot({ path: raw });
      // Taken at twice the size and halved: smooth rims and text.
      execFileSync("python3", ["-I", "-c", "import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]).convert('RGB')\nim.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(sys.argv[2])", raw, png]);
      console.log(name, "->", path.relative(ROOT, png));
    },
  };
  await run(t).catch((e) => console.log("NOT TAKEN", name, e.message.slice(0, 400)));
  await ctx.close();
}

// 1. A session, on quran.com's Reading page in its sepia theme; the panel and the bar come out.
await scene("session", {}, { plan: { chapter: 67, memorized: 12, goal: 30 }, sprint: { chapter: 67, from: 13, to: 15, done: 12, startedAt: Date.now() }, progress: { 67: 12 }, blocklist: [] }, async (t) => {
  await t.quran("https://quran.com/67?startingVerse=11", "67:11:1");
  await t.page.evaluate(() => document.body.setAttribute("data-theme", "sepia"));
  await t.page.waitForSelector('[data-word-location="67:13:1"]', { timeout: 20000 });
  await sleep(2500);
  await t.bring("67:13:1", 330);
  await t.page.mouse.move(520, 300);
  await t.page.mouse.wheel(0, 60);                             // scrolling down puts quran.com's own bars away
  await sleep(2000);
  await t.panel();
  await sleep(1500);
  const content = await t.screen();
  const out = [2400, 1800];
  const back = backdrop("session", "light-wood", [660, 290, 2280, 1710], out, content);
  await t.stage(back, out);
  const [l, top, r, b] = back.screen, sw = r - l, sh = b - top, s = (sw / 1280) * 1.5;
  await t.lift("hifz-focus-panel", ".view > .tile, .view > .p-body > .card", { scale: s, x: r + sw * 0.165, y: top - sh * 0.3, ax: 1, ay: 0 });
  await t.lift("hifz-focus-dock", ".dock", { scale: s, x: l + sw * 0.5, y: b + sh * 0.012, ax: 0.5, ay: 1 });
  await t.shot();
}, { viewport: [1040, 650] });

// 2. Reciting from memory: a word that was heard differently, and the card that says how.
const ikhlas = { words: {}, pushed: [[112, 1]], once: true, gap: 30, context, units: { "112:1": clean.input.units, "112:2": second.input.units },
  names: JSON.parse(fs.readFileSync(path.join(LISTEN, "fixtures/reference.json"), "utf8")).tokens.names, calibration: { json: vectors.calibration, sha256: file.calibration_sha256 } };
await scene("heard", ikhlas, { plan: { chapter: 112, memorized: 0, goal: 4 } }, async (t) => {
  await t.quran("https://quran.com/112", "112:1:1");
  await t.dock.locator('.dock [data-act="test"]').click();
  const bridge = await t.bridge();
  await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });
  await bridge.evaluate((h) => (window.__stub.finishHeads = [h]), heads(changed));
  await t.dock.locator('.dock [data-act="recite"]').click();
  await until(async () => (await t.blur("112:1:3")) === "none");
  await until(async () => ((await t.store("marks")) || {})[112]);
  await t.dock.locator('.dock [data-act="recite"]').click();
  await sleep(1500);
  await t.bring("112:1:1", 190);
  await t.page.hover('[data-word-location="112:1:2"]');
  await sleep(4000);
  const content = await t.screen();
  const out = [2400, 1920];
  const back = backdrop("heard", "wooden-table", [130, 350, 2400, 1920], out, content);
  await t.stage(back, out);
  await t.page.hover('[data-word-location="112:1:2"]').catch(() => {});
  await sleep(3500);
  const [tl, tr, br, bl] = back.quad, top = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), s = (top / 1120) * 1.3;
  await t.lift("hifz-focus-note", ".n, .l, .g", { scale: s, x: tr[0] - top * 0.035, y: tr[1] - top * 0.215, ax: 0, ay: 0 });
  await t.lift("hifz-focus-dock", ".dock", { scale: s, x: (bl[0] + br[0]) / 2 - top * 0.03, y: (bl[1] + br[1]) / 2 - top * 0.05, ax: 0.5, ay: 1 });
  await t.shot();
}, { viewport: [1120, 700] });

// 3. The website's opening on the screen, and its glass orb with the headline out in the room.
if (wanted("site")) {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "khalwa-brand-")), {
    channel: "chromium", headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark" });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/site/`);
  await page.evaluate(() => document.fonts.ready);
  await sleep(6000);                                            // the ring and the dots arrive
  // On the screen: the page with the orb gone from its ring.
  await page.addStyleTag({ content: ".bubble { visibility: hidden !important; }" }).then((h) => (page.__hide = h));
  await sleep(400);
  const content = path.join(WORK, "site-screen.png");
  await page.screenshot({ path: content });
  const out = [2400, 1600];
  const back = backdrop("site", "sun-streaks", [838, 521, 2400, 1600], out, content);
  const [l, top, r, b] = back.screen;
  // In the room: the same page with only the orb left, over the photo.
  await page.setViewportSize({ width: out[0], height: out[1] });
  await sleep(1500);
  const d = 400, cx = r + 70, cy = top + 20;                    // the orb's size and middle in the picture
  await page.evaluate(async ([W, H, b64, d, cx, cy]) => {
    const stage = document.querySelector(".stage"), bubble = document.querySelector(".bubble");
    const css = document.createElement("style");
    css.textContent = `html, .stage { background: #000 !important; } .dots, .stage header, .line, .point, .tip, .says, .get { visibility: hidden !important; }
      .bubble { visibility: visible !important; animation: none !important; }`;
    document.head.appendChild(css);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const c = document.createElement("canvas");
    c.width = bitmap.width; c.height = bitmap.height;
    c.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;z-index:-1`;
    c.getContext("2d").drawImage(bitmap, 0, 0);
    stage.appendChild(c);
    const box = bubble.getBoundingClientRect(), k = d / box.width;
    bubble.style.setProperty("transform-origin", "50% 50%", "important");
    bubble.style.setProperty("transform", `translate(${cx - (box.left + box.width / 2)}px, ${cy - (box.top + box.height / 2)}px) scale(${k})`, "important");
    const sh = document.createElement("div");
    sh.style.cssText = `position:absolute;left:${cx - d / 2}px;top:${cy - d / 2}px;width:${d}px;height:${d}px;border-radius:50%;z-index:-1;` +
      `box-shadow:0 ${50 * k}px ${100 * k}px rgba(10,6,2,.42), 0 ${14 * k}px ${30 * k}px rgba(10,6,2,.3);`;
    stage.appendChild(sh);
  }, [out[0], out[1], fs.readFileSync(back.png).toString("base64"), d, cx, cy]);
  await sleep(1500);
  const raw = path.join(WORK, "site-raw.png"), png = path.join(OUT, "khalwa-site.png");
  await page.screenshot({ path: raw });
  execFileSync("python3", ["-I", "-c", "import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]).convert('RGB')\nim.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(sys.argv[2])", raw, png]);
  console.log("site ->", path.relative(ROOT, png));
  await ctx.close();
}

server.close();

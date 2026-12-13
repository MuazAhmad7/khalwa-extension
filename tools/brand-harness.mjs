// What the brand-picture tools share: a browser with the real extension in it, the live
// quran.com, the stand-in listening model that "hears" what it is told, and the helpers
// that bring a page to a moment worth a picture. Used by tools/brand-pictures.mjs (glass
// laid flat over a photo) and tools/brand-floating.mjs (glass in the photo's perspective).
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
export const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const EXT = path.join(ROOT, "hifz-focus"), BRIDGE = path.join(ROOT, "bridge"), LISTEN = path.join(ROOT, "tests/listen");
export const BRAND = path.join(ROOT, "brand"), WORK = path.join(BRAND, ".work");
fs.mkdirSync(WORK, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await fn().catch(() => null);
    if (got) return got;
    await sleep(150);
  }
  throw new Error("waited too long for " + fn);
}
export const python = (...args) => execFileSync("python3", ["-I", ...args]).toString();
// Taken at twice the size and halved: smooth rims and text.
export const halve = (raw, png) => python("-c", "import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]).convert('RGB')\nim.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(sys.argv[2])", raw, png);

// ---- What the stand-in model hears (as in tools/store-pictures.mjs)
const VECTORS = path.join(LISTEN, "fixtures/engine-vectors");
const file = JSON.parse(fs.readFileSync(path.join(VECTORS, "index.json"), "utf8")).files.find((f) => f.version === "4.0.0");
export const vectors = JSON.parse(fs.readFileSync(path.join(VECTORS, `${file.calibration_sha256}.json`), "utf8"));
export const context = vectors.model.default_context;
export const caseOf = (clip, kind) => vectors.cases.find((c) => c.clip === clip && c.kind === kind && c.context === context && c.heads);
export const heads = (c) => Object.fromEntries(Object.entries(c.heads).map(([name, h]) => [name, { frames: h.frames, classes: h.classes, b64: h.float32le_base64 }]));
export const changed = caseOf("Husary_112001_vsub2", "planted"), clean = caseOf("Husary_112001", "clean"), second = caseOf("Abdul_112002", "clean");
// Al-Ikhlas recited from memory, with one word heard differently.
export const ikhlas = { words: {}, pushed: [[112, 1]], once: true, gap: 30, context, units: { "112:1": clean.input.units, "112:2": second.input.units },
  names: JSON.parse(fs.readFileSync(path.join(LISTEN, "fixtures/reference.json"), "utf8")).tokens.names, calibration: { json: vectors.calibration, sha256: file.calibration_sha256 } };

// ---- The listening page, the website and anything in `extra` (url -> [type, bytes]), on localhost
export const PORT = 8794;
let stub = {};
export const extra = {};
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (extra[url]) return res.writeHead(200, { "content-type": extra[url][0], "cache-control": "no-store", "accept-ranges": "bytes" }).end(extra[url][1]);
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  const dir = url.startsWith("/site/") ? path.join(ROOT, "website") : BRIDGE;
  const rel = url.startsWith("/site/") ? url.slice(6) : url;
  const f = path.join(dir, rel === "/" || rel === "" ? "index.html" : rel);
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end("no");
  const type = { ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".html": "text/html" }[path.extname(f)] || "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(fs.readFileSync(f));
});
export const serve = () => new Promise((r) => server.listen(PORT, "127.0.0.1", r));
export const unserve = () => server.close();

const want = process.argv.slice(2).filter((a) => !a.startsWith("--"));
export const wanted = (name) => !want.length || want.includes(name) || want.some((w) => name.startsWith(w + "-") || name.endsWith("-" + w));

// A browser of its own for every picture, with the extension in it. `out` is the folder
// the picture goes to (for `shot`), `hosts` extra names the local pages go by.
export async function scene(name, hears, state, run, { scheme = "light", viewport = [1280, 800], dsf = 2, out = path.join(BRAND, "linkedin"), hosts = [] } = {}) {
  if (!wanted(name)) return;
  stub = hears;
  fs.mkdirSync(out, { recursive: true });
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "khalwa-brand-")), {
    channel: "chromium", headless: true, viewport: { width: viewport[0], height: viewport[1] }, deviceScaleFactor: dsf, permissions: ["microphone"], colorScheme: scheme,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=${["localhost", ...hosts].map((h) => `MAP ${h} 127.0.0.1:${PORT}`).join(", ")}`,
      "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await worker.evaluate((s) => chrome.storage.local.set(s), { captionsAsked: true, ...state });
  const page = await ctx.newPage();
  const HOSTS = ["hifz-focus-dock", "hifz-focus-panel", "hifz-focus-note"];
  const t = {
    name, ctx, page, worker, dock: page.locator("#hifz-focus-dock"),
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
    // A picture laid under Khalwa's glass, over the page: drawn on a canvas from the file's
    // own bytes, so the site's rules about where pictures may come from don't matter.
    async under(png, [W, H]) {
      const b64 = fs.readFileSync(png).toString("base64");
      await page.evaluate(async ([W, H, b64]) => {
        document.getElementById("khalwa-backdrop")?.remove();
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
    // The picture: the photo fills the window, under Khalwa's glass.
    async stage(back, [W, H]) {
      await page.setViewportSize({ width: W, height: H });
      await sleep(1200);
      await t.under(back.png, [W, H]);
    },
    // The boxes of what is showing of one of Khalwa's floating pieces (CSS px, with corner radius).
    box: (id, pieces) => page.evaluate(([id, pieces]) => {
      const root = document.getElementById(id)?.shadowRoot;
      if (!root) return null;
      const shown = [...root.querySelectorAll(pieces)].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 4 && b.height > 4 && +getComputedStyle(el).opacity > 0.5 && getComputedStyle(el).visibility !== "hidden"; });
      const r = shown.map((el) => el.getBoundingClientRect());
      if (!r.length) return null;
      return { l: Math.min(...r.map((b) => b.left)), t: Math.min(...r.map((b) => b.top)), r: Math.max(...r.map((b) => b.right)), b: Math.max(...r.map((b) => b.bottom)),
        each: shown.map((el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height, radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 }; }) };
    }, [id, pieces]),
    // Lifts one of Khalwa's floating pieces out of the screen: `scale` times its size on the
    // page, with the point (ax, ay) of its box (0 to 1) put at (x, y) of the picture.
    async lift(id, pieces, { scale, x, y, ax = 0.5, ay = 0.5, shadow = 1 }) {
      const set = (tx, ty) => page.evaluate(([id, s, tx, ty]) => {
        document.getElementById(id).style.cssText = `position:fixed;left:0;top:0;width:100vw;height:100vh;transform-origin:0 0;transform:translate(${tx}px,${ty}px) scale(${s});z-index:2147483001;`;
      }, [id, scale, tx, ty]);
      await set(0, 0);
      await sleep(400);
      const b = await t.box(id, pieces);
      if (!b) { console.log("   nothing of", id, "is showing"); return null; }
      await set(x - (b.l + (b.r - b.l) * ax), y - (b.t + (b.b - b.t) * ay));
      await sleep(500);
      const now = await t.box(id, pieces);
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
      const raw = path.join(WORK, `${name}-raw.png`), png = path.join(out, `khalwa-${name}.png`);
      await page.screenshot({ path: raw });
      halve(raw, png);
      console.log(name, "->", path.relative(ROOT, png));
    },
  };
  await run(t).catch((e) => console.log("NOT TAKEN", name, e.message.slice(0, 400)));
  await ctx.close();
}

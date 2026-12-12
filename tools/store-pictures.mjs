// The Chrome Web Store's pictures, taken from the real extension: five screenshots (1280 x 800)
// and the two promotional images (440 x 280 and 1400 x 560), into store/.
// The session and the marks are on the live quran.com. Listening is a stand-in model that
// "recites" what it is told; the marked word comes from Quran Lab's own published readings.
// Usage: node tools/store-pictures.mjs
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT = path.join(ROOT, "hifz-focus"), BRIDGE = path.join(ROOT, "bridge"), LISTEN = path.join(ROOT, "tests/listen"), OUT = path.join(ROOT, "store");
fs.mkdirSync(OUT, { recursive: true });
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

// ---- What the stand-in hears
const VECTORS = path.join(LISTEN, "fixtures/engine-vectors");
const file = JSON.parse(fs.readFileSync(path.join(VECTORS, "index.json"), "utf8")).files.find((f) => f.version === "4.0.0");
const vectors = JSON.parse(fs.readFileSync(path.join(VECTORS, `${file.calibration_sha256}.json`), "utf8"));
const context = vectors.model.default_context;
const caseOf = (clip, kind) => vectors.cases.find((c) => c.clip === clip && c.kind === kind && c.context === context && c.heads);
const heads = (c) => Object.fromEntries(Object.entries(c.heads).map(([name, h]) => [name, { frames: h.frames, classes: h.classes, b64: h.float32le_base64 }]));
const changed = caseOf("Husary_112001_vsub2", "planted"), clean = caseOf("Husary_112001", "clean"), second = caseOf("Abdul_112002", "clean");
const MARKS = /^[ؕ-ؚۖ-ۭ࣓-ࣿ]+$/;
const mulk = (await (await fetch("https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=67")).json()).verses;
const words = {};
for (const v of mulk.slice(0, 4)) words[v.verse_key] = v.text_uthmani.trim().split(/\s+/).filter((t) => t && !MARKS.test(t)).length;

const rate = 16000, n = rate * 60, SOUND = Buffer.alloc(44 + n * 2);
SOUND.write("RIFF", 0); SOUND.writeUInt32LE(36 + n * 2, 4); SOUND.write("WAVEfmt ", 8);
SOUND.writeUInt32LE(16, 16); SOUND.writeUInt16LE(1, 20); SOUND.writeUInt16LE(1, 22);
SOUND.writeUInt32LE(rate, 24); SOUND.writeUInt32LE(rate * 2, 28); SOUND.writeUInt16LE(2, 32); SOUND.writeUInt16LE(16, 34);
SOUND.write("data", 36); SOUND.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) SOUND.writeInt16LE(Math.round(Math.sin(i / 9) * 3000), 44 + i * 2);

const PORT = 8793;
let stub = {};
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  if (url === "/sound.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": SOUND.length, "accept-ranges": "none" }).end(SOUND);
  // "Nasir al-Mulk Mosque - Shiraz", CC0, Wikimedia Commons (previews/website/.../credits.json).
  // It is as wide as the picture, so it is shown at its own size and stays sharp.
  if (url === "/photo.jpg") return res.writeHead(200, { "content-type": "image/jpeg" }).end(fs.readFileSync(path.join(ROOT, "previews/website/d-ring-then-page/photos/nasir.jpg")));
  if (url === "/video.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Surah Al-Mulk</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}video{width:100vw;height:100vh;background:url(/photo.jpg) 50% 100%/cover}</style><video src="/sound.wav" loop></video>`);
  const f = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!f.startsWith(BRIDGE) || !fs.existsSync(f)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

// A browser of its own for every picture: nothing of one is in the next.
async function scene(hears, state, run) {
  stub = hears;
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "khalwa-store-")), {
    channel: "chromium", headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, permissions: ["microphone"],
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP video.test 127.0.0.1:${PORT}`,
      "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await worker.evaluate((s) => chrome.storage.local.set(s), { captionsAsked: true, ...state });
  const page = await ctx.newPage();
  const tools = {
    page, id: worker.url().split("/")[2], dock: page.locator("#hifz-focus-dock"),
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
    // An ayah at a height of its own in the window, clear of the bar and the card.
    async bring(word, y) {
      await page.evaluate(([at, y]) => scrollTo({ top: document.querySelector(`[data-word-location="${at}"]`).getBoundingClientRect().top + scrollY - y }), [word, y]);
      await sleep(1500);
    },
    shot: (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).then(() => console.log(name)),
  };
  await run(tools).catch((e) => console.log("NOT TAKEN", e.message.slice(0, 300)));
  await ctx.close();
}
const ikhlas = { words: {}, pushed: [[112, 1]], once: true, gap: 30, context, units: { "112:1": clean.input.units, "112:2": second.input.units },
  names: JSON.parse(fs.readFileSync(path.join(LISTEN, "fixtures/reference.json"), "utf8")).tokens.names, calibration: { json: vectors.calibration, sha256: file.calibration_sha256 } };

await scene({ words, pushed: [] }, { plan: { chapter: 67, memorized: 3, goal: 30 }, sprint: { chapter: 67, from: 2, to: 4, done: 3, startedAt: Date.now() }, progress: { 67: 3 } }, async (t) => {
  await t.quran("https://quran.com/67", "67:2:1");
  await t.bring("67:3:1", 215);
  await t.shot("screenshot-1-session");
});

await scene({}, { plan: { chapter: 67, memorized: 3, goal: 30 }, sprint: { chapter: 67, from: 2, to: 4, done: 3, startedAt: Date.now() } }, async (t) => {
  await t.page.goto(`chrome-extension://${t.id}/blocked.html?site=youtube.com`);
  await t.page.evaluate(() => document.fonts.ready);
  await sleep(4500);
  await t.shot("screenshot-2-blocked");
});

// Reciting from memory, then the same ayah with a word that was heard differently.
await scene(ikhlas, { plan: { chapter: 112, memorized: 0, goal: 4 } }, async (t) => {
  await t.quran("https://quran.com/112", "112:1:1");
  await t.dock.locator('.dock [data-act="test"]').click();
  const bridge = await t.bridge();
  await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });
  await bridge.evaluate((h) => (window.__stub.finishHeads = [h]), heads(changed));
  await t.dock.locator('.dock [data-act="recite"]').click();
  await until(async () => (await t.blur("112:1:3")) === "none");
  await sleep(300);
  await t.shot("screenshot-3-recite");
  await until(async () => ((await t.store("marks")) || {})[112]);
  await t.dock.locator('.dock [data-act="recite"]').click();
  await sleep(1500);
  await t.bring("112:1:1", 215);
  await t.page.hover('[data-word-location="112:1:2"]');
  await sleep(4000);
  await t.shot("screenshot-4-heard");
});

await scene({ words, pushed: [[67, 1], [67, 2], [67, 3]] }, { captions: true }, async (t) => {
  await t.page.goto("http://video.test/video.html");
  await t.page.evaluate(() => document.querySelector("video").play());
  const now = () => t.page.evaluate(() => {
    const s = document.getElementById("hifz-focus-captions")?.shadowRoot.querySelector(".strip.in");
    return s && /67:[12]/.test(s.querySelector(".where")?.textContent || "") && [...s.querySelectorAll(".w")].findIndex((w) => w.classList.contains("now"));
  });
  await until(async () => (await now()) >= 3);
  await sleep(700);
  await t.shot("screenshot-5-captions");
});

// ---- The promotional images: the ring on its own, no words (the store asks for that)
const b = await chromium.launch({ channel: "chromium" });
for (const [name, w, h, ring] of [["promo-small", 440, 280, 150], ["promo-marquee", 1400, 560, 300]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.setContent(`<style>html,body{margin:0;height:100%}body{display:grid;place-items:center;background:
    radial-gradient(60% 90% at 50% 112%,rgb(224 170 78/.95),rgb(176 112 40/.55) 38%,rgb(90 52 22/.25) 66%,transparent 82%),
    radial-gradient(70% 80% at 88% -10%,rgb(86 104 168/.55),transparent 70%),#0c0f1c}</style>
    <svg width="${ring}" height="${ring}" viewBox="3.6 3.6 16.8 16.8" fill="none" style="overflow:visible;filter:drop-shadow(0 0 ${ring / 14}px rgb(255 224 170/.45))">
      <circle cx="12" cy="12" r="7.5" stroke="#fff" stroke-width="1.25" stroke-linecap="round" stroke-dasharray="37.96 9.16" transform="rotate(-10 12 12)"/>
      <circle cx="17.3" cy="6.7" r="1.35" fill="#fff"/></svg>`);
  await p.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(name);
}
// ---- The website's front page in the dark (the project's own website folder, as it is).
// The store takes five screenshots at most: this one is an extra to swap in for another.
{
  const p = await b.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
  await p.goto("file://" + path.join(ROOT, "website/index.html"));
  await sleep(12000); // the ring draws itself in
  await p.screenshot({ path: path.join(OUT, "screenshot-6-website-dark.png") });
  console.log("screenshot-6-website-dark");
}
await b.close();
server.close();
process.exit(0);

// Moving the floating pieces: the bar on quran.com, the panel, and the caption over a video.
// A press that doesn't travel is still a click, a drag moves the piece and is remembered (also
// after a reload), it can't leave the window, and a double click puts it back.
// Usage: node tests/extension/drag.mjs hifz-focus bridge <folder for screenshots>
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, BRIDGE, SHOTS] = process.argv.slice(2).map((a) => path.resolve(a));
const LISTEN = path.join(path.dirname(fileURLToPath(import.meta.url)), "../listen");
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};
const rate = 16000, n = rate * 60, SOUND = Buffer.alloc(44 + n * 2);
SOUND.write("RIFF", 0); SOUND.writeUInt32LE(36 + n * 2, 4); SOUND.write("WAVEfmt ", 8);
SOUND.writeUInt32LE(16, 16); SOUND.writeUInt16LE(1, 20); SOUND.writeUInt16LE(1, 22);
SOUND.writeUInt32LE(rate, 24); SOUND.writeUInt32LE(rate * 2, 28); SOUND.writeUInt16LE(2, 32); SOUND.writeUInt16LE(16, 34);
SOUND.write("data", 36); SOUND.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) SOUND.writeInt16LE(Math.round(Math.sin(i / 9) * 3000), 44 + i * 2);
const PORT = 8792;
const stub = { words: {}, pushed: [[67, 1], [67, 2], [67, 3]] };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  if (url === "/sound.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": SOUND.length, "accept-ranges": "none" }).end(SOUND);
  if (url === "/video.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Surah Al-Mulk</title><style>html,body{margin:0;height:100%;background:#0b0c10;display:grid;place-items:center}video{width:960px;height:540px;background:radial-gradient(120% 90% at 30% 20%,#c9a56b,#6b4a2a 45%,#1c1a22 100%)}</style><video src="/sound.wav" loop></video>`);
  const f = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!f.startsWith(BRIDGE) || !fs.existsSync(f)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-drag-")), {
  channel: "chromium", headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP video.test 127.0.0.1:${PORT}`, "--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));
const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const places = () => worker.evaluate(() => chrome.storage.local.get("places").then((s) => s.places || {}));
await worker.evaluate(() => chrome.storage.local.set({ plan: { chapter: 112, memorized: 0, goal: 4 }, captions: true, captionsAsked: true }));
const boxOf = (pg, host, sel) => pg.evaluate(([host, sel]) => { const r = document.getElementById(host).shadowRoot.querySelector(sel).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }, [host, sel]);
async function drag(pg, from, to, steps = 12) {
  await pg.mouse.move(from.x, from.y);
  await pg.mouse.down();
  await pg.mouse.move(to.x, to.y, { steps });
  await pg.mouse.up();
  await sleep(450);
}

// ---- 1. The bar on quran.com
const q = await ctx.newPage();
await q.goto("https://quran.com/112", { waitUntil: "domcontentloaded", timeout: 40000 });
await q.waitForSelector('[data-word-location="112:1:1"]', { timeout: 25000 });
await sleep(2500);
const bar0 = await boxOf(q, "hifz-focus-dock", ".dock");
// By its name, which is no button of its own... a press on the Begin button that travels moves the bar too.
const begin = await q.locator('#hifz-focus-dock .dock [data-act="start"]').boundingBox();
await drag(q, { x: begin.x + begin.width / 2, y: begin.y + begin.height / 2 }, { x: begin.x + begin.width / 2 - 300, y: begin.y + begin.height / 2 - 200 });
const bar1 = await boxOf(q, "hifz-focus-dock", ".dock");
check("the bar moves with the pointer", Math.abs(bar1.x - (bar0.x - 300)) <= 2 && Math.abs(bar1.y - (bar0.y - 200)) <= 2, JSON.stringify({ bar0, bar1 }));
check("dragging by a button does not press it", !(await worker.evaluate(() => chrome.storage.local.get("sprint").then((s) => !!s.sprint))));
check("where it was put is remembered", JSON.stringify((await places()).bar) === "[-300,-200]", JSON.stringify(await places()));
await q.screenshot({ path: path.join(SHOTS, "drag-1-bar.png") });
await q.reload({ waitUntil: "domcontentloaded" });
await q.waitForSelector('[data-word-location="112:1:1"]', { timeout: 25000 });
await sleep(2500);
const bar2 = await boxOf(q, "hifz-focus-dock", ".dock");
check("and it is there again after the page loads anew", Math.abs(bar2.x - bar1.x) <= 2 && Math.abs(bar2.y - bar1.y) <= 2, JSON.stringify(bar2));
await drag(q, { x: bar2.x + 30, y: bar2.y + bar2.h / 2 }, { x: 3000, y: -500 });
const bar3 = await boxOf(q, "hifz-focus-dock", ".dock");
check("it can't be dragged out of the window", bar3.x + bar3.w <= 1280 - 6 && bar3.y >= 6 && bar3.x > 600, JSON.stringify(bar3));
// Held and dragged, the bar is a little bigger; let go, it is its own size again.
await q.mouse.move(bar3.x + 30, bar3.y + bar3.h / 2);
await q.mouse.down();
await q.mouse.move(bar3.x - 30, bar3.y + bar3.h / 2 + 20, { steps: 6 });
await sleep(400);
const held = await boxOf(q, "hifz-focus-dock", ".dock");
await q.mouse.up();
await sleep(550);
const freed = await boxOf(q, "hifz-focus-dock", ".dock");
check("the bar swells a little while it is dragged", held.w >= bar3.w + 4 && held.w <= bar3.w * 1.06, JSON.stringify({ was: bar3.w, held: held.w }));
check("and is its own size again when let go", Math.abs(freed.w - bar3.w) <= 1 && Math.abs(freed.h - bar3.h) <= 1, JSON.stringify(freed));
const s = await q.locator('#hifz-focus-dock .dock [data-act="start"]').boundingBox();
await q.mouse.click(s.x + s.width / 2, s.y + s.height / 2);
await sleep(700);
check("a press that doesn't travel is still a click", await worker.evaluate(() => chrome.storage.local.get("sprint").then((s) => !!s.sprint)));
const bar4 = await boxOf(q, "hifz-focus-dock", ".dock");
await q.mouse.dblclick(bar4.x + 3, bar4.y + bar4.h / 2); // its rim, which is no button
await sleep(700);
const bar5 = await boxOf(q, "hifz-focus-dock", ".dock");
check("a double click puts it back at the bottom middle", Math.abs(bar5.x + bar5.w / 2 - 640) <= 3 && bar5.y > 700 && (await places()).bar === undefined, JSON.stringify({ bar5, places: await places() }));

// ---- 2. The panel
const toggle = () => worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ url: "https://quran.com/*" }); return chrome.tabs.sendMessage(tab.id, { type: "hf-panel" }); });
await toggle();
await q.waitForFunction(() => document.getElementById("hifz-focus-panel")?.shadowRoot.querySelector(".panel:not([hidden]) .card"), null, { timeout: 8000 });
await sleep(1200);
const p0 = await boxOf(q, "hifz-focus-panel", ".tile.head");
await drag(q, { x: p0.x + 120, y: p0.y + 14 }, { x: p0.x + 120 - 400, y: p0.y + 14 + 150 });
const p1 = await boxOf(q, "hifz-focus-panel", ".tile.head");
check("the panel moves", Math.abs(p1.x - (p0.x - 400)) <= 2 && Math.abs(p1.y - (p0.y + 150)) <= 2, JSON.stringify({ p0, p1 }));
check("and stays open", await q.evaluate(() => !document.getElementById("hifz-focus-panel").shadowRoot.querySelector(".panel").hidden));
await q.screenshot({ path: path.join(SHOTS, "drag-2-panel.png") });
await worker.evaluate(() => chrome.storage.local.set({ places: {} }));
await q.close();

// ---- 3. The caption over a video
const v = await ctx.newPage();
await v.goto("http://video.test/video.html");
await v.evaluate(() => document.querySelector("video").play());
await v.waitForFunction(() => document.getElementById("hifz-focus-captions")?.shadowRoot.querySelector(".strip.in .w"), null, { timeout: 30000 });
await sleep(1500);
const c0 = await boxOf(v, "hifz-focus-captions", ".strip");
await drag(v, { x: c0.x + 40, y: c0.y + c0.h - 8 }, { x: c0.x + 40 - 120, y: c0.y + c0.h - 8 - 330 });
const c1 = await boxOf(v, "hifz-focus-captions", ".strip");
// (The strip stands on its lower edge and is as tall as its ayah, so the lower edge is what is compared:
// another ayah may arrive during the drag.)
check("the caption moves", Math.abs(c1.x - (c0.x - 120)) <= 3 && Math.abs(c1.y + c1.h - (c0.y + c0.h - 330)) <= 12, JSON.stringify({ c0, c1 }));
await sleep(4000);
const c2 = await boxOf(v, "hifz-focus-captions", ".strip");
check("and stays there as the ayahs go by", Math.abs(c2.x - c1.x) <= 3 && Math.abs(c2.y + c2.h - (c1.y + c1.h)) <= 3, JSON.stringify(c2));
check("it is still glass after the move", await v.evaluate(() => (document.getElementById("hifz-focus-captions").shadowRoot.querySelector(".strip").style.backdropFilter || "").includes("url(")));
await v.screenshot({ path: path.join(SHOTS, "drag-3-caption.png") });

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

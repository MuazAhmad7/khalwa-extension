// Records what the tests of the follower replay, through the real SDK on this computer:
// the expected sounds of every ayah (model.reference) and the model's rows for each sample clip.
// The files go to tests/listen/fixtures, which is git-ignored: they are read from Quran Lab's
// SDK with the developer's key and are not part of the project.
// Usage: node tests/listen/record.mjs bridge <profile folder> tests/listen/fixtures
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [BRIDGE, PROFILE, OUT] = process.argv.slice(2).map((a) => path.resolve(a));
const AYAHS = [7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6];
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const file = path.join(BRIDGE, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(8765, "127.0.0.1", r));
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: true });
const p = await ctx.newPage();
await p.goto("http://localhost:8765/");
await p.evaluate(() => {
  window.rows = []; window.ended = false;
  let seq = 0; const waiting = {};
  const b64 = (f32) => { const u = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength); let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); };
  addEventListener("message", (e) => {
    const m = e.data; if (!m || m.hf !== 1 || m.cmd) return;
    if (m.type === "reply") waiting[m.id] && waiting[m.id](m);
    else if (m.type === "chunk") window.rows.push({ index: m.index, startMs: m.startMs, endMs: m.endMs, speech: m.speech, frames: m.frames, classes: m.classes, text: m.text, values: b64(m.values) });
    else if (m.type === "event" && m.event.type === "ended") window.ended = true;
  });
  window.ask = (cmd, args) => new Promise((r) => { const id = ++seq; waiting[id] = r; postMessage({ hf: 1, id, cmd, args }, location.origin); });
});
const opened = await p.evaluate(() => window.ask("open"));
if (!opened.ok) { console.log("open failed:", JSON.stringify(opened.error).slice(0, 300)); process.exit(1); }
const model = opened.value;
console.log("model", model.version, "clips", model.clips.map((c) => c.name).join(", "));

const list = [];
AYAHS.forEach((n, i) => { for (let a = 1; a <= n; a++) list.push([i + 1, a]); });
const t0 = Date.now();
const ayahs = [];
for (let i = 0; i < list.length; i += 400) {
  const r = await p.evaluate((part) => window.ask("units", { list: part }), list.slice(i, i + 400));
  if (!r.ok) { console.log("units failed at", list[i], JSON.stringify(r.error).slice(0, 300)); process.exit(1); }
  for (const u of r.value) ayahs.push([u.surah, u.ayah, u.units, u.wordCount]);
}
console.log("reference:", ayahs.length, "ayahs,", ayahs.reduce((n, a) => n + a[2].length, 0), "units, in", ((Date.now() - t0) / 1000).toFixed(1), "s");
const sample = await p.evaluate(() => window.ask("units", { list: [[112, 1]] }));
console.log("112:1 as served:", JSON.stringify(sample.value[0]).slice(0, 400));
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "reference.json"), JSON.stringify({ version: model.version, build: model.build, tokens: model.tokens, ayahs }));

const clips = [];
for (let c = 0; c < model.clips.length; c++) {
  await p.evaluate(() => { window.rows = []; window.ended = false; });
  const started = await p.evaluate((c) => window.ask("start", { clip: c, pace: "fast", text: true }), c);
  if (!started.ok) { console.log("clip", c, "failed", JSON.stringify(started.error).slice(0, 200)); continue; }
  await p.waitForFunction(() => window.ended, null, { timeout: 90000 }).catch(() => console.log("no end event"));
  await new Promise((r) => setTimeout(r, 300));
  const chunks = await p.evaluate(() => window.rows);
  await p.evaluate(() => window.ask("stop"));
  clips.push({ name: model.clips[c].name, kind: model.clips[c].kind, chunks });
  console.log(model.clips[c].name, chunks.length, "chunks:", chunks.length ? chunks[chunks.length - 1].text : "");
}
fs.writeFileSync(path.join(OUT, "clips.json"), JSON.stringify({ version: model.version, context: model.defaultContext, clips }));
await ctx.close(); server.close(); process.exit(0);

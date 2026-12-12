// The bridge page on its own in a tab (no extension above it), with the real SDK.
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [BRIDGE, PROFILE, OUT] = process.argv.slice(2).map((a) => path.resolve(a));
const mask = (s) => String(s).replace(/q(l[ksa])_v1_[A-Za-z0-9_-]+/g, "q$1_v1_***");
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const file = path.join(BRIDGE, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(8765, "127.0.0.1", r));
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("pageerror:", mask(e.message)));
p.on("console", (m) => (m.type() === "error" || m.type() === "warning") && console.log("console:", mask(m.text()).slice(0, 300)));
p.on("requestfailed", (r) => console.log("requestfailed:", mask(r.url()).slice(0, 120), r.failure() && r.failure().errorText));
p.on("response", (r) => { const u = r.url(); if (/quranlab/.test(u) && (r.status() >= 400 || /frame|loader/.test(u))) console.log("response:", r.status(), mask(u).slice(0, 110), (r.headers()["content-security-policy"] || "").slice(0, 160)); });
await p.goto("http://localhost:8765/");
await p.evaluate(() => {
  window.got = [];
  let seq = 0; const waiting = {};
  addEventListener("message", (e) => { const m = e.data; if (!m || m.hf !== 1 || m.cmd) return; if (m.type === "reply") { waiting[m.id] && waiting[m.id](m); } else if (m.type === "chunk") { window.got.push({ type: "chunk", index: m.index, frames: m.frames, classes: m.classes, speech: m.speech, text: m.text }); } else window.got.push(m); });
  window.ask = (cmd, args) => new Promise((r) => { const id = ++seq; waiting[id] = r; postMessage({ hf: 1, id, cmd, args }, location.origin); });
});
const t0 = Date.now();
const oc = await p.evaluate(async (k) => { try { const r = await fetch("https://api.quranlab.ai/v1/origin-check?key=" + k); return await r.json(); } catch (e) { return String(e); } }, (fs.readFileSync(path.join(BRIDGE, "config.js"), "utf8").match(/key: "([^"]+)"/) || [])[1]);
console.log("origin-check:", mask(JSON.stringify(oc)));
const opened = await p.evaluate(() => window.ask("open"));
console.log(((Date.now() - t0) / 1000).toFixed(1) + "s open:", mask(JSON.stringify(opened)).slice(0, 900));
const statuses = await p.evaluate(() => window.got.filter((m) => m.type === "status").map((m) => m.stage + (m.total ? ` ${Math.round(m.done / 1048576)}/${Math.round(m.total / 1048576)}` : "")));
console.log("status:", [...new Set(statuses)].slice(0, 6).join(", "), "…", statuses.slice(-2).join(", "));
if (opened.ok) {
  const started = await p.evaluate(() => window.ask("start", { clip: 0, pace: "fast", text: true }));
  console.log("start:", JSON.stringify(started));
  await p.waitForFunction(() => window.got.some((m) => m.type === "event" && m.event.type === "ended"), null, { timeout: 90000 }).catch(() => console.log("no end event"));
  const chunks = await p.evaluate(() => window.got.filter((m) => m.type === "chunk"));
  console.log("chunks:", chunks.length, "frames:", chunks.reduce((a, c) => a + c.frames, 0), "classes:", chunks[0] && chunks[0].classes);
  console.log("heard:", chunks.length ? chunks[chunks.length - 1].text : "");
  console.log("events:", JSON.stringify(await p.evaluate(() => window.got.filter((m) => m.type === "event").map((m) => m.event))).slice(0, 400));
  const units = await p.evaluate(() => window.ask("units", { list: [[1, 1], [112, 1]] }));
  console.log("units:", JSON.stringify(units).slice(0, 700));
}
const diag = await p.evaluate(() => window.ask("diagnose"));
console.log("diagnose:", mask(JSON.stringify(diag)).slice(0, 2500));
fs.writeFileSync(OUT, mask(JSON.stringify({ opened, diag }, null, 1)));
await ctx.close(); server.close(); process.exit(0);

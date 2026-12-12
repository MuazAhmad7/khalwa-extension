// With the real SDK: does listening keep working while the listening tab is in the background?
// Needs a real (headed) browser window, because a headless one never hides a tab.
// Usage: node real-hidden.mjs <extension dir> <bridge dir> <profile dir>
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, BRIDGE, PROFILE] = process.argv.slice(2).map((a) => path.resolve(a));
fs.mkdirSync(PROFILE, { recursive: true });
const mask = (s) => String(s).replace(/q(l[ksa])_v1_[A-Za-z0-9_-]+/g, "q$1_v1_***");
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const file = path.join(BRIDGE, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(8765, "127.0.0.1", r));
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: false, viewport: null,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--window-size=520,420", "--window-position=60,60"] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = sw.url().split("/")[2];
const p = ctx.pages()[0] || (await ctx.newPage());
await p.goto(`chrome-extension://${extId}/listen/check.html`);
await p.bringToFront();
const t0 = Date.now();
await p.click("#run");
await p.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 240000 });
const steps = await p.evaluate(() => [...document.querySelectorAll("#steps li")].slice(0, 4).map((li) => `${li.dataset.step}=${li.dataset.state}: ${li.querySelector("span").textContent}`));
console.log(((Date.now() - t0) / 1000).toFixed(1) + "s", mask(steps.join("\n      ")));
const report = await p.evaluate(() => ({ page: report.page, clip: report.clip, errors: report.errors }));
console.log("page:", JSON.stringify(report.page), "clip:", mask(JSON.stringify(report.clip)), "errors:", mask(JSON.stringify(report.errors)));
const bridge = ctx.pages().find((pg) => pg.url().startsWith("http://localhost:8765"));
// The test driver keeps every tab it controls "visible". Turn that off for the listening tab
// and the frames in it, so it is hidden the way a background tab really is.
const vis = async () => {
  const out = [];
  for (const f of bridge.frames()) out.push(new URL(f.url() || "about:blank").host + "=" + (await f.evaluate(() => document.visibilityState).catch(() => "?")));
  return out.join(", ");
};
console.log("listening tab before:", await vis());
for (const f of bridge.frames()) {
  const cdp = await ctx.newCDPSession(f).catch(() => null);
  if (cdp) await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch((e) => console.log("cdp:", e.message));
}
await p.bringToFront();
await new Promise((r) => setTimeout(r, 1500));
console.log("listening tab now:", await vis());

// The sample clip again, started while the tab is hidden.
await p.click("#run");
await p.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 120000 });
const again = await p.evaluate(() => ({ steps: [...document.querySelectorAll("#steps li")].slice(0, 4).map((li) => `${li.dataset.step}=${li.dataset.state}: ${li.querySelector("span").textContent}`), clip: report.clip, errors: report.errors }));
console.log("check while hidden:", mask(again.steps.join(" | ")));
console.log("clip while hidden:", mask(JSON.stringify(again.clip)), "errors:", mask(JSON.stringify(again.errors)));

// A pushed take (how a video's sound or the microphone arrives), 15 s, the bridge tab in the background throughout.
const pushed = await p.evaluate(async () => {
  const got = [];
  const l = HFListen.connect((m) => got.push({ ...m, at: Math.round(performance.now()) }));
  l.send({ cmd: "start", sampleRate: 16000 });
  let n = 0, sent = 0;
  const timer = setInterval(() => {
    const pcm = new Int16Array(5120);
    for (let i = 0; i < 5120; i++) pcm[i] = 6000 * Math.sin((2 * Math.PI * 220 * (n + i)) / 16000);
    n += 5120;
    const bytes = new Uint8Array(pcm.buffer);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    l.send({ cmd: "audio", pcm: btoa(bin) });
    sent++;
  }, 320);
  await new Promise((r) => setTimeout(r, 15000));
  clearInterval(timer);
  await new Promise((r) => setTimeout(r, 800));
  l.close();
  const heard = got.filter((m) => m.type === "heard");
  const gaps = heard.slice(1).map((m, i) => m.at - heard[i].at);
  return { sent, heard: heard.length, firstAt: heard[0] && heard[0].at, lastAt: heard.length && heard[heard.length - 1].at, maxGapMs: Math.max(0, ...gaps), events: got.filter((m) => m.type === "event").map((m) => m.event), errors: got.filter((m) => m.type === "error") };
});
console.log("pushed take:", mask(JSON.stringify(pushed)));
console.log("listening tab after:", await vis());
await ctx.close(); server.close(); process.exit(0);

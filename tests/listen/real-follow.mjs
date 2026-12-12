// The real SDK through the extension with following on: plays the model's clip of 112:1 with
// the listener told the page is on 112:1, and prints what came back: the words of 112:1 as
// they are followed.
// Usage: node tests/listen/real-follow.mjs hifz-focus bridge <empty profile folder>
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, BRIDGE, PROFILE] = process.argv.slice(2).map((a) => path.resolve(a));
const mask = (s) => String(s).replace(/q(l[ksa])_v1_[A-Za-z0-9_-]+/g, "q$1_v1_***");
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const file = path.join(BRIDGE, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
// (If a bridge is already being served on this port, that one is used.)
await new Promise((r) => { server.on("error", r); server.listen(8765, "127.0.0.1", r); });
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("pageerror:", mask(e.message)));
await p.goto(`chrome-extension://${sw.url().split("/")[2]}/listen/check.html`);
const out = await p.evaluate(async () => {
  const got = [];
  const t0 = performance.now();
  const at = () => Math.round(performance.now() - t0);
  const l = HFListen.connect((m) => got.push({ ...m, at: at() }));
  const wait = async (test, ms) => { const until = Date.now() + ms; while (Date.now() < until && !got.some(test)) await new Promise((r) => setTimeout(r, 100)); return got.find(test); };
  l.send({ cmd: "open" });
  const opened = await wait((m) => m.type === "opened" || (m.type === "error" && m.cmd === "open"), 120000);
  if (!opened || opened.type === "error") return { opened };
  const clip = opened.value.clips.findIndex((c) => c.name === "Husary_112001");
  const mark = at();
  l.send({ cmd: "start", clip, follow: { surah: 112, ayah: 1 }, text: true });
  const started = await wait((m) => m.type === "started" || (m.type === "error" && m.cmd === "start"), 60000);
  await wait((m) => m.type === "event" && m.event.type === "ended", 60000);
  await wait((m) => m.type === "reported", 3000);
  const heard = got.filter((m) => m.type === "heard");
  return {
    openedMs: opened.at, startedAfterMs: started ? started.at - mark : null, started: started && started.type,
    heard: heard.length, text: heard.length ? heard[heard.length - 1].text : "",
    places: got.filter((m) => m.type === "place").map((m) => (m.visible ? `${m.surah}:${m.ayah} word ${m.word + 1}` : "hidden")),
    reported: got.filter((m) => m.type === "reported").map((m) => m.value),
    errors: got.filter((m) => m.type === "error"),
  };
});
console.log(mask(JSON.stringify(out, null, 1)));
await ctx.close(); server.close(); process.exit(0);

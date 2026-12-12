// Runs the extension's listening check against the real Quran Lab SDK (the key in bridge/config.js).
// Usage: node real-check.mjs <extension dir> <bridge dir> <profile dir> <shots dir>
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, BRIDGE, PROFILE, SHOTS] = process.argv.slice(2).map((a) => path.resolve(a));
fs.mkdirSync(SHOTS, { recursive: true }); fs.mkdirSync(PROFILE, { recursive: true });
const mask = (s) => String(s).replace(/q(l[ksa])_v1_[A-Za-z0-9_-]+/g, "q$1_v1_***");
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const file = path.join(BRIDGE, req.url.split("?")[0] === "/" ? "index.html" : req.url.split("?")[0]);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(8765, "127.0.0.1", r));
const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chromium", headless: true, viewport: { width: 900, height: 820 }, deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--autoplay-policy=no-user-gesture-required"] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = sw.url().split("/")[2];
const p = await ctx.newPage();
p.on("pageerror", (e) => console.log("pageerror:", mask(e.message)));
p.on("console", (m) => m.type() === "error" && console.log("console:", mask(m.text())));
ctx.on("requestfailed", (r) => console.log("requestfailed:", mask(r.url()).slice(0, 140), r.failure() && r.failure().errorText));
await p.goto(`chrome-extension://${extId}/listen/check.html`);
const t0 = Date.now();
await p.click("#run");
let last = "";
for (;;) {
  const now = await p.evaluate(() => [...document.querySelectorAll("#steps li")].map((li) => `${li.dataset.step}=${li.dataset.state || "-"}: ${li.querySelector("span").textContent}`).slice(0, 4).join(" | "));
  if (now !== last && !/Downloading, (?!0 |\d*0 )/.test(now)) console.log(((Date.now() - t0) / 1000).toFixed(1) + "s", mask(now));
  last = now;
  if (await p.evaluate(() => !document.getElementById("run").disabled)) break;
  if (Date.now() - t0 > 420000) { console.log("TIMEOUT"); break; }
  await new Promise((r) => setTimeout(r, 500));
}
const report = await p.evaluate(() => report);
if (report.model && report.model.tokens) report.model.tokens.names = report.model.tokens.names.join(" ");
console.log("REPORT", mask(JSON.stringify(report, null, 1)));
console.log("HEARD", mask(await p.evaluate(() => document.getElementById("heard").textContent)));
const diag = await p.evaluate(async () => {
  const got = [];
  const l = await HFListen.connect((m) => got.push(m));
  l.send({ cmd: "diagnose" });
  await new Promise((r) => setTimeout(r, 2500));
  l.close();
  return got.filter((m) => m.cmd === "diagnose");
});
console.log("DIAGNOSE", mask(JSON.stringify(diag, null, 1)).slice(0, 3000));
await p.screenshot({ path: path.join(SHOTS, "real-check.png") });
fs.writeFileSync(path.join(SHOTS, "real-report.json"), mask(JSON.stringify({ report, diag }, null, 1)));
await ctx.close(); server.close(); process.exit(0);

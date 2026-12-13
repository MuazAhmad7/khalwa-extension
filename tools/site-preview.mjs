// The picture a link to khalwa.ai shows when it is sent to someone (its Open Graph image):
// the site's own opening screen, "Memorize The Quran, Undistracted", at 1200 x 630, without
// the button (a picture's button can't be pressed).
// Usage: node tools/site-preview.mjs [light|dark] [out file]   (default: light, website/preview.jpg)
import { createRequire } from "module"; import os from "os"; import http from "http"; import fs from "fs"; import path from "path";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "website");
const scheme = process.argv[2] === "dark" ? "dark" : "light";
const out = path.resolve(process.argv[3] || path.join(ROOT, "preview.jpg"));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg" };
const server = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0])); if (f.endsWith("/")) f += "index.html";
  if (!f.startsWith(ROOT)) { r.writeHead(403); return r.end(); }
  fs.readFile(f, (e, d) => e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }), r.end(d)));
}).listen(8798);
const browser = await chromium.launch({ channel: "chromium" });
// A slightly smaller window shown slightly enlarged: everything on the screen is about an
// eighth bigger in the picture. (Under 561 px of height the site changes to its wide layout.)
const W = 1070, H = 562;
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1200 / W, colorScheme: scheme });
await page.addInitScript(() => {
  const add = () => { const st = document.createElement("style"); st.textContent = ".get { display: none !important; } .middle { padding: 20px !important; } .stage header { position: absolute; }"; document.head.append(st); };
  document.head ? add() : document.addEventListener("DOMContentLoaded", add);
});
await page.goto("http://localhost:8798/", { waitUntil: "networkidle" });
await page.evaluate(() => window.dispatchEvent(new Event("resize")));
await page.waitForTimeout(3200);                       // the dots settle, the words are typed
await page.screenshot({ path: out, type: "jpeg", quality: 92 });
await browser.close(); server.close();
console.log(out, fs.statSync(out).size, "bytes");

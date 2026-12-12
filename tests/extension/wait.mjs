// The first wait for the listening model, with a stand-in model that takes its time: the card
// at the bottom right of quran.com (connecting, downloading, setting up, gone), that it gives
// way and comes back, a stalled download, opening ahead of use, that it isn't shown a second
// time, and the same over a video when captions are first turned on.
// Usage: node tests/extension/wait.mjs hifz-focus bridge <folder for screenshots>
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
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn().catch(() => null);
    if (got) return got;
    await sleep(60);
  }
  return got;
}

// A minute of sound for the video to play.
const rate = 16000, n = rate * 60, SOUND = Buffer.alloc(44 + n * 2);
SOUND.write("RIFF", 0); SOUND.writeUInt32LE(36 + n * 2, 4); SOUND.write("WAVEfmt ", 8);
SOUND.writeUInt32LE(16, 16); SOUND.writeUInt16LE(1, 20); SOUND.writeUInt16LE(1, 22);
SOUND.writeUInt32LE(rate, 24); SOUND.writeUInt32LE(rate * 2, 28); SOUND.writeUInt16LE(2, 32); SOUND.writeUInt16LE(16, 34);
SOUND.write("data", 36); SOUND.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) SOUND.writeInt16LE(Math.round(Math.sin(i / 9) * 3000), 44 + i * 2);

const PORT = 8796;
const stub = { words: {}, pushed: [], slow: null };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  if (url === "/sound.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": SOUND.length, "accept-ranges": "none" }).end(SOUND);
  if (url === "/video.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Surah Al-Mulk</title>
<style>html,body{margin:0;height:100%;background:#0b0c10;display:grid;place-items:center}video{width:960px;height:540px;border-radius:14px;background:radial-gradient(120% 90% at 30% 20%,#c9a56b,#6b4a2a 45%,#1c1a22 100%)}</style><video src="/sound.wav" loop></video>`);
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-wait-")), {
  channel: "chromium", headless: true, viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, permissions: ["microphone"],
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP video.test 127.0.0.1:${PORT}`,
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const stored = (key) => sw.evaluate((k) => chrome.storage.local.get(k).then((s) => s[k]), key);
// The model's tab is closed, so that the next use opens it afresh.
const closeListener = async () => {
  for (const p of ctx.pages()) if (p.url().startsWith("http://localhost:8765")) await p.close();
  await sleep(400);
};
const shot = (pg, name) => pg.screenshot({ path: path.join(SHOTS, `${name}.png`) });

// What the card (or the strip) says now.
const read = (pg, host, box) =>
  pg.evaluate(([host, box]) => {
    const root = document.querySelector(host)?.shadowRoot;
    const el = root?.querySelector(box);
    const w = el?.querySelector(".hfw");
    if (!w) return { on: false };
    const bar = w.querySelector('[role="progressbar"]');
    const spans = [...w.querySelectorAll(".hfw-facts span")].map((s) => s.textContent);
    return { on: el.classList.contains("on") || el.classList.contains("in"), phase: w.className.split(" ")[1], title: w.querySelector(".hfw-top span").textContent, percent: w.querySelector(".hfw-pc").textContent,
      size: spans[0], left: spans[1], note: w.querySelector(".hfw-note").textContent, now: bar.getAttribute("aria-valuenow"), lit: w.querySelectorAll("i.on").length, lines: w.querySelectorAll("i").length,
      rect: (({ left, top, right, bottom }) => ({ left, top, right, bottom }))(el.getBoundingClientRect()) };
  }, [host, box]);

// ---------- quran.com ----------
stub.slow = { connect: 900, steps: 30, each: 160, open: 1600 };
const q = await ctx.newPage();
await q.goto("https://quran.com/67", { waitUntil: "domcontentloaded", timeout: 40000 });
await q.waitForSelector('[data-word-location^="67:1:"]', { timeout: 25000 });
await sleep(2500);
await q.evaluate(() => document.querySelector('[class*="floatingReaderPrompt"]')?.remove());
const card = () => read(q, "#hifz-focus-note", ".g");
const mic = q.locator('#hifz-focus-dock .dock [data-act="recite"]');
check("nothing is shown before the microphone is used", !(await card()).on);

await mic.click();
await q.mouse.move(400, 300);
let c = await until(async () => { const x = await card(); return x.on && x; });
check("the card comes up while it connects", c && c.phase === "connecting" && c.size === "Connecting" && c.percent === "" && c.title === "Getting ready to listen", JSON.stringify(c));
check("with no made-up progress", c && c.now === null && c.lit === 0);
check("it says this happens once, and that it starts by itself", c && /happens once/.test(c.note) && /starts listening by itself/.test(c.note), c && c.note);
check("the microphone's button says it is getting ready", /Getting ready/.test(await mic.innerText()), await mic.innerText());
await sleep(350);
await shot(q, "wait-1-connecting");

c = await until(async () => { const x = await card(); return x.phase === "downloading" && parseInt(x.percent) >= 40 && x; });
check("the download is counted", c && /^\d+ of 55 MB$/.test(c.size) && c.now === String(parseInt(c.percent)), JSON.stringify(c && [c.percent, c.size, c.left]));
check("the lines fill with it", c && Math.abs(c.lit / c.lines - parseInt(c.percent) / 100) < 0.05, c && `${c.lit} of ${c.lines} at ${c.percent}`);
check("after a moment it says how long is left", c && /left$/.test(c.left), c && c.left);
const bar = await q.evaluate(() => (({ left, right, top }) => ({ left, right, top }))(document.querySelector("#hifz-focus-dock").shadowRoot.querySelector(".dock").getBoundingClientRect()));
check("the card is at the bottom right, clear of the bar", c && c.rect.right <= 1280 - 20 && c.rect.bottom <= 860 - 20 && (c.rect.left >= bar.right || c.rect.bottom <= bar.top), JSON.stringify([c && c.rect, bar]));
await shot(q, "wait-2-downloading");

c = await until(async () => { const x = await card(); return x.phase === "opening" && x; });
check("then it is set up", c && c.on && c.size === "Downloaded. Setting it up" && c.percent === "" && c.now === null, JSON.stringify(c && [c.size, c.percent]));
check("and the microphone's button no longer counts megabytes", (await mic.getAttribute("title")) === "Getting ready. This happens once", await mic.getAttribute("title"));
await sleep(400);
await shot(q, "wait-3-setting-up");
const gone = await until(async () => !(await card()).on);
check("the card leaves when it can listen, not before", gone && /Listening|Following/.test((await mic.getAttribute("title")) || ""), await mic.getAttribute("title"));
check("that the model was opened is remembered", (await stored("modelOpened")) === true);
await mic.click();
await sleep(400);
check("turning the microphone off leaves no card", !(await card()).on);

// Another start, with the model already here: nothing to wait for, no card.
await closeListener();
stub.slow = { connect: 300, steps: 0, each: 0, open: 1200 };
let seenCard = false;
await mic.click();
for (let i = 0; i < 30; i++) { seenCard ||= (await card()).on; await sleep(70); }
check("a later start shows no card", !seenCard);
await until(async () => /Listening|Following/.test((await mic.getAttribute("title")) || ""));
await mic.click();
await sleep(300);

// A new version to download: told again, from the download on; a stall is said.
await q.reload({ waitUntil: "domcontentloaded" });
await q.waitForSelector('[data-word-location^="67:1:"]', { timeout: 25000 });
await sleep(2500);
await closeListener();
stub.slow = { connect: 200, steps: 10, each: 200, open: 500, stall: [4, 10500] };
await mic.click();
await q.mouse.move(400, 300);
c = await until(async () => { const x = await card(); return x.on && x; });
check("something new to download is told again", c && c.phase === "downloading", c && c.phase);
c = await until(async () => { const x = await card(); return x.left === "Waiting for the internet" && x; }, 14000);
check("a download that stops arriving says it is waiting for the internet", !!c, JSON.stringify(c && [c.percent, c.left]));
await shot(q, "wait-4-stalled");
await mic.click();
await sleep(400);
check("stopping during the wait takes the card away", !(await card()).on);

// Opened ahead of use: the eye turned on, or the pointer over the microphone.
await q.mouse.move(400, 300);
await q.reload({ waitUntil: "domcontentloaded" });
await q.waitForSelector('[data-word-location^="67:1:"]', { timeout: 25000 });
await sleep(2500);
await closeListener();
stub.slow = { connect: 200, steps: 20, each: 150, open: 500 };
await q.setViewportSize({ width: 1000, height: 760 }); // a narrow window, and a dark page
await q.emulateMedia({ colorScheme: "dark" });
await sleep(700);
await mic.hover();
c = await until(async () => { const x = await card(); return x.on && x; });
check("the wait is shown too when the model is opened ahead of use", c && c.note === "This happens once. You can keep reading.", c && c.note);
check("without turning the microphone on", (await mic.getAttribute("aria-pressed")) === "false");
await q.mouse.move(400, 300);
await sleep(1500);
const low = await q.evaluate(() => {
  const g = document.querySelector("#hifz-focus-note").shadowRoot.querySelector(".g").getBoundingClientRect();
  const d = document.querySelector("#hifz-focus-dock").shadowRoot.querySelector(".dock").getBoundingClientRect();
  return { card: [g.left, g.bottom], bar: [d.right, d.top] };
});
check("in a narrow window it sits above the bar", low.card[1] <= low.bar[1] || low.card[0] >= low.bar[0], JSON.stringify(low));
await shot(q, "wait-7-narrow-dark");
check("that card leaves too", await until(async () => !(await card()).on));

// ---------- Captions on a video ----------
await closeListener();
await sw.evaluate(() => chrome.storage.local.remove("modelOpened"));
stub.slow = { connect: 900, steps: 30, each: 160, open: 1600 };
const v = await ctx.newPage();
await v.goto("http://video.test/video.html");
await sleep(600);
await v.evaluate(() => document.querySelector("video").play());
const strip = () => read(v, "#hifz-focus-captions", ".strip");
const yes = v.locator('#hifz-focus-captions [data-do="on"]');
await yes.waitFor({ timeout: 15000 });
check("the first-use question gives the same size", /55 MB/.test(await v.evaluate(() => document.querySelector("#hifz-focus-captions").shadowRoot.querySelector(".note").textContent)));
await yes.click();
let s = await until(async () => { const x = await strip(); return x.on && x; });
check("the video says captions are getting ready", s && s.title === "Getting captions ready" && s.phase === "connecting", JSON.stringify(s && [s.title, s.phase]));
s = await until(async () => { const x = await strip(); return x.phase === "downloading" && parseInt(x.percent) >= 40 && x; });
check("and how far the download is", s && /^\d+ of 55 MB\. This happens once$/.test(s.size) && s.lit > 0, JSON.stringify(s && [s.percent, s.size, s.left]));
const chip = () => v.evaluate(() => document.querySelector("#hifz-focus-captions").shadowRoot.querySelector(".chip .lbl").textContent);
check("the chip says so too", (await chip()) === "Getting ready", await chip());
await v.mouse.move(5, 5);
await sleep(300);
await shot(v, "wait-5-video");
await v.mouse.move((s.rect.left + s.rect.right) / 2, (s.rect.top + s.rect.bottom) / 2);
await sleep(350);
const clear = await v.evaluate(() => {
  const r = document.querySelector("#hifz-focus-captions").shadowRoot;
  const x = r.querySelector(".wait .x").getBoundingClientRect(), p = r.querySelector(".hfw-pc").getBoundingClientRect();
  return { gap: x.left - p.right, shown: getComputedStyle(r.querySelector(".wait .tools")).opacity };
});
check("under the pointer it has a close button, clear of the percentage", clear.gap >= 2 && clear.shown === "1", JSON.stringify(clear));
await shot(v, "wait-6-video-pointer");
await v.locator("#hifz-focus-captions .wait .x").click();
await sleep(900);
check("closing it keeps it closed", !(await strip()).on);
check("while it goes on getting ready", await until(async () => (await chip()) === "Listening"), await chip());
check("and it is remembered from here too", (await stored("modelOpened")) === true);

check("no script errors", !errors.length, errors.join(" | ").slice(0, 400));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

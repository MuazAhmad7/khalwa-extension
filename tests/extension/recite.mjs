// The mic button on live quran.com, with a stand-in for the listening model that "recites"
// what the test tells it to: the word being recited is lit, the page follows, and when the
// recitation is in another surah the page goes there and goes on listening. While it listens
// the button is five bars with the ayah's number beside them; what it used to say in a bubble
// ("Following Al-Mulk, ayah 1") is the button's title.
// Usage: node tests/extension/recite.mjs hifz-focus bridge <folder for screenshots>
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

// The bridge with the stand-in SDK, on a port of the test's own (see plumbing-test.mjs).
const PORT = 8798;
let stub = { words: {}, pushed: [] };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-recite-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  permissions: ["microphone"],
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}`,
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));

const q = await ctx.newPage();
await q.goto("https://quran.com/67", { waitUntil: "domcontentloaded", timeout: 40000 });
await q.waitForSelector('[data-word-location^="67:1:"]', { timeout: 25000 });
await sleep(2500);
await q.evaluate(() => document.querySelector('[class*="floatingReaderPrompt"]')?.remove());
const dock = q.locator("#hifz-focus-dock");
check("the bar has a mic button, off, that says what it is for", (await dock.locator('.dock [data-act="recite"]').count()) === 1 && (await dock.locator('.dock [data-act="recite"]').getAttribute("title")) === "Recite: follow me on the page" && (await dock.locator('.dock [data-act="recite"]').getAttribute("aria-pressed")) === "false", await dock.locator('.dock [data-act="recite"]').getAttribute("title"));
await q.screenshot({ path: path.join(SHOTS, "recite-0-off.png") });

// How many words the page has in each ayah (its last "word" is the ayah's number), so the
// stand-in's text has the same.
const pageWords = (s, from, to) =>
  q.evaluate(([s, from, to]) => {
    const out = {};
    for (let a = from; a <= to; a++) {
      const n = new Set([...document.querySelectorAll(`[data-word-location^="${s}:${a}:"]`)].map((el) => el.getAttribute("data-word-location").split(":")[2])).size;
      if (n) out[`${s}:${a}`] = n - 1;
    }
    return out;
  }, [s, from, to]);
stub.words = await pageWords(67, 1, 4);
stub.pushed = [[67, 1], [67, 2], [67, 3]];
check("the page's words were counted", Object.keys(stub.words).length >= 3, JSON.stringify(stub.words));

// What is lit, and what the mic button says (its title, and the number beside its bars),
// sampled while it listens. Sampled from here, so a page that loads again part-way is seen
// in what was sampled instead of ending the test.
const LIT = /html (\[data-word-location[^\]]*\])\{background-color:color-mix/;
const snap = (page) =>
  page.evaluate((lit) => {
    const style = document.getElementById("hf-recite");
    const m = style && new RegExp(lit).exec(style.textContent);
    const host = document.getElementById("hifz-focus-dock");
    const mic = host && host.shadowRoot.querySelector('.dock [data-act="recite"]');
    const num = mic && mic.querySelector("b.num");
    return {
      lit: m ? m[1].replace(/\[data-word-location\^?="|"\]/g, "") : "",
      said: mic ? mic.title : "",
      text: mic ? mic.innerText.trim() : "",
      num: num ? `${num.textContent.trim()}${num.classList.contains("soon") ? "?" : ""}` : "",
      bars: mic ? mic.querySelectorAll(".wv i").length : 0,
      on: !!mic && mic.classList.contains("mic") && mic.classList.contains("on"),
      bubbles: host ? host.shadowRoot.querySelectorAll('[data-k="b-recite"]').length : 0,
    };
  }, LIT.source);
const watch = async (page, ms) => {
  const seen = { lit: [], said: [], num: [], bubbles: 0, lost: 0 };
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const now = await snap(page).catch(() => null);
    if (!now) seen.lost++;
    else {
      for (const k of ["lit", "said", "num"]) if (now[k] && now[k] !== seen[k][seen[k].length - 1]) seen[k].push(now[k]);
      seen.bubbles += now.bubbles;
    }
    await sleep(60);
  }
  return seen;
};
const mic = () => dock.locator('.dock [data-act="recite"]');
const OFF = "Recite: follow me on the page";

// ---- 1. Recite the surah the page is on
await dock.locator('.dock [data-act="recite"]').click();
const first = await watch(q, 16000);
console.log("      said:", first.said.join(" | "));
console.log("      number:", first.num.join(" "));
console.log("      lit:", first.lit.join(" "));
check("the mic button's title says it is getting ready or listening, then following", first.said.some((t) => /^Getting (ready|the listening model)|^Listening for ayah 1\. Click to stop$/.test(t)) && first.said.some((t) => t === "Following Al-Mulk, ayah 1. Click to stop"), first.said.join(" | "));
const now1 = await snap(q);
check("the mic button is on: five bars and the ayah's number, no words", (await mic().getAttribute("aria-pressed")) === "true" && now1.on && now1.bars === 5 && /^\d+$/.test(now1.num) && now1.text === now1.num, JSON.stringify(now1));
check("the number beside the bars is the ayah being followed", first.num.includes("1") && first.num.includes("2") && now1.said === `Following Al-Mulk, ayah ${now1.num}. Click to stop`, `${first.num.join(" ")}; ${now1.said}`);
check("there is no text bubble", first.bubbles === 0 && (await dock.locator(".bubble").count()) === 0, String(first.bubbles));
const words1 = first.lit.filter((k) => k.startsWith("67:1:")).map((k) => Number(k.split(":")[2]));
check("the words of 67:1 light one after another", words1.length >= 4 && words1.every((w, i) => i === 0 || w > words1[i - 1]) && words1[words1.length - 1] === stub.words["67:1"], words1.join(","));
check("it goes on to the next ayahs", first.lit.some((k) => k.startsWith("67:2:")) && first.said.includes("Following Al-Mulk, ayah 2. Click to stop"), first.said.join(" | "));
const litEl = await q.evaluate(() => {
  const m = /html (\[data-word-location[^\]]*\])\{background-color:color-mix/.exec(document.getElementById("hf-recite")?.textContent || "");
  const el = m && document.querySelector(m[1]);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { bg: getComputedStyle(el).backgroundColor, top: Math.round(r.top), h: innerHeight };
});
check("the lit word has a soft background and is on screen", litEl && litEl.bg !== "rgba(0, 0, 0, 0)" && litEl.top > 0 && litEl.top < litEl.h, JSON.stringify(litEl));
await q.screenshot({ path: path.join(SHOTS, "recite-1-following.png") });

// ---- 2. The recitation is in another surah: the page goes there and goes on listening
const bridge = ctx.pages().find((pg) => pg.url().startsWith("http://localhost:8765"));
check("the listening tab is open", !!bridge);
await bridge.evaluate(() => (window.__stub.pushed = [[36, 2], [36, 3], [36, 4], [36, 5], [36, 6]]));
// A new take reads the new script: stop and start again, as a learner who pauses would.
await dock.locator('.dock [data-act="recite"]').click();
await sleep(400);
const off1 = await snap(q);
check("stopped: nothing lit, and the button is the plain mic again", off1.lit === "" && !off1.on && off1.bars === 0 && off1.num === "" && off1.said === OFF && off1.text === "" && off1.bubbles === 0, JSON.stringify(off1));
await dock.locator('.dock [data-act="recite"]').click();
const visits = [];
q.on("framenavigated", (f) => f === q.mainFrame() && visits.push(f.url().replace("https://quran.com", "")));
// quran.com renames /36 to /ya-sin as it loads.
const SURAH_36 = /quran\.com\/(36|ya-sin)\?startingVerse=\d+/;
await q.waitForURL(SURAH_36, { timeout: 30000 }).catch(() => {});
check("the page went to surah 36", SURAH_36.test(q.url()), q.url());
await q.waitForSelector('[data-word-location^="36:"]', { timeout: 25000 }).catch(() => {});
await sleep(1500);
await q.evaluate(() => (window.__arrived = true)); // gone if the page loads again
const second = await watch(q, 14000);
console.log("      said:", second.said.join(" | "));
console.log("      lit:", second.lit.slice(0, 12).join(" "));
console.log("      visits:", visits.join(" → "), second.lost ? `(page not there for ${second.lost} samples)` : "");
check("listening goes on there without another click", second.said.some((t) => /^Following Ya-Sin, ayah \d+\. Click to stop$/.test(t)), second.said.join(" | "));
check("words of surah 36 are lit", second.lit.some((k) => k.startsWith("36:")), second.lit.slice(0, 6).join(" "));
// (quran.com itself rewrites ?startingVerse= as the page scrolls; that is not a jump.)
check("the page went there once and stayed", (await q.evaluate(() => window.__arrived === true)) && SURAH_36.test(q.url()), visits.slice(-3).join(" → "));
await q.screenshot({ path: path.join(SHOTS, "recite-2-jumped.png") });

// ---- 2b. In a session, in the Reading layout, the rest of the surah is dimmed: what is
// recited comes back to full ink while the microphone is on.
await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click();
await sleep(400);
const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
await worker.evaluate(() => chrome.storage.local.set({ plan: { chapter: 36, memorized: 9, goal: 83 }, sprint: { chapter: 36, from: 10, to: 11, done: 9, startedAt: Date.now() } }));
await q.goto("https://quran.com/36", { waitUntil: "domcontentloaded" });
await q.waitForSelector('[data-word-location^="36:2:"]', { timeout: 25000 });
await q.click('[data-testid="reading-button"]');
await q.waitForSelector('[class*="Line_container"] [data-word-location^="36:2:"]', { timeout: 20000 });
await sleep(1500);
const ink = (key) => q.evaluate((k) => { const el = document.querySelector(`[class*="Line_container"] [data-word-location^="${k}:"]`); return el ? Number(getComputedStyle(el).opacity) : null; }, key);
check("in a session, ayahs outside it are dimmed", (await ink("36:3")) === 0.3 && (await ink("36:7")) === 0.3, `${await ink("36:3")} ${await ink("36:7")}`);
await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click();
await q.waitForFunction(() => /Following Ya-Sin, ayah [3-6]\./.test(document.getElementById("hifz-focus-dock")?.shadowRoot.querySelector('.dock [data-act="recite"]')?.title || ""), null, { timeout: 30000 }).catch(() => {});
await sleep(900);
const lit3 = await ink("36:3");
const dim7 = await ink("36:7");
check("the ayahs being recited come back to full ink", lit3 === 1, String(lit3));
check("ayahs not recited stay dimmed", dim7 === 0.3, String(dim7));
await q.screenshot({ path: path.join(SHOTS, "recite-3-sprint.png") });
await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click();
await sleep(900);
check("with the microphone off they dim again", (await ink("36:3")) === 0.3, String(await ink("36:3")));
await worker.evaluate(() => chrome.storage.local.set({ sprint: null }));
await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click();
await sleep(1500);

// ---- 3. Stop
await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click();
await sleep(500);
const off3 = await snap(q);
check("stopped: the mic is off, nothing is lit and nothing is kept for later", off3.lit === "" && off3.said === OFF && off3.bars === 0 && (await q.evaluate(() => sessionStorage.getItem("hf-recite") === null)) && (await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').getAttribute("aria-pressed")) === "false", JSON.stringify(off3));
await q.reload({ waitUntil: "domcontentloaded" });
await sleep(4000);
check("after a reload it does not start listening again", (await q.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').getAttribute("aria-pressed")) === "false");

check("no page errors from Khalwa", errors.filter((e) => !/sequence/.test(e)).length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

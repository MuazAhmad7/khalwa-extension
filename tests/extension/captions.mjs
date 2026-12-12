// Quran captions on a page with a video, with a stand-in for the listening model that
// "hears" what the test tells it to: the first-use question, the ayah and translation over
// the video with the word being recited lit, pausing, closing, a video that isn't Quran,
// and giving way to another listener.
// Usage: node tests/extension/captions.mjs hifz-focus bridge <folder for screenshots>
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

// Three minutes of quiet noise as a WAV file: something for the video to play.
function wav(seconds) {
  const rate = 16000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    buf.writeInt16LE(Math.round(((seed / 0x7fffffff) * 2 - 1) * 2500 + Math.sin(i / 9) * 3000), 44 + i * 2);
  }
  return buf;
}
const SOUND = wav(180);

// The words of an ayah as captions.js counts them (a pause mark alone belongs to the word before).
const MARKS = /^[ؕ-ؚۖ-ۭ࣓-ࣿ]+$/;
const countWords = (text) => text.trim().split(/\s+/).filter((t) => t && !MARKS.test(t)).length;
const mulk = (await (await fetch("https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=67")).json()).verses;
const words = {};
for (const v of mulk.slice(0, 4)) words[v.verse_key] = countWords(v.text_uthmani);

const page = (title) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>html,body{margin:0;height:100%;background:#0b0c10;display:grid;place-items:center}
video{width:960px;height:540px;border-radius:14px;background:radial-gradient(120% 90% at 30% 20%,#c9a56b,#6b4a2a 45%,#1c1a22 100%)}</style>
<video src="/sound.wav" loop></video>`;

// The bridge with the stand-in SDK, and the pages with a video, on a port of the test's own.
const PORT = 8797;
const stub = { words, pushed: [[67, 1], [67, 2], [67, 3]] };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  if (url === "/sound.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": SOUND.length, "accept-ranges": "none" }).end(SOUND);
  if (url === "/quran.html") return res.writeHead(200, { "content-type": "text/html" }).end(page("Surah Al-Mulk, full recitation"));
  if (url === "/other.html") return res.writeHead(200, { "content-type": "text/html" }).end(page("Slow-cooked lamb, step by step"));
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-captions-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP video.test 127.0.0.1:${PORT}`,
    "--autoplay-policy=no-user-gesture-required",
  ],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));
let worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const extId = new URL(worker.url()).host;
const stored = (keys) => worker.evaluate((k) => chrome.storage.local.get(k), keys);

// What the strip shows, read from its shadow root.
const strip = (pg) =>
  pg.evaluate(() => {
    const host = document.getElementById("hifz-focus-captions");
    const s = host && host.shadowRoot.querySelector(".strip");
    if (!s) return { up: false };
    const text = (sel) => (s.querySelector(sel) ? s.querySelector(sel).textContent.trim() : "");
    const now = s.querySelector(".w.now");
    const r = s.getBoundingClientRect();
    const v = document.querySelector("video").getBoundingClientRect();
    return {
      up: s.classList.contains("in"),
      kind: s.querySelector(".inner").className.replace("inner", "").trim() || "ayah",
      where: text(".where"),
      words: s.querySelectorAll(".w").length,
      now: now ? [...s.querySelectorAll(".w")].indexOf(now) : -1,
      meaning: text(".tr .lines"),
      question: text(".q"),
      note: text(".note"),
      lens: (s.style.backdropFilter || "").includes("url("),
      inside: r.left >= v.left && r.right <= v.right && r.bottom <= v.bottom && r.top >= v.top,
      box: [Math.round(r.width), Math.round(r.height)],
    };
  });
// Samples the strip for a while: every place and lit word it showed.
async function watch(pg, ms) {
  const seen = { where: [], now: [], up: 0, down: 0 };
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const s = await strip(pg);
    if (s.up && s.kind === "ayah") {
      seen.up++;
      if (s.where && s.where !== seen.where[seen.where.length - 1]) seen.where.push(s.where);
      const key = `${s.where.split(" ").pop()}.${s.now + 1}`;
      if (s.now >= 0 && key !== seen.now[seen.now.length - 1]) seen.now.push(key);
      seen.last = s;
    } else seen.down++;
    await sleep(120);
  }
  return seen;
}
const bridgePage = () => ctx.pages().find((pg) => pg.url().startsWith("http://localhost:8765"));
const takes = async () => (bridgePage() ? bridgePage().evaluate(() => ({ sessions: window.__stub.sessions.length, pushed: window.__stub.sessions.reduce((a, s) => a + s.pushed, 0), reports: window.__stub.reports })) : { sessions: 0, pushed: 0, reports: [] });

// ---- 1. First use: a video with "Surah" in its title asks once
const q = await ctx.newPage();
await q.goto("http://video.test/quran.html");
await q.evaluate(() => document.querySelector("video").play());
await sleep(1500);
check("nothing is listened to before captions are turned on", !bridgePage() && !(await strip(q)).up);
await q.waitForFunction(() => document.getElementById("hifz-focus-captions")?.shadowRoot.querySelector(".strip.in .q"), null, { timeout: 8000 }).catch(() => {});
const asked = await strip(q);
check("the video asks whether to show captions", asked.up && asked.kind === "ask" && /recites Quran\?$/.test(asked.question), JSON.stringify(asked).slice(0, 200));
check("the question sits on the video", asked.inside, asked.box.join("x"));
await sleep(600);
await q.screenshot({ path: path.join(SHOTS, "captions-0-ask.png") });
await q.locator("#hifz-focus-captions").locator("button.yes").click();
const on = await stored(["captions", "captionsAsked"]);
check("Turn on saves the choice", on.captions === true && on.captionsAsked === true, JSON.stringify(on));

// ---- 2. The ayah and its translation, word by word
const first = await watch(q, 16000);
console.log("      places:", first.where.join(" | "));
console.log("      lit:", first.now.join(" "));
check("the ayah appears with its surah and number", first.where[0] === "Al-Mulk 67:1" || first.where[0] === "Al-Mulk 67:2", first.where.join(" | "));
check("it goes on through the next ayahs", first.where.length >= 2 && first.where.every((w) => /^Al-Mulk 67:[123]$/.test(w)));
const inOne = first.now.filter((k) => k.startsWith(`${first.where[1].split(" ").pop()}.`)).map((k) => Number(k.split(".")[1]));
check("the words of an ayah light one after another", inOne.length >= 4 && inOne.every((w, i) => i === 0 || w > inOne[i - 1]), inOne.join(","));
const s1 = first.last;
check("the ayah's own words are shown", s1 && s1.words === words[s1.where.split(" ").pop()], s1 && `${s1.words} words for ${s1.where}`);
check("the translation is under it", s1 && s1.meaning.length > 20 && !/<|foot_note/.test(s1.meaning), s1 && s1.meaning.slice(0, 70));
// The glass is cut to the strip's size: for a moment after an ayah of another height arrives it is
// plain softened glass, then it is cut again. So the lens is looked for over a second, not at one instant.
let lensUp = !!(s1 && s1.lens);
for (let i = 0; i < 12 && !lensUp; i++) { await sleep(150); lensUp = await q.evaluate(() => (document.getElementById("hifz-focus-captions").shadowRoot.querySelector(".strip").style.backdropFilter || "").includes("url(")); }
check("the strip sits inside the video, in the project's glass", s1 && s1.inside && lensUp, s1 && JSON.stringify({ box: s1.box, lens: lensUp }));
await q.screenshot({ path: path.join(SHOTS, "captions-1-ayah.png") });
check("the listening tab is pinned and in the background", !!bridgePage());

// ---- 3. Pausing keeps the ayah up and lets the listener go; playing picks it up again
await q.evaluate(() => document.querySelector("video").pause());
const before = await takes();
await sleep(4200);
const paused = await strip(q);
const during = await takes();
await sleep(1200);
const still = await takes();
check("paused: the ayah stays to be read", paused.up && paused.kind === "ayah", paused.where);
check("paused: no more sound goes to the listener", still.pushed === during.pushed, `${before.pushed} → ${during.pushed} → ${still.pushed}`);
check("the SDK was told which ayahs the take was followed through", during.reports.length >= 1 && during.reports[0][0] === 67 && during.reports[0][1] >= 1 && during.reports[0][2] <= 3, JSON.stringify(during.reports));
await q.evaluate(() => document.querySelector("video").play());
const resumed = await watch(q, 7000);
check("playing again goes on following", resumed.now.length >= 3, resumed.now.slice(0, 6).join(" "));

// ---- 4. Something else takes the listener (as the microphone on quran.com does): captions give way
const other = await ctx.newPage();
await other.goto(`chrome-extension://${extId}/listen/check.html`);
await other.evaluate(() => {
  window.__got = [];
  window.__mic = HFListen.connect((m) => window.__got.push(m.type + (m.error ? ":" + m.error.code : "")));
  window.__mic.send({ cmd: "start", sampleRate: 16000, follow: true });
});
await q.bringToFront();
await sleep(1500);
const gaveWay = await strip(q);
check("the captions give way and hide", !gaveWay.up, JSON.stringify(gaveWay).slice(0, 120));
// A polite start while the other holds the listener is refused.
const refused = await other.evaluate(async () => {
  const got = [];
  const c = HFListen.connect((m) => got.push(m.type + (m.error ? ":" + m.error.code : "")));
  c.send({ cmd: "start", sampleRate: 16000, follow: true, polite: true });
  await new Promise((r) => setTimeout(r, 800));
  c.close();
  return { got, first: window.__got };
});
check("a polite start is refused while another take runs", refused.got.includes("error:busy") && !refused.first.includes("taken"), JSON.stringify(refused));
await other.evaluate(() => window.__mic.close());
await other.close();
await q.bringToFront();
const back = await watch(q, 26000);
check("when the listener is free again the captions come back", back.up > 5 && back.where.length >= 1, `${back.where.join(" | ")} (up ${back.up}, down ${back.down})`);

// ---- 4b. Caption styles and tajweed colors (settings)
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(200); } return false; };
const look = () =>
  q.evaluate(() => {
    const s = document.getElementById("hifz-focus-captions").shadowRoot.querySelector(".strip");
    const cs = getComputedStyle(s);
    const w = s.querySelector(".w");
    const colors = new Set([...s.querySelectorAll(".ar .w span")].map((e) => getComputedStyle(e).color));
    return {
      cls: [...s.classList].filter((c) => c.startsWith("s-")).join(" "), radius: parseFloat(cs.borderTopLeftRadius), lens: (s.style.backdropFilter || "").includes("url("),
      backdrop: cs.backdropFilter, bg: cs.backgroundImage !== "none" || cs.backgroundColor !== "rgba(0, 0, 0, 0)", shadow: getComputedStyle(s.querySelector(".inner")).textShadow !== "none",
      wordBg: w ? getComputedStyle(w).backgroundColor : "", where: getComputedStyle(s.querySelector(".where")).display, words: s.querySelectorAll(".ar .w").length,
      tj: s.querySelector(".ar").classList.contains("tj"), runs: s.querySelectorAll(".ar .w span").length, colors: colors.size, text: s.querySelector(".ar").textContent.replace(/\s+/g, " ").trim(),
      up: s.classList.contains("in"), place: s.querySelector(".where").textContent.trim(),
    };
  });
const setStyle = async (values) => {
  await worker.evaluate((v) => chrome.storage.local.set(v), values);
  await sleep(1100);
  return look();
};
const glass0 = await look();
check("glass is the style to begin with", glass0.cls === "s-glass" && glass0.lens && glass0.where !== "none", JSON.stringify(glass0).slice(0, 200));
const bubble = await setStyle({ captionStyle: "bubble" });
check("Bubble: a rounder drop of glass, without the place line", bubble.cls === "s-bubble" && bubble.radius > glass0.radius && bubble.lens && bubble.where === "none" && bubble.up, JSON.stringify({ cls: bubble.cls, radius: bubble.radius, was: glass0.radius, lens: bubble.lens }));
await q.screenshot({ path: path.join(SHOTS, "captions-style-bubble.png") });
const bare = await setStyle({ captionStyle: "plain" });
check("Plain: only the words, with a shadow to read them by", bare.cls === "s-plain" && !bare.bg && !bare.lens && /none/.test(bare.backdrop) && bare.shadow && bare.up, JSON.stringify({ cls: bare.cls, bg: bare.bg, lens: bare.lens, backdrop: bare.backdrop }));
await q.screenshot({ path: path.join(SHOTS, "captions-style-plain.png") });
const classic = await setStyle({ captionStyle: "classic" });
check("Classic: black boxes behind the words", classic.cls === "s-classic" && !classic.bg && !classic.lens && /rgba\(0, 0, 0, 0\.8\)/.test(classic.wordBg) && classic.up, JSON.stringify({ cls: classic.cls, wordBg: classic.wordBg }));
await q.screenshot({ path: path.join(SHOTS, "captions-style-classic.png") });
let before4 = await setStyle({ captionStyle: "glass" });
if (!before4.lens) { await waitFor(async () => (await look()).lens, 3000); before4 = await look(); }
check("back to glass", before4.cls === "s-glass" && before4.lens && !before4.tj && before4.runs === 0, JSON.stringify({ cls: before4.cls, lens: before4.lens, tj: before4.tj, runs: before4.runs }));
await worker.evaluate(() => chrome.storage.local.set({ captionTajweed: true }));
const colored = await waitFor(async () => (await look()).tj, 9000);
const tj = await look();
check("tajweed colors: the same words, in more than one color", colored && tj.words === words[tj.place.split(" ").pop()] && tj.runs >= 2 && tj.colors >= 2, JSON.stringify({ tj: tj.tj, words: tj.words, runs: tj.runs, colors: tj.colors, place: tj.place }));
const plainText = (await (await fetch(`https://api.quran.com/api/v4/quran/verses/uthmani?verse_key=${tj.place.split(" ").pop()}`)).json()).verses[0].text_uthmani;
check("the colored text is the ayah's own text, letter for letter", tj.text.normalize("NFC") === plainText.replace(/\s+/g, " ").trim().normalize("NFC"), `${tj.text} | ${plainText}`);
await q.screenshot({ path: path.join(SHOTS, "captions-tajweed.png") });
await worker.evaluate(() => chrome.storage.local.set({ captionTajweed: false }));
check("turned off, the words are plain again", await waitFor(async () => !(await look()).tj && (await look()).runs === 0, 6000));

// ---- 4c. The caption's Arabic script (a setting): Uthmani, IndoPak, Amiri, Plain
const face = () =>
  q.evaluate(async () => {
    const s = document.getElementById("hifz-focus-captions").shadowRoot.querySelector(".strip");
    const ar = s.querySelector(".ar");
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, ""));
    // Is the first family named for the Arabic really drawn? Its width differs from the fallback's.
    const family = getComputedStyle(ar).fontFamily;
    const first = family.split(",")[0].trim().replace(/["']/g, "");
    const measure = (font) => { const c = document.createElement("canvas").getContext("2d"); c.font = `40px ${font}`; return c.measureText(ar.textContent.slice(0, 30)).width; };
    return { cls: [...s.classList].filter((c) => c.startsWith("f-")).join(" "), first, loaded, drawn: Math.abs(measure(`"${first}", monospace`) - measure("monospace")) > 1, text: ar.textContent.replace(/\s+/g, " ").trim(), words: s.querySelectorAll(".ar .w").length, tj: ar.classList.contains("tj"), place: s.querySelector(".where").textContent.trim(), up: s.classList.contains("in") };
  });
const uth = await face();
check("Uthmani is the script to begin with, in the typeface that comes with the extension", uth.cls === "f-uthmani" && uth.first === "HF Uthmanic Hafs" && uth.loaded.includes("HF Uthmanic Hafs") && uth.drawn, JSON.stringify({ cls: uth.cls, first: uth.first, loaded: uth.loaded, drawn: uth.drawn }));
await q.screenshot({ path: path.join(SHOTS, "captions-script-uthmani.png") });
await worker.evaluate(() => chrome.storage.local.set({ captionScript: "amiri" }));
check("Amiri: the same text in Amiri Quran", await waitFor(async () => { const f = await face(); return f.cls === "f-amiri" && f.first === "HF Amiri Quran" && f.loaded.includes("HF Amiri Quran") && f.drawn && f.up; }, 8000), JSON.stringify(await face()).slice(0, 300));
const ami = await face();
const uthText = async (key) => (await (await fetch(`https://api.quran.com/api/v4/quran/verses/uthmani?verse_key=${key}`)).json()).verses[0].text_uthmani.replace(/\s+/g, " ").trim();
check("and it is the ayah's Uthmani text", ami.text.normalize("NFC") === (await uthText(ami.place.split(" ").pop())).normalize("NFC"), ami.text);
await q.screenshot({ path: path.join(SHOTS, "captions-script-amiri.png") });
// IndoPak: the King Fahd Complex's own text in its own typeface, both inside the extension.
const fetched = [];
const noteUrl = (r) => fetched.push(r.url());
ctx.on("request", noteUrl);
await worker.evaluate(() => chrome.storage.local.set({ captionScript: "indopak", captionTajweed: true }));
check("IndoPak: in the King Fahd Complex's Nastaleeq typeface, without tajweed colors", await waitFor(async () => { const f = await face(); return f.cls === "f-indopak" && f.first === "HF KFGQPC Nastaleeq" && f.loaded.includes("HF KFGQPC Nastaleeq") && f.drawn && !f.tj && f.up && f.words > 0; }, 8000), JSON.stringify(await face()).slice(0, 300));
const ind = await face();
const indKey = ind.place.split(" ").pop().split(":").map(Number);
const book = await worker.evaluate(async () => (await fetch(chrome.runtime.getURL("text/indopak.json"))).json());
check("and it is the text that comes with the extension for that ayah, not the Uthmani text", ind.text === book.surahs[indKey[0] - 1][indKey[1] - 1] && ind.text.normalize("NFC") !== (await uthText(indKey.join(":"))).normalize("NFC"), `${ind.text} | ${book.surahs[indKey[0] - 1][indKey[1] - 1]}`);
check("that text is the whole Quran: 114 surahs, 6236 ayahs, none empty", book.surahs.length === 114 && book.surahs.flat().length === 6236 && book.surahs.flat().every((a) => typeof a === "string" && a.trim().length > 2), `${book.surahs.length} ${book.surahs.flat().length}`);
check("nothing was fetched from the internet for it: neither text nor typeface", !fetched.some((u) => /nastal|indopak|qurancomplex|fonts\./i.test(u) && !u.startsWith("chrome-extension://")), fetched.filter((u) => !u.startsWith("chrome-extension://")).slice(0, 5).join(" "));
ctx.off("request", noteUrl);
await q.screenshot({ path: path.join(SHOTS, "captions-script-indopak.png") });
await worker.evaluate(() => chrome.storage.local.set({ captionScript: "plain", captionTajweed: true }));
check("Plain: everyday spelling in the computer's own font, without tajweed colors", await waitFor(async () => { const f = await face(); return f.cls === "f-plain" && !/^HF /.test(f.first) && !f.tj && f.up && f.words > 0; }, 8000), JSON.stringify(await face()).slice(0, 300));
const pla = await face();
const plainKey = pla.place.split(" ").pop();
const imlaei = (await (await fetch(`https://api.quran.com/api/v4/quran/verses/imlaei?verse_key=${plainKey}`)).json()).verses[0].text_imlaei.replace(/\s+/g, " ").trim();
check("and it is quran.com's plain text of that ayah", pla.text.normalize("NFC") === imlaei.normalize("NFC") && pla.text.normalize("NFC") !== (await uthText(plainKey)).normalize("NFC"), `${pla.text} | ${imlaei}`);
await q.screenshot({ path: path.join(SHOTS, "captions-script-plain.png") });
await worker.evaluate(() => chrome.storage.local.set({ captionScript: "uthmani" }));
check("back to Uthmani, and the tajweed colors that were asked for come with it", await waitFor(async () => { const f = await face(); return f.cls === "f-uthmani" && f.tj; }, 9000), JSON.stringify(await face()).slice(0, 300));
await q.screenshot({ path: path.join(SHOTS, "captions-script-uthmani-tajweed.png") });
await worker.evaluate(() => chrome.storage.local.set({ captionTajweed: false }));
await waitFor(async () => !(await look()).tj, 6000);

// ---- 5. Closing, and turning a site off
await q.locator("#hifz-focus-captions").locator(".strip").hover();
await sleep(300);
await q.screenshot({ path: path.join(SHOTS, "captions-2-hover.png") });
await q.locator("#hifz-focus-captions").locator('button[data-do="close"]').click();
await sleep(900);
const chipOf = (pg = q) =>
  pg.evaluate(() => {
    const c = document.getElementById("hifz-focus-captions").shadowRoot.querySelector(".chip");
    const r = c.getBoundingClientRect();
    const v = document.querySelector("video").getBoundingClientRect();
    return { up: c.classList.contains("in"), live: c.classList.contains("live"), wait: c.classList.contains("wait"), label: c.querySelector(".lbl").textContent, bars: c.querySelectorAll(".wv i").length, inside: r.left >= v.left && r.right <= v.right && r.bottom <= v.bottom && r.top >= v.top };
  });
const afterClose = await takes();
await sleep(4000);
const later = await takes();
const folded = await chipOf();
check("closed: the strip folds into a chip on the video", !(await strip(q)).up && folded.up && folded.inside && folded.bars === 5, JSON.stringify(folded));
check("the chip names the ayah being recited, and it goes on listening", folded.live && /^Al-Mulk 67:\d+$/.test(folded.label) && later.pushed > afterClose.pushed, `${folded.label}, ${afterClose.pushed} → ${later.pushed}`);
await q.screenshot({ path: path.join(SHOTS, "captions-3-chip.png") });
await q.locator("#hifz-focus-captions").locator(".chip").click();
const reopened = await watch(q, 5000);
const beside = await chipOf();
check("clicking the chip brings the ayah back, and the icon stays beside it", reopened.up > 5 && reopened.where.length >= 1 && beside.up && beside.label === "" && beside.live, `${reopened.where.join(" | ")} (up ${reopened.up})`);
// Folded away again, and then another video starts in the same player: captions are open on it.
await q.locator("#hifz-focus-captions").locator(".strip").hover();
await q.locator("#hifz-focus-captions").locator('button[data-do="close"]').click();
await sleep(700);
check("folded again", (await chipOf()).up && !(await strip(q)).up);
await q.evaluate(() => {
  const v = document.querySelector("video");
  v.load();
  return v.play();
});
const next = await watch(q, 14000);
check("a new video opens with its captions showing, not folded", next.where.length >= 1 && (await chipOf()).label === "", `${next.where.join(" | ")} (up ${next.up})`);

// ---- 6. A video that isn't Quran: nothing shows, and it is only listened to in a short probe
// (In this test browser a tab in the background still counts as visible, so the first
// page's video is paused: in Chrome proper, a background tab isn't listened to.)
await q.evaluate(() => document.querySelector("video").pause());
await sleep(4500);
await bridgePage().evaluate(() => (window.__stub.pushed = []));
const plain = await ctx.newPage();
await plain.goto("http://video.test/other.html");
await plain.evaluate(() => document.querySelector("video").play());
const t0 = await takes();
await sleep(1500);
const trying = await chipOf(plain);
check("the icon is on a video from the start, and says it is listening", trying.up && trying.wait && trying.label === "Listening" && trying.inside, JSON.stringify(trying));
await plain.screenshot({ path: path.join(SHOTS, "captions-4-listening.png") });
const nothing = await watch(plain, 10500);
const t1 = await takes();
check("a video that isn't Quran is listened to", t1.pushed > t0.pushed, `${t0.pushed} → ${t1.pushed}`);
check("nothing is shown for it", nothing.up === 0 && !(await plain.evaluate(() => !!document.getElementById("hifz-focus-captions")?.shadowRoot.querySelector(".strip.in"))));
// Its probe is 20 seconds from when it could begin: wait for it to end, then see that it stays ended.
let t2 = await takes();
let t3 = t2;
for (let i = 0; i < 12; i++) {
  await sleep(3000);
  t3 = await takes();
  if (t3.pushed === t2.pushed) break;
  t2 = t3;
}
await sleep(4000);
const t4 = await takes();
check("after its probe the listening stops", t3.pushed === t2.pushed && t4.pushed === t3.pushed && t3.pushed - t0.pushed < 16000 * 2 * 26, `${t1.pushed} → ${t2.pushed} → ${t3.pushed} → ${t4.pushed}`);
const notQuran = await chipOf(plain);
check("then the icon says it is not Quran", notQuran.up && !notQuran.wait && !notQuran.live && notQuran.label === "Not Quran", JSON.stringify(notQuran));
check("no ayahs are reported for it", t3.reports.every((r) => r[0] === 67), JSON.stringify(t3.reports));

// The first page again, with a new video.
await bridgePage().evaluate(() => (window.__stub.pushed = null));
await plain.close();
await q.bringToFront();
await q.reload();
await q.evaluate(() => document.querySelector("video").play());
const again = await watch(q, 12000);
check("a reloaded page is captioned again without asking", again.where.length >= 1, again.where.join(" | "));
await q.locator("#hifz-focus-captions").locator(".strip").hover();
check("the strip has no button that turns a site off", (await q.locator("#hifz-focus-captions").locator('button[data-do="site"]').count()) === 0 && (await q.locator("#hifz-focus-captions").locator('button[data-do="close"]').count()) === 1);

// ---- 7. Settings
await worker.evaluate(() => chrome.storage.local.set({ plan: { chapter: 67, memorized: 0, goal: 30 } }));
const popup = await ctx.newPage();
await popup.goto(`chrome-extension://${extId}/popup.html`);
await sleep(800);
const rows = await popup.evaluate(() => {
  const open = document.querySelector('[data-act="settings"]');
  if (open) open.click();
  return new Promise((r) => setTimeout(() => r({ opened: !!open, captions: !!document.querySelector('input[data-set="captions"]'), checked: document.querySelector('input[data-set="captions"]')?.checked, translation: !!document.querySelector('input[data-set="captionTranslation"]'), scripts: [...document.querySelectorAll('button[data-act="cscript"]')].map((b) => b.textContent.trim() + (b.getAttribute("aria-pressed") === "true" ? "*" : "")).join("|") }), 600));
});
check("settings have the captions rows, showing it is on", rows.captions && rows.checked === true && rows.translation, JSON.stringify(rows));
check("and a row for the Arabic script", rows.scripts === "Uthmani*|IndoPak|Amiri|Plain", rows.scripts);
await popup.locator('button[data-act="cscript"][data-script="plain"]').click();
await sleep(500);
const afterPick = await popup.evaluate(async () => ({ stored: (await chrome.storage.local.get("captionScript")).captionScript, pressed: document.querySelector('button[data-act="cscript"][aria-pressed="true"]')?.dataset.script, tajweedOff: document.querySelector('input[data-set="captionTajweed"]')?.disabled }));
check("choosing Plain there is kept, and tajweed colors are greyed out with it", afterPick.stored === "plain" && afterPick.pressed === "plain" && afterPick.tajweedOff === true, JSON.stringify(afterPick));
await popup.locator('button[data-act="cscript"][data-script="uthmani"]').click();
await sleep(400);
await popup.screenshot({ path: path.join(SHOTS, "captions-3-settings.png") });

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
// One take in this test is not a video's: the one another page starts, above, to see the captions give way.
const hows = await bridgePage().evaluate(() => window.__stub.sessions.map((x) => x.how).filter(Boolean)).catch(() => null);
check("nothing of a video's sound is kept by the SDK: every video take was ended with cancel", !!hows && hows.length > 3 && hows.filter((h) => h === "finish").length === 1, JSON.stringify(hows));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

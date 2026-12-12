// Captions for sound without a picture: an <audio> player on a page, and a player the page
// keeps to itself that plays one short clip after another (ayah by ayah). The caption sits at
// the bottom of the window, and the clips are followed as one recitation, in one take.
// Usage: node tests/extension/audio.mjs hifz-focus bridge <folder for screenshots>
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
const CLIP = wav(4); // one short clip, like one ayah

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
const PORT = 8799;
const stub = { words, pushed: [[67, 1], [67, 2], [67, 3]] };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  if (url === "/sound.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": SOUND.length, "accept-ranges": "none" }).end(SOUND);
  if (url === "/clip.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": CLIP.length, "accept-ranges": "none" }).end(CLIP);
  // A player the page keeps to itself, one clip after another, the way ayah-by-ayah players do.
  if (url === "/loose.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Surah Al-Mulk, ayah by ayah</title><body style="margin:0;height:100vh;background:#f4f1ea;font:18px Georgia"><p style="padding:40px">An audio player with nothing to look at.</p>
<script>window.played = 0; window.go = (reuse) => { let a = new Audio(); const next = () => { if (!reuse) a = new Audio(); a.src = "/clip.wav?" + window.played++; a.onended = () => setTimeout(next, 250); a.play(); }; next(); window.stop = () => { a.onended = null; a.pause(); }; };</script>`);
  if (url === "/audio.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Surah Al-Mulk mp3</title><body style="margin:0;height:100vh;background:#10131c"><audio controls src="/sound.wav" style="margin:40px"></audio>`);
  if (url === "/quran.html") return res.writeHead(200, { "content-type": "text/html" }).end(page("Surah Al-Mulk, full recitation"));
  if (url === "/other.html") return res.writeHead(200, { "content-type": "text/html" }).end(page("Slow-cooked lamb, step by step"));
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-audio-")), {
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
    const v = (document.querySelector("video") || document.documentElement).getBoundingClientRect();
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

const GAP = 4000;
await worker.evaluate(() => chrome.storage.local.set({ captions: true, captionsAsked: true }));
const placed = (pg) => pg.evaluate(() => { const s = document.getElementById("hifz-focus-captions").shadowRoot.querySelector(".strip"); const r = s.getBoundingClientRect(); return { bottom: Math.round(innerHeight - r.bottom), mid: Math.round((r.left + r.right) / 2 - innerWidth / 2) }; });

// ---- 1. An <audio> player on the page
const a = await ctx.newPage();
await a.goto("http://video.test/audio.html");
await a.evaluate(() => document.querySelector("audio").play());
const one = await watch(a, 14000);
console.log("      places:", one.where.join(" | "));
check("an audio player is captioned", one.where.length >= 1 && /^Al-Mulk 67:[123]$/.test(one.where[0]), one.where.join(" | "));
const at1 = await placed(a);
check("its caption sits at the bottom middle of the window", Math.abs(at1.mid) <= 2 && at1.bottom >= 10 && at1.bottom <= 40, JSON.stringify(at1));
await a.screenshot({ path: path.join(SHOTS, "audio-1-player.png") });
await a.close();
await sleep(800);

// ---- 2. A player that is not on the page, a new one for every clip
for (const reuse of [false, true]) {
  const before = (await takes()).sessions;
  const l = await ctx.newPage();
  await l.goto("http://video.test/loose.html");
  await l.evaluate((reuse) => window.go(reuse), reuse);
  const seen = await watch(l, 26000);
  console.log(`      ${reuse ? "one player, clip after clip" : "a new player for every clip"}:`, seen.where.join(" | "), `(${await l.evaluate(() => window.played)} clips)`);
  check(`${reuse ? "one hidden player whose clip changes" : "hidden players, one for each clip"}: the ayah is shown`, seen.where.length >= 2 && seen.where.every((w) => /^Al-Mulk 67:[123]$/.test(w)), seen.where.join(" | "));
  const after = await takes();
  check("the clips are followed in one take, not one for each clip", after.sessions - before <= 2, `${after.sessions - before} takes for ${await l.evaluate(() => window.played)} clips`);
  // Once the caption is up it stays up from clip to clip.
  const late = await watch(l, 9000);
  check("the caption stays up between clips", late.up > 0 && late.down <= 3, `${late.up} up, ${late.down} down`);
  if (!reuse) await l.screenshot({ path: path.join(SHOTS, "audio-2-loose.png") });
  await l.evaluate(() => window.stop());
  await sleep(GAP + 1500);
  const gone = await strip(l);
  check("when the clips stop, the caption goes", !gone.up, JSON.stringify(gone).slice(0, 80));
  await l.close();
  await sleep(800);
}

// ---- 3. A short sound alone is left alone
const s = await ctx.newPage();
await s.goto("http://video.test/loose.html");
const t0 = (await takes()).sessions;
await s.evaluate(() => { const a = new Audio("/clip.wav"); a.play(); });
await sleep(7000);
check("one short sound alone is not listened to", (await takes()).sessions === t0 && !(await strip(s)).up);

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

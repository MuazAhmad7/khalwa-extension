// Tests the listening plumbing end to end without Quran Lab: the extension's check page,
// the background worker, the listening tab (the bridge page with the extension's listener
// in it) and the audio tap, with a stand-in SDK. Usage: node plumbing-test.mjs <extension dir> <bridge dir> <shots dir>
import { createRequire } from "module";
import os from "os";
import fs from "fs";
import path from "path";
import http from "http";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, BRIDGE, SHOTS] = process.argv.slice(2).map((a) => path.resolve(a));
const HERE = path.dirname(new URL(import.meta.url).pathname);
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The bridge, served from this computer on a port of the test's own, with the config the test
// wants. The test browser is told to reach "localhost:8765" there, so a bridge the developer is
// serving on 8765 is left alone and is never the one tested.
const PORT = 8799;
let config = { key: "", extensions: [] };
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/config.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(`window.HF_BRIDGE = ${JSON.stringify(config)};`);
  if (url === "/stub-loader.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(fs.readFileSync(path.join(HERE, "stub-loader.js")));
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" }).end(fs.readFileSync(file));
});

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz40-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 900, height: 760 },
  deviceScaleFactor: 2,
  permissions: ["clipboard-read", "clipboard-write"],
  args: [
    `--disable-extensions-except=${EXT}`,
    `--load-extension=${EXT}`,
    `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP 127.0.0.1 127.0.0.1:${PORT}`,
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = sw.url().split("/")[2];
const errors = [];
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};

const CHECK = `chrome-extension://${extId}/listen/check.html`;
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
await p.goto(CHECK);
const state = (name) => p.locator(`[data-step="${name}"]`).evaluate((li) => [li.dataset.state || "", li.querySelector("span").textContent]);
// The listening tab as the extension sees it, or null.
const listenerTab = () =>
  sw.evaluate(async () => {
    const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
    const tab = id == null ? null : await chrome.tabs.get(id).catch(() => null);
    return tab && { url: tab.url, pinned: tab.pinned, active: tab.active, autoDiscardable: tab.autoDiscardable };
  });
const bridgeTabs = () => sw.evaluate(async () => (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl || "").startsWith("http://localhost:8765")).length);
const closeListener = () =>
  sw.evaluate(async () => {
    const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
    if (id != null) await chrome.tabs.remove(id).catch(() => {});
  });
const done = () => p.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 40000 });
const run = async () => {
  await p.click("#run");
  await done();
};

// ---- 1. The bridge isn't being served
check("no listening tab before anything asks", (await listenerTab()) === null && (await bridgeTabs()) === 0);
await run();
let s = await state("page");
check("bridge down: the page step fails and says why", s[0] === "fail" && /did not answer/.test(s[1]) && /served/.test(s[1]), s[1]);
check("bridge down: later steps are left alone", (await state("model"))[0] === "");
check("bridge down: no broken tab is left behind", (await listenerTab()) === null && (await bridgeTabs()) === 0);
await p.screenshot({ path: path.join(SHOTS, "check-bridge-down.png") });

// ---- 2. Served, but no key yet
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
await run();
s = await state("page");
check("no key: the listening page answers", s[0] === "ok" && /^Answering at http:\/\/localhost:8765, in a (visible|background) tab$/.test(s[1]), s[1]);
let tab = await listenerTab();
check("the listening tab is pinned, in the background and kept from being discarded", tab && tab.url === "http://localhost:8765/" && tab.pinned && !tab.active && tab.autoDiscardable === false, JSON.stringify(tab));
s = await state("model");
check("no key: the model step says to add the key", s[0] === "fail" && /No key yet/.test(s[1]) && /config\.js/.test(s[1]), s[1]);
let report = await p.evaluate(() => report);
check("the listening page is a tab of its own, not embedded", report.page.top === true && typeof report.page.visible === "boolean", JSON.stringify(report.page));
await p.screenshot({ path: path.join(SHOTS, "check-no-key.png") });

// ---- 3. A key the SDK refuses
config = { key: "nope", extensions: [], loader: "/stub-loader.js" };
await p.close();
await closeListener();
const q = await ctx.newPage();
// This test browser has no way to answer a microphone prompt on an extension page, so the
// page gets a tone in place of the microphone; everything after getUserMedia is the real path.
await q.addInitScript(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext();
    const osc = ac.createOscillator();
    const out = ac.createMediaStreamDestination();
    osc.connect(out);
    osc.start();
    return out.stream;
  };
});
q.on("pageerror", (e) => errors.push(e.message));
q.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
await q.goto(CHECK);
const st = (name) => q.locator(`[data-step="${name}"]`).evaluate((li) => [li.dataset.state || "", li.querySelector("span").textContent]);
const runQ = async () => {
  await q.click("#run");
  await q.waitForFunction(() => !document.getElementById("run").disabled, null, { timeout: 40000 });
};
await runQ();
s = await st("model");
check("refused key: the SDK's message and fix are shown", s[0] === "fail" && /not a Quran Lab key/.test(s[1]) && /sdk\.quranlab\.ai/.test(s[1]), s[1]);

// ---- 4. Everything works (stand-in SDK)
config = { key: "qlk_v1_test", extensions: [], loader: "/stub-loader.js" };
await closeListener();
await q.reload();
await runQ();
for (const name of ["page", "model", "clip", "text"]) {
  s = await st(name);
  check(`all good: ${name} passes`, s[0] === "ok", s[1]);
}
report = await q.evaluate(() => report);
check("the model's details come through", report.model.version === "4.0-stub" && report.model.tokens.count === 38 && report.model.tokens.names.length === 38 && report.model.chunkMs === 320);
check("the sample clip's chunks come through", report.clip.chunks === 10 && report.clip.frames === 80 && report.clip.classes === 38 && /s9$/.test(report.clip.text), JSON.stringify(report.clip));
check("the ayah's sounds come through", report.text.words === 4 && report.text.units === 23, JSON.stringify(report.text));
check("no errors in the report", report.errors.length === 0);
check("the microphone button is enabled once the model is ready", await q.locator("#mic").isEnabled());
await q.screenshot({ path: path.join(SHOTS, "check-all-good.png") });
await q.emulateMedia({ colorScheme: "dark" });
await q.screenshot({ path: path.join(SHOTS, "check-all-good-dark.png") });
await q.emulateMedia({ colorScheme: "light" });

await q.click("#copy");
const copied = await q.evaluate(() => navigator.clipboard.readText()).catch(() => "");
check("Copy report copies the report", copied.includes('"version": "4.0-stub"'), copied.slice(0, 40));

// ---- 5. The microphone, through the tap
await q.click("#mic");
await q.waitForFunction(() => report.mic && report.mic.chunks >= 6, null, { timeout: 15000 }).catch(() => {});
const micChunks = await q.evaluate(() => (report.mic ? report.mic.chunks : -1));
check("microphone: pieces reach the model and come back", micChunks >= 6, micChunks);
check("microphone: the button turns into Stop", (await q.locator("#mic").textContent()) === "Stop");
await q.screenshot({ path: path.join(SHOTS, "check-mic.png") });

// ---- 6. Someone else starts listening: the microphone here lets go
const r = await ctx.newPage();
await r.goto(CHECK);
await r.evaluate(async () => {
  window.got = [];
  window.l = HFListen.connect((m) => window.got.push(m));
  window.l.send({ cmd: "start", sampleRate: 16000 });
});
await q.waitForFunction(() => document.getElementById("mic").textContent === "Use microphone", null, { timeout: 5000 }).catch(() => {});
check("a new listener takes over: the first one stops", (await q.locator("#mic").textContent()) === "Use microphone");
await sleep(300);
check("the new listener's take started", await r.evaluate(() => window.got.some((m) => m.type === "started" && m.value.take > 0)));

// ---- 6b. Following: a take that recites 36:1-6 (the stand-in's second clip) is found and followed
const places = await r.evaluate(async () => {
  window.got.length = 0;
  window.l.send({ cmd: "start", clip: 1, follow: true });
  const until = Date.now() + 15000;
  while (Date.now() < until && !window.got.some((m) => m.type === "event" && m.event.type === "ended")) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 300));
  return { places: window.got.filter((m) => m.type === "place"), errors: window.got.filter((m) => m.type === "error"), heard: window.got.filter((m) => m.type === "heard").length };
});
const shownAyahs = [...new Set(places.places.filter((p) => p.visible).map((p) => `${p.surah}:${p.ayah}`))];
check("following: the take's place in the text reaches the client", shownAyahs.length >= 3 && shownAyahs.every((k) => k.startsWith("36:")) && shownAyahs[shownAyahs.length - 1] === "36:6", `${shownAyahs.join(" ")} (${places.places.length} place messages, ${places.heard} pieces)`);
check("following: words count up inside an ayah", (() => { const w = places.places.filter((p) => p.visible && p.surah === 36 && p.ayah === 5).map((p) => p.word); return w.length >= 2 && w.every((x, i) => i === 0 || x > w[i - 1]); })(), places.places.filter((p) => p.visible && p.ayah === 5).map((p) => p.word).join(","));
check("following: no errors", places.errors.length === 0, JSON.stringify(places.errors).slice(0, 200));
const notFollowed = await r.evaluate(async () => {
  window.got.length = 0;
  window.l.send({ cmd: "start", clip: 1 });
  const until = Date.now() + 15000;
  while (Date.now() < until && !window.got.some((m) => m.type === "event" && m.event.type === "ended")) await new Promise((r) => setTimeout(r, 100));
  return window.got.filter((m) => m.type === "place").length;
});
check("a take that did not ask to be followed gets no place", notFollowed === 0, notFollowed);
await r.evaluate(() => window.l.send({ cmd: "start", sampleRate: 16000 }));
await sleep(300);

// ---- 7. The tap on a playing <audio>: 16 kHz, mono, 320 ms pieces, the right pitch
const tap = await r.evaluate(async () => {
  // three seconds of a 440 Hz tone at 44.1 kHz stereo, as a WAV file
  const rate = 44100, secs = 3, n = rate * secs;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 4, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { const x = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000); v.setInt16(44 + i * 4, x, true); v.setInt16(46 + i * 4, x, true); }
  const audio = new Audio(URL.createObjectURL(new Blob([buf], { type: "audio/wav" })));
  document.body.appendChild(audio);
  await audio.play();
  const track = HFTap.trackOf(audio);
  if (!track) return { error: "no track" };
  const pieces = [];
  let ended = false;
  const t = HFTap.open(track, (pcm, level) => pieces.push({ pcm, level }), () => (ended = true));
  await new Promise((r) => setTimeout(r, 2200));
  t.stop();
  // decode the pieces and count upward zero crossings
  let samples = 0, crossings = 0, last = 0, peak = 0;
  for (const { pcm } of pieces) {
    const bin = atob(pcm);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const s16 = new Int16Array(bytes.buffer);
    for (const x of s16) { if (last <= 0 && x > 0) crossings++; last = x; samples++; peak = Math.max(peak, Math.abs(x)); }
  }
  return { pieces: pieces.length, samples, hz: crossings / (samples / 16000), peak, level: pieces.length ? pieces[pieces.length - 1].level : 0, paused: audio.paused, sizes: [...new Set(pieces.map((p) => p.pcm.length))] };
});
check("tap: a playing <audio> gives a track", !tap.error, JSON.stringify(tap));
check("tap: about real time's worth of 320 ms pieces", tap.pieces >= 5 && tap.pieces <= 8 && tap.samples === tap.pieces * 5120, `${tap.pieces} pieces`);
check("tap: the tone comes out at the right pitch after resampling", Math.abs(tap.hz - 440) < 6, tap.hz && tap.hz.toFixed(1));
check("tap: the level is the tone's, not clipped", tap.peak > 9000 && tap.peak < 13500 && tap.level > 0.2 && tap.level < 0.32, `${tap.peak} ${tap.level && tap.level.toFixed(3)}`);
check("tap: the audio keeps playing", tap.paused === false);

// ---- 8. Pushed audio reaches the SDK at the rate we said
await r.evaluate(() => {
  const pcm = new Int16Array(5120 * 3).fill(8000);
  const bytes = new Uint8Array(pcm.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  window.got.length = 0;
  window.l.send({ cmd: "audio", pcm: btoa(bin) });
});
await r.waitForFunction(() => window.got.filter((m) => m.type === "heard").length >= 3, null, { timeout: 5000 }).catch(() => {});
const heard = await r.evaluate(() => window.got.filter((m) => m.type === "heard"));
check("three chunks of sound in, three chunks heard", heard.length === 3 && heard.every((m) => m.speech && m.frames === 8 && m.classes === 38), JSON.stringify(heard.map((m) => [m.index, m.speech])));
check("no text is sent unless asked for", heard.every((m) => m.text === undefined));

// ---- 9. Closing the page ends its take
await r.close();
await sleep(300);
const still = await q.evaluate(async () => {
  const got = [];
  const l = HFListen.connect((m) => got.push(m));
  l.send({ cmd: "ping" });
  await new Promise((r) => setTimeout(r, 400));
  l.close();
  return got;
});
check("the listener still answers after a page went away", still.some((m) => m.type === "info" && m.value.origin === "http://localhost:8765"));
check("every client shares the one listening tab", (await bridgeTabs()) === 1);

// ---- 9b. The listening tab is closed under a running microphone: it lets go, and the next run reopens the tab
await q.click("#mic");
await q.waitForFunction(() => document.getElementById("mic").textContent === "Stop", null, { timeout: 5000 }).catch(() => {});
await closeListener();
await q.waitForFunction(() => document.getElementById("mic").textContent === "Use microphone", null, { timeout: 5000 }).catch(() => {});
check("tab closed: the microphone stops", (await q.locator("#mic").textContent()) === "Use microphone");
await runQ();
check("tab closed: the next check opens it again and passes", (await st("text"))[0] === "ok" && (await bridgeTabs()) === 1, (await st("text"))[1]);

// ---- 10. A page that isn't the extension can't command the bridge
const web = await ctx.newPage();
await web.goto("http://localhost:8765/");
const outsider = await web.evaluate(async () => {
  const got = [];
  addEventListener("message", (e) => got.push(e.data));
  const f = document.createElement("iframe");
  f.src = "http://127.0.0.1:8765/"; // another origin embedding the bridge
  document.body.appendChild(f);
  await new Promise((r) => (f.onload = r));
  f.contentWindow.postMessage({ hf: 1, id: 1, cmd: "open" }, "*");
  await new Promise((r) => setTimeout(r, 500));
  return got.filter((m) => m && m.type === "reply");
});
check("another website embedding the bridge gets no answer", outsider.length === 0, JSON.stringify(outsider));

// ---- 11. A listening tab left from before the extension was reloaded (its listener is dead)
// is closed when the next one opens; a tab somebody opened on that address by hand stays.
// (A real reload unloads the extension in this browser, so the leftover is made by hand.)
await closeListener();
const leftover = ctx.waitForEvent("page");
await sw.evaluate(() => chrome.tabs.create({ url: "http://localhost:8765/", active: false, pinned: true }));
const old = await leftover;
await new Promise((r) => setTimeout(r, 1200));
const answered = await q.evaluate(async () => {
  const got = [];
  const l = HFListen.connect((m) => got.push(m));
  l.send({ cmd: "ping" });
  for (let i = 0; i < 60 && !got.some((m) => m.cmd === "ping"); i++) await new Promise((r) => setTimeout(r, 250));
  l.close();
  return got.some((m) => m.type === "info" && m.cmd === "ping");
});
check("and the new listening tab answers", answered);
const pinnedNow = await sw.evaluate(async () => (await chrome.tabs.query({ pinned: true })).filter((t) => (t.url || "").startsWith("http://localhost:8765/")).length);
check("a listening tab left from before is closed when the next one opens", old.isClosed() && pinnedNow === 1, JSON.stringify({ closed: old.isClosed(), pinnedNow }));
check("a tab opened on that address by hand is left alone", !web.isClosed() && web.url().startsWith("http://localhost:8765/"), web.url());

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

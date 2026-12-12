// What the engine gets to read when the follower loses the place before an ayah's end.
//   - an ayah said to its end with its last word in other sounds is read and marked, soon;
//   - an ayah that stopped before its last word is not read, and the page says why, once;
//   - the set chosen in the settings ("How much is marked") is the one the engine reads at.
// Usage: node tests/extension/tail.mjs hifz-focus bridge <folder for screenshots>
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

// Quran Lab's published cases for model 4.0.0: the readings of real recitations of 112:1
// (one as the ayah has it, one with a vowel and a letter changed) and of 112:2.
const VECTORS = path.join(LISTEN, "fixtures/engine-vectors");
const index = JSON.parse(fs.readFileSync(path.join(VECTORS, "index.json"), "utf8"));
const file = index.files.find((f) => f.version === "4.0.0");
const vectors = JSON.parse(fs.readFileSync(path.join(VECTORS, `${file.calibration_sha256}.json`), "utf8"));
const context = vectors.model.default_context;
const caseOf = (clip, kind) => vectors.cases.find((c) => c.clip === clip && c.kind === kind && c.context === context && c.heads);
const heads = (c) => Object.fromEntries(Object.entries(c.heads).map(([name, h]) => [name, { frames: h.frames, classes: h.classes, b64: h.float32le_base64 }]));
const clean1 = caseOf("Husary_112001", "clean");
const changed1 = caseOf("Husary_112001_vsub2", "planted");
const clean2 = caseOf("Abdul_112002", "clean");
const names = JSON.parse(fs.readFileSync(path.join(LISTEN, "fixtures/reference.json"), "utf8")).tokens.names;

const PORT = 8789;
const stub = {
  words: {},
  pushed: [],
  once: true,
  gap: 30,
  units: { "112:1": clean1.input.units, "112:2": clean2.input.units },
  names,
  context,
  calibration: { json: vectors.calibration, sha256: file.calibration_sha256 },
};
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  const f = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!f.startsWith(BRIDGE) || !fs.existsSync(f)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-tail-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  permissions: ["microphone"],
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}`, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));
const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const store = (keys) => worker.evaluate((k) => chrome.storage.local.get(k), keys);
await worker.evaluate(() => chrome.storage.local.set({ plan: { chapter: 112, memorized: 0, goal: 4 }, captionsAsked: true }));

const q = await ctx.newPage();
await q.goto("https://quran.com/112", { waitUntil: "domcontentloaded", timeout: 40000 });
await q.waitForSelector('[data-word-location^="112:1:"]', { timeout: 25000 });
await sleep(2500);
await q.evaluate(() => document.querySelector('[class*="floatingReaderPrompt"]')?.remove());
const dock = q.locator("#hifz-focus-dock");
const bridgePage = async () => {
  for (let i = 0; i < 80; i++) {
    const pg = ctx.pages().find((p) => p.url().startsWith("http://localhost"));
    if (pg) return pg;
    await sleep(250);
  }
  return null;
};
const blurOf = (loc) => q.evaluate((loc) => getComputedStyle(document.querySelector(`[data-word-location="${loc}"]`)).filter, loc);
const cssOf = () => q.evaluate(() => (document.getElementById("hf-recite") || {}).textContent || "");
const micOn = () => dock.locator('.dock [data-act="recite"]').getAttribute("aria-pressed");
const waitFor = async (fn, ms = 20000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return true;
    await sleep(200);
  }
  return false;
};

const noteNow = () => q.evaluate(() => {
  const host = document.getElementById("hifz-focus-note");
  const n = host && host.shadowRoot.querySelector(".n");
  return n ? { on: n.classList.contains("on"), text: n.textContent.replace(/\s+/g, " ").trim() } : { on: false, text: "" };
});
const feedbacks = async () => (await bridgePage()).evaluate(() => window.__stub.sessions.length);
const hearing = () => dock.locator(".dock .mic.on .wv i").count().then((n) => n === 5);

// The eye and the microphone on.
stub.pushed = [[112, 1, "wrongLast"]];
await dock.locator('.dock [data-act="test"]').click();
await sleep(500);
const bridge = await bridgePage();
await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });

// ---- 1. The ayah said to its end, its last word with other sounds
await bridge.evaluate((h) => { window.__stub.pushed = [[112, 1, "wrongLast"]]; window.__stub.finishHeads = [h]; }, heads(changed1));
await dock.locator('.dock [data-act="recite"]').click();
check("listening", await waitFor(hearing));
const t1 = Date.now();
const marked = await waitFor(async () => /112:1:\d"\]\{background-image:radial-gradient/.test(await cssOf()), 15000);
const took = (Date.now() - t1) / 1000;
// (The ayah is about 2 s of voice here, and the model stand-in opens in about 1 s.)
check("an ayah whose last word could not be followed is still read, and marked", marked, (await cssOf()).slice(-200));
check("the marks come soon after the voice stops, not after the long wait", marked && took < 7.5, `${took.toFixed(1)} s after the microphone was turned on`);
check("it does not count as memorized", (await store("plan")).plan.memorized === 0);
await q.screenshot({ path: path.join(SHOTS, "tail-1-marked.png") });
await dock.locator('.dock [data-act="recite"]').click();
await sleep(1500);

// ---- 2. The reciter stops before the last word: nothing is read, and the page says why
await worker.evaluate(() => chrome.storage.local.set({ marks: {} }));
await sleep(400);
await bridge.evaluate((h) => { window.__stub.pushed = [[112, 1, "noLast"]]; window.__stub.hold = 8; window.__stub.finishHeads = [h, h]; window.__stub.last = null; }, heads(clean1));
await dock.locator('.dock [data-act="recite"]').click();
check("listening again", await waitFor(hearing));
const said = await waitFor(async () => { const n = await noteNow(); return n.on && /wasn't checked/.test(n.text); }, 20000);
const n2 = await noteNow();
console.log("      note:", n2.text);
check("an ayah that stopped before its last word is not read", !/112:1:\d"\]\{background-image/.test(await cssOf()));
check("and the page says so, and why", said && /wasn't heard to its last word/.test(n2.text) && /first word to last/.test(n2.text), JSON.stringify(n2));
await sleep(700);
await q.screenshot({ path: path.join(SHOTS, "tail-2-why.png") });
check("the note goes by itself", await waitFor(async () => !(await noteNow()).on, 12000));
await dock.locator('.dock [data-act="recite"]').click();
await sleep(1200);

// ---- 3. How much is marked: the reciter's choice reaches the engine
await worker.evaluate(() => chrome.storage.local.set({ feedbackSet: "sensitive", marks: {} }));
await sleep(600);
await bridge.evaluate((h) => { window.__stub.pushed = [[112, 1]]; window.__stub.hold = 0; window.__stub.finishHeads = [h]; window.__stub.last = null; }, heads(changed1));
const dots = async () => ((await cssOf()).match(/112:1:\d"\]\{background-image:radial-gradient/g) || []).length;
await dock.locator('.dock [data-act="recite"]').click();
check("listening a third time", await waitFor(hearing));
const judged3 = await waitFor(async () => /112:1:5"\]\{color/.test(await cssOf()), 15000);
console.log(`      at "Most": ${await dots()} words marked (2 at "Careful", in tests/extension/feedback.mjs)`);
check("the ayah is read at the set chosen in the settings", judged3 && (await dots()) >= 2, (await cssOf()).slice(-200));
await q.hover('[data-word-location="112:1:2"]');
await sleep(900);
const n3 = await noteNow();
check("its card says the mark was made at that set", n3.on && /Marked at “Most”, which is wrong more often/.test(n3.text), n3.text.slice(-120));
await q.screenshot({ path: path.join(SHOTS, "tail-3-most.png") });

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

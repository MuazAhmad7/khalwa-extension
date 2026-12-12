// Hide and recite on live quran.com, with what the engine read marked on the page. The
// listening model is a stand-in that "recites" what the test tells it to; the readings of
// each finished take are Quran Lab's own published ones (tests/listen/fixtures/engine-vectors),
// so the engine, its thresholds and the marks are the real thing:
//   - with the eye on outside a session, what isn't memorized is hidden and comes back as recited;
//   - an ayah read with something heard differently is marked (dotted, with a note), and does not count;
//   - an ayah read with nothing to mark gets a green end mark and counts as memorized;
//   - in a session the same marks the session's ayah;
//   - the settings change how the marks look, or turn them off.
// Usage: node tests/extension/feedback.mjs hifz-focus bridge <folder for screenshots>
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

const PORT = 8794;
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

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-feedback-")), {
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

// ---- 1. The eye, outside a session
check("no session is running, and the bar has one eye", (await dock.locator('.dock [data-act="test"]').count()) === 1 && (await dock.locator('.dock [data-act="start"]').count()) === 1);
stub.pushed = [[112, 1]]; // (the listening tab opens as soon as the eye is on, and reads this then)
await dock.locator('.dock [data-act="test"]').click();
await sleep(500);
check("with the eye on, the ayahs are hidden", /blur/.test(await blurOf("112:1:1")) && /blur/.test(await blurOf("112:3:1")), await blurOf("112:1:1"));
await q.screenshot({ path: path.join(SHOTS, "feedback-1-hidden.png") });

// ---- 2. Recite 112:1 with a vowel and a letter heard differently
const bridge = await bridgePage();
check("the listening tab opened ahead of the microphone, when the eye was turned on", !!bridge);
await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });
await bridge.evaluate((h) => (window.__stub.finishHeads = [h]), heads(changed1));
const clicked = Date.now();
await dock.locator('.dock [data-act="recite"]').click();
check("the mic button shows bars, not words", await waitFor(async () => (await dock.locator(".dock .mic.on .wv i").count()) === 5), `bubbles: ${await dock.locator('[data-k="b-recite"]').count()}`);
const soon = ((await dock.locator(".dock .mic .num").textContent().catch(() => "")) || "").trim();
check("the ayah it listens for shows beside the bars at once", soon === "1", soon);
check("the bars sit inside the bar", await q.evaluate(() => {
  const root = document.getElementById("hifz-focus-dock").shadowRoot;
  const bar = root.querySelector(".dock").getBoundingClientRect();
  const w = root.querySelector(".wv").getBoundingClientRect();
  return w.top >= bar.top && w.bottom <= bar.bottom && w.left >= bar.left && w.right <= bar.right;
}));
check("the words come back as they are recited, from the first word", await waitFor(async () => (await blurOf("112:1:1")) === "none" && (await blurOf("112:1:4")) === "none"), `${await blurOf("112:1:1")} / ${await blurOf("112:1:4")}`);
console.log(`      first ayah followed ${((Date.now() - clicked) / 1000).toFixed(1)} s after the click`);
check("the ayah's number shows beside the bars", await waitFor(async () => ((await dock.locator(".dock .mic .num").textContent().catch(() => "")) || "").trim() === "1", 6000));
await q.screenshot({ path: path.join(SHOTS, "feedback-2-listening.png") });
const marked = await waitFor(async () => /112:1:2"\]\{background-image:radial-gradient/.test(await cssOf()), 25000);
const css2 = await cssOf();
check("the word heard differently gets a dotted mark", marked, css2.slice(-400));
check("a letter heard differently is marked in red", /112:1:2"\]\{background-image:radial-gradient\(circle,rgb\(196, 43, 28\)/.test(css2));
check("the ayah's end mark turns red", /112:1:5"\]\{color:rgb\(196, 43, 28\)/.test(css2));
check("the ayahs after it stay hidden", /blur/.test(await blurOf("112:2:1")));
check("an ayah with marks does not count as memorized", (await store("plan")).plan.memorized === 0);
await q.hover('[data-word-location="112:1:2"]');
await sleep(500);
const note = await q.evaluate(() => {
  const host = document.getElementById("hifz-focus-note");
  const n = host && host.shadowRoot.querySelector(".n");
  return n ? { on: n.classList.contains("on"), text: n.textContent.replace(/\s+/g, " ").trim(), boxes: n.querySelectorAll(".box").length } : null;
});
console.log("      note:", note && note.text);
check("hovering it says what was heard against what the ayah has", note && note.on && note.boxes >= 2 && /Heard/.test(note.text) && /The ayah has/.test(note.text), JSON.stringify(note));
check("the note says automatic feedback can be wrong", note && /Automatic feedback can be wrong/.test(note.text));
await q.screenshot({ path: path.join(SHOTS, "feedback-3-marked.png") });
// The card is at the bottom right of the window, and its line is typed out.
const noteRoot = () => document.getElementById("hifz-focus-note").shadowRoot;
const cardAt = await q.evaluate(() => {
  const n = document.getElementById("hifz-focus-note").shadowRoot.querySelector(".n");
  const r = n.getBoundingClientRect();
  return { right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom), head: n.querySelector("header").textContent.trim(), title: n.querySelector(".t").textContent, full: n.querySelector(".t").dataset.type };
});
check("the card sits at the bottom right of the window and names the place", cardAt.right >= 0 && cardAt.right < 40 && cardAt.bottom >= 0 && cardAt.bottom < 120 && /Ayah 1, word 2/.test(cardAt.head), JSON.stringify(cardAt));
check("its line ends up whole", cardAt.title === cardAt.full && cardAt.full.length > 10, `${cardAt.title} | ${cardAt.full}`);
await q.mouse.move(5, 5);
await sleep(1300); // (the card stays 0.8 s after the pointer leaves its word)
await q.hover('[data-word-location="112:1:2"]');
const typed = [];
for (let i = 0; i < 14; i++) {
  typed.push(await q.evaluate(() => document.getElementById("hifz-focus-note").shadowRoot.querySelector(".t").textContent.length));
  await sleep(20);
}
await sleep(700);
const typedAll = await q.evaluate(() => { const t = document.getElementById("hifz-focus-note").shadowRoot.querySelector(".t"); return t.textContent === t.dataset.type; });
check("the line is typed, quickly", typed[0] < cardAt.full.length && typed.some((n, i) => i && n > typed[i - 1]) && typedAll, typed.join(" "));
// What was heard differently is kept, and the bar's list button counts and lists it.
const kept = await waitFor(async () => !!(((await store("marks")).marks || {})[112] || {})[1], 6000);
const saved = kept ? (await store("marks")).marks[112][1] : { flags: [] };
check("what was heard differently is kept in storage", kept && saved.flags.length >= 1 && saved.tone === "red", JSON.stringify(saved).slice(0, 300));
console.log("      kept words:", saved.flags.map((f) => f.text || "(no text)").join(" "));
const badge = await waitFor(async () => Number(await dock.locator(".dock .lst .cnt").textContent().catch(() => "0")) === saved.flags.length, 5000);
check("the bar's list button counts the marked places", badge, await dock.locator(".dock .lst").innerText().catch(() => "no button"));
await q.mouse.move(5, 5);
await dock.locator('.dock [data-act="marks"]').click();
await sleep(500);
const lst = await q.evaluate(() => {
  const l = document.getElementById("hifz-focus-note").shadowRoot.querySelector(".l");
  const r = l.getBoundingClientRect();
  return { on: l.classList.contains("on"), rows: l.querySelectorAll(".r").length, text: l.textContent.replace(/\s+/g, " ").trim(), right: Math.round(innerWidth - r.right) };
});
check("it opens the list of places to look at again, at the bottom right", lst.on && lst.rows === saved.flags.length && /To look at again/.test(lst.text) && /Al-Ikhlas, \d+ place/.test(lst.text) && lst.right < 40, JSON.stringify(lst));
await q.screenshot({ path: path.join(SHOTS, "feedback-3b-list.png") });
await q.evaluate(() => document.getElementById("hifz-focus-note").shadowRoot.querySelector(".l .r").click());
await sleep(900);
const after = await q.evaluate(() => {
  const root = document.getElementById("hifz-focus-note").shadowRoot;
  return { list: root.querySelector(".l").classList.contains("on"), card: root.querySelector(".n").classList.contains("on"), head: root.querySelector(".n header")?.textContent.trim() };
});
check("a row closes the list and brings up that place's card", !after.list && after.card && /Ayah 1, word/.test(after.head || ""), JSON.stringify(after));
await q.mouse.move(5, 5);

// ---- 3. How the marks look is a setting
await worker.evaluate(() => chrome.storage.local.set({ feedbackStyle: "line" }));
check("Underline draws a line", await waitFor(async () => /112:1:2"\]\{background-image:linear-gradient/.test(await cssOf()), 5000));
await worker.evaluate(() => chrome.storage.local.set({ feedbackStyle: "wash" }));
check("Highlight washes the word", await waitFor(async () => /112:1:2"\]\{background-color:rgba\(196, 43, 28,.2\)/.test(await cssOf()), 5000));
await q.screenshot({ path: path.join(SHOTS, "feedback-4-highlight.png") });
await worker.evaluate(() => chrome.storage.local.set({ feedback: false }));
check("turned off, nothing is marked", await waitFor(async () => !/112:1:2"\]\{background/.test(await cssOf()) && !/112:1:5"\]\{color/.test(await cssOf()), 5000));
await worker.evaluate(() => chrome.storage.local.set({ feedback: true, feedbackStyle: "dots" }));
await q.mouse.move(5, 5);

// ---- 4. Recite 112:1 and 112:2 as the ayahs have them
await dock.locator('.dock [data-act="recite"]').click();
check("the mic turns off", await waitFor(async () => (await micOn()) === "false", 5000));
await sleep(1200);
stub.pushed = [[112, 1], [112, 2]];
await bridge.evaluate(([a, b]) => { window.__stub.pushed = [[112, 1], [112, 2]]; window.__stub.finishHeads = [a, b]; }, [heads(clean1), heads(clean2)]);
await dock.locator('.dock [data-act="recite"]').click();
const counted = await waitFor(async () => (await store("plan")).plan.memorized === 2, 40000);
check("two ayahs read with nothing to mark count as memorized", counted, JSON.stringify((await store("plan")).plan));
const css4 = await cssOf();
check("their end marks are green, and the old marks are gone", /112:1:5"\]\{color:rgb\(var\(--hf-green-rgb/.test(css4) && /112:2:3"\]\{color:rgb\(var\(--hf-green-rgb/.test(css4) && !/112:1:2"\]\{background-image/.test(css4), css4.slice(-300));
check("an ayah read with nothing to mark loses its kept marks too", await waitFor(async () => !(((await store("marks")).marks || {})[112] || {})[1], 5000), JSON.stringify((await store("marks")).marks));
check("the bar counts them", await waitFor(async () => /2 of 4/.test((await dock.locator(".dock .info .sub").textContent()) || ""), 5000));
check("what is memorized is shown, the rest still hidden", (await blurOf("112:1:1")) === "none" && (await blurOf("112:2:1")) === "none" && /blur/.test(await blurOf("112:3:1")));
await q.hover('[data-word-location="112:2:3"]');
await sleep(400);
const ok = await q.evaluate(() => document.getElementById("hifz-focus-note").shadowRoot.querySelector(".n").textContent.replace(/\s+/g, " ").trim());
check("a green end mark says nothing was heard differently, and that it can be wrong", /Nothing in this ayah was heard differently/.test(ok) && /can be wrong/.test(ok), ok);
await q.screenshot({ path: path.join(SHOTS, "feedback-5-memorized.png") });
const reports = await bridge.evaluate(() => window.__stub.reports);
check("each finished ayah was reported to the SDK", reports.some((r) => r[0] === 112 && r[1] === 1) && reports.some((r) => r[0] === 112 && r[2] === 2), JSON.stringify(reports));
check("the microphone's own takes are finished, not thrown away", await bridge.evaluate(() => window.__stub.sessions.some((x) => x.how === "finish") && !window.__stub.sessions.some((x) => x.how === "cancel")));
const sessions = await bridge.evaluate(() => window.__stub.sessions.map((s) => (s.heads || []).length));
check("takes asked the model for the engine's five readings", sessions.length >= 3 && sessions.every((n) => n === 5), JSON.stringify(sessions));
await dock.locator('.dock [data-act="recite"]').click();
await waitFor(async () => (await micOn()) === "false", 5000);
await sleep(1200);

// ---- 5. In a session: the same marks the session's ayah
await worker.evaluate(() => chrome.storage.local.set({ plan: { chapter: 112, memorized: 0, goal: 4 } }));
await sleep(400);
await dock.locator('.dock [data-act="test"]').click(); // eye off: what was recited is forgotten
await sleep(300);
await dock.locator('.dock [data-act="start"]').click();
await waitFor(async () => !!(await store("sprint")).sprint, 5000);
check("the bar's button begins a session", !!(await store("sprint")).sprint);
await dock.locator('.dock [data-act="test"]').click();
await sleep(400);
check("in a session the eye hides the ayah being memorized", /blur/.test(await blurOf("112:1:1")));
await bridge.evaluate((a) => { window.__stub.pushed = [[112, 1]]; window.__stub.finishHeads = [a]; }, heads(clean1));
await dock.locator('.dock [data-act="recite"]').click();
check("an ayah read with nothing to mark is marked memorized in the session", await waitFor(async () => ((await store("sprint")).sprint || {}).done === 1, 40000), JSON.stringify((await store("sprint")).sprint));
await dock.locator('.dock [data-act="recite"]').click();
await sleep(600);
await dock.locator('.dock [data-act="quit"]').click();
check("End session just ends it: no question, no cool-down, streak kept", await waitFor(async () => !(await store("sprint")).sprint, 5000) && !((await store("sessionEnd")).sessionEnd > Date.now()) && (await dock.locator('[data-k="b-quit"]').count()) === 0);
check("the ayah marked in it is kept", (await store("plan")).plan.memorized === 1);

// ---- 6. Lengthening (madd). Quran Lab's own probe: with the cut between 2 and 4 counts
// lowered in a copy of the calibration, the clean clip's long vowel reads as 4 counts
// where the ayah has 2, and the engine flags it. The entries come from the madd table.
const cal = JSON.parse(typeof vectors.calibration === "string" ? vectors.calibration : JSON.stringify(vectors.calibration));
((cal.contexts[context].madd.preset_cuts ||= {}).strict ||= {}).fixed2 = { ...(cal.contexts[context].madd.cuts.fixed2 || cal.contexts[context].madd.cuts.free), "2|4": 0.5 };
stub.calibration = { json: typeof vectors.calibration === "string" ? JSON.stringify(cal) : cal, sha256: file.calibration_sha256 };
stub.pushed = [[112, 1]];
await worker.evaluate(() => chrome.storage.local.set({ marks: {} }));
await bridge.reload(); // the listening page reads the calibration when it loads
await sleep(1500);
await dock.locator('.dock [data-act="recite"]').click();
await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 30000 });
await bridge.evaluate((a) => { window.__stub.pushed = [[112, 1]]; window.__stub.finishHeads = [a]; }, heads(clean1));
const maddKept = await waitFor(async () => !!(((await store("marks")).marks || {})[112] || {})[1], 40000);
const madd = maddKept ? (await store("marks")).marks[112][1].flags.find((f) => /long vowel/.test(f.title)) : null;
check("a long vowel held for another length is marked, with the counts heard and the ayah's", !!madd && madd.heardText === "about 4 counts" && madd.hasText === "2 counts" && madd.tone === "amber", JSON.stringify(maddKept ? (await store("marks")).marks[112][1].flags : null).slice(0, 500));
check("it carries the rule's name and where the books state it", !!madd && !!madd.rule && /المد/.test(madd.rule.name) && /\(.+\)$/.test(madd.rule.where || ""), JSON.stringify(madd && madd.rule));
await dock.locator('.dock [data-act="recite"]').click();
await waitFor(async () => (await micOn()) === "false", 5000);
if (madd) {
  await q.hover(`[data-word-location="112:1:${madd.word + 1}"]`);
  await sleep(1200);
  const card = await q.evaluate(() => document.getElementById("hifz-focus-note").shadowRoot.querySelector(".n").textContent.replace(/\s+/g, " ").trim());
  console.log("      card:", card);
  check("its card says both, and names the rule, without a ruling", /Heard ?about 4 counts/.test(card) && /The ayah has ?2 counts/.test(card) && /Where the books state this rule/.test(card) && /can be wrong/.test(card) && !/wrong recitation|mistake|incorrect|invalid/i.test(card), card);
  await q.screenshot({ path: path.join(SHOTS, "feedback-6-madd.png") });
  await q.mouse.move(5, 5);
}
// Clear, in the list, forgets the surah's marks.
await dock.locator('.dock [data-act="marks"]').click();
await sleep(400);
await q.evaluate(() => document.getElementById("hifz-focus-note").shadowRoot.querySelector(".l .clear").click());
check("Clear forgets the surah's marks", await waitFor(async () => !((await store("marks")).marks || {})[112], 5000) && (await dock.locator(".dock .lst .cnt").count()) === 0, JSON.stringify((await store("marks")).marks));

check("no page errors", errors.length === 0, errors.join(" | "));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

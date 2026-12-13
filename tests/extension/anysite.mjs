// Any Quran website: a page of another site that holds the Quran's text gets the same bar,
// hiding, reciting and marks as quran.com, and what is kept (marks, what is memorized) is the
// same on both. Pages that are not the Quran are left alone.
// Usage: node tests/extension/anysite.mjs hifz-focus bridge <folder for screenshots>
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

// Another site's page of surah 112, in the plain script (quran.com's own page is in the Uthmani
// one), with a heading, numbers and a translation between the ayahs. The text is read from
// quran.com's API here, never written out in this file.
const api = async (path) => (await fetch(`https://api.quran.com/api/v4/${path}`)).json();
const plain = (await api("quran/verses/imlaei?chapter_number=112")).verses;
const uthmani = (await api("quran/verses/uthmani?chapter_number=112")).verses;
const english = (await api("quran/translations/20?chapter_number=112")).translations;
const strip = (s) => String(s).replace(/<[^>]+>/g, "");
// HF_DARK=1 gives the other site a dark page, to look at the glass there (screenshots get "-dark").
const DARK = !!process.env.HF_DARK;
const SURAH = `<!doctype html><html dir="ltr"><meta charset="utf-8"><title>Surah 112 on another site</title>
<style>body{margin:0;background:${DARK ? "#15171b" : "#fbf7ef"};color:${DARK ? "#e9e6df" : "#2b2118"};font:17px Georgia,serif}main{max-width:760px;margin:40px auto;padding:0 24px}h1{font-size:26px}.a{direction:rtl;font:34px/2 "Geeza Pro","Amiri",serif;margin:28px 0 6px}.t{color:#6b5a48;margin:0 0 22px}</style>
<main><h1>Surah 112</h1><p class="t">Four ayahs, as another site might lay them out.</p>
${plain.map((v, i) => `<p class="a">${v.text_imlaei} <span>(${i + 1})</span></p><p class="t">${strip(english[i].text)}</p>`).join("\n")}
</main></html>`;
// The same site's pages for two surahs, three ways a site may be built (section 6):
// /surah/112.html and /surah/113.html (the surah's number in the address), /lone.html (surah 112
// at an address that says nothing, with no links), and /app.html#112 (one page that draws the
// surah named after the "#", with a script).
const plain113 = (await api("quran/verses/imlaei?chapter_number=113")).verses;
const uthmani113 = (await api("quran/verses/uthmani?chapter_number=113")).verses;
const pageOf = (n, verses) => `<!doctype html><html><meta charset="utf-8"><title>Surah ${n}</title><style>body{margin:0;background:#fbf7ef;color:#2b2118;font:17px Georgia,serif}main{max-width:760px;margin:40px auto;padding:0 24px}.a{font-size:30px;line-height:2;direction:rtl;margin:26px 0 6px}</style>
<main><h1>Surah ${n}</h1>${verses.map((v, i) => `<p class="a">${v.text_imlaei} <span>(${i + 1})</span></p>`).join("\n")}</main></html>`;
const APP = `<!doctype html><html><meta charset="utf-8"><title>One page, every surah</title><style>body{margin:0;background:#fbf7ef;color:#2b2118;font:17px Georgia,serif}main{max-width:760px;margin:40px auto;padding:0 24px}.a{font-size:30px;line-height:2;direction:rtl;margin:26px 0 6px}</style>
<main id="m"></main><script>
window.loadedAt = Date.now() + Math.random();
const TEXT = ${JSON.stringify({ 112: plain.map((v) => v.text_imlaei), 113: plain113.map((v) => v.text_imlaei) })};
function draw() { const n = Number(location.hash.slice(1)) || 112; const m = document.getElementById("m"); m.textContent = ""; const h = document.createElement("h1"); h.textContent = "Surah " + n; m.append(h); for (const t of TEXT[n] || []) { const p = document.createElement("p"); p.className = "a"; p.textContent = t; m.append(p); } }
addEventListener("hashchange", draw); draw();
</script></html>`;
// Arabic that is not the Quran: the name of this page's subject, said many times over.
const NEWS = `<!doctype html><meta charset="utf-8"><title>Not Quran</title><body dir="rtl" style="font:20px serif;margin:40px">${Array.from({ length: 30 }, (_, i) => `<p>${["صفحة", "تجريبية", "للاختبار", "رقم"].join(" ")} ${i} ${["مكتبة", "مدرسة", "حديقة", "سيارة", "طاولة", "نافذة"].join(" ")}</p>`).join("")}</body>`;
const PORT = 8787;
const count113 = Object.fromEntries(uthmani113.map((v, i) => [`113:${i + 1}`, v.text_uthmani.split(/\s+/).filter((t) => /[\u0621-\u064a\u0671]/.test(t)).length]));
const stub = {
  words: { ...count113 },
  pushed: [],
  once: true,
  gap: 30,
  units: { "112:1": clean1.input.units, "112:2": clean2.input.units },
  names,
  context,
  calibration: { json: vectors.calibration, sha256: file.calibration_sha256 },
};
// Dark sites that leave <body> see-through: the page's color on <html>, or on a wrapper
// inside a body that was never given a color.
const darkPage = (how) => `<!doctype html><html><meta charset="utf-8"><title>A dark site</title><style>${how === "html" ? "html{background:#08090c}body{margin:0;color:#f0f3f8}" : "body{margin:0}#app{min-height:100vh;background:#101216;color:#e8eaee}"}main{max-width:760px;margin:0 auto;padding:40px 24px;font:17px Georgia,serif}.a{font-size:30px;line-height:2;direction:rtl;margin:26px 0 6px}</style>
<div id="app"><main><h1>Surah 112</h1>${plain.map((v, i) => `<p class="a">${v.text_imlaei} <span>(${i + 1})</span></p>`).join("\n")}</main></div></html>`;
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/dark-html.html" || url === "/dark-wrap.html") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(darkPage(url === "/dark-html.html" ? "html" : "wrap"));
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/surah.html") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SURAH);
  const html = { "content-type": "text/html; charset=utf-8" };
  if (url === "/surah/112.html" || url === "/lone.html") return res.writeHead(200, html).end(pageOf(112, plain));
  if (url === "/surah/113.html") return res.writeHead(200, html).end(pageOf(113, plain113));
  if (url === "/app.html") return res.writeHead(200, html).end(APP);
  if (url === "/news.html") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(NEWS);
  if (url === "/plain.html") return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>Plain</title><p>Nothing in Arabic here.</p>");
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  const f = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!f.startsWith(BRIDGE) || !fs.existsSync(f)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-anysite-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  permissions: ["microphone"],
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP othersite.test 127.0.0.1:${PORT}`, "--unsafely-treat-insecure-origin-as-secure=http://othersite.test", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));
const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const store = (keys) => worker.evaluate((k) => chrome.storage.local.get(k), keys);
await worker.evaluate(() => chrome.storage.local.set({ plan: { chapter: 112, memorized: 0, goal: 4 }, captionsAsked: true }));

const dockOn = (pg) => pg.evaluate(() => !!document.getElementById("hifz-focus-dock"));
const wordsOn = (pg) => pg.evaluate(() => [...document.querySelectorAll("[data-hf-word]")].map((el) => `${el.getAttribute("data-word-location")}=${el.textContent}`));

// ---- 1. Pages that are not the Quran are left alone
const e = await ctx.newPage();
await e.goto("http://othersite.test/plain.html");
await sleep(1500);
check("a page with no Arabic gets nothing", !(await dockOn(e)) && (await wordsOn(e)).length === 0);
await e.goto("http://othersite.test/news.html");
await sleep(2500);
check("Arabic that is not the Quran gets nothing", !(await dockOn(e)) && (await wordsOn(e)).length === 0, (await wordsOn(e)).slice(0, 3).join(" "));
await e.close();

// ---- 2. Another site's page of the surah
const q = await ctx.newPage();
await q.goto("http://othersite.test/surah.html");
await q.waitForSelector("#hifz-focus-dock", { state: "attached", timeout: 15000 }).catch(() => {});
await sleep(2500);
const found = await wordsOn(q);
console.log("      words:", found.slice(0, 6).join("  "), "...");
const want = uthmani.flatMap((v, i) => v.text_uthmani.split(/\s+/).filter((t) => /[\u0621-\u064a\u0671]/.test(t)).map((_, w) => `112:${i + 1}:${w + 1}`));
check("every word of the four ayahs is found, in order", JSON.stringify(found.map((f) => f.split("=")[0])) === JSON.stringify(want), `${found.length} found, ${want.length} in the surah`);
check("the heading, the numbers and the translation are not taken for words", found.every((f) => /[\u0621-\u064a]/.test(f.split("=")[1])) && !(await q.evaluate(() => document.querySelector("h1 [data-hf-word], .t [data-hf-word]"))));
check("the bar comes up, as on quran.com", await dockOn(q));
const dock = q.locator("#hifz-focus-dock");
check("it has the session, the eye and the microphone", (await dock.locator('.dock [data-act="start"]').count()) === 1 && (await dock.locator('.dock [data-act="test"]').count()) === 1 && (await dock.locator('.dock [data-act="recite"]').count()) === 1);
await q.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-1-bar.png`) });
const blurOf = (pg, loc) => pg.evaluate((loc) => getComputedStyle(document.querySelector(`[data-word-location="${loc}"]`)).filter, loc);
const cssOf = (pg) => pg.evaluate(() => (document.getElementById("hf-recite") || {}).textContent || "");
const waitFor = async (fn, ms = 20000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return true;
    await sleep(200);
  }
  return false;
};
const bridgePage = async () => {
  for (let i = 0; i < 80; i++) {
    const pg = ctx.pages().find((p) => p.url().startsWith("http://localhost"));
    if (pg) return pg;
    await sleep(250);
  }
  return null;
};

// ---- 3. Hide and recite there
stub.pushed = [[112, 1]];
await dock.locator('.dock [data-act="test"]').click();
await sleep(600);
check("with the eye on, its ayahs are hidden", /blur/.test(await blurOf(q, "112:1:1")) && /blur/.test(await blurOf(q, "112:4:2")), await blurOf(q, "112:1:1"));
const bridge = await bridgePage();
await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });
await bridge.evaluate((h) => { window.__stub.pushed = [[112, 1]]; window.__stub.finishHeads = [h]; }, heads(changed1));
await dock.locator('.dock [data-act="recite"]').click();
check("the words come back as they are recited", await waitFor(async () => (await blurOf(q, "112:1:1")) === "none" && (await blurOf(q, "112:1:4")) === "none"));
const marked = await waitFor(async () => /112:1:2"\]\{background-image:radial-gradient/.test(await cssOf(q)), 25000);
check("what was heard differently is marked on that site's own words", marked, (await cssOf(q)).slice(-200));
check("the ayah's end mark has a place there", /data-hf-end\]\[data-word-location="112:1:5"\]::before/.test(await cssOf(q)) && (await q.evaluate(() => !!document.querySelector('[data-hf-end][data-word-location="112:1:5"]'))));
await q.hover('[data-word-location="112:1:2"]');
await sleep(900);
const note = await q.evaluate(() => { const n = document.getElementById("hifz-focus-note").shadowRoot.querySelector(".n"); return { on: n.classList.contains("on"), text: n.textContent.replace(/\s+/g, " ").trim() }; });
check("its card opens there too", note.on && /Heard/.test(note.text) && /The ayah has/.test(note.text), note.text.slice(0, 120));
await q.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-2-marked.png`) });
await dock.locator('.dock [data-act="recite"]').click();
await sleep(1500);

// ---- 4. The same marks on quran.com
const stored = await store("marks");
check("the mark is kept by surah and ayah, not by site", !!(stored.marks && stored.marks[112] && stored.marks[112][1]), JSON.stringify(stored.marks).slice(0, 120));
const c = await ctx.newPage();
await c.goto("https://quran.com/112", { waitUntil: "domcontentloaded", timeout: 40000 });
await c.waitForSelector('[data-word-location^="112:1:"]', { timeout: 25000 });
check("quran.com shows the mark made on the other site", await waitFor(async () => /112:1:2"\]\{background-image:radial-gradient/.test(await cssOf(c)), 15000));
await c.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-3-qurancom.png`) });
await c.close();

// ---- 5. A session there: memorized is the same everywhere
await dock.locator('.dock [data-act="start"]').click();
await sleep(900);
check("a session starts on the other site", !!(await store("sprint")).sprint);
await dock.locator('.dock [data-act="mark"]').click();
await sleep(900);
const plan = (await store("plan")).plan;
console.log("      plan:", JSON.stringify(plan), "session:", JSON.stringify((await store("sprint")).sprint));
check("Memorized counts the ayah in the session", (await store("sprint")).sprint.done === 1);
check("what is memorized has a green wash on that site", await q.evaluate(() => /rgba?\(/.test(getComputedStyle(document.querySelector('[data-word-location="112:1:1"]')).backgroundColor) && getComputedStyle(document.querySelector('[data-word-location="112:1:1"]')).backgroundColor !== "rgba(0, 0, 0, 0)"));
await q.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-4-session.png`) });

// ---- 6. Reciting another surah there: the page goes to that surah on the same site
await dock.locator('.dock [data-act="end"]').click().catch(() => {});
await q.close();
const five = [[113, 1], [113, 2], [113, 3], [113, 4], [113, 5]];
const noteOf = (pg) => pg.evaluate(() => { const host = document.getElementById("hifz-focus-note"); const n = host && host.shadowRoot.querySelector(".n"); return n ? { on: n.classList.contains("on"), text: n.textContent.replace(/\s+/g, " ").trim(), button: !!n.querySelector(".go") } : { on: false, text: "", button: false }; });
const reciteOn = async (pg) => {
  await pg.waitForSelector("#hifz-focus-dock", { state: "attached", timeout: 15000 });
  await sleep(1500);
  await bridge.evaluate((script) => { window.__stub.pushed = script; window.__stub.finishHeads = []; }, five);
  await pg.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click();
};
// (a) The surah's number is in the address.
const n = await ctx.newPage();
n.on("pageerror", (err) => errors.push(String(err)));
await n.goto("http://othersite.test/surah/112.html");
await reciteOn(n);
check("reciting surah 113 on the page of 112 takes the page to that site's own page of 113", await waitFor(async () => n.url() === "http://othersite.test/surah/113.html", 30000), n.url());
check("its words are found there and the bar is back", await waitFor(async () => (await wordsOn(n)).some((w) => w.startsWith("113:1:1=")) && (await dockOn(n)), 20000));
check("and listening goes on without another click: the place is followed there", await waitFor(async () => /data-word-location\^?="113:\d/.test(await cssOf(n)) && (await n.evaluate(() => globalThis === window && !!document.querySelector("#hifz-focus-dock"))), 30000), (await cssOf(n)).slice(0, 160));
await n.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-5-other-surah.png`) });
await n.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click().catch(() => {});
await sleep(1200);
await n.close();
// (b) One page that draws the surah after the "#": it is changed in place.
const a = await ctx.newPage();
a.on("pageerror", (err) => errors.push(String(err)));
await a.goto("http://othersite.test/app.html#112");
const born = await a.evaluate(() => window.loadedAt);
await reciteOn(a);
check("a page that draws the surah named after the # is changed in place", await waitFor(async () => a.url() === "http://othersite.test/app.html#113" && (await wordsOn(a)).some((w) => w.startsWith("113:1:1=")), 30000), a.url());
check("without loading the page again, and the place is followed", (await a.evaluate(() => window.loadedAt)) === born && (await waitFor(async () => /data-word-location\^?="113:\d/.test(await cssOf(a)), 30000)));
await a.locator("#hifz-focus-dock").locator('.dock [data-act="recite"]').click().catch(() => {});
await sleep(1200);
await a.close();
// (c) An address that says nothing, and no links: the page stays, and a note says so.
const l = await ctx.newPage();
l.on("pageerror", (err) => errors.push(String(err)));
await l.goto("http://othersite.test/lone.html");
await reciteOn(l);
check("where the surah can't be found on the site, a note says so", await waitFor(async () => { const t = await noteOf(l); return t.on && /isn.t on this page/.test(t.text) && t.button; }, 30000), JSON.stringify(await noteOf(l)).slice(0, 200));
check("and the page is not left", l.url() === "http://othersite.test/lone.html" && (await wordsOn(l)).some((w) => w.startsWith("112:1:1=")));
await l.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-6-not-here.png`) });
const opening = ctx.waitForEvent("page", { timeout: 15000 }).catch(() => null);
await l.locator("#hifz-focus-note").locator(".go").click();
const opened = await opening;
check("its button opens that surah on quran.com", !!opened && /quran\.com\/(113|al-falaq)\b/.test(opened.url()), opened ? opened.url() : "no tab");
if (opened) await opened.close();
await l.close();

// The glass takes the light or dark of the page the text sits on, wherever the site paints it.
const glassOn = async (address) => {
  const g = await ctx.newPage();
  g.on("pageerror", (err) => errors.push(String(err)));
  await g.goto(address);
  await waitFor(() => dockOn(g), 20000);
  await sleep(600);
  const got = await g.evaluate(() => {
    const st = getComputedStyle(document.documentElement);
    return { wrap: document.getElementById("hifz-focus-dock").shadowRoot.querySelector(".wrap").className, page: st.getPropertyValue("--hf-page-rgb").trim(), ink: st.getPropertyValue("--hf-ink-rgb").trim() };
  });
  await g.screenshot({ path: path.join(SHOTS, `anysite${DARK ? "-dark" : ""}-7-${address.split("/").pop().replace(".html", "")}.png`) });
  await g.close();
  return got;
};
const onHtml = await glassOn("http://othersite.test/dark-html.html");
check("a dark site painted on <html> gets the dark glass", /\bdark\b/.test(onHtml.wrap) && onHtml.page === "8, 9, 12" && onHtml.ink === "240, 243, 248", JSON.stringify(onHtml));
const onWrap = await glassOn("http://othersite.test/dark-wrap.html");
check("a dark site painted on a wrapper gets the dark glass", /\bdark\b/.test(onWrap.wrap) && onWrap.page === "16, 18, 22" && onWrap.ink === "232, 234, 238", JSON.stringify(onWrap));
const onLight = await glassOn("http://othersite.test/surah/112.html");
check("a light site keeps the light glass", !/\bdark\b/.test(onLight.wrap) && onLight.page === "251, 247, 239" && onLight.ink === "43, 33, 24", JSON.stringify(onLight));

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

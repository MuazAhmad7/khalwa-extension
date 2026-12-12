// The glass panel the toolbar button opens, on a site that isn't quran.com: the simpler
// main screen, typed numbers, End session with and without the cool-down, and the settings.
// Usage: node tests/extension/panel.mjs hifz-focus <folder for screenshots>
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, SHOTS] = process.argv.slice(2).map((a) => path.resolve(a));
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};

// Any website: a page of text and color for the glass to bend.
const PORT = 8796;
const html = `<!doctype html><meta charset="utf-8"><title>A site</title><style>body{margin:0;font:20px/1.6 Georgia,serif;color:#1d2a3a;background:linear-gradient(120deg,#f3e9d8,#d9e6f2 60%,#f2d9e0)}main{max-width:820px;margin:60px auto;padding:0 32px}h1{font-size:56px;margin:0 0 20px}</style><main><h1>Any website at all</h1>${"<p>The quick brown fox jumps over the lazy dog, again and again, to give the glass something to bend at its rim.</p>".repeat(12)}</main>`;
const server = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(html));
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-panel-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1180, height: 820 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP site.test 127.0.0.1:${PORT}, MAP quran.com 127.0.0.1:${PORT}`],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(e.message)));
const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const set = (v) => worker.evaluate((x) => chrome.storage.local.set(x), v);
const get = (k) => worker.evaluate((x) => chrome.storage.local.get(x), k);
await set({ plan: { chapter: 56, memorized: 84, goal: 96 }, sprint: { chapter: 56, from: 85, to: 85, done: 84, startedAt: Date.now() }, blocklist: [] });

const page = await ctx.newPage();
await page.goto("http://site.test/");
await sleep(800);
const toggle = () => worker.evaluate(async () => {
  const [tab] = await chrome.tabs.query({ url: "http://site.test/*" });
  return chrome.tabs.sendMessage(tab.id, { type: "hf-panel" });
});
const popupFor = await worker.evaluate(async () => {
  const [tab] = await chrome.tabs.query({ url: "http://site.test/*" });
  return chrome.action.getPopup({ tabId: tab.id });
});
check("on a website the button opens the panel, not Chrome's popup", popupFor === "", JSON.stringify(popupFor));
const opened = await toggle().catch((e) => ({ error: String(e) }));
check("the panel answers on a site that isn't quran.com", opened && opened.ok === true, JSON.stringify(opened));
await page.waitForFunction(() => document.getElementById("hifz-focus-panel")?.shadowRoot.querySelector(".panel:not([hidden]) .card"), null, { timeout: 8000 }).catch(() => {});
await sleep(1200);
const read = () =>
  page.evaluate(() => {
    const root = document.getElementById("hifz-focus-panel").shadowRoot;
    const app = root.querySelector(".app");
    const glass = [...app.querySelectorAll(".view > .tile, .view > .p-body > .card, .view > .p-body > .confirm, .view > .p-body > .note, .view > .p-body > .foot, .view > .p-body > .links > .tx")];
    return {
      pieces: glass.length,
      lensed: glass.filter((el) => (el.style.backdropFilter || "").includes("url(")).length,
      text: app.innerText.replace(/\s+/g, " ").trim(),
      buttons: [...app.querySelectorAll("button")].map((b) => (b.innerText || b.getAttribute("aria-label") || "").trim()),
      beads: app.querySelectorAll(".bead, .strand").length,
      brand: !!app.querySelector(".brand"),
    };
  });
const main = await read();
console.log("      ", main.text);
const root = () => page.locator("#hifz-focus-panel");
const click = (label) => page.evaluate((l) => [...document.getElementById("hifz-focus-panel").shadowRoot.querySelectorAll("button")].find((b) => (b.innerText || b.getAttribute("aria-label") || "").trim() === l).click(), label);
const type = async (what, value) => {
  const box = root().locator(`input[data-num="${what}"]`);
  await box.click();
  await box.fill(String(value));
  await box.press("Enter");
  await sleep(500);
};
check("the main screen is two pieces of glass", main.pieces === 2 && main.lensed === 2, `${main.pieces} pieces, ${main.lensed} with a lens`);
check("it says the surah and how far you are", /Al-Waqi'ah Memorized 84 of 96 ayahs/.test(main.text), main.text.slice(0, 60));
check("the card has the ayah, its size, the mark button and the quiet actions", main.buttons.join("|") === "Al-Waqi'ah|Settings|−|+|Ayah 85 memorized|Open on quran.com|End session", main.buttons.join("|"));
check("no beads, no brand row, no footer sentence, no Give up, no sprint", main.beads === 0 && !main.brand && !/Hifz Focus|blocked until|Give up|[Ss]print/.test(main.text), main.text);
const panes = await page.evaluate(() => {
  const r = document.getElementById("hifz-focus-panel").shadowRoot;
  const bg = (sel) => getComputedStyle(r.querySelector(sel)).backgroundColor;
  return { primary: bg(".btn.primary"), step: bg(".step button:not(:disabled)") };
});
const alpha = (c) => Number((c.match(/rgba\(255, 255, 255, ([\d.]+)\)/) || [])[1]);
check("the buttons are panes of white-tinted glass, not solid", alpha(panes.primary) > 0.1 && alpha(panes.primary) < 0.7 && alpha(panes.step) > 0.1 && alpha(panes.step) < 0.7, JSON.stringify(panes));
await page.screenshot({ path: path.join(SHOTS, "panel-1-session.png") });

// The session's size can be typed.
await type("size", 3);
check("typing a number sets how many ayahs the session has", (await get(["sprint"])).sprint.to === 87, JSON.stringify((await get(["sprint"])).sprint));

// The cool-down is off unless it is turned on: ending a session just ends it.
await set({ stats: { streak: 4, lastDay: "2026-12-10", totalAyahs: 84, bestStreak: 4 } });
await click("End session");
await sleep(700);
const ended = await get(["sprint", "sessionEnd", "last", "stats", "cooldown"]);
check("End session ends it at once: no question, nothing blocked, streak kept", ended.sprint === null && !(ended.sessionEnd > 0) && ended.stats.streak === 4 && ended.last.reset === false, JSON.stringify(ended).slice(0, 220));
const after = await read();
console.log("      ", after.text);
check("the card offers a Khalwa session, and says the last one ended", /Khalwa session/.test(after.text) && after.buttons.includes("Begin") && /Session ended\./.test(after.text) && !/early|blocked|[Ss]print/.test(after.text) && after.pieces === 2, after.text);
const tip = await page.evaluate(() => (document.getElementById("hifz-focus-panel").shadowRoot.querySelector(".term") || {}).dataset?.tip || "");
check("Khalwa says what it means when pointed at", /seclusion/.test(tip), tip);
await root().locator(".term").hover();
await sleep(400);
await page.screenshot({ path: path.join(SHOTS, "panel-2-idle.png") });

// How much is memorized can be typed, or dragged along the line.
await type("memorized", 80);
check("typing a number sets how much is memorized", (await get(["plan"])).plan.memorized === 80, JSON.stringify((await get(["plan"])).plan));
await type("count", 5);
const sized = await read();
check("typing a number sets how many ayahs to memorize", (await get(["sprintSize"])).sprintSize === 5 && /81 to 85/.test(sized.text), sized.text);
// The lines: one per ayah, green for what is memorized, amber and red where something was
// heard differently. Under the pointer they grow, the one it is on the most.
const flag = (word, tone, title, text) => ({ word, tone, title, heard: "زَ", has: "ذَ", text });
await set({ marks: { 56: { 79: { tone: "amber", words: 4, at: 1, flags: [flag(1, "amber", "A different short vowel was heard", "يَمَسُّهُ")] }, 83: { tone: "red", words: 4, at: 2, flags: [flag(1, "red", "A different letter was heard", "إِذَا")] } }, 36: { 12: { tone: "red", words: 5, at: 1, flags: [flag(0, "red", "A different letter was heard", "")] } } }, progress: { 55: 78, 56: 80, 36: 40 } });
await sleep(700);
const lines = () =>
  page.evaluate(() => {
    const row = document.getElementById("hifz-focus-panel").shadowRoot.querySelector(".ticks[data-ticks]");
    const all = [...row.querySelectorAll("i")];
    const size = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]; };
    return {
      n: all.length, green: all.filter((el) => el.className === "d").length, amber: all.findIndex((el) => el.classList.contains("a")) + 1, red: all.findIndex((el) => el.classList.contains("r")) + 1,
      sizes: all.map(size), tip: row.querySelector(".tip.on")?.textContent || "", role: row.getAttribute("role"), now: row.getAttribute("aria-valuenow"),
    };
  });
let ln = await lines();
check("the slider is one line per ayah, green up to what is memorized", ln.n === 96 && ln.green === 79 && ln.role === "slider" && ln.now === "80", JSON.stringify({ n: ln.n, green: ln.green, now: ln.now }));
check("ayahs with something heard differently are amber or red", ln.amber === 79 && ln.red === 83, `${ln.amber}, ${ln.red}`);
const line = await root().locator(".ticks[data-ticks]").boundingBox();
const xOf = (ayah) => line.x + (line.width * (ayah - 0.5)) / 96;
await page.mouse.move(xOf(40), line.y + line.height - 4);
await sleep(450);
const grown = await lines();
const [w40, h40] = grown.sizes[39];
const [w41, h41] = grown.sizes[40];
const [w43, h43] = grown.sizes[42];
const [w60, h60] = grown.sizes[59];
check("the line under the pointer grows, and says its ayah", grown.tip === "Ayah 40" && h40 > h60 * 1.8 && w40 > w60 * 1.4, `${grown.tip}: ${w40}x${h40} against ${w60}x${h60}`);
check("the lines beside it grow too, less the further away", h41 > h43 && h43 > h60 && h41 < h40 && w41 > w60, `${h40} > ${h41} > ${h43} > ${h60}`);
await page.screenshot({ path: path.join(SHOTS, "panel-3-lines.png") });
await page.mouse.click(xOf(40), line.y + line.height - 4);
await sleep(600);
check("a click on a line sets what is memorized up to that ayah", (await get(["plan"])).plan.memorized === 40, JSON.stringify((await get(["plan"])).plan));
await page.mouse.move(xOf(40), line.y + line.height - 4);
await page.mouse.down();
await page.mouse.move(xOf(46), line.y + line.height - 4, { steps: 5 });
await page.mouse.move(xOf(50), line.y + line.height - 4, { steps: 5 });
await page.mouse.up();
await sleep(600);
check("dragging along the lines sets it too", (await get(["plan"])).plan.memorized === 50, String((await get(["plan"])).plan.memorized));
check("what is memorized is kept for each surah", (await get(["progress"])).progress[56] === 50, JSON.stringify((await get(["progress"])).progress));
await page.mouse.move(300, 600);
await sleep(300);
check("away from the lines they are their own size again", (await lines()).tip === "" && (await lines()).sizes[39][1] === (await lines()).sizes[59][1]);

// The surah's name opens the surah list, to the left of the rest.
await root().locator('[data-act="surahs"]').first().click();
await sleep(1300);
const listed = () =>
  page.evaluate(() => {
    const root = document.getElementById("hifz-focus-panel").shadowRoot;
    const list = root.querySelector(".surahs");
    const main = root.querySelector(".tile.head.main");
    if (!list) return null;
    const rows = [...list.querySelectorAll(".srow")];
    const seen = rows.filter((r) => !r.hidden);
    const row = (c) => rows[c - 1].innerText.replace(/\s+/g, " ").trim();
    return {
      left: list.getBoundingClientRect().right <= main.getBoundingClientRect().left, glass: (list.style.backdropFilter || "").includes("url("),
      rows: rows.length, seen: seen.length, names: seen.slice(0, 4).map((r) => r.querySelector(".nm").textContent),
      here: list.querySelector(".here").innerText.replace(/\s+/g, " ").trim(), marks: list.querySelectorAll(".here .mk").length,
      r55: row(55), r56: row(56), r36: row(36), dot36: !!rows[35].querySelector(".dot"), dot55: !!rows[54].querySelector(".dot"),
    };
  });
let ls = await listed();
check("the surah list opens to the left of the panel, as glass", !!ls && ls.left && ls.glass, JSON.stringify(ls && { left: ls.left, glass: ls.glass }));
check("it lists every surah with how much of it is memorized", ls.rows === 114 && /78 ayahs 100%/.test(ls.r55) && /96 ayahs 52%/.test(ls.r56) && /83 ayahs 48%/.test(ls.r36), `${ls.r55} | ${ls.r56} | ${ls.r36}`);
check("the surah in hand is on top with its marks", /56 Al-Waqi'ah 52%/.test(ls.here) && /50 of 96 ayahs, 2 places to look at again/.test(ls.here) && ls.marks === 2 && /A different letter was heard/.test(ls.here), ls.here);
check("a surah with something to look at again has a dot", ls.dot36 && !ls.dot55);
await page.screenshot({ path: path.join(SHOTS, "panel-4-surahs.png") });
await root().locator("#s-find").click();
await page.keyboard.type("yas");
await sleep(400);
ls = await listed();
check("the search narrows the list as it is typed", ls.seen === 1 && ls.names[0] === "Ya-Sin", JSON.stringify(ls.names));
await root().locator('.srow[data-ch="36"]').click();
await sleep(900);
const chose = await get(["plan"]);
check("choosing a surah makes it the one in hand, with what was memorized of it", chose.plan.chapter === 36 && chose.plan.memorized === 40 && chose.plan.goal === 83, JSON.stringify(chose.plan));
// (quran.com is not reachable in this test: the tab that opens shows an error page.)
const tabs = await worker.evaluate(async () => (await chrome.tabs.query({})).map((t) => ({ id: t.id, url: t.pendingUrl || t.url })));
const went = tabs.find((t) => /^https:\/\/quran\.com\/36\?startingVerse=41$/.test(t.url));
check("and quran.com opens at it, at the next ayah", !!went, tabs.map((t) => t.url).join(" "));
if (went) await worker.evaluate((id) => chrome.tabs.remove(id), went.id);
await page.bringToFront();
await sleep(500);
ls = await listed();
check("the list then shows that surah and its marks", !!ls && /36 Ya-Sin 48%/.test(ls.here) && ls.marks === 1, ls && ls.here);
await root().locator('.surahs [data-act="surahs"]').click();
await sleep(600);
check("Done closes the list", (await listed()) === null);
await set({ plan: { chapter: 56, memorized: 84, goal: 96 }, sprintSize: 3 });
await sleep(400);

// Settings: feedback and how it is shown; the cool-down, off until it is turned on.
await click("Settings");
await sleep(600);
const row = () =>
  page.evaluate(() => {
    const root = document.getElementById("hifz-focus-panel").shadowRoot;
    const box = root.querySelector('input[data-set="cooldown"]');
    const fb = root.querySelector('input[data-set="feedback"]');
    return {
      has: !!box, on: box && box.checked, disabled: box && box.disabled,
      length: (root.querySelector('[data-act="cdMore"]')?.parentElement.innerText || "").replace(/\s+/g, " ").trim(),
      captions: !!root.querySelector('input[data-set="captions"]'),
      feedback: fb && fb.checked,
      styles: [...root.querySelectorAll('[data-act="fstyle"]')].map((b) => `${b.innerText.trim()}${b.getAttribute("aria-pressed") === "true" ? "*" : ""}`).join("|"),
      lines: root.querySelectorAll(".tile.head .ticks").length,
      cstyles: [...root.querySelectorAll('[data-act="cstyle"]')].map((b) => `${b.innerText.trim()}${b.getAttribute("aria-pressed") === "true" ? "*" : ""}`).join("|"),
      tajweed: !!root.querySelector('input[data-set="captionTajweed"]'),
    };
  });
const first = await row();
check("the cool-down is off, with no length to set", first.has && !first.on && !first.disabled && first.length === "", JSON.stringify(first));
check("feedback is on, shown as dots, with three ways to show it", first.feedback === true && first.styles === "Dotted*|Underline|Highlight", first.styles);
check("the settings header has no stray line", first.lines === 0, String(first.lines));
await page.evaluate(() => document.getElementById("hifz-focus-panel").shadowRoot.querySelector('[data-act="fstyle"][data-style="wash"]').click());
await sleep(400);
check("choosing Highlight saves it", (await get(["feedbackStyle"])).feedbackStyle === "wash" && (await row()).styles === "Dotted|Underline|Highlight*", (await row()).styles);
check("with captions off there is no caption style to choose", (await row()).cstyles === "" && !(await row()).tajweed);
await set({ captions: true });
await sleep(500);
check("with captions on: four caption styles, glass first, and tajweed colors", (await row()).cstyles === "Glass*|Bubble|Plain|Classic" && (await row()).tajweed, (await row()).cstyles);
await page.evaluate(() => document.getElementById("hifz-focus-panel").shadowRoot.querySelector('[data-act="cstyle"][data-style="classic"]').click());
await page.evaluate(() => document.getElementById("hifz-focus-panel").shadowRoot.querySelector('input[data-set="captionTajweed"]').click());
await sleep(500);
const capset = await get(["captionStyle", "captionTajweed"]);
check("choosing a caption style and tajweed colors saves them", capset.captionStyle === "classic" && capset.captionTajweed === true && (await row()).cstyles === "Glass|Bubble|Plain|Classic*", JSON.stringify(capset));
await page.screenshot({ path: path.join(SHOTS, "panel-6-settings.png") });
await set({ feedbackStyle: "dots" });
await page.screenshot({ path: path.join(SHOTS, "panel-3-settings.png") });
await page.evaluate(() => document.getElementById("hifz-focus-panel").shadowRoot.querySelector('input[data-set="cooldown"]').click());
await sleep(400);
const onRow = await row();
check("turning the cool-down on shows its length", (await get(["cooldown"])).cooldown === true && onRow.on && /15 min/.test(onRow.length), JSON.stringify(onRow));
await page.evaluate(() => document.getElementById("hifz-focus-panel").shadowRoot.querySelector('[data-act="cdMore"]').click());
await sleep(400);
check("the length goes up in steps of five minutes", (await get(["cooldownMinutes"])).cooldownMinutes === 20 && /20 min/.test((await row()).length), JSON.stringify(await get(["cooldownMinutes"])));
await click("Done");
await sleep(400);

// With the cool-down on, ending a session early asks first, resets the streak and keeps sites blocked.
await click("Begin");
await sleep(600);
check("Begin starts a session from the panel", !!(await get(["sprint"])).sprint);
await click("End session");
await sleep(500);
const confirm = await read();
check("with the cool-down on, End session asks first and says what it costs", /End session\? Your streak resets and sites stay blocked for 20 minutes\./.test(confirm.text) && !!(await get(["sprint"])).sprint, confirm.text);
await page.screenshot({ path: path.join(SHOTS, "panel-4-end.png") });
await click("End session");
await sleep(600);
const cooled = await get(["sprint", "sessionEnd", "last", "stats"]);
const mins = (cooled.sessionEnd - Date.now()) / 60000;
check("ending early starts the cool-down and resets the streak", cooled.sprint === null && mins > 19.5 && mins <= 20 && cooled.stats.streak === 0 && cooled.last.reset === true, `${mins.toFixed(2)} min, streak ${cooled.stats.streak}`);
const last = await read();
check("the card says so, with the time left", /Session ended\. Sites stay blocked for (19|20):\d\d\./.test(last.text), last.text);
await click("Settings");
await sleep(500);
const locked = await row();
check("the cool-down can't be changed while it runs", locked.on && locked.disabled, JSON.stringify(locked));
await click("Done");
await sleep(400);
await set({ sessionEnd: 0, last: null, cooldown: false });
await sleep(400);

// It closes like a popup.
await page.mouse.click(200, 600);
await sleep(700);
check("a click elsewhere closes it", await page.evaluate(() => document.getElementById("hifz-focus-panel").shadowRoot.querySelector(".panel").hidden));

// Chrome's own popup shows the same screen.
const extId = new URL(worker.url()).host;
const popup = await ctx.newPage();
await popup.setViewportSize({ width: 356, height: 520 });
await popup.goto(`chrome-extension://${extId}/popup.html`);
await sleep(900);
await popup.screenshot({ path: path.join(SHOTS, "panel-5-popup.png") });
check("the popup shows the same simpler screen", /Khalwa session/.test(await popup.evaluate(() => document.body.innerText)) && (await popup.locator(".strand, .bead").count()) === 0);

await popup.locator('[data-act="surahs"]').first().click();
await sleep(700);
const inPopup = await popup.evaluate(() => ({ list: !!document.querySelector(".surahs .srow"), main: !!document.querySelector(".tile.head.main") && getComputedStyle(document.querySelector(".tile.head.main")).display !== "none" }));
check("in the popup the surah list takes the screen", inPopup.list && !inPopup.main, JSON.stringify(inPopup));
await popup.screenshot({ path: path.join(SHOTS, "panel-7-popup-surahs.png") });

// Before any goal is chosen (a new install): settings can be reached all the same, so captions
// on a video can be set up without choosing a surah first.
await set({ plan: null, sprint: null });
await popup.reload();
await sleep(900);
const fresh = await popup.evaluate(() => ({ setup: !!document.querySelector('[data-k="t-setup"]'), gear: !!document.querySelector('[data-k="t-setup"] [data-act="settings"]') }));
check("with no goal yet, the first screen has the settings button", fresh.setup && fresh.gear, JSON.stringify(fresh));
await popup.locator('[data-k="t-setup"] [data-act="settings"]').click();
await sleep(600);
const freshSet = await popup.evaluate(() => ({ captions: !!document.querySelector('input[data-set="captions"]'), marked: [...document.querySelectorAll('[data-act="fset"]')].map((b) => b.innerText.trim() + (b.getAttribute("aria-pressed") === "true" ? "*" : "")).join("|") }));
check("and it opens settings, with captions and how much is marked", freshSet.captions && freshSet.marked === "Careful*|More|Most", JSON.stringify(freshSet));
await popup.screenshot({ path: path.join(SHOTS, "panel-8-settings-no-goal.png") });
await popup.locator('[data-act="closeSettings"]').first().click();
await sleep(500);
check("closing settings goes back to the first screen", await popup.evaluate(() => !!document.querySelector('[data-k="t-setup"]')));

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

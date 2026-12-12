// The whole of Khalwa on live quran.com and youtube.com: the goal form, blocking, a
// Khalwa session from start to finish (in storage and messages a session is still called a
// sprint), the bar on the page in both layouts, the eye, themes, ending a session with and
// without the cool-down, strict mode, and the default of sites staying open between sessions.
// Usage: node tests/extension/end-to-end.mjs <extension folder> [folder for screenshots]
import { createRequire } from "module";
import os from "os";
import fs from "fs";
import path from "path";
import http from "http";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");

const EXT = process.argv[2];
const SHOTS = process.argv[3];
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "hifz2-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The bar has the listening page (http://localhost:8765) opened ahead of the microphone: in
// a session, and when the eye is turned on. Nothing is recited in this test, so localhost is
// pointed at an empty page of the test's own instead of whatever is really served there.
const PORT = 8799;
const server = http.createServer((_req, res) => res.writeHead(404).end("no listening page in this test"));
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const ctx = await chromium.launchPersistentContext(userDir, {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}`],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = sw.url().split("/")[2];
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));

let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};

// An extension page we keep open to read state and the badge.
const ext = await ctx.newPage();
await ext.setViewportSize({ width: 356, height: 640 });
await ext.goto(`chrome-extension://${extId}/popup.html`);
const store = () => ext.evaluate(() => chrome.storage.local.get(null));
const setStore = (o) => ext.evaluate((o) => chrome.storage.local.set(o), o);
const badge = () => ext.evaluate(() => chrome.action.getBadgeText({}));
const msg = (m) => ext.evaluate((m) => chrome.runtime.sendMessage(m), m);
const isBlocked = (p) => p.url().startsWith(`chrome-extension://${extId}/blocked.html`);
async function visit(url) {
  const p = await ctx.newPage();
  try { await p.goto(url, { timeout: 15000, waitUntil: "commit" }); } catch {}
  await sleep(700);
  return p;
}
const shot = (p, name, opts = {}) => SHOTS && p.screenshot({ path: `${SHOTS}/${name}.png`, ...opts });

await sleep(800);

// ---- 1. Setup form in the popup ----
check("popup shows the setup form first", await ext.locator("#f-chapter").count() === 1);
await shot(ext, "popup-1-setup", { fullPage: true });
await ext.selectOption("#f-chapter", "56");
await sleep(200);
check("goal defaults to the whole surah", (await ext.inputValue("#f-goal")) === "96", await ext.inputValue("#f-goal"));
await ext.fill("#f-memorized", "200");
await ext.click('[data-act="saveGoal"]');
await sleep(300);
check("rejects memorized > surah length", (await ext.locator(".note.bad").count()) === 1 && !(await store()).plan);
await ext.fill("#f-memorized", "10");
await ext.click('[data-act="saveGoal"]');
await sleep(500);
let s = await store();
check("plan saved", s.plan && s.plan.chapter === 56 && s.plan.memorized === 10 && s.plan.goal === 96, JSON.stringify(s.plan));
await shot(ext, "popup-2-plan", { fullPage: true });

// ---- 2. Without a session nothing is blocked, unless "While quran.com is open" is on ----
check("the setting starts off", (await ext.evaluate(() => chrome.storage.local.get({ autoMode: "unset" }))).autoMode === false);
let yt = await visit("https://www.youtube.com/");
check("no quran.com tab → youtube open", !isBlocked(yt), yt.url().slice(0, 60));
const quran = await ctx.newPage();
await quran.goto("https://quran.com/56?startingVerse=11", { waitUntil: "domcontentloaded", timeout: 40000 });
await quran.waitForSelector('[data-verse-key="56:11"]', { timeout: 25000 });
await sleep(3000);
await quran.evaluate(() => document.querySelector('[class*="floatingReaderPrompt"]')?.remove());
check("no session: no badge with quran.com open", (await badge()) === "", await badge());
check("no session: youtube stays open with quran.com open", !isBlocked(yt), yt.url().slice(0, 70));
const ytNew = await visit("https://www.youtube.com/");
check("no session: a new visit to youtube opens too", !isBlocked(ytNew), ytNew.url().slice(0, 70));
await ytNew.close();
check("no session: the dock says sites are open", !/blocked/i.test(await quran.locator("#hifz-focus-dock").innerText()), (await quran.locator("#hifz-focus-dock").innerText()).slice(0, 120));
// turned on, it blocks without a session (the rest of this test keeps it on, for the break)
await setStore({ autoMode: true });
await sleep(1200);
check("setting on: badge ON with quran.com open", (await badge()) === "ON", await badge());
check("setting on: open youtube tab gets blocked", isBlocked(yt), yt.url().slice(0, 70));
await sleep(1500);
check("setting on: blocked page says why", (await yt.locator("#msg .sr").innerText()) === "youtube.com is blocked while quran.com is open", await yt.locator("#msg .sr").innerText().catch(() => "?"));
check("setting on: the ayah is up next, not being memorized", (await yt.locator(".pt").first().getAttribute("aria-label")) === "Ayah 11, up next", await yt.locator(".pt").first().getAttribute("aria-label").catch(() => "?"));

// ---- 3. The dock on quran.com ----
const dock = quran.locator("#hifz-focus-dock");
check("dock is on the page", (await dock.count()) === 1);
check("dock shows the plan", (await dock.locator(".title").innerText()) === "Al-Waqi'ah", await dock.locator(".title").innerText());
check("popup takes quran.com's colors", (await ext.evaluate(() => document.documentElement.style.getPropertyValue("--paper"))) === "255, 255, 255" && !!(await store()).theme, JSON.stringify((await store()).theme));
check("memorized ayahs are ticked (verse-by-verse)", (await quran.locator('[data-verse-key="56:10"] .hf-chip-known').count()) <= 1);
const blurOf = (loc) => quran.evaluate((loc) => { const el = document.querySelector(`[data-word-location="${loc}"]`); return el ? getComputedStyle(el).filter : "not on the page"; }, loc);
// How many of the words on the page are hidden, of how many.
const hidden = () => quran.evaluate(() => { const all = [...document.querySelectorAll("[data-word-location]")]; return [all.filter((el) => getComputedStyle(el).filter.includes("blur")).length, all.length]; });
check("the idle bar says Begin, with no − / + (the count is set in the panel)", (await dock.locator('.dock [data-act="start"]').innerText()).trim() === "Begin" && (await dock.locator('[data-act="inc"], [data-act="dec"]').count()) === 0, await dock.locator(".dock").innerText());
// What the bar says: its text, and the titles of its buttons.
const barWords = () => quran.evaluate(() => { const bar = document.getElementById("hifz-focus-dock").shadowRoot.querySelector(".wrap"); return [bar.innerText, ...[...bar.querySelectorAll("[title]")].map((el) => el.title)].join(" | ").replace(/\s+/g, " "); });
check("the bar never says sprint", !/sprint/i.test(await barWords()) && /Begin a Khalwa session: ayahs 11–13/.test(await barWords()), await barWords());
// The eye is there without a session too, and hides every ayah on the page.
check("the eye is in the bar outside a session", (await dock.locator('.dock [data-act="test"]').count()) === 1);
await dock.locator('.dock [data-act="test"]').click();
await sleep(600);
let hid = await hidden();
check("outside a session the eye hides every ayah on the page", hid[1] > 0 && hid[0] === hid[1] && (await quran.evaluate(() => sessionStorage.getItem("hf-hide"))) === "1", hid.join(" of "));
await dock.locator('.dock [data-act="test"]').click();
await sleep(600);
hid = await hidden();
check("the eye off shows them again", hid[0] === 0 && (await quran.evaluate(() => sessionStorage.getItem("hf-hide"))) === "0", hid.join(" of "));

// ---- 4. Begin a session from the dock ----
await dock.locator('[data-act="start"]').click();
await sleep(700);
s = await store();
check("session 11–13 started", s.sprint && s.sprint.from === 11 && s.sprint.to === 13 && s.sprint.done === 10, JSON.stringify(s.sprint));
check("badge shows 0/3", (await badge()) === "0/3", await badge());
check("ayah 11 has the Mark button", (await quran.locator('[data-verse-key="56:11"] [data-hf-act="mark"]').count()) === 1);
check("ayah 13 has the goal flag", (await quran.locator('[data-verse-key="56:13"] .hf-chip-goal').count()) === 1);
check("in a session the bar has three dots with no − / + around them, and End session", (await dock.locator(".dock .pill").count()) === 3 && (await dock.locator('[data-act="more"], [data-act="less"]').count()) === 0 && (await dock.locator('.dock [data-act="quit"]').getAttribute("title")) === "End session", await dock.locator('.dock [data-act="quit"]').getAttribute("title"));

// mark on the page, then from the popup
await quran.locator('[data-verse-key="56:11"] [data-hf-act="mark"]').click();
await sleep(600);
check("marking on the page → done=11", (await store()).sprint.done === 11);
check("badge shows 1/3", (await badge()) === "1/3", await badge());
await shot(ext, "popup-3-session", { fullPage: true });
const popupText = async () => (await ext.evaluate(() => document.body.innerText)).replace(/\s+/g, " ").trim();
check("the popup's card: the ayah, the session's size typed in place, End session", /Now Ayah 12 1 of in this session/.test(await popupText()) && (await ext.inputValue('input[data-num="size"]')) === "3" && (await ext.locator('[data-act="quit"]').innerText()).trim() === "End session" && !/sprint/i.test(await popupText()), await popupText());
await ext.click('[data-act="mark"]');
await sleep(600);
check("marking in the popup → done=12", (await store()).sprint.done === 12);
await quran.locator('[data-verse-key="56:12"] [data-hf-act="undo"]').click();
await sleep(600);
check("undo → done=11", (await store()).sprint.done === 11);
let r = await msg({ type: "markAyah", ayah: 13 });
check("can't skip ahead (marking 13 before 12 is ignored)", (await store()).sprint.done === 11, JSON.stringify(r));
r = await msg({ type: "startSprint", count: 2 });
check("can't start a second session", r.ok === false && r.error === "A session is already running.", r.error);
r = await msg({ type: "setPlan", chapter: 2, memorized: 0, goal: 286 });
check("can't change the goal mid-session", r.ok === false && r.error === "Finish or end your session first.", r.error);
await ext.click('[data-act="settings"]');
await sleep(200);
check("settings toggles locked during a session", await ext.locator('[data-set="autoMode"]').isDisabled());
await shot(ext, "popup-5-settings", { fullPage: true });
await ext.click('[data-act="closeSettings"]');
await sleep(200);

// blocked page during a session
const yt2 = await visit("https://www.youtube.com/watch?v=abc");
check("youtube blocked during a session", isBlocked(yt2));
await sleep(1200);
check("blocked page shows the session", (await yt2.locator("#over").innerText()) === "Al-Waqi'ah" && (await yt2.locator("#big").innerText()) === "12", await yt2.locator("#centre").innerText().catch(() => "?"));
check("blocked page ring: 3 points, 1 done, 1 current", (await yt2.locator(".pt").count()) === 3 && (await yt2.locator(".pt.done").count()) === 1 && (await yt2.locator(".pt.now").count()) === 1);
check("blocked page message", (await yt2.locator("#msg .sr").innerText()) === "youtube.com opens in 2 ayahs", await yt2.locator("#msg .sr").innerText().catch(() => "?"));
check("blocked page heading", (await yt2.locator("#heading").evaluate((e) => e.textContent)) === "youtube.com opens when you finish this session", await yt2.locator("#heading").evaluate((e) => e.textContent).catch(() => "?"));
await shot(yt2, "blocked-session");

// two fast clicks only count once each
await Promise.all([msg({ type: "markAyah", ayah: 12 }), msg({ type: "markAyah", ayah: 12 })]);
await sleep(500);
check("double click marks only one ayah", (await store()).sprint.done === 12, String((await store()).sprint?.done));

// ---- 5. Finish the session ----
await dock.locator('[data-act="mark"]').click();
await sleep(900);
s = await store();
check("session finished", s.sprint === null && s.plan.memorized === 13, JSON.stringify({ sprint: s.sprint, plan: s.plan }));
check("stats: streak 1, 3 ayahs, 1 session", s.stats.streak === 1 && s.stats.totalAyahs === 3 && s.stats.sprints === 1, JSON.stringify(s.stats));
const brk = Math.round((s.breakUntil - Date.now()) / 60000);
check("earned a 15 min break", brk === 15, `${brk} min`);
check("badge cleared during break", (await badge()) === "", await badge());
const yt3 = await visit("https://www.youtube.com/");
check("youtube open during break, even with quran.com open", !isBlocked(yt3), yt3.url().slice(0, 60));
await sleep(1500);
check("blocked page says the site is open", (await yt2.locator("#msg .sr").innerText()) === "youtube.com is open again" && await yt2.locator("#continue").isVisible(), await yt2.locator("#msg .sr").innerText());
check("dock shows the result", (await dock.locator(".bubble").innerText()).includes("3 ayahs memorized"), await dock.locator(".bubble").innerText().catch(() => "?"));
check("the popup says Session done, and offers another", /Session done 3 ayahs memorized\./.test(await popupText()) && (await ext.locator('[data-act="another"]').innerText()).trim() === "Another session", await popupText());
await shot(ext, "popup-4-done", { fullPage: true });

// break ends → auto blocking comes back
await setStore({ breakUntil: Date.now() - 1 });
await sleep(900);
check("after the break, blocking returns (quran.com open)", (await badge()) === "ON" && isBlocked(yt3), await badge());

// ---- 6. Mushaf layout: pick an ayah on the page ----
await quran.click('[data-testid="reading-button"]');
await quran.waitForSelector('[class*="Line_container"]', { timeout: 20000 });
await sleep(3500);
await quran.evaluate(() => document.querySelector('[class*="floatingReaderPrompt"]')?.remove());
// With a goal the bar has no pick button any more (its place is the list of marked
// places). Picking on the page is how a first goal is set, so it is tried without one.
const planWas = (await store()).plan;
const sizeWas = (await store()).sprintSize;
await setStore({ plan: null });
await sleep(800);
await dock.locator('[data-act="pickSprint"]').click();
await quran.hover('[data-word-location="56:15:2"]');
await sleep(500);
check("with no goal, hover previews the range", (await quran.locator(".hf-shape-pick").count()) >= 1 && (await dock.locator(".bubble").innerText()).includes("1–15") && (await dock.locator('.bubble [data-act="pickSprint"]').innerText()).trim() === "Session to here", await dock.locator(".bubble").innerText().catch(() => "?"));
await dock.locator('.bubble [data-act="pickKnow"]').click();
await quran.hover('[data-word-location="56:13:2"]');
await sleep(300);
await quran.click('[data-word-location="56:13:2"]');
await sleep(900);
s = await store();
check('"I know up to here" on an ayah sets what is memorized', s.plan && s.plan.chapter === 56 && s.plan.memorized === 13, JSON.stringify(s.plan));
check("what is memorized is kept per surah", s.progress && s.progress[56] === 13, JSON.stringify(s.progress));
await setStore({ plan: { ...planWas, memorized: 13 }, sprintSize: 2 });
await sleep(800);
check("with a goal the bar has the list button where the pick button was", (await dock.locator('.dock [data-act="pickSprint"]').count()) === 0 && (await dock.locator('.dock [data-act="marks"]').count()) === 1);
await dock.locator('.dock [data-act="start"]').click();
await sleep(900);
s = await store();
check("Begin starts session 14–15", s.sprint && s.sprint.from === 14 && s.sprint.to === 15, JSON.stringify(s.sprint));
await setStore({ sprintSize: sizeWas || 3 });
check("mushaf: current ayah outlined, goal flagged", (await quran.locator(".hf-shape-current").count()) >= 1 && (await quran.locator(".hf-flag").count()) === 1);
const dim = await quran.evaluate(() => [getComputedStyle(document.querySelector('[data-word-location="56:20:1"]') || document.body).opacity, getComputedStyle(document.querySelector('[data-word-location="56:14:1"]')).opacity]);
check("mushaf: ayahs outside the session are dimmed", dim[0] === "0.3" && dim[1] === "1", dim.join(" vs "));
await dock.locator('[data-act="mark"]').click();
await sleep(700);
check("mushaf: done ayah gets the green wash", (await quran.locator(".hf-shape-done").count()) >= 1 && (await store()).sprint.done === 14);
// The eye hides every ayah on the page, in the session or not; a click on a hidden ayah
// opens just that one, and another click hides it again.
await dock.locator('.dock [data-act="test"]').click();
await sleep(600);
hid = await hidden();
check("in a session the eye hides every ayah on the page, not just the current one", hid[1] > 0 && hid[0] === hid[1] && (await blurOf("56:15:1")).includes("blur") && (await blurOf("56:14:1")).includes("blur") && (await blurOf("56:20:1")).includes("blur"), `${hid.join(" of ")}; 15: ${await blurOf("56:15:1")}, 14: ${await blurOf("56:14:1")}, 20: ${await blurOf("56:20:1")}`);
check("there is no hint bubble for it", (await dock.locator(".bubble").count()) === 0, await dock.locator(".bubble").innerText().catch(() => ""));
await quran.click('[data-word-location="56:15:1"]');
await sleep(600);
check("clicking a hidden ayah opens just that ayah", !(await blurOf("56:15:1")).includes("blur") && !(await blurOf("56:15:2")).includes("blur") && (await blurOf("56:14:1")).includes("blur") && (await blurOf("56:16:1")).includes("blur"), `15: ${await blurOf("56:15:1")}, 14: ${await blurOf("56:14:1")}, 16: ${await blurOf("56:16:1")}`);
await quran.click('[data-word-location="56:15:1"]');
await sleep(600);
check("clicking it again hides it", (await blurOf("56:15:1")).includes("blur"), await blurOf("56:15:1"));
await dock.locator('.dock [data-act="test"]').click();
await sleep(600);
hid = await hidden();
check("the eye off shows the page again", hid[0] === 0, hid.join(" of "));

// ---- 7. Theme following ----
const themeOf = () => quran.evaluate(() => ({ ink: document.documentElement.style.getPropertyValue("--hf-ink-rgb"), page: document.documentElement.style.getPropertyValue("--hf-page-rgb"), dark: document.getElementById("hifz-focus-dock").shadowRoot.querySelector(".wrap").classList.contains("dark") }));
const light = await themeOf();
check("light theme read from the page", light.page === "255, 255, 255" && !light.dark, JSON.stringify(light));
await quran.evaluate(() => document.body.setAttribute("data-theme", "dark"));
await sleep(900);
const dark = await themeOf();
check("switching quran.com to dark flips the glass", dark.dark && dark.page === "31, 33, 37", JSON.stringify(dark));
await quran.mouse.move(30, 500);
await shot(quran, "theme-dark");
await quran.evaluate(() => document.body.setAttribute("data-theme", "sepia"));
await sleep(900);
const sepia = await themeOf();
check("sepia keeps a warm light glass", !sepia.dark && sepia.page === "248, 235, 213", JSON.stringify(sepia));
await shot(quran, "theme-sepia");
await sleep(400);
check("popup follows the switch to sepia", (await ext.evaluate(() => document.documentElement.style.getPropertyValue("--paper"))) === "248, 235, 213");
await shot(ext, "popup-6-sepia", { fullPage: true });
await quran.evaluate(() => document.body.removeAttribute("data-theme"));
await sleep(600);
await shot(quran, "theme-light");

// ---- 8. End a session early ----
// The cool-down is off unless it is turned on: End session just ends it.
await dock.locator('[data-act="quit"]').click();
await sleep(900);
s = await store();
check("End session ends it at once, with no question", s.sprint === null && (await dock.locator('[data-act="quitYes"], [data-k="b-quit"]').count()) === 0, JSON.stringify(s.sprint));
check("ended early: kept ayah 14", s.plan.memorized === 14, JSON.stringify(s.plan));
check("ended early: streak kept, total = 4", s.stats.streak === 1 && s.stats.totalAyahs === 4 && s.stats.sprints === 1 && s.last.kind === "gaveUp" && s.last.reset === false, JSON.stringify({ stats: s.stats, last: s.last }));
check("ended early: no cool-down", !(s.sessionEnd > 0) && (await badge()) !== "WAIT", `${s.sessionEnd} ${await badge()}`);
check("the bar says the session ended and what was kept, nothing about the streak", (await dock.locator(".bubble .grow").innerText()).trim() === "Session ended. 1 ayah kept.", await dock.locator(".bubble").innerText().catch(() => "?"));

// With the cool-down on it asks first, resets the streak and keeps sites blocked.
await setStore({ cooldown: true });
await sleep(700);
await dock.locator('[data-act="start"]').click();
await sleep(900);
s = await store();
check("Begin starts session 15–17", s.sprint && s.sprint.from === 15 && s.sprint.to === 17, JSON.stringify(s.sprint));
await dock.locator('[data-act="mark"]').click();
await sleep(700);
await dock.locator('[data-act="quit"]').click();
await sleep(500);
check("cool-down on: End session asks first and says what it costs", (await dock.locator('[data-k="b-quit"] .grow').innerText()).trim() === "End session? Your streak resets and sites stay blocked for 15 minutes." && !!(await store()).sprint, await dock.locator(".bubble").innerText().catch(() => "?"));
const quitButtons = (await dock.locator('[data-k="b-quit"] button').allInnerTexts()).map((t) => t.trim()).join(" | ");
check("cool-down on: the question's buttons are Keep going and End session", quitButtons === "Keep going | End session", quitButtons);
await dock.locator('[data-act="quitYes"]').click();
await sleep(900);
s = await store();
check("gave up: session cleared, kept ayah 15", s.sprint === null && s.plan.memorized === 15, JSON.stringify(s.plan));
check("gave up: streak reset, total = 5", s.stats.streak === 0 && s.stats.totalAyahs === 5 && s.stats.sprints === 1 && s.last.reset === true, JSON.stringify(s.stats));
const cd = Math.round((s.sessionEnd - Date.now()) / 60000);
check("gave up: 15 min cool-down", cd === 15, `${cd} min`);
check("badge shows WAIT", (await badge()) === "WAIT", await badge());
check("the bar says so, with the time left", /^Session ended\. 1 ayah kept\. Streak reset\. Sites unblock in (15:00|14:\d\d)\.$/.test((await dock.locator(".bubble .grow").innerText()).trim()), await dock.locator(".bubble").innerText().catch(() => "?"));
await quran.close();
await sleep(800);
const yt4 = await visit("https://www.youtube.com/");
check("cool-down blocks even with quran.com closed", isBlocked(yt4));
await sleep(1200);
await shot(yt4, "blocked-cooldown");
check("blocked page shows the cool-down", (await yt4.locator("#over").innerText()) === "Blocked for" && /^\d+:\d\d$/.test(await yt4.locator("#big").innerText()) && (await yt4.locator("#msg .sr").innerText()) === "Finish a session to open youtube.com", await yt4.locator("#centre").innerText());
await setStore({ sessionEnd: Date.now() - 1 });
await sleep(1000);
check("cool-down over → badge clear", (await badge()) === "", await badge());
const yt5 = await visit("https://www.youtube.com/");
check("cool-down over → youtube open", !isBlocked(yt5));
await setStore({ cooldown: false });

// ---- 9. Finishing a goal, and strict mode ----
await msg({ type: "setPlan", chapter: 112, memorized: 3, goal: 4 });
await msg({ type: "startSprint", count: 5 });
s = await store();
check("session is capped at the goal", s.sprint.from === 4 && s.sprint.to === 4, JSON.stringify(s.sprint));
await setStore({ strict: true });
await sleep(700);
const ex = await visit("https://example.com/");
check("strict mode blocks everything else during a session", isBlocked(ex));
await msg({ type: "markAyah", ayah: 4 });
await sleep(700);
s = await store();
check("finishing the last ayah completes the goal", s.last.kind === "goalDone" && s.plan.memorized === 4, JSON.stringify(s.last));
check("streak back to 1", s.stats.streak === 1, JSON.stringify(s.stats));
r = await msg({ type: "startSprint", count: 1 });
check("nothing left for a session after the goal", r.ok === false, r.error);
r = await msg({ type: "giveUp" });
check("nothing to end when no session is running", r.ok === false && r.error === "No session is running.", r.error);
await setStore({ strict: false });

// ---- 10. The default: after a finished session sites stay open until the next session ----
await setStore({ autoMode: false });
await sleep(700);
const quran2 = await ctx.newPage();
await quran2.goto("https://quran.com/112", { waitUntil: "domcontentloaded", timeout: 40000 });
await sleep(2500);
await msg({ type: "setPlan", chapter: 112, memorized: 0, goal: 4 });
await msg({ type: "startSprint", count: 1 });
await sleep(900);
const yt6 = await visit("https://www.youtube.com/");
check("default: youtube blocked during the session", isBlocked(yt6) && (await badge()) === "0/1", await badge());
await msg({ type: "markAyah", ayah: 1 });
await sleep(1500);
s = await store();
check("default: finishing sets no break timer", s.sprint === null && s.breakUntil === 0 && s.plan.memorized === 1, JSON.stringify({ sprint: s.sprint, breakUntil: s.breakUntil }));
check("default: no break alarm is set", (await ext.evaluate(() => chrome.alarms.get("break-end"))) === undefined);
check("default: badge clear with quran.com still open", (await badge()) === "", await badge());
check("default: the blocked tab says the site is open, with no break clock", (await yt6.locator("#msg .sr").innerText()) === "youtube.com is open again" && (await yt6.locator("#over").innerText()) !== "Break", await yt6.locator("#centre").innerText().catch(() => "?"));
const yt7 = await visit("https://www.youtube.com/");
check("default: youtube opens with quran.com still open and no session", !isBlocked(yt7), yt7.url().slice(0, 70));
check("default: the dock shows no countdown", !/open for/i.test(await quran2.locator("#hifz-focus-dock").innerText()), (await quran2.locator("#hifz-focus-dock").innerText()).slice(0, 160));
await msg({ type: "startSprint", count: 1 });
await sleep(900);
const yt8 = await visit("https://www.youtube.com/");
check("default: the next session blocks again", isBlocked(yt8) && isBlocked(yt7), await badge());
await msg({ type: "markAyah", ayah: 2 });
await sleep(700);

console.log(errors.length ? "\nPAGE ERRORS:\n" + errors.join("\n") : "\nno page errors");
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

// Tests the blocked page on its own: every state, the hover bubble with real ayah text,
// keyboard, dark mode, a narrow window, long sessions and ayahs, reduced motion, and the cache.
// (In storage a session is still called a sprint.)
// Usage: node tests/extension/blocked-page.mjs <extension dir> <shots dir>
import { createRequire } from "module";
import os from "os";
import fs from "fs";
import path from "path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, SHOTS] = process.argv.slice(2);
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz37-")), {
  channel: "chromium",
  headless: true,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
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

const URL = `chrome-extension://${extId}/blocked.html?site=youtube.com`;
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
await p.goto(URL);
const set = (o) => p.evaluate((o) => chrome.storage.local.set(o), o);
const clear = () => p.evaluate(() => chrome.storage.local.clear());
const text = (sel) => p.locator(sel).evaluate((e) => e.textContent);
const open = () => p.evaluate(() => document.getElementById("bubble").classList.contains("open"));
const shot = (name, clip) => p.screenshot({ path: `${SHOTS}/${name}.png`, ...(clip ? { clip } : {}) });
async function load(state, wait = 3800) {
  await clear();
  await set(state);
  await p.goto(URL);
  await p.evaluate(() => document.fonts.ready);
  await sleep(wait);
}
const sprint = (chapter, from, to, done) => ({ sprint: { chapter, from, to, done, startedAt: Date.now() } });
// quran.ai / quran.com Uthmani text of Al-Waqi'ah 56:85.
const A85 = "وَنَحْنُ أَقْرَبُ إِلَيْهِ مِنكُمْ وَلَـٰكِن لَّا تُبْصِرُونَ";

// ---- 1. A sprint: Al-Waqi'ah 84–86, one memorized ----
await load({ ...sprint(56, 84, 86, 84), plan: { chapter: 56, memorized: 84, goal: 96 } });
await shot("sprint-light");
check("3 points: 1 memorized, 1 current, 1 next", (await p.locator(".pt").count()) === 3 && (await p.locator(".pt.done").count()) === 1 && (await p.locator(".pt.now").count()) === 1 && (await p.locator(".pt.next").count()) === 1);
check("numbers 84, 85, 86 beside the points", (await p.locator(".num").allTextContents()).join(",") === "84,85,86");
check("centre: surah and the ayah you're on", (await text("#over")) === "Al-Waqi'ah" && (await text("#big")) === "85", (await text("#centre")));
check("message typed out from the dot", (await text("#msg .sr")) === "youtube.com opens in 2 ayahs" && (await p.locator("#msg .c").last().evaluate((e) => getComputedStyle(e).visibility)) === "visible", await text("#msg .sr"));
check("message sits beside the dot", !(await p.locator("#msg").evaluate((e) => e.classList.contains("below"))));
const dash = await p.locator("#fill").evaluate((e) => getComputedStyle(e).strokeDasharray);
check("ring is a third full", /^33\.3\d?px,? 200px$/.test(dash) || dash.startsWith("33.33"), dash);
check("button says where to go back to", (await text("#back")) === "Back to ayah 85" && !(await p.locator("#continue").isVisible()));
check("bubble is glass (refraction map)", (await p.locator("#bubble").evaluate((e) => getComputedStyle(e).backdropFilter)).includes("url("));
check("heading for screen readers", (await text("#heading")) === "youtube.com opens when you finish this session", await text("#heading"));

// ---- 2. Hover a point: the bubble grows out of it and the ayah writes itself in ----
const clip = { x: 400, y: 120, width: 480, height: 440 };
await p.hover(".pt.now");
await sleep(120);
await shot("hover-85-0120", clip);
await sleep(380);
await shot("hover-85-0500", clip);
await sleep(1300);
await shot("hover-85-1800", clip);
check("bubble opens on hover", await open());
check("bubble shows ayah 85 in quran.com's Uthmani text", (await text("#panel .ar")).replace(/\s+/g, " ").trim().normalize("NFC") === A85.normalize("NFC"), await text("#panel .ar"));
check("bubble labels and status", (await text("#panel .lab")) === "Ayah 85" && (await text("#panel .st")) === "Memorizing now");
check("centre fades while the bubble is open", Number(await p.locator("#centre").evaluate((e) => getComputedStyle(e).opacity)) < 0.05);
check("hovered point grows", (await p.locator(".pt.now i").evaluate((e) => getComputedStyle(e).transform)) !== "none");
await p.hover(".pt.done");
await sleep(1500);
check("moving to another point swaps the ayah", (await text("#panel .lab")) === "Ayah 84" && (await text("#panel .st")) === "Memorized" && (await open()));
await shot("hover-84", clip);
await p.mouse.move(640, 740);
await sleep(150);
await shot("close-0150", clip);
await sleep(600);
check("bubble closes when the mouse leaves", !(await open()));
check("centre comes back", Number(await p.locator("#centre").evaluate((e) => getComputedStyle(e).opacity)) > 0.95);
const cache = await p.evaluate(() => chrome.storage.local.get("hfText"));
check("surah text is cached for next time", !!(cache.hfText && cache.hfText[56] && cache.hfText[56].verses[85].normalize("NFC") === A85.normalize("NFC")));

// ---- 3. Keyboard ----
await p.keyboard.press("Tab");
await p.keyboard.press("Tab");
await sleep(1600);
check("Tab to a point opens its bubble", (await open()) && (await text("#panel .lab")) === "Ayah 85", await text("#panel .lab"));
await shot("keyboard", clip);
await p.keyboard.press("Escape");
await sleep(600);
check("Escape closes it", !(await open()));

// ---- 4. The dot replays the message ----
await p.click("#dot");
await sleep(150);
const hiddenNow = await p.locator("#msg .c").last().evaluate((e) => getComputedStyle(e).visibility);
await sleep(1800);
const shownLater = await p.locator("#msg .c").last().evaluate((e) => getComputedStyle(e).visibility);
check("clicking the dot types the message again", hiddenNow === "hidden" && shownLater === "visible", `${hiddenNow} → ${shownLater}`);

// ---- 5. Dark mode (quran.com is dark) ----
await load({ ...sprint(56, 84, 86, 84), theme: { paper: [31, 33, 37], ink: [231, 233, 234], dark: true } });
check("dark mode from quran.com's theme", await p.evaluate(() => document.documentElement.classList.contains("dark")));
await shot("sprint-dark");
await p.hover(".pt.now");
await sleep(1800);
await shot("hover-dark", clip);
await p.mouse.move(640, 740);

// ---- 6. Narrow window ----
await p.setViewportSize({ width: 560, height: 760 });
await load(sprint(56, 84, 86, 84));
check("narrow window: message moves under the ring", await p.locator("#msg").evaluate((e) => e.classList.contains("below")));
check("narrow window: nothing runs off the side", await p.evaluate(() => [...document.querySelectorAll(".dial, .msg, .btn")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })));
await shot("narrow");
await p.setViewportSize({ width: 1280, height: 800 });

// ---- 7. A long sprint shows only the point you're on; a long ayah is cut ----
await load(sprint(2, 1, 40, 10));
check("40-ayah sprint: just the current point", (await p.locator(".pt").count()) === 1 && (await p.locator(".pt.now").count()) === 1 && (await text(".num")) === "11");
await p.hover(".pt.now");
await sleep(2000);
check("long sprint: hovering shows ayah 2:11", (await text("#panel .lab")) === "Ayah 11" && (await text("#panel .ar")).length > 10);
await shot("long-sprint");
await p.mouse.move(640, 740);
await load(sprint(2, 281, 283, 281));
await p.hover(".pt.now");
await sleep(3800);
const fit = await p.locator("#panel").evaluate((e) => ({ words: e.querySelectorAll(".ar .w").length, last: e.querySelector(".ar .w:last-child")?.textContent, over: e.scrollHeight - e.clientHeight }));
check("the longest ayah (2:282) is cut to its opening words and fits", fit.words === 23 && fit.last === "…" && fit.over <= 2, JSON.stringify(fit));
await shot("long-ayah", clip);
await p.mouse.move(640, 740);

// ---- 8. Cool-down, free, and blocked-while-open ----
await load({ sessionEnd: Date.now() + 10 * 60_000 });
check("cool-down: centre counts down", (await text("#over")) === "Blocked for" && /^\d+:\d\d$/.test(await text("#big")) && (await p.locator(".pt").count()) === 0, await text("#centre"));
check("cool-down: message", (await text("#msg .sr")) === "Finish a session to open youtube.com", await text("#msg .sr"));
check("cool-down: heading for screen readers", (await text("#heading")) === "youtube.com stays blocked because a session ended early", await text("#heading"));
await shot("cooldown");
await load({});
check("free: says it's open, with a way through", (await text("#msg .sr")) === "youtube.com is open again" && (await p.locator("#continue").isVisible()) && !(await p.locator("#back").isVisible()) && (await p.locator("#big svg").count()) === 1);
await shot("free");
await ctx.route("https://quran.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>quran.com</title>" }));
const q = await ctx.newPage();
await q.goto("https://quran.com/56");
await load({ plan: { chapter: 56, memorized: 84, goal: 96 } });
check("quran.com open, no sprint: not blocked (the setting is off by default)", (await text("#msg .sr")) === "youtube.com is open again" && (await p.locator("#continue").isVisible()));
await load({ autoMode: true, plan: { chapter: 56, memorized: 84, goal: 96 } });
check("setting on, with a goal: 96 ayahs, just the current point", (await text("#msg .sr")) === "youtube.com is blocked while quran.com is open" && (await p.locator(".pt").count()) === 1 && (await text("#big")) === "85", await text("#msg .sr"));
check("setting on: the ayah is up next, since no sprint is running", (await p.locator(".pt").first().getAttribute("aria-label")) === "Ayah 85, up next", await p.locator(".pt").first().getAttribute("aria-label"));
await p.locator(".pt").first().hover();
await p.waitForFunction(() => document.querySelector("#panel .st") && !document.querySelector("#panel .st").classList.contains("off"), null, { timeout: 8000 }).catch(() => {});
check("setting on: the bubble says Up next, not Memorizing now", (await text("#panel .st")) === "Up next", await text("#panel .st").catch(() => "?"));
await p.mouse.move(5, 5);
await shot("auto-plan");
await load({ autoMode: true });
check("setting on, with no goal", (await text("#over")) === "Blocked while" && (await text("#big")) === "quran.com is open" && (await text("#msg .sr")) === "youtube.com is blocked while quran.com is open", await text("#msg .sr"));
await q.close();

// ---- 9. Reduced motion ----
await p.emulateMedia({ reducedMotion: "reduce" });
await load(sprint(56, 84, 86, 84), 200);
check("reduced motion: message is there at once", (await p.locator("#msg .c").last().evaluate((e) => getComputedStyle(e).visibility)) === "visible");
check("reduced motion: ring is filled at once", (await p.locator("#fill").evaluate((e) => getComputedStyle(e).strokeDasharray)).startsWith("33.3"));

// ---- 10. Offline: the bubble says so instead of breaking ----
await p.emulateMedia({ reducedMotion: "no-preference" });
const before = errors.length;
await ctx.route("https://api.quran.com/**", (r) => r.abort());
await load(sprint(57, 1, 3, 1));
await p.hover(".pt.now");
await sleep(1500);
check("offline: bubble says the ayah couldn't load", (await text("#panel .st")) === "Couldn't load this ayah" && (await p.locator("#panel .ar").count()) === 0, await text("#panel .st"));

// The aborted request is logged as a failed load; that one is expected.
const bad = errors.filter((e, i) => !(i >= before && e.includes("net::ERR_FAILED")));
check("no page errors", bad.length === 0, bad.join(" | "));
console.log(failures ? `${failures} FAILED` : "ALL PASSED");
await ctx.close();
process.exit(failures ? 1 : 0);

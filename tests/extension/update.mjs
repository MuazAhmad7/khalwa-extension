// A browser that last ran 3.8.0 (where "While quran.com is open" was on by default) gets
// that setting turned off once, and any running break dropped, the first time this version runs.
// Usage: node tests/extension/update.mjs <extension folder> <empty work folder>
import { createRequire } from "module";
import os from "os";
import fs from "fs";
import path from "path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, WORK] = process.argv.slice(2);
// The work folder is emptied, so it must be this test's own: a folder that does not exist yet,
// an empty one, or one that holds nothing but a browser profile from an earlier run. Anything
// else (a folder of the project, given by mistake) is refused and left untouched.
if (!EXT || !WORK) {
  console.error("Usage: node tests/extension/update.mjs <extension folder> <empty work folder>");
  process.exit(2);
}
const PROFILE = path.join(WORK, "profile");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inside = fs.existsSync(WORK) ? fs.readdirSync(WORK) : [];
if (inside.some((name) => name !== "profile")) {
  console.error(`${path.resolve(WORK)} is not an empty work folder (it holds ${inside.filter((n) => n !== "profile").slice(0, 4).join(", ")}). Nothing was removed. Give a new, empty folder.`);
  process.exit(2);
}
fs.rmSync(PROFILE, { recursive: true, force: true });

let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};
async function open() {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker");
  const page = await ctx.newPage();
  await page.goto(`chrome-extension://${sw.url().split("/")[2]}/popup.html`);
  await sleep(1500);
  return { ctx, page };
}

// What 3.8.0 left behind: the setting on, a break running, and no settings revision.
let { ctx, page } = await open();
await page.evaluate(async () => {
  await chrome.storage.local.set({ autoMode: true, breakUntil: Date.now() + 600000, plan: { chapter: 56, memorized: 84, goal: 96 } });
  await chrome.storage.local.remove("settingsRev");
});
await sleep(500);
const before = await page.evaluate(() => chrome.storage.local.get(null));
check("as 3.8.0 left it: the setting is on", before.autoMode === true && before.settingsRev === undefined, JSON.stringify({ autoMode: before.autoMode, settingsRev: before.settingsRev }));
await ctx.close();

({ ctx, page } = await open());
let s = await page.evaluate(() => chrome.storage.local.get(null));
check("first run of this version: the setting is off and the break is gone", s.autoMode === false && s.breakUntil === 0, JSON.stringify({ autoMode: s.autoMode, breakUntil: s.breakUntil }));
check("the goal is kept", s.plan && s.plan.memorized === 84, JSON.stringify(s.plan));
await page.evaluate(() => chrome.storage.local.set({ autoMode: true }));
await ctx.close();

({ ctx, page } = await open());
s = await page.evaluate(() => chrome.storage.local.get(null));
check("turned back on by hand: stays on after a restart", s.autoMode === true, String(s.autoMode));
await ctx.close();

console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);

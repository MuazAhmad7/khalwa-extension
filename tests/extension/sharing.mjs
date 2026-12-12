// Quran Lab's question about sharing recordings, with a stand-in for it: it comes up on the
// listening page, which is a tab in the background, so the page has to come forward in a small
// window at the bottom right, go away after the answer, step aside (and not close) while
// something is listening, and open on Quran Lab's settings from the settings row.
// Usage: node tests/extension/sharing.mjs hifz-focus bridge <folder for screenshots>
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
async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn().catch(() => null);
    if (got) return got;
    await sleep(60);
  }
  return got;
}

const PORT = 8798;
const stub = { words: {}, pushed: [] };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-sharing-")), {
  channel: "chromium", headless: true, viewport: null, permissions: ["microphone"],
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}`, "--screen-info={1600x1000}",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(`${pg.url().slice(0, 40)}: ${e.message}`)));
const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
const extId = sw.url().split("/")[2];
// (A --window-size flag would be forced on every window, the small one too.)
await sw.evaluate(async () => { const [w] = await chrome.windows.getAll(); await chrome.windows.update(w.id, { left: 0, top: 0, width: 1280, height: 860 }); });
const where = () => sw.evaluate(async () => {
  const tabs = (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl || "").startsWith("http://localhost:8765/"));
  return Promise.all(tabs.map(async (t) => { const w = await chrome.windows.get(t.windowId); return { id: t.id, pinned: t.pinned, hash: new URL(t.url || t.pendingUrl).hash, type: w.type, state: w.state, focused: w.focused, left: w.left, top: w.top, width: w.width, height: w.height }; }));
});
const listenPage = () => ctx.pages().find((p) => p.url().startsWith("http://localhost:8765")) || { evaluate: async () => null, screenshot: async () => null };

// An extension page that listens, the way the microphone's script does.
const p = ctx.pages()[0];
await p.goto(`chrome-extension://${extId}/listen/check.html`);
const listen = (cmd) => p.evaluate((cmd) => { window.__got = []; window.__l = HFListen.connect((m) => window.__got.push(m.type), () => window.__got.push("gone")); window.__l.send(cmd); }, cmd);
const got = (type) => until(() => p.evaluate((t) => window.__got.includes(t), type));

// ---- 1. The question, with nothing listening
await listen({ cmd: "open" });
await got("opened");
let [at] = await where();
check("the listening page starts as a pinned tab in the background", at && at.type === "normal" && at.pinned, JSON.stringify(at));
const firstId = at.id;
await p.evaluate(() => window.__l.close());
await sleep(200);
await listenPage().evaluate(() => { window.__same = true; window.__stub.question(); });
at = await until(async () => { const [w] = await where(); return w && w.type === "popup" && w; });
check("the question brings the page into a small window", !!at && at.focused && at.width <= 420, JSON.stringify(at));
const main = await sw.evaluate(() => chrome.windows.getAll({ windowTypes: ["normal"] }).then((ws) => ws.map((w) => ({ left: w.left, top: w.top, width: w.width, height: w.height }))[0]));
check("at the bottom right of the browser", !!at && Math.abs(at.left + at.width - (main.left + main.width - 22)) <= 2 && Math.abs(at.top + at.height - (main.top + main.height - 22)) <= 2, JSON.stringify({ at, main }));
check("it is the same page, not a second one", !!at && at.id === firstId && (await where()).length === 1 && (await listenPage().evaluate(() => window.__same === true)));
check("the page's own words make way for the question", await listenPage().evaluate(() => document.body.dataset.view === "question" && [...document.querySelectorAll("main > *")].every((e) => getComputedStyle(e).display === "none")));
await listenPage().screenshot({ path: path.join(SHOTS, "sharing-1-question.png") }).catch(() => {});
await sleep(1500);
check("it waits for an answer as long as it takes", (await where())[0]?.type === "popup" && (await listenPage().evaluate(() => window.__stub.answered === undefined)));
await listenPage().evaluate(() => document.querySelector("quranlab-consent").shadowRoot.getElementById("no").click());
check("after the answer the window closes by itself", await until(async () => (await where()).length === 0, 5000));

// ---- 2. Listening goes on afterwards
await listen({ cmd: "open" });
await got("opened");
[at] = await where();
check("the next time something listens, the page is back in the background", at && at.type === "normal" && at.pinned, JSON.stringify(at));

// ---- 3. Somebody is still using the page when the question goes
await p.evaluate(() => window.__l.send({ cmd: "start", sampleRate: 16000 }));
await got("started");
await listenPage().evaluate(() => window.__stub.question());
await until(async () => (await where())[0]?.type === "popup");
await listenPage().evaluate(() => document.querySelector("quranlab-consent").remove());
await sleep(1800);
[at] = await where();
check("while something listens the page is not closed", !!at && at.id != null && !(await p.evaluate(() => window.__got.includes("gone"))), JSON.stringify(at));
await p.evaluate(() => window.__l.close());

// ---- 4. From settings
for (const pg of ctx.pages()) if (pg.url().startsWith("http://localhost:8765")) await pg.close();
await sleep(300);
const popup = await ctx.newPage();
await sw.evaluate(() => chrome.storage.local.set({ plan: { chapter: 67, memorized: 0, goal: 30 } }));
await popup.goto(`chrome-extension://${extId}/popup.html`);
await popup.locator('[data-act="settings"]').first().click();
const row = popup.locator('[data-act="sharing"]');
check("settings have a row for sharing recordings", (await row.count()) === 1 && /Sharing recordings/.test(await row.textContent()), (await row.textContent()).trim());
await popup.setViewportSize({ width: 380, height: 900 }).catch(() => {});
await popup.screenshot({ path: path.join(SHOTS, "sharing-2-settings.png"), fullPage: true });
await row.click();
at = await until(async () => { const [w] = await where(); return w && w.type === "popup" && w; });
check("it opens the same small window on Quran Lab's settings", !!at && at.hash === "#sharing", JSON.stringify(at));
const said = await until(() => listenPage().evaluate(() => { const e = document.querySelector("quranlab-sharing-settings"); return e && e.textContent; }));
check("with Quran Lab's own settings in it", /Share my recitations/.test(said || ""), said);
await listenPage().screenshot({ path: path.join(SHOTS, "sharing-3-window.png") }).catch(() => {});
await row.click();
await sleep(600);
check("asked again it stays one window", (await where()).length === 1 && (await ctx.pages().filter((x) => x.url().startsWith("http://localhost:8765")).length) === 1);
await listen({ cmd: "open" }).catch(() => {});
await got("opened");
check("listening uses the page that is open", (await where()).length === 1);
await p.evaluate(() => window.__l.close());

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await ctx.close();
server.close();
process.exit(failures ? 1 : 0);

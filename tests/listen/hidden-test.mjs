// Listening out of sight: the listening page as a frame in the extension's hidden page
// instead of a pinned tab (background.js, "The listening page out of sight"), with a stand-in
// SDK. It is used only while the SDK isn't asking about sharing recordings, and everything
// that goes wrong on the way falls back to the tab.
// Usage: node hidden-test.mjs <extension dir> <bridge dir>
import { createRequire } from "module";
import os from "os";
import fs from "fs";
import path from "path";
import http from "http";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const [EXT, BRIDGE] = process.argv.slice(2).map((a) => path.resolve(a));
const HERE = path.dirname(new URL(import.meta.url).pathname);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The bridge on a port of the test's own (the test browser reaches "localhost:8765" there).
const PORT = 8797;
let config = {};
let headers = {};
const TYPES = { ".html": "text/html", ".js": "text/javascript" };
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url === "/config.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(`window.HF_BRIDGE = ${JSON.stringify(config)};`);
  if (url === "/stub-loader.js") return res.writeHead(200, { "content-type": "text/javascript" }).end(fs.readFileSync(path.join(HERE, "stub-loader.js")));
  const file = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!file.startsWith(BRIDGE) || !fs.existsSync(file)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store", ...headers }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

let failures = 0;
const errors = [];
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};

async function browser() {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "hifz-hidden-")), {
    channel: "chromium",
    headless: true,
    viewport: { width: 900, height: 700 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP 127.0.0.1 127.0.0.1:${PORT}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent("serviceworker");
  const CHECK = `chrome-extension://${sw.url().split("/")[2]}/listen/check.html`;
  // A page of the extension's that listens: connect(), then say(msg) and wait(type or test).
  const client = async () => {
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(CHECK);
    await p.evaluate(() => {
      window.got = [];
      window.gone = false;
      window.l = HFListen.connect((m) => window.got.push(m), () => (window.gone = true));
    });
    return {
      page: p,
      say: (msg) => p.evaluate((m) => window.l.send(m), msg),
      wait: (type, ms = 20000) =>
        p.evaluate(
          async ([type, ms]) => {
            const until = Date.now() + ms;
            for (;;) {
              const hit = window.got.find((m) => m.type === type || (m.type === "error" && type !== "error") || (type === "ended" && m.type === "event" && m.event.type === "ended"));
              if (hit) return hit;
              if (window.gone) return { type: "closed" };
              if (Date.now() > until) return { type: "nothing" };
              await new Promise((r) => setTimeout(r, 50));
            }
          },
          [type, ms]
        ),
      clear: () => p.evaluate(() => (window.got.length = 0)),
      got: () => p.evaluate(() => window.got),
      closed: () => p.evaluate(() => window.gone),
    };
  };
  const at = () =>
    sw.evaluate(async () => ({
      hidden: await chrome.offscreen.hasDocument(),
      tabs: (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl || "").startsWith("http://localhost:8765")).length,
      ...(await chrome.storage.session.get(["listenHidden", "listenHiddenWhy", "listenHiddenAgain"])),
    }));
  return { ctx, client, at };
}

// ---- 1. The SDK isn't asking about sharing (as in local development): no tab at all
config = { key: "qlk_v1_test", loader: "/stub-loader.js", stub: { sharing: false, sharingFrom: 2 } };
let b = await browser();
let c = await b.client();
await c.say({ cmd: "ping" });
let info = await c.wait("info");
let where = await b.at();
check("the listening page answers from inside the extension's hidden page", info.type === "info" && info.value && info.value.top === false && info.value.origin === "http://localhost:8765", JSON.stringify(info).slice(0, 200));
check("no tab was opened for it", where.hidden === true && where.tabs === 0 && where.listenHidden === "yes", JSON.stringify(where));

await c.clear();
await c.say({ cmd: "start", clip: 1, follow: true });
let ended = await c.wait("ended");
await sleep(300);
let got = await c.got();
let shown = [...new Set(got.filter((m) => m.type === "place" && m.visible).map((m) => `${m.surah}:${m.ayah}`))];
check("a take is heard and followed there", ended.type === "event" && shown.length >= 3 && shown[shown.length - 1] === "36:6" && !got.some((m) => m.type === "error"), `${shown.join(" ")} ${JSON.stringify(got.filter((m) => m.type === "error")).slice(0, 200)}`);

// Sound pushed by the client (a tab's microphone or video) comes back as heard pieces.
await c.clear();
await c.say({ cmd: "start", sampleRate: 16000 });
await c.wait("started");
await c.page.evaluate(async () => {
  for (let i = 0; i < 8; i++) {
    const pcm = new Float32Array(5120).map((_, n) => Math.sin(n / 9) * 0.2);
    const bytes = new Uint8Array(pcm.buffer);
    let bin = "";
    for (let j = 0; j < bytes.length; j++) bin += String.fromCharCode(bytes[j]);
    window.l.send({ cmd: "audio", pcm: btoa(bin) });
    await new Promise((r) => setTimeout(r, 40));
  }
});
await sleep(600);
const heard = (await c.got()).filter((m) => m.type === "chunk" || m.type === "heard").length;
check("sound a client pushes reaches the model there and comes back", heard >= 4, heard);
where = await b.at();
check("still no tab", where.hidden === true && where.tabs === 0, JSON.stringify(where));

// A second client shares the one hidden page.
const c2 = await b.client();
await c2.say({ cmd: "ping" });
info = await c2.wait("info");
check("a second client reaches the same hidden page", info.type === "info" && info.value.top === false && (await b.at()).tabs === 0);
await c2.page.close();

// ---- 2. The SDK begins to ask (the stand-in: once two takes have been started): nothing more starts out of sight
await c.clear();
await c.say({ cmd: "start", clip: 1 });
const moved = await c.wait("started", 8000);
for (let i = 0; i < 40 && !(await c.closed()); i++) await sleep(100);
where = await b.at();
check("the next take does not start in the hidden page", (moved.type === "error" && moved.error.code === "moving") || moved.type === "closed", JSON.stringify(moved).slice(0, 200));
check("the hidden page is closed and its clients are let go", where.hidden === false && where.listenHidden === "no" && (await c.closed()) === true, JSON.stringify(where));
c = await b.client();
await c.say({ cmd: "ping" });
info = await c.wait("info");
where = await b.at();
check("listening goes on in the tab, which can be shown", info.type === "info" && info.value.top === true && where.tabs === 1 && where.hidden === false, JSON.stringify({ info, where }).slice(0, 300));
await c.clear();
await c.say({ cmd: "start", clip: 1, follow: true });
ended = await c.wait("ended");
check("and a take works there", ended.type === "event", JSON.stringify(ended).slice(0, 200));
await b.ctx.close();

// ---- 3. The SDK asks about sharing (everywhere but local development): the tab, as before
config = { key: "qlk_v1_test", loader: "/stub-loader.js" };
b = await browser();
c = await b.client();
await c.say({ cmd: "ping" });
info = await c.wait("info");
where = await b.at();
check("where the SDK asks about sharing, listening is in the tab", info.type === "info" && info.value.top === true && where.tabs === 1 && where.hidden === false, JSON.stringify({ info, where }).slice(0, 300));
check("and the reason is kept, for the whole session", where.listenHidden === "no" && /asks about sharing/.test(where.listenHiddenWhy) && !where.listenHiddenAgain, JSON.stringify(where));
await b.ctx.close();

// ---- 4. The SDK's question comes up in the hidden page anyway: it is left at once
config = { key: "qlk_v1_test", loader: "/stub-loader.js", stub: { sharing: false, questionAt: 2500 } };
b = await browser();
c = await b.client();
await c.say({ cmd: "ping" });
info = await c.wait("info");
check("(out of sight to begin with)", info.type === "info" && info.value.top === false);
for (let i = 0; i < 60 && (await b.at()).hidden; i++) await sleep(100);
where = await b.at();
check("a question that comes up out of sight ends the hidden page", where.hidden === false && where.listenHidden === "no", JSON.stringify(where));
c = await b.client();
await c.say({ cmd: "ping" });
info = await c.wait("info");
check("and listening is in the tab from then on", info.type === "info" && info.value.top === true && (await b.at()).tabs === 1);
await b.ctx.close();

// ---- 5. The listening page refuses to be framed (as the published one does): the tab
config = { key: "qlk_v1_test", loader: "/stub-loader.js", stub: { sharing: false } };
headers = { "content-security-policy": "frame-ancestors 'none'" };
b = await browser();
c = await b.client();
const t0 = Date.now();
await c.say({ cmd: "ping" });
info = await c.wait("info", 30000);
where = await b.at();
check("a page that can't be framed is used as a tab", info.type === "info" && info.value.top === true && where.tabs === 1 && where.hidden === false, JSON.stringify({ info, where }).slice(0, 300));
check("and the hidden page is tried again later, not for ever", where.listenHidden === "no" && where.listenHiddenAgain > Date.now(), `${Date.now() - t0} ms; ${JSON.stringify(where)}`);
await b.ctx.close();
headers = {};

// ---- 6. Quran Lab's frame doesn't load under the extension's page (its key doesn't name the
// extension): the SDK never starts there, and that isn't waited for again the same day
config = { key: "qlk_v1_test", loader: "/stub-loader.js", stub: { sharing: false, refusesFrame: true } };
b = await browser();
c = await b.client();
const t1 = Date.now();
await c.say({ cmd: "ping" });
info = await c.wait("info", 40000);
const took = Date.now() - t1;
where = await b.at();
check("an SDK that never starts in the hidden page: the tab, after one wait", info.type === "info" && info.value.top === true && where.tabs === 1 && where.hidden === false && took < 20000, `${took} ms ${JSON.stringify(where).slice(0, 300)}`);
check("the reason names the extension the key would have to name", /chrome-extension:\/\/[a-p]{32}/.test(where.listenHiddenWhy || ""), where.listenHiddenWhy);
const refused = await b.ctx.serviceWorkers()[0].evaluate(async () => (await chrome.storage.local.get("hiddenRefused")).hiddenRefused);
check("and it is not tried again for a day", !!refused && refused.until - Date.now() > 23 * 3600000 && !where.listenHiddenAgain, JSON.stringify(refused).slice(0, 200));
// A new session the same day goes straight to the tab.
await b.ctx.serviceWorkers()[0].evaluate(() => chrome.storage.session.clear());
c = await b.client();
const t2 = Date.now();
await c.say({ cmd: "ping" });
info = await c.wait("info", 20000);
check("the next session doesn't wait for it", info.type === "info" && info.value.top === true && Date.now() - t2 < 5000, `${Date.now() - t2} ms`);
await b.ctx.close();

check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
server.close();
process.exit(failures ? 1 : 0);

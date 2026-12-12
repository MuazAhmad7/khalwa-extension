// Pictures of every piece of Khalwa's interface, for showing people: the bar, the cards, the
// panel, the captions, the blocked page and the settings page, each by itself (cut out of the
// page it sits on, since glass needs something behind it) and in its whole window. The surah
// is Al-Waqi'ah (56). Everything is the real extension on the live quran.com; listening is a
// stand-in model that "recites" what it is told, and the one marked word is an example put
// in by hand (a natural long vowel of 56:1, with the rule the extension's own table gives it).
// Into brand/ui/. Usage: node tools/brand-ui.mjs [name ...]   (no names: all of them)
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path"; import http from "http";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT = path.join(ROOT, "hifz-focus"), BRIDGE = path.join(ROOT, "bridge"), LISTEN = path.join(ROOT, "tests/listen"), OUT = path.join(ROOT, "brand/ui");
const ONLY = process.argv.slice(2);
for (const d of ["pieces", "in-the-page"]) fs.mkdirSync(path.join(OUT, d), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 40000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const got = await fn().catch(() => null);
    if (got) return got;
    await sleep(150);
  }
  throw new Error("waited too long for " + fn);
}

const SURAH = 56;
const MARKS = /^[ؕ-ؚۖ-ۭ࣓-ࣿ]+$/;
const verses = (await (await fetch(`https://api.quran.com/api/v4/quran/verses/uthmani?chapter_number=${SURAH}`)).json()).verses;
const words = {};
for (const v of verses.slice(0, 12)) words[v.verse_key] = v.text_uthmani.trim().split(/\s+/).filter((t) => t && !MARKS.test(t)).length;
// The example mark: the long vowel of the third word of 56:1, a natural lengthening of two
// counts in the extension's own table (listen/madd-table.js), shown as held for about four.
await import(path.join(EXT, "listen/madd-table.js"));
const table = globalThis.HFMaddTable;
const first = table.surahs[SURAH - 1][0];
if (!(first.length === 8 && table.classes[first[5]] === "fixed2" && table.rules[first[7]].id === "R180_TABEEI" && words[`${SURAH}:1`] === 3)) throw new Error("56:1 is not what the example mark assumes");
// A kept mark holds what its card says, as recite.js writes it (readFlag there).
const rule = table.rules[first[7]];
const MARK = { tone: "amber", words: 3, flags: [{
  word: 2, tone: "amber", title: "This long vowel was held for a different length", heard: "", has: "ـَا",
  heardText: "about 4 counts", hasText: `${table.scorings[first[6]].join(" or ")} counts`,
  rule: { name: rule.ar, en: rule.en.replace(/\s*\([^)]*\)\s*$/, ""), where: `${rule.cited.work}, p. ${rule.cited.page} (quoted there)` },
}] };
if (rule.cited.status !== "quoted" || !rule.cited.page) throw new Error("the rule's citation is not what the example mark assumes");

const rate = 16000, n = rate * 60, SOUND = Buffer.alloc(44 + n * 2);
SOUND.write("RIFF", 0); SOUND.writeUInt32LE(36 + n * 2, 4); SOUND.write("WAVEfmt ", 8);
SOUND.writeUInt32LE(16, 16); SOUND.writeUInt16LE(1, 20); SOUND.writeUInt16LE(1, 22);
SOUND.writeUInt32LE(rate, 24); SOUND.writeUInt32LE(rate * 2, 28); SOUND.writeUInt16LE(2, 32); SOUND.writeUInt16LE(16, 34);
SOUND.write("data", 36); SOUND.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) SOUND.writeInt16LE(Math.round(Math.sin(i / 9) * 3000), 44 + i * 2);

const PORT = 8794;
let stub = {};
// "Nasir al-Mulk Mosque - Shiraz", CC0, Wikimedia Commons (previews/website/.../credits.json).
const PHOTO = fs.readFileSync(path.join(ROOT, "previews/website/d-ring-then-page/photos/nasir.jpg"));
const BACK = "html,body{margin:0;height:100%;background:#000;overflow:hidden}";
const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  const js = { "content-type": "text/javascript", "cache-control": "no-store" };
  if (url === "/config.js") return res.writeHead(200, js).end(`window.HF_BRIDGE = ${JSON.stringify({ key: "qlk_v1_test", loader: "/stub-loader.js", stub })};`);
  if (url === "/stub-loader.js") return res.writeHead(200, js).end(fs.readFileSync(path.join(LISTEN, "stub-loader.js")));
  if (url === "/sound.wav") return res.writeHead(200, { "content-type": "audio/wav", "content-length": SOUND.length, "accept-ranges": "none" }).end(SOUND);
  if (url === "/photo.jpg") return res.writeHead(200, { "content-type": "image/jpeg" }).end(PHOTO);
  if (url === "/video.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>Surah Al-Waqi'ah</title><style>${BACK}video{width:100%;height:100%;object-fit:cover;background:url(/photo.jpg) 50% 100%/cover}</style><video src="/sound.wav" loop></video>`);
  if (url === "/site.html") return res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><title>A website</title><style>${BACK}body{background:url(/photo.jpg) 50% 100%/cover}</style>`);
  const f = path.join(BRIDGE, url === "/" ? "index.html" : url);
  if (!f.startsWith(BRIDGE) || !fs.existsSync(f)) return res.writeHead(404).end("no");
  res.writeHead(200, { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html", "cache-control": "no-store" }).end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

const made = [];
// A browser of its own for every scene: nothing of one is in the next.
async function scene(name, { hears = {}, state = {}, dark = false, size = { width: 1440, height: 900 } }, run) {
  if (ONLY.length && !ONLY.includes(name)) return;
  stub = hears;
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "khalwa-ui-")), {
    channel: "chromium", headless: true, viewport: size, deviceScaleFactor: 2, colorScheme: dark ? "dark" : "light", permissions: ["microphone"],
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP localhost 127.0.0.1:${PORT}, MAP video.test 127.0.0.1:${PORT}, MAP site.test 127.0.0.1:${PORT}`,
      "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  await worker.evaluate((s) => chrome.storage.local.set(s), { captionsAsked: true, ...state });
  const page = await ctx.newPage();
  const inside = (host, sel) => page.evaluate(([host, sel]) => {
    const el = document.getElementById(host)?.shadowRoot?.querySelector(sel);
    const r = el && el.getBoundingClientRect();
    return r && r.width > 0 && Number(getComputedStyle(el).opacity) > 0.9 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
  }, [host, sel]);
  const t = {
    page, ctx, worker, id: worker.url().split("/")[2], dock: page.locator("#hifz-focus-dock"), inside,
    bridge: () => until(async () => ctx.pages().find((p) => p.url().startsWith("http://localhost"))),
    blur: (at) => page.evaluate((at) => getComputedStyle(document.querySelector(`[data-word-location="${at}"]`)).filter, at),
    async quran(word, y = 186) {
      // quran.com only holds the ayahs near the screen: the page is opened at the ayah.
      await page.goto(`https://quran.com/${SURAH}?startingVerse=${word.split(":")[1]}`, { waitUntil: "domcontentloaded", timeout: 40000 });
      await page.waitForSelector(`[data-word-location="${word}"]`, { timeout: 25000 });
      await page.addStyleTag({ content: '[class*="floatingReaderPrompt"]{display:none!important}' }); // quran.com's newsletter box
      await page.evaluate(() => document.fonts.ready);
      await sleep(3000);
      await page.evaluate(([at, y]) => scrollTo({ top: document.querySelector(`[data-word-location="${at}"]`).getBoundingClientRect().top + scrollY - y }), [word, y]);
      await sleep(1500);
    },
    // The panel behind the toolbar button, on the page in front.
    async panel() {
      await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return chrome.tabs.sendMessage(tab.id, { type: "hf-panel" });
      });
      await page.waitForFunction(() => document.getElementById("hifz-focus-panel")?.shadowRoot.querySelector(".panel:not([hidden]) .card"), null, { timeout: 8000 });
      await sleep(1500);
    },
    press: (sel) => page.evaluate((sel) => document.getElementById("hifz-focus-panel").shadowRoot.querySelector(sel).click(), sel),
    // The whole window, and one piece of it with `pad` of the page around it.
    async shot(as, box, pad = 44) {
      await page.screenshot({ path: path.join(OUT, "in-the-page", `${as}.png`) });
      if (box) {
        const v = page.viewportSize();
        const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
        await page.screenshot({ path: path.join(OUT, "pieces", `${as}.png`), clip: { x, y, width: Math.min(v.width, box.x + box.width + pad) - x, height: Math.min(v.height, box.y + box.height + pad) - y } });
      }
      made.push(as);
      console.log(as, box ? "" : "(whole window only)");
    },
  };
  await run(t).catch((e) => console.log("NOT TAKEN", name, e.message.slice(0, 300)));
  await ctx.close();
}

const plan = { chapter: SURAH, memorized: 10, goal: 96 };
const session = { plan: { ...plan, memorized: 12 }, sprint: { chapter: SURAH, from: 11, to: 13, done: 12, startedAt: Date.now() }, progress: { [SURAH]: 12 } };
const recites = { words, pushed: [[SURAH, 1], [SURAH, 2], [SURAH, 3], [SURAH, 4]], gap: 30 };
const saveMark = (t) => t.page.goto(`chrome-extension://${t.id}/options.html`).then(() => t.page.evaluate(([surah, mark]) => chrome.runtime.sendMessage({ type: "saveMark", surah, ayah: 1, mark }), [SURAH, MARK]));

for (const dark of [false, true]) {
  const tail = dark ? "-dark" : "";

  // The bar, before a session and in one.
  await scene(`bar${tail}`, { state: { plan, progress: { [SURAH]: 10 } }, dark }, async (t) => {
    await t.quran(`${SURAH}:11:1`);
    await t.shot(`bar${tail}`, await t.inside("hifz-focus-dock", ".dock"));
  });
  await scene(`bar-session${tail}`, { state: session, dark }, async (t) => {
    await t.quran(`${SURAH}:11:1`);
    await t.shot(`bar-session${tail}`, await t.inside("hifz-focus-dock", ".dock"));
  });

  // Reciting from memory: the ayahs hidden, then the words coming back as they are heard.
  await scene(`reciting${tail}`, { hears: recites, state: { plan: { ...plan, memorized: 0 } }, dark }, async (t) => {
    await t.quran(`${SURAH}:1:1`);
    await t.dock.locator('.dock [data-act="test"]').click();
    await sleep(1200);
    await t.shot(`text-hidden${tail}`, await t.inside("hifz-focus-dock", ".dock"));
    await t.dock.locator('.dock [data-act="recite"]').click();
    await until(async () => (await t.blur(`${SURAH}:2:2`)) === "none");
    await sleep(300);
    await t.shot(`reciting${tail}`, await t.inside("hifz-focus-dock", ".dock"));
  });

  // A word that was heard differently, and its card.
  await scene(`card-heard${tail}`, { state: { plan: { ...plan, memorized: 0 } }, dark }, async (t) => {
    await saveMark(t);
    await t.quran(`${SURAH}:1:1`);
    await t.page.hover(`[data-word-location="${SURAH}:1:3"]`);
    await until(() => t.inside("hifz-focus-note", ".n"));
    await sleep(5000); // the card writes itself out
    await t.shot(`card-heard${tail}`, await t.inside("hifz-focus-note", ".n"));
    // The list of what was heard differently, behind the bar's last button.
    await t.page.mouse.move(300, 300);
    await sleep(800);
    await t.dock.locator('.dock [data-act="marks"]').click();
    await until(() => t.inside("hifz-focus-note", ".l"));
    await sleep(3000);
    await t.shot(`card-list${tail}`, await t.inside("hifz-focus-note", ".l"));
  });

  // The first wait: the listening model downloading.
  await scene(`card-first-wait${tail}`, { hears: { words, pushed: [], slow: { connect: 600, steps: 40, each: 500, open: 1600 } }, state: { plan: { ...plan, memorized: 0 } }, dark }, async (t) => {
    await t.quran(`${SURAH}:1:1`);
    await t.dock.locator('.dock [data-act="test"]').click();
    await t.dock.locator('.dock [data-act="recite"]').click();
    await until(() => t.page.evaluate(() => /MB/.test(document.getElementById("hifz-focus-note")?.shadowRoot?.textContent || "")));
    await sleep(5200);
    await t.shot(`card-first-wait${tail}`, await until(() => t.inside("hifz-focus-note", ".g")));
  });

  // The panel behind the toolbar button, on quran.com: its three faces.
  await scene(`panel${tail}`, { state: { ...session, marks: {} }, dark }, async (t) => {
    await t.quran(`${SURAH}:11:1`);
    await t.panel();
    await t.shot(`panel${tail}`, await t.inside("hifz-focus-panel", ".panel"));
    await t.press('[data-act="surahs"]');
    await sleep(1500);
    await t.shot(`panel-surahs${tail}`, await t.inside("hifz-focus-panel", ".panel"));
    await t.press('[data-act="surahs"]').catch(() => {});
    await sleep(600);
    await t.press('[data-act="settings"]');
    await sleep(1500);
    await t.shot(`panel-settings${tail}`, await t.inside("hifz-focus-panel", ".panel"));
  });
}

// The panel on any other website.
await scene("panel-other-site", { state: session }, async (t) => {
  await t.page.goto("http://site.test/site.html");
  await sleep(1200);
  await t.panel();
  await t.shot("panel-other-site", await t.inside("hifz-focus-panel", ".panel"));
});

// Captions over a recitation, and the question that comes first.
await scene("captions", { hears: recites, state: { captions: true } }, async (t) => {
  await t.page.goto("http://video.test/video.html");
  await t.page.evaluate(() => document.querySelector("video").play());
  const now = () => t.page.evaluate(() => {
    const s = document.getElementById("hifz-focus-captions")?.shadowRoot.querySelector(".strip.in");
    return s && /56:4/.test(s.querySelector(".where")?.textContent || "") && [...s.querySelectorAll(".w")].findIndex((w) => w.classList.contains("now"));
  });
  await until(async () => (await now()) >= 2);
  await sleep(500);
  await t.shot("captions", await t.inside("hifz-focus-captions", ".strip"), 70);
});
await scene("captions-question", { hears: recites, state: { captions: false, captionsAsked: false } }, async (t) => {
  await t.page.goto("http://video.test/video.html");
  await t.page.evaluate(() => document.querySelector("video").play());
  await until(() => t.inside("hifz-focus-captions", ".btns"), 30000);
  await sleep(1500);
  await t.shot("captions-question", (await t.inside("hifz-focus-captions", ".strip")) || (await t.inside("hifz-focus-captions", ".btns")), 70);
});

// A blocked site during a session, and the settings page.
for (const dark of [false, true]) {
  await scene(`blocked-site${dark ? "-dark" : ""}`, { state: session, dark }, async (t) => {
    await t.page.goto(`chrome-extension://${t.id}/blocked.html?site=youtube.com`);
    await t.page.evaluate(() => document.fonts.ready);
    await sleep(4500);
    await t.shot(`blocked-site${dark ? "-dark" : ""}`);
  });
}
await scene("settings-page", { state: session }, async (t) => {
  await t.page.goto(`chrome-extension://${t.id}/options.html`);
  await t.page.evaluate(() => document.fonts.ready);
  await sleep(2500);
  await t.shot("settings-page");
});

server.close();

// A page to show them on: brand/ui/index.html, from whatever is in the folder.
const SAYS = [
  ["The bar", "On quran.com and on any page that shows the Quran as text.", [
    ["bar", "Before a session"], ["bar-session", "In a session"], ["text-hidden", "The ayahs hidden, to recite from memory"], ["reciting", "Listening: the words come back as they are recited"]]],
  ["The cards", "At the bottom right of the page.", [
    ["card-heard", "A word that was heard differently"], ["card-list", "What to look at again"], ["card-first-wait", "The first wait, while the listening model downloads"]]],
  ["The panel", "Behind the toolbar button, on every site.", [
    ["panel", "On quran.com, in a session"], ["panel-surahs", "The surah list"], ["panel-settings", "Settings"], ["panel-other-site", "On any other website"]]],
  ["Captions", "Over a video or an audio player that plays a recitation.", [["captions", "The ayah and its translation"], ["captions-question", "The question that comes first"]]],
  ["Pages", "", [["blocked-site", "A blocked site during a session"], ["settings-page", "The blocked sites page"]]],
];
const has = (dir, name) => fs.existsSync(path.join(OUT, dir, `${name}.png`));
const figure = (name, says) => {
  const dir = has("pieces", name) ? "pieces" : has("in-the-page", name) ? "in-the-page" : "";
  if (!dir) return "";
  const whole = dir === "pieces" ? ` <a href="in-the-page/${name}.png">in its window</a>` : "";
  return `<figure><a href="${dir}/${name}.png"><img src="${dir}/${name}.png" alt="${says}" loading="lazy"></a><figcaption>${says}${whole}</figcaption></figure>`;
};
const sections = SAYS.map(([title, where, list]) => {
  const figs = list.flatMap(([name, says]) => [figure(name, says), figure(`${name}-dark`, `${says}, dark`)]).filter(Boolean).join("\n");
  return figs ? `<section><h2>${title}</h2>${where ? `<p>${where}</p>` : ""}<div class="grid">${figs}</div></section>` : "";
}).join("\n");
fs.writeFileSync(path.join(OUT, "index.html"), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Khalwa: the interface</title>
<style>
  body { margin: 0; padding: 56px max(24px, calc(50vw - 620px)) 96px; background: #f3f1ec; color: #0a0c12; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; }
  h1 { margin: 0 0 6px; font-size: 30px; line-height: 1.2; font-weight: 600; letter-spacing: -.02em; }
  h2 { margin: 64px 0 2px; font-size: 20px; font-weight: 600; letter-spacing: -.01em; }
  p { margin: 0; max-width: 62ch; color: rgb(10 12 18 / .66); }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 28px 24px; margin-top: 20px; align-items: start; }
  figure { margin: 0; }
  img { display: block; width: 100%; height: auto; border-radius: 14px; box-shadow: 0 1px 2px rgb(10 12 18 / .08), 0 12px 32px -18px rgb(10 12 18 / .35); }
  figcaption { margin-top: 9px; font-size: 13.5px; color: rgb(10 12 18 / .72); }
  a { color: inherit; } figcaption a { margin-left: 8px; color: rgb(10 12 18 / .5); }
  a:focus-visible { outline: 2px solid #0a0c12; outline-offset: 3px; border-radius: 4px; }
</style>
<h1>Khalwa: the interface</h1>
<p>Every piece of the extension as it looks in use, on Surah Al-Waqi'ah. Each picture is the real extension; the marked word is an example. Click a picture for its full size.</p>
${sections}
</html>
`);
console.log(`${made.length} pictures taken; brand/ui/index.html lists ${fs.readdirSync(path.join(OUT, "in-the-page")).filter((f) => f.endsWith(".png")).length}`);

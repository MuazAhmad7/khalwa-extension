// Brand pictures (LinkedIn and the like): a real photo of a laptop on a desk, the real page
// on its screen, and Khalwa's real glass lifted out in front of it. Nothing is drawn by
// hand or generated: the page is a screenshot of quran.com (or of the website) with the
// extension running, placed on the photo's display by tools/brand-backdrop.py, and the
// glass in front is the extension's own, laid over that picture, so it bends the desk.
// Usage: node tools/brand-pictures.mjs [session] [heard] [site]
import fs from "fs"; import os from "os"; import path from "path";
import { chromium, ROOT, BRAND, WORK, PORT, sleep, until, python, halve, heads, changed, ikhlas, serve, unserve, wanted, scene } from "./brand-harness.mjs";
const OUT = path.join(BRAND, "linkedin");
fs.mkdirSync(OUT, { recursive: true });

// ---- The photos (brand/photos, credits in brand/credits.md). `quad` is the display's four
// corners in the photo, `crop` the part of the photo the picture shows, `out` its size.
const PHOTOS = {
  "light-wood": { quad: { tl: [1188, 703], tr: [2392, 696], br: [2403, 1428], bl: [1182, 1432] }, soften: 0.5, brightness: 0.93, tint: [1, 0.985, 0.955], sheen: 0.04 },
  "wooden-table": { quad: { tl: [419.41, 790.88], tr: [1562.38, 701.91], br: [1802.94, 1482.17], bl: [666.01, 1706.59] }, strip: 32 / 800, soften: 0.55, brightness: 0.97, sheen: 0.05 },
  "sun-streaks": { quad: { tl: [1521.71, 913.68], tr: [2548.75, 905.92], br: [2558.46, 1549.16], bl: [1524.03, 1556.14] }, soften: 0.8, brightness: 0.9, tint: [1, 0.97, 0.93], sheen: 0.03, grain: 2.2,
    grow: 3.4, rim: [7, 13], dim: [[1826, 1652, 2318, 1716, 38]] },   // the photo's own bright page showed round the edge and in the trackpad
};

// The page on the screen, into the photo. Returns where the screen ended up in the picture.
function backdrop(name, photo, crop, out, content) {
  const scene = { photo: path.join(BRAND, "photos", `${photo}.jpg`), crop, out, ...PHOTOS[photo] };
  const file = path.join(WORK, `${name}-scene.json`), png = path.join(WORK, `${name}-backdrop.png`);
  fs.writeFileSync(file, JSON.stringify(scene));
  const said = python(path.join(ROOT, "tools/brand-backdrop.py"), file, content, png);
  return { png, ...JSON.parse(said.trim().split("\n").pop()) };
}

await serve();

// 1. A session, on quran.com's Reading page in its sepia theme; the panel and the bar come out.
await scene("session", {}, { plan: { chapter: 67, memorized: 12, goal: 30 }, sprint: { chapter: 67, from: 13, to: 15, done: 12, startedAt: Date.now() }, progress: { 67: 12 }, blocklist: [] }, async (t) => {
  await t.quran("https://quran.com/67?startingVerse=11", "67:11:1");
  await t.page.evaluate(() => document.body.setAttribute("data-theme", "sepia"));
  await t.page.waitForSelector('[data-word-location="67:13:1"]', { timeout: 20000 });
  await sleep(2500);
  await t.bring("67:13:1", 330);
  await t.page.mouse.move(520, 300);
  await t.page.mouse.wheel(0, 60);                             // scrolling down puts quran.com's own bars away
  await sleep(2000);
  await t.panel();
  await sleep(1500);
  const content = await t.screen();
  const out = [2400, 1800];
  const back = backdrop("session", "light-wood", [660, 290, 2280, 1710], out, content);
  await t.stage(back, out);
  const [l, top, r, b] = back.screen, sw = r - l, sh = b - top, s = (sw / 1280) * 1.5;
  await t.lift("hifz-focus-panel", ".view > .tile, .view > .p-body > .card", { scale: s, x: r + sw * 0.165, y: top - sh * 0.3, ax: 1, ay: 0 });
  await t.lift("hifz-focus-dock", ".dock", { scale: s, x: l + sw * 0.5, y: b + sh * 0.012, ax: 0.5, ay: 1 });
  await t.shot();
}, { viewport: [1040, 650] });

// 2. Reciting from memory: a word that was heard differently, and the card that says how.
await scene("heard", ikhlas, { plan: { chapter: 112, memorized: 0, goal: 4 } }, async (t) => {
  await t.quran("https://quran.com/112", "112:1:1");
  await t.dock.locator('.dock [data-act="test"]').click();
  const bridge = await t.bridge();
  await bridge.waitForFunction(() => !!window.__stub, null, { timeout: 20000 });
  await bridge.evaluate((h) => (window.__stub.finishHeads = [h]), heads(changed));
  await t.dock.locator('.dock [data-act="recite"]').click();
  await until(async () => (await t.blur("112:1:3")) === "none");
  await until(async () => ((await t.store("marks")) || {})[112]);
  await t.dock.locator('.dock [data-act="recite"]').click();
  await sleep(1500);
  await t.bring("112:1:1", 190);
  await t.page.hover('[data-word-location="112:1:2"]');
  await sleep(4000);
  const content = await t.screen();
  const out = [2400, 1920];
  const back = backdrop("heard", "wooden-table", [130, 350, 2400, 1920], out, content);
  await t.stage(back, out);
  await t.page.hover('[data-word-location="112:1:2"]').catch(() => {});
  await sleep(3500);
  const [tl, tr, br, bl] = back.quad, top = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]), s = (top / 1120) * 1.3;
  await t.lift("hifz-focus-note", ".n, .l, .g", { scale: s, x: tr[0] - top * 0.035, y: tr[1] - top * 0.215, ax: 0, ay: 0 });
  await t.lift("hifz-focus-dock", ".dock", { scale: s, x: (bl[0] + br[0]) / 2 - top * 0.03, y: (bl[1] + br[1]) / 2 - top * 0.05, ax: 0.5, ay: 1 });
  await t.shot();
}, { viewport: [1120, 700] });

// 3. The website's opening on the screen, and its glass orb with the headline out in the room.
if (wanted("site")) {
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), "khalwa-brand-")), {
    channel: "chromium", headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark" });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${PORT}/site/`);
  await page.evaluate(() => document.fonts.ready);
  await sleep(6000);                                            // the ring and the dots arrive
  // On the screen: the page with the orb gone from its ring.
  await page.addStyleTag({ content: ".bubble { visibility: hidden !important; }" }).then((h) => (page.__hide = h));
  await sleep(400);
  const content = path.join(WORK, "site-screen.png");
  await page.screenshot({ path: content });
  const out = [2400, 1600];
  const back = backdrop("site", "sun-streaks", [838, 521, 2400, 1600], out, content);
  const [l, top, r, b] = back.screen;
  // In the room: the same page with only the orb left, over the photo.
  await page.setViewportSize({ width: out[0], height: out[1] });
  await sleep(1500);
  const d = 400, cx = r + 70, cy = top + 20;                    // the orb's size and middle in the picture
  await page.evaluate(async ([W, H, b64, d, cx, cy]) => {
    const stage = document.querySelector(".stage"), bubble = document.querySelector(".bubble");
    const css = document.createElement("style");
    css.textContent = `html, .stage { background: #000 !important; } .dots, .stage header, .line, .point, .tip, .says, .get { visibility: hidden !important; }
      .bubble { visibility: visible !important; animation: none !important; }`;
    document.head.appendChild(css);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const c = document.createElement("canvas");
    c.width = bitmap.width; c.height = bitmap.height;
    c.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;z-index:-1`;
    c.getContext("2d").drawImage(bitmap, 0, 0);
    stage.appendChild(c);
    const box = bubble.getBoundingClientRect(), k = d / box.width;
    bubble.style.setProperty("transform-origin", "50% 50%", "important");
    bubble.style.setProperty("transform", `translate(${cx - (box.left + box.width / 2)}px, ${cy - (box.top + box.height / 2)}px) scale(${k})`, "important");
    const sh = document.createElement("div");
    sh.style.cssText = `position:absolute;left:${cx - d / 2}px;top:${cy - d / 2}px;width:${d}px;height:${d}px;border-radius:50%;z-index:-1;` +
      `box-shadow:0 ${50 * k}px ${100 * k}px rgba(10,6,2,.42), 0 ${14 * k}px ${30 * k}px rgba(10,6,2,.3);`;
    stage.appendChild(sh);
  }, [out[0], out[1], fs.readFileSync(back.png).toString("base64"), d, cx, cy]);
  await sleep(1500);
  const raw = path.join(WORK, "site-raw.png"), png = path.join(OUT, "khalwa-site.png");
  await page.screenshot({ path: raw });
  halve(raw, png);
  console.log("site ->", path.relative(ROOT, png));
  await ctx.close();
}

unserve();

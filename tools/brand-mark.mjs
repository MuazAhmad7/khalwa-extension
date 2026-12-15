// The site's opening mark as a picture of its own: the halftone medallion, the ring with its
// dot, and "Memorize The Quran, Undistracted." in the middle. No stations, no labels.
// The dots are the ones website/dots.js draws (the same photograph, the same sums as its
// shader, at the size the site shows them on a laptop), written out as SVG circles.
//   brand/mark/khalwa-halftone.svg        for a light background
//   brand/mark/khalwa-halftone-dark.svg   for a dark background (and .png of both, transparent)
//   brand/floating/garden-mark.png        the dark one floating above the laptop in the garden photo,
//                                         with "youtube.com opens in 2 ayahs" beside its dot
// Usage: node tools/brand-mark.mjs
import fs from "fs"; import path from "path";
import { chromium, ROOT, BRAND, python } from "./brand-harness.mjs";
const OUT = path.join(BRAND, "mark"), FLOAT = path.join(BRAND, "floating");
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(FLOAT, { recursive: true });

// The site at 1070 x 562 (what its link preview shows): the dial is 320 px, its line at 42%.
const W = 620, H = 562, DIAL = 320, R = DIAL * 0.42, CX = W / 2, CY = H / 2, GAP = 4.2 + 1070 * 0.0015;
const LOOK = {                                             // dots.js LOOK, site.css --ink and --track
  light: { top: [0.17, 0.18, 0.22], bottom: [0.56, 0.42, 0.2], ink: 0.84, text: "rgb(10,12,18)", track: "rgb(10,12,18)", trackA: 0.2 },
  dark: { top: [0.86, 0.85, 0.82], bottom: [0.78, 0.66, 0.45], ink: 0.9, text: "rgb(240,243,248)", track: "rgb(240,243,248)", trackA: 0.26 },
};
const FONT = `-apple-system, BlinkMacSystemFont, 'SF Pro Text', Inter, system-ui, sans-serif`;

const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 4 });
await page.setContent("<!doctype html><html><body style='margin:0;background:transparent'></body></html>");
await page.addScriptTag({ path: path.join(ROOT, "website/photos.js") });

// The dots of one theme: [x, y, r] and the color of each row.
const dots = (theme) => page.evaluate(async ({ theme, W, H, R, CX, CY, GAP, look }) => {
  const img = new Image(); img.src = window.PHOTOS[theme]; await img.decode();
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
  const g = c.getContext("2d"); g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  const lum = (x, y) => px[(Math.min(c.height - 1, Math.max(0, y)) * c.width + Math.min(c.width - 1, Math.max(0, x))) * 4] / 255;
  const tex = (u, v) => {                                  // LINEAR, CLAMP_TO_EDGE
    const x = u * c.width - 0.5, y = v * c.height - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    return (lum(x0, y0) * (1 - fx) + lum(x0 + 1, y0) * fx) * (1 - fy) + (lum(x0, y0 + 1) * (1 - fx) + lum(x0 + 1, y0 + 1) * fx) * fy;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rows = [];
  for (let y = 0, row = 0; y < H + GAP; y += GAP * 0.866, row++) {
    const yy = y / H, m = smooth(0.35, 1, yy), list = [];
    for (let x = row % 2 ? GAP / 2 : 0; x < W + GAP; x += GAP) {
      const q = Math.hypot(x - CX, y - CY) / R;
      if (q < 1) continue;                                 // inside the ring is the words' (on the site, the bubble's)
      const u = clamp(((x - CX) / R + 3.2) / 6.4, 0.005, 0.995), v = clamp(((y - CY) / R + 1.85) / 4.05, 0.005, 0.995);
      let a = tex(u, v / 5);                               // the first of the five stacked photographs: the medallion
      a *= smooth(0, 0.2, yy) * (1 - smooth(0.74, 1, yy));
      const z = GAP * 0.6 * Math.sqrt(a) * smooth(4, 17, Math.abs(q - 1) * R);
      if (z >= 0.3) list.push([+x.toFixed(2), +y.toFixed(2), +z.toFixed(2)]);
    }
    if (list.length) rows.push({ fill: `rgb(${look.top.map((t, i) => Math.round((t + (look.bottom[i] - t) * m) * 255)).join(",")})`, list });
  }
  return rows;
}, { theme, W, H, R, CX, CY, GAP, look: LOOK[theme] });

const svg = (theme, rows) => {
  const l = LOOK[theme], s = DIAL / 100, ox = CX - DIAL / 2, oy = CY - DIAL / 2, size = DIAL * 0.1065, pitch = size * 1.14;
  const lines = ["Memorize", "The Quran,", "Undistracted."];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<title>Khalwa: Memorize The Quran, Undistracted.</title>
<g fill-opacity="${l.ink}">
${rows.map((r) => `<g fill="${r.fill}">${r.list.map(([x, y, z]) => `<circle cx="${x}" cy="${y}" r="${z}"/>`).join("")}</g>`).join("\n")}
</g>
<g transform="translate(${ox} ${oy}) scale(${s})">
<path d="M89.47 35.64A42 42 0 1 1 64.36 10.53" fill="none" stroke="${l.track}" stroke-opacity="${l.trackA}" stroke-width=".84" stroke-linecap="round"/>
<circle cx="79.7" cy="20.3" r="${(8.5 / s).toFixed(3)}" fill="${l.text}"/>
</g>
<g fill="${l.text}" font-family="${FONT}" font-size="${size.toFixed(2)}" font-weight="500" letter-spacing="${(-0.025 * size).toFixed(3)}" text-anchor="middle">
${lines.map((t, i) => `<text x="${CX}" y="${(CY + (i - 1) * pitch + size * 0.35).toFixed(2)}">${t}</text>`).join("\n")}
</g>
</svg>
`;
};

for (const theme of ["light", "dark"]) {
  const rows = await dots(theme), text = svg(theme, rows), name = `khalwa-halftone${theme === "dark" ? "-dark" : ""}`;
  fs.writeFileSync(path.join(OUT, `${name}.svg`), text);
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${text}</body></html>`);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), omitBackground: true });
  console.log(name, rows.reduce((n, r) => n + r.list.length, 0), "dots,", Math.round(text.length / 1024), "KB");
}

// ---- Above the laptop in the garden photo (its screen can't be seen, so the mark is the picture).
// The laptop is what is in focus, and the mark is at its distance: sharp, in the photo's grain.
const PHOTO = path.join(BRAND, "photos/garden.jpg");
if (fs.existsSync(PHOTO)) {
  const crop = [0, 200, 3000, 3750], out = [2400, 3000], k = out[0] / crop[2];
  const at = [1640, 1210], radius = 380;                   // the ring's middle and radius, in the photo's pixels: over the keyboard, clear of the lid
  const scale = (radius * k) / R, left = (at[0] - crop[0]) * k - CX * scale, top = (at[1] - crop[1]) * k - CY * scale;
  // Beside the ring's dot, what the site types there when it opens: "youtube.com opens in 2 ayahs",
  // the address in full white and the rest softer, at the site's sizes (16px and 24px from the dot
  // on a 320px ring).
  const s = DIAL / 100, says = DIAL * 0.05, tip = [CX - DIAL / 2 + 79.7 * s, CY - DIAL / 2 + 20.3 * s];
  // As on the site, the dots step aside for the words: none within the line's box and a margin.
  const box = [tip[0] + DIAL * 0.075 - says * 0.6, tip[1] - says * 1.1, tip[0] + DIAL * 0.075 + says * 13.6, tip[1] + says * 1.1];
  const mark = fs.readFileSync(path.join(OUT, "khalwa-halftone-dark.svg"), "utf8")
    .replace(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"\/>/g, (c, x, y, r) => (+x + +r > box[0] && +x - +r < box[2] && +y + +r > box[1] && +y - +r < box[3] ? "" : c))
    .replace("<svg ", '<svg overflow="visible" ').replace("</svg>",
    `<filter id="says-shade" x="-10%" y="-60%" width="120%" height="220%"><feDropShadow dx="0" dy="0" stdDeviation="${(says * 0.35).toFixed(2)}" flood-color="rgb(4,10,8)" flood-opacity=".95"/></filter>\n<text x="${(tip[0] + DIAL * 0.075).toFixed(2)}" y="${(tip[1] + says * 0.36).toFixed(2)}" font-family="${FONT}" font-size="${says.toFixed(2)}" font-weight="400" fill="rgb(240,243,248)" filter="url(#says-shade)">youtube.com<tspan fill-opacity=".7"> opens in 2 ayahs</tspan></text>\n</svg>`);
  const shot = await browser.newPage({ viewport: { width: out[0], height: out[1] }, deviceScaleFactor: 1 });
  await shot.setContent(`<!doctype html><html><body style="margin:0;overflow:hidden;background:#000">
    <img src="data:image/jpeg;base64,${fs.readFileSync(PHOTO).toString("base64")}" style="position:absolute;left:${-crop[0] * k}px;top:${-crop[1] * k}px;width:${3000 * k}px">
    <div style="position:absolute;left:${(at[0] - crop[0]) * k - radius * k * 1.9}px;top:${(at[1] - crop[1]) * k - radius * k * 1.9}px;width:${radius * k * 3.8}px;height:${radius * k * 3.8}px;border-radius:50%;
      background:radial-gradient(closest-side, rgb(4 10 8 / .5) 0, rgb(4 10 8 / .42) 46%, rgb(4 10 8 / .2) 74%, rgb(4 10 8 / 0) 100%)"></div>
    <div style="position:absolute;left:${left}px;top:${top}px;width:${W}px;height:${H}px;transform-origin:0 0;transform:scale(${scale});filter:blur(.18px)">${mark}</div>
  </body></html>`);
  await shot.waitForTimeout(400);
  const flat = path.join(BRAND, ".work", "garden-flat.png");
  fs.mkdirSync(path.dirname(flat), { recursive: true });
  await shot.screenshot({ path: flat });
  // The photo's grain over the whole picture, so the mark is in it too.
  python("-c", `
import sys, numpy as np
from PIL import Image
im = np.asarray(Image.open(sys.argv[1]).convert("RGB")).astype(np.float32)
g = np.random.default_rng(7).normal(0, 2.2, im.shape[:2])[..., None]
out = Image.fromarray(np.clip(im + g, 0, 255).astype(np.uint8))
out.save(sys.argv[2]); out.save(sys.argv[2].replace(".png", ".jpg"), quality=92)
`, flat, path.join(FLOAT, "garden-mark.png"));
  console.log("garden-mark ->", path.relative(ROOT, path.join(FLOAT, "garden-mark.png")));
}
await browser.close();

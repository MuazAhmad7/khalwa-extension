// The page a blocked site turns into. The logo's ring fills with ink as far as you've
// memorized, with a point for each ayah of the sprint. Hovering (or focusing) a point
// grows a glass bubble out of it into the middle of the ring, and that ayah writes itself
// in, word by word. The text comes from quran.com's API and is kept for next time. The
// logo's dot types out what it takes for the site to open.

import {
  CHECK_SVG,
  cooldownMinutes,
  MARK_SVG,
  QURAN_TAB_PATTERNS,
  escapeHtml as esc,
  formatRemaining,
  getSettings,
  inCooldown,
  isBlockedUrl,
  normalizeDomain,
  onBreak,
  plural,
  surahName,
  surahText,
} from "./shared.js";

const $ = (id) => document.getElementById(id);
const dial = $("dial");
const fill = $("fill");
const points = $("points");
const bubble = $("bubble");
const panel = $("panel");
const msg = $("msg");
const dot = $("dot");

const site = normalizeDomain(new URLSearchParams(location.search).get("site") || "");
if (site) document.title = `${site} is blocked by Khalwa`;
$("brand").innerHTML = `${MARK_SVG}Khalwa`;

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const glass = globalThis.HFGlass ? HFGlass.sheet(document) : null;
let S = null;

// ---------- Leaving ----------

async function quranTabs() {
  const tabs = await chrome.tabs.query({ url: QURAN_TAB_PATTERNS });
  return tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
}

async function closeSelf() {
  const me = await chrome.tabs.getCurrent();
  if (me) chrome.tabs.remove(me.id);
}

$("back").addEventListener("click", async () => {
  const [tab] = await quranTabs();
  if (!tab) {
    const sp = S && S.sprint;
    const plan = S && S.plan;
    location.href = sp
      ? `https://quran.com/${sp.chapter}?startingVerse=${sp.done + 1}`
      : plan
        ? `https://quran.com/${plan.chapter}?startingVerse=${Math.min(plan.memorized + 1, plan.goal)}`
        : "https://quran.com/";
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  closeSelf();
});

$("continue").addEventListener("click", () => {
  if (site) location.href = `https://${site}/`;
});

// ---------- What the page shows ----------

const STATUS = { done: "Memorized", now: "Memorizing now", next: "Up next" };
const opensWhen = () => [["Finish a session to open "], [site || "sites", !!site]];
// Blocked with no sprint running, by the "While quran.com is open" setting: say so.
const whileOpen = () => [[site || "Sites", !!site], [site ? " is blocked while quran.com is open" : " are blocked while quran.com is open"]];

function viewOf(now, quranOpen) {
  const sp = S.sprint;
  const plan = S.plan;
  const cooling = inCooldown(S, now);
  const active = !!sp || cooling || (S.autoMode && !onBreak(S, now) && quranOpen);
  const name = site || "This site";

  if (!active || (site && !isBlockedUrl(`https://${site}/`, S))) {
    const breakLeft = onBreak(S, now) ? S.breakUntil - now : 0;
    return {
      key: "free",
      kind: "free",
      fill: 1,
      over: breakLeft ? "Break" : "",
      big: breakLeft ? formatRemaining(breakLeft) : CHECK_SVG,
      label: "Not blocked",
      heading: `${name} isn't blocked any more`,
      msg: site ? [[site, true], [" is open again"]] : [["Sites are open again"]],
      back: "Return to quran.com",
    };
  }

  if (sp) {
    const n = sp.to - sp.from + 1;
    const done = sp.done - sp.from + 1;
    const left = sp.to - sp.done;
    return {
      key: `sprint:${sp.chapter}:${sp.from}:${sp.to}:${sp.done}`,
      kind: "ayahs",
      chapter: sp.chapter,
      from: sp.from,
      n,
      done,
      fill: done / n,
      over: surahName(sp.chapter),
      big: String(sp.done + 1),
      label: `${done} of ${n} ayahs memorized`,
      heading: `${name} opens when you finish this session`,
      msg: site ? [[site, true], [` opens in ${plural(left, "ayah")}`]] : [[`Sites open in ${plural(left, "ayah")}`]],
      back: `Back to ayah ${sp.done + 1}`,
    };
  }

  if (cooling) {
    const left = S.sessionEnd - now;
    return {
      key: "cooldown",
      kind: "time",
      fill: Math.min(1, left / (cooldownMinutes(S) * 60_000)),
      over: "Blocked for",
      big: formatRemaining(left),
      label: `Blocked for ${formatRemaining(left)}`,
      heading: `${name} stays blocked because a session ended early`,
      msg: opensWhen(),
      back: "Return to quran.com",
    };
  }

  if (plan) {
    const next = Math.min(plan.memorized + 1, plan.goal);
    return {
      key: `plan:${plan.chapter}:${plan.memorized}:${plan.goal}`,
      kind: "ayahs",
      chapter: plan.chapter,
      from: 1,
      n: plan.goal,
      done: plan.memorized,
      fill: plan.memorized / plan.goal,
      over: surahName(plan.chapter),
      big: String(next),
      idle: true, // no sprint is running: the ayah you're on is up next, not being memorized
      label: `${plan.memorized} of ${plan.goal} ayahs memorized`,
      heading: `${name} is blocked while quran.com is open`,
      msg: whileOpen(),
      back: `Back to ayah ${next}`,
    };
  }

  return {
    key: "auto",
    kind: "none",
    fill: 0,
    over: "Blocked while",
    big: "quran.com is open",
    word: true,
    label: "Blocked while quran.com is open",
    heading: `${name} is blocked while quran.com is open`,
    msg: whileOpen(),
    back: "Return to quran.com",
  };
}

// ---------- The ring ----------
// It's the logo: open at the top right, where its dot sits.

const GAP = 50;
const DOT_AT = 45; // degrees clockwise from 12 o'clock
const A0 = DOT_AT + GAP / 2;
const A1 = DOT_AT + 360 - GAP / 2;
const MOST_POINTS = 30; // longer sprints and goals show only the point you're on
const MOST_LABELS = 8; // past this, only the first, current and last points are numbered

let G = null; // R: ring radius, S: the dial's size, C: its middle, B: the open bubble's size

function measure() {
  const R = Math.round(Math.max(96, Math.min(160, innerWidth * 0.2, innerHeight * 0.172)));
  const S = 2 * (R + 50);
  return { R, S, C: S / 2, B: 2 * (R - 26) };
}

const toXY = (a, r) => [G.C + r * Math.sin((a * Math.PI) / 180), G.C - r * Math.cos((a * Math.PI) / 180)];

function arcPath(a0, a1, r) {
  const [x0, y0] = toXY(a0, r);
  const [x1, y1] = toXY(a1, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function setFill(f) {
  const p = Math.max(0, Math.min(1, f)) * 100;
  fill.classList.toggle("empty", p <= 0);
  fill.style.strokeDasharray = `${p.toFixed(2)} 200`;
}

function pointsFor(v) {
  if (v.kind !== "ayahs") return [];
  const seg = (A1 - A0) / v.n;
  const here = Math.min(v.done, v.n - 1);
  const all = v.n <= MOST_POINTS;
  const out = [];
  for (let i = 0; i < v.n; i++) {
    if (!all && i !== here) continue;
    out.push({
      ayah: v.from + i,
      state: i < v.done ? "done" : i === v.done ? "now" : "next",
      status: STATUS[i < v.done ? "done" : i === v.done && !v.idle ? "now" : "next"],
      angle: A0 + seg * (i + 0.5),
      numbered: v.n <= MOST_LABELS || i === 0 || i === here || i === v.n - 1,
    });
  }
  return out;
}

let list = [];

function buildPoints(v, intro) {
  hide(true);
  list = pointsFor(v);
  let html = "";
  list.forEach((p, i) => {
    const [x, y] = toXY(p.angle, G.R);
    const [lx, ly] = toXY(p.angle, G.R + 30);
    // On the first load, memorized points pop in as the ink reaches them.
    const reach = (p.angle - A0) / (A1 - A0) / Math.max(v.fill, 0.01);
    const pop = intro && p.state === "done" && !calm.matches ? ` pop" style="--t:${(0.3 + 0.7 * reach).toFixed(2)}s;left:${x}px;top:${y}px` : `" style="left:${x}px;top:${y}px`;
    html += `<button type="button" class="pt ${p.state}${pop}" data-i="${i}" aria-label="Ayah ${p.ayah}, ${p.status.toLowerCase()}" aria-describedby="panel"><i></i></button>`;
    if (p.numbered) html += `<span class="num ${p.state}" data-i="${i}" aria-hidden="true" style="left:${lx}px;top:${ly}px">${p.ayah}</span>`;
  });
  points.innerHTML = html;
}

// ---------- The bubble ----------

let openAt = -1;
let hideTimer = 0;

function show(i) {
  clearTimeout(hideTimer);
  const p = list[i];
  if (!p || i === openAt) return;
  openAt = i;
  // It grows out of the point, and closes back into it.
  const [x, y] = toXY(p.angle, G.R);
  const corner = G.C - G.B / 2;
  bubble.style.transformOrigin = `${(x - corner).toFixed(1)}px ${(y - corner).toFixed(1)}px`;
  fillPanel(p);
  points.querySelectorAll("[data-i]").forEach((el) => el.classList.toggle("on", Number(el.dataset.i) === i));
  bubble.classList.add("open");
  dial.classList.add("peek");
}

function hide(now = false) {
  clearTimeout(hideTimer);
  if (openAt < 0) return;
  openAt = -1;
  points.querySelectorAll(".on").forEach((el) => el.classList.remove("on"));
  panel.classList.remove("in");
  dial.classList.remove("peek");
  if (now) bubble.style.transition = "none";
  bubble.classList.remove("open");
  if (now) requestAnimationFrame(() => (bubble.style.transition = ""));
}

const hideSoon = () => {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hide, 90);
};

const MOST_WORDS = 22; // a longer ayah shows its opening words

function fillPanel(p) {
  const verses = texts.get(drawn.chapter);
  const text = verses ? verses[p.ayah] : "";
  let words = text ? text.split(/\s+/) : [];
  const cut = words.length > MOST_WORDS;
  if (cut) words = words.slice(0, MOST_WORDS);
  const k = words.length + (cut ? 1 : 0);
  const size = k <= 6 ? 1.12 : k <= 9 ? 1 : k <= 14 ? 0.84 : 0.7;
  panel.style.setProperty("--ar", `${Math.round(G.R * 0.18 * size)}px`);
  const at = (j) => `--d:${(0.22 + 0.11 * j).toFixed(2)}s`;
  const arabic = text
    ? `<p class="ar" dir="rtl" lang="ar">${words.map((w, j) => `<span class="w" style="${at(j)}">${esc(w)}</span>`).join(" ")}${cut ? ` <span class="w" style="${at(k - 1)}">…</span>` : ""}</p>`
    : "";
  const status = text ? p.status : verses === false ? "Couldn't load this ayah" : "Loading the ayah";
  panel.innerHTML =
    `<span class="lab w" style="--d:0.12s">Ayah ${p.ayah}</span>${arabic}` +
    `<span class="st w${text ? "" : " off"}" style="--d:${(0.3 + 0.11 * k).toFixed(2)}s">${status}</span>`;
  panel.classList.remove("in");
  void panel.offsetWidth;
  panel.classList.add("in");
}

points.addEventListener("pointerover", (e) => {
  const b = e.target.closest(".pt");
  if (b && e.pointerType !== "touch") show(Number(b.dataset.i));
});
points.addEventListener("pointerout", (e) => {
  const b = e.target.closest(".pt");
  if (b && e.pointerType !== "touch" && !b.contains(e.relatedTarget)) hideSoon();
});
points.addEventListener("focusin", (e) => {
  const b = e.target.closest(".pt");
  if (b && b.matches(":focus-visible")) show(Number(b.dataset.i));
});
points.addEventListener("focusout", (e) => {
  if (!points.contains(e.relatedTarget)) hideSoon();
});
// On a touch screen a tap opens a point and a second tap (or a tap elsewhere) closes it.
points.addEventListener("click", (e) => {
  const b = e.target.closest(".pt");
  if (!b) return;
  const i = Number(b.dataset.i);
  if (i === openAt && e.pointerType === "touch") hide();
  else show(i);
});
document.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch" && !e.target.closest(".pt")) hide();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hide();
});

// ---------- Ayah text ----------
// One request per surah to quran.com's API; the last three surahs are kept in storage (shared.js).

const texts = new Map(); // chapter -> { ayah: text }, null while loading, false if it failed

async function loadText(chapter) {
  if (texts.has(chapter) && texts.get(chapter) !== false) return;
  texts.set(chapter, null);
  let verses = null;
  try {
    verses = await surahText(chapter);
  } catch {
    verses = false;
  }
  texts.set(chapter, verses);
  if (openAt >= 0 && drawn.chapter === chapter) fillPanel(list[openAt]);
}

addEventListener("online", () => {
  for (const [k, v] of texts) if (v === false) texts.delete(k);
  if (drawn.chapter) loadText(drawn.chapter);
});

// ---------- The dot's message ----------

let said = "";

function say(parts, delay) {
  const key = JSON.stringify(parts);
  if (key === said) return;
  said = key;
  let t = calm.matches ? 0 : delay;
  let typed = "";
  for (const [text, strong] of parts) {
    let chars = "";
    for (const ch of text) {
      chars += `<span class="c" style="--t:${t.toFixed(3)}s">${ch === " " ? "&#160;" : esc(ch)}</span>`;
      t += 0.045;
    }
    typed += strong ? `<b>${chars}</b>` : chars;
  }
  msg.innerHTML =
    `<span class="sr">${esc(parts.map((p) => p[0]).join(""))}</span>` +
    `<span aria-hidden="true" style="display:inline-flex;align-items:center">${typed}<span class="caret" style="--t:${t.toFixed(2)}s"></span></span>`;
  dot.style.setProperty("--t", `${Math.max(0, delay - 0.35).toFixed(2)}s`);
  msg.classList.remove("go");
  dot.classList.remove("go");
  void msg.offsetWidth;
  msg.classList.add("go");
  dot.classList.add("go");
  placeMsg();
}

dot.addEventListener("click", () => {
  const parts = JSON.parse(said || "[]");
  said = "";
  say(parts, 0.35);
});

// Beside the dot when there's room, otherwise under the ring.
function placeMsg() {
  const [dx, dy] = toXY(DOT_AT, G.R);
  if (msg.parentNode !== dial) dial.appendChild(msg);
  msg.classList.remove("below");
  msg.style.left = `${(dx + 26).toFixed(1)}px`;
  msg.style.top = `${dy.toFixed(1)}px`;
  const room = innerWidth / 2 - (dx - G.C) - 26 - 28; // from the text's start to the window's edge
  if (msg.scrollWidth > room) {
    msg.classList.add("below");
    msg.style.left = msg.style.top = "";
    $("stage").insertBefore(msg, $("actions"));
  }
}

// ---------- Drawing ----------

let drawn = { key: "" };
let introUntil = 0;

function draw(v) {
  const geo = measure();
  const moved = !G || geo.R !== G.R;
  if (v.key === drawn.key && !moved) return;
  const intro = !drawn.key;
  G = geo;

  if (moved) {
    dial.style.setProperty("--s", `${G.S}px`);
    dial.style.setProperty("--big", `${Math.round(G.R * 0.43)}px`);
    bubble.style.setProperty("--b", `${G.B}px`);
    $("ring").setAttribute("viewBox", `0 0 ${G.S} ${G.S}`);
    $("track").setAttribute("d", arcPath(A0, A1, G.R));
    fill.setAttribute("d", arcPath(A0, A1, G.R));
    const [dx, dy] = toXY(DOT_AT, G.R);
    dot.style.left = `${dx.toFixed(1)}px`;
    dot.style.top = `${dy.toFixed(1)}px`;
    if (glass) glass.lens(bubble, { bezel: (d) => d * 0.15, strength: (d) => d * 0.105, magnify: 0.12, post: "saturate(1.4)" });
  }

  buildPoints(v, intro);
  if (intro && !calm.matches) {
    introUntil = Date.now() + 1900;
    setTimeout(() => setFill(v.fill), 300);
  } else {
    setFill(v.fill);
  }
  dial.classList.toggle("live", v.kind === "time" && !intro);
  if (v.kind === "time" && intro) setTimeout(() => dial.classList.add("live"), 1900);

  drawn = v;
  if (v.chapter) loadText(v.chapter);
  say(v.msg, intro ? 1.75 : 0.25);
  if (moved) placeMsg();
}

let centreWas = "";

function tick(v) {
  const centre = `${v.over}|${v.big}|${v.word ? 1 : 0}`;
  if (centre !== centreWas) {
    centreWas = centre;
    $("over").textContent = v.over;
    $("over").hidden = !v.over;
    const big = $("big");
    big.classList.toggle("word", !!v.word);
    if (v.big.startsWith("<svg")) big.innerHTML = v.big;
    else big.textContent = v.big;
  }
  if (v.kind === "time" && Date.now() > introUntil) setFill(v.fill);
  $("ring").setAttribute("aria-label", v.label);
  $("heading").textContent = v.heading;
  const free = v.kind === "free";
  $("back").hidden = free && !!site;
  $("back").textContent = v.back;
  $("continue").hidden = !free || !site;
  $("continue").textContent = `Continue to ${site}`;
}

async function render() {
  S = await getSettings();
  const dark = S.theme ? !!S.theme.dark : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", dark);
  const v = viewOf(Date.now(), (await quranTabs()).length > 0);
  draw(v);
  tick(v);
}

addEventListener("resize", () => {
  if (!drawn.key) return;
  const geo = measure();
  if (geo.R !== G.R) {
    const v = drawn;
    drawn = { key: v.key + ":resize" };
    draw(v);
  } else placeMsg();
});

chrome.storage.onChanged.addListener(render);
setInterval(render, 1000);
render();

// Settings and helpers shared by the background worker and the extension pages.

import "./chapters.js";

export const CHAPTERS = globalThis.HF_CHAPTERS; // [[name, ayahs], ...], index 0 is surah 1

export const QURAN_DOMAIN = "quran.com";
export const QURAN_TAB_PATTERNS = ["*://*.quran.com/*"];

// The page that runs the listening model (the project's bridge folder, see background.js,
// "Listening"). While developing it is served from this computer; a published build names
// its https address, here and in the manifest's content script for listen/listener.js.
export const BRIDGE_URL = "http://localhost:8765/";
export const BRIDGE_HOST = new URL(BRIDGE_URL).hostname; // never blocked: the listening tab lives there
// Whether the listening page may run out of sight, in a frame of the extension's own hidden
// page, instead of a pinned tab (background.js, "The listening page out of sight"). Only
// with the listening page served from this computer so far. The published page can't be
// used that way yet: it refuses to be framed, its Quran Lab key doesn't name the published
// extension, and nobody could see Quran Lab's question about sharing recordings there.
export const LISTEN_HIDDEN = BRIDGE_URL.startsWith("http://");

// Ending a sprint early keeps sites blocked this long, unless the setting says otherwise.
export const COOLDOWN_MINUTES = 15;
export const cooldownMinutes = (s) => Math.max(1, Math.min(120, Math.round(Number(s.cooldownMinutes)) || COOLDOWN_MINUTES));

export const DEFAULTS = {
  // Sites are blocked only while a sprint is running (or in the cool-down after ending one
  // early). With this on they are also blocked whenever a quran.com tab is open, apart from
  // the break a finished sprint earns.
  autoMode: false,
  // Ending a sprint early keeps sites blocked for a while (the cool-down), when this is on.
  cooldown: false,
  cooldownMinutes: 15,
  feedback: true,
  feedbackStyle: "dots",
  feedbackSet: "strict", // how much is marked: a set of Quran Lab's calibration ("strict" | "balanced" | "sensitive")
  // Strict: block every site except the allowlist (and quran.com).
  strict: false,
  blocklist: [
    "youtube.com",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
    "x.com",
    "twitter.com",
    "reddit.com",
    "snapchat.com",
    "netflix.com",
    "twitch.tv",
    "discord.com",
  ],
  allowlist: ["quran.com", "quran.foundation", "quranicaudio.com", "tarteel.ai"],

  // What you're memorizing: ayahs 1..memorized are done, and you're aiming for `goal`.
  plan: null, // { chapter, memorized, goal }
  // The sprint in progress: ayahs from..to, with from..done marked so far.
  sprint: null, // { chapter, from, to, done, startedAt }
  // How the last sprint ended, for the "done" / "ended early" message.
  last: null, // { kind: "done" | "goalDone" | "gaveUp", chapter, from, to, at }
  stats: { streak: 0, best: 0, lastDay: "", totalAyahs: 0, sprints: 0 },
  // How many ayahs a new sprint starts with: the size you last chose.
  sprintSize: 3,

  // Epoch ms. Cool-down after ending a sprint early (sites stay blocked), and the break earned by
  // finishing a sprint while "While quran.com is open" is on.
  sessionEnd: 0,
  breakUntil: 0,

  // Captions: on any site, a playing video or stream that recites Quran gets the ayah and
  // its translation over it. `captionsAsked` is whether the first-use question was answered.
  captions: false,
  captionsAsked: false,
  captionTranslation: true,
  captionOffSites: [], // sites never captioned
  captionStyle: "glass", // "glass" | "bubble" | "plain" | "classic"
  captionTajweed: false, // the caption's Arabic in tajweed colors
  captionScript: "uthmani", // the caption's Arabic: "uthmani" | "amiri" | "plain" (captions.js)
  places: {}, // where the bar, the panel, the caption and the cards were dragged to (drag.js)

  // What is memorized of every surah worked on: { chapter: ayahs }. The plan is the one in
  // hand; this keeps the others, for the surah list.
  progress: {},
  // What was heard differently when reciting, kept until the ayah is recited with nothing
  // to mark: { chapter: { ayah: { tone, words, at, flags: [{ word, tone, title, ... }] } } }.
  marks: {},

  // quran.com's current colors, saved by the page so the popup and blocked page match it.
  theme: null, // { paper: [r, g, b], ink: [r, g, b], dark }
};

export function getSettings() {
  return chrome.storage.local.get(DEFAULTS);
}

// ---------- Ayah text ----------
// From quran.com's public API, one request per surah; the last three surahs of each kind
// are kept in storage.

// The translation shown under an ayah. (The Clear Quran is not offered on the public API.)
export const TRANSLATION = { id: 20, name: "Saheeh International" };

async function keptOrFetched(store, chapter, fetchVerses) {
  const kept = (await chrome.storage.local.get(store))[store] || {};
  if (kept[chapter] && kept[chapter].verses) return kept[chapter].verses;
  const verses = await fetchVerses();
  if (!Object.keys(verses).length) throw new Error("No verses");
  const recent = Object.entries(kept)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, 2);
  await chrome.storage.local.set({ [store]: Object.fromEntries([...recent, [chapter, { at: Date.now(), verses }]]) });
  return verses;
}

async function fromApi(path, list, textOf) {
  const r = await fetch(`https://api.quran.com/api/v4/quran/${path}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const verses = {};
  for (const v of (await r.json())[list] || []) verses[Number(v.verse_key.split(":")[1])] = textOf(v);
  return verses;
}

// { ayah: text } in the Uthmani script.
export const surahText = (chapter) => keptOrFetched("hfText", chapter, () => fromApi(`verses/uthmani?chapter_number=${chapter}`, "verses", (v) => v.text_uthmani));

// { ayah: text } in everyday spelling (quran.com's "imlaei" text), for the caption's Plain script.
export const surahPlain = (chapter) => keptOrFetched("hfPlain", chapter, () => fromApi(`verses/imlaei?chapter_number=${chapter}`, "verses", (v) => v.text_imlaei));

// { ayah: text } in the IndoPak script, for the caption's IndoPak script: the King Fahd Complex's
// own text for its Nastaleeq typeface. It comes with the extension (text/indopak.json, written by
// tools/build-indopak.py; see NOTICE), so nothing is fetched from the internet.
export const surahIndopak = (chapter) =>
  keptOrFetched("hfIndopak", chapter, async () => {
    const r = await fetch(chrome.runtime.getURL("text/indopak.json"));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return Object.fromEntries((((await r.json()).surahs || [])[chapter - 1] || []).map((text, i) => [i + 1, text]));
  });

// { ayah: [[[text, class], ...], ...] }: each word of the ayah as runs of text with quran.com's
// tajweed class ("" for none), for coloring. Its markup is read here, never put in a page.
export function tajweedWords(marked) {
  const words = [[]];
  const add = (text, cls) => {
    text.split(/( +)/).forEach((part) => {
      if (!part) return;
      if (part[0] === " ") {
        if (words[words.length - 1].length) words.push([]);
      } else words[words.length - 1].push([part, cls]);
    });
  };
  const src = String(marked || "").replace(/<span class=end>.*?<\/span>/g, "");
  const tag = /<tajweed class=([a-z_]+)>(.*?)<\/tajweed>/g;
  let at = 0;
  for (let m; (m = tag.exec(src)); at = tag.lastIndex) {
    add(src.slice(at, m.index).replace(/<[^>]*>/g, ""), "");
    add(m[2].replace(/<[^>]*>/g, ""), m[1]);
  }
  add(src.slice(at).replace(/<[^>]*>/g, ""), "");
  return words.filter((w) => w.length);
}
export const surahTajweed = (chapter) =>
  keptOrFetched("hfTajweed", chapter, () => fromApi(`verses/uthmani_tajweed?chapter_number=${chapter}`, "verses", (v) => tajweedWords(v.text_uthmani_tajweed)));

// { ayah: text } of the translation, without its footnote marks.
const plain = (html) =>
  String(html || "")
    .replace(/<sup[^>]*>.*?<\/sup>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
export const surahTranslation = (chapter) =>
  keptOrFetched("hfTranslation", chapter, () => fromApi(`translations/${TRANSLATION.id}?chapter_number=${chapter}&fields=verse_key`, "translations", (v) => plain(v.text)));

export const inCooldown = (s, now = Date.now()) => s.sessionEnd > now;
export const onBreak = (s, now = Date.now()) => s.breakUntil > now;
// Blocking settings can't be changed while a sprint or cool-down is running.
export const isLocked = (s, now = Date.now()) => !!s.sprint || inCooldown(s, now);

export const surahName = (n) => (CHAPTERS[n - 1] ? CHAPTERS[n - 1][0] : `Surah ${n}`);
export const surahTotal = (n) => (CHAPTERS[n - 1] ? CHAPTERS[n - 1][1] : 0);

// With "While quran.com is open" on, finishing a sprint earns 5 minutes of break per ayah,
// between 5 and 30 minutes. Without it there is nothing to take a break from.
export const breakMinutes = (ayahs) => Math.max(5, Math.min(30, ayahs * 5));

export function dayString(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function yesterdayString(d = new Date()) {
  return dayString(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1));
}

// A streak only counts if you finished a sprint today or yesterday.
export function currentStreak(stats) {
  if (!stats) return 0;
  return stats.lastDay === dayString() || stats.lastDay === yesterdayString() ? stats.streak || 0 : 0;
}

// Paint an extension page in quran.com's colors (or the system's light/dark if unknown).
export function applyTheme(theme, el = document.documentElement) {
  const dark = theme ? !!theme.dark : matchMedia("(prefers-color-scheme: dark)").matches;
  const paper = theme ? theme.paper : dark ? [31, 33, 37] : [255, 255, 255];
  const ink = theme ? theme.ink : dark ? [231, 233, 234] : [0, 22, 61];
  const st = el.style;
  st.setProperty("--paper", paper.join(", "));
  st.setProperty("--ink", ink.join(", "));
  st.setProperty("--green", dark ? "60, 207, 145" : "23, 135, 90");
  st.setProperty("--red", dark ? "255, 118, 110" : "196, 43, 28");
  // Shadows under glass: warm on sepia, the ink's own hue on white, black in the dark.
  st.setProperty("--shade", dark ? "0, 0, 0" : paper[0] - paper[2] > 15 ? "70, 45, 10" : ink.join(", "));
  st.setProperty("color-scheme", dark ? "dark" : "light");
  el.classList.toggle("dark", dark);
}

// The mark: a ring with its last piece dropping into place.
export const MARK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="37.96 9.16" transform="rotate(-10 12 12)"/><circle cx="17.3" cy="6.7" r="1.7" fill="currentColor"/></svg>';

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// "https://www.YouTube.com/watch?v=1" -> "youtube.com". Returns "" if invalid.
export function normalizeDomain(input) {
  let d = String(input || "").trim().toLowerCase();
  if (!d) return "";
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.split(/[/?#]/)[0];
  d = d.replace(/^.*@/, "").replace(/:\d+$/, "");
  d = d.replace(/^\*\./, "").replace(/^www\./, "").replace(/\.$/, "");
  if (!/^([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(d)) return "";
  return d;
}

export function parseDomainList(text) {
  const out = [];
  for (const line of String(text || "").split(/[\s,]+/)) {
    const d = normalizeDomain(line);
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}

export function hostMatches(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

export function isQuranHost(host) {
  return hostMatches(host, QURAN_DOMAIN);
}

// Would this URL be blocked under these settings (assuming focus is on)?
export function isBlockedUrl(url, settings) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (isQuranHost(host) || host === BRIDGE_HOST) return false;
  if (settings.strict) {
    return !settings.allowlist.some((d) => hostMatches(host, d));
  }
  return settings.blocklist.some((d) => hostMatches(host, d));
}

export function formatRemaining(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// ---------- Glass beads (blocked page and popup) ----------

export const CHECK_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

// A row of `n` beads starting at ayah `from`, the first `done` of them memorized, on a
// track that fills with green halfway to the bead you're on.
export function beadRowHtml(from, n, done) {
  let beads = "";
  for (let i = 0; i < n; i++) {
    const state = i < done ? "done" : i === done ? "now" : "todo";
    beads += `<span class="bead ${state}" style="animation-delay:${80 + Math.round((i * 320) / n)}ms">${state === "done" ? CHECK_SVG : `<b>${from + i}</b>`}</span>`;
  }
  const fill = done <= 0 ? 0 : done >= n ? 1 : (0.24 + done + (done - 0.5) * 0.29) / (1.29 * n + 0.19);
  return `<div class="track"><i class="fill" style="width:${(fill * 100).toFixed(2)}%"></i></div><div class="beads">${beads}</div>`;
}

// One bead that slides along the track (its place is the --f custom property, 0 to 1).
export const beadSliderHtml = (inner, cls = "now") => `<div class="track"><i class="fill"></i></div><span class="bead thumb ${cls}">${inner}</span>`;

// How a bead bends what is under it (see glass.js).
export const BEAD_LENS = { bezel: (d) => d * 0.35, strength: (d) => d * 0.15, magnify: 0.2, post: "saturate(1.05)" };

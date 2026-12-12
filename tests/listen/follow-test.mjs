// Tests of the follower (hifz-focus/listen/follow.js) in Node.
// Needs tests/listen/fixtures (node tests/listen/record.mjs ...): the expected sounds of every
// ayah and the model's rows for its sample clips, read through the SDK.
// Usage: node tests/listen/follow-test.mjs
import fs from "fs";
import path from "path";
import vm from "vm";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
vm.runInThisContext(fs.readFileSync(path.join(here, "../../hifz-focus/listen/follow.js"), "utf8"));
const { buildText, Locator, Follower } = globalThis.HFFollow;
const ref = JSON.parse(fs.readFileSync(path.join(here, "fixtures/reference.json"), "utf8"));
const clips = JSON.parse(fs.readFileSync(path.join(here, "fixtures/clips.json"), "utf8")).clips;
const text = buildText(ref.ayahs, ref.tokens);
const C = text.classes;

let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};
const key = (p) => (p && p.visible ? `${p.surah}:${p.ayah}` : "-");

// ---- rows ----
function clipRows(name) {
  const clip = clips.find((c) => c.name === name);
  const rows = [];
  for (const ch of clip.chunks) {
    const buf = Buffer.from(ch.values, "base64");
    const f = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
    for (let i = 0; i < ch.frames; i++) rows.push({ row: f.slice(i * C, (i + 1) * C), speech: !!ch.speech });
  }
  return rows;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// A row where one token has probability p and the rest share what is left.
function rowOf(token, p) {
  const row = new Float32Array(C).fill(Math.log((1 - p) / (C - 1)));
  row[token] = Math.log(p);
  return row;
}
const quiet = (n, speech = false) => Array.from({ length: n }, () => ({ row: rowOf(text.blank, 0.97), speech }));
// A stream of sounds as the model writes them: each sound once, then blanks while it is held.
function sounds(tokens, rand, { errors = 0, clear = 0.85 } = {}) {
  const rows = [];
  for (let token of tokens) {
    const r = rand();
    if (r < errors / 3) continue; // a sound not heard
    if (r < (2 * errors) / 3) token = 2 + Math.floor(rand() * 35); // heard as another
    else if (r < errors) rows.push({ row: rowOf(2 + Math.floor(rand() * 35), clear), speech: true }); // an extra sound
    rows.push({ row: rowOf(token, clear), speech: true });
    const held = 1 + Math.floor(rand() * 3);
    for (let k = 0; k < held; k++) rows.push({ row: rowOf(text.blank, 0.9), speech: true });
  }
  return rows;
}
const unitsOf = (s, a) => {
  const i = text.index(s, a);
  return Array.from(text.units.subarray(text.first[i], text.first[i + 1]));
};
// Ayahs recited one after another with a breath between them.
function recite(list, rand, opts) {
  let rows = [];
  for (const [s, a] of list) rows = rows.concat(sounds(unitsOf(s, a), rand, opts), quiet(12 + Math.floor(rand() * 10)));
  return rows;
}
const span = (s, from, to) => Array.from({ length: to - from + 1 }, (_, k) => [s, from + k]);

function run(rows, options = {}) {
  const shown = [];
  const f = new Follower(text, { ...options, onPlace: (e) => shown.push({ ...e, row: n }) });
  let n = 0;
  const t0 = performance.now();
  for (const r of rows) {
    f.step(r.row, 0, n * 40, r.speech);
    n++;
  }
  return { shown, follower: f, msPerRow: (performance.now() - t0) / rows.length };
}
// The ayahs shown, in order, without repeats.
const ayahsShown = (shown) => shown.filter((e) => e.visible).map(key).filter((k, i, all) => k !== all[i - 1]);

// ---- 1. the text ----
check("the text has every ayah", text.count === 6236 && text.index(114, 6) === 6235, `${text.count} ayahs, ${text.units.length} sounds, ${text.wordFirst[text.count]} words`);
const i112 = text.index(112, 1);
check("112:1 has 4 words", text.wordFirst[i112 + 1] - text.wordFirst[i112] === 4);

// ---- 2. the locator on the model's own rows ----
function locate(rows, min = 12) {
  const loc = new Locator(text);
  let found = null, at = -1, n = 0;
  for (const r of rows) {
    loc.hear(r.row, 0, n * 40);
    const f = loc.find(min);
    if (f && !found) {
      found = f;
      at = n;
    }
    n++;
  }
  return { found, at, top: loc.top, rival: loc.rival, best: loc.best };
}
{
  // One short ayah is not enough to name a place: "qul huwa ..." opens other ayahs too. The
  // best place is the right one, and it is named once the next ayah is heard (below).
  const r = locate(clipRows("Husary_112001"));
  check("real clip of 112:1: the best place is 112:1, not yet named from one short ayah", r.best >= 0 && text.surah[text.ayahOf[r.best]] === 112 && text.ayah[text.ayahOf[r.best]] === 1 && !r.found, `score ${r.top}, next best ${r.rival}`);
  // The basmalah alone fits 1:1 and the end of 27:30 alike: no place.
  const b = locate(clipRows("Husary_001001"));
  check("real clip of the basmalah: no place named", !b.found && b.top >= 18, `score ${b.top}, next best ${b.rival}`);
}

// ---- 3. following a recitation found anywhere ----
{
  const rand = rng(1);
  const rows = recite(span(2, 255, 257), rand);
  const r = run(rows);
  const first = r.shown.find((e) => e.visible);
  check("2:255-257 from nowhere: shown, in order", ayahsShown(r.shown).join(" ") === "2:255 2:256 2:257", ayahsShown(r.shown).join(" "));
  check("first shown within 8 s", first && first.row * 0.04 <= 8, first ? `${(first.row * 0.04).toFixed(1)} s, at word ${first.word + 1}` : "never");
  const words = r.shown.filter((e) => e.visible && e.surah === 2 && e.ayah === 255).map((e) => e.word);
  const i255 = text.index(2, 255);
  const n255 = text.wordFirst[i255 + 1] - text.wordFirst[i255];
  check("words of 2:255 light one after another to the last", words.every((w, k) => k === 0 || w > words[k - 1]) && words[words.length - 1] === n255 - 1 && words.length >= n255 - 12, `${words.length} of ${n255} words shown, last ${words[words.length - 1] + 1}`);
  check("hidden after the recitation stops", (() => { const more = run(rows.concat(quiet(200))); return more.shown[more.shown.length - 1].visible === false; })());
  console.log(`      (${r.msPerRow.toFixed(3)} ms a row on average, ${r.follower.moves} place found)`);
}
{
  const rand = rng(2);
  const r = run(recite(span(36, 1, 12), rand, { errors: 0.12 }));
  const got = ayahsShown(r.shown);
  check("36:1-12 with 12% of sounds wrong: every ayah from the 3rd on, in order", got.slice(-10).join(" ") === span(36, 3, 12).map(([s, a]) => `${s}:${a}`).join(" ") && got.every((k) => k.startsWith("36:")), got.join(" "));
}
{
  const rand = rng(3);
  const rows = recite(span(18, 1, 5), rand).concat(quiet(60), recite(span(67, 1, 4), rand));
  const got = ayahsShown(run(rows).shown);
  check("a jump from 18:5 to 67:1 is followed", got.join(" ").includes("18:5 67:1") || got.join(" ").includes("18:5 67:2"), got.join(" "));
  check("nothing but those two surahs is shown", got.every((k) => k.startsWith("18:") || k.startsWith("67:")));
}
{
  const rand = rng(4);
  const rows = recite([[55, 10], [55, 11], [55, 12], [55, 13], [55, 12], [55, 13], [55, 14], [55, 15]], rand);
  const got = ayahsShown(run(rows, { near: [55, 1] }).shown);
  // (The first sounds of going back can pass for the next ayah's for a moment.)
  check("an ayah recited again is followed back and on", /55:13 (55:14 )?55:12 55:13 55:14 55:15$/.test(got.join(" ")), got.join(" "));
}
{
  // A long stretch: the tracker's text has to move on with the recitation.
  const rand = rng(5);
  const r = run(recite(span(26, 1, 120), rand));
  const got = ayahsShown(r.shown);
  const seen = new Set(got);
  const missed = span(26, 3, 120).filter(([s, a]) => !seen.has(`${s}:${a}`));
  check("26:1-120 (over 600 words): followed to the end", got[got.length - 1] === "26:120" && missed.length <= 2 && got.every((k) => k.startsWith("26:")), `last ${got[got.length - 1]}, ${missed.length} ayahs never shown${missed.length ? " (" + missed.slice(0, 6).map((m) => m[1]).join(",") + ")" : ""}`);
  const gaps = r.shown.filter((e) => !e.visible).length;
  console.log(`      (${gaps} times hidden on the way, ${r.msPerRow.toFixed(3)} ms a row)`);
}
{
  // The model's own rows for 112:1, then the rest of the surah.
  const rand = rng(6);
  const rows = clipRows("Husary_112001").concat(quiet(10), recite(span(112, 2, 4), rand));
  const got = ayahsShown(run(rows, { near: [112, 1] }).shown);
  check("real 112:1 then 112:2-4, with the page on surah 112: all four shown", got.join(" ") === "112:1 112:2 112:3 112:4", got.join(" "));
  const far = ayahsShown(run(rows).shown);
  check("the same from a video (no page): the surah is shown", far.length > 0 && far.every((k) => k.startsWith("112:")), far.join(" "));
}

{
  // What is said before a surah, then the surah: only the surah shows.
  const rand = rng(10);
  const id = new Map(text.names.map((n, i) => [n, i]));
  const istiadha = "ء a ع uu ذ u ب i ل aa ه i م i ن a ش a ي ط aa ن i ر a ج ii م".split(" ").map((t) => id.get(t));
  const rows = sounds(istiadha, rand).concat(quiet(15), sounds(unitsOf(1, 1), rand), quiet(15), recite(span(67, 1, 6), rand));
  const got = ayahsShown(run(rows).shown);
  check("isti'adha and basmalah, then 67:1-6: the surah is shown, nothing else", got.length >= 4 && got.every((k) => k.startsWith("67:")) && got[got.length - 1] === "67:6", got.join(" "));
  const page = ayahsShown(run(rows, { near: [67, 1] }).shown);
  check("the same with the page on surah 67: from its first ayah", page.join(" ") === span(67, 1, 6).map(([s, a]) => `${s}:${a}`).join(" "), page.join(" "));
}
{
  const rand = rng(11);
  const got = ayahsShown(run(recite(span(1, 1, 7), rand)).shown);
  check("Al-Fatiha: followed to its end", got[got.length - 1] === "1:7" && got.every((k) => k.startsWith("1:")) && got.length >= 5, got.join(" "));
}
{
  // The planted clip (a wrong word in 112:1): the place is still followed; nothing is judged.
  const rand = rng(12);
  const rows = clipRows("Husary_112001_vsub2").concat(quiet(10), recite(span(112, 2, 4), rand));
  const got = ayahsShown(run(rows, { near: [112, 1] }).shown);
  check("real 112:1 with a wrong word, then 112:2-4: the surah is followed", got.every((k) => k.startsWith("112:")) && got[got.length - 1] === "112:4", got.join(" "));
}

{
  // On a page: the ayah it is on is expected from the first sound, so one short ayah is enough.
  const r = run(clipRows("Husary_112001").concat(quiet(120)), { near: [112, 1], start: [112, 1] });
  const words = r.shown.filter((e) => e.visible).map((e) => `${e.surah}:${e.ayah}.${e.word + 1}`);
  check("real 112:1 with the page on 112:1: its words show, to the last", words.length >= 2 && words.every((w) => w.startsWith("112:1.")) && words[words.length - 1] === "112:1.4", words.join(" "));
  const wrong = run(clipRows("Husary_112001").concat(quiet(120)), { near: [36, 1], start: [36, 1] });
  check("the same clip with the page on 36:1: nothing of surah 36 shows", wrong.shown.every((e) => !e.visible || e.surah !== 36), ayahsShown(wrong.shown).join(" ") || "nothing");
  const rand = rng(13);
  const moved = ayahsShown(run(recite(span(67, 1, 5), rand), { near: [36, 1], start: [36, 1] }).shown);
  check("page on 36:1, recitation is 67:1-5: surah 67 is found and followed", moved.length >= 3 && moved.every((k) => k.startsWith("67:")) && moved[moved.length - 1] === "67:5", moved.join(" "));
  const basmalah = run(clipRows("Husary_001001").concat(quiet(20), recite(span(67, 1, 3), rng(14))), { near: [67, 1], start: [67, 1] });
  check("page on 67:1, a real basmalah then 67:1-3: followed from the first ayah", ayahsShown(basmalah.shown).join(" ") === "67:1 67:2 67:3", ayahsShown(basmalah.shown).join(" "));
  // An ayah of a few sounds (36:1) is too short to show by itself: it shows from the next one.
  const short = ayahsShown(run(recite(span(36, 1, 3), rng(15)), { near: [36, 1], start: [36, 1] }).shown);
  check("page on 36:1, 36:1-3: followed, from 36:2 at the latest", short.every((k) => k.startsWith("36:")) && short.slice(-2).join(" ") === "36:2 36:3", short.join(" "));
}

// ---- 4. what is not Qur'an shows nothing ----
{
  const rand = rng(7);
  const noise = Array.from({ length: 2500 }, () => 2 + Math.floor(rand() * 35));
  const r = run(sounds(noise, rand));
  check("random sounds for 5 minutes: nothing shown", r.shown.length === 0, `${r.shown.length} shown, ${(r.msPerRow).toFixed(3)} ms a row, best score ${r.follower.locator.top}`);
}
{
  // The Qur'an's own sounds, word by word, in a shuffled order of words from all over it.
  const rand = rng(8);
  let tokens = [];
  for (let k = 0; k < 500; k++) {
    const a = Math.floor(rand() * text.count);
    const u = unitsOf(text.surah[a], text.ayah[a]);
    const start = Math.floor(rand() * Math.max(1, u.length - 6));
    tokens = tokens.concat(u.slice(start, start + 3 + Math.floor(rand() * 4)));
  }
  const r = run(sounds(tokens, rand));
  check("scraps of 3 to 6 sounds from all over the Qur'an: nothing shown", r.shown.length === 0, `${r.shown.length} shown, best score ${r.follower.locator.top}`);
}
{
  const r = run(quiet(3000));
  check("silence: nothing shown", r.shown.length === 0);
}
{
  // A quoted ayah inside other speech is Qur'an, and may show; the talk around it must not.
  const rand = rng(9);
  const talk = () => sounds(Array.from({ length: 400 }, () => 2 + Math.floor(rand() * 35)), rand);
  const rows = talk().concat(recite([[2, 255]], rand), talk());
  const r = run(rows);
  const got = ayahsShown(r.shown);
  check("an ayah quoted inside other speech: only that ayah, then hidden", got.join(" ") === "2:255" && r.shown[r.shown.length - 1].visible === false, got.join(" ") || "nothing");
}

console.log(failures ? `${failures} FAILED` : "ALL PASSED");
process.exit(failures ? 1 : 0);

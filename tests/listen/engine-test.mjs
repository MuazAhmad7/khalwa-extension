// The gate of the feedback engine (hifz-focus/listen/engine.js): Quran Lab's engine vectors.
// https://sdk.quranlab.ai/docs/engine, "Prove it: the vectors", the unit test.
//
// For every vector file in tests/listen/fixtures/engine-vectors (index.json lists them, each checked
// against its SHA-256), for every case that has heads, its own or through `heads_from`: the file's
// calibration with the case's `calibration_changes` set in a copy, the case's `input` and `opt_in`,
// the engine, and then every number within the file's tolerance and every flag exactly, at every set
// the case carries. A failure is a fault in the engine, never in the vectors: the tolerance is the
// file's and is never loosened here. The vector files are data: nothing in them is executed.
//
// To fetch the fixtures again:
//   curl -sS -o tests/listen/fixtures/engine-vectors/index.json https://sdk.quranlab.ai/engine-vectors/index.json
//   and each file of the index as tests/listen/fixtures/engine-vectors/<calibration sha256>.json
//
// Usage: node tests/listen/engine-test.mjs          (add --quiet to print only failures and totals)
import fs from "fs";
import path from "path";
import vm from "vm";
import crypto from "crypto";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
vm.runInThisContext(fs.readFileSync(path.join(here, "../../hifz-focus/listen/engine.js"), "utf8"));
const { compute, flagsAt, run, ctcLogLikelihood, prepareHeads, showsAt } = globalThis.HFEngine;

const quiet = process.argv.includes("--quiet");
const dir = path.join(here, "fixtures/engine-vectors");
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

// The names of the tokens, for the labels ("sub0:م"). From the project's reference fixture when it
// is there; without it the labels are compared up to the colon, and `alternative` carries the token.
let tokenNames = null;
try {
  tokenNames = JSON.parse(fs.readFileSync(path.join(here, "fixtures/reference.json"), "utf8")).tokens.names;
} catch (e) {
  tokenNames = null;
}

let failed = 0;
let passed = 0;
let skipped = 0;
let ownPassed = 0;
let ownCalibration = null; // a calibration with a word block, for the checks of our own below

function decodeHeads(heads) {
  const out = {};
  for (const [name, h] of Object.entries(heads)) {
    const buf = Buffer.from(h.float32le_base64, "base64");
    const values = new Float32Array(buf.length / 4);
    for (let k = 0; k < values.length; k++) values[k] = buf.readFloatLE(k * 4);
    out[name] = { frames: h.frames, classes: h.classes, values };
  }
  return out;
}

// A copy of the calibration with the case's changes: each key is a path of keys joined by dots.
function calibrationFor(text, changes) {
  const cal = JSON.parse(text);
  for (const [keys, value] of Object.entries(changes || {})) {
    const parts = keys.split(".");
    let at = cal;
    for (const part of parts.slice(0, -1)) {
      if (at[part] === null || typeof at[part] !== "object") at[part] = {};
      at = at[part];
    }
    at[parts[parts.length - 1]] = value;
  }
  return cal;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (x) => (x === undefined ? "undefined" : JSON.stringify(x));

// The first mismatch of one case, or null. `tol` is the file's tolerance, as published.
function compare(c, file, cal, result, sets) {
  const tol = file.tolerance;
  const miss = (field, got, expected) => ({ field, got: show(got), expected: show(expected) });
  const near = (got, expected, by) => {
    if (expected === null || got === null || got === undefined) return got === expected;
    return typeof got === "number" && !Number.isNaN(got) && Math.abs(got - expected) <= by;
  };
  const exactSpans = tol.spans === 0;

  if (!result) return miss("result", result, "a result");
  if (!same(result.path, c.path)) return miss("path", result.path, c.path);
  if (!same(result.path_word, c.path_word)) return miss("path_word", result.path_word, c.path_word);

  // the sites: steps 4 to 9
  if (!result.sites) return miss("sites", result.sites, `${c.sites.length} sites`);
  if (result.sites.length !== c.sites.length) return miss("sites.length", result.sites.length, c.sites.length);
  for (let k = 0; k < c.sites.length; k++) {
    const e = c.sites[k];
    const g = result.sites[k];
    const at = `sites[${k}](i=${e.i})`;
    if (g.i !== e.i) return miss(`${at}.i`, g.i, e.i);
    if (!same(g.window, e.window)) return miss(`${at}.window`, g.window, e.window);
    if (g.word !== e.word) return miss(`${at}.word`, g.word, e.word);
    if (!same(Object.keys(g.classes).sort(), Object.keys(e.classes).sort())) {
      return miss(`${at}.classes`, Object.keys(g.classes), Object.keys(e.classes));
    }
    for (const [cls, ev] of Object.entries(e.classes)) {
      const gv = g.classes[cls];
      if (!same(gv.alternative, ev.alternative)) return miss(`${at}.${cls}.alternative`, gv.alternative, ev.alternative);
      const label = tokenNames ? gv.label : gv.label.split(":")[0];
      const expectedLabel = tokenNames ? ev.label : ev.label.split(":")[0];
      if (label !== expectedLabel) return miss(`${at}.${cls}.label`, gv.label, ev.label);
      for (const key of ["llr_log_probs", "llr_inter1", "fused"]) {
        if (!near(gv[key], ev[key], tol.llr)) return miss(`${at}.${cls}.${key}`, gv[key], ev[key]);
      }
    }
    for (const set of file.presets.sites) {
      if (!(set in e.flagged)) continue;
      const gf = sets[set].sites[k];
      if (!same(gf.classes, e.flagged[set].classes)) return miss(`${at}.flagged.${set}.classes`, gf.classes, e.flagged[set].classes);
      if (gf.site_class !== e.flagged[set].site_class) return miss(`${at}.flagged.${set}.site_class`, gf.site_class, e.flagged[set].site_class);
    }
  }
  for (const set of Object.keys(c.must_flag || {})) {
    if (!same(sets[set].must_flag, c.must_flag[set])) return miss(`must_flag.${set}`, sets[set].must_flag, c.must_flag[set]);
  }

  // the per-word readout: step 14
  if (c.words) {
    if (!result.words) return miss("words", result.words, `${c.words.length} words`);
    if (result.words.length !== c.words.length) return miss("words.length", result.words.length, c.words.length);
    for (let k = 0; k < c.words.length; k++) {
      const e = c.words[k];
      const g = result.words[k];
      const at = `words[${k}]`;
      if (g.word !== e.word) return miss(`${at}.word`, g.word, e.word);
      if (!near(g.fused, e.fused, tol.llr)) return miss(`${at}.fused`, g.fused, e.fused);
      const label = tokenNames ? g.label : g.label.split(":")[0];
      const expectedLabel = tokenNames ? e.label : e.label.split(":")[0];
      if (label !== expectedLabel) return miss(`${at}.label`, g.label, e.label);
      if (g.class !== e.class) return miss(`${at}.class`, g.class, e.class);
      for (const set of file.presets.word) {
        if (!(set in e.flagged)) continue;
        const gf = sets[set].words ? sets[set].words[k].flagged : undefined;
        if (gf !== e.flagged[set]) return miss(`${at}.flagged.${set}`, gf, e.flagged[set]);
      }
    }
  } else if (result.words !== null) {
    return miss("words", "a readout", "none (the context has no word block)");
  }

  // the spans: step 10, exactly
  if (!exactSpans) return miss("tolerance.spans", tol.spans, 0);
  if (!same(result.spans, c.spans)) {
    const k = (c.spans || []).findIndex((s, n) => !result.spans || !same(result.spans[n], s));
    return miss(`spans[${k}]`, result.spans ? result.spans[k] : null, c.spans[k]);
  }

  // lengthening: step 11
  const em = c.madd;
  const gm = result.madd;
  if (!near(gm.short_vowel_median_frames, em.short_vowel_median_frames, tol.ratio)) {
    return miss("madd.short_vowel_median_frames", gm.short_vowel_median_frames, em.short_vowel_median_frames);
  }
  if (gm.items.length !== em.items.length) return miss("madd.items.length", gm.items.length, em.items.length);
  for (let k = 0; k < em.items.length; k++) {
    const e = em.items[k];
    const g = gm.items[k];
    const at = `madd.items[${k}](i=${e.i})`;
    if (g.i !== e.i) return miss(`${at}.i`, g.i, e.i);
    if (g.class !== e.class) return miss(`${at}.class`, g.class, e.class);
    if (!same(g.scoring, e.scoring)) return miss(`${at}.scoring`, g.scoring, e.scoring);
    if (g.aared_at_stop !== e.aared_at_stop) return miss(`${at}.aared_at_stop`, g.aared_at_stop, e.aared_at_stop);
    if (!near(g.ratio, e.ratio, tol.ratio)) return miss(`${at}.ratio`, g.ratio, e.ratio);
    for (const set of file.presets.lengthening) {
      if (set in e.count && sets[set].madd[k].count !== e.count[set]) return miss(`${at}.count.${set}`, sets[set].madd[k].count, e.count[set]);
      if (set in e.flagged && sets[set].madd[k].flagged !== e.flagged[set]) return miss(`${at}.flagged.${set}`, sets[set].madd[k].flagged, e.flagged[set]);
    }
  }

  // qalqalah and gemination: steps 12 and 13
  for (const [name, key] of [["qalqalah", "p_burst"], ["gemination", "p_held"]]) {
    const ex = c[name];
    const got = result[name];
    if (got.length !== ex.length) return miss(`${name}.length`, got.length, ex.length);
    for (let k = 0; k < ex.length; k++) {
      const at = `${name}[${k}](i=${ex[k].i})`;
      if (got[k].i !== ex[k].i) return miss(`${at}.i`, got[k].i, ex[k].i);
      if (!near(got[k][key], ex[k][key], tol.probability)) return miss(`${at}.${key}`, got[k][key], ex[k][key]);
      for (const set of file.presets.lengthening) {
        if (set in ex[k].flagged && sets[set][name][k].flagged !== ex[k].flagged[set]) {
          return miss(`${at}.flagged.${set}`, sets[set][name][k].flagged, ex[k].flagged[set]);
        }
      }
    }
  }
  return null;
}

// What a screen would show at one set, by the vectors: every flag as "kind unit class".
function expectedFlags(c, set, wordSet) {
  const out = [];
  if (c.must_flag && c.must_flag[set]) for (const [i, cls] of c.must_flag[set]) out.push(`site ${i} ${cls}`);
  for (const m of c.madd.items) if (m.flagged[set]) out.push(`madd ${m.i} ${m.class}`);
  for (const q of c.qalqalah) if (q.flagged[set]) out.push(`qalqalah ${q.i} qalqalah`);
  for (const g of c.gemination) if (g.flagged[set]) out.push(`gemination ${g.i} gemination`);
  if (c.words) {
    for (const w of c.words) if (w.flagged[wordSet]) out.push(`word ${c.path_word.indexOf(w.word)} ${w.class}`);
  }
  return out.sort();
}

// The fast splice against a plain full forward: every alternative the result kept, on both heads.
function spliceCheck(heads, result) {
  const { A, B } = prepareHeads(heads);
  const P = result.path;
  const llA = ctcLogLikelihood(A.values, A.frames, A.classes, P);
  const llB = ctcLogLikelihood(B.values, B.frames, B.classes, P);
  let checked = 0;
  let worst = 0;
  const one = (start, window, kept) => {
    const S = P.slice(0, start).concat(kept.alternative, P.slice(start + window.length));
    const a = ctcLogLikelihood(A.values, A.frames, A.classes, S) - llA;
    const b = ctcLogLikelihood(B.values, B.frames, B.classes, S) - llB;
    for (const [got, full] of [[kept.raw_log_probs, a], [kept.raw_inter1, b]]) {
      const d = got === full ? 0 : Math.abs(got - full);
      if (!(d <= worst)) worst = d;
      checked++;
    }
  };
  for (const site of result.sites) for (const kept of Object.values(site.classes)) one(site.i, site.window, kept);
  return { checked, worst };
}

// ---- the vector files ----
const index = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
const started = Date.now();
const perFile = [];
let longest = null;

for (const entry of index.files) {
  const name = `${entry.calibration_sha256}.json`;
  const bytes = fs.readFileSync(path.join(dir, name));
  const tally = { version: entry.version, passed: 0, failed: 0, skipped: 0, ms: [] };
  perFile.push(tally);
  console.log(`\n== ${entry.model_id} ${entry.version}  ${name}`);
  if (sha256(bytes) !== entry.sha256 || bytes.length !== entry.bytes) {
    console.log(`FAIL  the file does not match the index (sha256 ${sha256(bytes)}, ${bytes.length} bytes)`);
    failed++;
    tally.failed++;
    continue;
  }
  const file = JSON.parse(bytes.toString("utf8"));
  if (!ownCalibration) {
    const cal = JSON.parse(file.calibration);
    if (cal.contexts[cal.default_context].word) ownCalibration = { text: file.calibration, context: cal.default_context };
  }
  if (sha256(Buffer.from(file.calibration, "utf8")) !== entry.calibration_sha256) {
    console.log(`FAIL  the file's calibration is not ${entry.calibration_sha256}`);
    failed++;
    tally.failed++;
    continue;
  }
  console.log(`      sha256 ok, tolerance llr ${file.tolerance.llr}, probability ${file.tolerance.probability}, ratio ${file.tolerance.ratio}, spans ${file.tolerance.spans}`);

  const byId = new Map(file.cases.map((c) => [c.id, c]));
  const decoded = new Map();
  const headsOf = (c) => {
    const source = c.heads ? c : c.heads_from != null ? byId.get(c.heads_from) : null;
    if (!source || !source.heads) return null;
    if (!decoded.has(source.id)) decoded.set(source.id, decodeHeads(source.heads));
    return decoded.get(source.id);
  };
  const allSets = [...new Set([...file.presets.sites, ...file.presets.lengthening, ...file.presets.word])];

  file.cases.forEach((c, n) => {
    const heads = headsOf(c);
    const tag = `[${n}] ${c.clip} ${c.kind} ${c.id}`;
    if (!heads) {
      skipped++;
      tally.skipped++;
      if (!quiet) console.log(`skip  ${tag}  (live check only)`);
      return;
    }
    const cal = calibrationFor(file.calibration, c.calibration_changes);
    const input = {
      heads, calibration: cal, context: c.context, units: c.input.units, words: c.input.words,
      lengthening: c.input.lengthening, geminate: c.input.geminate, tokens: tokenNames,
    };
    const t0 = performance.now();
    const result = compute(input);
    const ms = performance.now() - t0;
    tally.ms.push(ms);
    const sets = {};
    for (const set of allSets) sets[set] = flagsAt(result, cal, c.context, set, c.opt_in);

    let bad = compare(c, file, cal, result, sets);

    // run(): the same numbers through the one entry, and the list a screen shows at each set
    if (!bad) {
      for (const set of file.presets.sites) {
        const wordSet = file.presets.word.includes(set) ? set : file.presets.word[0];
        const viaRun = run({ ...input, set, wordSet, optIn: c.opt_in });
        const got = viaRun.flags.map((f) => `${f.kind} ${f.i} ${f.class}`).sort();
        const lengthSet = file.presets.lengthening.includes(set);
        // lengthening, qalqalah and gemination are carried at their own sets only
        const expected = expectedFlags(c, set, wordSet).filter((f) => lengthSet || f.startsWith("site") || f.startsWith("word"));
        const kept = got.filter((f) => lengthSet || f.startsWith("site") || f.startsWith("word"));
        if (!same(kept, expected)) { bad = { field: `run.flags at ${set}`, got: show(kept), expected: show(expected) }; break; }
        if (!same(viaRun.must_flag[set], c.must_flag[set])) { bad = { field: `run.must_flag.${set}`, got: show(viaRun.must_flag[set]), expected: show(c.must_flag[set]) }; break; }
        const hidden = viaRun.flags.find((f) => f.status !== "validated" && !(c.opt_in || []).includes(f.kind === "site" ? f.class : f.kind === "madd" ? "madd" : f.kind));
        if (hidden) { bad = { field: `run.flags at ${set}`, got: `a ${hidden.kind} flag of status ${hidden.status}`, expected: "not shown" }; break; }
      }
    }
    // run() with every set: the result in the vectors' own shape
    if (!bad) {
      const r = run({ ...input, sets: allSets, optIn: c.opt_in });
      const pick = (flagged, names) => Object.fromEntries(names.filter((n) => n in flagged).map((n) => [n, flagged[n]]));
      const shape = (x, siteSets, lengthSets, wordSets) => ({
        sites: x.sites.map((v) => pick(v.flagged, siteSets)),
        must_flag: pick(x.must_flag, siteSets),
        words: x.words ? x.words.map((v) => pick(v.flagged, wordSets)) : null,
        madd: x.madd.items.map((v) => [pick(v.count, lengthSets), pick(v.flagged, lengthSets)]),
        qalqalah: x.qalqalah.map((v) => pick(v.flagged, lengthSets)),
        gemination: x.gemination.map((v) => pick(v.flagged, lengthSets)),
      });
      const got = shape(r, file.presets.sites, file.presets.lengthening, file.presets.word);
      const expected = shape({ ...c, words: c.words || null }, file.presets.sites, file.presets.lengthening, file.presets.word);
      for (const key of Object.keys(expected)) {
        if (!same(got[key], expected[key])) { bad = { field: `run(sets).${key}`, got: show(got[key]), expected: show(expected[key]) }; break; }
      }
    }
    // the words counted from the bars give what the vectors' `words` give
    if (!bad) {
      const { words, ...bare } = input;
      const again = compute(bare);
      if (!same(again.path_word, c.path_word)) bad = { field: "path_word from the bars", got: show(again.path_word), expected: show(c.path_word) };
      else if (!same(again.sites, result.sites)) bad = { field: "sites without input.words", got: "other numbers", expected: "the same numbers" };
    }
    // the fast splice against a full forward
    let splice = "";
    if (!bad) {
      const s = spliceCheck(heads, result);
      splice = `, splice ${s.checked} alternatives within ${s.worst.toExponential(1)}`;
      if (!(s.worst <= 1e-6)) bad = { field: "splice against the full forward", got: String(s.worst), expected: "<= 1e-6 nats" };
    }

    if (bad) {
      failed++;
      tally.failed++;
      console.log(`FAIL  ${tag}  field ${bad.field}: got ${bad.got}, expected ${bad.expected}`);
    } else {
      passed++;
      tally.passed++;
      if (!quiet) console.log(`PASS  ${tag}  (${c.path.length} units, ${heads.log_probs.frames} frames, ${ms.toFixed(1)} ms${splice})`);
    }
  });

  // The speed on a take the length of a long ayah: the first clip repeated (as the page measures it).
  if (!longest) {
    const c = file.cases.find((x) => x.heads);
    const heads = decodeHeads(c.heads);
    const times = 5;
    const tiled = {};
    for (const [key, h] of Object.entries(heads)) {
      const values = new Float32Array(h.values.length * times);
      for (let k = 0; k < times; k++) values.set(h.values, k * h.values.length);
      tiled[key] = { frames: h.frames * times, classes: h.classes, values };
    }
    let units = [];
    for (let k = 0; k < times; k++) units = units.concat(k ? [1] : [], c.input.units);
    const cal = JSON.parse(file.calibration);
    const t0 = performance.now();
    const result = compute({ heads: tiled, calibration: cal, context: c.context, units, lengthening: [], geminate: [] });
    const ms = performance.now() - t0;
    const s = spliceCheck(tiled, result);
    longest = { units: result.path.length, frames: tiled.log_probs.frames, ms, worst: s.worst, checked: s.checked, clip: c.clip, times };
  }
}


// ---- checks of our own: what the page states and the vectors' clips do not reach ----
// (single-unit words, ties, the stop of the last word, missing heads, the edges of each rule).
// Their thresholds are set here in a copy of a published calibration, the way the probes do it.
function own(name, fn) {
  let bad = null;
  try {
    bad = fn() || null;
  } catch (e) {
    bad = `threw ${e && e.stack ? e.stack.split("\n").slice(0, 2).join(" ") : e}`;
  }
  if (bad) {
    failed++;
    console.log(`FAIL  own: ${name}  ${bad}`);
  } else {
    ownPassed++;
    if (!quiet) console.log(`PASS  own: ${name}`);
  }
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
// A head of random log-probabilities (each row sums to one).
function randomHead(frames, classes, rand, sharp = 4) {
  const values = new Float32Array(frames * classes);
  for (let t = 0; t < frames; t++) {
    let sum = 0;
    const row = [];
    for (let k = 0; k < classes; k++) { row.push(Math.exp(sharp * rand())); sum += row[k]; }
    for (let k = 0; k < classes; k++) values[t * classes + k] = Math.log(row[k] / sum);
  }
  return { frames, classes, values };
}
// A head that says one token per frame, almost surely.
function sureHead(tokens, classes = 38, p = 0.999) {
  const values = new Float32Array(tokens.length * classes).fill(Math.log((1 - p) / (classes - 1)));
  tokens.forEach((token, t) => { values[t * classes + token] = Math.log(p); });
  return { frames: tokens.length, classes, values };
}
const flat = (frames, classes = 38) => ({ frames, classes, values: new Float32Array(frames * classes).fill(Math.log(1 / classes)) });
const equal = (got, expected) => (same(got, expected) ? null : `got ${show(got)}, expected ${show(expected)}`);

if (!ownCalibration) {
  failed++;
  console.log("FAIL  own: no vector file with a word block to take a calibration from");
} else {
  const context = ownCalibration.context;
  const base = () => JSON.parse(ownCalibration.text);
  const withChanges = (changes) => calibrationFor(ownCalibration.text, Object.fromEntries(Object.entries(changes).map(([k, v]) => [`contexts.${context}.${k}`, v])));

  own("step 2: the word bar folds into blank on inter1 only", () => {
    const row = new Float32Array(38).fill(Math.log(0.2 / 36));
    row[0] = Math.log(0.5);
    row[1] = Math.log(0.3);
    const head = { frames: 1, classes: 38, values: row };
    const { A, B } = prepareHeads({ log_probs: head, inter1_log_probs: head });
    if (Math.abs(B.values[0] - Math.log(0.8)) > 1e-7) return `blank of B is ${B.values[0]}, expected log 0.8`;
    if (B.values[1] !== -Infinity) return `the word bar of B is ${B.values[1]}, expected -Infinity`;
    if (A.values[0] !== row[0] || A.values[1] !== row[1]) return "A was changed";
    if (!(A.values instanceof Float64Array) || !(B.values instanceof Float64Array)) return "not double precision";
    return null;
  });

  own("step 3: every alternative of the fast splice equals the full forward (random heads, repeated units, few frames)", () => {
    const rand = rng(20261211);
    // repeated units, the ikhfa nasal, a one-unit word, a word that ends in a consonant
    const paths = [
      [5, 31, 5, 5, 34, 1, 30, 33, 22, 22, 1, 7, 1, 9, 31, 9, 31, 9],
      [22, 1, 22, 32, 22],
      [5],
      [31, 31, 1, 5, 31, 34, 25],
    ];
    let checked = 0;
    for (const units of paths) {
      const n = units.filter((u) => u !== 1).length;
      for (const frames of [n, n + 1, n + 3, 2 * n + 4, 40]) {
        const heads = { log_probs: randomHead(frames, 38, rand), inter1_log_probs: randomHead(frames, 38, rand, 2) };
        const r = compute({ heads, calibration: base(), context, units, debug: true });
        const { A, B } = prepareHeads(heads);
        const P = r.path;
        const llA = ctcLogLikelihood(A.values, A.frames, A.classes, P);
        const llB = ctcLogLikelihood(B.values, B.frames, B.classes, P);
        if (!(Object.is(r.ll.log_probs, llA) || Math.abs(r.ll.log_probs - llA) < 1e-9)) return `LL(A, P) ${r.ll.log_probs} against ${llA}`;
        for (const list of [r.sites, r.words]) {
          for (const item of list) {
            for (const alt of item.all) {
              const S = P.slice(0, item.i).concat(alt.alternative, P.slice(item.i + item.window.length));
              const pairs = [
                [alt.raw_log_probs, ctcLogLikelihood(A.values, A.frames, A.classes, S) - llA],
                [alt.raw_inter1, ctcLogLikelihood(B.values, B.frames, B.classes, S) - llB],
              ];
              for (const [got, full] of pairs) {
                const ok = Object.is(got, full) || (Number.isNaN(got) && Number.isNaN(full)) || Math.abs(got - full) <= 1e-9;
                if (!ok) return `path ${show(P)}, ${frames} frames, ${alt.label} at ${item.i}: splice ${got}, full forward ${full}`;
                checked++;
              }
            }
          }
        }
      }
    }
    return checked > 5000 ? null : `only ${checked} alternatives checked`;
  });

  own("steps 5 and 14: the order of the alternatives, and a one-unit word is never emptied", () => {
    const rand = rng(7);
    const heads = { log_probs: randomHead(30, 38, rand), inter1_log_probs: randomHead(30, 38, rand) };
    const r = compute({ heads, calibration: base(), context, units: [5, 31, 1, 6, 1, 30, 33], debug: true });
    const labels = (x) => x.all.map((a) => a.label);
    // the site [5, 31]: 28 substitutions of the consonant, its deletion, 5 of the vowel, its deletion
    const site = labels(r.sites[0]);
    const expected = [];
    for (let id = 2; id <= 30; id++) if (id !== 5) expected.push(`sub0:${id}`);
    expected.push("del0");
    for (let id = 31; id <= 36; id++) if (id !== 31) expected.push(`sub1:${id}`);
    expected.push("del1");
    if (!same(site, expected)) return `site [5, 31]: ${show(site)}`;
    // the site [6]: substitutions, the deletion (an empty window), then the six vowels inserted
    const lone = labels(r.sites[1]);
    if (lone[28] !== "del0" || !same(lone.slice(29), [31, 32, 33, 34, 35, 36].map((v) => `ins0:${v}`))) return `site [6]: ${show(lone.slice(26))}`;
    if (!same(r.sites[1].classes.cons_del.alternative, [])) return "the deletion of a lone consonant is not the empty window";
    if (r.sites.length !== 2) return `the ikhfa nasal started a site (${r.sites.length} sites)`;
    // the word [6]: the same without the deletion
    const word = labels(r.words[1]);
    if (word.includes("del0") || word.length !== 28 + 6) return `word [6]: ${show(word)}`;
    // the word [30, 33]: the nasal is substituted by 2 to 29, and deleted
    const nasal = r.words[2].all;
    if (nasal[0].label !== "sub0:2" || nasal[0].class !== "cons_sub" || nasal[28].label !== "del0" || nasal[28].class !== "cons_del") return `word [30, 33]: ${show(labels(r.words[2]).slice(0, 30))}`;
    return null;
  });

  own("step 6: the class of each alternative", () => {
    const rand = rng(8);
    const heads = { log_probs: randomHead(30, 38, rand), inter1_log_probs: randomHead(30, 38, rand) };
    const r = compute({ heads, calibration: base(), context, units: [5, 31, 6, 35, 7], debug: true });
    const cls = (site, label) => r.sites[site].all.find((a) => a.label === label).class;
    const got = [cls(0, "sub1:34"), cls(0, "sub1:32"), cls(0, "sub1:35"), cls(1, "sub1:32"), cls(1, "sub1:36"), cls(0, "sub0:30"), cls(0, "del0"), cls(0, "del1"), cls(2, "ins0:31")];
    return equal(got, ["short_to_long", "vowel_sub", "vowel_sub", "long_to_short", "vowel_sub", "cons_sub", "cons_del", "vowel_del", "vowel_ins"]);
  });

  own("step 7: a result that is not a number becomes the lower end of fusion.clip", () => {
    // fewer frames than units: no path, LL(P) is minus infinity on both heads
    const rand = rng(9);
    const heads = { log_probs: randomHead(2, 38, rand), inter1_log_probs: randomHead(2, 38, rand) };
    const cal = base();
    const r = compute({ heads, calibration: cal, context, units: [5, 31, 6, 32, 7, 33], debug: true });
    const lowest = cal.contexts[context].fusion.clip[0];
    const highest = cal.contexts[context].fusion.clip[1];
    for (const site of r.sites) for (const a of site.all) {
      if (Number.isNaN(a.fused) || a.fused < lowest || a.fused > highest) return `fused ${a.fused}`;
      if (Number.isNaN(a.raw_log_probs) && a.llr_log_probs !== lowest) return `llr_log_probs ${a.llr_log_probs} for a ratio that is not a number`;
    }
    return null;
  });

  own("step 9: greater than the threshold, not equal; the site's class on a tie; a set the class does not have", () => {
    const result = {
      path: [5, 31], path_word: [0, 0],
      sites: [{ i: 0, window: [5, 31], word: 0, classes: {
        cons_sub: { fused: 1.25, alternative: [6, 31], label: "sub0:6" },
        vowel_sub: { fused: 1.25, alternative: [5, 32], label: "sub1:32" },
      } }],
      words: null, madd: { items: [] }, qalqalah: [], gemination: [],
    };
    const status = { "sites.vowel_sub.status": "validated", "sites.cons_sub.status": "validated" };
    let at = flagsAt(result, withChanges({ ...status, "sites.vowel_sub.thresholds.strict": 1.25, "sites.cons_sub.thresholds.strict": 1.2 }), context, "strict", []);
    if (!same(at.sites[0], { i: 0, classes: ["cons_sub"], site_class: "cons_sub" })) return `equal to the threshold: ${show(at.sites[0])}`;
    at = flagsAt(result, withChanges({ ...status, "sites.vowel_sub.thresholds.strict": 1.2, "sites.cons_sub.thresholds.strict": 1.2 }), context, "strict", []);
    // on a tie the class that comes first in the calibration's classes: vowel_sub is before cons_sub
    if (!same(at.sites[0], { i: 0, classes: ["vowel_sub", "cons_sub"], site_class: "vowel_sub" })) return `tie: ${show(at.sites[0])}`;
    if (at.flags.length !== 1 || at.flags[0].kind !== "site" || at.flags[0].class !== "vowel_sub" || !same(at.flags[0].alternative, [5, 32])) return `flags: ${show(at.flags)}`;
    at = flagsAt(result, withChanges(status), context, "no_such_set", []);
    if (at.flags.length !== 0) return `a set without thresholds flagged: ${show(at.flags)}`;
    return null;
  });

  own("what may show: validated by default, experimental and unverified when chosen, off never", () => {
    const got = [
      showsAt("validated", "x", []), showsAt("experimental", "x", []), showsAt("experimental", "x", ["x"]),
      showsAt("unverified", "x", ["y"]), showsAt("unverified", "x", ["x"]), showsAt("off", "x", ["x"]),
      showsAt(undefined, "x", ["x"]), showsAt("something_new", "x", ["x"]),
    ];
    return equal(got, [true, false, true, false, true, false, false, false]);
  });

  own("step 10: on a tie staying comes before moving, and the last blank wins", () => {
    // every token alike in every frame: every path ties
    let r = compute({ heads: { timing_log_probs: flat(10) }, calibration: base(), context, units: [5, 31, 1, 6, 32] });
    let bad = equal(r.spans, [[0, 0, 1], [1, 1, 2], [2, 2, 3], [3, 3, 4]]);
    if (bad) return bad;
    // as many frames as units: the last blank is never reached, the take ends in the last unit
    r = compute({ heads: { timing_log_probs: flat(4) }, calibration: base(), context, units: [5, 31, 1, 6, 32] });
    bad = equal(r.spans, [[0, 0, 1], [1, 1, 2], [2, 2, 3], [3, 3, 4]]);
    if (bad) return bad;
    // fewer frames than units: no alignment, no reading
    r = compute({ heads: { timing_log_probs: flat(3) }, calibration: base(), context, units: [5, 31, 1, 6, 32] });
    return equal(r.spans, null);
  });

  own("step 10: on a tie moving comes before jumping over a blank", () => {
    // unit 2 (token 6) cannot sound at frame 2, so it is entered at frame 3, from the blank between
    // the words (a move) or from unit 1 over that blank (a jump): the two tie, the move wins.
    const head = flat(10);
    head.values[2 * 38 + 6] = -Infinity;
    const r = compute({ heads: { timing_log_probs: head }, calibration: base(), context, units: [5, 31, 1, 6, 32] });
    return equal(r.spans, [[0, 0, 1], [1, 1, 2], [2, 3, 4], [3, 4, 5]]);
  });

  own("step 10: one blank between words, none inside a word, a blank may be jumped", () => {
    //            frames: 0  1  2   3   4  5  6   7  8
    const timing = sureHead([0, 5, 31, 31, 6, 0, 7, 32, 0]);
    const r = compute({ heads: { timing_log_probs: timing }, calibration: base(), context, units: [5, 31, 1, 6, 1, 7, 32] });
    return equal(r.spans, [[0, 1, 2], [1, 2, 4], [2, 4, 5], [3, 6, 7], [4, 7, 8]]);
  });

  // a take whose timing head says exactly these frames
  const timed = (tokens, extra = {}) => ({ timing_log_probs: sureHead(tokens), ...extra });

  own("step 11: the stop of the last word", () => {
    const tokens = [0, 5, 31, 6, 32, 7, 33, 25, 34, 34, 34, 26, 0];
    const units = [5, 31, 6, 32, 7, 33, 1, 25, 34, 26];
    const item = (lengthening, u = units, t = tokens) => compute({ heads: timed(t), calibration: base(), context, units: u, lengthening }).madd.items;
    let got = item([]);
    let bad = equal(got.map((m) => [m.i, m.class, m.scoring, m.aared_at_stop, m.ratio]), [[7, "free", [2, 4, 6], true, 3]]);
    if (bad) return `no entry: ${bad}`;
    got = item([{ unit: 7, class: "fixed2", scoring: [2] }]);
    bad = equal(got.map((m) => [m.i, m.class, m.scoring, m.aared_at_stop]), [[7, "free", [2, 4, 6], true]]);
    if (bad) return `a fixed2 entry: ${bad}`;
    got = item([{ unit: 7, class: "muttasil", scoring: [4, 5, 6] }]);
    bad = equal(got.map((m) => [m.i, m.class, m.scoring, m.aared_at_stop]), [[7, "muttasil", [4, 5, 6], false]]);
    if (bad) return `a muttasil entry: ${bad}`;
    // two more units after the long vowel, a nasal after it, or the consonant in another word: not the stop
    got = item([], [5, 31, 6, 32, 7, 33, 1, 25, 34, 26, 31], [0, 5, 31, 6, 32, 7, 33, 25, 34, 26, 31, 0]);
    if (got.length) return `two more units: ${show(got)}`;
    got = item([], [5, 31, 6, 32, 7, 33, 1, 25, 34, 30], [0, 5, 31, 6, 32, 7, 33, 25, 34, 30, 0]);
    if (got.length) return `a nasal after it: ${show(got)}`;
    got = item([], [5, 31, 6, 32, 7, 33, 1, 25, 34, 1, 26], [0, 5, 31, 6, 32, 7, 33, 25, 34, 26, 0]);
    if (got.length) return `the consonant in another word: ${show(got)}`;
    // an entry elsewhere is not touched
    got = item([{ unit: 1, class: "fixed2", scoring: [2] }]);
    return equal(got.map((m) => [m.i, m.class, m.aared_at_stop]), [[1, "fixed2", false], [7, "free", true]]);
  });

  own("step 11: the median of the short vowels, and no reading with too few of them", () => {
    const cal = base();
    const min = cal.contexts[context].madd.min_short_vowels;
    // four short vowels of 1, 2, 3 and 5 frames: the median is the mean of the two in the middle
    const tokens = [0, 5, 31, 6, 32, 32, 7, 33, 33, 33, 8, 31, 31, 31, 31, 31, 9, 34, 34, 34, 34, 34, 0];
    const units = [5, 31, 6, 32, 7, 33, 8, 31, 9, 34];
    let r = compute({ heads: timed(tokens), calibration: cal, context, units, lengthening: [{ unit: 9, class: "fixed2", scoring: [2] }] });
    if (r.madd.short_vowel_median_frames !== 2.5 || r.madd.items[0].ratio !== 2) return `median ${r.madd.short_vowel_median_frames}, ratio ${r.madd.items[0].ratio}`;
    // one short vowel fewer than the calibration asks for
    const few = [];
    const fewTokens = [0];
    for (let k = 0; k < min - 1; k++) { few.push(5 + k, 31); fewTokens.push(5 + k, 31); }
    few.push(25, 34);
    fewTokens.push(25, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34, 34, 0);
    const changed = withChanges({ "madd.status": "validated" });
    r = compute({ heads: timed(fewTokens), calibration: changed, context, units: few, lengthening: [{ unit: few.length - 1, class: "fixed2", scoring: [2] }] });
    if (r.madd.items[0].ratio !== null || r.madd.short_vowel_median_frames !== null) return `a reading with ${min - 1} short vowels: ${show(r.madd)}`;
    const at = flagsAt(r, changed, context, "strict", ["madd"]);
    return equal(at.madd, [{ i: few.length - 1, count: null, flagged: false }]);
  });

  own("step 11: the cuts of the set, else the plain ones, else the free ones; 4|6 not above 2|4; lazim needs both statuses", () => {
    const result = (cls, ratio, scoring) => ({
      path: [25, 34], path_word: [0, 0], sites: null, words: null, qalqalah: [], gemination: [],
      madd: { items: [{ i: 1, class: cls, scoring, aared_at_stop: false, ratio }] },
    });
    const count = (changes, cls, ratio, set = "strict", optIn = []) => {
      const at = flagsAt(result(cls, ratio, [2]), withChanges({ "madd.status": "validated", ...changes }), context, set, optIn);
      return [at.madd[0].count, at.madd[0].flagged];
    };
    const cuts = { "2|4": 4, "4|6": 9 };
    const got = [
      count({ "madd.preset_cuts.strict.fixed2": cuts }, "fixed2", 3.999),
      count({ "madd.preset_cuts.strict.fixed2": cuts }, "fixed2", 4),
      count({ "madd.preset_cuts.strict.fixed2": cuts }, "fixed2", 8.999),
      count({ "madd.preset_cuts.strict.fixed2": cuts }, "fixed2", 9),
      // "4|6" not above "2|4": "2|4" is used for it, so 4 is never the count
      count({ "madd.preset_cuts.strict.fixed2": { "2|4": 4, "4|6": 3 } }, "fixed2", 3.5),
      count({ "madd.preset_cuts.strict.fixed2": { "2|4": 4, "4|6": 3 } }, "fixed2", 4.5),
      // a set without cuts of its own reads madd.cuts
      count({ "madd.cuts.fixed2": { "2|4": 1, "4|6": 2 } }, "fixed2", 1.5, "no_such_set"),
      // a class without cuts reads the free ones
      count({ "madd.preset_cuts.strict.free": { "2|4": 1, "4|6": 2 } }, "a_class_without_cuts", 1.5),
    ];
    let bad = equal(got, [[2, false], [4, true], [4, true], [6, true], [2, false], [6, true], [4, true], [4, true]]);
    if (bad) return bad;
    const lazim = { "madd.preset_cuts.strict.lazim": { "2|4": 4, "4|6": 9 } };
    const shown = [
      count({ ...lazim, "madd.cuts.lazim.status": "off" }, "lazim", 5, "strict", ["lazim", "madd"]),
      count({ ...lazim, "madd.cuts.lazim.status": "experimental" }, "lazim", 5, "strict", []),
      count({ ...lazim, "madd.cuts.lazim.status": "experimental" }, "lazim", 5, "strict", ["lazim"]),
      count({ ...lazim, "madd.cuts.lazim.status": "validated", "madd.status": "experimental" }, "lazim", 5, "strict", ["lazim"]),
      count({ ...lazim, "madd.cuts.lazim.status": "validated", "madd.status": "experimental" }, "lazim", 5, "strict", ["madd"]),
      count({ "madd.status": "off", "madd.preset_cuts.strict.fixed2": cuts }, "fixed2", 5, "strict", ["madd"]),
    ];
    bad = equal(shown, [[4, false], [4, false], [4, true], [4, false], [4, true], [4, false]]);
    return bad ? `statuses: ${bad}` : null;
  });

  own("steps 12 and 13: the frames read, no reading past the end of the take, below tau and not equal", () => {
    // unit 2 is a qalqalah letter with no vowel after it; its span is frames 3 and 4, so e is 5
    const tokens = (n) => [0, 5, 31, 22, 22].concat(new Array(n - 5).fill(0));
    const attr = (n) => {
      const values = new Float32Array(n * 3);
      for (let f = 0; f < n; f++) { values[f * 3 + 1] = 0.01 * f; values[f * 3 + 2] = 0.02 * f; values[f * 3] = 1 - 0.03 * f; }
      return { frames: n, classes: 3, values };
    };
    const gem = (n) => {
      const values = new Float32Array(n * 2);
      for (let f = 0; f < n; f++) { values[f * 2 + 1] = 0.1 * f; values[f * 2] = 1 - 0.1 * f; }
      return { frames: n, classes: 2, values };
    };
    const read = (n) => compute({ heads: timed(tokens(n), { attr_qalqalah: attr(n), gem: gem(Math.min(n, 10)) }), calibration: base(), context, units: [5, 31, 22], geminate: [2] });
    let r = read(30); // frames 7 to 18
    if (!same(r.spans[2], [2, 3, 5])) return `span ${show(r.spans[2])}`;
    if (Math.abs(r.qalqalah[0].p_burst - 0.03 * 12.5) > 1e-6) return `P(burst) over 12 frames: ${r.qalqalah[0].p_burst}`;
    if (Math.abs(r.gemination[0].p_held - 0.35) > 1e-6) return `P(held): ${r.gemination[0].p_held}`;
    r = read(10); // frames 7 to 9: the take ends first
    if (Math.abs(r.qalqalah[0].p_burst - 0.03 * 8) > 1e-6) return `P(burst) to the last frame: ${r.qalqalah[0].p_burst}`;
    r = read(8); // frame 7 alone
    if (Math.abs(r.qalqalah[0].p_burst - 0.21) > 1e-6) return `P(burst) on one frame: ${r.qalqalah[0].p_burst}`;
    r = read(7); // frame e + 2 does not exist
    if (r.qalqalah[0].p_burst !== null) return `P(burst) with no frame e + 2: ${r.qalqalah[0].p_burst}`;
    // a qalqalah letter with a vowel after it is no site; the other four letters are
    r = compute({ heads: timed([0, 22, 31, 3, 6, 9, 17, 0]), calibration: base(), context, units: [22, 31, 3, 6, 9, 17] });
    if (!same(r.qalqalah.map((q) => q.i), [2, 3, 4, 5])) return `sites ${show(r.qalqalah.map((q) => q.i))}`;

    const result = { path: [22], path_word: [0], sites: null, words: null, madd: { items: [] }, qalqalah: [{ i: 0, p_burst: 0.5 }], gemination: [{ i: 0, p_held: 0.5 }] };
    const flagged = (changes, set = "strict", optIn = []) => {
      const at = flagsAt(result, withChanges(changes), context, set, optIn);
      return [at.qalqalah[0].flagged, at.gemination[0].flagged, at.flags.map((f) => f.kind).join("+")];
    };
    const on = { "qalqalah.status": "validated", "gemination.status": "validated" };
    const got = [
      flagged({ ...on, "qalqalah.preset_tau.strict": 0.5, "gemination.preset_tau.strict": 0.5 }),
      flagged({ ...on, "qalqalah.preset_tau.strict": 0.5001, "gemination.preset_tau.strict": 0.5001 }),
      // a set without a tau of its own reads the plain tau
      flagged({ ...on, "qalqalah.tau": 0.6, "gemination.tau": 0.4 }, "no_such_set"),
      flagged({ "qalqalah.status": "unverified", "gemination.status": "off", "qalqalah.preset_tau.strict": 0.9, "gemination.preset_tau.strict": 0.9 }, "strict", ["gemination"]),
      flagged({ "qalqalah.status": "unverified", "gemination.status": "off", "qalqalah.preset_tau.strict": 0.9, "gemination.preset_tau.strict": 0.9 }, "strict", ["gemination", "qalqalah"]),
    ];
    return equal(got, [[false, false, ""], [true, true, "qalqalah+gemination"], [true, false, "qalqalah"], [false, false, ""], [true, false, "qalqalah"]]);
  });

  own("step 14: at least the larger of the set's tau and the floor; the word block's own sets", () => {
    const result = {
      path: [5, 31], path_word: [0, 0], sites: null, madd: { items: [] }, qalqalah: [], gemination: [],
      words: [{ word: 0, i: 0, window: [5, 31], fused: 7, label: "sub0:6", class: "cons_sub", alternative: [6, 31] }],
    };
    const flagged = (changes, set = "strict", optIn = [], wordSet) => flagsAt(result, withChanges({ "word.status": "validated", ...changes }), context, set, optIn, wordSet).words[0].flagged;
    const got = [
      flagged({ "word.presets.strict.tau": 7, "word.floor": 2 }),
      flagged({ "word.presets.strict.tau": 7.0001, "word.floor": 2 }),
      flagged({ "word.presets.strict.tau": 3, "word.floor": 7.0001 }),
      flagged({ "word.presets.strict.tau": 3, "word.floor": 7 }),
      flagged({ "word.presets.strict.tau": 3, "word.floor": 2 }, "balanced"), // the block has no such set
      flagged({ "word.presets.general.tau": 3, "word.presets.strict.tau": 9, "word.floor": 2 }, "balanced", [], "general"),
      flagged({ "word.status": "experimental", "word.presets.strict.tau": 3, "word.floor": 2 }),
      flagged({ "word.status": "experimental", "word.presets.strict.tau": 3, "word.floor": 2 }, "strict", ["word"]),
    ];
    return equal(got, [true, false, false, true, null, true, false, true]);
  });

  own("a missing head gives no reading, never a throw; no calibration gives nothing", () => {
    const rand = rng(11);
    const units = [5, 31, 1, 22, 1, 25, 34, 26];
    const all = {
      log_probs: randomHead(20, 38, rand), inter1_log_probs: randomHead(20, 38, rand),
      timing_log_probs: randomHead(40, 38, rand), attr_qalqalah: flat(40, 3), gem: flat(40, 2),
    };
    const input = (heads) => ({ heads, calibration: base(), context, units, lengthening: [{ unit: 5, class: "fixed2", scoring: [2] }], geminate: [0], optIn: ["qalqalah", "gemination", "madd", "word"] });
    let r = run(input({}));
    if (r.sites !== null || r.words !== null || r.spans !== null) return "readings without heads";
    if (r.madd.items[0].ratio !== null || r.qalqalah[0].p_burst !== null || r.gemination[0].p_held !== null) return "readings without heads";
    if (r.flags.length !== 0) return `flags without heads: ${show(r.flags)}`;
    r = run(input(undefined));
    if (r.sites !== null || r.flags.length !== 0) return "readings without a heads object";
    const { inter1_log_probs, ...noInter1 } = all;
    r = run(input(noInter1));
    if (r.sites !== null || r.words !== null || r.spans === null || r.gemination[0].p_held === null) return "one CTC head missing";
    const { timing_log_probs, ...noTiming } = all;
    r = run(input(noTiming));
    if (r.sites === null || r.spans !== null || r.qalqalah[0].p_burst !== null || r.madd.items[0].ratio !== null) return "the timing head missing";
    const { attr_qalqalah, gem, ...noAttr } = all;
    r = run(input(noAttr));
    if (r.spans === null || r.qalqalah[0].p_burst !== null || r.gemination[0].p_held !== null || r.madd.items[0].ratio === undefined) return "the attribute heads missing";
    // a head that is not whole, and a unit the head has no class for
    r = run(input({ ...all, log_probs: { frames: 20, classes: 38, values: new Float32Array(10) } }));
    if (r.sites !== null) return "a head with too few values was read";
    r = run({ ...input(all), units: [5, 31, 99] });
    if (r.sites !== null || r.spans !== null) return "a unit outside the head's classes was read";
    if (run({ ...input(all), calibration: null }) !== null) return "a result without a calibration";
    if (run({ ...input(all), context: "no_such_context" }) !== null) return "a result in a context the calibration does not have";
    if (flagsAt(null, base(), context, "strict", []) !== null) return "flags without a result";
    r = run({ ...input(all), units: [] });
    if (r.sites !== null || r.flags.length !== 0 || r.path.length !== 0) return "an empty ayah";
    // the calibration's text is accepted as it comes
    r = run({ ...input(all), calibration: ownCalibration.text });
    return r && r.sites && r.sites.length === 4 && r.must_flag.strict ? null : "the calibration's text was not read";
  });

  own("run: strict unless a set is given; the result carries every set asked for", () => {
    const rand = rng(12);
    const heads = { log_probs: randomHead(20, 38, rand), inter1_log_probs: randomHead(20, 38, rand), timing_log_probs: randomHead(40, 38, rand) };
    const r = run({ heads, calibration: base(), context, units: [5, 31, 1, 6, 32], sets: ["balanced", "sensitive"] });
    if (r.set !== "strict") return `set ${r.set}`;
    if (!same(Object.keys(r.sites[0].flagged), ["strict", "balanced", "sensitive"])) return `sets ${show(Object.keys(r.sites[0].flagged))}`;
    if (!same(Object.keys(r.must_flag), ["strict", "balanced", "sensitive"])) return `must_flag ${show(Object.keys(r.must_flag))}`;
    for (const f of r.flags) {
      for (const key of ["kind", "i", "word", "class", "window", "alternative", "value", "status"]) if (!(key in f)) return `a flag without ${key}`;
    }
    // random heads flag much: every flag at strict is above its own threshold of the calibration
    const sitesCal = base().contexts[context].sites;
    for (const f of r.flags.filter((x) => x.kind === "site")) {
      if (!(f.value > sitesCal[f.class].thresholds.strict) || f.threshold !== sitesCal[f.class].thresholds.strict) return `a site flag at ${f.value} against ${sitesCal[f.class].thresholds.strict}`;
    }
    return null;
  });
}

console.log("");
for (const t of perFile) {
  const sorted = t.ms.slice().sort((a, b) => a - b);
  const mid = sorted.length ? sorted[sorted.length >> 1] : 0;
  const most = sorted.length ? sorted[sorted.length - 1] : 0;
  console.log(`${t.version}: ${t.passed} passed, ${t.failed} failed, ${t.skipped} skipped (live check only); engine ${mid.toFixed(1)} ms per case (median), ${most.toFixed(1)} ms the slowest`);
}
if (longest) {
  const ok = longest.worst <= 1e-6;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  speed: ${longest.clip} x ${longest.times} = ${longest.units} units, ${longest.frames} frames: ${longest.ms.toFixed(0)} ms; splice ${longest.checked} alternatives within ${longest.worst.toExponential(1)} of the full forward`);
}
console.log(`total: ${passed} cases passed, ${failed} failed, ${skipped} skipped (live check only); ${ownPassed} checks of our own passed; ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);

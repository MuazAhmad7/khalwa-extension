// Khalwa: the feedback engine.
//
// Quran Lab's documented feedback engine (https://sdk.quranlab.ai/docs/engine, "The steps", 1 to 14):
// the computation that turns the model outputs of one finished take into flags. It is the computation
// the thresholds of model.calibration were fitted for, and it is proved by Quran Lab's engine vectors
// in tests/listen/engine-test.mjs (node tests/listen/engine-test.mjs).
//
// Rules this file keeps:
//   - No threshold, cut, weight or status is written here. Every one is read from the calibration
//     object passed in, at the context passed in. Only token ids, the names of the statuses and the
//     structure of the algorithm (the 12 frames of the qalqalah read, the counts 2, 4 and 6) are code.
//   - Nothing here compares decoded text with the ayah. Every value is a likelihood ratio, a span or
//     a mean of a head, as the page says.
//   - Everything is computed in double precision (Float64Array).
//   - It reads the heads of the whole take, after the take has ended. Never the heads of one chunk.
//
// A classic script (no import or export): it sets globalThis.HFEngine, in a Chrome content script
// and in Node alike.
//
// ---------------------------------------------------------------------------------------------
// The API
//
//   HFEngine.compute(input) -> result | null
//     Every number of the 14 steps. Nothing in it depends on the set or on a status, so one result
//     serves every set. This is the heavy call.
//
//   HFEngine.flagsAt(result, calibration, context, set, optIn, wordSet) -> flags at one set | null
//     Cheap. What is flagged at `set`, and `flags`, the list a screen may show.
//
//   HFEngine.run(input) -> result with the flags of input.set (and of every set in input.sets)
//     compute, then flagsAt, merged in the shape of the engine vectors' expected outputs.
//
//   HFEngine.ctcLogLikelihood(values, frames, classes, sequence) -> number
//     A plain full CTC forward, for checking the fast splice (the test does).
//   HFEngine.prepareHeads(heads) -> { A, B }   the two heads of step 2 as { frames, classes, values }.
//   HFEngine.showsAt(status, name, optIn) -> boolean   "What may show".
//
// input:
//   heads        { log_probs, inter1_log_probs, timing_log_probs, attr_qalqalah, gem }, each
//                { frames, classes, values }: values a Float32Array (or an array) of frames * classes
//                numbers, row by row, as session.finish() gives them. A head that is missing gives no
//                reading (null) in the steps that need it, never a throw.
//   calibration  model.calibration, parsed (the text is accepted too). null: compute returns null,
//                and the app shows what was heard and judges nothing.
//   context      the context the take ran in, a key of calibration.contexts.
//   units        the ayah's unit token ids exactly as model.reference gives them: WITH the word bars
//                (id 1) between words. This is the form of the engine vectors' `input.units`.
//   words        optional, the vectors' `input.words`: the word of each entry of `units` (a bar
//                carries the word it ends). Left out, the words are counted from the bars, which gives
//                the same numbers (the test checks it on every case).
//   lengthening  [{ unit, class, scoring }], `unit` counted in the units WITHOUT the word bars. May be
//                empty: then no lengthening flag (but the stop of the last word, step 11, still reads).
//   geminate     [unit, ...], counted the same way. May be empty: then no shadda flag.
//   set          "strict" unless given.
//   sets         optional, for run: more sets to carry in the result (the test's way to read them all).
//   wordSet      optional: the set of the per-word readout (strict, general, beginner). Left out, it
//                is `set`; a set the calibration's word block does not have flags no word.
//   optIn        the checks chosen beyond `validated`: site class names, "madd", "lazim", "qalqalah",
//                "gemination", "word". Empty unless given.
//   tokens       optional, model.tokens' names by id: labels then read "sub0:م", else "sub0:25".
//   debug        optional, for tests: every alternative of each site and word is kept in `all`.
//
// result (compute), in the names of the engine vectors:
//   path, path_word       the units without bars, and the word of each
//   sites                 [{ i, window, word, classes: { <class>: { alternative, label,
//                           llr_log_probs, llr_inter1, fused, raw_log_probs, raw_inter1 } } }] | null
//                         (llr_* are each clipped to fusion.clip on their own, for comparison only;
//                          raw_* are the unclipped ratios)
//   words                 [{ word, i, window, fused, label, class, alternative }] | null
//                         (null when the context has no `word` block)
//   spans                 [[i, first frame, frame after the last]] | null
//   madd                  { short_vowel_median_frames, items: [{ i, class, scoring, aared_at_stop,
//                           ratio, frames }] }
//   qalqalah              [{ i, p_burst }]
//   gemination            [{ i, p_held }]
//   ll                    { log_probs, inter1 }: LL(A, P) and LL(B, P)
//   ms                    how long it took
//
// run adds, per set carried: sites[].flagged[set] = { classes, site_class }, words[].flagged[set],
// madd.items[].count[set] and .flagged[set], qalqalah[].flagged[set], gemination[].flagged[set],
// must_flag[set] = [[i, class]], and for input.set:
//   flags  [{ kind: "site" | "madd" | "qalqalah" | "gemination" | "word", i, word, class, window,
//             alternative, value, status, set, threshold, label, ... }], in the order of the units.
//          Only checks whose status lets them show: `validated`, or `experimental` / `unverified`
//          named in optIn; `off` never.
//          kind "site": class is the site's class, window what the ayah has, alternative what the
//          model heard in its place, value the fused ratio.
//          kind "madd": class is the lengthening class, value the ratio r, with count and scoring.
//          kind "qalqalah" / "gemination": value is P(burst) / P(held), below the threshold.
//          kind "word": i is the word's first unit, value the word's fused value.
//
// ---------------------------------------------------------------------------------------------
// Where the page left a choice, and what the vectors (or caution) decided
//
//   - Step 3, the fast likelihood. Every alternative of steps 5 and 14 is the path with ONE edit (one
//     unit replaced, one deleted, or one vowel inserted). LL depends only on the sequence, so the same
//     edit met in a site and in a word is computed once, over the smallest window: the forward
//     variables of the path up to the edit, a forward of ONE new state over every frame (exact, no
//     band), and the backward variables after it. A deletion needs no new state at all.
//   - Step 7. "A result that is not a number becomes -30": -30 is fusion.clip's lower end, read from
//     the calibration. The same for the per-head llr_log_probs and llr_inter1.
//   - Step 2 and step 10. The page folds the word bar into blank for inter1_log_probs only, so the
//     blank state of the timing alignment reads token 0 of timing_log_probs as it comes. The vectors
//     cannot tell either way: in their heads the word bar never has more than 2e-7 of a frame. The
//     test checks the fold of step 2 on a head of its own.
//   - Step 11. `short_vowel_median_frames` is null when there are fewer short vowels than
//     madd.min_short_vowels (no vector has that case; no reading is the cautious answer). The stop of
//     the last word is read only when the long vowel and the consonant after it are both in the last
//     word. The vectors' `flagged` is what shows (status and optIn applied); `count` is always given.
//   - Step 14. The per-word readout's sets are the word block's own. A set the block does not have
//     flags no word (null), rather than borrowing a threshold from another set.
//   - A site threshold missing at a set, or cuts or a tau that are not numbers: no flag.
//   - Memory: two tables of frames x (2 units + 1) doubles per CTC head, one head at a time. About
//     10 MB for 150 units and 3000 frames; the longest ayah (802 units) needs a few hundred MB.
(function () {
  "use strict";

  // ---- the vocabulary (token ids, "The steps") ----
  var BLANK = 0;
  var WORD_BAR = 1;
  var CONS_LO = 2, CONS_HI = 29; // the 28 consonants
  var NASAL = 30; // the ikhfa nasal
  var VOWEL_LO = 31, SHORT_HI = 33, LONG_LO = 34, VOWEL_HI = 36;
  var LENGTH_STEP = 3; // a 31 and aa 34, i 32 and ii 35, u 33 and uu 36
  var QALQALAH_LETTERS = [3, 6, 9, 17, 22];
  var QALQALAH_SKIP = 2; // frames after the end of the span before the read starts
  var QALQALAH_FRAMES = 12; // frames read
  var STOP_COUNTS = [2, 4, 6]; // the counts of a long vowel at the stop of the last word
  var DEFAULT_SET = "strict";
  var NEG = -Infinity;

  var isCons = function (id) { return id >= CONS_LO && id <= CONS_HI; };
  var isConsOrNasal = function (id) { return id >= CONS_LO && id <= NASAL; };
  var isVowel = function (id) { return id >= VOWEL_LO && id <= VOWEL_HI; };
  var isShort = function (id) { return id >= VOWEL_LO && id <= SHORT_HI; };
  var isLong = function (id) { return id >= LONG_LO && id <= VOWEL_HI; };

  var now = function () {
    return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
  };

  // log(exp(a) + exp(b))
  function lae(a, b) {
    if (a === NEG) return b;
    if (b === NEG) return a;
    return a > b ? a + Math.log1p(Math.exp(b - a)) : b + Math.log1p(Math.exp(a - b));
  }

  // A head as doubles, or null when it is missing or not whole.
  function headOf(h) {
    if (!h || !h.values) return null;
    var frames = h.frames | 0, classes = h.classes | 0;
    if (frames < 1 || classes < 1 || h.values.length < frames * classes) return null;
    var values = new Float64Array(frames * classes);
    for (var k = 0; k < values.length; k++) values[k] = h.values[k];
    return { frames: frames, classes: classes, values: values };
  }

  // Step 2. A is log_probs as it comes. B is inter1_log_probs with the word bar folded into blank.
  function prepareHeads(heads) {
    heads = heads || {};
    var A = headOf(heads.log_probs);
    var B = headOf(heads.inter1_log_probs);
    if (B && B.classes > WORD_BAR) {
      var v = B.values, C = B.classes;
      for (var t = 0; t < B.frames; t++) {
        v[t * C + BLANK] = lae(v[t * C + BLANK], v[t * C + WORD_BAR]);
        v[t * C + WORD_BAR] = NEG;
      }
    }
    return { A: A, B: B };
  }

  // Step 3, plainly: the full CTC forward log-likelihood of `seq` (two rows, no tables).
  function ctcLogLikelihood(values, frames, classes, seq) {
    var N = seq.length, S = 2 * N + 1;
    if (frames < 1) return NEG;
    var prev = new Float64Array(S).fill(NEG), cur = new Float64Array(S).fill(NEG);
    prev[0] = values[BLANK];
    if (N > 0) prev[1] = values[seq[0]];
    for (var t = 1; t < frames; t++) {
      var row = t * classes;
      for (var s = 0; s < S; s++) {
        var x = prev[s];
        if (s >= 1) x = lae(x, prev[s - 1]);
        if (s >= 3 && (s & 1) && seq[(s - 1) >> 1] !== seq[(s - 3) >> 1]) x = lae(x, prev[s - 2]);
        cur[s] = x + values[row + ((s & 1) ? seq[(s - 1) >> 1] : BLANK)];
      }
      var swap = prev; prev = cur; cur = swap;
    }
    return lae(prev[S - 1], N > 0 ? prev[S - 2] : NEG);
  }

  // Step 3, "Computing it fast": for one head and the path P, the forward variables of every prefix
  // (alpha) and, for every suffix, G[t][s] = the log-probability of frames t to the end when state s
  // is entered at frame t (the head's row at t plus the backward variable). States: 2k is the blank
  // before unit k (2N the last blank), 2k + 1 is unit k.
  function tablesOf(head, P) {
    var T = head.frames, C = head.classes, lp = head.values;
    var N = P.length, S = 2 * N + 1;
    var alpha = new Float64Array(T * S).fill(NEG);
    var G = new Float64Array(T * S).fill(NEG);
    var label = new Int32Array(S); // BLANK is 0
    var skip = new Uint8Array(S); // may state s be entered from s - 2
    var s, t;
    for (s = 1; s < S; s += 2) {
      label[s] = P[(s - 1) >> 1];
      skip[s] = s >= 3 && label[s] !== P[(s - 3) >> 1] ? 1 : 0;
    }
    alpha[0] = lp[BLANK];
    if (N > 0) alpha[1] = lp[P[0]];
    for (t = 1; t < T; t++) {
      var a0 = (t - 1) * S, a1 = t * S, row = t * C;
      // at frame t only the states up to 2t + 1 can be reached
      var top = Math.min(S, 2 * t + 2);
      for (s = 0; s < top; s++) {
        var x = alpha[a0 + s];
        if (s >= 1) x = lae(x, alpha[a0 + s - 1]);
        if (skip[s]) x = lae(x, alpha[a0 + s - 2]);
        if (x !== NEG) alpha[a1 + s] = x + lp[row + label[s]];
      }
    }
    var last = (T - 1) * S;
    G[last + S - 1] = lp[(T - 1) * C + BLANK];
    if (N > 0) G[last + S - 2] = lp[(T - 1) * C + label[S - 2]];
    for (t = T - 2; t >= 0; t--) {
      var g0 = t * S, g1 = (t + 1) * S, r = t * C;
      for (s = S - 1; s >= 0; s--) {
        var y = G[g1 + s];
        if (s + 1 < S) y = lae(y, G[g1 + s + 1]);
        if (s + 2 < S && skip[s + 2]) y = lae(y, G[g1 + s + 2]);
        if (y !== NEG) G[g0 + s] = y + lp[r + label[s]];
      }
    }
    var ll = lae(alpha[last + S - 1], N > 0 ? alpha[last + S - 2] : NEG);
    return { T: T, C: C, lp: lp, N: N, S: S, alpha: alpha, G: G, ll: ll, P: P };
  }

  // The join of one edit: the path with units [i, j) replaced by one unit, or by none.
  // inAll[t] is what can enter the new unit at frame t from the path before it (with the skip from
  // unit i - 1), inBlank[t] without that skip. outAll[t] is what follows after leaving at frame t
  // (the blank before unit j, or unit j itself), outBlank[t] without the step straight to unit j.
  function joinOf(tab, i, j) {
    var T = tab.T, S = tab.S, alpha = tab.alpha, G = tab.G, N = tab.N;
    var inAll = new Float64Array(T).fill(NEG), inBlank = new Float64Array(T).fill(NEG);
    var outAll = new Float64Array(T).fill(NEG), outBlank = new Float64Array(T).fill(NEG);
    for (var t = 1; t < T; t++) {
      var b = alpha[(t - 1) * S + 2 * i];
      inBlank[t] = b;
      inAll[t] = i > 0 ? lae(b, alpha[(t - 1) * S + 2 * i - 1]) : b;
    }
    for (var u = 0; u + 1 < T; u++) {
      var g = G[(u + 1) * S + 2 * j];
      outBlank[u] = g;
      outAll[u] = j < N ? lae(g, G[(u + 1) * S + 2 * j + 1]) : g;
    }
    return { inAll: inAll, inBlank: inBlank, outAll: outAll, outBlank: outBlank };
  }

  // LL of the path with units [i, j) replaced by the single unit c.
  function llOne(tab, join, i, j, c) {
    var T = tab.T, C = tab.C, lp = tab.lp, P = tab.P, N = tab.N;
    var enter = i > 0 && P[i - 1] !== c ? join.inAll : join.inBlank;
    var leave = j < N && P[j] !== c ? join.outAll : join.outBlank;
    var a = i === 0 ? lp[c] : NEG; // the new unit's forward variable
    var acc = NEG;
    for (var t = 0; t + 1 < T; t++) {
      if (a !== NEG) {
        var o = leave[t];
        if (o !== NEG) acc = lae(acc, a + o);
      }
      a = lae(a, enter[t + 1]);
      if (a !== NEG) a += lp[(t + 1) * C + c];
    }
    if (j === N) acc = lae(acc, a); // the take may end in the new unit
    return acc;
  }

  // LL of the path with unit p deleted.
  function llDeleted(tab, p) {
    var T = tab.T, S = tab.S, alpha = tab.alpha, G = tab.G, P = tab.P, N = tab.N;
    var j = p + 1;
    if (p === 0) return lae(G[2 * j], j < N ? G[2 * j + 1] : NEG);
    var direct = j < N && P[p - 1] !== P[j];
    var from = 2 * p - 1; // unit p - 1
    var acc = NEG;
    for (var t = 0; t + 1 < T; t++) {
      var a = alpha[t * S + from];
      if (a === NEG) continue;
      var o = G[(t + 1) * S + 2 * j];
      if (direct) o = lae(o, G[(t + 1) * S + 2 * j + 1]);
      if (o !== NEG) acc = lae(acc, a + o);
    }
    if (j === N) acc = lae(acc, alpha[(T - 1) * S + from]);
    return acc;
  }

  // ---- steps 5 and 6: the alternatives of a window, in order, and the class of each ----
  var SUB = 0, DEL = 1, INS = 2;

  function classOf(kind, unit, token) {
    if (kind === INS) return "vowel_ins";
    if (kind === DEL) return isVowel(unit) ? "vowel_del" : "cons_del";
    if (isVowel(unit) && isVowel(token)) {
      if (Math.abs(unit - token) === LENGTH_STEP) return isShort(unit) ? "short_to_long" : "long_to_short";
      return "vowel_sub";
    }
    return "cons_sub";
  }

  // Calls each(q, kind, token) for every alternative of the window P[start, end): for each position
  // in order, the substitutions in ascending id, then the deletion, then the vowel insertions.
  function eachAlternative(P, start, end, keepEmpty, each) {
    for (var p = start; p < end; p++) {
      var u = P[p], q = p - start, id;
      if (isConsOrNasal(u)) {
        for (id = CONS_LO; id <= NASAL; id++) if (id !== u) each(q, SUB, id);
      } else if (isVowel(u)) {
        for (id = VOWEL_LO; id <= VOWEL_HI; id++) if (id !== u) each(q, SUB, id);
      }
      if (keepEmpty || end - start > 1) each(q, DEL, -1);
      if (isConsOrNasal(u) && !(p + 1 < end && isVowel(P[p + 1]))) {
        for (id = VOWEL_LO; id <= VOWEL_HI; id++) each(q, INS, id);
      }
    }
  }

  var editKey = function (p, kind, token) { return (p * 4 + kind) * 64 + (token < 0 ? 63 : token); };

  // ---- the calibration ----
  function calibrationOf(calibration) {
    if (typeof calibration === "string") {
      try { calibration = JSON.parse(calibration); } catch (e) { return null; }
    }
    return calibration && typeof calibration === "object" ? calibration : null;
  }
  function contextOf(calibration, context) {
    var cal = calibrationOf(calibration);
    var ctx = cal && cal.contexts ? cal.contexts[context] : null;
    return ctx && typeof ctx === "object" ? ctx : null;
  }
  var isNum = function (x) { return typeof x === "number" && !isNaN(x); };

  // "What may show": validated by default, experimental and unverified only when chosen, off never.
  function showsAt(status, name, optIn) {
    if (status === "validated") return true;
    if (status === "experimental" || status === "unverified") return !!optIn && optIn.indexOf(name) >= 0;
    return false;
  }

  // ---- step 10: the spans, by Viterbi on timing_log_probs ----
  function spansOf(head, P, pathWord) {
    var N = P.length;
    if (!head || N === 0) return null;
    var T = head.frames, C = head.classes, lp = head.values;
    // a blank, the units of the first word, a blank, the units of the next word, ..., a blank
    var token = [BLANK], unit = [-1];
    for (var i = 0; i < N; i++) {
      if (i > 0 && pathWord[i] !== pathWord[i - 1]) { token.push(BLANK); unit.push(-1); }
      if (P[i] >= C) return null;
      token.push(P[i]); unit.push(i);
    }
    token.push(BLANK); unit.push(-1);
    var K = token.length;
    var prev = new Float64Array(K).fill(NEG), cur = new Float64Array(K).fill(NEG);
    var back = new Uint8Array(T * K); // 0 stays, 1 moves, 2 jumps over a blank
    prev[0] = lp[token[0]];
    prev[1] = lp[token[1]];
    var t, k;
    for (t = 1; t < T; t++) {
      var row = t * C;
      for (k = 0; k < K; k++) {
        var best = prev[k], how = 0; // staying comes before moving, moving before jumping
        if (k >= 1 && prev[k - 1] > best) { best = prev[k - 1]; how = 1; }
        if (k >= 2 && unit[k - 1] < 0 && prev[k - 2] > best) { best = prev[k - 2]; how = 2; }
        cur[k] = best === NEG ? NEG : best + lp[row + token[k]];
        back[t * K + k] = how;
      }
      var swap = prev; prev = cur; cur = swap;
    }
    // it ends in the last blank or the last unit; on a tie the last blank wins
    k = prev[K - 2] > prev[K - 1] ? K - 2 : K - 1;
    if (prev[k] === NEG) return null; // no path through these frames
    var first = new Int32Array(N).fill(-1), last = new Int32Array(N).fill(-1);
    for (t = T - 1; t >= 0; t--) {
      var at = unit[k];
      if (at >= 0) { if (last[at] < 0) last[at] = t; first[at] = t; }
      if (t > 0) k -= back[t * K + k];
    }
    var spans = [];
    for (i = 0; i < N; i++) {
      if (first[i] < 0) return null;
      spans.push([i, first[i], last[i] + 1]);
    }
    return spans;
  }

  function median(list) {
    var a = list.slice().sort(function (x, y) { return x - y; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // ---- compute: every number of the 14 steps ----
  function compute(input) {
    input = input || {};
    var t0 = now();
    var ctx = contextOf(input.calibration, input.context);
    if (!ctx) return null; // no calibration, or not this context: nothing may be judged
    var fusion = ctx.fusion || {};
    var weights = fusion.a || {};
    var clip = fusion.clip || [];
    var lo = clip[0], hi = clip[1];
    var names = input.tokens && input.tokens.names ? input.tokens.names : input.tokens;
    var nameOf = function (id) { return names && names[id] != null ? names[id] : String(id); };

    // Step 1. The path: the units without the word bars, with the word of each.
    var units = input.units || [];
    var given = input.words && input.words.length === units.length ? input.words : null;
    var P = [], pathWord = [], word = 0, i;
    for (i = 0; i < units.length; i++) {
      if (units[i] === WORD_BAR) { word++; continue; }
      P.push(units[i]);
      pathWord.push(given ? given[i] : word);
    }
    var N = P.length;

    // Steps 2 to 8 and 14 need both CTC heads, and every unit among their classes.
    var prepared = prepareHeads(input.heads);
    var A = prepared.A, B = prepared.B;
    var ctcOk = !!A && !!B && N > 0 && isNum(lo) && isNum(hi);
    for (i = 0; ctcOk && i < N; i++) {
      if (!(P[i] >= 0 && P[i] < A.classes && P[i] < B.classes)) ctcOk = false;
    }
    if (ctcOk && (A.classes <= VOWEL_HI || B.classes <= VOWEL_HI)) ctcOk = false;

    // The windows: step 4 (sites) and step 14 (words).
    var siteWindows = [];
    for (i = 0; i < N; i++) {
      if (isCons(P[i])) siteWindows.push([i, i + 1 < N && isVowel(P[i + 1]) ? i + 2 : i + 1]);
    }
    var wordWindows = [];
    for (i = 0; i < N; i++) {
      if (i === 0 || pathWord[i] !== pathWord[i - 1]) wordWindows.push([i, i + 1]);
      else wordWindows[wordWindows.length - 1][1] = i + 1;
    }
    var hasWords = !!ctx.word;

    var sites = null, words = null, ll = { log_probs: null, inter1: null };
    if (ctcOk) {
      // Every edit the windows need, once each.
      var index = new Map(), edits = [];
      var need = function (start) {
        return function (q, kind, token) {
          var key = editKey(start + q, kind, token);
          if (!index.has(key)) { index.set(key, edits.length); edits.push([start + q, kind, token]); }
        };
      };
      for (i = 0; i < siteWindows.length; i++) eachAlternative(P, siteWindows[i][0], siteWindows[i][1], true, need(siteWindows[i][0]));
      if (hasWords) for (i = 0; i < wordWindows.length; i++) eachAlternative(P, wordWindows[i][0], wordWindows[i][1], false, need(wordWindows[i][0]));
      // In the order of the units, so that one join serves the edits beside it.
      var order = edits.map(function (e, k) { return k; });
      order.sort(function (x, y) {
        var ex = edits[x], ey = edits[y];
        var jx = ex[0] * 2 + (ex[1] === INS ? 1 : 0), jy = ey[0] * 2 + (ey[1] === INS ? 1 : 0);
        return jx - jy || x - y;
      });

      // Step 3 and the ratios of step 7, one head at a time (its tables are let go before the next).
      var ratios = [A, B].map(function (head) {
        var tab = tablesOf(head, P);
        var out = new Float64Array(edits.length);
        var join = null, joinKey = -1;
        for (var n = 0; n < order.length; n++) {
          var e = edits[order[n]], p = e[0], kind = e[1], token = e[2], value;
          if (kind === DEL) value = llDeleted(tab, p);
          else {
            // a substitution replaces unit p; an insertion puts the vowel between p and p + 1
            var from = kind === SUB ? p : p + 1, to = p + 1;
            var key = from * 2 + (to - from);
            if (key !== joinKey) { join = joinOf(tab, from, to); joinKey = key; }
            value = llOne(tab, join, from, to, token);
          }
          out[order[n]] = value - tab.ll;
        }
        return { ll: tab.ll, llr: out };
      });
      ll = { log_probs: ratios[0].ll, inter1: ratios[1].ll };
      var llrA = ratios[0].llr, llrB = ratios[1].llr;

      var clamp = function (x) { return isNaN(x) ? lo : x < lo ? lo : x > hi ? hi : x; };
      // One alternative of a window, with its evidence (step 7).
      var evidence = function (start, end, q, kind, token) {
        var k = index.get(editKey(start + q, kind, token));
        var cls = classOf(kind, P[start + q], token);
        var a = isNum(weights[cls]) ? weights[cls] : weights.default;
        var alternative = P.slice(start, end);
        var label;
        if (kind === SUB) { alternative[q] = token; label = "sub" + q + ":" + nameOf(token); }
        else if (kind === DEL) { alternative.splice(q, 1); label = "del" + q; }
        else { alternative.splice(q + 1, 0, token); label = "ins" + q + ":" + nameOf(token); }
        return {
          class: cls,
          alternative: alternative,
          label: label,
          llr_log_probs: clamp(llrA[k]),
          llr_inter1: clamp(llrB[k]),
          fused: clamp(a * llrA[k] + (1 - a) * llrB[k]), // clipped after fusing, never before
          raw_log_probs: llrA[k],
          raw_inter1: llrB[k],
        };
      };

      // Step 8. The best alternative of each class at each site; the first one on a tie.
      sites = siteWindows.map(function (w) {
        var classes = {}, all = [];
        eachAlternative(P, w[0], w[1], true, function (q, kind, token) {
          var alt = evidence(w[0], w[1], q, kind, token);
          if (input.debug) all.push(alt);
          var held = classes[alt.class];
          if (!held || alt.fused > held.fused) {
            classes[alt.class] = {
              alternative: alt.alternative, label: alt.label, llr_log_probs: alt.llr_log_probs,
              llr_inter1: alt.llr_inter1, fused: alt.fused, raw_log_probs: alt.raw_log_probs,
              raw_inter1: alt.raw_inter1,
            };
          }
        });
        var site = { i: w[0], window: P.slice(w[0], w[1]), word: pathWord[w[0]], classes: classes };
        if (input.debug) site.all = all;
        return site;
      });

      // Step 14. The per-word readout: the largest fused value over the word; the first on a tie.
      if (hasWords) {
        words = wordWindows.map(function (w) {
          var best = null, all = [];
          eachAlternative(P, w[0], w[1], false, function (q, kind, token) {
            var alt = evidence(w[0], w[1], q, kind, token);
            if (input.debug) all.push(alt);
            if (!best || alt.fused > best.fused) best = alt;
          });
          var readout = {
            word: pathWord[w[0]], i: w[0], window: P.slice(w[0], w[1]),
            fused: best ? best.fused : null, label: best ? best.label : null,
            class: best ? best.class : null, alternative: best ? best.alternative : null,
          };
          if (input.debug) readout.all = all;
          return readout;
        });
      }
    }

    // Step 10.
    var timing = headOf(input.heads && input.heads.timing_log_probs);
    var spans = spansOf(timing, P, pathWord);
    var lengthOf = function (p) { return spans ? spans[p][2] - spans[p][1] : null; };

    // Step 11. Lengthening.
    var maddCal = ctx.madd || {};
    var entries = new Map();
    (input.lengthening || []).forEach(function (e) {
      if (e && e.unit >= 0 && e.unit < N) entries.set(e.unit, { class: e.class, scoring: (e.scoring || []).slice(), stop: false });
    });
    // The last word is read with its stop: a long vowel followed by exactly one more unit, one of
    // the 28 consonants, is `free` with the counts 2, 4 and 6 when its entry was fixed2 or it had none.
    if (N >= 2 && isLong(P[N - 2]) && isCons(P[N - 1]) && pathWord[N - 2] === pathWord[N - 1]) {
      var atStop = entries.get(N - 2);
      if (!atStop || atStop.class === "fixed2") entries.set(N - 2, { class: "free", scoring: STOP_COUNTS.slice(), stop: true });
    }
    var shorts = [];
    if (spans) for (i = 0; i < N; i++) if (isShort(P[i])) shorts.push(lengthOf(i));
    var readable = spans && isNum(maddCal.min_short_vowels) && shorts.length >= maddCal.min_short_vowels && shorts.length > 0;
    var shortMedian = readable ? median(shorts) : null;
    var madd = {
      short_vowel_median_frames: shortMedian,
      items: Array.from(entries.keys()).sort(function (x, y) { return x - y; }).map(function (p) {
        var e = entries.get(p);
        return {
          i: p, class: e.class, scoring: e.scoring, aared_at_stop: e.stop,
          ratio: readable && shortMedian > 0 ? lengthOf(p) / shortMedian : null,
          frames: lengthOf(p),
        };
      }),
    };

    // Step 12. Qalqalah: each of the five letters with no vowel after it.
    var attr = headOf(input.heads && input.heads.attr_qalqalah);
    var qalqalah = [];
    for (i = 0; i < N; i++) {
      if (QALQALAH_LETTERS.indexOf(P[i]) < 0 || (i + 1 < N && isVowel(P[i + 1]))) continue;
      var burst = null;
      if (spans && attr && attr.classes >= 3) {
        var from = spans[i][2] + QALQALAH_SKIP;
        var to = Math.min(from + QALQALAH_FRAMES, attr.frames);
        if (from < attr.frames) {
          var sum = 0;
          for (var f = from; f < to; f++) sum += attr.values[f * attr.classes + 1] + attr.values[f * attr.classes + 2];
          burst = sum / (to - from);
        }
      }
      qalqalah.push({ i: i, p_burst: burst });
    }

    // Step 13. Gemination: each geminate letter, over its span.
    var gem = headOf(input.heads && input.heads.gem);
    var gemination = (input.geminate || []).filter(function (p) { return p >= 0 && p < N; }).map(function (p) {
      var held = null;
      if (spans && gem && gem.classes >= 2 && spans[p][1] < gem.frames) {
        var end = Math.min(Math.max(spans[p][2], spans[p][1] + 1), gem.frames);
        var total = 0;
        for (var f = spans[p][1]; f < end; f++) total += gem.values[f * gem.classes + 1];
        held = total / (end - spans[p][1]);
      }
      return { i: p, p_held: held };
    });

    return {
      context: input.context,
      path: P, path_word: pathWord,
      sites: sites, words: words, spans: spans,
      madd: madd, qalqalah: qalqalah, gemination: gemination,
      ll: ll, ms: now() - t0,
    };
  }

  // ---- step 9 and the flags of steps 11 to 14, at one set ----
  function flagsAt(result, calibration, context, set, optIn, wordSet) {
    var cal = calibrationOf(calibration);
    var ctx = contextOf(cal, context);
    if (!result || !ctx) return null;
    set = set || DEFAULT_SET;
    wordSet = wordSet || set;
    optIn = optIn || [];
    var P = result.path, pathWord = result.path_word;
    var flags = [];
    var siteCal = ctx.sites || {};
    var order = Array.isArray(cal.classes) ? cal.classes : [];

    // Step 9. A class is flagged when its status lets it show and its fused value is greater than
    // its threshold (equal is not flagged). The site's class is the flagged class with the largest
    // fused value; on a tie the one that comes first in the calibration's classes.
    var mustFlag = [];
    var sites = (result.sites || []).map(function (site) {
      var classes = [], siteClass = null;
      order.forEach(function (cls) {
        var held = site.classes[cls], c = siteCal[cls];
        if (!held || !c) return;
        var threshold = c.thresholds ? c.thresholds[set] : undefined;
        if (!showsAt(c.status, cls, optIn) || !isNum(threshold) || !(held.fused > threshold)) return;
        classes.push(cls);
        if (siteClass === null || held.fused > site.classes[siteClass].fused) siteClass = cls;
      });
      if (siteClass !== null) {
        var best = site.classes[siteClass];
        mustFlag.push([site.i, siteClass]);
        flags.push({
          kind: "site", i: site.i, word: site.word, class: siteClass, window: site.window,
          alternative: best.alternative, value: best.fused, status: siteCal[siteClass].status,
          set: set, threshold: siteCal[siteClass].thresholds[set], label: best.label, classes: classes,
        });
      }
      return { i: site.i, classes: classes, site_class: siteClass };
    });

    // Step 11. The count from the cuts, flagged when it is not one of the vowel's counts.
    var maddCal = ctx.madd || {};
    var cutsOf = function (cls) {
      var preset = maddCal.preset_cuts ? maddCal.preset_cuts[set] : null;
      var plain = maddCal.cuts || {};
      return (preset && preset[cls]) || plain[cls] || (preset && preset.free) || plain.free || null;
    };
    var lazim = maddCal.cuts && maddCal.cuts.lazim ? maddCal.cuts.lazim : {};
    var madd = result.madd.items.map(function (item) {
      var cuts = cutsOf(item.class), count = null;
      if (item.ratio !== null && cuts && isNum(cuts["2|4"]) && isNum(cuts["4|6"])) {
        var low = cuts["2|4"];
        var high = cuts["4|6"] > low ? cuts["4|6"] : low;
        count = item.ratio < low ? STOP_COUNTS[0] : item.ratio < high ? STOP_COUNTS[1] : STOP_COUNTS[2];
      }
      var shows = showsAt(maddCal.status, "madd", optIn) &&
        (item.class !== "lazim" || showsAt(lazim.status, "lazim", optIn));
      var flagged = shows && count !== null && item.scoring.indexOf(count) < 0;
      if (flagged) {
        flags.push({
          kind: "madd", i: item.i, word: pathWord[item.i], class: item.class, window: [P[item.i]],
          alternative: null, value: item.ratio, status: item.class === "lazim" ? lazim.status : maddCal.status,
          set: set, threshold: cuts, count: count, scoring: item.scoring, aared_at_stop: item.aared_at_stop,
        });
      }
      return { i: item.i, count: count, flagged: flagged };
    });

    // Steps 12 and 13. Flagged when the probability is below the set's tau, else the plain tau.
    var below = function (kind, block, list, valueKey) {
      block = block || {};
      var tau = block.preset_tau && isNum(block.preset_tau[set]) ? block.preset_tau[set] : block.tau;
      var shows = showsAt(block.status, kind, optIn);
      return list.map(function (item) {
        var value = item[valueKey];
        var flagged = shows && value !== null && isNum(tau) && value < tau;
        if (flagged) {
          flags.push({
            kind: kind, i: item.i, word: pathWord[item.i], class: kind, window: [P[item.i]],
            alternative: null, value: value, status: block.status, set: set, threshold: tau,
          });
        }
        return { i: item.i, flagged: flagged };
      });
    };
    var qalqalah = below("qalqalah", ctx.qalqalah, result.qalqalah, "p_burst");
    var gemination = below("gemination", ctx.gemination, result.gemination, "p_held");

    // Step 14. Flagged when the word's value is at least the larger of the set's tau and the floor.
    var words = null;
    if (result.words && ctx.word) {
      var preset = ctx.word.presets ? ctx.word.presets[wordSet] : null;
      var tau = preset && isNum(preset.tau) ? preset.tau : null;
      if (tau !== null && isNum(ctx.word.floor) && ctx.word.floor > tau) tau = ctx.word.floor;
      var wordShows = showsAt(ctx.word.status, "word", optIn);
      words = result.words.map(function (w) {
        if (tau === null) return { word: w.word, flagged: null }; // the word block has no such set
        var flagged = wordShows && w.fused !== null && w.fused >= tau;
        if (flagged) {
          flags.push({
            kind: "word", i: w.i, word: w.word, class: w.class, window: w.window,
            alternative: w.alternative, value: w.fused, status: ctx.word.status, set: wordSet,
            threshold: tau, label: w.label,
          });
        }
        return { word: w.word, flagged: flagged };
      });
    }

    var rank = { site: 0, madd: 1, qalqalah: 2, gemination: 3, word: 4 };
    flags.sort(function (x, y) { return x.i - y.i || rank[x.kind] - rank[y.kind]; });
    return {
      set: set, word_set: wordSet, sites: sites, must_flag: mustFlag, madd: madd,
      qalqalah: qalqalah, gemination: gemination, words: words, flags: flags,
    };
  }

  // ---- run: compute, then the flags of the set, in the shape of the vectors ----
  function run(input) {
    input = input || {};
    var result = compute(input);
    if (!result) return null;
    var set = input.set || DEFAULT_SET;
    var optIn = input.optIn || [];
    var sets = [set].concat((input.sets || []).filter(function (s) { return s !== set; }));

    result.set = set;
    result.must_flag = {};
    (result.sites || []).forEach(function (s) { s.flagged = {}; });
    (result.words || []).forEach(function (w) { w.flagged = {}; });
    result.madd.items.forEach(function (m) { m.count = {}; m.flagged = {}; });
    result.qalqalah.forEach(function (q) { q.flagged = {}; });
    result.gemination.forEach(function (g) { g.flagged = {}; });

    sets.forEach(function (name) {
      var at = flagsAt(result, input.calibration, input.context, name, optIn, name === set ? input.wordSet : null);
      if (!at) return;
      result.must_flag[name] = at.must_flag;
      at.sites.forEach(function (s, k) { result.sites[k].flagged[name] = { classes: s.classes, site_class: s.site_class }; });
      if (at.words) at.words.forEach(function (w, k) { result.words[k].flagged[name] = w.flagged; });
      at.madd.forEach(function (m, k) { result.madd.items[k].count[name] = m.count; result.madd.items[k].flagged[name] = m.flagged; });
      at.qalqalah.forEach(function (q, k) { result.qalqalah[k].flagged[name] = q.flagged; });
      at.gemination.forEach(function (g, k) { result.gemination[k].flagged[name] = g.flagged; });
      if (name === set) result.flags = at.flags;
    });
    if (!result.flags) result.flags = [];
    return result;
  }

  globalThis.HFEngine = {
    run: run,
    compute: compute,
    flagsAt: flagsAt,
    showsAt: showsAt,
    prepareHeads: prepareHeads,
    ctcLogLikelihood: ctcLogLikelihood,
  };
})();

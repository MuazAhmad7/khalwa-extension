// Recognises the Quran's text on any page: which words of the page are which words of which
// ayah. A plain script (globalThis.HFFind), used by adapt.js on sites other than quran.com.
//
// How: the Quran is written in several ways (Uthmani, plain, IndoPak, with or without marks)
// that differ in vowels, in the long letters and in letters doubled inside a word. What they
// share is the run of consonants. So the page's Arabic and the Quran (quran-index.json, made from
// quran.com's text by tools/build-quran-index.py) are both reduced to that run, and the page's
// run is laid along the Quran's: a stretch of SEED letters found there is followed both ways,
// past a letter that differs here and there, for as long as the two agree. A stretch counts
// when it is long enough to be no accident. Only where a thing is written is decided here,
// never whether it was recited rightly.
(function (scope) {
  if (scope.HFFind) return;

  // The consonants, each with the letters that write it in any script. Everything else (the
  // alef, waw and ya, the hamza, every mark) is left out on both sides.
  const GROUPS = {
    a: "ب", b: "ت", c: "ث", d: "ج", e: "ح", f: "خ", g: "د", h: "ذ", i: "ر", j: "ز",
    k: "س", l: "ش", m: "ص", n: "ض", o: "ط", p: "ظ", q: "ع", r: "غ", s: "ف", t: "ق",
    u: "كکڪ", v: "ل", w: "م", x: "نں", y: "هةہھۃۀۂە",
  };
  const CODE = new Map();
  for (const [code, letters] of Object.entries(GROUPS)) for (const ch of letters) CODE.set(ch, code.charCodeAt(0) - 96);
  // A letter of the Arabic script (of a word, as against a mark or a sign standing alone).
  const isLetter = (c) => (c >= 0x0621 && c <= 0x064a) || (c >= 0x0671 && c <= 0x06d3) || c === 0x06d5;
  const isArabic = (c) => (c >= 0x0600 && c <= 0x06ff) || (c >= 0x0750 && c <= 0x077f) || (c >= 0x08a0 && c <= 0x08ff) || (c >= 0xfb50 && c <= 0xfdff) || (c >= 0xfe70 && c <= 0xfeff);

  const SEED = 11; // letters that must agree exactly before a place is tried (26^11 still fits a number)
  const LOOK = 5; // after a letter that differs, this many must agree again
  const MIN_RUN = 22; // agreeing letters before a stretch counts
  const B36 = "0123456789abcdefghijklmnopqrstuvwxyz";

  // data: the parsed quran-index.json.
  function load(data) {
    const n = data.letters.length;
    const letters = new Uint8Array(n);
    for (let i = 0; i < n; i++) letters[i] = data.letters.charCodeAt(i) - 96;
    const words = data.wordLetters.length;
    const wordStart = new Int32Array(words + 1);
    for (let w = 0; w < words; w++) wordStart[w + 1] = wordStart[w] + B36.indexOf(data.wordLetters[w]);
    const ayahs = data.ayahWords.length / 2;
    const ayahStart = new Int32Array(ayahs + 1);
    for (let a = 0; a < ayahs; a++) ayahStart[a + 1] = ayahStart[a] + B36.indexOf(data.ayahWords[2 * a]) * 36 + B36.indexOf(data.ayahWords[2 * a + 1]);
    const surahStart = new Int32Array(115);
    for (let s = 0; s < 114; s++) surahStart[s + 1] = surahStart[s] + data.surahAyahs[s];
    // Every stretch of SEED letters, and where it is.
    const seeds = new Map();
    const top = Math.pow(26, SEED - 1);
    let key = 0;
    for (let i = 0; i < n; i++) {
      if (i >= SEED) key -= (letters[i - SEED] - 1) * top;
      key = key * 26 + (letters[i] - 1);
      if (i < SEED - 1) continue;
      const at = i - SEED + 1;
      const had = seeds.get(key);
      if (had === undefined) seeds.set(key, at);
      else if (typeof had === "number") seeds.set(key, [had, at]);
      else had.push(at);
    }
    return { letters, wordStart, ayahStart, surahStart, seeds, top, words, ayahs };
  }

  // The last entry of a rising table that is not above x.
  function under(table, x) {
    let lo = 0;
    let hi = table.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (table[mid] <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // Follows the two runs from (p, q) in one direction for as long as they agree, stepping past
  // one or two letters that differ when the next LOOK agree again. Returns the pairs it made.
  function follow(P, Q, p, q, dir, pEnd, into) {
    const pOk = (i) => (dir > 0 ? i < pEnd : i >= pEnd);
    const qOk = (i) => i >= 0 && i < Q.length;
    const agree = (a, b) => {
      for (let k = 0; k < LOOK; k++) {
        if (!pOk(a + k * dir) || !qOk(b + k * dir) || P[a + k * dir] !== Q[b + k * dir]) return false;
      }
      return true;
    };
    let made = 0;
    for (;;) {
      if (!pOk(p) || !qOk(q)) break;
      if (P[p] === Q[q]) {
        into.push(p, q);
        made++;
        p += dir;
        q += dir;
        continue;
      }
      if (agree(p + dir, q + dir)) (p += dir), (q += dir);
      else if (agree(p + dir, q)) p += dir;
      else if (agree(p, q + dir)) q += dir;
      else if (agree(p + 2 * dir, q)) p += 2 * dir;
      else if (agree(p, q + 2 * dir)) q += 2 * dir;
      else break;
    }
    return { p, q, made };
  }

  // nodes: the page's text nodes in order. Returns the words found:
  // [{ node, start, end, surah, ayah, word (from 1), whole }], `whole` when every word of that
  // ayah was found on the page.
  function scan(nodes, index) {
    // 1. The page's run, each letter with where it stands, and the page's words (tokens).
    const P = [];
    const at = []; // token of each letter
    const tokens = []; // { node, start, end, arabic }
    let last = 0;
    for (const node of nodes) {
      const text = node.nodeValue;
      let token = null;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        const space = c <= 0x20 || c === 0xa0 || c === 0x200b || c === 0x202f || c === 0x3000;
        if (space) {
          token = null;
          continue;
        }
        if (!token) {
          token = { node, start: i, end: i + 1, arabic: false, votes: null, word: -1 };
          tokens.push(token);
          last = 0; // a letter doubled inside a word is written once; across two words, twice
        }
        token.end = i + 1;
        if (!isArabic(c)) continue;
        if (isLetter(c)) token.arabic = true;
        const code = CODE.get(text[i]);
        if (!code || code === last) continue;
        last = code;
        P.push(code);
        at.push(tokens.length - 1);
      }
    }
    const n = P.length;
    if (n < MIN_RUN) return [];
    const Q = index.letters;

    // 2. Stretches of the page's run that are stretches of the Quran's.
    const pairs = []; // p, q, p, q, ...
    let key = 0;
    let filled = 0; // letters in the key
    let from = 0; // the page's run before here is settled
    let lastQ = -1;
    for (let i = 0; i < n; i++) {
      if (filled === SEED) key -= (P[i - SEED] - 1) * index.top;
      else filled++;
      key = key * 26 + (P[i] - 1);
      if (filled < SEED) continue;
      const p0 = i - SEED + 1;
      if (p0 < from) continue;
      const found = index.seeds.get(key);
      if (found === undefined) continue;
      let best = null;
      for (const q0 of typeof found === "number" ? [found] : found) {
        const made = [];
        const back = follow(P, Q, p0 - 1, q0 - 1, -1, from, made);
        const on = follow(P, Q, p0, q0, 1, n, made);
        const count = back.made + on.made;
        // The longest wins; of two as long, the one that goes on from the stretch before.
        const near = lastQ >= 0 && q0 >= lastQ ? q0 - lastQ : Infinity;
        if (!best || count > best.count || (count === best.count && near < best.near)) best = { count, near, made, end: on.p, qEnd: on.q };
      }
      if (best && best.count >= MIN_RUN) {
        for (const x of best.made) pairs.push(x);
        from = best.end;
        lastQ = best.qEnd;
        // The key starts again after the stretch.
        i = best.end - 1;
        filled = 0;
        key = 0;
      }
    }
    if (!pairs.length) return [];

    // 3. Each of the page's words takes the Quran word most of its letters fell in.
    for (let k = 0; k < pairs.length; k += 2) {
      const t = tokens[at[pairs[k]]];
      const w = under(index.wordStart, pairs[k + 1]);
      if (!t.votes) t.votes = new Map();
      t.votes.set(w, (t.votes.get(w) || 0) + 1);
    }
    let prev = null; // the last word given, and its place among the tokens
    for (let k = 0; k < tokens.length; k++) {
      const t = tokens[k];
      if (!t.votes) continue;
      let top = -1;
      let most = 0;
      for (const [w, count] of t.votes) if (count > most || (count === most && w < top)) (top = w), (most = count);
      t.word = top;
      // Words between two found ones that have none of the shared letters (a word of long
      // letters only) are the Quran's words between, when there are as many.
      if (prev && top > prev.word + 1) {
        const between = [];
        for (let j = prev.k + 1; j < k; j++) if (tokens[j].arabic && tokens[j].word < 0) between.push(tokens[j]);
        let free = 0;
        for (let w = prev.word + 1; w < top; w++) if (index.wordStart[w + 1] === index.wordStart[w]) free++;
        if (between.length === top - prev.word - 1 && free === between.length) between.forEach((b, j) => (b.word = prev.word + 1 + j));
      }
      prev = { word: top, k };
    }

    // 4. The ayahs: whole when every word that has letters was found.
    const out = [];
    const have = new Map(); // ayah -> set of its words found
    for (const t of tokens) {
      if (t.word < 0) continue;
      const a = under(index.ayahStart, t.word);
      if (!have.has(a)) have.set(a, new Set());
      have.get(a).add(t.word);
      out.push({ node: t.node, start: t.start, end: t.end, g: t.word, a });
    }
    const whole = new Set();
    for (const [a, set] of have) {
      let ok = true;
      for (let w = index.ayahStart[a]; w < index.ayahStart[a + 1] && ok; w++) if (!set.has(w) && index.wordStart[w + 1] > index.wordStart[w]) ok = false;
      if (ok) whole.add(a);
    }
    return out.map((t) => {
      const s = under(index.surahStart, t.a);
      return { node: t.node, start: t.start, end: t.end, surah: s + 1, ayah: t.a - index.surahStart[s] + 1, word: t.g - index.ayahStart[t.a] + 1, whole: whole.has(t.a) };
    });
  }

  scope.HFFind = { load, scan, isArabic };
})(globalThis);

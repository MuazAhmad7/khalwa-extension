// Following a recitation in the text: which ayah, and which word of it, is being recited now.
//
// The listening model gives a row of log-probabilities over its sounds every 40 ms. It does
// not say which ayah that is, or whether it is Qur'an at all. This file works that out from
// the rows and the expected sounds of every ayah (the SDK's model.reference):
//
//   Locator   lays every sound heard along the whole Qur'an and names a place once enough
//             sounds fit it and no other place comes close. Speech that is not Qur'an names none.
//   Lattice   one running best-path search over a stretch of text, with a filler state for
//             anything that is not the text (silence, talk).
//   Tracker   turns the lattice's best path into a word to show, or nothing when unsure.
//   Follower  a tracker that is started, and started again, wherever the locator finds the
//             recitation.
//
// It only follows the place. It never says that anything was recited wrong or right.
//
// Ported from Taraweeh Live (https://github.com/fazals3/taraweeh-live), locate.py, lattice.py
// and tracker.py, copyright (c) 2026 Fazal Shaikh, MIT licence (see NOTICE). What a masjid's
// prayer needs (Al-Fatiha, the takbir, tonight's portion) is left out; the search and the
// showing rules are the same, with their numbers as measured there.
(() => {
  "use strict";

  const ROW_MS = 40;
  const NEG = -1e9;
  const CLOSED = 1e9;

  // ---------- The text ----------

  // ayahs: [[surah, ayah, units, wordCount], ...] in mushaf order, the units as model.reference
  // gives them (token ids, with the word bar between words). tokens: { blank, wordBar, names }.
  function buildText(ayahs, tokens) {
    const bar = tokens.wordBar;
    let total = 0;
    for (const a of ayahs) for (const u of a[2]) if (u !== bar) total++;
    const n = ayahs.length;
    const text = {
      blank: tokens.blank,
      wordBar: bar,
      classes: tokens.count || (tokens.names ? tokens.names.length : 38),
      names: tokens.names || [],
      count: n,
      units: new Uint8Array(total), // every sound of the Qur'an in order, without word bars
      ayahOf: new Uint16Array(total), // the ayah (index) each sound belongs to
      wordIn: new Uint16Array(total), // and its word in that ayah, from 0
      first: new Int32Array(n + 1), // where each ayah's sounds begin
      wordFirst: new Int32Array(n + 1), // each ayah's first word, counted through the whole text
      surah: new Uint8Array(n),
      ayah: new Uint16Array(n),
      byKey: new Map(),
      index(surah, ayah) {
        const i = this.byKey.get(surah * 1000 + ayah);
        return i === undefined ? -1 : i;
      },
    };
    let at = 0;
    let words = 0;
    for (let i = 0; i < n; i++) {
      const [s, a, units] = ayahs[i];
      text.surah[i] = s;
      text.ayah[i] = a;
      text.byKey.set(s * 1000 + a, i);
      text.first[i] = at;
      text.wordFirst[i] = words;
      let word = 0;
      let any = false;
      for (const u of units) {
        if (u === bar) {
          if (any) word++;
          any = false;
          continue;
        }
        text.units[at] = u;
        text.ayahOf[at] = i;
        text.wordIn[at] = word;
        at++;
        any = true;
      }
      words += word + (any ? 1 : 0);
    }
    text.first[n] = at;
    text.wordFirst[n] = words;
    return text;
  }

  // The strongest sound of a row.
  function argmax(row, off, classes) {
    let best = 0;
    let top = row[off];
    for (let t = 1; t < classes; t++) {
      if (row[off + t] > top) {
        top = row[off + t];
        best = t;
      }
    }
    return best;
  }

  // ---------- Locator ----------
  // Measured by Taraweeh Live on 23 recorded nights: with 12 sounds and a lead of 8 the place is
  // named about 3.4 s after a run's first sound, and no wrong place was named. Speech that is not
  // Qur'an scores 6 at most; what a talk or a dua quotes of it can score more, and is Qur'an.

  const MIN_SOUNDS = 12; // sounds that fit a place, less those that do not, before it is named
  const MIN_LEAD = 8; // and this many more than the best place elsewhere
  const SAME_PLACE_UNITS = 24; // a place this close to the best one is the same place
  const MOST_SOUNDS = 48; // what a run keeps of its score at a sound that does not fit

  // Local alignment of the sounds heard against the whole text, one sound at a time: +1 for a
  // sound that fits, -1 for one that does not, is extra or is missing. Nothing is searched again:
  // every place keeps the score of the best run of sounds ending there.
  class Locator {
    constructor(text) {
      this.text = text;
      const n = text.units.length;
      this.score = new Int32Array(n);
      this.origin = new Int32Array(n); // the sound each place's run began at
      this.began = new Float64Array(n); // and when
      // No run crosses from Al-Fatiha into Al-Baqarah.
      const second = text.index(2, 1);
      this.barrier = second < 0 ? -1 : text.first[second];
      this.last = text.blank;
      this.best = -1;
      this.top = 0;
      this.rival = 0;
      this.clean = true;
    }

    // Forgets what was heard: the tracker has the place.
    reset() {
      if (this.clean) return;
      this.score.fill(0);
      this.best = -1;
      this.top = 0;
      this.rival = 0;
      this.clean = true;
    }

    // Takes one row of the model. True when it began a new sound.
    hear(row, off, nowMs) {
      const text = this.text;
      let token = argmax(row, off, text.classes);
      if (token === text.wordBar) token = text.blank;
      const fresh = token !== text.blank && token !== this.last;
      this.last = token;
      if (fresh) {
        this._sound(token, nowMs);
        this.clean = false;
      }
      return fresh;
    }

    // One heard sound for every place of the text.
    _sound(token, now) {
      const { score, origin, began, barrier } = this;
      const units = this.text.units;
      const n = score.length;
      let beforeS = 0, beforeO = 0, beforeT = now; // the place before this one, as it was
      let leftS = 0, leftO = 0, leftT = now; // and as it is now
      let top = 0, best = -1;
      for (let j = 0; j < n; j++) {
        const oldS = score[j], oldO = origin[j], oldT = began[j];
        if (j === barrier) beforeS = leftS = 0;
        const gain = units[j] === token ? 1 : -1;
        let fits = gain > 0;
        let s, o, t;
        if (beforeS > 0) {
          // the next sound of a run
          s = beforeS + gain; o = beforeO; t = beforeT;
        } else {
          // or a run that begins here
          s = gain; o = j; t = now;
        }
        if (oldS - 1 > s) {
          // a sound the text does not have
          s = oldS - 1; o = oldO; t = oldT; fits = false;
        }
        if (leftS - 1 > s) {
          // a sound of the text that was not heard
          s = leftS - 1; o = leftO; t = leftT; fits = false;
        }
        if (s <= 0) s = 0;
        else if (s > MOST_SOUNDS && !fits) s = MOST_SOUNDS; // a long run keeps this much through an error
        score[j] = s; origin[j] = o; began[j] = t;
        if (s > top) {
          top = s; best = j;
        }
        beforeS = oldS; beforeO = oldO; beforeT = oldT;
        leftS = s; leftO = o; leftT = t;
      }
      let rival = 0;
      const lo = best - SAME_PLACE_UNITS, hi = best + SAME_PLACE_UNITS;
      for (let j = 0; j < n; j++) if ((j < lo || j > hi) && score[j] > rival) rival = score[j];
      this.best = best;
      this.top = top;
      this.rival = rival;
    }

    // The place the sounds heard so far name, or null while no place stands out.
    find(minSounds = MIN_SOUNDS, minLead = MIN_LEAD) {
      if (this.top < minSounds || this.top - this.rival < minLead) return null;
      const text = this.text;
      const end = this.best, first = this.origin[end];
      return {
        ayah: text.ayahOf[end], // index into the text's ayahs
        word: text.wordIn[end],
        fromAyah: text.ayahOf[first],
        fromWord: text.wordIn[first],
        fromMs: this.began[end],
        score: this.top,
        lead: this.top - this.rival,
      };
    }
  }

  // ---------- Lattice ----------
  // Costs, in nats, as tuned by Taraweeh Live on a masjid's recordings.

  const FLOOR = -4.0; // the most a row can cost a text state: one wrong, missing or extra sound
  const FILLER_BETA = 2.0; // what the filler pays for a row of sound (silence is free)
  const EXIT_WORD_END = 3.0; // leaving the text at the end of a word
  const EXIT_MID_WORD = 5.0; // leaving it inside a word
  const GOOD_LOG_PROB = Math.log(0.5); // a sound counts as heard when its token had at least this

  // chains: [{ units, unitWord, words, freeExit }], unitWord counting the chain's own words from 0.
  class Lattice {
    constructor(chains, blank, wordBar, classes) {
      this.blank = blank;
      this.wordBar = wordBar;
      this.classes = classes;
      let n = 0;
      for (const c of chains) n += 2 * c.units.length + 1;
      this.n = n;
      this.base = []; // first state of each chain
      this.wordBase = []; // first word of each chain, counted through all chains
      this.code = new Uint32Array(n); // unit (1), may step from the state before (2), may skip the blank before it (4), token above
      this.chainOf = new Int16Array(n);
      this.wordOf = new Int32Array(n);
      this.entryCost = new Float64Array(n).fill(CLOSED);
      this.exitCost = new Float64Array(n);
      const entryState = [];
      let at = 0;
      let words = 0;
      chains.forEach((chain, c) => {
        this.base.push(at);
        this.wordBase.push(words);
        const { units, unitWord } = chain;
        const m = units.length;
        const start = at;
        for (let i = 0; i <= m; i++) {
          // the blank before sound i (or the closing blank when i == m). A pause belongs to the
          // word just recited: the highlight moves on only when the next word's first sound is heard.
          this.code[at] = (i > 0 ? 2 : 0) | (blank << 3);
          this.chainOf[at] = c;
          this.wordOf[at] = words + unitWord[Math.max(i - 1, 0)];
          const atWordEnd = i === m || (i > 0 && unitWord[i] !== unitWord[i - 1]);
          this.exitCost[at] = atWordEnd ? EXIT_WORD_END : EXIT_MID_WORD;
          at++;
          if (i === m) break;
          const skip = i > 0 && units[i] !== units[i - 1];
          this.code[at] = 1 | 2 | (skip ? 4 : 0) | (units[i] << 3);
          this.chainOf[at] = c;
          this.wordOf[at] = words + unitWord[i];
          if (i === 0 || unitWord[i] !== unitWord[i - 1]) entryState.push(at); // a word's first sound: where the path may enter
          const lastOfWord = i === m - 1 || unitWord[i + 1] !== unitWord[i];
          this.exitCost[at] = lastOfWord ? EXIT_WORD_END : EXIT_MID_WORD;
          at++;
        }
        // The first state of all has nothing before it to step from.
        if (start === 0) this.code[0] &= ~2;
        if (chain.freeExit) {
          // Leaving the last word of a phrase is free: it ends there.
          this.exitCost[at - 1] = 0;
          this.exitCost[at - 2] = 0;
        }
        words += chain.words;
      });
      this.words = words;
      this.entryState = Int32Array.from(entryState);

      this.score = new Float64Array(n).fill(NEG);
      this.next = new Float64Array(n);
      this.filler = 0;
      this.frame = 0;
      // What each state's best path carries with it: the word and the frame it entered the text
      // at, the sounds it has walked since, and how many of those were heard.
      this.entryWord = new Int32Array(n);
      this.entryFrame = new Int32Array(n);
      this.walked = new Int32Array(n);
      this.good = new Int32Array(n);
      this._entryWord = new Int32Array(n);
      this._entryFrame = new Int32Array(n);
      this._walked = new Int32Array(n);
      this._good = new Int32Array(n);
      this.emit = new Float64Array(classes);
      this.heard = new Uint8Array(classes);
    }

    // wordCosts[k]: the cost of entering the text at word k (a large value closes it).
    setEntryCosts(wordCosts) {
      const { entryState, entryCost, wordOf } = this;
      for (let k = 0; k < entryState.length; k++) entryCost[entryState[k]] = wordCosts[wordOf[entryState[k]]];
    }

    // Advances one 40 ms row. Returns the best state, or -1 for the filler.
    step(row, off) {
      const { n, code, wordOf, entryCost, exitCost, score, next, emit, heard, classes, blank: B } = this;
      // The model rarely writes the word bar in connected recitation: treat it as blank.
      const lb = row[off + B], lw = row[off + this.wordBar];
      const hi = lb > lw ? lb : lw;
      const blank = hi + Math.log(Math.exp(lb - hi) + Math.exp(lw - hi));
      let max = -Infinity;
      for (let t = 0; t < classes; t++) {
        const v = row[off + t];
        if (v > max) max = v;
        emit[t] = v > FLOOR ? v : FLOOR;
        heard[t] = v >= GOOD_LOG_PROB ? 1 : 0;
      }
      emit[B] = blank > FLOOR ? blank : FLOOR;
      const fillerEmit = max - FILLER_BETA * (1 - Math.exp(blank));

      const eW = this.entryWord, eF = this.entryFrame, wk = this.walked, gd = this.good;
      const nW = this._entryWord, nF = this._entryFrame, nK = this._walked, nG = this._good;
      const filler = this.filler, frame = this.frame;
      // The two states before this one: their scores and what their paths carry.
      let s1 = NEG, s2 = NEG;
      let w1 = 0, f1 = 0, k1 = 0, g1 = 0, w2 = 0, f2 = 0, k2 = 0, g2 = 0;
      let leave = -Infinity; // the best score the path can leave the text with
      let high = -Infinity; // the best new score
      let bestState = 0;
      for (let i = 0; i < n; i++) {
        const c = code[i];
        const t = c >>> 3;
        const s0 = score[i];
        const w0 = eW[i], f0 = eF[i], k0 = wk[i], g0 = gd[i];
        const out = s0 - exitCost[i];
        if (out > leave) leave = out;

        // Stay, step from the state before, skip the blank before it, or enter from the filler,
        // tried in that order: a later one wins only when strictly better.
        let best = s0, w = w0, f = f0, k = k0, g = g0, moved = 0;
        if (c & 2 && s1 > best) {
          best = s1; w = w1; f = f1; k = k1; g = g1; moved = 1;
        }
        if (c & 4 && s2 > best) {
          best = s2; w = w2; f = f2; k = k2; g = g2; moved = 1;
        }
        const fromFiller = filler - entryCost[i];
        if (fromFiller > best) {
          best = fromFiller; w = wordOf[i]; f = frame; k = 0; g = 0; moved = 1;
        }
        const now = best + emit[t];
        if (now > high) {
          high = now;
          bestState = i; // the first of equal best states wins
        }
        next[i] = now;
        // Arriving at a sound counts one sound walked, and one heard.
        const unit = moved & c & 1;
        nW[i] = w; nF[i] = f; nK[i] = k + unit; nG[i] = g + (unit & heard[t]);

        s2 = s1; w2 = w1; f2 = f1; k2 = k1; g2 = g1;
        s1 = s0; w1 = w0; f1 = f0; k1 = k0; g1 = g0;
      }
      let newFiller = fillerEmit + (leave > filler ? leave : filler);
      const top = newFiller > high ? newFiller : high;
      // Keep the numbers small; only differences matter.
      newFiller -= top;
      high -= top;
      for (let i = 0; i < n; i++) next[i] -= top;
      this.score = next; this.next = score;
      this.entryWord = nW; this._entryWord = eW;
      this.entryFrame = nF; this._entryFrame = eF;
      this.walked = nK; this._walked = wk;
      this.good = nG; this._good = gd;
      this.filler = newFiller;
      this.frame = frame + 1;
      return high > newFiller ? bestState : -1;
    }
  }

  // ---------- Tracker ----------
  // The rule: when unsure, show nothing. A word shows only after enough of the text has been
  // heard since the path entered it, and the further the entry was from the expected place,
  // the more it takes.

  // Entry costs by distance from the expected place (nats).
  const COST_CURSOR = 2.0; // the expected word, or the start of its ayah
  const COST_PREVIOUS_AYAH = 3.0; // the start of the ayah before (reciting the last ayah again)
  const COST_NEAR_AYAH = 5.0; // an ayah start within NEAR_AYAHS_BACK..NEAR_AYAHS_AHEAD
  const COST_NEAR_WORD = 7.0; // any word within NEAR_WORDS_BACK..NEAR_WORDS_AHEAD
  const COST_ANY_AYAH = 12.0; // any ayah start in the stretch
  const COST_ANY_WORD = 16.0; // any word in the stretch
  const NEAR_AYAHS_BACK = 5, NEAR_AYAHS_AHEAD = 3;
  const NEAR_WORDS_BACK = 30, NEAR_WORDS_AHEAD = 60;
  const COST_PHRASE = 2.0;

  // How many heard sounds it takes to show, by where the path entered.
  const SHOW_AT_CURSOR = 8;
  const SHOW_NEAR = 12;
  const SHOW_FAR = 40; // a jump far from the expected place: look-alike ayahs match for a while
  const MIN_COVERAGE = 0.7; // heard sounds / sounds walked since entry
  const MIN_COVERAGE_FAR = 0.85;

  // Before a new place is shown it must lead every other place by this much beyond what the
  // expected position alone gives it: a shared opening decides nothing.
  const RIVAL_MARGIN = 4.0;
  const RIVAL_WORDS = 5; // states this close to the best one are the same place
  const NEW_AYAH_UNITS = 3; // sounds of a new ayah before the highlight turns to it

  const HIDE_OFF_TEXT_MS = 2500; // the path has been off trusted text this long
  const HIDE_UNTRUSTED_MS = 5000; // on the text at a place not yet trusted (a repeat, a correction) this long
  const HIDE_NO_PROGRESS_MS = 6000; // on the text but nothing new heard for this long (when nothing says whether there is a voice)
  // The model writes a sound once, when it starts: a held madd is as empty in its rows as a
  // pause. With the voice known, a pause is counted in quiet time only.
  const HIDE_QUIET_MS = 2500; // nothing new heard, and this much of the time since without a voice
  const HIDE_QUIET_INSIDE_AYAH_MS = 5000; // the same when the path stands inside an ayah
  const HIDE_VOICED_MS = 20000; // nothing new heard for this long, voice or not
  const SHOW_AFTER_PAUSE = 8; // heard sounds before the place returns after a pause
  const CURSOR_AFTER_UNITS = 30; // sustained following before the expected place moves

  // What is said around a recitation without being an ayah where it is said, in the model's
  // own sounds (as Taraweeh Live took them from recordings). They explain that audio so it is
  // never forced onto the text. The basmalah is read from the text itself (1:1).
  const ISTIADHA = "ء a ع uu ذ u ب i ل aa ه i م i ن a ش a ي ط aa ن i ر a ج ii م";

  function phraseUnits(text) {
    const out = [];
    const id = new Map(text.names.map((name, i) => [name, i]));
    const said = ISTIADHA.split(" ").map((t) => id.get(t));
    if (said.every((t) => t !== undefined)) out.push(Uint8Array.from(said));
    const first = text.index(1, 1);
    if (first >= 0) out.push(text.units.slice(text.first[first], text.first[first + 1]));
    return out;
  }

  class Tracker {
    // Follows the ayahs lo..hi (indexes into the text), expecting the given word of startAyah.
    constructor(text, lo, hi, startAyah, startWord = 0) {
      this.text = text;
      this.lo = lo;
      this.hi = hi;
      const u0 = text.first[lo], u1 = text.first[hi + 1];
      const w0 = text.wordFirst[lo];
      const nWords = text.wordFirst[hi + 1] - w0;
      this.nPortion = nWords;
      const unitWord = new Int32Array(u1 - u0);
      for (let j = u0; j < u1; j++) unitWord[j - u0] = text.wordFirst[text.ayahOf[j]] - w0 + text.wordIn[j];
      const chains = [{ units: text.units.subarray(u0, u1), unitWord, words: nWords, freeExit: false }];
      // With Al-Fatiha in the stretch the basmalah is its first ayah, not a phrase.
      const phrases = text._phrases || (text._phrases = phraseUnits(text));
      const hasFatiha = text.surah[lo] === 1;
      phrases.forEach((units, k) => {
        if (k === 1 && hasFatiha) return;
        chains.push({ units, unitWord: new Int32Array(units.length), words: 1, freeExit: true });
      });
      const lat = (this.lattice = new Lattice(chains, text.blank, text.wordBar, text.classes));
      this.nWords = lat.words;

      // Per word of the stretch: its ayah (counted from 0 in the stretch), and whether it ends it.
      this.wordAyah = new Int32Array(nWords);
      this.ayahFirst = new Int32Array(hi - lo + 1);
      for (let a = lo; a <= hi; a++) {
        this.ayahFirst[a - lo] = text.wordFirst[a] - w0;
        for (let w = text.wordFirst[a]; w < text.wordFirst[a + 1]; w++) this.wordAyah[w - w0] = a - lo;
      }
      // Per state: which ayah it lies in and how many of that ayah's sounds the path has
      // walked when it stands there. Phrases count as ayahs of their own after the stretch.
      this.ayahAt = new Int32Array(lat.n);
      this.intoAyah = new Int32Array(lat.n);
      this.isText = new Uint8Array(lat.n);
      const m = u1 - u0;
      for (let k = 0; k <= 2 * m; k++) {
        const unit = Math.min(Math.max((k - 1) >> 1, 0), m - 1);
        const ayah = text.ayahOf[u0 + unit];
        this.ayahAt[k] = ayah - lo;
        this.intoAyah[k] = u0 + unit - text.first[ayah] + 1;
        this.isText[k] = 1;
      }
      for (let k = 2 * m + 1; k < lat.n; k++) {
        this.ayahAt[k] = hi - lo + 1 + lat.chainOf[k];
        this.intoAyah[k] = NEW_AYAH_UNITS;
      }

      this.cursor = Math.min(Math.max(text.wordFirst[startAyah] - w0 + startWord, 0), nWords - 1); // the next expected word
      this.wordCosts = new Float64Array(lat.words);
      this._costsFor = -1;

      this.lastRecitationMs = -1e9; // when the text was last trusted
      this.stepMs = []; // when each row was heard, by the lattice's frame number
      this.visible = false;
      this.shownWord = -1;
      this.shownAyah = -1;
      this.shownFrame = -1; // the entry into the text (frame, word) on show
      this.shownEntry = -1;
      this.lastFrame = -1; // the path as it last was: its entry and the sounds walked
      this.lastEntry = -1;
      this.lastWalked = 0;
      this.lastProgressMs = 0; // when the path last walked a new sound
      this.quietMs = 0; // time without a voice since then
      this.lastTrustedMs = 0; // when the path last met the showing rule
      this.lastGood = 0;
      this.hiddenFrame = -1; // the entry on show when the place was hidden
      this.hiddenEntry = -1;
      this.hiddenGood = 0;
      this.events = [];
    }

    _refreshCosts() {
      if (this._costsFor === this.cursor) return;
      this._costsFor = this.cursor;
      const n = this.nPortion;
      const costs = this.wordCosts.fill(CLOSED);
      const cursor = this.cursor;
      for (let w = 0; w < n; w++) costs[w] = COST_ANY_WORD;
      for (let k = 0; k < this.ayahFirst.length; k++) costs[this.ayahFirst[k]] = COST_ANY_AYAH;
      for (let w = Math.max(0, cursor - NEAR_WORDS_BACK); w < Math.min(n, cursor + NEAR_WORDS_AHEAD + 1); w++) costs[w] = COST_NEAR_WORD;
      const ayah = this.wordAyah[cursor];
      for (let k = Math.max(0, ayah - NEAR_AYAHS_BACK); k < Math.min(this.ayahFirst.length, ayah + NEAR_AYAHS_AHEAD + 1); k++) costs[this.ayahFirst[k]] = COST_NEAR_AYAH;
      if (ayah > 0) costs[this.ayahFirst[ayah - 1]] = COST_PREVIOUS_AYAH;
      costs[this.ayahFirst[ayah]] = COST_CURSOR;
      costs[cursor] = COST_CURSOR;
      for (let w = n; w < costs.length; w++) costs[w] = COST_PHRASE;
      this.lattice.setEntryCosts(costs);
    }

    // Heard sounds required before showing, given where the path entered.
    _needed(entryWord) {
      const cursor = this.cursor;
      const ayah = this.wordAyah[cursor], entryAyah = this.wordAyah[entryWord];
      if (entryWord === cursor || entryWord === this.ayahFirst[ayah] || (ayah > 0 && entryWord === this.ayahFirst[ayah - 1])) return SHOW_AT_CURSOR;
      const near =
        (entryAyah - ayah >= -NEAR_AYAHS_BACK && entryAyah - ayah <= NEAR_AYAHS_AHEAD) ||
        (entryWord - cursor >= -NEAR_WORDS_BACK && entryWord - cursor <= NEAR_WORDS_AHEAD);
      return near ? SHOW_NEAR : SHOW_FAR;
    }

    // True when the best place leads every other place by real evidence, not by where it was expected.
    _clearOfRivals(state) {
      const lat = this.lattice;
      const { wordOf, score } = lat;
      const here = wordOf[state];
      let rival = -1;
      let top = -Infinity;
      for (let i = 0; i < lat.n; i++) {
        if (!this.isText[i]) break;
        const d = wordOf[i] - here;
        if ((d > RIVAL_WORDS || d < -RIVAL_WORDS) && score[i] > top) {
          top = score[i];
          rival = i;
        }
      }
      if (rival < 0) return true;
      const prior = this.wordCosts[lat.entryWord[rival]] - this.wordCosts[lat.entryWord[state]];
      return score[state] - top - Math.max(prior, 0) >= RIVAL_MARGIN;
    }

    // One 40 ms row. nowMs is where the row starts in the audio. speech: whether the row's
    // chunk holds a voice; undefined when not known.
    step(row, off, nowMs, speech) {
      const lat = this.lattice;
      this.stepMs[lat.frame] = nowMs; // when each row of this tracker was heard
      if (speech === false) this.quietMs += ROW_MS;
      this._refreshCosts();
      const state = lat.step(row, off);

      if (state < 0 || !this.isText[state]) {
        // In the filler, or on a phrase.
        if (this.visible && nowMs - this.lastTrustedMs >= HIDE_OFF_TEXT_MS) this._hide(nowMs);
        return;
      }
      const word = lat.wordOf[state];
      const walked = lat.walked[state], good = lat.good[state];
      const entryWord = lat.entryWord[state], entryFrame = lat.entryFrame[state];
      if (entryFrame !== this.lastFrame || entryWord !== this.lastEntry || walked !== this.lastWalked) {
        this.lastFrame = entryFrame;
        this.lastEntry = entryWord;
        this.lastWalked = walked;
        this.lastProgressMs = nowMs;
        this.quietMs = 0;
      }
      this.lastGood = good;
      const sameEntry = this.visible && entryFrame === this.shownFrame && entryWord === this.shownEntry;

      const needed = this._needed(entryWord);
      const coverage = needed >= SHOW_FAR ? MIN_COVERAGE_FAR : MIN_COVERAGE;
      let trusted = good >= needed && good >= coverage * walked;
      if (trusted && !sameEntry) trusted = this._clearOfRivals(state);
      if (!trusted) {
        // On the text but not yet trusted (a fresh entry): keep what is shown briefly, then hide.
        if (this.visible && nowMs - this.lastTrustedMs >= HIDE_UNTRUSTED_MS) this._hide(nowMs);
        return;
      }
      this.lastTrustedMs = nowMs;
      this.lastRecitationMs = nowMs;
      if (good >= CURSOR_AFTER_UNITS) this.cursor = Math.min(word + 1, this.nPortion - 1);

      if (sameEntry) {
        const turning = this.ayahAt[state] !== this.shownAyah && this.intoAyah[state] < NEW_AYAH_UNITS;
        if (word > this.shownWord && !turning) this._show(nowMs, word, entryFrame, entryWord, state);
        else if (this._paused(nowMs, speech, word)) this._hide(nowMs); // a long pause: the place is kept
        return;
      }
      // Not shown yet, or a new entry (a repeat, a jump). After a hide on the same entry (a
      // long pause), it takes as much newly heard text as a fresh start.
      if (entryFrame === this.hiddenFrame && entryWord === this.hiddenEntry && good - this.hiddenGood < SHOW_AFTER_PAUSE) return;
      this._show(nowMs, word, entryFrame, entryWord, state);
    }

    // True when nothing new has been heard for long enough to stop showing.
    _paused(nowMs, speech, word) {
      const idle = nowMs - this.lastProgressMs;
      if (speech === undefined || speech === null) return idle >= HIDE_NO_PROGRESS_MS;
      const endsAyah = word === this.nPortion - 1 || this.wordAyah[word + 1] !== this.wordAyah[word];
      return this.quietMs >= (endsAyah ? HIDE_QUIET_MS : HIDE_QUIET_INSIDE_AYAH_MS) || idle >= HIDE_VOICED_MS;
    }

    // The place of a word of the stretch: its ayah's index in the text, and its number in it.
    placeOf(word) {
      const ayah = this.lo + this.wordAyah[word];
      return { index: ayah, surah: this.text.surah[ayah], ayah: this.text.ayah[ayah], word: word - this.ayahFirst[ayah - this.lo] };
    }

    _show(nowMs, word, entryFrame, entryWord, state) {
      this.visible = true;
      this.shownWord = word;
      this.shownFrame = entryFrame;
      this.shownEntry = entryWord;
      this.shownAyah = this.ayahAt[state];
      // `from`: the word where this run of recitation entered the text, and when. A page
      // that hides the text shows it again from there, not only from the word shown first.
      const from = this.placeOf(entryWord);
      const fromMs = this.stepMs[entryFrame];
      this.events.push({ timeMs: nowMs, visible: true, ...this.placeOf(word), from: { surah: from.surah, ayah: from.ayah, word: from.word, timeMs: fromMs === undefined ? nowMs : fromMs } });
    }

    _hide(nowMs) {
      this.visible = false;
      this.hiddenFrame = this.shownFrame;
      this.hiddenEntry = this.shownEntry;
      this.hiddenGood = this.lastGood;
      this.shownFrame = -1;
      this.shownEntry = -1;
      this.events.push({ timeMs: nowMs, visible: false });
    }
  }

  // ---------- Follower ----------

  const PROGRESS_MS = 500; // the tracker's path walked a new sound this recently: it is following
  const REPLAY_MS = 30000; // rows kept for the tracker that takes over
  const REPLAY_LEAD_MS = 400; // it hears from this long before the first sound of the place found
  const BEHIND_WORDS = 3; // after that it must stand this near the place's last word, or it starts there instead
  const SAME_MOVE_WORDS = 150; // a place this close after the last one found, within SAME_MOVE_MS,
  const SAME_MOVE_MS = 20000; // is the tracker's to show: it is not started again
  const BACK_AYAHS = 3; // a tracker's stretch of text: from this many ayahs before the place
  const AHEAD_WORDS = 400; // to at least this many words after it,
  const ROLL_WORDS = 120; // moved on when the recitation comes this close to its end
  const ROLL_RETRY_MS = 3000;

  // options:
  //   sounds      what a place anywhere in the Qur'an needs before it is taken (default 24: a
  //               video or a stream may be anything, and look-alike openings match for a while)
  //   near        [surah, ayah] the listener is looking at: a place in that surah needs only
  //               nearSounds (default 12)
  //   start       [surah, ayah] to expect the recitation at from the first sound (the ayah a
  //               page is on): it is followed there without being searched for, and searched
  //               for anywhere else as before
  //   onPlace     called with { visible, surah, ayah, word, index, timeMs } whenever what
  //               should show changes (word counts from 0 in its ayah)
  //               `from` { surah, ayah, word, timeMs }: where this run of recitation
  //               entered the text, and when
  class Follower {
    constructor(text, options = {}) {
      this.text = text;
      this.locator = new Locator(text);
      this.sounds = Math.max(options.sounds || 24, MIN_SOUNDS);
      this.nearSounds = Math.max(options.nearSounds || MIN_SOUNDS, MIN_SOUNDS);
      this.onPlace = options.onPlace || null;
      this.near = null;
      if (options.near) this.expect(options.near[0]);
      this.tracker = null;
      this.seen = 0;
      this.showing = false;
      this.place = null; // the last place shown
      this.recent = []; // the last rows, for the tracker that takes over
      this.lastMove = null; // [time, word in the whole text] of the last place found
      this.moves = 0;
      this.ayahSince = 0; // when the ayah on show was turned to
      this.lastRollMs = -1e9;
      this.rows = 0;
      if (options.start) this.startAt(options.start[0], options.start[1]);
    }

    // Expects the recitation at this ayah from now on (and still finds it anywhere else).
    startAt(surah, ayah) {
      const index = this.text.index(surah, ayah || 1);
      if (index < 0) return;
      if (this.showing) this._emit({ timeMs: this.recent.length ? this.recent[this.recent.length - 1].t : 0, visible: false });
      this.tracker = this._tracker(index, 0, Infinity);
      this.seen = 0;
    }

    // The surah the listener is looking at (0 for none): a place in it is taken sooner.
    expect(surah) {
      const text = this.text;
      this.near = null;
      if (!surah) return;
      let lo = -1, hi = -1;
      for (let i = 0; i < text.count; i++) {
        if (text.surah[i] !== surah) continue;
        if (lo < 0) lo = i;
        hi = i;
      }
      if (lo >= 0) this.near = [lo, hi];
    }

    _emit(event) {
      if (event.visible) {
        if (!this.place || !this.showing || this.place.index !== event.index) this.ayahSince = event.timeMs;
        this.place = event;
      }
      this.showing = event.visible;
      if (this.onPlace) this.onPlace(event);
    }

    // One row of the model: `classes` numbers of `values` from `off`. nowMs: where the row
    // starts in the audio. speech: whether its chunk holds a voice, when known.
    step(values, off, nowMs, speech) {
      const text = this.text;
      const row = values.slice(off, off + text.classes);
      this.rows++;
      const recent = this.recent;
      recent.push({ t: nowMs, row, speech });
      if (recent.length > 64 && recent[0].t < nowMs - REPLAY_MS) {
        let k = 0;
        while (recent[k].t < nowMs - REPLAY_MS) k++;
        recent.splice(0, k);
      }
      const tracker = this.tracker;
      if (tracker) {
        tracker.step(row, 0, nowMs, speech);
        const events = tracker.events;
        for (; this.seen < events.length; this.seen++) this._emit(events[this.seen]);
        if (events.length > 256) {
          events.length = 0;
          this.seen = 0;
        }
        // The tracker has the place while it trusts its path and the path moves. In every quiet
        // row after the last word of an ayah the path rests there, still trusted: the sounds of
        // whatever comes next are the search's to hear.
        if (tracker.lastRecitationMs === nowMs && nowMs - tracker.lastProgressMs <= PROGRESS_MS) {
          this.locator.reset();
          this._roll(nowMs);
          return;
        }
      }
      if (!this.locator.hear(row, 0, nowMs)) return;
      const found = this.locator.find();
      if (!found) return;
      const expected = this.near && found.ayah >= this.near[0] && found.ayah <= this.near[1];
      if (found.score >= (expected ? this.nearSounds : this.sounds)) this._move(found, nowMs);
    }

    _move(found, nowMs) {
      const text = this.text;
      const word = text.wordFirst[found.ayah] + found.word;
      if (this.lastMove && nowMs - this.lastMove[0] <= SAME_MOVE_MS && word - this.lastMove[1] >= 0 && word - this.lastMove[1] <= SAME_MOVE_WORDS) {
        return; // the tracker was sent there a moment ago: showing it is its decision
      }
      this.lastMove = [nowMs, text.wordFirst[found.fromAyah] + found.fromWord];
      this.locator.reset();
      this.moves++;
      // The new tracker hears the run again from just before its first sound, and what it then
      // shows is shown now.
      let next = this._tracker(found.fromAyah, found.fromWord, found.fromMs - REPLAY_LEAD_MS);
      if (next.visible && word - (text.wordFirst[next.lo] + next.shownWord) > BEHIND_WORDS) {
        // The run was heard in pieces and the path stayed at an earlier one: expect the word
        // after its last instead, and show nothing until that is heard.
        next = this._tracker(found.ayah, found.word + 1, nowMs - REPLAY_LEAD_MS);
      }
      this._take(next, nowMs);
    }

    // Puts a tracker in place of the one there was, showing what it shows.
    _take(next, nowMs) {
      this.tracker = next;
      this.seen = next.events.length;
      if (next.visible) {
        let shown = null;
        for (let k = next.events.length - 1; k >= 0 && !shown; k--) if (next.events[k].visible) shown = next.events[k];
        const same = this.showing && this.place && this.place.index === shown.index && this.place.word === shown.word;
        if (!same) this._emit({ ...shown, timeMs: nowMs });
      } else if (this.showing) {
        this._emit({ timeMs: nowMs, visible: false });
      }
    }

    // A tracker around an ayah that expects this word of it, having heard the rows since then.
    _tracker(ayah, word, sinceMs) {
      const text = this.text;
      const lo = Math.max(0, ayah - BACK_AYAHS);
      let hi = ayah;
      while (hi < text.count - 1 && text.wordFirst[hi + 1] - text.wordFirst[ayah] < AHEAD_WORDS) hi++;
      const next = new Tracker(text, lo, hi, ayah, word);
      for (const r of this.recent) if (r.t >= sinceMs) next.step(r.row, 0, r.t, r.speech);
      return next;
    }

    // Near the end of the tracker's stretch of text: a tracker further on takes over, once it
    // shows the same place from the rows of the ayah being recited.
    _roll(nowMs) {
      const tracker = this.tracker;
      const text = this.text;
      if (!tracker.visible || tracker.hi >= text.count - 1 || tracker.shownWord < tracker.nPortion - ROLL_WORDS) return;
      if (nowMs - this.lastRollMs < ROLL_RETRY_MS) return;
      this.lastRollMs = nowMs;
      const at = tracker.placeOf(tracker.shownWord);
      const wholeAyah = this.ayahSince >= nowMs - REPLAY_MS + 1000;
      const next = wholeAyah ? this._tracker(at.index, 0, this.ayahSince - REPLAY_LEAD_MS) : this._tracker(at.index, at.word, nowMs - REPLAY_MS);
      if (!next.visible) return;
      const there = next.placeOf(next.shownWord);
      if (there.index !== at.index || Math.abs(there.word - at.word) > BEHIND_WORDS) return;
      this._take(next, nowMs);
    }
  }

  // How many ayahs each surah has, to ask the SDK for all of them.
  const AYAH_COUNTS = [7, 286, 200, 176, 120, 165, 206, 75, 129, 109, 123, 111, 43, 52, 99, 128, 111, 110, 98, 135, 112, 78, 118, 64, 77, 227, 93, 88, 69, 60, 34, 30, 73, 54, 45, 83, 182, 88, 75, 85, 54, 53, 89, 59, 37, 35, 38, 29, 18, 45, 60, 49, 62, 55, 78, 96, 29, 22, 24, 13, 14, 11, 11, 18, 12, 12, 30, 52, 52, 44, 28, 28, 20, 56, 40, 31, 50, 40, 46, 42, 29, 19, 36, 25, 22, 17, 19, 26, 30, 20, 15, 21, 11, 8, 8, 19, 5, 8, 8, 11, 11, 8, 3, 9, 5, 4, 7, 3, 6, 3, 5, 4, 5, 6];
  // Every [surah, ayah] in mushaf order.
  function everyAyah() {
    const list = [];
    AYAH_COUNTS.forEach((n, i) => {
      for (let a = 1; a <= n; a++) list.push([i + 1, a]);
    });
    return list;
  }

  const api = { buildText, everyAyah, Locator, Lattice, Tracker, Follower, ROW_MS };
  (typeof globalThis !== "undefined" ? globalThis : self).HFFollow = api;
})();

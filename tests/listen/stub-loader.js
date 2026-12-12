// A stand-in for Quran Lab's hosted loader, for testing the bridge without a key or the
// real model. It has the shape of the SDK's documented API and makes up its output.
(() => {
  const CLASSES = 38;
  const FRAMES = 8; // per 320 ms chunk, 40 ms each
  const CHUNK = 5120; // samples at 16 kHz

  // What a test may set in config.js (window.HF_BRIDGE.stub) or later (window.__stub):
  //   words   { "67:1": 9, ... }   how many words an ayah has (4 where not given)
  //   pushed  [[67, 1], ...]       what a take fed with pushed audio "recites", over and over
  //   gap     rows of silence after each recited ayah (10 where not given)
  //   once    true: what is recited is said once, then silence (else over and over)
  //   units   { "112:1": [22, 33, ...] }  an ayah's real sounds, with the word bars (id 1)
  //   names   the tokens' names by id
  //   slow    { connect, steps, each, open, stall }  a first start that takes its time (ms)
  //   context the model's default context
  //   calibration { json, sha256 }  what model.calibration gives (null where not given)
  //   sharing false: the SDK isn't asking about sharing here (as in local development)
  //   sharingFrom n: ... until n takes have been started, then it is
  //   questionAt ms: the SDK's question comes up by itself this long after the page loaded
  //   refusesFrame true: inside another page's frame the SDK never starts (Quran Lab's own
  //                frame only loads under pages its key names, and the SDK waits for it)
  // and in window.__stub only:
  //   finishHeads  [{ log_probs: { frames, classes, b64 }, ... }, ...]  what finish() returns
  //                for each take that asked for the engine's five readings, one after another
  const SET = (window.HF_BRIDGE && window.HF_BRIDGE.stub) || {};
  const wordsIn = (surah, ayah) => (SET.words && SET.words[`${surah}:${ayah}`]) || 4;

  // Made-up sounds for each ayah, different for every one: words of five sounds.
  function ayahUnits(surah, ayah) {
    const real = SET.units && SET.units[`${surah}:${ayah}`];
    if (real) {
      const words = [];
      let w = 0;
      for (const u of real) {
        words.push(w);
        if (u === 1) w++;
      }
      return { units: real.slice(), words, wordCount: w + 1 };
    }
    let a = (surah * 1000 + ayah) * 2654435761;
    const units = [], words = [];
    const count = wordsIn(surah, ayah);
    for (let w = 0; w < count; w++) {
      if (w) { units.push(1); words.push(w - 1); }
      for (let k = 0; k < 5; k++) {
        a = (Math.imul(a ^ (a >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
        units.push(2 + (a % 36));
        words.push(w);
      }
    }
    return { units, words, wordCount: count };
  }
  // The second sample clip "recites" these ayahs: each sound in one row, then two quiet rows.
  const RECITED = [[36, 1], [36, 2], [36, 3], [36, 4], [36, 5], [36, 6]];
  function recitedRows(list = RECITED) {
    const rows = [];
    // A third entry says how the ayah's last word is said: "wrongLast" with other sounds in its
    // place, "noLast" not at all. `hold` is how many rows a sound lasts (3 unless set).
    const hold = window.__stub.hold || SET.hold || 3;
    for (const [s, a, how] of list) {
      const { units, words, wordCount } = ayahUnits(s, a);
      units.forEach((u, i) => {
        if (u === 1) return;
        const last = words[i] === wordCount - 1;
        if (last && how === "noLast") return;
        rows.push(last && how === "wrongLast" ? 2 + ((u - 2 + 11) % 28) : u);
        for (let k = 1; k < hold; k++) rows.push(0);
      });
      for (let k = 0; k < (SET.gap || 10); k++) rows.push(0);
    }
    while (rows.length % FRAMES) rows.push(0);
    return rows;
  }

  function queue() {
    const items = [];
    const waiters = [];
    let done = false;
    return {
      push(v) {
        const w = waiters.shift();
        w ? w({ value: v, done: false }) : items.push(v);
      },
      end() {
        done = true;
        waiters.splice(0).forEach((w) => w({ value: undefined, done: true }));
      },
      [Symbol.asyncIterator]() {
        return { next: () => (items.length ? Promise.resolve({ value: items.shift(), done: false }) : done ? Promise.resolve({ value: undefined, done: true }) : new Promise((r) => waiters.push(r))) };
      },
    };
  }

  function makeSession(opts) {
    const rate = opts.sampleRate || 16000;
    const chunks = queue();
    const events = queue();
    let buffered = 0;
    let energy = 0;
    let index = 0;
    let text = "";
    let ended = false;
    window.__stub.sessions.push({ rate, heads: opts.heads, pushed: 0 });
    const me = window.__stub.sessions[window.__stub.sessions.length - 1];
    const script = window.__stub.pushed || SET.pushed;
    const spoken = script && script.length ? recitedRows(script) : null; // what pushed audio "says"
    // A take that begins as another ends (one take per ayah) goes on where that one was.
    const before = window.__stub.last;
    let said = before && before.script === script && Date.now() - before.at < 800 ? before.said : 0;
    const float32 = (b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Float32Array(bytes.buffer);
    };
    function emit(rms, tokens) {
      const values = new Float32Array(FRAMES * CLASSES).fill(-6);
      for (let f = 0; f < FRAMES; f++) values[f * CLASSES + (tokens ? tokens[f] : (index + f) % CLASSES)] = -0.1;
      text += rms > 0.01 ? " s" + index : "";
      const head = { name: "log_probs", kind: "ctc", frameMs: 40, frames: FRAMES, classes: CLASSES, values };
      chunks.push({
        index,
        startMs: index * 320,
        endMs: (index + 1) * 320,
        firstFrame: index * FRAMES,
        speech: rms > 0.01,
        heads: { names: ["log_probs"], get: (n) => (n === "log_probs" ? head : null) },
        decoded: { text, tokens: [], words: [], frames: [], settled: 0, isFinal: false },
      });
      index++;
    }
    function end(reason) {
      if (ended) return;
      ended = true;
      events.push({ type: "ended", reason });
      chunks.end();
      events.end();
    }
    return {
      push(samples) {
        if (ended) return;
        if (!(samples instanceof Float32Array)) throw new Error("push wants a Float32Array");
        me.pushed += samples.length;
        for (let i = 0; i < samples.length; i++) {
          energy += samples[i] * samples[i];
          if (++buffered === Math.round((CHUNK * rate) / 16000)) {
            if (spoken) {
              // With `once`, what is recited is said one time, and then there is silence.
              const rows = Array.from({ length: FRAMES }, (_, f) => (SET.once ? spoken[said + f] || 0 : spoken[(said + f) % spoken.length]));
              emit(rows.some((t) => t) ? 0.2 : 0, rows); // a chunk of nothing but silence holds no voice
              said += FRAMES;
            } else emit(Math.sqrt(energy / buffered));
            buffered = 0;
            energy = 0;
          }
        }
      },
      chunks,
      events,
      reportRecited(surah, ayahFrom, ayahTo) {
        if (ended) throw new Error("reportRecited after the take ended");
        window.__stub.reports.push([surah, ayahFrom, ayahTo]);
      },
      async finish() {
        if (!ended) me.how = "finish"; // the SDK keeps the take (and may share it, when the person agreed to)
        end("sourceEnd");
        window.__stub.last = { script, said, at: Date.now() };
        const wants = (opts.heads || []).includes("gem");
        const next = wants && window.__stub.finishHeads && window.__stub.finishHeads.shift();
        if (!next) return { names: [] };
        const heads = {};
        for (const [name, h] of Object.entries(next)) heads[name] = { name, frames: h.frames, classes: h.classes, values: float32(h.b64) };
        return { names: Object.keys(heads), get: (n) => heads[n] || null };
      },
      async cancel() { if (!ended) me.how = "cancel"; end("sourceEnd"); },
      _emit: emit,
      _end: end,
    };
  }

  const model = {
    id: "tajweedformer",
    version: "4.0-stub",
    build: "stub",
    contexts: [SET.context || "streaming-320"],
    defaultContext: SET.context || "streaming-320",
    chunkMs: () => 320,
    tokens: { count: CLASSES, blank: 0, wordBar: 1, name: (i) => (SET.names && SET.names[i]) || (i === 0 ? "<blk>" : i === 1 ? "|" : "t" + i), id: () => null },
    calibration: SET.calibration || null,
    reference: {
      isDownloaded: false,
      async fetch() { this.isDownloaded = true; },
      async units(surah, ayah) {
        if (!this.isDownloaded) throw Object.assign(new Error("reference_missing"), { code: "reference_missing" });
        return ayahUnits(surah, ayah);
      },
    },
    sampleClips: [{ name: "clip-1", kind: "sample", durationMs: 3200 }, { name: "recited-36-1-6", kind: "sample", durationMs: 16000 }],
    backend: { kind: "cpu", name: "wasm", stage: "cpu", reason: null },
    session: (opts = {}) => makeSession(opts),
    async listen(opts = {}) {
      if (!opts.from) throw new Error("the stub has no microphone");
      const s = makeSession(opts);
      let n = 0;
      if (opts.from === model.sampleClips[1]) {
        const rows = recitedRows();
        const tick = setInterval(() => {
          s._emit(0.2, rows.slice(n * FRAMES, (n + 1) * FRAMES));
          if (++n * FRAMES >= rows.length) { clearInterval(tick); s._end("sourceEnd"); }
        }, 5);
        return s;
      }
      const tick = setInterval(() => {
        s._emit(0.2);
        if (++n === 10) { clearInterval(tick); s._end("sourceEnd"); }
      }, 20);
      return s;
    },
    async close() {},
  };

  window.__stub = { sessions: [], created: [], reports: [] };
  // Quran Lab's question and its settings, as elements on the page. A test brings the question
  // up with window.__stub.question() and answers it by clicking one of the two buttons.
  customElements.define("quranlab-sharing-settings", class extends HTMLElement {
    connectedCallback() { this.textContent = this.client ? "Share my recitations (stand-in)" : "no client"; }
  });
  window.__stub.question = () => {
    const el = document.createElement("quranlab-consent");
    const root = el.attachShadow({ mode: "open" });
    root.innerHTML = `<div style="position:fixed;inset:0;background:#0006"></div><section style="position:fixed;left:0;right:0;bottom:0;padding:22px;background:var(--ql-bg);border-radius:var(--ql-radius) var(--ql-radius) 0 0"><b>The question (stand-in)</b><p><button id="yes">Share</button> <button id="no">Not now</button></p></section>`;
    for (const b of root.querySelectorAll("button")) b.onclick = () => { window.__stub.answered = b.id; el.remove(); };
    document.body.append(el);
  };
  if (SET.questionAt) setTimeout(() => window.__stub.question(), SET.questionAt);
  window.QuranLab = {
    TajweedClient: {
      async create(options) {
        window.__stub.created.push(options);
        if (SET.refusesFrame && window.top !== window) await new Promise(() => {});
        if (!/^qlk_v1_/.test(options.key)) throw Object.assign(new Error("The key is not a Quran Lab key"), { code: "invalid_key", fix: "Use the web key from sdk.quranlab.ai." });
        return {
          async prefetch({ onProgress } = {}) {
            const slow = SET.slow || window.__stub.slow;
            if (slow) {
              // A first start as slow as a test wants: { connect, steps, each, stall: [step, ms] }
              await new Promise((r) => setTimeout(r, slow.connect || 0));
              for (let i = 0; i < slow.steps; i++) {
                onProgress && onProgress({ bytesDone: Math.round((57693097 * i) / slow.steps), bytesTotal: 57693097 });
                await new Promise((r) => setTimeout(r, slow.stall && slow.stall[0] === i ? slow.stall[1] : slow.each));
              }
              onProgress && onProgress({ bytesDone: 57693097, bytesTotal: 57693097 });
              return { bytesDone: 57693097, bytesTotal: 57693097, complete: true };
            }
            for (const done of [10, 30, 57]) { onProgress && onProgress({ bytesDone: done * 1048576, bytesTotal: 57 * 1048576 }); await new Promise((r) => setTimeout(r, 30)); }
            return { bytesDone: 57 * 1048576, bytesTotal: 57 * 1048576, complete: true };
          },
          model: async () => {
            const slow = SET.slow || window.__stub.slow;
            if (slow && slow.open) await new Promise((r) => setTimeout(r, slow.open));
            return model;
          },
          diagnose: async () => ({ sdk: { version: "stub", latest: null } }),
          sharing: {
            get isAvailable() { return SET.sharing !== false || (SET.sharingFrom != null && window.__stub.sessions.length >= SET.sharingFrom); },
            isOn: false,
          },
          close: async () => {},
        };
      },
    },
  };
})();

// The extension's listener. It runs inside the listening page's own tab (the project's
// bridge folder), which hosts Quran Lab's SDK: Quran Lab's frame only starts under a page
// of the key's own website, so that page can't be embedded in an extension page.
// The background worker opens the tab when something needs to listen and passes each
// client's port through to here (background.js, "Listening").
//
// From a client (a tab or an extension page, see client.js):
//   { cmd: "open" | "warm" | "start" | "audio" | "stop" | "units" | "ping" | "diagnose" | "expect", ... }
//   start: { sampleRate, context, clip, pace, text, follow, polite, judge, discard }. With follow (true, or
//   { surah, ayah, sounds }: the ayah a page is on) the take is followed in the text
//   (follow.js) and the client is told the place; expect: { surah, ayah } moves the place
//   the listener is looking at meanwhile. With discard (the sound of a video, which is not
//   the person's own recitation) the SDK is told to keep nothing of the take. A polite start never takes over: while another
//   client's take is running it is refused with the error code "busy".
// To a client:
//   { type: "opened" | "started" | "stopped" | "units" | "info", cmd, value }, { type: "error", cmd, error },
//   { type: "status", ... }, { type: "heard", ... }, { type: "event", ... }, { type: "taken" },
//   { type: "reported", value } (a take that ended by itself was reported to the SDK),
//   { type: "place", visible, surah, ayah, word, words, timeMs, from } (word counts from 0 in
//   its ayah; words is how many the ayah has; from { surah, ayah, word }: where this run of
//   recitation entered the text),
//   { type: "feedback", ... } (start with judge: see "Feedback" below)
// One take at a time: whoever starts one takes over, and the client that had it is told "taken".
// When a followed take ends, Quran Lab's SDK is told the ayahs it was followed through
// (session.reportRecited, as its rules ask of an app that knows the ayah).
//
// Feedback (start with judge: true, and follow). Quran Lab's documented engine (engine.js)
// reads one finished take as ayat recited from the start of the first to the stop of the
// last. So a take is ended at the pause after an ayah and the next one begins at once, and
// each finished take is given to the engine only when the follower saw it begin at an
// ayah's first word and go straight through to an ayah's last word. Its thresholds are the
// model's own (model.calibration) at the take's context; nothing here decides anything by
// itself, and a take that doesn't fit is simply not judged:
//   { type: "feedback", judged: false, reason }  or
//   { type: "feedback", judged: true, surah, set, calibration, checks, ayahs: [{ ayah, words,
//     flags: [{ word, kind, class, has: [names], heard: [names] | null }], unchecked: [word] }] }
(() => {
  const ORIGIN = location.origin;
  // In the extension's hidden page (listen/hidden.html) the listening page is a frame, and
  // the page around it is the extension's own.
  const FRAMED = window.top !== window;
  const HOME = (() => {
    try {
      return `chrome-extension://${chrome.runtime.id}`;
    } catch {
      return "";
    }
  })();
  const SHARING_MS = 12000; // how long the page gets to say whether Quran Lab asks about sharing
  const READY_MS = 8000; // how long the page gets to answer the first ping
  const DISCARD_MS = 18 * 60000; // a take to discard is ended here, before it reaches its longest length and ends by itself
  const AFTER_ANSWER_MS = 700; // Quran Lab's sheet is seen leaving before its window goes
  const IDLE_MS = 120000; // with no client this long, the tab closes (and frees the model)

  let seq = 0;
  const waiting = new Map(); // command id -> { resolve, reject }
  let owner = null; // the port whose take is running
  let follower = null; // follows the owner's take in the text, when it asked for that
  let discard = false; // nothing of the running take is to be kept by the SDK (start with discard)
  let cutting = false;
  let recited = new Map(); // surah -> [first ayah, last ayah] the running take was followed through
  let take = null; // the running take, when its client asked for feedback (see newTake)
  let clock = 0; // ms of the takes before this one: the follower's time runs on across takes
  let lastEnd = null; // the last place of the take before, for a take that goes on from it
  const ports = new Set();
  let sheetGone = 0;
  let idle = 0;

  function post(msg, transfer) {
    window.postMessage({ hf: 1, ...msg }, ORIGIN, transfer || []);
  }

  // A word to the background worker. After the extension is reloaded or updated this script
  // is left behind in its tab with nobody to talk to, and chrome.runtime then throws where
  // it would otherwise answer: that is nothing to report (the new worker closes this tab).
  function send(msg) {
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {}
  }

  function ask(cmd, args) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      post({ id, cmd, args });
    });
  }

  // The page's script answers a ping once it has loaded.
  let ready = null;
  function whenReady() {
    if (!ready) {
      ready = new Promise((resolve, reject) => {
        const late = setTimeout(() => {
          ready = null;
          reject({ code: "bridge_unreachable", message: `The listening page at ${ORIGIN} did not answer` });
        }, READY_MS);
        ask("ping").then(() => {
          clearTimeout(late);
          resolve();
        });
      });
    }
    return ready;
  }

  // Sends the page a command and resolves with its answer.
  const call = (cmd, args) => whenReady().then(() => ask(cmd, args));

  // Whether Quran Lab's SDK asks people here about sharing recordings: { available, on }.
  // A listening page from before it could say never answers, and that counts as an error.
  const sharing = () =>
    Promise.race([
      call("sharing"),
      new Promise((_, reject) => setTimeout(() => reject({ code: "no_answer", message: "The listening page did not say whether Quran Lab asks about sharing recordings" }), SHARING_MS)),
    ]);

  const tell = (port, msg) => {
    try {
      port.postMessage(msg);
    } catch {}
  };

  let lastStatus = null; // how far the model is, while it opens: told to whoever asks for it meanwhile
  let toldAt = -1000;
  addEventListener("message", (e) => {
    const msg = e.data;
    if (e.source !== window || e.origin !== ORIGIN || !msg || msg.hf !== 1 || msg.cmd) return;
    if (msg.type === "reply") {
      const w = waiting.get(msg.id);
      if (!w) return;
      waiting.delete(msg.id);
      return msg.ok ? w.resolve(msg.value) : w.reject(msg.error);
    }
    if (msg.type === "status") {
      lastStatus = msg.stage === "ready" ? null : msg;
      // The SDK reports a download many hundreds of times a second: ten are plenty.
      if (msg.stage === "download" && msg.done < msg.total && performance.now() - toldAt < 100) return;
      toldAt = performance.now();
      return ports.forEach((p) => tell(p, msg));
    }
    // Quran Lab's question about sharing recordings is on this page: the background worker
    // brings the page to where it is seen, and away again after the answer.
    if (msg.type === "sheet") {
      clearTimeout(sheetGone);
      const say = (open) => send({ type: "listenerSheet", open, busy: ports.size > 0 });
      if (msg.open) say(true);
      else sheetGone = setTimeout(() => say(false), AFTER_ANSWER_MS);
      return;
    }
    if (!owner) return;
    if (msg.type === "chunk") {
      // The model's rows for this chunk are in msg.values (frames x classes log-probabilities).
      tell(owner, { type: "heard", index: msg.index, startMs: msg.startMs, endMs: msg.endMs, speech: msg.speech, frames: msg.frames, classes: msg.classes, text: msg.text });
      if (take && take.rolling) return; // what the ended take still sends
      if (take) {
        if (msg.speech) {
          if (take.speechFrom === null) take.speechFrom = msg.startMs;
          take.speechTo = msg.endMs;
          take.quiet = 0;
        } else take.quiet++;
        take.endMs = msg.endMs;
      }
      if (follower && msg.values && msg.classes === follower.text.classes) {
        try {
          const speech = typeof msg.speech === "boolean" ? msg.speech : undefined;
          for (let i = 0; i < msg.frames; i++) follower.step(msg.values, i * msg.classes, clock + msg.startMs + i * (msg.frameMs || 40), speech);
        } catch (err) {
          follower = null;
          tell(owner, { type: "error", cmd: "follow", error: { code: "follow_failed", message: String((err && err.message) || err) } });
        }
      }
      if (take && restsAfterAyah(take)) roll(owner);
      if (discard && !cutting && msg.endMs >= DISCARD_MS) {
        cutting = true;
        const port = owner;
        endTake().then(() => {
          cutting = false;
          tell(port, { type: "event", event: { type: "ended", reason: "limit" } });
        });
      }
    } else if (msg.type === "event") {
      // A take that ends by itself (it has a longest length) is reported like any other.
      if (msg.event && msg.event.type === "ended") {
        if (take && take.rolling) return; // the end this listener asked for
        const port = owner;
        const done = take;
        take = null;
        endTake().then(async (value) => {
          if (value && value.reported != null) tell(port, { type: "reported", value: { reported: value.reported } });
          if (done && value && value.heads) await judge(port, done, value.heads);
        });
      }
      tell(owner, msg);
    }
  });

  // 16-bit samples as base64 (how tap.js sends them) to the floats the model takes.
  function decode(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    const out = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
    return out;
  }

  // The expected sounds of every ayah, read from the SDK once for as long as this tab lives
  // (about two seconds). Nothing of it is kept after the tab closes.
  let text = null;
  function wholeText() {
    if (!text) {
      text = (async () => {
        const model = await call("open");
        const list = HFFollow.everyAyah();
        const ayahs = [];
        for (let i = 0; i < list.length; i += 400) {
          for (const u of await call("units", { list: list.slice(i, i + 400) })) ayahs.push([u.surah, u.ayah, u.units, u.wordCount]);
        }
        return HFFollow.buildText(ayahs, model.tokens);
      })();
      text.catch(() => (text = null));
    }
    return text;
  }

  // Ends the running take, with the stretch of ayahs it was followed through the longest.
  function endTake(hold) {
    let best = null;
    for (const [surah, [from, to]] of recited) if (!best || to - from > best[2] - best[1]) best = [surah, from, to];
    recited = new Map();
    return call("stop", { ...(best ? { recited: best } : {}), keep: !discard, hold: !!hold }).catch(() => {});
  }

  async function stopFor(port) {
    if (owner !== port) return;
    const done = take;
    owner = null;
    follower = null;
    take = null;
    clock = 0;
    lastEnd = null;
    const value = await endTake();
    // The take the microphone was turned off in is read too, before the client hears "stopped".
    if (done && !done.rolling && value && value.heads) await judge(port, done, value.heads);
    return value ? { reported: value.reported } : value;
  }

  // ---------- Feedback: one take per ayah, then the engine ----------

  const QUIET_CHUNKS = 2; // chunks without a voice after an ayah's last word: the take ends there
  const LONG_QUIET_CHUNKS = 14; // or this many anywhere
  const EDGE_MS = 1500; // a voice this long before the first sound of the ayah, or after its last, is something else
  const MOST_AYAHS = 6; // a take the engine reads holds at most this many ayat
  const MOST_UNITS = 320; // and this many sounds (the engine works on the page's own thread)
  // An ayah said to its end in words that could not be followed (a word said differently): how
  // the take is known to hold the whole ayah all the same. Following is not judging: this only
  // chooses the takes the engine reads, and the engine reads them as it reads any other.
  const TAIL_QUIET_CHUNKS = 4; // chunks without a voice after such an end
  const PACE_SOUNDS = 6; // sounds followed before the reciter's pace is known
  const TAIL_LEAST = 0.6; // the voice went on for at least this part of what the rest of the ayah takes at that pace
  const TAIL_MOST = 2.5; // and for no more than this many times it (more is another ayah, or something else)
  // The sets of Quran Lab's calibration a reciter may choose from (their names, not their numbers).
  const SETS = ["strict", "balanced", "sensitive", "very_sensitive"];

  function newTake(options, set) {
    return { options, set: SETS.includes(set) ? set : "strict", context: null, startMs: clock, speechFrom: null, speechTo: 0, quiet: 0, endMs: 0, places: [], before: lastEnd, rolling: false };
  }

  // True when the reciter has stopped after the last word of an ayah (or for a long while).
  function restsAfterAyah(t) {
    if (t.rolling || t.speechFrom === null || t.quiet < QUIET_CHUNKS) return false;
    const last = t.places[t.places.length - 1];
    if (!last || last.word === last.words - 1) return true;
    if (t.quiet >= TAIL_QUIET_CHUNKS && saidToEnd(t)) return true;
    return t.quiet >= LONG_QUIET_CHUNKS;
  }

  // True when the voice went on after the last word that was followed for about as long as the
  // rest of its ayah takes at the reciter's own pace in this take.
  function saidToEnd(t) {
    const first = t.places[0];
    const last = t.places[t.places.length - 1];
    if (!last || t.speechFrom === null) return false;
    if (last.word === last.words - 1) return true;
    if (!(last.rest > 0)) return false;
    const entered = first.from && first.from.timeMs >= t.startMs - 200 && first.fromU != null;
    const said = last.u - (entered ? first.fromU : first.u);
    const elapsed = last.timeMs - (t.startMs + t.speechFrom);
    if (said < PACE_SOUNDS || elapsed <= 0) return false;
    const need = (elapsed / said) * last.rest;
    const after = t.startMs + t.speechTo - last.timeMs;
    return after >= need * TAIL_LEAST && after <= need * TAIL_MOST + EDGE_MS;
  }

  // Ends the take here and begins the next in the same breath: the page keeps the audio
  // that arrives in between. The follower goes on as if nothing happened.
  async function roll(port) {
    const done = take;
    if (!done || done.rolling) return;
    done.rolling = true;
    const value = await endTake(true);
    if (owner !== port || take !== done) return;
    clock += done.endMs;
    lastEnd = done.places[done.places.length - 1] || null;
    take = newTake(done.options, done.set);
    try {
      const started = await call("start", done.options);
      if (take) take.context = started && started.context;
    } catch (error) {
      take = null;
      return tell(port, { type: "error", cmd: "start", error: error && error.code ? error : { code: "error", message: String((error && error.message) || error) } });
    }
    if (value && value.heads) judge(port, done, value.heads);
  }

  // The model's own thresholds, asked for once.
  let calibration;
  function thresholds() {
    if (calibration === undefined) {
      calibration = call("calibration").then(
        (c) => (c && c.json ? { data: JSON.parse(c.json), sha256: c.sha256 } : null),
        () => ((calibration = undefined), null)
      );
    }
    return calibration;
  }

  // Which ayat a finished take holds, when it is one the engine can read: begun at an
  // ayah's first word, gone straight on, and stopped at an ayah's last word.
  function ayatOf(t) {
    const places = t.places;
    if (!places.length) return { reason: "not_followed" };
    const first = places[0];
    const last = places[places.length - 1];
    let ayah = first.ayah;
    let word = -1;
    const seen = new Set();
    for (const p of places) {
      if (p.surah !== first.surah) return { reason: "moved" };
      if (p.ayah < ayah || (p.ayah === ayah && p.word < word)) return { reason: "repeated" };
      if (p.ayah > ayah + 1) return { reason: "skipped" };
      ayah = p.ayah;
      word = p.word;
      seen.add(p.ayah);
    }
    let from;
    const entry = first.from;
    if (entry && entry.timeMs >= t.startMs - 200) {
      // The run of recitation entered the text inside this take: at an ayah's first word, as the voice began.
      if (entry.surah !== first.surah || entry.word !== 0 || entry.ayah > first.ayah || first.ayah - entry.ayah > 1) return { reason: "not_from_start" };
      if (entry.timeMs - (t.startMs + t.speechFrom) > EDGE_MS) return { reason: "not_from_start" };
      from = entry.ayah;
    } else {
      // It goes on from the take before, which stopped at the end of the ayah before this one.
      const b = t.before;
      if (!b || b.surah !== first.surah || b.word !== b.words - 1 || first.ayah !== b.ayah + 1 || first.word > 3) return { reason: "not_from_start" };
      if (first.timeMs - (t.startMs + t.speechFrom) > 2 * EDGE_MS) return { reason: "not_from_start" };
      from = first.ayah;
    }
    if (last.word !== last.words - 1 && !saidToEnd(t)) return { reason: "not_to_end" };
    for (let a = from + 1; a <= last.ayah; a++) if (!seen.has(a)) return { reason: "skipped" };
    if (last.ayah - from + 1 > MOST_AYAHS) return { reason: "too_long" };
    return { surah: first.surah, from, to: last.ayah };
  }

  const LONG = ["aa", "ii", "uu"];

  async function judge(port, t, heads) {
    const say = (msg) => tell(port, { type: "feedback", ...msg });
    try {
      const span = ayatOf(t);
      if (span.reason) {
        if (span.reason === "not_followed") return null;
        // Which ayah it was and how long the voice lasted: the page may say why nothing was read.
        const at = t.places[0];
        return say({ judged: false, reason: span.reason, surah: at.surah, ayah: at.ayah, voicedMs: t.speechFrom === null ? 0 : t.speechTo - t.speechFrom });
      }
      const where = { surah: span.surah, from: span.from, to: span.to };
      if (!globalThis.HFEngine) return say({ judged: false, reason: "no_engine", ...where });
      const cal = await thresholds();
      const context = t.context;
      const sites = cal && cal.data.contexts && cal.data.contexts[context] && cal.data.contexts[context].sites;
      if (!sites) return say({ judged: false, reason: "no_calibration", ...where });
      // What the model's makers have validated in this context: nothing else is shown, and
      // with nothing validated nothing is judged.
      const checks = Object.keys(sites).filter((c) => sites[c] && sites[c].status === "validated");
      if (!checks.length) return say({ judged: false, reason: "not_validated", ...where });
      const maddCal = cal.data.contexts[context].madd;
      if (maddCal && maddCal.status === "validated") checks.push("madd");

      const model = await call("open");
      const list = [];
      for (let a = span.from; a <= span.to; a++) list.push([span.surah, a]);
      const ayat = await call("units", { list });
      const units = [];
      const firstWord = []; // of each ayah, among the take's words
      let words = 0;
      // The lengthening entries of these ayat (listen/madd-table.js, made once from Quran Lab's
      // dataset by tools/build-madd-table.py), by unit counted without the word bars. An ayah
      // whose entries don't sit on long vowels of this model's reference is left without any.
      const table = globalThis.HFMaddTable;
      const lengthening = [];
      const ruleAt = new Map();
      let sounds = 0;
      for (const u of ayat) {
        if (units.length) units.push(model.tokens.wordBar);
        for (const id of u.units) units.push(id);
        firstWord.push(words);
        words += u.wordCount;
        const plain = u.units.filter((id) => id !== model.tokens.wordBar);
        const flat = (table && table.surahs[span.surah - 1] && table.surahs[span.surah - 1][u.ayah - 1]) || [];
        const mine = [];
        for (let i = 0; i + 3 < flat.length; i += 4) {
          if (!LONG.includes(model.tokens.names[plain[flat[i]]])) {
            mine.length = 0;
            break;
          }
          mine.push({ unit: sounds + flat[i], class: table.classes[flat[i + 1]], scoring: table.scorings[flat[i + 2]], rule: table.rules[flat[i + 3]] });
        }
        for (const e of mine) {
          lengthening.push({ unit: e.unit, class: e.class, scoring: e.scoring });
          ruleAt.set(e.unit, e.rule);
        }
        sounds += plain.length;
      }
      if (units.length > MOST_UNITS) return say({ judged: false, reason: "too_long", ...where });

      // The set is the reciter's choice (strict unless they chose another); the per-word readout stays strict.
      const result = HFEngine.run({ heads, calibration: cal.data, context, units, lengthening, geminate: [], set: t.set, wordSet: "strict" });
      if (!result) return say({ judged: false, reason: "no_calibration", ...where });
      // The ayah's sounds must fill the take: a voice well before its first sound or after
      // its last is something the engine's reading does not describe.
      if (result.spans && result.spans.length && t.speechFrom !== null) {
        const firstMs = result.spans[0][1] * 20;
        const lastMs = result.spans[result.spans.length - 1][2] * 20;
        if (firstMs - t.speechFrom > EDGE_MS) return say({ judged: false, reason: "not_from_start", ...where });
        if (t.speechTo - lastMs > EDGE_MS) return say({ judged: false, reason: "not_to_end", ...where });
      }

      const names = model.tokens.names;
      const name = (ids) => (Array.isArray(ids) ? ids.map((id) => names[id] || String(id)) : null);
      const out = ayat.map((u, k) => ({ ayah: u.ayah, words: u.wordCount, flags: [], unchecked: k < ayat.length - 1 ? [u.wordCount - 1] : [] }));
      for (const f of result.flags) {
        let k = firstWord.length - 1;
        while (k > 0 && firstWord[k] > f.word) k--;
        const w = f.word - firstWord[k];
        // Where two ayat are joined the last word of the first changes, which is a correct
        // reading: nothing is shown inside it.
        if (out[k].unchecked.includes(w)) continue;
        const flag = { word: w, kind: f.kind, class: f.class, has: name(f.window), heard: name(f.alternative) };
        if (f.kind === "madd") {
          // Held for `count` counts where the ayah has one of `scoring`. The rule that gave the
          // long vowel its class, with where the books state it (none for a stop the engine read).
          flag.count = f.count;
          flag.scoring = f.scoring;
          flag.rule = f.aared_at_stop ? null : ruleAt.get(f.i) || null;
        }
        out[k].flags.push(flag);
      }
      say({ judged: true, surah: span.surah, set: t.set, calibration: cal.sha256, checks, ms: Math.round(result.ms || 0), ayahs: out });
    } catch (err) {
      say({ judged: false, reason: "failed", message: String((err && err.message) || err) });
    }
  }

  const COMMANDS = {
    open: () => call("open"),
    // Ahead of a take: the model is opened and the text read, so the take can start at once.
    // A client that stays connected keeps this tab (and so both) until it goes.
    warm: async () => {
      await wholeText();
      return null;
    },
    async start(port, msg) {
      // Out of sight nobody would see Quran Lab's question about sharing recordings, which
      // comes after a take. So a take only starts in the hidden page while the SDK isn't
      // asking; the moment it may ask, listening goes back to the tab, which can be shown.
      if (FRAMED) {
        const says = await sharing().catch(() => null);
        if (!says || says.available !== false) {
          send({ type: "listenerLeave" });
          throw { code: "moving", message: "Listening is moving to a tab of its own" };
        }
      }
      if (owner && owner !== port) {
        if (msg.polite) throw { code: "busy", message: "Something else is listening" };
        tell(owner, { type: "taken" });
      }
      if (owner) await endTake();
      owner = port;
      discard = !!msg.discard;
      follower = null;
      take = null;
      clock = 0;
      lastEnd = null;
      if (msg.follow) {
        tell(port, { type: "status", stage: "text" });
        const whole = await wholeText();
        if (owner !== port) return null; // someone else took over meanwhile
        const want = typeof msg.follow === "object" ? msg.follow : {};
        follower = new HFFollow.Follower(whole, {
          sounds: want.sounds,
          near: want.surah ? [want.surah, 1] : null,
          start: want.surah && want.ayah ? [want.surah, want.ayah] : null,
          onPlace: (place) => {
            if (owner !== port) return;
            if (place.visible) {
              const span = recited.get(place.surah);
              if (!span) recited.set(place.surah, [place.ayah, place.ayah]);
              else {
                span[0] = Math.min(span[0], place.ayah);
                span[1] = Math.max(span[1], place.ayah);
              }
            }
            if (take && place.visible) {
              // Where the word's sounds begin in the whole text, and how many are left of its ayah from there.
              const end = whole.first[place.index + 1];
              let u = whole.first[place.index];
              while (u < end && whole.wordIn[u] < place.word) u++;
              const fromAt = place.from ? whole.index(place.from.surah, place.from.ayah) : -1;
              take.places.push({ surah: place.surah, ayah: place.ayah, word: place.word, words: whole.wordFirst[place.index + 1] - whole.wordFirst[place.index], timeMs: place.timeMs, from: place.from, u, rest: end - u, fromU: fromAt < 0 ? null : whole.first[fromAt] });
            }
            tell(port, {
              type: "place",
              from: place.visible && place.from ? { surah: place.from.surah, ayah: place.from.ayah, word: place.from.word } : undefined,
              visible: place.visible,
              surah: place.surah,
              ayah: place.ayah,
              word: place.word,
              // how many words the model's text has in this ayah, to match against a page's own words
              words: place.visible ? whole.wordFirst[place.index + 1] - whole.wordFirst[place.index] : 0,
              timeMs: place.timeMs,
            });
          },
        });
      }
      const options = { sampleRate: msg.sampleRate, context: msg.context, clip: msg.clip, pace: msg.pace, text: !!msg.text, judge: !!(msg.judge && follower) };
      if (options.judge) take = newTake(options, msg.set);
      const started = await call("start", options);
      if (take) take.context = started && started.context;
      return started;
    },
    stop: (port) => stopFor(port),
    expect(port, msg) {
      if (owner !== port || !follower) return;
      follower.expect(msg.surah || 0);
      if (msg.surah && msg.ayah) follower.startAt(msg.surah, msg.ayah);
    },
    units: (_port, msg) => call("units", { list: msg.list }),
    ping: () => call("ping"),
    diagnose: () => call("diagnose"),
    sharing,
  };
  const ANSWERS = { open: "opened", warm: "info", start: "started", stop: "stopped", units: "units", ping: "info", diagnose: "info", expect: "info", sharing: "info" };

  function rest() {
    clearTimeout(idle);
    if (!ports.size) idle = setTimeout(() => send({ type: "listenerIdle" }), IDLE_MS);
  }
  rest();

  // One client's port: its commands in, what the model heard out.
  function serve(port, dialed) {
    ports.add(port);
    rest();
    if (!dialed) tell(port, { type: "hello" }); // so the background worker knows the port reached a listener
    port.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.cmd === "audio") {
        if (owner === port && typeof msg.pcm === "string") {
          const samples = decode(msg.pcm);
          post({ cmd: "push", samples }, [samples.buffer]);
        }
        return;
      }
      const run = COMMANDS[msg.cmd];
      if (!run) return;
      if (lastStatus && (msg.cmd === "open" || msg.cmd === "warm")) tell(port, lastStatus);
      Promise.resolve()
        .then(() => run(port, msg))
        .then(
          (value) => tell(port, { type: ANSWERS[msg.cmd], cmd: msg.cmd, value: value === undefined ? null : value }),
          (error) => {
            if (msg.cmd === "open" || msg.cmd === "warm") lastStatus = null; // it isn't opening any more
            tell(port, { type: "error", cmd: msg.cmd, error: error && error.code ? error : { code: "error", message: String((error && error.message) || error) } });
          }
        );
    });
    port.onDisconnect.addListener(() => {
      ports.delete(port);
      stopFor(port);
      rest();
    });
  }

  // In a tab, the background worker connects to this script.
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === "hf-listen") serve(port);
  });
  // In the hidden page nothing can connect into this frame. The page around it
  // (listen/hidden.js) passes on the worker's wish for a port, and this script connects back.
  if (FRAMED && HOME) {
    addEventListener("message", (e) => {
      const msg = e.data;
      if (e.source !== window.parent || e.origin !== HOME || !msg || msg.hf !== 1 || typeof msg.dial !== "string") return;
      try {
        serve(chrome.runtime.connect({ name: "hf-listen-back:" + msg.dial }), true);
      } catch {}
    });
  }
})();

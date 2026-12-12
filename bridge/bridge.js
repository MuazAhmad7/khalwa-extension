// The Khalwa listening page. An extension can't run Quran Lab's SDK itself (it is
// hosted code, and its key is tied to a website), so the extension opens this page in a
// tab of its own and a script of the extension running in the tab (listen/listener.js)
// talks to it with postMessage: audio in, what the model heard out.
//
// This page decides nothing. It opens the model, feeds it the audio it is given and
// passes on the model's output; working out the ayah and the word is the extension's job.
//
// Messages are { hf: 1, ... }. A message with an `id` is a command and gets one
// { type: "reply", id, ok, value | error }. Everything else the page sends is an event:
//   status { stage, ... }      opening the model: "sdk", "download" { done, total }, "model", "ready"
//   chunk  { index, startMs, endMs, speech, frames, classes, frameMs, values, text? }
//   event  { event }           the take's events (speech started, ended, ...)
//   sheet  { open }            Quran Lab's question about sharing recordings came up, or went
// A take started with `judge` asks the model for the five readings the feedback engine
// reads (the extension's listen/engine.js); "stop" then answers with them, over the whole
// take, and "calibration" gives the model's own thresholds. This page still decides nothing.
//
// Quran Lab's SDK asks each person, in its own sheet on this page, whether to share recordings
// with Quran Lab, and the answer is theirs alone. This page is a background tab while it
// listens, so it says when the sheet is there ("sheet") and the extension brings the page
// into a small window. With #sharing the page shows Quran Lab's own settings for it.
// The extension may also hold this page in a frame of a hidden page of its own, where no
// sheet could be seen: it does that only while "sharing" says the SDK isn't asking.
(() => {
  const CONFIG = window.HF_BRIDGE || {};
  // Quran Lab's hosted loader. config.js may name another (`loader`), which the tests use.
  const LOADER = CONFIG.loader || "https://web.quranlab.ai/4/loader.js";
  const HEAD = "log_probs";
  // What Quran Lab's documented feedback engine reads, over a whole take.
  const ENGINE_HEADS = ["log_probs", "inter1_log_probs", "timing_log_probs", "attr_qalqalah", "gem"];
  const HELD_MOST = 16000 * 12; // samples kept while one take ends and the next begins

  let client = null;
  let linking = null;
  let model = null;
  let opening = null;
  let session = null;
  let take = 0;
  let judged = false; // the running take asked for the engine's readings
  let held = null; // audio that arrived between two takes (stop with `hold`)
  let heldSamples = 0;

  // Everything goes to this window itself, where only this page and the extension's script listen.
  function send(msg, transfer) {
    try {
      window.postMessage({ hf: 1, ...msg }, location.origin, transfer || []);
    } catch {}
  }

  // A TajweedError, or anything else thrown, as plain data.
  function problem(e) {
    const c = e && e.errorCause;
    return {
      code: (e && e.code) || "error",
      message: String((e && e.message) || e),
      fix: (e && e.fix) || null,
      cause: c ? { stage: c.stage, reason: c.reason, httpStatus: c.httpStatus ?? null, errorCode: c.errorCode ?? null, needs: c.needs ?? null } : null,
    };
  }

  const fail = (code, message) => Object.assign(new Error(message), { code });

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.onload = resolve;
      s.onerror = () => reject(fail("needs_connection", `Could not load ${src}`));
      document.head.appendChild(s);
    });
  }

  async function loadSdk() {
    if (!(window.QuranLab && window.QuranLab.TajweedClient)) await loadScript(LOADER);
    if (!(window.QuranLab && window.QuranLab.TajweedClient)) throw fail("needs_connection", "Quran Lab's SDK did not load");
  }

  // The link to Quran Lab, made once: it is all the sharing settings need (no model).
  function link() {
    if (!linking) {
      linking = (async () => {
        if (!CONFIG.key) throw fail("no_key", "No Quran Lab web key is set in config.js");
        await loadSdk();
        client = await window.QuranLab.TajweedClient.create({ key: CONFIG.key });
        return client;
      })().catch((e) => {
        linking = null;
        throw e;
      });
    }
    return linking;
  }

  function describe() {
    const t = model.tokens;
    return {
      version: model.version,
      build: model.build,
      contexts: [...model.contexts],
      defaultContext: model.defaultContext,
      chunkMs: model.chunkMs(),
      backend: model.backend ? { kind: model.backend.kind, name: model.backend.name, stage: model.backend.stage } : null,
      tokens: { count: t.count, blank: t.blank, wordBar: t.wordBar, names: Array.from({ length: t.count }, (_, i) => t.name(i)) },
      reference: !!model.reference,
      clips: model.sampleClips.map((c) => ({ name: c.name, kind: c.kind, durationMs: c.durationMs })),
    };
  }

  // Opens the model once: the SDK, then the download (first time only, about 55 MB), then the engine.
  function open() {
    if (model) return Promise.resolve(describe());
    if (!opening) {
      opening = (async () => {
        send({ type: "status", stage: "sdk" });
        await link();
        await client.prefetch({ onProgress: (p) => send({ type: "status", stage: "download", done: p.bytesDone, total: p.bytesTotal }) });
        send({ type: "status", stage: "model" });
        model = await client.model();
        send({ type: "status", stage: "ready" });
        return describe();
      })().catch((e) => {
        opening = null;
        throw e;
      });
    }
    return opening;
  }

  // `recited`: [surah, first ayah, last ayah] the take was followed through, when the
  // extension knows it. The SDK is told at the end of the take, as its rules ask.
  async function endTake(keep, recited, hold) {
    const s = session;
    const withHeads = judged;
    session = null;
    judged = false;
    take++; // whatever the old take still sends is dropped
    held = hold ? [] : null;
    heldSamples = 0;
    if (!s) return null;
    let reported = null;
    if (recited && typeof s.reportRecited === "function") {
      try {
        await s.reportRecited(recited[0], recited[1], recited[2]);
        reported = true;
      } catch (e) {
        reported = String((e && e.message) || e);
      }
    }
    let heads = null;
    try {
      const done = await (keep ? s.finish() : s.cancel());
      if (keep && withHeads) heads = copyHeads(done);
    } catch {}
    return { reported, heads };
  }

  // The readings of a finished take, as plain data: { name: { frames, classes, values } }.
  function copyHeads(done) {
    const from = done && typeof done.get === "function" ? done : done && done.heads && typeof done.heads.get === "function" ? done.heads : null;
    if (!from) return null;
    const out = {};
    for (const name of ENGINE_HEADS) {
      const h = from.get(name);
      if (!h || !h.values) return null; // the engine needs all five
      out[name] = { frames: h.frames, classes: h.classes, values: new Float32Array(h.values) };
    }
    return out;
  }

  // The model's own thresholds for the engine, or null when this model has none.
  async function calibration() {
    await open();
    const c = model.calibration;
    if (!c) return null;
    return { json: typeof c.json === "string" ? c.json : JSON.stringify(c.json), sha256: c.sha256 || null, version: model.version };
  }

  // Passes on what the model heard in each chunk: its rows of log-probabilities (frames x
  // classes), and with `text` the end of the sounds read so far, for a check page to show.
  async function relayChunks(s, mine, text) {
    try {
      for await (const chunk of s.chunks) {
        if (mine !== take) return;
        const head = chunk.heads.get(HEAD);
        const values = head ? new Float32Array(head.values) : null; // our own copy, handed over
        send(
          {
            type: "chunk",
            take: mine,
            index: chunk.index,
            startMs: chunk.startMs,
            endMs: chunk.endMs,
            speech: !!chunk.speech,
            frames: head ? head.frames : 0,
            classes: head ? head.classes : 0,
            frameMs: head ? head.frameMs : 0,
            values,
            text: text ? chunk.decoded.text.slice(-160) : undefined,
          },
          values ? [values.buffer] : []
        );
      }
    } catch (e) {
      if (mine === take) send({ type: "event", take: mine, event: { type: "ended", reason: "error", error: problem(e) } });
    }
  }

  async function relayEvents(s, mine) {
    try {
      for await (const event of s.events) {
        if (mine !== take) return;
        const { error, ...rest } = event;
        send({ type: "event", take: mine, event: error ? { ...rest, error: problem(error) } : rest });
      }
    } catch {}
  }

  // One take. Audio is pushed in with "push", or comes from one of the model's own sample
  // clips (`clip`: its index), which needs no audio of ours and is how the setup is checked.
  async function start({ sampleRate = 16000, context, clip, pace, text = false, judge = false } = {}) {
    await open();
    const waiting = held; // audio kept since the take before ended: it goes on being kept until this one is open
    const kept = heldSamples;
    const ending = endTake(false);
    held = waiting;
    heldSamples = kept;
    await ending;
    const mine = ++take;
    // The engine's thresholds belong to a context: the take names the one it runs in.
    const named = context || (judge ? model.defaultContext : undefined);
    const options = { context: named, heads: judge ? ENGINE_HEADS : [HEAD] };
    let s;
    if (clip === undefined || clip === null) {
      s = model.session({ ...options, sampleRate });
    } else {
      const from = model.sampleClips[clip];
      if (!from) throw fail("invalid_argument", `The model has no sample clip ${clip}`);
      s = await model.listen({ ...options, from, pace: pace || "realTime" });
    }
    if (mine !== take) {
      s.cancel().catch(() => {});
      throw fail("superseded", "Another take started");
    }
    held = null;
    heldSamples = 0;
    session = s;
    judged = !!judge;
    relayChunks(s, mine, text);
    relayEvents(s, mine);
    if (waiting && (clip === undefined || clip === null)) for (const samples of waiting) s.push(samples);
    return { take: mine, context: named || model.defaultContext };
  }

  function push({ samples }) {
    if (!(samples instanceof Float32Array)) return;
    if (session) session.push(samples);
    else if (held && heldSamples < HELD_MOST) {
      held.push(samples);
      heldSamples += samples.length;
    }
  }

  // The sounds the model expects for each ayah asked for: [[surah, ayah], ...].
  async function units({ list }) {
    await open();
    const ref = model.reference;
    if (!ref) throw fail("reference_missing", "This model build has no reference data");
    if (ref.fetch && !ref.isDownloaded) await ref.fetch();
    const out = [];
    for (const [surah, ayah] of list) {
      const u = await ref.units(surah, ayah);
      out.push({ surah, ayah, units: Array.from(u.units), words: Array.from(u.words), wordCount: u.wordCount });
    }
    return out;
  }

  async function diagnose() {
    if (!client) return null;
    return JSON.parse(JSON.stringify(await client.diagnose()));
  }

  const COMMANDS = {
    open,
    start,
    stop: ({ keep = true, recited, hold = false } = {}) => endTake(keep, Array.isArray(recited) && recited.length === 3 ? recited : null, hold),
    units,
    calibration,
    diagnose,
    ping: () => ({ origin: location.origin, top: window.top === window, visible: document.visibilityState === "visible" }),
    // Whether Quran Lab's SDK asks people here about sharing recordings (it doesn't in local
    // development, or while Quran Lab has paused it), and whether this person said yes.
    sharing: async () => {
      await link();
      return { available: !!client.sharing.isAvailable, on: !!client.sharing.isOn };
    },
  };

  // ---------- Sharing recordings with Quran Lab ----------

  // Quran Lab's sheet is an element its SDK puts on this page and takes away again.
  let asking = false;
  function look() {
    const there = !!document.querySelector("quranlab-consent");
    if (there === asking) return;
    asking = there;
    show();
    send({ type: "sheet", open: there });
  }
  new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true });

  // Which of the page's three faces is up: the plain one, Quran Lab's question, its settings.
  function show() {
    document.body.dataset.view = asking ? "question" : location.hash === "#sharing" ? "sharing" : "";
  }

  async function sharing() {
    show();
    if (location.hash !== "#sharing") return;
    const place = document.getElementById("sharing");
    const says = document.getElementById("sharing-says");
    if (place.firstChild) return;
    says.textContent = "One moment";
    try {
      await link();
      if (!client.sharing.isAvailable) return void (says.textContent = "Quran Lab isn't asking for recordings here, so nothing is shared.");
      if (place.firstChild) return;
      const settings = document.createElement("quranlab-sharing-settings");
      settings.client = client;
      place.append(settings);
      says.textContent = "Nothing is shared unless this is on.";
    } catch {
      says.textContent = "Quran Lab couldn't be reached. Check your connection and open this again.";
    }
  }
  addEventListener("hashchange", sharing);
  sharing();

  // Commands come only from this window: the extension's script in this tab posts them here.
  // Another site that frames or opens this page is another origin and gets no answer.
  addEventListener("message", (e) => {
    const msg = e.data;
    if (e.source !== window || e.origin !== location.origin || !msg || msg.hf !== 1 || !msg.cmd) return;
    if (msg.cmd === "push") return push(msg);
    const run = COMMANDS[msg.cmd];
    if (!run) return;
    Promise.resolve()
      .then(() => run(msg.args || {}))
      .then(
        (value) => send({ type: "reply", id: msg.id, ok: true, value: value === undefined ? null : value }),
        (err) => send({ type: "reply", id: msg.id, ok: false, error: problem(err) })
      );
  });
})();

// The listening check: an extension page that runs each part of listening once and says
// what worked. The sample clip plays at its own speed with the listening tab in the
// background, which is how the tab is when captions or reciting use it. Open it at chrome-extension://<the extension's id>/listen/check.html.
const $ = (id) => document.getElementById(id);
const step = (name) => document.querySelector(`[data-step="${name}"]`);
const mb = (bytes) => (bytes / 1048576).toFixed(0);

// What the check found, for "Copy report".
const report = { at: new Date().toISOString(), browser: navigator.userAgent, page: null, model: null, clip: null, text: null, mic: null, errors: [] };
let onPlace = null;

let listener = null;
const asked = {}; // command -> the promise waiting for its answer
let onHeard = null;
let onEnded = null;

function set(name, state, text) {
  const li = step(name);
  li.dataset.state = state;
  li.querySelector("span").textContent = text;
}

// An error from the listener, as one sentence for the page.
function explain(e) {
  if (!e) return "Something went wrong";
  if (e.code === "bridge_unreachable") return `${e.message}. Is the bridge page being served?`;
  if (e.code === "no_key") return "No key yet. Put your Quran Lab web key in bridge/config.js.";
  return [e.message, e.fix].filter(Boolean).join(" ");
}

function fail(name, e) {
  report.errors.push({ step: name, error: e && e.code ? e : { message: String((e && e.message) || e) } });
  set(name, "fail", explain(e && e.code ? e : { message: String((e && e.message) || e) }));
}

function ask(cmd, extra) {
  return new Promise((resolve, reject) => {
    asked[cmd] = { resolve, reject };
    listener.send({ cmd, ...extra });
  });
}

// The listener went away, or was never reached: nothing asked for will be answered.
function dropAll(error) {
  for (const cmd of Object.keys(asked)) {
    asked[cmd].reject(error);
    delete asked[cmd];
  }
}

function onMessage(msg) {
  if (msg.type === "error" && !msg.cmd) return dropAll(msg.error);
  if (msg.type === "place") return onPlace && onPlace(msg);
  if (msg.type === "error" && msg.cmd === "follow") return report.errors.push({ step: "follow", error: msg.error });
  if (msg.type === "status") {
    if (msg.stage === "text") return;
    if (msg.stage === "download" && msg.total) set("model", "busy", `Downloading, ${mb(msg.done)} of ${mb(msg.total)} MB`);
    else if (msg.stage === "model") set("model", "busy", "Opening");
    return;
  }
  if (msg.type === "taken") return mic && toggleMic(); // something else started listening
  if (msg.type === "heard") return onHeard && onHeard(msg);
  if (msg.type === "event") return msg.event.type === "ended" && onEnded && onEnded(msg.event);
  const waiting = msg.cmd && asked[msg.cmd];
  if (!waiting) return;
  delete asked[msg.cmd];
  if (msg.type === "error") waiting.reject(msg.error);
  else waiting.resolve(msg.value);
}

function connect() {
  if (listener) return;
  listener = HFListen.connect(onMessage, () => {
    listener = null;
    dropAll({ code: "listener_closed", message: "The listening tab was closed." });
    if (mic) toggleMic();
  });
}

// Plays one of the model's own clips through it and resolves with what it heard.
function hearClip() {
  return new Promise((resolve, reject) => {
    const got = { chunks: 0, frames: 0, classes: 0, speech: 0, text: "" };
    const late = setTimeout(() => finish(), 60000);
    function finish(error) {
      clearTimeout(late);
      onHeard = onEnded = null;
      error ? reject(error) : resolve(got);
    }
    onHeard = (m) => {
      got.chunks++;
      got.frames += m.frames;
      got.classes = m.classes;
      if (m.speech) got.speech++;
      if (m.text) got.text = m.text;
      set("clip", "busy", `Listening, ${got.chunks} pieces`);
      $("heard").hidden = false;
      $("heard").textContent = got.text;
    };
    onEnded = (ev) => finish(ev.error);
    ask("start", { clip: 0, text: true }).catch(finish);
  });
}

async function run() {
  $("run").disabled = true;
  for (const name of ["page", "model", "clip", "text"]) set(name, "", "Waiting");
  report.errors = [];
  let at = "page";
  try {
    set("page", "busy", "Connecting");
    connect();
    report.page = await ask("ping");
    // Out of sight (a frame in the extension's hidden page) or in the tab, and why the tab.
    const hidden = await chrome.storage.session.get(["listenHidden", "listenHiddenWhy"]).catch(() => ({}));
    report.hidden = { used: report.page.top === false, why: hidden.listenHiddenWhy || "" };
    document.querySelector('[data-step="page"]').title = report.hidden.used || !report.hidden.why ? "" : `Not out of sight: ${report.hidden.why}`;
    set("page", "ok", `Answering at ${report.page.origin}, ${report.hidden.used ? "out of sight inside the extension" : `in ${report.page.visible ? "a visible tab" : "a background tab"}`}`);

    at = "model";
    set("model", "busy", "Opening");
    report.model = await ask("open");
    set("model", "ok", `Ready. TajweedFormer ${report.model.version}, ${report.model.tokens.count} sounds, ${report.model.chunkMs} ms pieces`);
    $("mic").disabled = false;

    at = "clip";
    if (!report.model.clips.length) {
      set("clip", "ok", "This model has no sample clips to try");
    } else {
      set("clip", "busy", "Listening");
      report.clip = await hearClip();
      if (!report.clip.frames) throw { code: "nothing_heard", message: "The model returned nothing for its sample clip" };
      set("clip", "ok", `Heard ${report.clip.chunks} pieces, ${report.clip.frames} rows of ${report.clip.classes} sounds`);
    }

    at = "text";
    set("text", "busy", "Fetching");
    const [fatihah] = await ask("units", { list: [[1, 1]] });
    report.text = { surah: 1, ayah: 1, units: fatihah.units.length, words: fatihah.wordCount };
    set("text", "ok", `Al-Fatihah 1:1 has ${fatihah.wordCount} words and ${fatihah.units.length} sounds`);
  } catch (e) {
    fail(at, e);
  }
  $("run").disabled = false;
  $("copy").disabled = false;
  document.body.dataset.done = report.errors.length ? "fail" : "ok";
}

// The microphone, through the same path a video's sound takes.
let mic = null;
async function toggleMic() {
  if (mic) {
    mic.tap.stop();
    mic.stream.getTracks().forEach((t) => t.stop());
    mic = null;
    onHeard = onPlace = null;
    listener && listener.send({ cmd: "stop" });
    $("mic").textContent = "Use microphone";
    const done = report.mic && report.mic.chunks;
    set("mic", done ? "ok" : "", !done ? "Stopped" : report.mic.last ? `Heard ${report.mic.chunks} pieces. Last followed ${report.mic.last}` : `Heard ${report.mic.chunks} pieces. No place in the Qur'an was found`);
    return;
  }
  try {
    connect();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
    set("mic", "busy", "Getting ready");
    await ask("start", { sampleRate: HFTap.RATE, text: true, follow: true });
    report.mic = { chunks: 0, places: 0, last: null };
    let level = 0;
    let place = null; // where the recitation is in the text, once it is found
    onPlace = (p) => {
      place = p.visible ? p : null;
      if (p.visible) {
        report.mic.places++;
        report.mic.last = `${p.surah}:${p.ayah} word ${p.word + 1}`;
      }
    };
    onHeard = (m) => {
      report.mic.chunks++;
      $("heard").hidden = false;
      if (m.text) $("heard").textContent = m.text;
      const name = place && globalThis.HF_CHAPTERS && HF_CHAPTERS[place.surah - 1] ? HF_CHAPTERS[place.surah - 1][0] + " " : "";
      set("mic", "busy", place ? `Following ${name}${place.surah}:${place.ayah}, word ${place.word + 1}` : m.speech ? "Hearing you" : level > 0.01 ? "Hearing sound" : "Listening");
    };
    const tap = HFTap.open(stream.getAudioTracks()[0], (pcm, loud) => {
      level = loud;
      listener && listener.send({ cmd: "audio", pcm });
    });
    mic = { stream, tap };
    $("mic").textContent = "Stop";
    set("mic", "busy", "Listening");
  } catch (e) {
    fail("mic", e && e.name === "NotAllowedError" ? { code: "microphone_denied", message: "The microphone wasn't allowed." } : e);
  }
}

$("run").addEventListener("click", run);
$("mic").addEventListener("click", toggleMic);
$("copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
  $("copy").textContent = "Copied";
  setTimeout(() => ($("copy").textContent = "Copy report"), 1600);
});

// Quran captions: on any site, when a playing video or stream is reciting Quran, the ayah
// being recited (its current word lit) and its translation sit over the video in a piece
// of the project's glass. Nothing shows for anything else, other Arabic speech included.
//
// The sound of the playing <video>/<audio> is tapped (listen/tap.js) and followed in the
// text by the listener (listen/listener.js). A sound with no picture (an audio player, an
// mp3 open in a tab, a player the page keeps to itself) gets its caption at the bottom of
// the window, and clips played one after another (ayah by ayah) are one recitation. To keep "every site" cheap, a video is only
// listened to in short probes until Quran is found in it, and the take is polite: it never
// takes the listener from the microphone on quran.com or from another tab's captions.
// It only follows; it never says anything about how the recitation was.
(() => {
  if (globalThis.HFCaptions || !globalThis.HFListen || !globalThis.HFTap) return;
  globalThis.HFCaptions = true;

  // A title or address that mentions Quran makes a video worth listening to for longer
  // (and worth asking about, the first time). It never shows a caption by itself.
  const HINT = /qur['’ʼ]?[aā]n|koran|\bsura[ht]?\b|tilawa|tarawee?h|taraweh|recitation|\bjuz\b|قرآن|قران|سورة|سوره|تلاوة|تراويح/i;

  const SETTLE_MS = 2000; // a video must have played with sound this long before it is listened to
  // Seconds. A video is probed, and when no Quran is found it rests before the next probe;
  // past the end of `rest` a plain video is left alone and a keen one repeats the last rest.
  const PLAIN = { probe: [20, 20, 20], rest: [120, 300] };
  const KEEN = { probe: [60, 30], rest: [20, 20, 40, 60, 120] }; // a hinted video, or one Quran was found in
  const BUSY_MS = 20000; // the listener is in use: look again this much later
  const FAIL_MS = 300000; // listening couldn't start (the listening page isn't there): leave it this long
  const CONFIRM_MS = 5000; // the first place found must be followed by another within this
  const LOST_MS = 20000; // followed, then nothing for this long: back to probing
  const LINGER_MS = 6000; // the ayah stays up this long after the recitation stops
  const PAUSE_MS = 3000; // a paused video is let go of after this (the caption stays to be read)
  const RESUME_MS = 120000; // after a pause or a rest this short, listening expects the same ayah first
  const GAP_MS = 4000; // a sound that starts this soon after another ended goes on with it (a player that plays ayah by ayah)

  const DEFAULTS = { captions: false, captionsAsked: false, captionTranslation: true, captionOffSites: [], captionStyle: "glass", captionTajweed: false, captionScript: "uthmani" };
  let S = { ...DEFAULTS };
  const STYLES = ["glass", "bubble", "plain", "classic"];
  const styleNow = () => (STYLES.includes(S.captionStyle) ? S.captionStyle : "glass");
  // The caption's Arabic script (a setting). Uthmani and Amiri are the Uthmani text in a typeface
  // that comes with the extension (fonts/, see NOTICE); IndoPak is the King Fahd Complex's IndoPak
  // text in its own typeface, both with the extension; Plain is everyday spelling in the
  // computer's own Arabic font.
  const SCRIPTS = { uthmani: ["HF Uthmanic Hafs", "fonts/UthmanicHafs1Ver18.woff2"], indopak: ["HF KFGQPC Nastaleeq", "fonts/hafs-nastaliq-0.10.woff"], amiri: ["HF Amiri Quran", "fonts/AmiriQuran-arabic.woff2"], plain: null };
  const scriptNow = () => (Object.hasOwn(SCRIPTS, S.captionScript) ? S.captionScript : "uthmani");
  // Tajweed colors are quran.com's marking of the Uthmani text: they fit no other spelling.
  const colorsFit = () => scriptNow() === "uthmani" || scriptNow() === "amiri";
  // A typeface is read from the extension as bytes and handed to the document, once: a page's
  // own rules about where fonts may come from don't apply to it, and nothing is fetched from
  // the internet. A shadow root can't declare a font itself.
  const faces = {};
  function typeface(name) {
    const font = SCRIPTS[name];
    if (!font || faces[name]) return;
    faces[name] = fetch(HFAlive.url(font[1]))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((bytes) => {
        const face = new FontFace(font[0], bytes);
        document.fonts.add(face);
        return face.load();
      })
      .then(() => shown && drawn.kind === "ayah" && mark()) // the lines may have changed where they break
      .catch(() => {
        delete faces[name]; // tried again with the next ayah; until then the computer's own font
      });
  }
  let media = null; // the element being captioned
  let stage = "idle"; // idle, waiting (for the next probe), opening, listening (a probe), following
  let timer = 0;
  let round = 0; // how many probes of this video found nothing
  let found = false; // Quran was found in this video
  let spent = false; // this video has had all its probes
  let link = null; // the port to the listener
  let tap = null;
  let last = null; // the last place shown: { surah, ayah, word, words, at }
  let first = null; // a first place, waiting for a second before anything shows
  let lostTimer = 0;
  let lingerTimer = 0;
  let pauseTimer = 0;
  let pauseGap = false; // that timer is waiting for the next clip, not for a paused video
  let failUntil = 0;
  let dead = false; // the extension was reloaded or removed: this copy of the script is done
  let opened = true; // whether the model was ever opened in this browser (recite.js keeps it too)
  let follow = null; // how far the model is, while it opens (HFListen.progress)
  let waitView = null; // and how that is shown (listen/wait.js)
  let waitTimer = 0; // -1 once it is being shown
  let waitAt = null;
  let asked = false; // the first-use question was shown on this page
  const closed = new WeakSet(); // videos whose captions were folded away: a small chip stays, and it goes on listening
  const deaf = new WeakSet(); // videos that give no sound to listen to
  const streams = new WeakMap(); // video -> its captured stream (captured once for each video it plays)
  const tries = new WeakMap(); // video -> how many times no sound could be had from it yet
  const loose = new Set(); // players that are not on the page (listen/loose.js tells of them), the last few
  const known = new WeakSet();
  const linked = new WeakSet(); // short clips that came straight after another sound
  let endedAt = 0; // when a sound without a picture last ended
  let tapped = null; // the track being read
  let mover = null; // moves the caption (drag.js)
  let retapTimer = 0;

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const site = () => location.hostname.replace(/^www\./, "");
  const hinted = () => {
    let where = location.href;
    try {
      where = decodeURIComponent(where);
    } catch {}
    return HINT.test(`${document.title} ${where}`);
  };
  const keen = () => found || hinted();
  const here = (m) => !!m && (m.isConnected || loose.has(m));
  const pictured = new WeakSet(); // players that have shown a picture (they have none while the next video loads)
  const plain = (m) => m instanceof HTMLAudioElement || (!(m.videoWidth > 0) && !pictured.has(m)); // a sound with no picture
  const taking = () => stage === "listening" || stage === "following";
  // A short sound alone is not listened to (a click, a chime), unless it goes on from another.
  const sounding = (m) => here(m) && !m.paused && !m.ended && !m.muted && m.volume > 0.01 && m.readyState >= 2 && (!(m.duration < 8) || linked.has(m));
  const seen = () => document.visibilityState === "visible";
  const wanted = () => !dead && S.captions && sounding(media) && !deaf.has(media) && !spent && seen() && Date.now() >= failUntil;

  // ---------- Listening ----------

  function trackOf(m) {
    let stream = streams.get(m);
    if (!stream) {
      try {
        stream = m.captureStream ? m.captureStream() : null;
      } catch {
        stream = null; // protected video, or media from another site that doesn't allow it
      }
      if (stream) streams.set(m, stream);
    }
    // When another video loads in the same player, its sound arrives as a new track and the
    // old one stays "live" but silent: the newest is the one that is playing.
    const live = stream ? stream.getAudioTracks().filter((t) => t.readyState === "live") : [];
    return live[live.length - 1] || null;
  }

  function release() {
    clearTimeout(retapTimer);
    if (tap) tap.stop();
    tap = null;
    tapped = null;
    if (link) {
      link.send({ cmd: "stop" });
      link.close();
    }
    link = null;
  }

  function wait(ms) {
    clearTimeout(timer);
    stage = "waiting";
    timer = setTimeout(probe, ms);
  }

  // Lets go of the listener. `keep` leaves the caption up (a paused video).
  function standDown(keep) {
    clearTimeout(timer);
    clearTimeout(lostTimer);
    lostTimer = 0;
    release();
    stage = "idle";
    first = null;
    gotten();
    if (!keep) hide();
    chipSync();
  }

  function again(ms) {
    release();
    first = null;
    gotten();
    hide();
    wait(ms);
  }

  // A probe ended and no Quran was found.
  function missed() {
    if (first && Date.now() - first.at < CONFIRM_MS) {
      timer = setTimeout(missed, CONFIRM_MS);
      return;
    }
    const plan = keen() ? KEEN : PLAIN;
    const rest = round < plan.rest.length ? plan.rest[round] : plan === KEEN ? plan.rest[plan.rest.length - 1] : 0;
    round++;
    release();
    first = null;
    hide();
    if (rest) return wait(rest * 1000);
    stage = "idle";
    spent = true;
  }

  function probeMs() {
    const plan = keen() ? KEEN : PLAIN;
    return plan.probe[Math.min(round, plan.probe.length - 1)] * 1000;
  }

  function startTake() {
    const near = last && Date.now() - last.at < RESUME_MS ? { surah: last.surah, ayah: last.ayah } : true;
    link.send({ cmd: "start", sampleRate: HFTap.RATE, follow: near, polite: true, discard: true });
  }

  // The sound's track ended or changed while it was being read.
  function tapEnded() {
    tap = null;
    tapped = null;
    if (stage === "idle") return;
    if (media && plain(media)) {
      // One clip after another: the same take reads the next one (consider() lets go when none comes).
      if (sounding(media)) retap();
      return;
    }
    again(1000); // the video's sound changed (a new video, an advert)
  }

  function openTap(track) {
    tapped = track;
    tap = HFTap.open(track, (pcm) => link && link.send({ cmd: "audio", pcm }), tapEnded);
  }

  // The take goes on with the sound that is playing now.
  function retap() {
    clearTimeout(retapTimer);
    if (!link || !taking() || !sounding(media)) return;
    const track = trackOf(media);
    if (track && track === tapped && tap) return;
    if (!track) return void (retapTimer = setTimeout(retap, 200));
    if (tap) tap.stop();
    try {
      openTap(track);
    } catch {
      standDown(false);
    }
  }

  function probe() {
    // Between two clips of one recitation: look again in a moment.
    if (!wanted() && media && plain(media) && media.ended && Date.now() - endedAt < GAP_MS && S.captions && seen()) return wait(300);
    if (!wanted()) return standDown(media && media.paused && !media.ended);
    const track = trackOf(media);
    if (!track) {
      // A video that has only just started may not have its sound yet: look a few times.
      const n = (tries.get(media) || 0) + 1;
      tries.set(media, n);
      if (n < 4) return wait(1500);
      deaf.add(media);
      return standDown(false);
    }
    tries.delete(media);
    stage = "opening";
    try {
      const mine = HFListen.connect(
        (msg) => link === mine && onMessage(msg, track),
        () => {
          if (link !== mine) return;
          link = null;
          again(BUSY_MS);
        }
      );
      link = mine;
      link.send({ cmd: "open" });
    } catch {
      // The extension was reloaded or removed while this page stayed open.
      dead = true;
      link = null;
      stage = "idle";
      if (host) host.remove();
    }
  }

  function onMessage(msg, track) {
    if (msg.type === "error") {
      if (msg.error && (msg.error.code === "busy" || msg.error.code === "superseded")) return again(BUSY_MS);
      failUntil = Date.now() + FAIL_MS;
      setTimeout(consider, FAIL_MS + 500);
      return standDown(false);
    }
    if (msg.type === "taken") return again(BUSY_MS);
    if (msg.type === "status") {
      if (stage === "opening") getting(msg);
      return;
    }
    if (msg.type === "opened") {
      gotten();
      if (!opened) {
        opened = true;
        HFAlive.set({ modelOpened: true }).catch(() => {});
      }
      return startTake();
    }
    if (msg.type === "started") {
      if (!tap) {
        try {
          openTap(sounding(media) ? trackOf(media) || track : track);
        } catch {
          deaf.add(media);
          return standDown(false);
        }
      }
      if (stage === "opening") {
        stage = "listening";
        clearTimeout(timer);
        timer = setTimeout(missed, probeMs());
      }
      return;
    }
    if (msg.type === "place") return onPlace(msg);
    // A take has a longest length: when one ends by itself, the next begins where it was.
    if (msg.type === "event" && msg.event && msg.event.type === "ended") return startTake();
  }

  function onPlace(msg) {
    if (!msg.visible) {
      first = null;
      if (stage !== "following") return;
      // The recitation stopped, or went somewhere the listener can't follow.
      if (!lingerTimer) lingerTimer = setTimeout(hide, LINGER_MS);
      if (!lostTimer) {
        lostTimer = setTimeout(() => {
          lostTimer = 0;
          if (stage !== "following") return;
          stage = "listening";
          round = 0;
          timer = setTimeout(missed, probeMs());
          chipSync();
        }, LOST_MS);
      }
      return;
    }
    const place = { surah: msg.surah, ayah: msg.ayah, word: msg.word, words: msg.words, at: Date.now() };
    if (stage !== "following") {
      if (stage !== "listening") return;
      // One place alone isn't shown: the recitation has to go on from it.
      if (!first || first.surah !== place.surah || place.at - first.at > CONFIRM_MS) {
        first = place;
        return;
      }
      if (first.ayah === place.ayah && first.word === place.word) return;
      first = null;
      found = true;
      stage = "following";
      clearTimeout(timer);
    }
    clearTimeout(lostTimer);
    lostTimer = 0;
    last = place;
    show(place);
  }

  // ---------- Which video ----------

  function forget() {
    round = 0;
    found = false;
    spent = false;
    last = null;
    first = null;
  }

  function pick() {
    if (sounding(media)) return;
    let best = null;
    let size = -1;
    for (const m of [...document.querySelectorAll("video, audio"), ...loose]) {
      if (!sounding(m)) continue;
      const r = m.getBoundingClientRect();
      if (r.width * r.height > size) {
        best = m;
        size = r.width * r.height;
      }
    }
    if (best && best !== media) {
      // A sound that takes over from one that just ended goes on with it: the same take,
      // the same place in the Quran. Anything else starts over.
      const on = plain(best) && !!media && plain(media) && Date.now() - endedAt < GAP_MS;
      if (!(on && taking())) standDown(!!(on && drawn.kind === "ayah"));
      media = best;
      if (!on) forget();
    } else if (media && !here(media)) {
      standDown(false);
      media = null;
    }
  }

  // A player the page keeps to itself (listen/loose.js): its events don't reach the page.
  document.addEventListener("hf-loose-media", (e) => {
    const m = e.relatedTarget;
    if (!(m instanceof HTMLMediaElement)) return;
    loose.delete(m);
    loose.add(m);
    if (loose.size > 6) loose.delete(loose.values().next().value);
    if (known.has(m)) return;
    known.add(m);
    for (const type of ["playing", "pause", "ended", "volumechange"]) m.addEventListener(type, onState);
    for (const type of ["emptied", "seeked"]) m.addEventListener(type, onSwap);
  });

  function consider() {
    if (dead) return;
    pick();
    if (wanted()) {
      clearTimeout(pauseTimer);
      pauseTimer = 0;
      if (stage === "idle") wait(last ? 300 : SETTLE_MS);
      else if (taking()) retap();
    } else if (stage !== "idle") {
      const paused = media && here(media) && media.paused && !media.ended && S.captions && seen();
      // A sound without a picture that ended may be one clip of several: wait for the next.
      const between = media && here(media) && plain(media) && (media.ended || Date.now() - endedAt < GAP_MS) && S.captions && seen();
      if (!paused && !between) standDown(false);
      else if (!pauseTimer || pauseGap !== !!between) {
        clearTimeout(pauseTimer);
        pauseGap = !!between;
        pauseTimer = setTimeout(() => {
          pauseTimer = 0;
          if (!wanted() && stage !== "idle") standDown(!pauseGap);
        }, pauseGap ? GAP_MS : PAUSE_MS);
      }
    } else if (!(media && here(media) && media.paused && !media.ended && S.captions && seen()) && !(media && plain(media) && Date.now() - endedAt < GAP_MS)) {
      if (drawn.kind !== "ask") hide();
    }
    chipSync();
    ask();
  }

  function onState(e) {
    const m = e.target;
    if (!(m instanceof HTMLMediaElement)) return;
    if (m.videoWidth > 0) pictured.add(m);
    if (e.type === "ended" && plain(m)) endedAt = Date.now();
    if (e.type === "playing") {
      if (m.duration < 8 && plain(m) && (Date.now() - endedAt < GAP_MS || (m === media && stage !== "idle"))) linked.add(m);
      else linked.delete(m);
    }
    consider();
  }
  // A new video in the same player, or a jump to another part of this one: start over.
  // (A sound with no picture that goes straight on to its next clip is the same recitation.)
  function onSwap(e) {
    const m = e.target;
    if (m !== media) return;
    if (e.type === "emptied") {
      const on = plain(media) && (taking() || Date.now() - endedAt < GAP_MS);
      if (on) endedAt = Date.now();
      closed.delete(media);
      deaf.delete(media);
      tries.delete(media);
      streams.delete(media); // the next video's sound is captured afresh
      if (!(on && taking())) standDown(!!(on && drawn.kind === "ayah"));
      if (!on) forget();
    } else {
      round = 0;
      spent = false;
      if (stage === "waiting") wait(1500);
    }
    consider();
  }
  for (const type of ["playing", "pause", "ended", "volumechange"]) document.addEventListener(type, onState, true);
  for (const type of ["emptied", "seeked"]) document.addEventListener(type, onSwap, true);
  document.addEventListener("visibilitychange", consider);

  // ---------- The strip ----------

  const CSS = `
    :host { all: initial; }
    .wrap {
      --ink: 255, 255, 255; --page: 14, 16, 22; --shade: 0, 0, 0;
      --rim: .34; --lift: .8; --frost: .4; --sheen: .12; --iri: .08;
      position: fixed; left: 0; top: 0; width: 0; height: 0;
      font: 14px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
      color: rgb(var(--ink)); -webkit-font-smoothing: antialiased; text-align: center;
    }
    .at { position: absolute; left: 0; top: 0; transform: translate(-50%, -100%); }
    /* The project's clear glass, in its dark form: the video shows through, bent at the
       rim and softened in the middle, with a rainbow at the rim that is barely there. */
    .strip {
      position: relative; box-sizing: border-box; overflow: hidden; border-radius: 26px; pointer-events: none;
      background:
        linear-gradient(180deg, rgba(255, 255, 255, calc(var(--rim) * var(--sheen))), rgba(255, 255, 255, 0) 55%),
        rgba(var(--page), var(--frost));
      -webkit-backdrop-filter: blur(7px) saturate(115%);
      backdrop-filter: blur(7px) saturate(115%);
      /* A bubble's edge, not a border: light gathers softly inside the whole rim. */
      box-shadow:
        inset 0 1px 1px rgba(255, 255, 255, calc(var(--rim) * .28)),
        inset 0 -1px 1px rgba(255, 255, 255, calc(var(--rim) * .12)),
        inset 0 0 26px -5px rgba(255, 255, 255, calc(var(--rim) * .3)),
        inset 0 12px 18px -12px rgba(255, 255, 255, calc(var(--rim) * .4)),
        0 0 0 .5px rgba(var(--shade), .06),
        0 1px 2px rgba(var(--shade), .16),
        0 18px 36px -18px rgba(var(--shade), .6);
      opacity: 0; transform: translateY(6px) scale(.985);
      transition: opacity .3s ease, transform .44s cubic-bezier(.2, .9, .25, 1), height .34s cubic-bezier(.3, .7, .2, 1);
    }
    .strip.in { opacity: 1; transform: none; pointer-events: auto; }
    .strip::after {
      content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
      background:
        linear-gradient(135deg, rgba(255, 255, 255, calc(var(--rim) * .42)) 0%, rgba(255, 255, 255, calc(var(--rim) * .1)) 32%, rgba(255, 255, 255, calc(var(--rim) * .03)) 62%, rgba(255, 255, 255, calc(var(--rim) * .26)) 100%),
        conic-gradient(from 200deg, rgba(255, 150, 190, calc(.5 * var(--iri))), rgba(140, 190, 255, calc(.55 * var(--iri))), rgba(160, 250, 215, calc(.45 * var(--iri))), rgba(220, 170, 255, calc(.5 * var(--iri))), rgba(255, 210, 160, calc(.5 * var(--iri))), rgba(255, 150, 190, calc(.5 * var(--iri))));
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor; mask-composite: exclude;
    }
    .inner { padding: 12px 24px 11px; transition: opacity .14s ease; text-shadow: 0 1px 2px rgba(0, 0, 0, .45), 0 0 10px rgba(0, 0, 0, .35); }
    .inner.swap { opacity: 0; }
    .lines { position: relative; transition: transform .5s cubic-bezier(.3, .7, .2, 1); }
    .ar {
      direction: rtl; overflow: hidden; line-height: 1.95; max-height: 3.9em;
      font-family: "HF Uthmanic Hafs", "KFGQPC Uthmanic Script HAFS", "Amiri Quran", "Amiri", "Noto Naskh Arabic", "Geeza Pro", "Traditional Arabic", serif;
    }
    /* Amiri Quran draws its small marks high above the line: it gets taller lines. */
    .strip.f-amiri .ar { line-height: 2.2; max-height: 4.4em; font-family: "HF Amiri Quran", "Amiri Quran", "Amiri", "Noto Naskh Arabic", "Geeza Pro", "Traditional Arabic", serif; }
    .strip.f-indopak .ar { line-height: 2.25; max-height: 4.5em; font-family: "HF KFGQPC Nastaleeq", "Noto Naskh Arabic", "Geeza Pro", "Traditional Arabic", serif; }
    .strip.f-plain .ar { line-height: 1.8; max-height: 3.6em; font-family: "Geeza Pro", "Noto Naskh Arabic", "Segoe UI", "Traditional Arabic", "Arial", sans-serif; }
    .w { color: rgba(255, 255, 255, .5); transition: color .3s ease; }
    .w.was { color: rgba(255, 255, 255, .76); }
    .w.now, .ar.whole .w { color: #fff; }
    .tr { overflow: hidden; line-height: 1.45; max-height: 2.9em; margin-top: 3px; color: rgba(255, 255, 255, .82); }
    .tr[hidden] { display: none; }
    /* Tajweed colors (a setting): the word being recited is at full strength, the rest fainter. */
    .ar.tj .w { color: #fff; opacity: .6; transition: opacity .3s ease; }
    .ar.tj .w.was { opacity: .82; }
    .ar.tj .w.now, .ar.tj.whole .w { opacity: 1; }
    .tj-ham_wasl, .tj-slnt, .tj-laam_shamsiyah, .tj-idgham_mutajanisayn, .tj-idgham_mutaqaribayn { color: #a3a9b0; }
    .tj-madda_normal { color: #6fa0ff; } .tj-madda_permissible { color: #8a96ff; } .tj-madda_obligatory { color: #6b8cff; } .tj-madda_necessary { color: #7b83ff; }
    .tj-qalaqah { color: #ff5a5f; } .tj-ghunnah { color: #ff9a4d; } .tj-iqlab { color: #4fd0ff; }
    .tj-idgham_ghunnah { color: #3ecf9a; } .tj-idgham_wo_ghunnah, .tj-idgham_shafawi { color: #6bd66b; }
    .tj-ikhafa { color: #d07ae0; } .tj-ikhafa_shafawi { color: #e879c6; }
    /* The other caption styles (a setting). Bubble: a rounder, brighter drop of glass. */
    .strip.s-bubble { --frost: .12; --sheen: .5; --rim: .6; border-radius: 34px;
      background: linear-gradient(180deg, rgba(255, 255, 255, .22), rgba(255, 255, 255, .1) 60%), rgba(var(--page), var(--frost));
      -webkit-backdrop-filter: blur(14px) saturate(160%); backdrop-filter: blur(14px) saturate(160%); }
    .strip.s-bubble .inner { padding: 12px 28px 13px; }
    .strip.s-bubble .w { color: rgba(255, 255, 255, .66); }
    .strip.s-bubble .w.was { color: rgba(255, 255, 255, .84); }
    .strip.s-bubble .w.now, .strip.s-bubble .ar.whole .w { color: #fff; }
    .strip.s-bubble .tr { color: #fff; }
    /* Plain: only the words. Classic: black boxes, like a player's own captions. */
    .strip.s-plain, .strip.s-classic { background: none; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; border-radius: 0; overflow: visible; }
    .strip.s-plain::after, .strip.s-classic::after { display: none; }
    .strip.s-plain .inner { text-shadow: 0 1px 2px rgba(0, 0, 0, .95), 0 0 6px rgba(0, 0, 0, .8), 0 0 14px rgba(0, 0, 0, .55); }
    .strip.s-plain .w { color: rgba(255, 255, 255, .74); }
    .strip.s-plain .w.was { color: rgba(255, 255, 255, .88); }
    .strip.s-plain .w.now, .strip.s-plain .ar.whole .w { color: #fff; }
    .strip.s-plain .tr { color: #fff; font-weight: 600; }
    .strip.s-classic .inner { text-shadow: none; }
    .strip.s-classic .ar { line-height: 2.15; max-height: 4.3em; }
    .strip.s-classic .w { color: #fff; background: rgba(0, 0, 0, .8); padding: 3px 0 5px; box-shadow: 5px 0 0 rgba(0, 0, 0, .8), -5px 0 0 rgba(0, 0, 0, .8); }
    .strip.s-classic .w.now { color: #ffe27a; }
    .strip.s-classic .tr { color: #fff; line-height: 1.6; max-height: 3.2em; margin-top: 4px; }
    .strip.s-classic .tr .t { background: rgba(0, 0, 0, .8); padding: 2px 8px; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    .strip.s-classic.in:hover .tools, .strip.s-plain.in:hover .tools { opacity: 1; }
    .strip:not(.s-glass) .where { display: none; }
    .where { margin-top: 6px; font-size: 11px; line-height: 1.3; color: rgba(255, 255, 255, .5); font-variant-numeric: tabular-nums; }
    .tools { position: absolute; bottom: 7px; right: 9px; text-shadow: none; display: flex; gap: 4px; opacity: 0; transition: opacity .2s ease; }
    .strip.in:hover .tools, .tools:focus-within { opacity: 1; }
    button { all: unset; box-sizing: border-box; cursor: pointer; font: inherit; color: inherit; -webkit-tap-highlight-color: transparent; }
    .tools button { height: 22px; padding: 0 9px; border-radius: 999px; font-size: 11px; line-height: 22px; color: rgba(255, 255, 255, .86); background: rgba(40, 42, 50, .72); }
    .tools button:hover { background: rgba(70, 72, 82, .86); color: #fff; }
    .tools .x { width: 22px; padding: 0; text-align: center; font-size: 14px; }
    /* Folded away: a small chip at the video's corner. Its block bars move while the
       recitation is being followed, so it is plain that captions are still working. */
    .chipat { position: absolute; left: 0; top: 0; transform: translate(-100%, -100%); }
    .chip {
      display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 13px 0 11px; border-radius: 999px; white-space: nowrap;
      font-size: 12.5px; font-weight: 600; line-height: 32px; color: rgba(255, 255, 255, .9); font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px rgba(0, 0, 0, .3);
      background: linear-gradient(180deg, rgba(255, 255, 255, calc(var(--rim) * var(--sheen))), rgba(255, 255, 255, 0) 55%), rgba(var(--page), .46);
      -webkit-backdrop-filter: blur(10px) saturate(120%); backdrop-filter: blur(10px) saturate(120%);
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .2), inset 0 1px 1px rgba(255, 255, 255, .3), 0 1px 2px rgba(0, 0, 0, .24), 0 10px 22px -12px rgba(0, 0, 0, .7);
      opacity: 0; transform: translateY(4px) scale(.96); pointer-events: none;
      transition: opacity .25s ease, transform .35s cubic-bezier(.2, .9, .25, 1), background-color .15s ease;
    }
    .chip.in { opacity: 1; transform: none; pointer-events: auto; }
    .chip .lbl { display: inline-block; max-width: 220px; overflow: hidden; transition: max-width .35s cubic-bezier(.3, .7, .2, 1), opacity .25s ease, margin .35s ease; }
    .chip.bare, .chip.quiet { padding: 0 9px; }
    .chip.bare .lbl, .chip.quiet .lbl { max-width: 0; opacity: 0; margin-left: -8px; }
    .chip.quiet { color: rgba(255, 255, 255, .6); }
    .chip.wait .wv i { opacity: 1; animation: wvwait 1.1s ease-in-out infinite; }
    .chip.wait .wv i:nth-child(2) { animation-delay: .12s; } .chip.wait .wv i:nth-child(3) { animation-delay: .24s; }
    .chip.wait .wv i:nth-child(4) { animation-delay: .36s; } .chip.wait .wv i:nth-child(5) { animation-delay: .48s; }
    @keyframes wvwait { 0%, 100% { transform: scaleY(.25); opacity: .45; } 50% { transform: scaleY(.62); opacity: 1; } }
    .chip:hover { color: #fff; background-color: rgba(255, 255, 255, .1); }
    .chip:active { transform: scale(.96); }
    .wv { display: inline-flex; align-items: center; gap: 2.5px; height: 16px; }
    .wv i { width: 3px; height: 100%; border-radius: 1.5px; background: currentColor; transform: scaleY(.25); opacity: .6; }
    .chip.live .wv i { opacity: 1; animation: wv 1.05s ease-in-out infinite; }
    .chip.live .wv i:nth-child(1) { animation-delay: -.2s; } .chip.live .wv i:nth-child(2) { animation-delay: -.62s; }
    .chip.live .wv i:nth-child(3) { animation-delay: -.05s; } .chip.live .wv i:nth-child(4) { animation-delay: -.8s; }
    .chip.live .wv i:nth-child(5) { animation-delay: -.4s; }
    @keyframes wv { 0%, 100% { transform: scaleY(.3); } 35% { transform: scaleY(1); } 70% { transform: scaleY(.55); } }
    .q { font-size: 14px; font-weight: 600; }
    .note { margin-top: 2px; font-size: 12px; color: rgba(255, 255, 255, .66); }
    .wait { --w-ink: #fff; --w-sub: rgba(255, 255, 255, .84); --w-off: rgba(255, 255, 255, .28); --w-tall: 24px; }
    .inner.wait { padding: 16px 22px 15px; }
    .wait .hfw { gap: 11px; }
    .wait .hfw-top { font-size: 15px; }
    .wait .tools { top: 15px; bottom: auto; right: 18px; }
    .wait .hfw-top { transition: padding .2s ease; }
    .strip.in:hover .wait .hfw-top, .wait:focus-within .hfw-top { padding-right: 30px; } /* room for the close button */
    .btns { display: flex; justify-content: center; gap: 8px; margin: 10px 0 3px; text-shadow: none; }
    .btns button { height: 30px; padding: 0 15px; border-radius: 999px; font-size: 12.5px; font-weight: 600; line-height: 30px; transition: transform .36s cubic-bezier(.3, 1.7, .45, 1), background-color .2s ease; }
    .btns button:hover { transform: scale(1.05); }
    .btns button:active { transform: scale(.96); transition-duration: .1s; }
    .btns .yes { background: #fff; color: rgb(16, 18, 24); }
    .btns .no { background: rgba(255, 255, 255, .13); }
    .btns .no:hover { background: rgba(255, 255, 255, .2); }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) { .strip, .inner, .lines, .w, .chip { transition: none; } .strip, .chip { transform: none; } .chip.live .wv i, .chip.wait .wv i { animation: none; transform: scaleY(.7); } }
  `;
  const LENS = { post: "saturate(115%)", soft: 4.5, magnify: 0.02, clear: 0.3, bezel: (d) => d * 0.4, strength: (d) => d * 0.36 };
  const MARKS = /^[ؕ-ؚۖ-ۭ࣓-ࣿ]+$/; // pause marks and other signs that stand alone

  let host = null;
  let root = null;
  let at = null;
  let strip = null;
  let inner = null;
  let chipAt = null;
  let chip = null;
  let chipLabel = null;
  let sheet = null;
  let placeTimer = 0;
  let swapTimer = 0;
  let fitTimer = 0;
  let shown = null; // the place the strip is showing, or is about to
  let drawn = { kind: "", key: "", width: 0, x: 0, y: 0 }; // what is in the strip, and where it sits
  const texts = new Map(); // surah -> { arabic, translation }, null while loading, false if it failed

  function build() {
    if (host) return;
    host = document.createElement("div");
    host.id = "hifz-focus-captions";
    host.style.cssText = "all:initial!important;position:fixed!important;left:0!important;top:0!important;width:0!important;height:0!important;z-index:2147483647!important;pointer-events:none!important;display:block!important";
    root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS + HFWait.css;
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    at = document.createElement("div");
    at.className = "at";
    strip = document.createElement("div");
    strip.className = "strip";
    strip.setAttribute("role", "status");
    inner = document.createElement("div");
    inner.className = "inner";
    strip.append(inner);
    at.append(strip);
    chipAt = document.createElement("div");
    chipAt.className = "chipat";
    chip = document.createElement("button");
    chip.className = "chip";
    chip.dataset.do = "open";
    const bars = el("span", "wv");
    bars.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 5; i++) bars.append(document.createElement("i"));
    chipLabel = el("span", "lbl", "Captions");
    chip.append(bars, chipLabel);
    chipAt.append(chip);
    wrap.append(at, chipAt);
    root.append(style, wrap);
    sheet = globalThis.HFGlass ? HFGlass.sheet(root) : null;
    // The caption can be moved off what it covers, and stays where it was put (drag.js).
    // Its glass is cut for what is behind it, so it is cut again once it has been let go.
    if (globalThis.HFDrag) mover = HFDrag.make(at, "caption", { handle: strip, box: strip, end: () => fit() });
    strip.addEventListener("click", onClick);
    chip.addEventListener("click", onClick);
  }

  // The part of the window the caption sits in: the video, or the window itself for sound
  // with no picture (or a picture scrolled away).
  function frame() {
    const view = { left: 0, top: 0, right: innerWidth, bottom: innerHeight, video: false };
    if (!media || !media.isConnected) return view; // (a player that is not on the page: the bottom of the window)
    const m = media.getBoundingClientRect();
    if (m.width < 220 || m.height < 120) return view;
    const r = { left: Math.max(0, m.left), top: Math.max(0, m.top), right: Math.min(innerWidth, m.right), bottom: Math.min(innerHeight, m.bottom), video: true };
    return r.right - r.left < 220 || r.bottom - r.top < 100 ? view : r;
  }

  function place() {
    if (!host) return;
    // In full screen only what is inside the full-screen element is drawn.
    const full = document.fullscreenElement;
    const parent = full && full !== media && media && full.contains(media) ? full : document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
    const r = frame();
    const width = Math.round(Math.max(Math.min(260, innerWidth - 16), Math.min(inner.classList.contains("wait") ? 470 : 660, r.right - r.left - 32)));
    const x = Math.round((r.left + r.right) / 2);
    // Above the player's own controls.
    const y = Math.round(r.bottom - (r.video ? Math.max(58, (r.bottom - r.top) * 0.13) : 24));
    if (x !== drawn.x || y !== drawn.y) {
      at.style.left = `${x}px`;
      at.style.top = `${y}px`;
      drawn.x = x;
      drawn.y = y;
      if (mover && !mover.busy) mover.apply(); // still inside the window from here
    }
    // The chip sits at the video's right, at the same height.
    const cx = Math.round(r.right - 14);
    if (cx !== drawn.cx || y !== drawn.cy) {
      chipAt.style.left = `${cx}px`;
      chipAt.style.top = `${y}px`;
      drawn.cx = cx;
      drawn.cy = y;
    }
    if (width !== drawn.width) {
      drawn.width = width;
      strip.style.width = `${width}px`;
      strip.style.setProperty("--ar", `${Math.max(19, Math.min(27, width / 24)).toFixed(1)}px`);
      strip.style.setProperty("--tr", `${Math.max(12.5, Math.min(14.5, width / 46)).toFixed(1)}px`);
      if (drawn.kind === "ayah") mark();
      fit();
    }
  }

  // The strip is as tall as what is in it. Its glass is cut to its size, so while the size
  // changes it is plain softened glass, and it is cut again once it has settled.
  function fit() {
    if (!strip) return;
    const h = inner.offsetHeight;
    if (h && strip.style.height !== `${h}px`) {
      strip.style.height = `${h}px`;
      if (strip.dataset.hfLens) {
        strip.style.removeProperty("backdrop-filter");
        strip.style.removeProperty("-webkit-backdrop-filter");
        delete strip.dataset.hfLens;
      }
    }
    clearTimeout(fitTimer);
    // Only the glass styles bend what is behind them.
    const glassy = styleNow() === "glass" || styleNow() === "bubble";
    fitTimer = setTimeout(() => sheet && glassy && strip.classList.contains("in") && sheet.lens(strip, LENS), calm.matches ? 0 : 380);
  }

  function reveal() {
    place();
    fit();
    if (!placeTimer) placeTimer = setInterval(chipSync, 300);
    // Shown on the next frame, so it materializes from its resting state.
    requestAnimationFrame(() => strip && drawn.kind && strip.classList.add("in"));
  }

  function hide() {
    clearTimeout(lingerTimer);
    lingerTimer = 0;
    clearTimeout(swapTimer);
    swapTimer = 0;
    shown = null;
    drawn.kind = "";
    drawn.key = "";
    if (!strip) return;
    strip.classList.remove("in");
    keepPlaced();
  }

  // The strip and the chip follow the video around the page while either is up.
  function keepPlaced() {
    const need = !!drawn.kind || !!(chip && chip.classList.contains("in"));
    if (need && !placeTimer) placeTimer = setInterval(chipSync, 300);
    if (!need && placeTimer) {
      clearInterval(placeTimer);
      placeTimer = 0;
    }
  }

  const chapterName = (n) => (globalThis.HF_CHAPTERS && HF_CHAPTERS[n - 1] && HF_CHAPTERS[n - 1][0]) || `Surah ${n}`;

  // The chip is on every video and sound that plays while captions are on, so it is plain
  // that they are working: it says when it is listening, names the ayah while the
  // recitation is followed, and says when what plays is not Quran. Clicking it folds the
  // caption away or brings it back, or listens again.
  let chipSaid = "";
  let chipQuiet = 0;
  function chipSync() {
    const playing = !!media && here(media) && (!media.ended || (plain(media) && stage !== "idle")) && (sounding(media) || (media.ended && stage !== "idle") || (media.paused && (stage !== "idle" || !!drawn.kind || closed.has(media))));
    const on = !dead && playing && S.captions && drawn.kind !== "ask";
    if (!on) {
      if (chip) chip.classList.remove("in");
      chipSaid = "";
      if (drawn.kind) place();
      return keepPlaced();
    }
    build();
    const folded = closed.has(media);
    const live = stage === "following" && !!last;
    let state = "idle";
    let label = "";
    let tip = "";
    if (live) {
      state = "live";
      label = folded ? `${chapterName(last.surah)} ${last.surah}:${last.ayah}` : "";
      tip = folded ? "Show the ayah being recited" : "Fold the caption away";
    } else if (deaf.has(media)) {
      label = "No sound to listen to";
      tip = "This video does not let its sound be heard";
    } else if (Date.now() < failUntil) {
      label = "Captions paused";
      tip = "Listening could not start. It tries again shortly";
    } else if (stage === "opening" && waitTimer) {
      state = "wait";
      label = "Getting ready";
      tip = "The listening model downloads once, the first time";
    } else if (stage === "opening" || stage === "listening" || (stage === "waiting" && !round)) {
      state = "wait";
      label = "Listening";
      tip = "Listening for Quran in what is playing";
    } else if (!media.paused) {
      label = "Not Quran";
      tip = "No Quran was heard. Click to listen again";
    }
    // A line that only says nothing is happening shrinks to the icon after a moment.
    const said = `${state}|${label}`;
    if (said !== chipSaid) {
      chipSaid = said;
      clearTimeout(chipQuiet);
      chip.classList.remove("quiet");
      if (state === "idle" && label) chipQuiet = setTimeout(() => chip && chip.classList.add("quiet"), 4000);
      chipLabel.textContent = label;
      chip.classList.toggle("bare", !label);
      chip.classList.toggle("live", state === "live");
      chip.classList.toggle("wait", state === "wait");
      chip.title = tip || "Quran captions";
      chip.setAttribute("aria-label", `Quran captions. ${label ? label + ". " : ""}${tip}`);
    }
    place();
    chip.classList.add("in");
    keepPlaced();
  }

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  // The first wait for the listening model, in place of an ayah: how far it is, until
  // captions can start. A wait too short to read isn't shown, nor one that was closed.
  function getting(msg) {
    if (!follow) follow = HFListen.progress();
    const at = follow(msg);
    if (at.phase === "ready" || (opened && at.phase !== "downloading" && !waitTimer)) return;
    if (!waitTimer) waitTimer = setTimeout(() => ((waitTimer = -1), stage === "opening" && drawWait()), 350);
    waitAt = at;
    if (waitTimer === -1) drawWait();
  }

  function drawWait() {
    if (!waitAt || (media && closed.has(media))) return;
    build();
    if (!waitView) waitView = HFWait.create({ title: "Getting captions ready", lines: 60, once: true });
    waitView.set(waitAt);
    if (drawn.kind === "wait") return;
    for (const name of STYLES) strip.classList.remove(`s-${name}`); // the plain styles have no background to read it on
    inner.className = "inner wait";
    inner.replaceChildren(waitView.el, closer());
    drawn.kind = "wait";
    drawn.key = "";
    reveal();
  }

  // The wait is over, or given up.
  function gotten() {
    clearTimeout(waitTimer > 0 ? waitTimer : 0);
    waitTimer = 0;
    follow = null;
    waitAt = null;
    if (waitView) waitView.end();
    if (drawn.kind === "wait") hide();
  }

  // The button that folds the captions away on this video.
  function closer() {
    const tools = el("div", "tools");
    const x = el("button", "x", "×");
    x.dataset.do = "close";
    x.title = "Fold captions away on this video";
    x.setAttribute("aria-label", x.title);
    tools.append(x);
    return tools;
  }

  function ask() {
    if (dead || asked || S.captions || S.captionsAsked || !sounding(media) || !seen() || !hinted()) return;
    asked = true;
    setTimeout(() => {
      if (dead || S.captions || S.captionsAsked || !sounding(media) || drawn.kind) return (asked = false);
      build();
      const btns = el("div", "btns");
      const yes = el("button", "yes", "Turn on");
      yes.dataset.do = "on";
      const no = el("button", "no", "No thanks");
      no.dataset.do = "no";
      btns.append(yes, no);
      inner.className = "inner ask";
      inner.replaceChildren(el("div", "q", "Show the ayah and its translation when a video recites Quran?"), el("div", "note", "It listens on this computer. The first time, a 55 MB listening model downloads."), btns);
      drawn.kind = "ask";
      reveal();
    }, SETTLE_MS);
  }

  function onClick(e) {
    const btn = e.target.closest("button");
    if (!btn) return;
    e.stopPropagation();
    const what = btn.dataset.do;
    try {
      if (what === "on") {
        hide();
        HFAlive.set({ captions: true, captionsAsked: true }).catch(() => {});
      } else if (what === "no") {
        hide();
        HFAlive.set({ captionsAsked: true }).catch(() => {});
      } else if (what === "close" && media) {
        // Folded away for this video: the chip stays, and it goes on listening.
        closed.add(media);
        hide();
        chipSync();
      } else if (what === "open" && media) {
        if (stage === "following" && last) {
          // Folds the caption away, or brings it back.
          if (closed.has(media)) {
            closed.delete(media);
            show(last);
          } else {
            closed.add(media);
            hide();
          }
        } else {
          // Nothing is being followed: listen again, from the start.
          closed.delete(media);
          deaf.delete(media);
          tries.delete(media);
          failUntil = 0;
          round = 0;
          spent = false;
          if (stage === "idle" || stage === "waiting") wait(0);
        }
        chipSync();
      }
    } catch {}
  }

  // The ayah's words as they are counted when recited: a pause mark standing alone belongs
  // to the word before it.
  function wordsOf(text) {
    const out = [];
    let lead = "";
    for (const token of String(text).trim().split(/\s+/)) {
      if (!token) continue;
      if (MARKS.test(token)) {
        if (out.length) out[out.length - 1] += ` ${token}`;
        else lead += `${token} `;
      } else {
        out.push(lead + token);
        lead = "";
      }
    }
    return out;
  }

  // The same counting for the tajweed text ([[text, class], ...] per written word): each
  // counted word as its runs.
  function runsOf(written) {
    const out = [];
    let lead = [];
    for (const runs of written || []) {
      const plain = runs.map((r) => r[0]).join("");
      if (!plain) continue;
      if (MARKS.test(plain)) {
        if (out.length) out[out.length - 1].push([" ", ""], ...runs);
        else lead.push(...runs, [" ", ""]);
      } else {
        out.push([...lead, ...runs]);
        lead = [];
      }
    }
    return out;
  }

  // One word in its tajweed colors. The letters are always the ayah's own text (`word`);
  // the tajweed text only says which letters get which color, and it is used only when it
  // has the same number of letters (its edition writes a few marks with other code points).
  // Null when it does not fit: the word is then shown plain.
  const SKIP = /[\s\u200c]/;
  function colorWord(word, runs) {
    const classes = [];
    for (const [part, cls] of runs) for (const ch of part) if (!SKIP.test(ch)) classes.push(/^[a-z_]+$/.test(cls) ? cls : "");
    const letters = [...word];
    if (letters.filter((ch) => !SKIP.test(ch)).length !== classes.length) return null;
    const w = el("span", "w");
    let at = 0;
    let cls = null;
    let text = "";
    const flush = () => {
      if (text) w.append(cls ? el("span", `tj-${cls}`, text) : text);
      text = "";
    };
    for (const ch of letters) {
      if (!SKIP.test(ch)) {
        const next = classes[at++];
        if (next !== cls) flush();
        cls = next;
      }
      text += ch;
    }
    flush();
    return w;
  }

  async function loadText(surah) {
    texts.set(surah, null);
    let text = false;
    try {
      const got = await HFAlive.send({ type: "captionText", chapter: surah, tajweed: !!S.captionTajweed && colorsFit(), script: scriptNow() });
      if (got && got.ok) text = { arabic: got.arabic || {}, translation: got.translation || null, tajweed: got.tajweed || null };
    } catch {}
    texts.set(surah, text);
    if (shown && shown.surah === surah) show(shown);
  }

  function show(place) {
    if (media && closed.has(media)) return chipSync(); // folded away: the chip names the ayah
    clearTimeout(lingerTimer);
    lingerTimer = 0;
    shown = place;
    const text = texts.get(place.surah);
    if (text === undefined) loadText(place.surah);
    if (text == null) return; // drawn when the text arrives
    build();
    const key = `${place.surah}:${place.ayah}`;
    if (drawn.kind === "ayah" && drawn.key === key) return mark();
    if (swapTimer) return;
    // A new ayah: the old one fades out, the strip takes the new one's height, it fades in.
    const up = strip.classList.contains("in") && drawn.kind === "ayah" && !calm.matches;
    if (up) inner.classList.add("swap");
    swapTimer = setTimeout(
      () => {
        swapTimer = 0;
        if (!shown) return;
        write(shown, texts.get(shown.surah) || { arabic: {} });
        inner.classList.remove("swap");
        reveal();
      },
      up ? 140 : 0
    );
  }

  function write(place, text) {
    const name = chapterName(place.surah);
    const ar = el("div", "ar");
    ar.lang = "ar";
    ar.style.fontSize = "var(--ar)";
    const arLines = el("div", "lines");
    const plainWords = wordsOf(text.arabic[place.ayah] || "");
    // In tajweed colors when that is chosen and its text counts the same words.
    const colored = S.captionTajweed && colorsFit() && text.tajweed ? runsOf(text.tajweed[place.ayah]) : null;
    const tj = !!colored && colored.length === plainWords.length;
    ar.classList.toggle("tj", tj);
    plainWords.forEach((word, i) => {
      if (i) arLines.append(" ");
      arLines.append((tj && colorWord(word, colored[i])) || el("span", "w", word));
    });
    ar.append(arLines);
    const tr = el("div", "tr");
    tr.style.fontSize = "var(--tr)";
    const meaning = S.captionTranslation && text.translation ? text.translation[place.ayah] : "";
    tr.hidden = !meaning;
    const said = el("div", "lines");
    said.append(el("span", "t", meaning || ""));
    tr.append(said);
    inner.className = "inner";
    for (const name of STYLES) strip.classList.toggle(`s-${name}`, name === styleNow());
    for (const name of Object.keys(SCRIPTS)) strip.classList.toggle(`f-${name}`, name === scriptNow());
    typeface(scriptNow());
    inner.replaceChildren(ar, tr, el("div", "where", `${name} ${place.surah}:${place.ayah}`), closer());
    if (!arLines.childElementCount) ar.hidden = true;
    drawn.kind = "ayah";
    drawn.key = `${place.surah}:${place.ayah}`;
    mark();
  }

  // Lights the word being recited and keeps its line (and that part of the translation) in view.
  function mark() {
    const place = shown;
    if (!place || drawn.kind !== "ayah") return;
    const ar = inner.querySelector(".ar");
    const lines = ar.firstElementChild;
    const words = lines.children;
    if (words.length) {
      // When the text counts this ayah's words differently from the listener, no single word is lit.
      const exact = words.length === place.words;
      ar.classList.toggle("whole", !exact);
      const here = exact ? place.word : Math.min(words.length - 1, Math.floor((place.word / Math.max(1, place.words)) * words.length));
      if (exact) for (let i = 0; i < words.length; i++) words[i].className = i < here ? "w was" : i === here ? "w now" : "w";
      const lh = parseFloat(getComputedStyle(ar).lineHeight) || 1;
      const total = Math.max(1, Math.round(lines.offsetHeight / lh));
      const line = Math.round(words[here].offsetTop / lh);
      lines.style.transform = `translateY(${-Math.max(0, Math.min(line, total - 2)) * lh}px)`;
    }
    const tr = inner.querySelector(".tr");
    if (!tr.hidden) {
      const lh = parseFloat(getComputedStyle(tr).lineHeight) || 1;
      const total = Math.max(1, Math.round(tr.firstElementChild.offsetHeight / lh));
      const through = place.words > 1 ? place.word / (place.words - 1) : 0;
      tr.firstElementChild.style.transform = `translateY(${-Math.round(through * Math.max(0, total - 2)) * lh}px)`;
    }
  }

  addEventListener("resize", () => drawn.kind && place(), { passive: true });
  addEventListener("scroll", () => drawn.kind && place(), { passive: true, capture: true });
  document.addEventListener("fullscreenchange", () => drawn.kind && place());

  // ---------- Settings ----------

  try {
    HFAlive.get({ ...S, modelOpened: false }).then(({ modelOpened, ...got }) => {
      opened = !!modelOpened;
      S = got;
      consider();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.modelOpened) opened = !!changes.modelOpened.newValue;
      let mine = false;
      for (const key of Object.keys(S)) {
        if (changes[key]) {
          S[key] = changes[key].newValue === undefined ? DEFAULTS[key] : changes[key].newValue;
          mine = true;
        }
      }
      if (!mine) return;
      if (changes.captionTajweed || changes.captionScript) texts.clear(); // read again: with or without the tajweed text, in the other spelling
      if ((changes.captionTranslation || changes.captionStyle || changes.captionTajweed || changes.captionScript) && shown && drawn.kind === "ayah") {
        drawn.key = "";
        if (strip && strip.dataset.hfLens) {
          strip.style.removeProperty("backdrop-filter");
          strip.style.removeProperty("-webkit-backdrop-filter");
          delete strip.dataset.hfLens;
        }
        show(shown);
      }
      consider();
    });
  } catch {
    dead = true;
  }
})();

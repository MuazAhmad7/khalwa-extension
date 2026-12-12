// Reciting on quran.com: the microphone is followed in the text (listen/listener.js), the
// word being recited is lit on the page, and when the recitation is somewhere else in the
// Qur'an the page goes there. Text the bar has hidden comes back as it is recited, from the
// word where the recitation began. During a session the rest of the surah is dimmed: the
// ayahs you recite come back to full ink and stay so while the microphone is on. A short
// pair of notes plays when listening starts and stops.
//
// Following is not a judgement. What may be said about a recitation comes only from Quran
// Lab's documented engine, which the listener runs on each finished ayah with the model's
// own thresholds (listen/engine.js): where it heard something other than what the ayah
// has, the word is marked here, with what was heard against what the ayah has, and a line
// saying that automatic feedback can be wrong. An ayah it read with nothing to mark gets a
// green end mark. Anything it could not read is left unmarked.
//
// The bar (content.js) draws the button from `state`, and decides what a read ayah counts for.
//
// So that reciting starts without a wait: warm() has the listening model opened and the
// text read before the microphone is asked for (the bar calls it when reciting is likely),
// and the microphone is heard from the moment it is allowed, so what is recited while the
// take is still starting is kept and passed on when it has.
//
// globalThis.HFRecite = { state, toggle(where), stop(), resume(where), warm(), onChange(fn),
//   onLevel(fn), onJudged(fn), configure({ show, style }), forget(), marks }
(() => {
  if (globalThis.HFRecite) return;

  const RESUME_KEY = "hf-recite"; // kept across the jump to another surah, so listening goes on there
  const RESUME_MS = 20000;
  const JUMP_WAIT_MS = 700; // a place off the page must hold this long before the page goes there
  const JUMP_EVERY_MS = 6000;
  const BACK_AYAHS = 3; // text is shown again from the word the recitation began at, when that is this near
  const LAST_WORD_MS = 8000; // how long the listener gets to read the ayah the microphone was turned off in
  const WARM_MS = 10 * 60000; // how long the listening model is kept ready after it was last likely to be used
  const WAIT_SHOW_MS = 350; // a wait for the model shorter than this isn't shown
  const EARLY_PIECES = 30; // what is kept of the microphone (about 10 seconds) while a take is still starting
  const NOTE = "Automatic feedback can be wrong. It does not replace a teacher.";
  // A mark made at a set that catches more says so: more of those are wrong.
  const SET_NAME = { balanced: "More", sensitive: "Most", very_sensitive: "Most" };
  const noteOf = (m) => (m && SET_NAME[m.set] ? `Marked at “${SET_NAME[m.set]}”, which is wrong more often. ${NOTE}` : NOTE);

  // stage: off, asking (for the microphone), loading (the model), listening (nothing placed yet), following
  // getting: the first time the model is used here, how far it is, as HFListen.progress
  //   gives it (connecting, downloading, opening: the last took longest when measured);
  //   whether the microphone is on or the model was opened ahead of use. Else null.
  const state = { on: false, stage: "off", done: 0, total: 0, place: null, error: "", getting: null };
  const options = { show: true, style: "dots", set: "strict" };
  let changed = () => {};
  let levelled = () => {};
  let judged = () => {};
  let listener = null;
  let stream = null;
  let tap = null;
  let early = null; // pieces of the microphone's audio from before the take started, or null once it has
  let ready = null; // a connection that keeps the listening model open ahead of use
  let readyTimer = 0;
  let where = () => null; // the ayah the page is on, asked when a take starts
  let jumpTimer = 0;
  let lastJump = 0;
  let lastScrollKey = "";
  let recited = []; // "surah:ayah" of what was recited since the microphone came on
  const shown = new Map(); // "surah:ayah" -> how many of its words were recited (Infinity: all of it)
  const marks = new Map(); // "surah:ayah" -> { tone, words, flags: [{ word, tone, title, heard, has }] }
  const retaking = new Set(); // ayat being recited again: their old marks stay off the page

  const set = (patch) => {
    Object.assign(state, patch);
    if ("getting" in patch) waitCard();
    changed();
  };

  function explain(e) {
    if (!e) return "Listening stopped.";
    if (e.code === "bridge_unreachable") return "The listening page isn't running.";
    if (e.code === "no_key") return "Listening isn't set up yet.";
    if (e.code === "needs_connection") return "Listening needs the internet the first time.";
    return e.message || "Listening stopped.";
  }

  // ---------- The page ----------

  const wordsOf = (surah, ayah) => document.querySelectorAll(`[data-word-location^="${surah}:${ayah}:"]`);
  const positionOf = (el) => Number(el.getAttribute("data-word-location").split(":")[2]);

  // The element of a followed word, or every word of the ayah when the page counts its
  // words differently from the model's text.
  function wordElements(place) {
    const all = [...wordsOf(place.surah, place.ayah)];
    if (!all.length) return { all, now: [] };
    const positions = new Set(all.map((el) => el.getAttribute("data-word-location").split(":")[2]));
    // The page's last "word" is usually the ayah's number.
    const same = positions.size === place.words || positions.size === place.words + 1;
    const at = String(place.word + 1);
    return { all, now: same ? all.filter((el) => el.getAttribute("data-word-location").split(":")[2] === at) : all, whole: !same };
  }

  // How the page counts an ayah's words against the model's: { same, end } where `end` is
  // the position of the ayah's own end mark (its number), when the page has one.
  function layoutOf(key, words) {
    const positions = new Set();
    for (const el of document.querySelectorAll(`[data-word-location^="${key}:"]`)) positions.add(positionOf(el));
    if (!positions.size) return null;
    return { same: positions.size === words || positions.size === words + 1, end: positions.size === words + 1 ? words + 1 : 0 };
  }

  const TONE = { red: "196, 43, 28", amber: "196, 128, 0", green: "var(--hf-green-rgb, 23, 135, 90)" };

  function flagCss(sel, tone) {
    const c = `rgb(${TONE[tone]})`;
    if (options.style === "wash") return `${sel}{background-color:rgba(${TONE[tone]},.2)!important;border-radius:8px;cursor:help}`;
    if (options.style === "line") {
      return `${sel}{background-image:linear-gradient(${c},${c})!important;background-size:100% 2.5px!important;background-repeat:no-repeat!important;background-position:0 100%!important;padding-bottom:5px;margin-bottom:-5px;cursor:help}`;
    }
    return `${sel}{background-image:radial-gradient(circle,${c} 1.7px,transparent 2.1px)!important;background-size:8px 5px!important;background-repeat:repeat-x!important;background-position:0 100%!important;padding-bottom:5px;margin-bottom:-5px;cursor:help}`;
  }

  function paint() {
    let css = "";
    const p = state.place;
    if (state.on && recited.length) {
      // What a session dims (content.js) comes back for the ayahs being recited.
      css += `${recited.map((k) => `html [data-word-location^="${k}:"]`).join(",")}{opacity:1!important;transition:opacity .5s ease,background-color .28s ease,filter .3s ease}`;
    }
    // Hidden text that was recited is shown again, and stays so.
    const back = [];
    for (const [key, n] of shown) {
      if (n === Infinity) back.push(`html [data-word-location^="${key}:"]`, `html [data-verse-key="${key}"] [data-translation-text]`);
      else for (let w = 1; w <= n; w++) back.push(`html [data-word-location="${key}:${w}"]`);
    }
    if (back.length) css += `${back.join(",")}{filter:none!important;user-select:auto!important}`;
    if (state.on && p) {
      const key = `${p.surah}:${p.ayah}`;
      const { all, whole } = wordElements(p);
      const lit = whole || !all.length ? `[data-word-location^="${key}:"]` : `[data-word-location="${key}:${p.word + 1}"]`;
      css += `html [data-word-location^="${p.surah}:"]{transition:background-color .28s ease,filter .3s ease,opacity .3s ease}`;
      css += `html ${lit}{background-color:color-mix(in srgb,currentColor 20%,transparent);border-radius:8px;box-decoration-break:clone;-webkit-box-decoration-break:clone}`;
    }
    // What the engine read: marked words, and each read ayah's end mark in its color.
    if (options.show) {
      for (const [key, m] of marks) {
        const lay = layoutOf(key, m.words);
        if (!lay) continue;
        if (lay.end) css += `html [data-hf-end][data-word-location="${key}:${lay.end}"]::before{opacity:1;width:.34em;margin:0 .22em}`; // (a page adapt.js marked: the end mark gets its room)
        if (lay.same) for (const f of m.flags) css += flagCss(`html [data-word-location="${key}:${f.word + 1}"]`, f.tone);
        if (lay.end) {
          css += `html [data-word-location="${key}:${lay.end}"]{color:rgb(${TONE[m.tone]})!important;background-color:rgba(${TONE[m.tone]},.13);border-radius:999px;cursor:help;transition:color .3s ease,background-color .3s ease}`;
        }
      }
    }
    let style = document.getElementById("hf-recite");
    if (!css) {
      if (style) style.remove();
      return;
    }
    if (!style) {
      style = document.createElement("style");
      style.id = "hf-recite";
    }
    // After the page's other styles from Khalwa, so the words it brings back win.
    if (style !== document.head.lastElementChild) document.head.appendChild(style);
    if (style.textContent !== css) style.textContent = css;
  }

  // Keeps the word being recited on screen: scrolls when its line leaves the middle of the window.
  function keepInView(place) {
    const { now } = wordElements(place);
    const el = now[0];
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const key = `${place.surah}:${place.ayah}`;
    const off = r.top < innerHeight * 0.16 || r.bottom > innerHeight * 0.7;
    if (off && (key !== lastScrollKey || r.top < 0 || r.bottom > innerHeight)) {
      lastScrollKey = key;
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
    }
    return true;
  }

  // quran.com keeps only the ayahs near the window in the page. An ayah of this surah
  // that isn't there is reached by scrolling toward it, a stretch at a time, until the
  // page has put it in. True while that can still work.
  function seek(tries = 0) {
    const p = state.place;
    if (!state.on || !p) return true;
    if (wordsOf(p.surah, p.ayah).length) {
      keepInView(p);
      return true;
    }
    const here = document.querySelectorAll(`[data-word-location^="${p.surah}:"]`);
    if (!here.length || tries > 14) return false;
    const ayahOf = (el) => Number(el.getAttribute("data-word-location").split(":")[1]);
    const before = p.ayah < ayahOf(here[0]);
    (before ? here[0] : here[here.length - 1]).scrollIntoView({ block: before ? "end" : "start", behavior: "auto" });
    clearTimeout(jumpTimer);
    jumpTimer = setTimeout(() => {
      if (!seek(tries + 1)) leave(state.place);
    }, 260);
    return true;
  }

  // The recitation is at an ayah that isn't on this page: go there, and go on listening.
  function jumpTo(place) {
    clearTimeout(jumpTimer);
    jumpTimer = setTimeout(() => {
      const p = state.place;
      if (!state.on || !p || p.surah !== place.surah || wordsOf(p.surah, p.ayah).length) return;
      if (!seek()) leave(p);
    }, JUMP_WAIT_MS);
  }

  // On another Quran site: adapt.js looks for the surah on that same site and checks its text
  // is really at the address before the page goes there, listening going on as on quran.com.
  // A site where it can't be found is not left: a note says so, once for each surah, with
  // quran.com a click away.
  const ON_QURAN = /(^|\.)quran\.com$/i.test(location.hostname);
  const notHere = new Set();
  let lookingFor = 0;
  async function elsewhere(place) {
    if (!globalThis.HFAdapt || lookingFor === place.surah || notHere.has(place.surah)) return;
    lookingFor = place.surah;
    let found = null;
    try {
      found = await HFAdapt.elsewhere(place.surah, place.ayah);
    } catch {}
    lookingFor = 0;
    const p = state.place;
    if (!state.on || !p || p.surah !== place.surah) return; // the recitation has moved on
    if (found && found.here) return void seek(); // the page brought it in itself
    if (found && found.url) {
      lastJump = Date.now();
      try {
        sessionStorage.setItem(RESUME_KEY, JSON.stringify({ at: Date.now(), surah: p.surah, ayah: p.ayah }));
      } catch {}
      location.href = found.url;
      return;
    }
    notHere.add(place.surah);
    tellAway(p);
  }

  const AWAY_STAYS_MS = 12000;
  function tellAway(place) {
    if (listFor || (noteFor && noteFor !== "why")) return; // a mark's card or the list is being read
    const name = ((globalThis.HF_CHAPTERS || [])[place.surah - 1] || [])[0] || `Surah ${place.surah}`;
    const box = noteBox();
    box.classList.toggle("lift", lifted());
    box.innerHTML = `<header><span>${name}</span><span class="grow"></span></header>
      <div class="t" data-type="This surah isn't on this page"></div><p class="lead">Khalwa couldn't find it on this site, so the page stays where it is. Listening goes on.</p>
      <button class="go" type="button">Open on quran.com</button>`;
    box.querySelector(".go").addEventListener("click", () => {
      hideNote();
      HFAlive.send({ type: "openQuran", chapter: place.surah, ayah: place.ayah, go: true }).catch(() => {});
    });
    typeOut(box);
    noteFor = "why";
    box.classList.add("on");
    fitGlass(box);
    clearTimeout(noteLeave);
    clearTimeout(whyTimer);
    whyTimer = setTimeout(() => noteFor === "why" && hideNote(), AWAY_STAYS_MS);
  }

  // Another surah (or an ayah scrolling could not reach): the page goes there.
  function leave(place) {
    const p = state.place;
    if (!state.on || !p || !place || p.surah !== place.surah || wordsOf(p.surah, p.ayah).length) return;
    if (Date.now() - lastJump < JUMP_EVERY_MS) return;
    // On a site that is not quran.com the addresses are the site's own: the surah is looked for there.
    if (!ON_QURAN) return void elsewhere(p);
    lastJump = Date.now();
    try {
      sessionStorage.setItem(RESUME_KEY, JSON.stringify({ at: Date.now(), surah: p.surah, ayah: p.ayah }));
    } catch {}
    location.href = `https://quran.com/${p.surah}?startingVerse=${p.ayah}`;
  }

  // Everything from the word the recitation began at up to the word it is on has been
  // recited: the follower only names a place once it is sure, a few words in, and by then
  // the first words (often the first ayah or two) are already behind it.
  function reveal(place, from) {
    const key = (a) => `${place.surah}:${a}`;
    const { whole } = wordElements(place);
    const upTo = whole || place.word >= place.words - 1 ? Infinity : place.word + 1;
    shown.set(key(place.ayah), Math.max(shown.get(key(place.ayah)) || 0, upTo));
    if (from && from.surah === place.surah && from.ayah < place.ayah && place.ayah - from.ayah <= BACK_AYAHS) {
      for (let a = from.ayah; a < place.ayah; a++) shown.set(key(a), Infinity);
    }
  }

  function onPlace(msg) {
    if (!state.on) return;
    if (!msg.visible) {
      clearTimeout(jumpTimer);
      set({ stage: "listening", place: null });
      paint();
      return;
    }
    const place = { surah: msg.surah, ayah: msg.ayah, word: msg.word, words: msg.words };
    const key = `${place.surah}:${place.ayah}`;
    if (recited[recited.length - 1] !== key) {
      recited = recited.filter((k) => k !== key);
      recited.push(key);
      if (recited.length > 80) recited.shift();
      // Recited again: what was marked on it before no longer says anything about it.
      retaking.add(key);
      if (marks.delete(key)) hideNote();
    }
    reveal(place, msg.from);
    set({ stage: "following", place });
    paint();
    if (!keepInView(place)) jumpTo(place);
  }

  // ---------- What the engine read ----------

  // The model's names for its sounds, as Arabic a reader knows: a letter with its vowel.
  const VOWEL = { a: "َ", i: "ِ", u: "ُ", aa: "َا", ii: "ِي", uu: "ُو" };
  function arabic(names) {
    if (!names || !names.length) return "";
    let out = "";
    let bare = true; // nothing yet for a vowel mark to sit on
    for (const n of names) {
      if (n === "|" || n === "<blk>") continue;
      if (VOWEL[n]) {
        out += (bare ? "ـ" : "") + VOWEL[n];
        bare = true;
      } else if (n === "ں") {
        out += "ن"; // the hidden noon, written as a noon
        bare = false;
      } else if (n.length <= 2 && /[؀-ۿ]/.test(n)) {
        out += n;
        bare = false;
      }
    }
    return out;
  }

  const TITLE = {
    vowel_sub: "A different short vowel was heard",
    vowel_del: "A short vowel was not heard",
    vowel_ins: "An extra short vowel was heard",
    short_to_long: "This was heard held long",
    long_to_short: "This was heard short",
    cons_sub: "A different letter was heard",
    cons_del: "A letter was not heard",
  };

  // Counts a long vowel may be held for, in words: [4, 5] is "4 or 5 counts".
  function counts(list) {
    const n = (list || []).slice().sort((a, b) => a - b);
    if (!n.length) return "";
    const run = n.length > 2 && n.every((v, i) => !i || v === n[i - 1] + 1);
    const said = run ? `${n[0]} to ${n[n.length - 1]}` : n.length === 1 ? String(n[0]) : `${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}`;
    return `${said} count${n.length === 1 && n[0] === 1 ? "" : "s"}`;
  }

  const CITED = { quoted: "quoted there", bayt: "its line of the poem", on_cited_page: "on the cited page", located: "found in the text" };
  function ruleOf(rule) {
    if (!rule) return null;
    const c = rule.cited;
    const place = c ? [c.work, c.volume ? `vol. ${c.volume}` : "", c.bayt ? `line ${c.bayt}` : c.page ? `p. ${c.page}` : ""].filter(Boolean).join(", ") : "";
    return { name: rule.ar || "", en: (rule.en || "").replace(/\s*\([^)]*\)\s*$/, ""), where: place ? `${place} (${CITED[c.status] || c.status})` : "" };
  }

  function readFlag(f) {
    if (f.kind === "madd") {
      return {
        word: f.word,
        tone: "amber",
        title: "This long vowel was held for a different length",
        heard: "",
        has: arabic(f.has),
        heardText: f.count ? `about ${counts([f.count])}` : "",
        hasText: counts(f.scoring),
        rule: ruleOf(f.rule),
      };
    }
    const letters = f.kind === "word" || f.class === "cons_sub" || f.class === "cons_del";
    return {
      word: f.word,
      tone: letters ? "red" : "amber",
      title: f.kind === "word" ? "This word was heard differently" : TITLE[f.class] || "This was heard differently",
      heard: arabic(f.heard),
      has: arabic(f.has),
    };
  }

  // An ayah that was recited but not read by the engine: said once, so the reciter knows why
  // nothing came up. Not for a few words said in passing, and not again right away.
  const WHY = {
    not_to_end: "It wasn't heard to its last word.",
    not_from_start: "It wasn't heard from its first word.",
    repeated: "A part of it was heard twice.",
    skipped: "An ayah after it was skipped.",
    too_long: "Too many ayahs were recited without a pause.",
  };
  const WHY_VOICE_MS = 2500;
  const WHY_AGAIN_MS = 20000;
  const WHY_STAYS_MS = 7000;
  let whyAt = 0;
  let whyTimer = 0;
  function tellWhy(msg) {
    const why = WHY[msg.reason];
    if (!why || !options.show || !msg.ayah || !(msg.voicedMs >= WHY_VOICE_MS) || listFor) return;
    if (Date.now() - whyAt < WHY_AGAIN_MS) return;
    whyAt = Date.now();
    const box = noteBox();
    box.classList.toggle("lift", lifted());
    box.innerHTML = `<header><span>Ayah ${msg.ayah}</span><span class="grow"></span></header>
      <div class="t" data-type="This ayah wasn't checked"></div><p class="lead">${why} An ayah is checked when it is recited once through, first word to last, with a short pause after it.</p>`;
    typeOut(box);
    noteFor = "why";
    box.classList.add("on");
    fitGlass(box);
    clearTimeout(noteLeave);
    clearTimeout(whyTimer);
    whyTimer = setTimeout(() => noteFor === "why" && hideNote(), WHY_STAYS_MS);
  }

  function onFeedback(msg) {
    if (!msg.judged) return tellWhy(msg);
    for (const a of msg.ayahs) {
      const key = `${msg.surah}:${a.ayah}`;
      const flags = a.flags.map(readFlag);
      const tone = flags.some((f) => f.tone === "red") ? "red" : flags.length ? "amber" : "green";
      retaking.delete(key);
      const mark = { tone, words: a.words, flags, ...(msg.set && msg.set !== "strict" ? { set: msg.set } : {}) };
      marks.set(key, mark);
      shown.set(key, Infinity);
      try {
        judged({ surah: msg.surah, ayah: a.ayah, clean: !flags.length, mark });
      } catch {}
    }
    paint();
  }

  // ---------- The feedback card, the list and the first wait ----------
  // All sit at the bottom right of the window, in one shadow root, one at a time. The card comes up while
  // the pointer is on a marked word (or a read ayah's end mark) and types what was heard;
  // the list ("To look at again") is opened from the bar and holds every marked place of
  // the surah.
  let note = null; // the card
  let noteLeave = 0;
  const NOTE_STAYS_MS = 800;
  let list = null;
  let waitBox = null; // the first wait for the listening model (listen/wait.js)
  let waitView = null;
  let waitTimer = 0;
  let noteFor = "";
  let typing = 0;
  let listFor = null; // { surah, name, onClear } while the list is open
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  let fitGlass = () => {};
  function noteBox() {
    if (note) return note;
    const host = document.createElement("div");
    host.id = "hifz-focus-note";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      :host { all: initial; }
      .n, .l, .g { position: fixed; z-index: 2147483002; right: 22px; bottom: 22px; width: 304px; max-width: calc(100vw - 24px); box-sizing: border-box; padding: 14px 16px 13px; border-radius: 24px;
        font: 13px/1.4 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; letter-spacing: -.005em; text-align: left; direction: ltr;
        /* The bar's own glass (content.js): the page shows through, bent at the rim and softened in
           the middle, where the words sit. There is more of the page's color in it than in the bar,
           for the small text. fitGlass() below adds the bending; until then it is plain soft glass. */
        --rim: .98; --lift: .5; --frost: .5; --sheen: .22; --iri: .5; --well: .36; --well-rim: .85;
        color: rgb(var(--hf-ink-rgb, 0, 22, 61));
        background: linear-gradient(180deg, rgba(255, 255, 255, calc(var(--rim) * var(--sheen))), rgba(255, 255, 255, 0) 45%), rgba(var(--hf-page-rgb, 255, 255, 255), var(--frost));
        -webkit-backdrop-filter: blur(7px) saturate(105%); backdrop-filter: blur(7px) saturate(105%);
        /* A bubble's edge, not a border: light gathers softly inside the whole rim, and the line around it is barely there. */
        box-shadow: inset 0 1px 1px rgba(255, 255, 255, calc(var(--rim) * .5)), inset 0 -1px 1px rgba(255, 255, 255, calc(var(--rim) * .18)), inset 0 0 20px -5px rgba(255, 255, 255, calc(var(--rim) * .5)), inset 0 12px 18px -12px rgba(255, 255, 255, calc(var(--rim) * .55)),
          inset 0 -12px 18px -14px rgba(var(--hf-shade-rgb, 0, 22, 61), calc(var(--lift) * .28)), 0 0 0 .5px rgba(var(--hf-shade-rgb, 0, 22, 61), .05), 0 1.5px 4px rgba(var(--hf-shade-rgb, 0, 22, 61), calc(var(--lift) * .12)),
          0 18px 40px -16px rgba(var(--hf-shade-rgb, 0, 22, 61), calc(var(--lift) * .55));
        opacity: 0; transform: translateY(10px) scale(.97); transform-origin: 100% 100%; transition: opacity .18s ease, transform .22s cubic-bezier(.2, 1.1, .3, 1); pointer-events: none; }
      .dark { --rim: .34; --lift: .8; --frost: .62; --sheen: .12; --iri: .06; --well: .1; --well-rim: .2; }
      /* The lit rim, over the faint rainbow where a glass edge splits light (almost none in the dark). */
      .n::after, .l::after, .g::after { content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
        background: linear-gradient(135deg, rgba(255, 255, 255, calc(var(--rim) * .8)) 0%, rgba(255, 255, 255, calc(var(--rim) * .16)) 32%, rgba(255, 255, 255, calc(var(--rim) * .06)) 62%, rgba(255, 255, 255, calc(var(--rim) * .5)) 100%),
          conic-gradient(from 200deg, rgba(255, 150, 190, calc(.5 * var(--iri))), rgba(140, 190, 255, calc(.55 * var(--iri))), rgba(160, 250, 215, calc(.45 * var(--iri))), rgba(220, 170, 255, calc(.5 * var(--iri))), rgba(255, 210, 160, calc(.5 * var(--iri))), rgba(255, 150, 190, calc(.5 * var(--iri))));
        -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; }
      .lift { bottom: 92px; } /* a narrow window: clear of the bar */
      .n.on, .l.on, .g.on { opacity: 1; transform: none; }
      .l.on, .n.on, .g.on { pointer-events: auto; }
      header { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; color: rgba(var(--hf-ink-rgb, 0, 22, 61), .66); font-size: 12.5px; }
      header .grow { flex: 1; }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: rgb(var(--tone)); }
      .word { font: 400 30px/46px "Amiri Quran", "Amiri", "Geeza Pro", "Noto Naskh Arabic", "Traditional Arabic", serif; direction: rtl; text-align: center; margin: 0 0 4px; }
      .t { font-weight: 600; font-size: 14px; margin: 0 0 8px; min-height: 1.4em; }
      .pair + .t, .rule + .t { margin-top: 12px; }
      .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 0 0 8px; }
      .box { padding: 7px 9px 8px; border-radius: 13px; background: rgba(255, 255, 255, var(--well)); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, var(--well-rim)), inset 0 1px 0 rgba(255, 255, 255, calc(var(--well-rim) * 1.1)), 0 1px 3px rgba(var(--hf-shade-rgb, 0, 22, 61), .08); }
      .box small { display: block; font-size: 11.5px; color: rgba(var(--hf-ink-rgb, 0, 22, 61), .66); }
      .box b { display: block; min-height: 34px; font: 400 25px/34px "Amiri Quran", "Amiri", "Geeza Pro", "Noto Naskh Arabic", "Traditional Arabic", serif; direction: rtl; text-align: center; }
      .box b.none, .box b.plain { font: 13px/34px -apple-system, system-ui, sans-serif; direction: ltr; }
      .box b.plain { font-weight: 600; }
      .box b.none { color: rgba(var(--hf-ink-rgb, 0, 22, 61), .66); }
      .heard { box-shadow: inset 0 0 0 1.5px rgba(var(--tone), .6), 0 1px 3px rgba(var(--hf-shade-rgb, 0, 22, 61), .08); }
      .wait { opacity: 0; transform: translateY(3px); }
      .pair, .rule, .n > p { transition: opacity .2s ease, transform .2s ease; }
      p { margin: 0; font-size: 12px; color: rgba(var(--hf-ink-rgb, 0, 22, 61), .66); }
      p.rule { margin: 0 0 8px; }
      p.rule b { font: 400 16px/1.5 "Amiri", "Geeza Pro", "Noto Naskh Arabic", serif; color: rgb(var(--hf-ink-rgb, 0, 22, 61)); }
      /* The note's one button: white-tinted glass, swelling a little under the pointer. */
      .go { display: inline-block; height: 32px; margin: 6px 0 3px; padding: 0 15px; border: 0; border-radius: 999px; font: 600 13px/32px inherit; font-family: inherit; color: inherit; cursor: pointer;
        background: rgba(255, 255, 255, var(--well)); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, var(--well-rim)), inset 0 1px 0 rgba(255, 255, 255, calc(var(--well-rim) * 1.1)), 0 1px 3px rgba(var(--hf-shade-rgb, 0, 22, 61), .1);
        transition: transform .36s cubic-bezier(.3, 1.7, .45, 1), background-color .2s ease; }
      .go:hover { transform: scale(1.045); background: rgba(255, 255, 255, calc(var(--well) + .16)); }
      .go:active { transform: scale(.97); }
      .go:focus-visible { outline: 2px solid rgba(var(--hf-ink-rgb, 0, 22, 61), .55); outline-offset: 2px; }
      @media (prefers-reduced-motion: reduce) { .go { transition: none; } .go:hover, .go:active { transform: none; } }
      p.lead { font-size: 13.5px; color: rgb(var(--hf-ink-rgb, 0, 22, 61)); margin-bottom: 6px; min-height: 1.4em; }
      .l { width: 330px; padding: 16px 16px 14px; }
      .l h2 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -.01em; flex: 1; }
      .l header { margin: 0; color: inherit; }
      .l .sub { margin: 1px 0 8px; font-size: 12.5px; }
      .l button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
      .l .clear { font-size: 12.5px; color: rgba(var(--hf-ink-rgb, 0, 22, 61), .66); padding: 4px 6px; margin: -4px -6px; border-radius: 8px; }
      .l .clear:hover { color: rgb(var(--hf-ink-rgb, 0, 22, 61)); background: rgba(var(--hf-ink-rgb, 0, 22, 61), .07); }
      .rows { max-height: min(46vh, 330px); overflow-y: auto; margin: 0 -8px 8px; scrollbar-width: thin; }
      .r { display: grid; grid-template-columns: 30px 1fr auto; align-items: center; gap: 10px; width: 100%; padding: 7px 8px; border-radius: 12px; }
      .r + .r { box-shadow: 0 -1px 0 rgba(var(--hf-ink-rgb, 0, 22, 61), .08); }
      .r:hover, .r:focus-visible { background: rgba(var(--hf-ink-rgb, 0, 22, 61), .07); outline: none; box-shadow: none; }
      .r:hover + .r, .r:focus-visible + .r { box-shadow: none; }
      .r i { font-style: normal; font-weight: 650; font-size: 11.5px; font-variant-numeric: tabular-nums; color: #fff; background: rgb(var(--tone)); min-width: 28px; height: 28px; border-radius: 14px; display: grid; place-items: center; }
      .r b { font: 400 22px/32px "Amiri Quran", "Amiri", "Geeza Pro", "Noto Naskh Arabic", serif; direction: rtl; }
      .r span { font-size: 13px; }
      .none-yet { padding: 6px 0 10px; font-size: 13px; color: rgb(var(--hf-ink-rgb, 0, 22, 61)); }
      .g { width: 312px; padding: 17px 18px 16px; --w-ink: rgb(var(--hf-ink-rgb, 0, 22, 61)); --w-sub: rgba(var(--hf-ink-rgb, 0, 22, 61), .68); --w-off: rgba(var(--hf-ink-rgb, 0, 22, 61), .2); }
      ${HFWait.css}
      @media (prefers-reduced-motion: reduce) { .n, .l, .g, .pair, .rule, .n > p { transition: none; } }
    </style><div class="g"></div><div class="n" role="status" aria-live="polite"></div><div class="l" role="dialog" aria-label="To look at again"></div>`;
    document.documentElement.appendChild(host);
    note = root.querySelector(".n");
    list = root.querySelector(".l");
    waitBox = root.querySelector(".g");
    // Real refraction, as the bar has (glass.js): fitted again whenever a card changes size.
    const sheet = globalThis.HFGlass ? HFGlass.sheet(root) : null;
    const CARD_LENS = { post: "saturate(105%)", soft: 7, magnify: 0.01, keep: true, clear: 0.35, bezel: (d) => Math.min(48, d * 0.42), strength: (d) => Math.min(28, d * 0.3) * 1.5 };
    fitGlass = (box) => {
      // A dark page: less light on the rim, more of the page's own color behind the words.
      const rgb = getComputedStyle(document.documentElement).getPropertyValue("--hf-page-rgb").split(",").map(Number);
      const dark = rgb.length === 3 && rgb.every(Number.isFinite) && (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.4;
      for (const el of box ? [box] : [note, list, waitBox]) {
        el.classList.toggle("dark", dark);
        if (sheet && el.classList.contains("on")) {
          sheet.place();
          sheet.lens(el, CARD_LENS);
        }
      }
    };
    if (typeof ResizeObserver === "function") {
      const sized = new ResizeObserver((entries) => entries.forEach((e) => fitGlass(e.target)));
      for (const box of [note, list, waitBox]) sized.observe(box);
    }
    // The three cards share a corner, and are moved as one (drag.js).
    if (globalThis.HFDrag) for (const box of [note, list, waitBox]) HFDrag.make(box, "card", { skip: ".rows" });
    list.addEventListener("click", (e) => {
      const row = e.target.closest("[data-go]");
      if (row) {
        const [surah, ayah, word] = row.dataset.go.split(":").map(Number);
        closeList();
        goTo(surah, ayah, word);
      } else if (e.target.closest(".clear") && listFor) {
        const o = listFor;
        closeList();
        if (o.onClear) o.onClear(o.surah);
      }
    });
    return note;
  }

  const lifted = () => innerWidth < 1240;

  // The first wait for the listening model: how far it is, until it can listen. It gives
  // way to the other two, and a wait too short to read isn't shown.
  function waitCard() {
    const at = state.getting;
    if (!at) {
      clearTimeout(waitTimer);
      waitTimer = 0;
      if (waitView) waitView.end();
      if (waitBox) waitBox.classList.remove("on");
      return;
    }
    if (!waitTimer) {
      waitTimer = setTimeout(() => {
        if (!state.getting) return;
        noteBox();
        waitTimer = -1; // long enough: from now on it is drawn at once
        waitCard();
      }, WAIT_SHOW_MS);
    }
    if (waitTimer !== -1) return;
    if (!waitView) {
      waitView = HFWait.create({ title: "Getting ready to listen", lines: 46 });
      waitBox.append(waitView.el);
      void waitBox.offsetWidth; // drawn at rest first, so that it comes in
    }
    waitView.set(at, state.on ? "This happens once. You can keep reading: it starts listening by itself." : "This happens once. You can keep reading.");
    waitBox.classList.toggle("lift", lifted());
    waitBox.classList.toggle("on", !listFor && !noteFor);
    fitGlass(waitBox);
  }

  function hideNote() {
    const was = noteFor;
    noteFor = "";
    typing++;
    if (note) note.classList.remove("on");
    if (was && state.getting) waitCard();
  }

  // Types each [data-type] line in turn, quickly; what follows a line comes in when it is done.
  function typeOut(box) {
    const run = ++typing;
    const lines = [...box.querySelectorAll("[data-type]")];
    const waiting = (line) => {
      const out = [];
      for (let el = line.nextElementSibling; el && !el.hasAttribute("data-type"); el = el.nextElementSibling) out.push(el);
      return out;
    };
    if (still()) {
      for (const line of lines) line.textContent = line.dataset.type;
      return;
    }
    for (const line of lines) {
      line.textContent = "";
      for (const el of waiting(line)) el.classList.add("wait");
    }
    let k = 0;
    let at = 0;
    const step = () => {
      if (run !== typing) return;
      const line = lines[k];
      if (!line) return;
      const text = line.dataset.type;
      at = Math.min(text.length, at + 2);
      line.textContent = text.slice(0, at);
      if (at >= text.length) {
        for (const el of waiting(line)) el.classList.remove("wait");
        k++;
        at = 0;
      }
      setTimeout(step, 14);
    };
    setTimeout(step, 90);
  }

  function flagHtml(f) {
    const side = (label, cls, arabicText, plainText) =>
      `<div class="box${cls}"><small>${label}</small><b${plainText ? ' class="plain"' : arabicText ? ' lang="ar"' : ' class="none"'}>${esc(plainText || arabicText || "nothing here")}</b></div>`;
    const rule = f.rule ? `<p class="rule"><b lang="ar">${esc(f.rule.name)}</b>${f.rule.where ? `<br>Where the books state this rule: ${esc(f.rule.where)}` : ""}</p>` : "";
    return `<div class="t" data-type="${esc(f.title)}"></div><div class="pair" style="--tone:${TONE[f.tone]}">${side("Heard", " heard", f.heard, f.heardText)}${side("The ayah has", "", f.has, f.hasText)}</div>${rule}`;
  }

  function showNote(el) {
    if (listFor) return;
    const [surah, ayah, pos] = el.getAttribute("data-word-location").split(":").map(Number);
    const key = `${surah}:${ayah}`;
    const m = marks.get(key);
    if (!m || !options.show) return false;
    const lay = layoutOf(key, m.words);
    if (!lay) return false;
    const here = lay.same ? m.flags.filter((f) => f.word + 1 === pos) : [];
    let html = "";
    if (here.length) {
      const text = here.find((f) => f.text);
      html = `<header><span>Ayah ${ayah}, word ${pos}</span><span class="grow"></span><i class="dot" style="--tone:${TONE[here.some((f) => f.tone === "red") ? "red" : "amber"]}"></i></header>
        ${text ? `<div class="word" lang="ar">${esc(text.text)}</div>` : ""}${here.map(flagHtml).join("")}`;
    } else if (pos === lay.end) {
      const n = m.flags.length;
      html = `<header><span>Ayah ${ayah}</span><span class="grow"></span><i class="dot" style="--tone:${TONE[m.tone]}"></i></header>
        <p class="lead" data-type="${n ? `${n} place${n === 1 ? "" : "s"} in this ayah ${n === 1 ? "was" : "were"} heard differently${lay.same ? `: see the marked word${n === 1 ? "" : "s"}` : ""}.` : "Nothing in this ayah was heard differently."}"></p>`;
    } else return false;
    const id = `${key}:${pos}`;
    const box = noteBox();
    box.classList.toggle("lift", lifted());
    if (noteFor !== id) {
      box.innerHTML = `${html}<p>${noteOf(m)}</p>`;
      typeOut(box);
    }
    noteFor = id;
    if (state.getting) waitCard();
    box.classList.add("on");
    fitGlass(box);
    return true;
  }

  document.addEventListener("mouseover", (e) => {
    if (!marks.size) return;
    // The card stays a moment after the pointer leaves its word, and for as long as the
    // pointer is on the card itself: long enough to reach it, read it, or move it.
    if (noteFor && e.target && e.target.id === "hifz-focus-note") return void clearTimeout(noteLeave);
    const el = e.target.closest && e.target.closest("[data-word-location]");
    if (el && showNote(el)) return void clearTimeout(noteLeave);
    if (!noteFor || noteFor === "why") return; // (a note of its own time)
    clearTimeout(noteLeave);
    noteLeave = setTimeout(hideNote, NOTE_STAYS_MS);
  });

  // Every marked place of a surah, in the order of the ayat.
  function places(surah) {
    const out = [];
    for (const [key, m] of marks) {
      const [s, ayah] = key.split(":").map(Number);
      if (s !== surah || m.tone === "green") continue;
      for (const f of m.flags) out.push({ ayah, f });
    }
    return out.sort((a, b) => a.ayah - b.ayah || a.f.word - b.f.word);
  }

  function drawList() {
    if (!listFor) return;
    noteBox();
    const all = places(listFor.surah);
    const rows = all
      .map(({ ayah, f }) => `<button class="r" data-go="${listFor.surah}:${ayah}:${f.word + 1}" style="--tone:${TONE[f.tone]}" title="Go to ayah ${ayah}"><i>${ayah}</i><span>${esc(f.title)}</span><b lang="ar">${esc(f.text || "")}</b></button>`)
      .join("");
    list.innerHTML = `<header><h2>To look at again</h2>${all.length ? `<button class="clear" title="Forget these marks">Clear</button>` : ""}</header>
      <p class="sub">${esc(listFor.name)}, ${all.length} place${all.length === 1 ? "" : "s"}</p>
      ${all.length ? `<div class="rows">${rows}</div><p>${NOTE}</p>` : `<p class="none-yet">Nothing to look at again here. Recite an ayah from its start to its end: what is heard differently is kept in this list.</p>`}`;
    list.classList.toggle("lift", lifted());
  }

  function openList(o) {
    hideNote();
    listFor = o;
    drawList();
    if (state.getting) waitCard();
    list.classList.add("on");
    fitGlass(list);
    changed(state);
  }

  function closeList() {
    if (!listFor) return;
    listFor = null;
    if (list) list.classList.remove("on");
    if (state.getting) waitCard();
    changed(state);
  }

  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && listFor) closeList();
  });
  addEventListener(
    "pointerdown",
    (e) => {
      if (!listFor || !list) return;
      const path = e.composedPath();
      if (path.includes(list) || path.some((el) => el.id === "hifz-focus-dock")) return;
      closeList();
    },
    true
  );

  // To a marked word: on this page it is scrolled to and its card comes up; else the page goes there.
  function goTo(surah, ayah, word) {
    const el = document.querySelector(`[data-word-location="${surah}:${ayah}:${word}"]`) || document.querySelector(`[data-word-location^="${surah}:${ayah}:"]`);
    if (!el) {
      // Not on this page. On another Quran site that site is asked first (adapt.js).
      const quran = () => (location.href = `https://quran.com/${surah}?startingVerse=${ayah}`);
      if (ON_QURAN || !globalThis.HFAdapt) return void quran();
      HFAdapt.elsewhere(surah, ayah).then(
        (found) => (found && found.url ? (location.href = found.url) : found && found.here ? setTimeout(() => goTo(surah, ayah, word), 400) : quran()),
        quran
      );
      return;
    }
    el.scrollIntoView({ block: "center", behavior: still() ? "auto" : "smooth" });
    setTimeout(() => showNote(el), 350);
  }

  // The marks kept in storage (content.js passes them on every change): they replace what
  // this page holds, except an ayah being recited again and the green of a clean ayah.
  let stored = null;
  function restore(all) {
    stored = all;
    for (const [key, m] of [...marks]) if (m.tone !== "green") marks.delete(key);
    for (const [surah, ayat] of Object.entries(all || {})) {
      for (const [ayah, m] of Object.entries(ayat || {})) {
        const key = `${surah}:${ayah}`;
        if (retaking.has(key) || !m || !Array.isArray(m.flags) || !m.flags.length) continue;
        marks.set(key, { tone: m.tone === "red" ? "red" : "amber", words: m.words, flags: m.flags, ...(m.set ? { set: m.set } : {}) });
      }
    }
    drawList();
    paint();
  }

  // ---------- Listening ----------

  function startTake() {
    const at = state.place || where() || {}; // where the last take was, else where the page is
    listener.send({ cmd: "start", sampleRate: HFTap.RATE, judge: true, set: options.set, follow: at.surah ? { surah: at.surah, ayah: at.ayah || 1 } : true });
  }

  // How loud a piece of the microphone's audio is, 0 to 1, for the bars on the button.
  function loudness(b64) {
    try {
      const bin = atob(b64);
      let sum = 0;
      let n = 0;
      for (let i = 0; i + 1 < bin.length; i += 16) {
        let v = bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8);
        if (v > 32767) v -= 65536;
        sum += v * v;
        n++;
      }
      const rms = Math.sqrt(sum / Math.max(1, n)) / 32768;
      return Math.max(0, Math.min(1, Math.pow(rms * 9, 0.6)));
    } catch {
      return 0;
    }
  }

  // Whether the model was ever opened in this browser. Until then the wait is told from
  // the start; after that only if there is something to download again (a new version).
  let opened = true;
  HFAlive.get("modelOpened").then((s) => (opened = !!s.modelOpened), () => {});

  // How far the model is, from whichever connection hears it.
  const follow = { listener: null, ready: null };
  function getting(which, msg) {
    if (msg.type === "status") {
      if (!follow[which]) follow[which] = HFListen.progress();
      const at = follow[which](msg);
      if (at.phase === "ready") return; // the model is, but the text is still read and the take started
      const show = !opened || at.phase === "downloading" || !!state.getting;
      if (show || state.getting) set({ getting: show ? at : null });
    } else if (msg.type === "opened" || (msg.type === "info" && msg.cmd === "warm") || msg.type === "started" || msg.type === "error") {
      if (msg.type !== "error" && !opened) {
        opened = true;
        HFAlive.set({ modelOpened: true }).catch(() => {});
      }
      if (msg.type === "opened") return; // the microphone's take starts next: the wait ends when it has
      follow[which] = null;
      if (state.getting) set({ getting: null });
    }
  }

  function onMessage(from, msg) {
    if (from === listener) getting("listener", msg);
    if (from !== listener) {
      // A listener the microphone was turned off on: it still says what it read in the
      // last ayah, then that it has stopped.
      if (msg.type === "feedback") onFeedback(msg);
      else if (msg.type === "stopped" || msg.type === "error") from.close();
      return;
    }
    if (msg.type === "error") return stop(explain(msg.error));
    if (msg.type === "taken") return stop();
    if (msg.type === "status") {
      if (state.stage === "following" || state.stage === "listening") return;
      if (msg.stage === "download" && msg.total) return set({ stage: "loading", done: msg.done, total: msg.total });
      return set({ stage: "loading" });
    }
    if (msg.type === "opened") return startTake();
    if (msg.type === "started") {
      // What was recited while the take was starting goes first.
      if (early) for (const pcm of early) listener.send({ cmd: "audio", pcm });
      early = null;
      return set({ stage: state.place ? "following" : "listening" });
    }
    if (msg.type === "place") return onPlace(msg);
    if (msg.type === "feedback") return onFeedback(msg);
    // A take has a longest length: when one ends by itself, the next begins where this one was.
    if (msg.type === "event" && msg.event.type === "ended" && state.on) return startTake();
  }

  async function start(whereFn) {
    if (state.on) return;
    where = whereFn || where;
    recited = [];
    set({ on: true, stage: "asking", error: "", place: null, done: 0, total: 0 });
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    } catch (e) {
      return stop(e && e.name === "NotAllowedError" ? "The microphone isn't allowed for quran.com." : "No microphone was found.");
    }
    if (!state.on) return release(); // turned off while Chrome was asking
    // Heard from now on: the bars move with the voice, and nothing recited is lost while
    // the model gets ready.
    early = [];
    tap = HFTap.open(
      stream.getAudioTracks()[0],
      (pcm) => {
        if (early) {
          early.push(pcm);
          if (early.length > EARLY_PIECES) early.shift();
        } else if (listener) listener.send({ cmd: "audio", pcm });
        levelled(loudness(pcm));
      },
      () => stop("The microphone stopped.")
    );
    set({ stage: "loading" });
    const mine = HFListen.connect(
      (msg) => onMessage(mine, msg),
      () => {
        if (listener !== mine) return;
        listener = null;
        if (state.on) stop("Listening stopped.");
      }
    );
    listener = mine;
    listener.send({ cmd: "open" });
  }

  function release() {
    if (tap) tap.stop();
    tap = null;
    early = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    const l = listener;
    listener = null;
    if (!l) return;
    // Its connection stays open until it has read the last ayah and said "stopped" (onMessage).
    l.send({ cmd: "stop" });
    setTimeout(() => l.close(), LAST_WORD_MS);
  }

  function stop(error = "") {
    clearTimeout(jumpTimer);
    release();
    try {
      sessionStorage.removeItem(RESUME_KEY);
    } catch {}
    recited = [];
    levelled(0);
    // An ayah begun again and not read to its end keeps what was marked on it before.
    setTimeout(() => {
      if (state.on || !retaking.size) return;
      retaking.clear();
      restore(stored);
    }, LAST_WORD_MS + 600);
    follow.listener = null;
    set({ on: false, stage: "off", place: null, error: typeof error === "string" ? error : "", getting: null });
    paint();
  }

  // Has the listening tab open the model and read the text now, and keeps it so for a
  // while, so that a take started in that time begins at once.
  function warm() {
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => {
      if (ready) ready.close();
      ready = null;
    }, WARM_MS);
    if (ready) return;
    try {
      const mine = HFListen.connect(
        (msg) => {
          if (ready === mine && !listener) getting("ready", msg); // else the microphone's own connection tells
        },
        () => {
          if (ready !== mine) return;
          ready = null;
          follow.ready = null;
          if (!listener && state.getting) set({ getting: null });
        }
      );
      ready = mine;
      mine.send({ cmd: "warm" });
    } catch {
      ready = null;
    }
  }

  // Two short, quiet notes: rising when listening starts, falling when it stops.
  function chime(rising) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const t0 = ctx.currentTime + 0.01;
      (rising ? [659, 880] : [880, 659]).forEach((hz, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const at = t0 + i * 0.085;
        osc.type = "sine";
        osc.frequency.value = hz;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.06, at + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.19);
      });
      setTimeout(() => ctx.close().catch(() => {}), 700);
    } catch {}
  }

  // After the page went to another surah for the recitation: listening goes on from there.
  function resume(whereFn) {
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(RESUME_KEY) || "null");
      sessionStorage.removeItem(RESUME_KEY);
    } catch {}
    if (!saved || Date.now() - saved.at > RESUME_MS) return;
    let first = true;
    lastJump = Date.now();
    start(() => {
      // The first take starts at the ayah the page came here for.
      if (first) {
        first = false;
        return { surah: saved.surah, ayah: saved.ayah };
      }
      return whereFn ? whereFn() : null;
    });
  }

  // quran.com adds and removes ayahs as the page scrolls: paint again when it does.
  let queued = false;
  new MutationObserver(() => {
    if (queued || !((state.on && state.place) || shown.size || marks.size)) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      paint();
    }, 150);
  }).observe(document.documentElement, { childList: true, subtree: true });

  globalThis.HFRecite = {
    state,
    // From a click on the microphone button.
    toggle(whereFn) {
      chime(!state.on);
      if (state.on) stop();
      else start(whereFn);
    },
    stop: () => stop(),
    resume,
    warm,
    onChange(fn) {
      changed = fn;
    },
    // fn(level 0..1) for each piece of audio from the microphone, and 0 when it stops.
    onLevel(fn) {
      levelled = fn;
    },
    // fn({ surah, ayah, clean }) for each ayah the engine read, in order.
    onJudged(fn) {
      judged = fn;
    },
    // show: whether what the engine read is drawn on the page; style: "dots", "line" or "wash".
    configure(o) {
      const show = o.show !== false;
      const style = ["dots", "line", "wash"].includes(o.style) ? o.style : "dots";
      if (o.set) options.set = o.set; // from the next take on
      if (show === options.show && style === options.style) return;
      options.show = show;
      options.style = style;
      if (!show) hideNote();
      paint();
    },
    // The text the bar hides is hidden again (what was recited is no longer kept shown).
    forget() {
      shown.clear();
      paint();
    },
    marks,
    // What storage holds of earlier recitations: { surah: { ayah: mark } }.
    restore,
    // The list of a surah's marked places, at the bottom right: { surah, name, onClear(surah) }.
    openList,
    closeList,
    listOpen: () => !!listFor,
    // How many places of this surah are marked.
    count: (surah) => places(surah).length,
  };
})();

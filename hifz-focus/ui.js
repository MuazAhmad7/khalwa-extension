import {
  CHAPTERS,
  MARK_SVG,
  TRANSLATION,
  cooldownMinutes,
  currentStreak,
  escapeHtml as esc,
  formatRemaining,
  getSettings,
  inCooldown,
  isLocked,
  onBreak,
  plural,
  surahName,
  surahTotal,
} from "./shared.js";

// The popup's screens, drawn into any element: Chrome's popup (popup.js) and the glass
// panel the toolbar button opens on quran.com (panel.js). `env` is what differs:
//   glass        a glass.js sheet for wherever `app` lives (real refraction for the beads)
//   theme(t)     paints the saved quran.com theme
//   quranOpen()  whether a quran.com tab is open
//   open(sprint) / openLabel(sprint)   the "go read it" link
//   options()    opens the blocked-sites page
//   rendered()   called after every redraw
export function mount(app, env) {
const glass = env.glass || null;

const svg = (d, w = 2) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  check: svg('<path d="M20 6 9 17l-5-5"/>', 2.4),
  down: svg('<path d="m6 9 6 6 6-6"/>', 2.2),
  find: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>', 2),
  gear: svg(
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7.4 19.4l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 7.4l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
    1.7
  ),
};

let S = null;
let quranOpen = false;
// Things only the popup knows: which screen is open and what you've typed.
// `filled`: the goal line starts empty each time the screen opens and fills up to its place.
// `surahs`: the surah list is open; `find`: what is typed in its search; `over`: the ayah
// line under the pointer.
const ui = { settings: false, form: null, count: 3, confirmQuit: false, error: "", filled: false, surahs: false, find: "", over: null };
let fillSoon = 0;

async function send(msg) {
  ui.error = "";
  const res = await chrome.runtime.sendMessage(msg);
  if (res && res.ok === false) {
    ui.error = res.error || "That didn't work.";
    render();
  }
  return res;
}

async function refresh() {
  S = await getSettings();
  env.theme(S.theme);
  quranOpen = await env.quranOpen();
  if (!S.sprint) ui.confirmQuit = false;
  ui.count = Math.max(1, Number(S.sprintSize) || 3);
  render();
}

const tick = (until) => `<span class="num" data-until="${until}">${formatRemaining(until - Date.now())}</span>`;
const rangeText = (from, to) => (from === to ? `${from}` : `${from}–${to}`);


// One line at the bottom saying whether sites are blocked right now, and why.
// A line under the card, only when something is running on a clock (or blocking without a sprint).
function footHtml(now) {
  const early = !S.sprint && S.last && S.last.kind === "gaveUp" ? "Session ended. " : "";
  if (S.sprint) return "";
  if (inCooldown(S, now)) return `${early}Sites stay blocked for ${tick(S.sessionEnd)}.`;
  if (onBreak(S, now)) return `Sites are open for ${tick(S.breakUntil)}.`;
  if (S.autoMode && quranOpen) return `${early}Sites are blocked while quran.com is open.`;
  return early.trim();
}

function topHtml(right) {
  return `<header class="p-top"><span class="brand">${MARK_SVG}Khalwa</span><span class="grow"></span>${right}</header>`;
}

// ---------- Goal form (first run, and inside settings) ----------

function goalRows() {
  const f = ui.form;
  const total = surahTotal(f.chapter);
  const options = CHAPTERS.map(([name], i) => `<option value="${i + 1}" ${i + 1 === f.chapter ? "selected" : ""}>${i + 1}. ${esc(name)}</option>`).join("");
  const locked = !!S.sprint;
  const dis = locked ? "disabled" : "";
  return `<div class="rows">
      <label class="rowi"><span><b>Surah</b></span><select id="f-chapter" ${dis}>${options}</select></label>
      <label class="rowi"><span><b>Memorized up to ayah</b><small>0 if you're starting fresh</small></span><input id="f-memorized" type="number" min="0" max="${total}" value="${f.memorized}" inputmode="numeric" ${dis} /></label>
      <label class="rowi"><span><b>Goal: up to ayah</b><small>${esc(surahName(f.chapter))} has ${total}</small></span><input id="f-goal" type="number" min="1" max="${total}" value="${f.goal}" inputmode="numeric" ${dis} /></label>
    </div>
    ${ui.error ? `<p class="note bad">${esc(ui.error)}</p>` : ""}
    ${locked ? `<p class="note">Finish or end your session to change the goal.</p>` : `<button class="btn primary wide" data-act="saveGoal">Save goal</button>`}`;
}

function setupHtml() {
  // Settings are here too: captions and the rest don't need a goal.
  return `<section class="tile head" data-k="t-setup">${topHtml(`<button class="ic" data-act="settings" aria-label="Settings" title="Settings">${ICON.gear}</button>`)}</section>
    <section class="tile group" data-k="t-goal"><h1 class="p-head">What are you memorizing?</h1>
    <div class="p-body" style="margin-top:0">${goalRows()}</div></section>`;
}

// How much the engine marks: three sets of Quran Lab's calibration. The first is the one it
// is sure of; the others catch more and also mark more of what was recited right.
const SETS = [["strict", "Careful"], ["balanced", "More"], ["sensitive", "Most"]];
const SET_NOTE = {
  strict: "Only what it is sure of. It misses many slips",
  balanced: "Catches more, and marks more that was right",
  sensitive: "Catches the most, and is wrong the most often",
};
const CAPTION_STYLES = [["glass", "Glass"], ["bubble", "Bubble"], ["plain", "Plain"], ["classic", "Classic"]];
const CAPTION_SCRIPTS = [["uthmani", "Uthmani"], ["indopak", "IndoPak"], ["amiri", "Amiri"], ["plain", "Plain"]];
// Tajweed colors mark the Uthmani text, which Uthmani and Amiri show.
const captionColors = () => captionScript() === "uthmani" || captionScript() === "amiri";
const captionScript = () => (CAPTION_SCRIPTS.some(([k]) => k === S.captionScript) ? S.captionScript : "uthmani");

function settingsHtml(now) {
  const locked = isLocked(S, now);
  const dis = locked ? "disabled" : "";
  const style = S.feedbackStyle || "dots";
  const styles = [["dots", "Dotted"], ["line", "Underline"], ["wash", "Highlight"]];
  return `<section class="tile head" data-k="t-set">${topHtml(`<button class="tx" data-act="closeSettings" style="padding:6px">Done</button>`)}</section>
    <section class="tile group" data-k="t-block"><h1 class="p-head">Blocking</h1>
    <div class="rows">
      <label class="rowi"><span><b>While quran.com is open</b><small>Also blocks without a session</small></span><span class="sw"><input type="checkbox" data-set="autoMode" ${S.autoMode ? "checked" : ""} ${dis} /><i></i></span></label>
      <label class="rowi"><span><b>Strict mode</b><small>Everything except Quran sites</small></span><span class="sw"><input type="checkbox" data-set="strict" ${S.strict ? "checked" : ""} ${dis} /><i></i></span></label>
      <label class="rowi"><span><b>Cool-down</b><small>Ending a session early resets your streak and keeps sites blocked</small></span><span class="sw"><input type="checkbox" data-set="cooldown" ${S.cooldown ? "checked" : ""} ${dis} /><i></i></span></label>
      ${S.cooldown ? `<div class="rowi"><span><b>Cool-down length</b></span><span class="step"><button data-act="cdLess" aria-label="Shorter cool-down" ${locked || cooldownMinutes(S) <= 5 ? "disabled" : ""}>−</button><span data-fx>${cooldownMinutes(S)} min</span><button data-act="cdMore" aria-label="Longer cool-down" ${locked || cooldownMinutes(S) >= 60 ? "disabled" : ""}>+</button></span></div>` : ""}
      <button class="rowi" data-act="options"><span><b>Blocked sites</b></span><span class="val">${S.blocklist.length} ›</span></button>
    </div>
    ${locked ? `<p class="note" style="margin:-10px 0 20px">Locked while a session or cool-down is running.</p>` : ""}</section>
    <section class="tile group" data-k="t-listen"><h1 class="p-head">Listening</h1>
    <div class="rows">
      <label class="rowi"><span><b>Quran captions on videos</b><small>The ayah being recited, on any site</small></span><span class="sw"><input type="checkbox" data-set="captions" ${S.captions ? "checked" : ""} /><i></i></span></label>
      <label class="rowi"><span><b>Translation</b><small>${esc(TRANSLATION.name)}</small></span><span class="sw"><input type="checkbox" data-set="captionTranslation" ${S.captionTranslation ? "checked" : ""} /><i></i></span></label>
      ${S.captions ? `<div class="rowi tall"><span><b>Caption style</b></span><span class="seg" role="group" aria-label="Caption style">${CAPTION_STYLES.map(([k, name]) => `<button data-act="cstyle" data-style="${k}" aria-pressed="${k === (S.captionStyle || "glass")}">${name}</button>`).join("")}</span></div>
      <div class="rowi tall"><span><b>Arabic script</b></span><span class="seg" role="group" aria-label="Arabic script">${CAPTION_SCRIPTS.map(([k, name]) => `<button data-act="cscript" data-script="${k}" aria-pressed="${k === captionScript()}">${name}</button>`).join("")}</span></div>
      <label class="rowi"><span><b>Tajweed colors</b><small>With Uthmani and Amiri</small></span><span class="sw"><input type="checkbox" data-set="captionTajweed" ${S.captionTajweed && captionColors() ? "checked" : ""} ${captionColors() ? "" : "disabled"} /><i></i></span></label>` : ""}
      <label class="rowi"><span><b>Show what was heard differently</b><small>After each ayah you recite. Automatic, and it can be wrong</small></span><span class="sw"><input type="checkbox" data-set="feedback" ${S.feedback ? "checked" : ""} /><i></i></span></label>
      ${S.feedback ? `<div class="rowi"><span><b>Shown as</b></span><span class="seg" role="group" aria-label="How feedback is shown">${styles.map(([k, name]) => `<button data-act="fstyle" data-style="${k}" aria-pressed="${k === style}">${name}</button>`).join("")}</span></div>
      <div class="rowi tall"><span><b>How much is marked</b><small>${SET_NOTE[S.feedbackSet] || SET_NOTE.strict}</small></span><span class="seg" role="group" aria-label="How much is marked">${SETS.map(([k, name]) => `<button data-act="fset" data-set-to="${k}" aria-pressed="${k === (S.feedbackSet || "strict")}">${name}</button>`).join("")}</span></div>` : ""}
      <button class="rowi" data-act="sharing"><span><b>Sharing recordings</b><small>Off unless you said yes to Quran Lab</small></span><span class="val">›</span></button>
    </div></section>
    ${Object.keys(S.places || {}).length ? `<section class="tile group" data-k="t-places"><h1 class="p-head">Layout</h1>
    <div class="rows">
      <button class="rowi" data-act="unplace"><span><b>Put everything back</b><small>The bar, captions and cards you moved. Drag any of them to move it</small></span><span class="val">›</span></button>
    </div></section>` : ""}
    <section class="tile group" data-k="t-goal"><h1 class="p-head">Goal</h1>
    <div class="p-body" style="margin-top:0">${goalRows()}</div></section>`;
}

// ---------- Main screen ----------

const KHALWA_TIP = "Khalwa (خلوة) means seclusion: time set apart, alone and free of distraction.";
const term = `<span class="term" tabindex="0" data-tip="${KHALWA_TIP}">Khalwa</span>`;
// A number that is typed in place (dotted line under it).
const numIn = (what, value, label, max) => `<input class="numin" data-num="${what}" value="${value}" inputmode="numeric" maxlength="3" aria-label="${label}" title="${label}${max ? ` (up to ${max})` : ""}" />`;

// Two pieces: the surah with how far you are, and one card for what to do next. Everything
// about the session (its size, marking, going to the ayah, ending it) is inside that card.
function bodyHtml(now) {
  const sp = S.sprint;
  const p = S.plan;
  const last = S.last;
  const error = ui.error ? `<p class="note bad">${esc(ui.error)}</p>` : "";
  const footText = footHtml(now);
  const foot = footText ? `<p class="foot">${footText}</p>` : "";

  if (sp) {
    const n = sp.to - sp.from + 1;
    const done = sp.done - sp.from + 1;
    const next = sp.done + 1;
    // − and + move the session's last ayah: never before the one you're on, never past the surah.
    const canLess = sp.to > Math.max(sp.from, sp.done + 1);
    const canMore = sp.to < surahTotal(sp.chapter);
    const size = `<span class="step"><button data-act="less" aria-label="Fewer ayahs" title="Take ayah ${sp.to} off this session" ${canLess ? "" : "disabled"}>−</button><button data-act="more" aria-label="More ayahs" title="Add ayah ${sp.to + 1} to this session" ${canMore ? "" : "disabled"}>+</button></span>`;
    const acts = ui.confirmQuit
      ? `<div class="confirm" data-k="c-quit"><p class="note"><strong>End session?</strong> Your streak resets and sites stay blocked for ${cooldownMinutes(S)} minutes.</p>
           <div class="row"><button class="btn small" data-act="quitNo">Keep going</button><button class="btn small red" data-act="quitYes">End session</button></div></div>`
      : `<div class="acts" data-k="c-acts"><button class="tx" data-act="open">${env.openLabel ? env.openLabel(sp) : "Open on quran.com"}</button>${done > 0 ? `<button class="tx" data-act="undo" title="Unmark ayah ${sp.done}">Undo</button>` : ""}<button class="tx" data-act="quit">End session</button></div>`;
    return `<div class="card" data-k="c-sprint">
        <div class="well"><span class="wl">Now</span><b class="big" data-fx>Ayah ${next}</b><label class="ws"><span data-fx>${done} of</span> ${numIn("size", n, "Ayahs in this session")} in this session</label>${size}</div>
        ${error}
        <button class="btn primary wide" data-act="mark">${ICON.check}Ayah ${next} memorized</button>
        ${acts}
      </div>`;
  }

  // Just finished a session.
  if (last && last.kind !== "gaveUp") {
    const n = last.to - last.from + 1;
    const goalDone = last.kind === "goalDone";
    return `<div class="card" data-k="c-done">
        <div><b class="lbl">${goalDone ? "Goal reached" : "Session done"}</b>
        <p class="sub2">${goalDone ? `You reached your goal for ${esc(surahName(last.chapter))}.` : `${plural(n, "ayah")} memorized.`}</p></div>
        ${error}
        ${goalDone ? `<button class="btn primary wide" data-act="settings">Set a new goal</button>` : `<button class="btn primary wide" data-act="another">Another session</button>`}
        ${last.undo ? `<div class="acts"><button class="tx" data-act="undo" title="Unmark ayah ${last.to} and reopen the session">Undo last ayah</button></div>` : ""}
        ${foot}
      </div>`;
  }

  const left = p.goal - p.memorized;
  if (left <= 0) {
    return `<div class="card" data-k="c-all"><p class="done">You've memorized everything in this goal.</p><button class="btn primary wide" data-act="settings">Set a new goal</button>${foot}</div>`;
  }
  const count = Math.min(Math.max(1, ui.count), left);
  const from = p.memorized + 1;
  return `<div class="card" data-k="c-next">
    <b class="lbl">${term} session</b>
    <div class="well"><span class="wl">This session</span><label class="big">${numIn("count", count, "Ayahs in this session", left)}<span data-fx>ayah${count === 1 ? "" : "s"}</span></label><span class="ws" data-fx>${count === 1 ? `Ayah ${from}` : `${from} to ${p.memorized + count}`}</span>
      <span class="step"><button data-act="dec" aria-label="Fewer ayahs" ${count <= 1 ? "disabled" : ""}>−</button><button data-act="inc" aria-label="More ayahs" ${count >= left ? "disabled" : ""}>+</button></span></div>
    ${error}
    <button class="btn primary wide" data-act="start">Begin</button>
    ${foot}
    </div>`;
}

// ---------- The ayah lines and the surah list ----------

// What was heard differently in a surah: { ayah: "red" | "amber" }, and how many places.
function marksOf(chapter) {
  const mine = (S.marks || {})[chapter] || {};
  const tone = {};
  let places = 0;
  for (const [ayah, m] of Object.entries(mine)) {
    if (!m || !Array.isArray(m.flags) || !m.flags.length) continue;
    tone[ayah] = m.tone === "red" ? "red" : "amber";
    places += m.flags.length;
  }
  return { tone, places, mine };
}

// One line per ayah: green when memorized, amber or red where something was heard
// differently, fainter past the goal. `sweep`: they color in from the first, once.
function ticksHtml(chapter, memorized, goal, sweep) {
  const total = surahTotal(chapter);
  const { tone } = marksOf(chapter);
  let out = "";
  for (let a = 1; a <= total; a++) {
    const cls = `${tone[a] ? (tone[a] === "red" ? "r" : "a") : a <= memorized ? "d" : ""}${a > goal ? " o" : ""}`;
    out += `<i${cls.trim() ? ` class="${cls.trim()}"` : ""}${sweep ? ` style="--t:${((a / total) * 0.42).toFixed(3)}s"` : ""}></i>`;
  }
  return out;
}

const percent = (have, total) => (total ? Math.round((Math.min(have, total) / total) * 100) : 0);
const folded = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "");
const matches = (i, find) => !find || folded(CHAPTERS[i][0]).includes(find) || String(i + 1) === find || String(i + 1).startsWith(find);

// The surah list: search, the surah in hand with what to look at again, then every surah
// with how much of it is memorized. In the panel it stands to the left of the main pieces.
function surahsHtml() {
  const p = S.plan;
  const have = (c) => (c === p.chapter ? Math.max(p.memorized, S.sprint && S.sprint.chapter === c ? S.sprint.done : 0) : Number((S.progress || {})[c]) || 0);
  const mine = marksOf(p.chapter);
  const total = surahTotal(p.chapter);
  const find = folded(ui.find);
  const places = [];
  for (const [ayah, m] of Object.entries(mine.mine)) for (const f of (m && m.flags) || []) places.push({ ayah: Number(ayah), f });
  places.sort((a, b) => a.ayah - b.ayah || a.f.word - b.f.word);
  const shown = places.slice(0, 5);
  const marks = shown
    .map(({ ayah, f }) => `<button class="mk" data-act="markGo" data-ayah="${ayah}" title="Go to ayah ${ayah}"><i class="${f.tone === "red" ? "r" : "a"}">${ayah}</i><span>${esc(f.title || "Heard differently")}</span><b lang="ar">${esc(f.text || "")}</b></button>`)
    .join("");
  const rows = CHAPTERS.map(([name, count], i) => {
    const c = i + 1;
    const pc = percent(have(c), count);
    const dot = marksOf(c).places ? `<i class="dot" title="Something to look at again"></i>` : "";
    return `<button class="srow${c === p.chapter ? " cur" : ""}" data-act="surah" data-ch="${c}" ${matches(i, find) ? "" : "hidden"}><span class="no">${c}</span><span class="nm">${esc(name)}${dot}</span><span class="ay">${count} ayahs</span><b class="pc">${pc}%</b><u><u style="width:${pc}%"></u></u></button>`;
  }).join("");
  return `<section class="tile group surahs" data-k="t-surahs">
    <div class="row"><label class="find">${ICON.find}<input id="s-find" type="search" placeholder="Search surahs" autocomplete="off" spellcheck="false" value="${esc(ui.find)}" aria-label="Search surahs" /></label><button class="tx" data-act="surahs" style="padding:6px">Done</button></div>
    <div class="here">
      <div class="row"><b>${p.chapter} ${esc(surahName(p.chapter))}</b><span class="grow"></span><b class="pc">${percent(have(p.chapter), total)}%</b></div>
      <small>${have(p.chapter)} of ${total} ayahs${mine.places ? `, ${plural(mine.places, "place")} to look at again` : ""}</small>
      <div class="ticks mini" aria-hidden="true">${ticksHtml(p.chapter, have(p.chapter), total, false)}</div>
      ${marks}${places.length > shown.length ? `<small class="more">and ${places.length - shown.length} more, in the list on quran.com</small>` : ""}
    </div>
    <h2 class="p-head">All surahs</h2>
    <div class="slist">${rows}</div>
  </section>`;
}

function mainHtml(now) {
  const p = S.plan;
  const days = currentStreak(S.stats);
  // What you have memorized is typed, or chosen on the lines, when no session is running.
  const free = !S.sprint;
  const total = surahTotal(p.chapter);
  const mem = ui.drag == null ? p.memorized : ui.drag;
  const shownMem = S.sprint && S.sprint.chapter === p.chapter ? Math.max(p.memorized, S.sprint.done) : mem;
  const tip = free ? "Click a line: memorized up to that ayah" : "";
  return `${ui.surahs ? surahsHtml() : ""}<section class="tile head main" data-k="t-main">
    <div class="row"><h1 class="p-title"><button class="pick" data-act="surahs" aria-expanded="${ui.surahs}" title="All surahs">${esc(surahName(p.chapter))}${ICON.down}</button></h1><button class="ic" data-act="settings" aria-label="Settings" title="Settings">${ICON.gear}</button></div>
    <div class="row sub">${free ? `<label>Memorized ${numIn("memorized", mem, "Memorized up to ayah", total)} of ${p.goal} ayahs</label>` : `<span data-fx>Memorized ${p.memorized} of ${p.goal} ayahs</span>`}${days > 0 ? `<span class="streak">${days}-day streak</span>` : ""}</div>
    <div class="ticks${free ? " drag" : ""}${ui.filled ? "" : " empty"}" data-ticks="${total}" ${free ? `role="slider" tabindex="0" aria-label="Memorized up to ayah" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${mem}" title="${tip}"` : ""}>${ticksHtml(p.chapter, shownMem, p.goal, true)}<b class="tip" aria-hidden="true"></b></div>
    </section>
    <div class="p-body">${bodyHtml(now)}</div>`;
}

// The lines grow under the pointer, the one it is on the most and those beside it less,
// so a single ayah is easy to hit. Nothing moves in the layout: each line is scaled and
// pushed aside, and the ayah is worked out from where the pointer is along the row.
const FISH = [1, 0.62, 0.36, 0.18, 0.07];
function fisheye(row, over) {
  const lines = row.querySelectorAll("i");
  const n = lines.length;
  const tipEl = row.querySelector(".tip");
  if (over == null || !n) {
    for (const el of lines) el.style.removeProperty("transform");
    if (tipEl) tipEl.classList.remove("on");
    return;
  }
  const width = row.getBoundingClientRect().width / n; // one line with its gap
  const line = Math.max(1, lines[0].getBoundingClientRect().width || width);
  const grow = Math.max(1.5, Math.min(9, 9 / line)); // the line under the pointer ends about 9px wide
  const sx = (d) => 1 + (grow - 1) * (FISH[d] || 0);
  const sy = (d) => 1 + 1.05 * (FISH[d] || 0);
  const extra = (d) => line * (sx(d) - 1);
  const push = [0]; // how far the line d places away is pushed
  for (let d = 1; d <= FISH.length; d++) push[d] = push[d - 1] + extra(d - 1) / 2 + extra(d) / 2;
  const far = push[FISH.length];
  lines.forEach((el, i) => {
    const d = Math.abs(i - over);
    const dx = (i < over ? -1 : 1) * (d >= FISH.length ? far : push[d]);
    el.style.transform = d === 0 ? `scale(${sx(0).toFixed(2)}, ${sy(0).toFixed(2)})` : `translateX(${dx.toFixed(1)}px) scale(${sx(d).toFixed(2)}, ${sy(d).toFixed(2)})`;
  });
  if (tipEl) {
    tipEl.textContent = `Ayah ${over + 1}`;
    tipEl.style.left = `${(((over + 0.5) / n) * 100).toFixed(2)}%`;
    tipEl.classList.add("on");
  }
}

const ticksRow = () => app.querySelector(".ticks[data-ticks]");
// The ayah line at the pointer, 0-based.
function lineAt(row, e) {
  const r = row.getBoundingClientRect();
  const n = Number(row.dataset.ticks);
  return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / Math.max(1, r.width)) * n)));
}

function render() {
  if (!S) return;
  const now = Date.now();
  const showForm = !S.plan || ui.settings;
  if (showForm && !ui.form) {
    const p = S.plan;
    ui.form = p ? { chapter: p.chapter, memorized: p.memorized, goal: p.goal } : { chapter: 1, memorized: 0, goal: surahTotal(1) };
  }
  if (!showForm) ui.form = null;
  // Each screen is one keyed block: switching screens brings the new one in, and
  // within a screen only what changed is touched (motion.js), so it can animate.
  const view = ui.settings ? "settings" : !S.plan ? "setup" : "main";
  const listing = view === "main" && ui.surahs;
  if (env.wide) env.wide(listing);
  const html = `<div class="view${listing ? " listing" : ""}" data-k="v-${view}">${view === "setup" ? setupHtml() : view === "settings" ? settingsHtml(now) : mainHtml(now)}</div>`;
  if (globalThis.HFMotion) HFMotion.sync(app, html);
  else app.innerHTML = html;
  const active = app.getRootNode().activeElement;
  for (const el of app.querySelectorAll(".numin")) if (el !== active) el.value = el.getAttribute("value");
  const row = ticksRow();
  if (row && ui.over != null) fisheye(row, Math.min(ui.over, Number(row.dataset.ticks) - 1));
  if (env.rendered) env.rendered(app);
  // Once the screen is showing, let the goal line fill up to where you are.
  if (!ui.filled && view === "main" && app.getClientRects().length && !fillSoon) {
    fillSoon = setTimeout(() => {
      fillSoon = 0;
      ui.filled = true;
      render();
    }, 160);
  }
}

// ---------- Events ----------

function readForm() {
  const f = ui.form;
  if (!f) return;
  const num = (id) => {
    const v = app.querySelector(`#${id}`).value;
    return v === "" ? "" : Number(v);
  };
  f.memorized = num("f-memorized");
  f.goal = num("f-goal");
}

app.addEventListener("input", (e) => {
  if (e.target.id === "f-memorized" || e.target.id === "f-goal") readForm();
  else if (e.target.id === "s-find") {
    // The rows are shown and hidden in place, so the field keeps its caret.
    ui.find = e.target.value;
    const find = folded(ui.find);
    app.querySelectorAll(".srow").forEach((row, i) => (row.hidden = !matches(i, find)));
  }
});

// A number typed in place: what you have memorized, or how many ayahs the session has.
function commitNumber(el) {
  const what = el.dataset.num;
  const n = Math.floor(Number(el.value));
  const { plan, sprint } = S;
  if (!Number.isFinite(n) || el.value.trim() === "") return render();
  if (what === "memorized" && !sprint) {
    const to = Math.max(0, Math.min(surahTotal(plan.chapter), n));
    if (to !== plan.memorized) return void send({ type: "setMemorized", chapter: plan.chapter, ayah: to });
  } else if (what === "count" && !sprint) {
    ui.count = Math.max(1, Math.min(plan.goal - plan.memorized, n));
    chrome.storage.local.set({ sprintSize: ui.count });
  } else if (what === "size" && sprint) {
    const to = Math.max(Math.max(sprint.from, sprint.done + 1), Math.min(surahTotal(sprint.chapter), sprint.from + Math.max(1, n) - 1));
    if (to !== sprint.to) return void send({ type: "resizeSprint", to });
  }
  render();
}

app.addEventListener("keydown", (e) => {
  if (e.target.classList && e.target.classList.contains("numin") && e.key === "Enter") e.target.blur();
});

app.addEventListener("focusin", (e) => {
  if (e.target.classList && e.target.classList.contains("numin")) e.target.select();
});

// On the ayah lines: the pointer makes them grow, a click (or a drag) sets what you have
// memorized up to that ayah, and the arrow keys move it by one.
app.addEventListener("pointermove", (e) => {
  const row = e.target.closest && e.target.closest(".ticks[data-ticks]");
  const over = row ? lineAt(row, e) : null;
  if (over === ui.over) return;
  ui.over = over;
  const el = row || ticksRow();
  if (el) fisheye(el, over);
});
app.addEventListener("pointerleave", () => {
  if (ui.over == null || ui.drag != null) return;
  ui.over = null;
  const el = ticksRow();
  if (el) fisheye(el, null);
});

app.addEventListener("pointerdown", (e) => {
  const row = e.target.closest && e.target.closest(".ticks.drag");
  if (!row || S.sprint || e.button) return;
  e.preventDefault();
  const at = (ev) => lineAt(ticksRow() || row, ev) + 1;
  ui.drag = at(e);
  render();
  const move = (ev) => {
    const v = at(ev);
    if (v === ui.drag) return;
    ui.drag = v;
    ui.over = v - 1;
    render();
  };
  const up = () => {
    removeEventListener("pointermove", move, true);
    removeEventListener("pointerup", up, true);
    removeEventListener("pointercancel", up, true);
    const to = ui.drag;
    ui.drag = null;
    if (to != null && to !== S.plan.memorized) send({ type: "setMemorized", chapter: S.plan.chapter, ayah: to });
    else render();
  };
  addEventListener("pointermove", move, true);
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", up, true);
});

app.addEventListener("keydown", (e) => {
  const row = e.target.closest && e.target.closest(".ticks.drag");
  if (!row || S.sprint) return;
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const to = Math.max(0, Math.min(surahTotal(S.plan.chapter), S.plan.memorized + step));
  if (to !== S.plan.memorized) send({ type: "setMemorized", chapter: S.plan.chapter, ayah: to });
});

app.addEventListener("change", (e) => {
  if (e.target.dataset.num) commitNumber(e.target);
  else if (e.target.id === "f-chapter") {
    // A new surah: the goal defaults to the whole surah.
    const chapter = Number(e.target.value);
    ui.form = { chapter, memorized: 0, goal: surahTotal(chapter) };
    ui.error = "";
    render();
  } else if (e.target.dataset.set) {
    const key = e.target.dataset.set;
    // Choosing captions here answers the question a video would otherwise ask once.
    chrome.storage.local.set(key === "captions" ? { captions: e.target.checked, captionsAsked: true } : { [key]: e.target.checked });
  }
});

app.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const { sprint, plan } = S;

  if (act === "settings") {
    ui.settings = true;
    ui.error = "";
  } else if (act === "closeSettings") {
    ui.settings = false;
    ui.error = "";
  } else if (act === "saveGoal") {
    readForm();
    const f = ui.form;
    const total = surahTotal(f.chapter);
    const memorized = f.memorized === "" ? 0 : f.memorized;
    const goal = f.goal === "" ? total : f.goal;
    if (!Number.isInteger(memorized) || memorized < 0 || memorized > total) ui.error = `Memorized must be between 0 and ${total}.`;
    else if (!Number.isInteger(goal) || goal < 1 || goal > total) ui.error = `Goal must be between 1 and ${total}.`;
    else if (goal < memorized) ui.error = "Your goal can't be before what you've already memorized.";
    else {
      const res = await send({ type: "setPlan", chapter: f.chapter, memorized, goal });
      if (res && res.ok) {
        ui.settings = false;
        render();
      }
      return;
    }
  } else if (act === "inc" || act === "dec") {
    const left = plan.goal - plan.memorized;
    ui.count = Math.min(left, Math.max(1, Math.min(ui.count, left) + (act === "inc" ? 1 : -1)));
    chrome.storage.local.set({ sprintSize: ui.count }); // remembered for the next sprint
  } else if (act === "unplace") {
    chrome.storage.local.set({ places: {} });
    return;
  } else if (act === "sharing") {
    chrome.runtime.sendMessage({ type: "openSharing" }).catch(() => {});
    return;
  } else if (act === "fset") {
    chrome.storage.local.set({ feedbackSet: btn.dataset.setTo });
    return;
  } else if (act === "fstyle") {
    chrome.storage.local.set({ feedbackStyle: btn.dataset.style });
    return;
  } else if (act === "cstyle") {
    chrome.storage.local.set({ captionStyle: btn.dataset.style });
    return;
  } else if (act === "cscript") {
    chrome.storage.local.set({ captionScript: btn.dataset.script });
    return;
  } else if (act === "surahs") {
    ui.surahs = !ui.surahs;
    ui.find = "";
    ui.error = "";
  } else if (act === "surah") {
    // A surah from the list becomes the one in hand, and the page goes to it.
    const chapter = Number(btn.dataset.ch);
    const res = await send({ type: "openSurah", chapter });
    if (res && res.ok && env.goTo) env.goTo(chapter, Math.min(surahTotal(chapter), (Number((S.progress || {})[chapter]) || 0) + 1));
    return;
  } else if (act === "markGo") {
    if (env.goTo) env.goTo(plan.chapter, Number(btn.dataset.ayah));
    return;
  } else if (act === "cdLess" || act === "cdMore") {
    if (isLocked(S)) return;
    // Steps of five minutes, from 5 to 60.
    const at = cooldownMinutes(S);
    const to = act === "cdMore" ? Math.floor(at / 5) * 5 + 5 : Math.ceil(at / 5) * 5 - 5;
    chrome.storage.local.set({ cooldownMinutes: Math.max(5, Math.min(60, to)) });
    return;
  } else if (act === "more" || act === "less") {
    send({ type: "resizeSprint", to: sprint.to + (act === "more" ? 1 : -1) });
    return;
  } else if (act === "start") {
    send({ type: "startSprint", count: Math.min(ui.count, plan.goal - plan.memorized) });
    return;
  } else if (act === "another") {
    send({ type: "dismissLast" });
    return;
  } else if (act === "mark") {
    send({ type: "markAyah", ayah: sprint.done + 1 });
    return;
  } else if (act === "undo") {
    send({ type: "unmark" });
    return;
  } else if (act === "quit") {
    // With the cool-down off, ending a session just ends it.
    if (!S.cooldown) {
      send({ type: "giveUp" });
      return;
    }
    ui.confirmQuit = true;
  }
  else if (act === "quitNo") ui.confirmQuit = false;
  else if (act === "quitYes") {
    ui.confirmQuit = false;
    send({ type: "giveUp" });
    return;
  } else if (act === "open") {
    env.open(sprint);
    return;
  } else if (act === "options") {
    env.options();
    return;
  }
  render();
});

chrome.storage.onChanged.addListener((_c, area) => {
  if (area === "local") refresh();
});

// Countdowns tick in place; when one runs out, reload the state.
setInterval(() => {
  const now = Date.now();
  let expired = false;
  for (const el of app.querySelectorAll("[data-until]")) {
    const until = Number(el.dataset.until);
    if (until <= now) expired = true;
    else el.textContent = formatRemaining(until - now);
  }
  if (expired) refresh();
}, 1000);

refresh();

return {
  refresh,
  render,
  // Back to the main screen, the way a freshly opened popup starts.
  reset() {
    ui.settings = false;
    ui.surahs = false;
    ui.find = "";
    ui.over = null;
    ui.confirmQuit = false;
    ui.error = "";
    ui.form = null;
    ui.filled = false;
    clearTimeout(fillSoon);
    fillSoon = 0;
    render();
  },
};
}

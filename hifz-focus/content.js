// Runs on quran.com, and on a page of any other site whose Quran text adapt.js recognised
// and marked the same way (`AWAY` below). Draws the Khalwa session on the page (highlights in the mushaf
// layout, markers in the verse-by-verse layout) and one floating glass bar for the
// current goal. (In the code and in storage a session is still called a sprint.) State lives in chrome.storage and every change goes through the background
// worker, so the popup stays in step.

(() => {
  if (window.__hifzFocusLoaded) return;
  window.__hifzFocusLoaded = true;

  const CH = globalThis.HF_CHAPTERS || [];
  // Not quran.com: the words are adapt.js's marks in somebody else's page. The bar, hiding,
  // reciting and the marks are the same; what belongs to quran.com's own layout is left out.
  const AWAY = !/(^|\.)quran\.com$/i.test(location.hostname);
  const KEYS = {
    marks: {}, // what was heard differently, per surah and ayah (recite.js draws it)
    plan: null, // { chapter, memorized, goal }
    sprint: null, // { chapter, from, to, done }
    last: null, // result of the last sprint
    sessionEnd: 0, // cool-down after ending a sprint early
    cooldown: false, // whether ending early keeps sites blocked (and resets the streak), and for how many minutes
    cooldownMinutes: 15,
    breakUntil: 0, // earned break
    stats: { streak: 0, best: 0, lastDay: "", totalAyahs: 0, sprints: 0 },
    theme: null, // quran.com's colors, saved for the popup and the blocked page
    sprintSize: 3, // how many ayahs a new session starts with
    feedback: true, // whether what the engine read in a recited ayah is marked on the page
    feedbackStyle: "dots", // and how: dots, line or wash
    feedbackSet: "strict", // and how much: strict, balanced or sensitive (Quran Lab's sets)
  };

  const svg = (d, w = 2) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    check: svg('<path d="M20 6 9 17l-5-5"/>', 2.6),
    flag: svg('<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>', 2.2),
    eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>', 1.8),
    undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', 1.9),
    eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.5 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7c1.7 0 3.2-.4 4.5-1.1"/>', 1.8),
    x: svg('<path d="M18 6 6 18M6 6l12 12"/>', 2),
    mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/>', 1.8),
    list: svg('<path d="M5 7h14M5 12h14M5 17h9"/>', 1.9),
    target: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="0.6"/>', 1.8),
  };

  let S = null;
  // test: the eye is on (what isn't memorized yet is hidden). peek: in a session, the hidden
  // ayahs are shown for a look. looked: outside a session, the ayahs clicked open for a look.
  const ui = { count: 3, test: false, peek: false, looked: new Set(), confirmQuit: false, collapsed: false, error: "", pick: null, hover: null, span: null, spanKey: "" };
  try {
    ui.collapsed = sessionStorage.getItem("hf-collapsed") === "1";
    ui.test = sessionStorage.getItem("hf-hide") === "1"; // kept when the page follows the recitation to another surah
  } catch {}
  function setHide(on) {
    ui.test = on;
    ui.peek = false;
    ui.looked.clear();
    if (!on && recite) recite.forget();
    if (on && recite) recite.warm(); // hiding the text is for reciting it: have the listener ready
    try {
      sessionStorage.setItem("hf-hide", on ? "1" : "0");
    } catch {}
  }

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const surah = (n) => (CH[n - 1] ? CH[n - 1][0] : `Surah ${n}`);
  const total = (n) => (CH[n - 1] ? CH[n - 1][1] : 0);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const clock = (ms) => {
    const t = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  };
  const UPDATED = "Khalwa was updated. Reload this page.";
  async function send(msg) {
    ui.error = "";
    try {
      if (!HFAlive.ok()) throw new Error("gone");
      const res = await chrome.runtime.sendMessage(msg);
      if (res && res.ok === false) ui.error = res.error || "That didn't work.";
    } catch {
      ui.error = UPDATED;
    }
    if (ui.error) renderDock();
  }

  // ---------- Reciting (recite.js) ----------
  const recite = globalThis.HFRecite || null;
  const mb = (bytes) => Math.round(bytes / 1048576);

  // Where the page is: the sprint's next ayah when it is on the page, else the first ayah
  // on screen. Listening expects the recitation there first.
  // The surah this page is on: the session's or the goal's when it is here, else the first one shown.
  function pageSurah() {
    const on = (c) => c && document.querySelector(`[data-word-location^="${c}:"]`);
    if (S && S.sprint && on(S.sprint.chapter)) return S.sprint.chapter;
    if (S && S.plan && on(S.plan.chapter)) return S.plan.chapter;
    const el = document.querySelector("[data-word-location]");
    return el ? Number(el.getAttribute("data-word-location").split(":")[0]) : (S && S.plan && S.plan.chapter) || 0;
  }

  // The bar's list button: every place of this surah that was heard differently.
  function listButton() {
    if (!recite || !S || S.feedback === false) return "";
    const n = recite.count(pageSurah());
    const tip = n ? `To look at again: ${n} place${n === 1 ? "" : "s"}` : "To look at again";
    return `<button class="ib lst ${recite.listOpen() ? "on" : ""}" data-act="marks" title="${tip}" aria-label="${tip}" aria-expanded="${recite.listOpen()}">${ICON.list}${n ? `<b class="cnt">${n > 99 ? "99+" : n}</b>` : ""}</button>`;
  }

  function pagePlace() {
    const sp = S && S.sprint;
    if (sp) {
      const next = Math.min(sp.done + 1, sp.to);
      if (document.querySelector(`[data-word-location^="${sp.chapter}:${next}:"]`)) return { surah: sp.chapter, ayah: next };
    }
    // With the eye on, the first ayah that isn't memorized yet.
    const pl = S && S.plan;
    if (!sp && ui.test && pl && pl.memorized < total(pl.chapter)) {
      const next = pl.memorized + 1;
      if (document.querySelector(`[data-word-location^="${pl.chapter}:${next}:"]`)) return { surah: pl.chapter, ayah: next };
    }
    for (const el of document.querySelectorAll("[data-word-location]")) {
      const r = el.getBoundingClientRect();
      if (r.bottom > 90 && r.top < innerHeight) {
        const [surah, ayah] = el.getAttribute("data-word-location").split(":").map(Number);
        if (surah && ayah) return { surah, ayah };
      }
    }
    return null;
  }

  // The microphone. While it listens the icon is five block bars that move with the voice,
  // with the number of the ayah being followed beside them: no words.
  function reciteButton() {
    if (!recite) return "";
    const r = recite.state;
    const on = r.on;
    const waiting = on && r.stage === "asking"; // after that the bars move with the voice
    const place = on && r.stage === "following" && r.place ? r.place : null;
    // Where the recitation is expected until it is heard somewhere: the ayah that is up next.
    const expected = on && !place ? pagePlace() : null;
    const tip = !on
      ? "Recite: follow me on the page"
      : r.stage === "asking"
        ? "Allow the microphone to start"
        : r.stage === "loading"
          ? r.getting
            ? r.getting.phase === "downloading"
              ? `Getting the listening model, ${mb(r.getting.done)} of ${mb(r.getting.total)} MB. This happens once`
              : "Getting ready. This happens once"
            : "Getting ready. Go ahead and recite: it is being heard"
          : place
            ? `Following ${surah(place.surah)}, ayah ${place.ayah}. Click to stop`
            : expected
              ? `Listening for ayah ${expected.ayah}. Click to stop`
              : "Listening. Click to stop";
    if (!on) return `<button class="ib mic" data-act="recite" title="${tip}" aria-label="${tip}" aria-pressed="false">${ICON.mic}</button>`;
    // The first wait for the model: the card at the bottom right says how far it is.
    const num = place ? `<b class="num" data-fx>${place.ayah}</b>` : r.getting ? `<b class="num">Getting ready</b>` : expected ? `<b class="num soon">${expected.ayah}</b>` : "";
    return `<button class="ib mic on${waiting ? " wait" : ""}" data-act="recite" title="${esc(tip)}" aria-label="${esc(tip)}" aria-pressed="true"><span class="wv" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>${num}</button>`;
  }

  // Which ayah an element belongs to: a word in either layout, or a verse-by-verse cell.
  function ayahOf(el) {
    const word = el.closest && el.closest("[data-word-location]");
    const key = word
      ? word.getAttribute("data-word-location").split(":").slice(0, 2)
      : ((el.closest && el.closest('[data-verse-key][data-testid^="verse-"]')) || { getAttribute: () => "" }).getAttribute("data-verse-key").split(":");
    const chapter = Number(key[0]);
    const ayah = Number(key[1]);
    return chapter && ayah ? { chapter, ayah } : null;
  }

  // While picking: the range of ayahs the hovered ayah would select.
  function pickRange() {
    if (!ui.pick || !ui.hover || S.sprint) return null;
    const { chapter, ayah } = ui.hover;
    const known = S.plan && S.plan.chapter === chapter ? S.plan.memorized : 0;
    if (ui.pick === "know") return { chapter, from: 1, to: ayah };
    return ayah > known ? { chapter, from: known + 1, to: ayah } : null;
  }

  // The bubble: the ayahs you're working on right now, outlined on the page and hidden
  // together in test mode. It always holds the next ayah to memorize. It can be
  // stretched back over ayahs already marked (to recite them together, and it keeps
  // growing as you go) or forward over the ones coming up.
  function bubble() {
    const sp = S.sprint;
    if (!sp) return null;
    const next = Math.min(sp.done + 1, sp.to);
    const within = (a) => Math.max(sp.from, Math.min(sp.to, a));
    const span = ui.span || {};
    return {
      next,
      from: span.from != null ? Math.min(within(span.from), next) : next,
      to: span.to != null ? Math.max(within(span.to), next) : next,
    };
  }

  // Stretch the bubble to an ayah; picking its current end again pulls it back in.
  function stretchBubble(ayah) {
    const sp = S.sprint;
    const b = bubble();
    if (!b || ayah < sp.from || ayah > sp.to) return;
    let { from, to } = b;
    if (ayah < b.next) from = ayah === from ? b.next : ayah;
    else if (ayah > b.next) to = ayah === to ? b.next : ayah;
    else from = to = b.next;
    ui.span = from === b.next && to === b.next ? null : { from: from < b.next ? from : null, to: to > b.next ? to : null };
    ui.peek = false;
  }

  const inBubble = (chapter, ayah) => {
    const b = bubble();
    return !!b && chapter === S.sprint.chapter && ayah >= b.from && ayah <= b.to;
  };

  // "done" | "current" | "pick" | "" for an ayah, used by both layouts.
  function highlightOf(chapter, ayah) {
    const sp = S.sprint;
    if (sp) {
      if (chapter !== sp.chapter || ayah < sp.from || ayah > sp.to) return "";
      if (inBubble(chapter, ayah)) return "current";
      return ayah <= sp.done ? "done" : "";
    }
    const r = pickRange();
    return r && chapter === r.chapter && ayah >= r.from && ayah <= r.to ? "pick" : "";
  }

  // ---------- Mushaf layout ----------

  // Highlights are drawn as one shape per verse (or run of verses) on each page, so a
  // verse that wraps onto the next line is outlined as a single piece, like a text
  // selection. When a verse only spills from the end of one line to the start of the
  // next and the two parts don't overlap, it's drawn in two parts whose facing ends
  // are left open, so they still read as one outline. An open end runs on a little into
  // the margin and fades out there rather than stopping dead.
  const LINE_SEL = '[class*="Line_container"]';
  const RADIUS = 12;
  const FADE_OUT = 10; // how far an open end runs on past the last word
  const FADE_IN = 54; // how far before the last word it starts to fade
  const PAD_X = 4;
  const PAD_Y = 3;
  const K = 0.5523; // circle approximation for the rounded corners
  const fmt = (pt) => `${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`;

  // The outline of rows stacked top to bottom. "Start" is where a line begins (the right
  // side in Arabic) and "end" where it ends. Returns corner points; `open` on a point
  // means the edge from it to the next point isn't stroked, `sharp` means no rounding.
  function outlinePoints(rows, openStart, openEnd) {
    const n = rows.length - 1;
    const pts = [];
    const add = (x, y, sharp = false, open = false) => pts.push({ x, y, sharp, open });
    add(rows[0].l, rows[0].t, n === 0 && openEnd);
    add(rows[0].r, rows[0].t, openStart, openStart);
    for (let i = 0; i < n; i++) {
      const a = rows[i];
      const b = rows[i + 1];
      const forced = i === 0 && openStart;
      if (forced) add(a.r, a.b, true);
      if (Math.abs(a.r - b.r) > 0.5) {
        if (!forced) add(a.r, a.b);
        add(b.r, a.b);
      }
    }
    add(rows[n].r, rows[n].b, n === 0 && openStart);
    add(rows[n].l, rows[n].b, openEnd, openEnd);
    for (let i = n; i > 0; i--) {
      const a = rows[i];
      const b = rows[i - 1];
      const forced = i === n && openEnd;
      if (forced) add(a.l, a.t, true);
      if (Math.abs(a.l - b.l) > 0.5) {
        if (!forced) add(a.l, a.t);
        add(b.l, a.t);
      }
    }
    return pts;
  }

  // Path pieces for each corner: arrive at `d`'s start, round the corner, leave from `end`.
  function corners(pts) {
    return pts.map((v, i) => {
      if (v.sharp) return { d: `L${fmt([v.x, v.y])}`, end: [v.x, v.y] };
      const p = pts[(i - 1 + pts.length) % pts.length];
      const q = pts[(i + 1) % pts.length];
      const d1 = Math.hypot(p.x - v.x, p.y - v.y) || 1;
      const d2 = Math.hypot(q.x - v.x, q.y - v.y) || 1;
      const r = Math.min(RADIUS, d1 / 2, d2 / 2);
      const a = [v.x + ((p.x - v.x) / d1) * r, v.y + ((p.y - v.y) / d1) * r];
      const b = [v.x + ((q.x - v.x) / d2) * r, v.y + ((q.y - v.y) / d2) * r];
      const c1 = [a[0] + (v.x - a[0]) * K, a[1] + (v.y - a[1]) * K];
      const c2 = [b[0] + (v.x - b[0]) * K, b[1] + (v.y - b[1]) * K];
      return { d: `L${fmt(a)}C${fmt(c1)} ${fmt(c2)} ${fmt(b)}`, end: b };
    });
  }

  function fillPath(pts) {
    const c = corners(pts);
    return `M${fmt(c[0].end)}${c.slice(1).map((s) => s.d).join("")}${c[0].d}Z`;
  }

  // The stroked outline, broken at the open ends.
  function edgePaths(pts) {
    const c = corners(pts);
    const opens = pts.map((v, i) => (v.open ? i : -1)).filter((i) => i >= 0);
    if (!opens.length) return [fillPath(pts)];
    return opens.map((k) => {
      let i = (k + 1) % pts.length;
      let d = `M${fmt([pts[i].x, pts[i].y])}`;
      while (!pts[i].open) {
        i = (i + 1) % pts.length;
        d += c[i].d;
      }
      return d;
    });
  }

  let pageSeq = 0;
  // What the shapes depend on besides layout. When it changes (an ayah marked, the
  // bubble stretched, the sprint resized) the old shapes fade out as the new fade in;
  // when only the layout changed they are swapped at once.
  let shapeState = null;

  function paintLines() {
    const sp = S.sprint;
    const stateNow = JSON.stringify([sp && [sp.chapter, sp.from, sp.to, sp.done], ui.span]);
    const fade = stateNow !== shapeState && !(globalThis.HFMotion && HFMotion.still());
    shapeState = stateNow;
    const range = pickRange();
    const flagKey = sp ? `${sp.chapter}:${sp.to}` : range ? `${range.chapter}:${range.to}` : "";

    const words = [...document.querySelectorAll(`${LINE_SEL} [data-word-location]`)].map((el) => {
      const [c, a] = el.getAttribute("data-word-location").split(":").map(Number);
      const line = el.closest(LINE_SEL);
      return { el, c, a, line, page: line.parentElement, state: highlightOf(c, a) };
    });

    // A quran.com line is normally one row, but can wrap on a narrow screen, so pieces
    // are per visual row. Each row knows its top and bottom.
    const lineRows = new Map();
    const rowsOf = (line) => {
      if (lineRows.has(line)) return lineRows.get(line);
      const rows = [];
      for (const el of line.querySelectorAll("[data-word-location]")) {
        const r = el.getBoundingClientRect();
        if (!r.height) continue;
        const cy = (r.top + r.bottom) / 2;
        const row = rows.find((x) => Math.abs(x.cy - cy) < r.height / 2);
        if (row) {
          row.top = Math.min(row.top, r.top);
          row.bottom = Math.max(row.bottom, r.bottom);
        } else rows.push({ cy, top: r.top, bottom: r.bottom });
      }
      rows.sort((a, b) => a.top - b.top);
      if (rows.length === 1) {
        const lb = line.getBoundingClientRect();
        rows[0].top = lb.top;
        rows[0].bottom = lb.bottom;
      }
      lineRows.set(line, rows);
      return rows;
    };
    const rowOf = (line, rect) => {
      const cy = (rect.top + rect.bottom) / 2;
      const rows = rowsOf(line);
      return rows.find((x) => cy >= x.top && cy <= x.bottom) || rows[0] || { top: rect.top, bottom: rect.bottom };
    };

    // Highlighted words, joined into one piece per row. `linked` means the piece carries
    // on from the previous one (the same verse, or the next one in the same state).
    const pieces = [];
    words.forEach((w, i) => {
      if (!w.state) return;
      const prev = pieces[pieces.length - 1];
      const before = words[i - 1];
      const joined = prev && prev.last === i - 1 && prev.state === w.state && w.c === before.c && w.a - before.a <= 1;
      const rect = w.el.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const row = rowOf(w.line, rect);
      if (joined && prev.row === row) {
        prev.left = Math.min(prev.left, rect.left);
        prev.right = Math.max(prev.right, rect.right);
        prev.last = i;
      } else {
        pieces.push({ state: w.state, line: w.line, row, page: w.page, left: rect.left, right: rect.right, last: i, linked: !!joined });
      }
    });

    // Chains of linked pieces on the same page become one shape (or a few, see above).
    const groups = [];
    for (const p of pieces) {
      const g = groups[groups.length - 1];
      if (p.linked && g && g.page === p.page) g.pieces.push(p);
      else {
        if (p.linked && g) g.contAfter = true;
        groups.push({ page: p.page, state: p.state, pieces: [p], contBefore: p.linked, contAfter: false });
      }
    }

    const out = new Map();
    const boxes = new Map();
    const boxOf = (el) => boxes.get(el) || (boxes.set(el, el.getBoundingClientRect()), boxes.get(el));
    // Screen positions are converted into the page's own units, which differ if
    // something has applied CSS zoom to the page.
    const originOf = (page) => {
      const b = boxOf(page);
      const z = page.currentCSSZoom || 1;
      return [b.left + page.clientLeft * z, b.top + page.clientTop * z, z];
    };
    const outFor = (page) => out.get(page) || (out.set(page, { svg: "", flag: null }), out.get(page));

    groups.forEach((g, gi) => {
      const [ox, oy, z] = originOf(g.page);
      if (!g.page.dataset.hfId) g.page.dataset.hfId = String(++pageSeq);
      const rtl = getComputedStyle(g.pieces[0].line).direction === "rtl";
      const last = g.pieces.length - 1;
      // Work as if lines run right to left; mirror for left-to-right text.
      const rows = g.pieces.map((p, k) => {
        const lb = p.row;
        const top = k === 0 ? (lb.top - oy) / z + PAD_Y : ((g.pieces[k - 1].row.bottom + lb.top) / 2 - oy) / z;
        const bottom = k === last ? (lb.bottom - oy) / z - PAD_Y : ((lb.bottom + g.pieces[k + 1].row.top) / 2 - oy) / z;
        const l = (p.left - ox) / z - PAD_X;
        const r = (p.right - ox) / z + PAD_X;
        return { l: rtl ? l : -r, r: rtl ? r : -l, t: top, b: bottom };
      });
      // Line up edges that are nearly level, so the outline doesn't get tiny steps.
      for (let k = 1; k < rows.length; k++) {
        const a = rows[k - 1];
        const b = rows[k];
        if (Math.abs(a.r - b.r) < 6) a.r = b.r = Math.max(a.r, b.r);
        if (Math.abs(a.l - b.l) < 6) a.l = b.l = Math.min(a.l, b.l);
      }
      // Rows that barely overlap can't be joined into one shape.
      const parts = [[rows[0]]];
      for (let k = 1; k < rows.length; k++) {
        const a = rows[k - 1];
        const b = rows[k];
        if (Math.min(a.r, b.r) - Math.max(a.l, b.l) >= RADIUS * 2 + 4) parts[parts.length - 1].push(b);
        else parts.push([b]);
      }
      let svg = "";
      parts.forEach((part, idx) => {
        const openStart = idx > 0 || g.contBefore;
        const openEnd = idx < parts.length - 1 || g.contAfter;
        let rowsP = part;
        let wrapOpen = "";
        let wrapClose = "";
        if (openStart || openEnd) {
          // Stretch the open end out a little, then mask the whole piece (fill, outline
          // and shadow) with a gradient that goes from solid at the text to nothing.
          const R = Math.max(...part.map((r) => r.r));
          const L = Math.min(...part.map((r) => r.l));
          rowsP = part.map((r) => ({ ...r }));
          if (openStart) rowsP[0].r = R + FADE_OUT;
          if (openEnd) rowsP[rowsP.length - 1].l = L - FADE_OUT;
          // The fade starts inside the text, so the line is already faint at the last word.
          const inset = Math.min(FADE_IN, (R - L) / (openStart && openEnd ? 2.4 : 1.6));
          const stops = [];
          if (openEnd) stops.push([L - FADE_OUT, 0], [L + inset * 0.3, 0.3], [L + inset, 1]);
          else stops.push([L, 1]);
          if (openStart) stops.push([R - inset, 1], [R - inset * 0.3, 0.3], [R + FADE_OUT, 0]);
          else stops.push([R, 1]);
          const sign = rtl ? 1 : -1;
          const x1 = stops[0][0];
          const x2 = stops[stops.length - 1][0];
          const id = `hf-fade-${g.page.dataset.hfId}-${gi}-${idx}`;
          const bx = Math.min(sign * (x1 - 60), sign * (x2 + 60));
          const by = part[0].t - 60;
          const box = `x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${(x2 - x1 + 120).toFixed(1)}" height="${(part[part.length - 1].b - part[0].t + 130).toFixed(1)}"`;
          wrapOpen =
            `<defs><linearGradient id="${id}-g" gradientUnits="userSpaceOnUse" x1="${(sign * x1).toFixed(1)}" y1="0" x2="${(sign * x2).toFixed(1)}" y2="0">` +
            stops.map(([x, o]) => `<stop offset="${((x - x1) / (x2 - x1)).toFixed(4)}" stop-color="#fff" stop-opacity="${o}"/>`).join("") +
            `</linearGradient><mask id="${id}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="url(#${id}-g)"/></mask></defs><g mask="url(#${id})">`;
          wrapClose = "</g>";
        }
        const pts = outlinePoints(rowsP, openStart, openEnd);
        if (!rtl) pts.forEach((pt) => (pt.x = -pt.x));
        svg += `${wrapOpen}<path class="hf-fill" d="${fillPath(pts)}"/>`;
        if (g.state === "current") svg += edgePaths(pts).map((d) => `<path class="hf-edge" d="${d}"/>`).join("");
        svg += wrapClose;
      });
      outFor(g.page).svg += `<g class="hf-shape hf-shape-${g.state}">${svg}</g>`;
    });

    // The flag sits on the goal verse's end marker, which is its last word.
    if (flagKey) {
      let idx = -1;
      words.forEach((w, i) => {
        if (`${w.c}:${w.a}` === flagKey) idx = i;
      });
      const w = words[idx];
      if (w) {
        const [ox, oy, z] = originOf(w.page);
        const rect = w.el.getBoundingClientRect();
        if (rect.width || rect.height) outFor(w.page).flag = [(rect.left + rect.width / 2 - ox) / z - 10, (rowOf(w.line, rect).top - oy) / z - 7];
      }
    }

    const pages = new Set([...document.querySelectorAll(".hf-page"), ...out.keys()]);
    for (const page of pages) {
      const o = out.get(page);
      const sig = o ? o.svg + (o.flag ? `|${fmt(o.flag)}` : "") : "";
      if (sig) page.classList.add("hf-page");
      if ((page.dataset.hfSig || "") === sig && (!sig || page.querySelector(":scope > .hf-shapes:not(.hf-out)"))) continue;
      page.dataset.hfSig = sig;
      for (const n of page.querySelectorAll(":scope > .hf-shapes, :scope > .hf-flag")) {
        if (!fade || n.classList.contains("hf-out")) n.remove();
        else {
          n.classList.remove("hf-in");
          n.classList.add("hf-out");
          setTimeout(() => n.remove(), 240);
        }
      }
      if (!sig) {
        if (fade) setTimeout(() => !page.dataset.hfSig && page.classList.remove("hf-page"), 260);
        else page.classList.remove("hf-page");
        continue;
      }
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", fade ? "hf-shapes hf-in" : "hf-shapes");
      svg.setAttribute("aria-hidden", "true");
      svg.innerHTML = o.svg;
      page.appendChild(svg);
      if (o.flag) {
        const el = document.createElement("i");
        el.className = fade ? "hf-flag hf-in" : "hf-flag";
        el.innerHTML = ICON.flag;
        el.style.cssText = `left:${o.flag[0]}px;top:${o.flag[1]}px`;
        page.appendChild(el);
      }
    }
  }

  // One <style> for the things plain CSS can do by ayah: dimming outside the sprint,
  // and hiding the bubble's ayahs in test mode.
  // With the eye on every ayah on the page is hidden, memorized or not, less the ones
  // clicked open for a look. What is recited comes back (recite.js).
  const hiddenNow = (chapter, ayah) => ui.test && !ui.looked.has(`${chapter}:${ayah}`);

  function applyDynamicCss() {
    let css = "";
    const sp = S.sprint;
    if (sp) {
      const inSprint = [];
      for (let a = sp.from; a <= sp.to; a++) inSprint.push(`[class*="Line_container"] [data-word-location^="${sp.chapter}:${a}:"]`);
      css += `[data-word-location^="${sp.chapter}:"],[data-verse-key^="${sp.chapter}:"] [data-translation-text]{transition:opacity .3s ease,filter .3s ease}`;
      css += `[class*="Line_container"] [data-word-location^="${sp.chapter}:"]{opacity:.3}`;
      css += `${inSprint.join(",")}{opacity:1}`;
    }
    if (AWAY) {
      // On another site there are no lines or cells of quran.com's to draw on: the words
      // themselves carry it. Outside the session's ayahs the surah is dimmed, as in quran.com's
      // reading view, and what is memorized has a green wash.
      const here = new Set();
      for (const el of document.querySelectorAll("[data-hf-word]")) here.add(el.getAttribute("data-word-location").split(":").slice(0, 2).join(":"));
      const pl = S.plan;
      const done = [];
      const live = [];
      for (const key of here) {
        const [c, a] = key.split(":").map(Number);
        if (pl && c === pl.chapter && a <= (sp && sp.chapter === c ? Math.max(pl.memorized, sp.done) : pl.memorized)) done.push(`[data-hf-word][data-word-location^="${key}:"]`);
        if (sp && c === sp.chapter && a >= sp.from && a <= sp.to) live.push(`[data-hf-word][data-word-location^="${key}:"]`);
      }
      css += `[data-hf-word]{transition:opacity .3s ease,filter .3s ease,background-color .3s ease}`;
      if (sp) css += `[data-hf-word][data-word-location^="${sp.chapter}:"]{opacity:.35}`;
      if (live.length) css += `${live.join(",")}{opacity:1}`;
      if (done.length) css += `${done.join(",")}{background-color:rgba(var(--hf-green-rgb, 23, 135, 90),.13);border-radius:.22em;box-shadow:0 0 0 .1em rgba(var(--hf-green-rgb, 23, 135, 90),.13)}`;
    }
    if (ui.test) {
      css += `[data-word-location],[data-verse-key] [data-translation-text]{transition:filter .3s ease,opacity .3s ease}`;
      css += `[data-word-location]{filter:blur(9px)!important;user-select:none!important}[data-verse-key] [data-translation-text]{filter:blur(7px)!important;user-select:none!important}`;
      if (ui.looked.size) {
        css += `${[...ui.looked].map((k) => `html [data-word-location^="${k}:"],html [data-verse-key="${k}"] [data-translation-text]`).join(",")}{filter:none!important;user-select:auto!important}`;
      }
    }
    let style = document.getElementById("hf-dynamic");
    if (!css) {
      if (style) style.remove();
      return;
    }
    if (!style) {
      style = document.createElement("style");
      style.id = "hf-dynamic";
      document.head.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
  }

  // ---------- Verse by Verse layout ----------

  function cellState(chapter, ayah) {
    const { sprint, plan } = S;
    if (sprint) {
      if (chapter !== sprint.chapter) return "none";
      if (ayah >= sprint.from && ayah <= sprint.to) {
        const goal = ayah === sprint.to ? "+goal" : "";
        if (ayah === sprint.done) return "done+last" + goal;
        if (ayah < sprint.done) return "done";
        if (ayah === sprint.done + 1) return "current" + goal;
        return "upnext" + goal;
      }
      return ayah < sprint.from ? "known" : "none";
    }
    if (plan && chapter === plan.chapter && ayah <= plan.memorized) return "known";
    return "free";
  }

  function markerHtml(state) {
    const [kind, ...flags] = state.split("+");
    const goal = flags.includes("goal") ? `<span class="hf-chip hf-chip-goal">${ICON.flag} Goal</span>` : "";
    if (kind === "done") {
      return flags.includes("last")
        ? `<button type="button" class="hf-chip hf-chip-done" data-hf-act="undo" title="Undo">${ICON.check} Memorized</button>${goal}`
        : `<span class="hf-chip hf-chip-done">${ICON.check} Memorized</span>`;
    }
    if (kind === "current") return `<button type="button" class="hf-chip hf-chip-primary" data-hf-act="mark">${ICON.check} Mark memorized</button>${goal}`;
    if (kind === "upnext") return goal;
    if (kind === "known") return `<span class="hf-chip hf-chip-known" title="Memorized">${ICON.check}</span>`;
    if (kind === "free") {
      return `<span class="hf-hover"><button type="button" class="hf-chip hf-chip-quiet" data-hf-act="sprintTo">${ICON.flag} Session up to here</button><button type="button" class="hf-chip hf-chip-quiet" data-hf-act="knowTo">I know up to here</button></span>`;
    }
    return "";
  }

  function paintCells() {
    for (const cell of document.querySelectorAll('[data-verse-key][data-testid^="verse-"]')) {
      const [chapter, ayah] = cell.getAttribute("data-verse-key").split(":").map(Number);
      const state = cellState(chapter, ayah);
      const row = inBubble(chapter, ayah) ? "current" : state.startsWith("done") ? "done" : "";
      if (row) cell.dataset.hfRow = row;
      else delete cell.dataset.hfRow;
      let mark = cell.querySelector(":scope [data-hf-mark]");
      if (mark && mark.dataset.hfMark === state) continue;
      if (!mark) {
        mark = document.createElement("span");
        mark.className = "hf-mark";
        (cell.querySelector('[class*="actionContainerLeft"]') || cell).appendChild(mark);
      }
      mark.dataset.hfMark = state;
      mark.innerHTML = markerHtml(state);
    }
  }

  // Shapes are drawn from where the words are, so redraw whenever anything that holds
  // or makes up the text changes size: the window or zoom, quran.com's font size
  // setting, a font finishing loading, or a sidebar opening. Elements that leave the
  // page (quran.com only keeps nearby pages) stop being watched.
  const watched = new Set();
  const sizes = new ResizeObserver(() => repaintSoon());
  function watchSizes() {
    for (const el of watched) {
      if (!el.isConnected) {
        sizes.unobserve(el);
        watched.delete(el);
      }
    }
    for (const el of document.querySelectorAll(`${LINE_SEL}, ${LINE_SEL} [data-word-location]`)) {
      for (const target of el.matches(LINE_SEL) ? [el, el.parentElement] : [el]) {
        if (target && !watched.has(target)) {
          watched.add(target);
          sizes.observe(target);
        }
      }
    }
  }

  function paint() {
    if (!S) return;
    if (syncTheme()) renderDock();
    paintCells();
    paintLines();
    watchSizes();
    applyDynamicCss();
    document.documentElement.classList.toggle("hf-picking", !!ui.pick && !S.sprint);
  }

  // ---------- Clicks on the page ----------

  document.addEventListener(
    "click",
    (e) => {
      if (!S || !e.target.closest) return;

      // Markers in the verse-by-verse layout.
      const btn = e.target.closest("[data-hf-act]");
      if (btn) {
        e.preventDefault();
        e.stopPropagation();
        const at = ayahOf(btn);
        const act = btn.dataset.hfAct;
        if (act === "mark") markNext(at.ayah);
        else if (act === "undo") send({ type: "unmark" });
        else if (act === "sprintTo") send({ type: "startSprint", chapter: at.chapter, to: at.ayah });
        else if (act === "knowTo") send({ type: "setMemorized", chapter: at.chapter, ayah: at.ayah });
        return;
      }

      const at = ayahOf(e.target);
      if (!at) return;

      // Picking an ayah straight from the page.
      if (ui.pick && !S.sprint) {
        e.preventDefault();
        e.stopPropagation();
        ui.hover = at;
        const range = pickRange();
        if (ui.pick === "know") send({ type: "setMemorized", chapter: at.chapter, ayah: at.ayah });
        else if (range) send({ type: "startSprint", chapter: at.chapter, to: at.ayah });
        else return;
        ui.pick = null;
        ui.hover = null;
        renderDock();
        paint();
        return;
      }

      // Shift-click an ayah of the sprint to stretch the bubble to it.
      const sp = S.sprint;
      if (sp && e.shiftKey && at.chapter === sp.chapter && at.ayah >= sp.from && at.ayah <= sp.to) {
        e.preventDefault();
        e.stopPropagation();
        getSelection()?.removeAllRanges();
        stretchBubble(at.ayah);
        renderDock();
        paint();
        return;
      }

      // The eye is on: click a hidden ayah to check yourself, and again to hide it.
      if (ui.test) {
        e.preventDefault();
        e.stopPropagation();
        const key = `${at.chapter}:${at.ayah}`;
        if (!ui.looked.delete(key)) ui.looked.add(key);
        paint();
      }
    },
    true
  );

  document.addEventListener("mouseover", (e) => {
    if (!S || !ui.pick || S.sprint) return;
    const at = ayahOf(e.target);
    if (!at || (ui.hover && ui.hover.chapter === at.chapter && ui.hover.ayah === at.ayah)) return;
    ui.hover = at;
    paintLines();
    renderDock();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.pick) {
      ui.pick = null;
      ui.hover = null;
      renderDock();
      paint();
    }
  });

  // `through` marks every ayah up to the end of the bubble in one go.
  function markNext(ayah, through = ayah) {
    ui.peek = false;
    send({ type: "markAyah", ayah, through });
  }

  // ---------- Theme ----------

  // quran.com has light, sepia and dark themes. Rather than know their names, read
  // the page's actual background and text color and use those everywhere.
  const theme = { key: "", dark: false };
  const rgbOf = (str) => (String(str).match(/[\d.]+/g) || []).slice(0, 3).map(Number);
  // A color that is really painted (not see-through), as [r, g, b]; otherwise null.
  const solid = (str) => {
    const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?/.exec(str || "");
    if (!m) return null;
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
    return a > 0.5 ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const lumOf = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  // On another website the colors are those the Quran's text sits on: the nearest painted
  // background behind the first marked word, and the text color there. A site often paints
  // its page on <html> or on a wrapper and leaves <body> see-through, and reading only the
  // body called such a dark page white: light glass with a bright rim over a dark site.
  function awayColors() {
    let page = null;
    let ink = null;
    const word = document.querySelector("[data-word-location]");
    for (let el = word ? word.parentElement : document.body; el && !page; el = el.parentElement) {
      const cs = getComputedStyle(el);
      page = solid(cs.backgroundColor);
      // The text color in force there; on <html> itself that is the body's.
      if (page) ink = solid((el === document.documentElement ? getComputedStyle(document.body) : cs).color);
    }
    if (!page) {
      // Nothing painted at all: the browser's own page, dark when the site asks for that.
      const scheme = getComputedStyle(document.documentElement).colorScheme || "";
      page = /dark/.test(scheme) && matchMedia("(prefers-color-scheme: dark)").matches ? [18, 18, 18] : [255, 255, 255];
    }
    if (!ink) ink = solid(getComputedStyle(document.body).color);
    // Text that would not show on that page (a color meant for another part of the site).
    if (!ink || Math.abs(lumOf(ink) - lumOf(page)) < 0.4) ink = lumOf(page) < 0.4 ? [240, 243, 248] : [31, 26, 20];
    return { page, ink };
  }
  function syncTheme() {
    if (!document.body) return false;
    const cs = getComputedStyle(document.body);
    let page = rgbOf(cs.backgroundColor);
    let ink = rgbOf(cs.color);
    if (page.length < 3 || /rgba\([^)]*,\s*0\)$/.test(cs.backgroundColor) || cs.backgroundColor === "transparent") page = [255, 255, 255];
    if (AWAY) ({ page, ink } = awayColors());
    if (ink.length < 3) return false;
    const key = page.join() + "|" + ink.join();
    if (key === theme.key) return false;
    theme.key = key;
    const lum = (0.2126 * page[0] + 0.7152 * page[1] + 0.0722 * page[2]) / 255;
    theme.dark = lum < 0.4;
    const green = theme.dark ? [60, 207, 145] : [23, 135, 90];
    const st = document.documentElement.style;
    st.setProperty("--hf-ink-rgb", ink.join(", "));
    st.setProperty("--hf-page-rgb", page.join(", "));
    st.setProperty("--hf-green-rgb", green.join(", "));
    st.setProperty("--hf-lift", theme.dark ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.6)");
    // Shadows under the glass: warm on sepia, the ink's own hue on white, black in the dark.
    st.setProperty("--hf-shade-rgb", theme.dark ? "0, 0, 0" : page[0] - page[2] > 15 ? "70, 45, 10" : ink.join(", "));
    // Remember it, so the popup and the blocked page are painted the same way.
    const saved = S && S.theme;
    if (S && !AWAY && !(saved && String(saved.paper) === String(page) && String(saved.ink) === String(ink))) {
      try {
        HFAlive.set({ theme: { paper: page, ink, dark: theme.dark } }).catch(() => {});
      } catch {}
    }
    return true;
  }

  // ---------- Dock ----------

  const host = document.createElement("div");
  host.id = "hifz-focus-dock";
  const root = host.attachShadow({ mode: "open" });

  // One clear-glass capsule floating over the page. Paper and ink come from quran.com's
  // theme; green only ever means "memorized".
  const DOCK_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap {
      --ink: var(--hf-ink-rgb, 0, 22, 61);
      --page: var(--hf-page-rgb, 255, 255, 255);
      --green: var(--hf-green-rgb, 23, 135, 90);
      --shade: var(--hf-shade-rgb, 0, 22, 61);
      --rim: .98; --tint: .26; --lift: .5; --red: 196, 43, 28;
      position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 2147483000;
      direction: ltr; text-align: left; /* (the page may be written right to left: the bar is not) */
      display: flex; flex-direction: column; align-items: center; gap: 10px;
      max-width: calc(100vw - 24px);
      font: 14px/1.25 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; letter-spacing: -.005em;
      color: rgb(var(--ink)); -webkit-font-smoothing: antialiased;
    }
    .wrap { --frost: .14; --sheen: .22; --iri: 1; --pane: .42; --pane-hi: .6; --pane-rim: .92; --pane-shade: .2; }
    .wrap.dark { --rim: .34; --tint: .4; --lift: .8; --red: 255, 118, 110; --frost: .3; --sheen: .12; --iri: .08; --pane: .13; --pane-hi: .2; --pane-rim: .3; --pane-shade: .5; }
    /* Clear liquid glass, like the panel's: the page shows through, bent at the rim, and
       is softened and lightly tinted with the page's own color in the middle, where the
       text sits. fitGlass() adds the refraction map that does the bending and softening;
       until then it's plain softened glass. */
    .glass {
      position: relative;
      background:
        linear-gradient(180deg, rgba(255, 255, 255, calc(var(--rim) * var(--sheen))), rgba(255, 255, 255, 0) 55%),
        rgba(var(--page), var(--frost));
      -webkit-backdrop-filter: blur(4px);
      backdrop-filter: blur(4px);
      border-radius: 999px;
      box-shadow:
        inset 0 1px 1px rgba(255, 255, 255, calc(var(--rim) * .9)),
        inset 0 -1px 1px rgba(255, 255, 255, calc(var(--rim) * .4)),
        inset 0 -8px 12px -10px rgba(var(--shade), calc(var(--lift) * .3)),
        0 0 0 .5px rgba(var(--shade), .14),
        0 1px 2px rgba(var(--shade), calc(var(--lift) * .3)),
        0 16px 32px -16px rgba(var(--shade), calc(var(--lift) * .8));
    }
    /* The lit rim, brightest at the top left and the bottom right, over a faint rainbow
       where the glass edge splits light (--iri; almost none in the dark). */
    .glass::after {
      content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1.5px; pointer-events: none;
      background:
        linear-gradient(135deg, rgba(255, 255, 255, var(--rim)) 0%, rgba(255, 255, 255, calc(var(--rim) * .22)) 32%, rgba(255, 255, 255, calc(var(--rim) * .12)) 62%, rgba(255, 255, 255, calc(var(--rim) * .85)) 100%),
        conic-gradient(from 200deg, rgba(255, 150, 190, calc(.5 * var(--iri))), rgba(140, 190, 255, calc(.55 * var(--iri))), rgba(160, 250, 215, calc(.45 * var(--iri))), rgba(220, 170, 255, calc(.5 * var(--iri))), rgba(255, 210, 160, calc(.5 * var(--iri))), rgba(255, 150, 190, calc(.5 * var(--iri))));
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor; mask-composite: exclude;
    }
    button {
      font: inherit; color: inherit; border: 0; background: none; padding: 0; margin: 0; cursor: pointer;
      transition: background-color .16s ease, color .16s ease, opacity .16s ease, filter .16s ease, transform .14s cubic-bezier(.3, .7, .2, 1);
    }
    svg { display: block; }
    .dock { display: flex; align-items: center; gap: 6px; padding: 7px 9px 7px 8px; white-space: nowrap; }
    .dock.sizing { overflow: clip; }
    .info { display: grid; text-align: left; padding: 3px 10px 3px 14px; border-radius: 999px; min-width: 0; }
    .info:hover { background: rgba(var(--ink), .06); }
    .title { font-weight: 600; font-size: 14px; white-space: nowrap; letter-spacing: -.01em; }
    .sub { font-size: 12px; color: rgba(var(--ink), .62); white-space: nowrap; font-variant-numeric: tabular-nums; }
    /* One dot per ayah of the sprint. The ones inside the bubble share a capsule. */
    .pills { display: flex; align-items: center; }
    .pill { width: 16px; height: 22px; display: grid; place-items: center; transition: background-color .22s ease, border-radius .22s ease; }
    .pill i { width: 6px; height: 6px; border-radius: 50%; background: rgba(var(--ink), .24); transition: transform .16s cubic-bezier(.3, .7, .2, 1), background-color .3s ease; }
    /* The − and + on either side of the dots make the sprint shorter or longer. */
    .sizer { display: flex; align-items: center; gap: 1px; margin: 0 6px 0 0; }
    .sz { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 16px; line-height: 1; color: rgba(var(--ink), .5); }
    .sz:hover:not(:disabled) { background: rgba(var(--ink), .09); color: rgb(var(--ink)); }
    .sz:disabled { opacity: .28; cursor: default; }
    .szn { display: none; min-width: 24px; text-align: center; font-weight: 600; font-size: 13px; font-variant-numeric: tabular-nums; }
    .szn.show { display: inline-block; }
    .pill.done i { background: rgb(var(--green)); }
    .pill.next i { background: rgb(var(--ink)); }
    .pill.in { background: rgba(var(--ink), .09); }
    .pill.in.first { border-top-left-radius: 999px; border-bottom-left-radius: 999px; }
    .pill.in.last { border-top-right-radius: 999px; border-bottom-right-radius: 999px; }
    .pill:hover i { transform: scale(1.4); }
    .pills.tight .pill { width: 9px; }
    .pills.tight .pill i { width: 5px; height: 5px; }
    /* Raised controls are panes of white-tinted glass with a bright rim: never solid white,
       never the ink's own color. */
    .pb, .ib.on, .tb.sel {
      background: rgba(255, 255, 255, var(--pane)); color: rgb(var(--ink));
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, var(--pane-rim)), inset 0 1.5px 0 rgba(255, 255, 255, var(--pane-rim)), 0 1px 2px rgba(var(--shade), .1), 0 6px 16px -7px rgba(var(--shade), var(--pane-shade));
    }
    .pb {
      flex: none; height: 38px; padding: 0 18px; border-radius: 999px; white-space: nowrap;
      display: inline-flex; align-items: center; gap: 7px; font-weight: 600; font-size: 14px;
    }
    .pb svg { color: rgb(var(--green)); }
    /* Under the pointer a control swells a little, like a bubble, and the light on a pane's
       rim moves round. Nothing darkens underneath it. */
    .pb, .ib, .tb, .mini { transition: transform .36s cubic-bezier(.3, 1.7, .45, 1), box-shadow .3s ease, background-color .2s ease, color .16s ease, opacity .16s ease; }
    .pb:hover, .ib.on:hover { background: rgba(255, 255, 255, var(--pane-hi));
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, var(--pane-rim)), inset 0 2.5px 1px rgba(255, 255, 255, var(--pane-rim)), inset 0 -7px 9px -7px rgba(255, 255, 255, calc(var(--pane-rim) * .75)), 0 1px 2px rgba(var(--shade), .1), 0 6px 16px -7px rgba(var(--shade), var(--pane-shade)); }
    .pb:hover, .tb:hover { transform: scale(1.045); }
    .ib:hover { transform: scale(1.12); }
    .ib.mic.on:hover { transform: scale(1.05); }
    .pb:active, .tb:active, .mini:active { transform: scale(.965); transition-duration: .1s; }
    .ib:active, .sz:active:not(:disabled), .step button:active { transform: scale(.9); transition-duration: .1s; }
    .pb svg { width: 16px; height: 16px; }
    .ib { flex: none; width: 34px; height: 34px; border-radius: 999px; display: grid; place-items: center; color: rgba(var(--ink), .7); }
    .ib svg { width: 18px; height: 18px; }
    .ib:hover { background: rgba(255, 255, 255, calc(var(--pane) * .7)); color: rgb(var(--ink)); }
    /* The microphone while it listens: five block bars that rise with the voice (--h is set
       for each bar from the microphone's level), and the ayah's number beside them. */
    .ib.mic.on { width: auto; min-width: 34px; padding: 0 11px; display: inline-flex; align-items: center; gap: 8px; }
    .wv { display: inline-flex; align-items: center; gap: 2.5px; height: 18px; }
    .wv i { width: 3px; height: 100%; border-radius: 1.5px; background: currentColor; transform: scaleY(var(--h, .22)); transition: transform .22s cubic-bezier(.3, .7, .2, 1); }
    .mic.wait .wv i { animation: wait 1.1s ease-in-out infinite; }
    .mic.wait .wv i:nth-child(2) { animation-delay: .12s; } .mic.wait .wv i:nth-child(3) { animation-delay: .24s; }
    .mic.wait .wv i:nth-child(4) { animation-delay: .36s; } .mic.wait .wv i:nth-child(5) { animation-delay: .48s; }
    @keyframes wait { 0%, 100% { transform: scaleY(.22); opacity: .45; } 50% { transform: scaleY(.6); opacity: 1; } }
    .mic .num { font-weight: 600; font-size: 13.5px; min-width: 1ch; }
    .lst { position: relative; }
    .lst .cnt { position: absolute; top: -3px; right: -3px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px; display: grid; place-items: center;
      font: 650 10.5px/1 -apple-system, system-ui, sans-serif; font-variant-numeric: tabular-nums; color: #fff; background: rgb(196, 43, 28); box-shadow: 0 0 0 1.5px rgba(var(--paper), .9); }
    /* The ayah it is listening for, until it is heard: there, but not yet sure. */
    .mic .num.soon { opacity: .45; animation: soon 1.4s ease-in-out infinite; }
    @keyframes soon { 0%, 100% { opacity: .3; } 50% { opacity: .62; } }
    .step { display: inline-flex; align-items: center; height: 36px; border-radius: 999px; padding: 0 3px; background: rgba(var(--ink), .06); }
    .step button { width: 30px; height: 30px; font-size: 18px; line-height: 1; border-radius: 50%; }
    .step button:hover { background: rgba(var(--ink), .09); }
    .step span { min-width: 60px; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; }
    .bubble { display: flex; align-items: center; gap: 8px; padding: 7px 7px 7px 18px; border-radius: 22px; max-width: 560px; font-size: 13.5px; }
    .bubble .grow { flex: 1; min-width: 0; padding: 4px 6px 4px 0; color: rgba(var(--ink), .7); }
    .bubble strong { font-weight: 600; color: rgb(var(--ink)); }
    .tb { flex: none; height: 32px; padding: 0 14px; border-radius: 999px; white-space: nowrap; font-weight: 600; font-size: 13px; background: rgba(var(--ink), .06); }
    .tb:hover { background: rgba(255, 255, 255, calc(var(--pane) * .8)); }
    .tb.red { color: rgb(var(--red)); }
    .bubble .ib { width: 30px; height: 30px; }
    .bubble .ib svg { width: 15px; height: 15px; }
    .mini { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 14px 0 10px; font-weight: 600; font-size: 13px; font-variant-numeric: tabular-nums; }
    .mini svg { width: 22px; height: 22px; }
    .num { font-variant-numeric: tabular-nums; }
    :focus-visible { outline: 2px solid rgb(var(--ink)); outline-offset: 2px; }
    @media (max-width: 640px) { .info { padding-left: 10px; } .sub { display: none; } .pills { display: none; } .szn { display: inline-block; } }

    /* Motion. New things (.enter) settle in, a closed message (.leave) sinks away, and
       everything that stays simply changes in place. */
    .dock.enter, .mini.enter { animation: pop .3s cubic-bezier(.3, 1.25, .4, 1) backwards; }
    .bubble.enter { animation: rise .26s cubic-bezier(.2, .8, .2, 1) backwards; }
    .bubble.leave { animation: sink .17s ease-in forwards; pointer-events: none; }
    /* Hiding the bar: it folds down into the small button, which fades in as it arrives;
       showing it again grows the bar back out of the button. */
    /* While its size is animating the bar keeps everything at full size and clips it,
       instead of squeezing the buttons. */
    .dock.sizing > * { flex-shrink: 0; }
    .dock.leave, .dock.grow { justify-content: center; }
    .dock.leave { position: absolute; left: 50%; bottom: 0; translate: -50% 0; overflow: clip; pointer-events: none; }
    .dock.leave > * { flex-shrink: 0; opacity: 0; transition: opacity .16s ease; }
    .mini.enter.morph { animation: appear .26s ease-out .26s backwards; }
    .mini.leave, .mini.enter.morph.leave { position: absolute; left: 50%; bottom: 0; translate: -50% 0; pointer-events: none; animation: vanish .22s ease-out forwards; }
    .dock.enter.grow { animation: none; }
    .dock.grow > * { animation: appear .3s ease-out .2s backwards; }
    /* Mid-change the glass is plain softened glass; the refraction map is fitted again
       once it has its final size. */
    .glass.leave, .glass.grow { -webkit-backdrop-filter: blur(4px) !important; backdrop-filter: blur(4px) !important; }
    @keyframes appear { from { opacity: 0; } }
    @keyframes vanish { to { opacity: 0; transform: scale(.96); } }
    .dock > .enter, .bubble > .enter, .sizer > .enter { animation: fade .24s ease-out backwards; }
    .pill.enter { animation: dot .3s cubic-bezier(.3, 1.4, .4, 1) backwards; }
    @keyframes pop { from { opacity: 0; transform: translateY(8px) scale(.94); } }
    @keyframes rise { from { opacity: 0; transform: translateY(10px) scale(.97); } }
    @keyframes sink { to { opacity: 0; transform: translateY(8px) scale(.97); } }
    @keyframes fade { from { opacity: 0; transform: scale(.9); } }
    @keyframes dot { from { opacity: 0; transform: scale(0); } }
    @media (prefers-reduced-motion: reduce) { *, *::after { animation: none !important; transition: none !important; } }
    /* If the system is set to reduce transparency, the glass is made nearly solid. */
    @media (prefers-reduced-transparency: reduce) { .wrap { --frost: .94; } }
  `;

  // The logo ring, split into one segment per ayah and filled as you go. With no sprint
  // it's a single arc showing how far along the goal you are.
  function ringSvg(parts, done, fraction) {
    const r = 8;
    const c = 2 * Math.PI * r;
    const base = `fill="none" stroke-width="2.6" stroke-linecap="round" cx="12" cy="12" r="${r}" transform="rotate(-90 12 12)"`;
    if (parts > 1 && parts <= 12) {
      const gap = 3.4;
      const seg = c / parts - gap;
      let out = "";
      for (let i = 0; i < parts; i++) {
        const color = i < done ? "rgb(var(--green))" : "rgba(var(--ink), .22)";
        out += `<circle ${base} stroke="${color}" stroke-dasharray="${seg.toFixed(2)} ${(c - seg).toFixed(2)}" stroke-dashoffset="${(-(i * (seg + gap) + gap / 2)).toFixed(2)}"/>`;
      }
      return `<svg viewBox="0 0 24 24" aria-hidden="true">${out}</svg>`;
    }
    const f = Math.max(0, Math.min(1, fraction));
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle ${base} stroke="rgba(var(--ink), .22)"/>${
      f > 0 ? `<circle ${base} stroke="rgb(var(--green))" stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}"/>` : ""
    }</svg>`;
  }

  const rangeText = (from, to) => (from === to ? `${from}` : `${from}–${to}`);

  function bubbleHtml(now) {
    const { sprint, last, sessionEnd, breakUntil } = S;
    const close = (act) => `<button class="ib" data-act="${act}" aria-label="Dismiss">${ICON.x}</button>`;
    if (ui.error) return `<div class="bubble glass" data-k="b-error"><span class="grow"><strong>${esc(ui.error)}</strong></span>${close("clearError")}</div>`;
    if (sprint && ui.confirmQuit) {
      return `<div class="bubble glass" data-k="b-quit"><span class="grow"><strong>End session?</strong> Your streak resets and sites stay blocked for ${Math.round(S.cooldownMinutes) || 15} minutes.</span><button class="tb" data-act="quitNo">Keep going</button><button class="tb red" data-act="quitYes">End session</button></div>`;
    }
    if (!sprint && ui.pick) {
      const r = pickRange();
      const hint =
        ui.pick === "know"
          ? ui.hover
            ? `<strong>${esc(surah(ui.hover.chapter))} 1–${ui.hover.ayah}</strong> memorized`
            : "Click the last ayah you know"
          : r
            ? `<strong>Ayah${r.from === r.to ? "" : "s"} ${rangeText(r.from, r.to)}</strong>, ${plural(r.to - r.from + 1, "ayah")}`
            : "Click the ayah you want to reach";
      return `<div class="bubble glass" data-k="b-pick"><span class="grow">${hint}</span><button class="tb ${ui.pick === "sprint" ? "sel" : ""}" data-act="pickSprint">Session to here</button><button class="tb ${ui.pick === "know" ? "sel" : ""}" data-act="pickKnow">I know up to here</button>${close("pickOff")}</div>`;
    }
    if (sprint || !last) return "";
    if (last.kind === "gaveUp") {
      const wait = sessionEnd > now ? ` Sites unblock in <strong class="num" data-tick>${clock(sessionEnd - now)}</strong>.` : "";
      const kept = last.done - last.from + 1;
      return `<div class="bubble glass" data-k="b-last"><span class="grow"><strong>Session ended.</strong>${kept > 0 ? ` ${plural(kept, "ayah")} kept.` : ""}${last.reset ? " Streak reset." : ""}${wait}</span>${close("dismiss")}</div>`;
    }
    const n = last.to - last.from + 1;
    const head = last.kind === "goalDone" ? `${esc(surah(last.chapter))} goal complete.` : `${plural(n, "ayah")} memorized.`;
    const brk = breakUntil > now ? ` Sites are open for <span class="num" data-tick>${clock(breakUntil - now)}</span>.` : " Sites are open.";
    const undo = last.undo ? `<button class="tb" data-act="undoLast" title="Unmark ayah ${last.to} and reopen the session">Undo</button>` : "";
    return `<div class="bubble glass" data-k="b-last"><span class="grow"><strong>${head}</strong>${brk}</span>${undo}${close("dismiss")}</div>`;
  }

  function pillsHtml(sp, b) {
    const n = sp.to - sp.from + 1;
    if (n > 24) return "";
    let html = "";
    for (let a = sp.from; a <= sp.to; a++) {
      const cls = ["pill", a <= sp.done ? "done" : a === b.next ? "next" : "", a >= b.from && a <= b.to ? "in" : "", a === b.from ? "first" : "", a === b.to ? "last" : ""]
        .filter(Boolean)
        .join(" ");
      const tip = a === b.next ? `Ayah ${a}${b.from === b.to ? "" : ": click to practise it alone"}` : `Practise ayahs ${rangeText(Math.min(a, b.next), Math.max(a, b.next))} together`;
      html += `<button class="${cls}" data-act="stretch" data-ayah="${a}" title="${tip}" aria-label="${tip}"><i></i></button>`;
    }
    return `<span class="pills${n > 10 ? " tight" : ""}" role="group" aria-label="Ayahs to practise together">${html}</span>`;
  }

  // One dot per ayah of the session (its size is set in the panel).
  function sizerHtml(sp, b) {
    const n = sp.to - sp.from + 1;
    return `<span class="sizer">${pillsHtml(sp, b)}<span class="szn${n > 24 ? " show" : ""}" data-fx title="${plural(n, "ayah")} in this session">${n}</span></span>`;
  }

  function dockHtml() {
    const { sprint, plan } = S;
    const info = (title, sub) =>
      `<button class="info" data-act="collapse" title="Hide"><span class="title" data-fx>${title}</span><span class="sub" data-fx>${sub}</span></button>`;
    // The one eye: hides what isn't memorized yet, in a session or not.
    const eye = (tip) =>
      `<button class="ib ${ui.test ? "on" : ""}" data-act="test" title="${ui.test ? "Show the ayahs" : tip}" aria-label="${ui.test ? "Show the ayahs" : tip}" aria-pressed="${ui.test}">${ui.test ? ICON.eyeOff : ICON.eye}</button>`;

    if (sprint) {
      const n = sprint.to - sprint.from + 1;
      const done = sprint.done - sprint.from + 1;
      const b = bubble();
      const key = `${sprint.chapter}:${b.next}`;
      const onPage = !!document.querySelector(`[data-verse-key="${key}"], [data-word-location^="${key}:"]`);
      const markTip = b.to > b.next ? `Mark ayahs ${b.next}–${b.to} memorized` : `Mark ayah ${b.next} memorized`;
      const testTip = "Hide the ayahs and recite from memory. Recited words come back";
      return `${info(`Ayah${b.from === b.to ? "" : "s"} ${rangeText(b.from, b.to)}`, `${done} of ${n} done`)}
        ${sizerHtml(sprint, b)}
        ${onPage ? `<button class="pb" data-act="mark" title="${markTip}">${ICON.check} Memorized</button>${eye(testTip)}` : `<button class="pb" data-act="goto">Go to ayah ${b.next}</button>`}
        ${reciteButton()}${listButton()}
        ${done > 0 ? `<button class="ib" data-act="undo" title="Undo ayah ${sprint.done}" aria-label="Undo ayah ${sprint.done}">${ICON.undo}</button>` : ""}
        <button class="ib" data-act="quit" title="End session" aria-label="End session">${ICON.x}</button>`;
    }

    const hideTip = "Hide the ayahs and recite from memory. Recited words come back";
    if (plan) {
      const left = plan.goal - plan.memorized;
      const head = info(esc(surah(plan.chapter)), `${plan.memorized} of ${plan.goal}`);
      if (left <= 0) return `${head}${eye(hideTip)}${reciteButton()}${listButton()}`;
      const count = Math.min(Math.max(1, ui.count), left);
      const range = count === 1 ? `ayah ${plan.memorized + 1}` : `ayahs ${plan.memorized + 1}–${plan.memorized + count}`;
      return `${head}
        <button class="pb" data-act="start" title="Begin a Khalwa session: ${range}">Begin</button>
        ${eye(hideTip)}${reciteButton()}${listButton()}`;
    }

    return `${info("Khalwa", "Pick an ayah to start")}<button class="pb" data-act="pickSprint">Pick ayah</button>${eye(hideTip)}${reciteButton()}`;
  }

  // Real refraction for every piece of glass in the bar (see glass.js). The filters live
  // in one hidden <svg> that is put back after each render.
  const glassSheet = globalThis.HFGlass ? HFGlass.sheet(root) : null;
  const BAR_LENS = {
    post: "saturate(105%)",
    soft: 4.5,
    magnify: 0.02,
    bezel: (d) => Math.min(30, d * 0.34),
    strength: (d) => Math.min(28, d * 0.3) * 1.9,
  };
  function fitGlass(skip) {
    if (!glassSheet) return;
    glassSheet.place();
    root.querySelectorAll(".glass").forEach((el) => el !== skip && glassSheet.lens(el, BAR_LENS));
  }
  let fitQueued = false;
  addEventListener("resize", () => {
    if (fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => {
      fitQueued = false;
      if (!root.querySelector(".sizing")) fitGlass();
    });
  });

  // The bar is redrawn into the same elements each time (motion.js), so what stays on
  // screen changes in place, new pieces settle in, and a closed message sinks away.
  let wrapEl = null;
  let drawn = "";
  function renderDock() {
    if (!S) return;
    if (!host.isConnected) document.documentElement.appendChild(host);
    if (!wrapEl) {
      root.innerHTML = `<style>${DOCK_CSS}</style><div class="wrap"></div>`;
      wrapEl = root.querySelector(".wrap");
      // The bar can be moved, and stays where it was put (drag.js).
      if (globalThis.HFDrag) HFDrag.make(wrapEl, "bar");
    }
    wrapEl.className = `wrap${theme.dark ? " dark" : ""}`;
    const now = Date.now();
    let html;
    if (ui.collapsed) {
      const sp = S.sprint;
      const pl = S.plan;
      const n = sp ? sp.to - sp.from + 1 : 0;
      const done = sp ? sp.done - sp.from + 1 : 0;
      const ring = sp ? ringSvg(n, done, done / n) : ringSvg(0, 0, pl ? pl.memorized / pl.goal : 0);
      const label = sp ? `${done}/${n}` : pl ? `${pl.memorized}/${pl.goal}` : "";
      html = `<button class="mini glass" data-k="mini" data-act="collapse" title="Show Khalwa" aria-label="Show Khalwa">${ring}<span data-fx>${label}</span></button>`;
    } else {
      html = `${bubbleHtml(now)}<div class="dock glass" data-k="dock" role="region" aria-label="Khalwa">${dockHtml()}</div>`;
    }
    if (html === drawn) return;
    drawn = html;
    if (!globalThis.HFMotion) {
      wrapEl.innerHTML = html;
      fitGlass();
      return;
    }
    const live = () => wrapEl.querySelector(".dock:not(.leave)");
    const liveMini = () => wrapEl.querySelector(".mini:not(.leave)");
    const dock = live();
    const mini = liveMini();
    const was = dock || mini;
    const from = was ? { w: was.offsetWidth, h: was.offsetHeight } : null;
    const before = dock ? dock.offsetWidth : 0;
    const hasBubble = html.includes('class="bubble');
    // A message that is closed sinks away; one that is replaced just makes room.
    if (hasBubble) wrapEl.querySelectorAll(".bubble.leave").forEach((n) => n.remove());
    wrapEl.querySelectorAll(".dock.leave, .mini.leave").forEach((n) => n.remove());
    const FOLD = 440; // hiding
    const GROW = 480; // showing again
    const ease = "cubic-bezier(0.32, 0.72, 0, 1)";
    HFMotion.sync(wrapEl, html, {
      exit: (el) =>
        el.classList.contains("bubble") && !hasBubble ? 170 : el === dock && ui.collapsed ? FOLD + 20 : el === mini && !ui.collapsed ? 240 : 0,
    });
    const nowDock = live();
    const nowMini = liveMini();
    if (dock && !mini && nowMini && dock.classList.contains("leave")) {
      // Hidden: the bar shrinks to the size of the small button and hands over to it.
      if (dock.hfWiden) dock.hfWiden.cancel();
      fitGlass(dock);
      nowMini.classList.add("morph");
      dock.animate(
        [
          { width: `${from.w}px`, height: `${from.h}px`, opacity: 1 },
          { opacity: 1, offset: 0.6 },
          { width: `${nowMini.offsetWidth}px`, height: `${nowMini.offsetHeight}px`, opacity: 0 },
        ],
        { duration: FOLD, easing: ease, fill: "forwards" }
      );
      return;
    }
    if (mini && !dock && nowDock && !HFMotion.still()) {
      // Shown again: the bar grows out of the small button, which melts into it.
      nowDock.classList.add("grow", "sizing");
      const grow = nowDock.animate(
        [
          { width: `${from.w}px`, height: `${from.h}px` },
          { width: `${nowDock.offsetWidth}px`, height: `${nowDock.offsetHeight}px` },
        ],
        { duration: GROW, easing: ease }
      );
      // "enter" goes too: left on, the bar's pop-in would play again as "grow" comes off.
      const settle = () => {
        nowDock.classList.remove("grow", "sizing", "enter");
        fitGlass();
      };
      grow.onfinish = settle;
      grow.oncancel = settle;
      nowDock.hfWiden = grow;
      return;
    }
    if (!dock || nowDock !== dock) {
      fitGlass();
      return;
    }
    // The bar slides to its new width. Its glass keeps whichever refraction map is
    // wider until it gets there, so the blur never falls short of the edge.
    if (dock.hfWiden) dock.hfWiden.cancel();
    const shrinking = dock.offsetWidth < before - 1;
    fitGlass(shrinking ? dock : null);
    const slide = HFMotion.widen(dock, before);
    if (shrinking) {
      if (slide) slide.finished.then(() => fitGlass(), () => {});
      else fitGlass();
    }
  }

  // Pointing at the microphone is about to be a click on it: have the listener ready.
  root.addEventListener("pointerover", (e) => {
    if (recite && !recite.state.on && e.target.closest && e.target.closest('[data-act="recite"]')) recite.warm();
  });

  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const { sprint, plan } = S;
    if (act === "collapse") {
      ui.collapsed = !ui.collapsed;
      try {
        sessionStorage.setItem("hf-collapsed", ui.collapsed ? "1" : "0");
      } catch {}
    } else if (act === "inc" || act === "dec") {
      const left = plan ? plan.goal - plan.memorized : 1;
      ui.count = Math.min(left, Math.max(1, Math.min(ui.count, left) + (act === "inc" ? 1 : -1)));
      // Remembered, so the next sprint starts at the size you chose.
      try {
        HFAlive.set({ sprintSize: ui.count }).catch(() => {});
      } catch {}
    } else if ((act === "more" || act === "less") && sprint) send({ type: "resizeSprint", to: sprint.to + (act === "more" ? 1 : -1) });
    else if (act === "start") send({ type: "startSprint", count: Math.min(ui.count, plan.goal - plan.memorized) });
    else if (act === "mark" && sprint) markNext(sprint.done + 1, bubble().to);
    else if (act === "undo" || act === "undoLast") {
      ui.peek = false;
      send({ type: "unmark" });
    } else if (act === "stretch" && sprint) stretchBubble(Number(btn.dataset.ayah));
    else if (act === "goto" && sprint) location.href = `https://quran.com/${sprint.chapter}?startingVerse=${sprint.done + 1}`;
    else if (act === "test") {
      setHide(!ui.test);
      ui.confirmQuit = false;
    } else if (act === "quit") {
      // With the cool-down off, ending a session just ends it. With it on, it costs
      // something, so it asks first.
      if (S.cooldown) ui.confirmQuit = !ui.confirmQuit;
      else send({ type: "giveUp" });
    }
    else if (act === "quitNo") ui.confirmQuit = false;
    else if (act === "quitYes") {
      ui.confirmQuit = false;
      send({ type: "giveUp" });
    } else if (act === "pickSprint") ui.pick = "sprint";
    else if (act === "pickKnow") ui.pick = "know";
    else if (act === "pickOff") {
      ui.pick = null;
      ui.hover = null;
    } else if (act === "dismiss") send({ type: "dismissLast" });
    else if (act === "clearError") ui.error = "";
    else if (act === "recite" && recite) recite.toggle(pagePlace);
    else if (act === "marks" && recite) {
      if (recite.listOpen()) recite.closeList();
      else {
        const chapter = pageSurah();
        recite.openList({ surah: chapter, name: surah(chapter), onClear: (c) => send({ type: "clearMarks", surah: c }) });
      }
    }
    renderDock();
    paint();
  });

  // ---------- Wiring ----------

  let warmed = false;
  async function load() {
    if (!HFAlive.ok()) return;
    try {
      S = await chrome.storage.local.get(KEYS);
    } catch {
      return; // the extension went away meanwhile
    }
    syncTheme();
    ui.count = Math.max(1, Number(S.sprintSize) || 3);
    // The bubble survives the sprint being made longer or shorter, so the key leaves out its end.
    const spanKey = S.sprint ? `${S.sprint.chapter}:${S.sprint.from}` : "";
    if (spanKey !== ui.spanKey) ui.span = null;
    ui.spanKey = spanKey;
    if (S.sprint) {
      ui.pick = null;
      ui.hover = null;
    } else {
      ui.confirmQuit = false;
    }
    if (recite) {
      recite.configure({ show: S.feedback !== false, style: S.feedbackStyle, set: S.feedbackSet });
      recite.restore(S.feedback === false ? {} : S.marks);
      // In a session, or with the text hidden, the microphone is likely next: have the listener ready.
      if ((S.sprint || ui.test) && !warmed) {
        warmed = true;
        recite.warm();
      }
    }
    renderDock();
    paint();
  }

  chrome.storage.onChanged.addListener((_c, area) => {
    if (area === "local") load();
  });
  // Left behind by a reload or an update of the extension: the bar says what to do.
  HFAlive.onGone(() => {
    ui.error = UPDATED;
    renderDock();
  });

  // quran.com only keeps the part of the surah near the screen in the page, so
  // repaint as it adds and removes ayahs while you scroll.
  let queued = false;
  function repaintSoon() {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      paint();
      if (S && S.sprint && !ui.collapsed) {
        const key = `${S.sprint.chapter}:${S.sprint.done + 1}`;
        const onPage = String(!!document.querySelector(`[data-verse-key="${key}"], [data-word-location^="${key}:"]`));
        if (onPage !== host.dataset.onPage) {
          host.dataset.onPage = onPage;
          renderDock();
        }
      }
    }, 120);
  }
  new MutationObserver(repaintSoon).observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("resize", repaintSoon);
  if (document.fonts) document.fonts.addEventListener("loadingdone", repaintSoon);
  new MutationObserver(repaintSoon).observe(document.documentElement, { attributes: true, subtree: false, attributeFilter: ["data-theme", "class"] });
  if (document.body) new MutationObserver(repaintSoon).observe(document.body, { attributes: true, attributeFilter: ["data-theme", "class"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", repaintSoon);

  // Reciting: redraw the bar when what it says changes (not at every word).
  if (recite) {
    let said = "";
    recite.onChange(() => {
      const r = recite.state;
      if (r.error) {
        ui.error = r.error;
        r.error = "";
      }
      const key = `${r.on}|${r.stage}|${r.place ? `${r.place.surah}:${r.place.ayah}` : ""}|${mb(r.done)}|${r.getting ? r.getting.phase : ""}|${ui.error}|${recite.listOpen()}`;
      if (key === said || !S) return;
      said = key;
      renderDock();
    });

    // The bars on the microphone button rise with the voice: each to its own height.
    const SHAPE = [0.55, 0.85, 1, 0.7, 0.45];
    let beat = 0;
    recite.onLevel((level) => {
      const bars = root.querySelectorAll(".mic.on:not(.wait) .wv i");
      if (!bars.length) return;
      beat++;
      bars.forEach((bar, i) => {
        const wobble = 0.72 + 0.28 * Math.sin(beat * 1.9 + i * 2.4);
        bar.style.setProperty("--h", Math.max(0.22, Math.min(1, level * SHAPE[i] * wobble * 1.5)).toFixed(2));
      });
    });

    // An ayah the engine read with nothing to mark, recited while it was hidden and not
    // opened for a look, counts as memorized: in a session it is the session's next ayah,
    // otherwise the next ayah after what is memorized in the goal's surah.
    recite.onJudged(({ surah: chapter, ayah, clean, mark }) => {
      if (!S) return;
      // What was heard differently is kept (for the list, the panel and the next visit),
      // until the ayah is recited with nothing to mark.
      if (S.feedback !== false && (!clean || (S.marks[chapter] && S.marks[chapter][ayah]))) {
        HFAlive.send({ type: "saveMark", surah: chapter, ayah, mark: clean ? null : mark }).catch(() => {});
      }
      if (!clean || !ui.test) return;
      const sp = S.sprint;
      if (sp) {
        if (chapter === sp.chapter && ayah === sp.done + 1 && !ui.looked.has(`${chapter}:${ayah}`)) {
          sp.done = ayah; // so the ayah after it, read in the same breath, counts too
          send({ type: "markAyah", ayah });
        }
        return;
      }
      const pl = S.plan;
      if (pl && chapter === pl.chapter && ayah === pl.memorized + 1 && !ui.looked.has(`${chapter}:${ayah}`)) {
        pl.memorized = ayah;
        send({ type: "setMemorized", chapter, ayah });
      }
    });
  }

  // Keep countdowns moving.
  setInterval(() => {
    if (!S) return;
    const now = Date.now();
    if ((S.sessionEnd > now || S.breakUntil > now) && root.querySelector("[data-tick]")) renderDock();
  }, 1000);

  load().then(() => recite && recite.resume(pagePlace));
})();

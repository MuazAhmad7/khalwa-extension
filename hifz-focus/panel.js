// The toolbar button on a website. Chrome's popup is a square window Chrome draws
// itself, with a solid background, so on any site the button opens the same screens
// (ui.js) as pieces of liquid glass floating over the page instead, like Control
// Center: each piece is clear at the rim, bending the Quran text behind it, and
// softened in the middle.
//
// From Apple's notes on Liquid Glass:
//  - glass with text on it has to stay readable: here the middle of each piece is
//    softened and lightly tinted with the page's own color (panel.css);
//  - glass appears by its light bending coming in, not by fading, and a menu pops
//    open from the button that was pressed (top right, under the toolbar button);
//  - a pressed control flexes and lights up from the point that was touched;
//  - glass doesn't go on glass.
(() => {
  if (window.top !== window || globalThis.__hifzFocusPanel) return;
  globalThis.__hifzFocusPanel = true;
  const onQuran = /(^|\.)quran\.com$/i.test(location.hostname);
  const ask = (msg) => HFAlive.send(msg).catch(() => null);
  const REOPEN_KEY = "hf-panel-reopen";
  const PIECES = ".view > .tile, .view > .p-body > .card, .view > .p-body > .confirm, .view > .p-body > .note, .view > .p-body > .foot, .view > .p-body > .links > .tx";
  // The glass is clear: the page shows through it, bent at the rim, and only softened in
  // the middle, where the text sits (--soft). Big pieces get a wider, stronger rim than
  // small ones, as thicker glass would; panel.css can scale it with --bend.
  let LENS = null;
  function lensFor() {
    const css = getComputedStyle(panel);
    const num = (name, fallback) => {
      const v = parseFloat(css.getPropertyValue(name));
      return Number.isFinite(v) ? v : fallback;
    };
    const bend = num("--bend", 1);
    const soft = num("--soft", 0);
    const magnify = num("--magnify", 0);
    if (!LENS || LENS.bend !== bend || LENS.soft !== soft || LENS.magnify !== magnify) {
      LENS = {
        bend,
        soft,
        magnify,
        post: "blur(calc(var(--m, 1) * var(--blur, 0px))) saturate(calc(1 + var(--m, 1) * var(--sat, 0)))",
        keep: true, // words that end just under a piece's edge stay there to see
        clear: 0.35, // soft and tinted nearly to the edge: a pane all the way out
        bezel: (d) => Math.min(48, d * 0.42),
        strength: (d) => Math.min(28, d * 0.3) * bend,
      };
    }
    return LENS;
  }
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Away from quran.com the panel takes its light or dark from the page under it (what
  // is painted behind where it opens), not from quran.com's theme.
  function pageTheme() {
    const solid = (c) => {
      const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?/.exec(c || "");
      if (!m) return null;
      const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
      return a > 0.5 ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    };
    let bg = null;
    let el = document.elementsFromPoint(Math.max(0, innerWidth - 190), 70).find((e) => e !== host) || document.body;
    for (; el && !bg; el = el.parentElement) bg = solid(getComputedStyle(el).backgroundColor);
    if (!bg) {
      const scheme = getComputedStyle(document.documentElement).colorScheme || "";
      bg = /dark/.test(scheme) && matchMedia("(prefers-color-scheme: dark)").matches ? [18, 18, 18] : [255, 255, 255];
    }
    const dark = (0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2]) / 255 < 0.45;
    return { dark, paper: dark ? [24, 23, 22] : [255, 255, 255], ink: dark ? [255, 255, 255] : [31, 26, 20] };
  }

  let host = null;
  let panel = null;
  let app = null;
  let glass = null;
  let ctl = null;
  let building = null;
  let isOpen = false;
  let drawn = null;
  const firstDraw = new Promise((resolve) => (drawn = resolve));

  async function build() {
    const url = (f) => HFAlive.url(f);
    const [base, own, shared, ui] = await Promise.all([
      fetch(url("style.css")).then((r) => r.text()),
      fetch(url("panel.css")).then((r) => r.text()),
      import(url("shared.js")),
      import(url("ui.js")),
    ]);
    host = document.createElement("div");
    host.id = "hifz-focus-panel";
    const root = host.attachShadow({ mode: "open" });
    // style.css is written for pages of their own; here its page-wide rules belong to the panel.
    const css = `:host { all: initial; }\n${base.replace(/:root/g, ".hf-ui")}\n${own}`;
    root.innerHTML = `<style>${css}</style><div class="hf-ui popup panel" role="dialog" aria-label="Khalwa" tabindex="-1" hidden><div class="app"></div></div>`;
    panel = root.querySelector(".panel");
    panel.classList.toggle("away", !onQuran);
    app = root.querySelector(".app");
    glass = globalThis.HFGlass ? HFGlass.sheet(root) : null;
    document.documentElement.appendChild(host);
    // Left behind by a reload of the extension, its buttons would do nothing: it goes.
    HFAlive.onGone(() => host.remove());

    // The panel can be moved, and stays where it was put (drag.js). The ayah lines keep their own drag.
    if (globalThis.HFDrag) HFDrag.make(panel, "panel", { skip: ".ticks, .line, .rows .seg" });
    panel.addEventListener("pointermove", light);
    app.addEventListener("pointerdown", press);

    ctl = ui.mount(app, {
      glass,
      theme: (t) => shared.applyTheme(onQuran ? t : pageTheme(), panel),
      quranOpen: async () => onQuran || !!((await ask({ type: "quranOpen" })) || {}).open,
      openLabel: (sp) => (onQuran || here(sp.chapter, sp.done + 1) ? `Go to ayah ${sp.done + 1}` : "Open on quran.com"),
      open(sp) {
        close();
        if (onQuran || here(sp.chapter, sp.done + 1)) go(sp.chapter, sp.done + 1);
        else ask({ type: "openQuran", chapter: sp.chapter, ayah: sp.done + 1 });
      },
      options() {
        HFAlive.send({ type: "openOptions" }).catch(() => {});
        close();
      },
      // The surah list is open: the panel is wide enough for it to stand beside the rest.
      wide(on) {
        panel.classList.toggle("wide", !!on);
      },
      // To an ayah (the surah list). On quran.com the page goes there and, when that takes
      // a new page, the panel opens again on it; elsewhere quran.com is opened there.
      goTo(chapter, ayah) {
        if (!onQuran && !here(chapter, ayah)) return void ask({ type: "openQuran", chapter, ayah, go: true });
        if (!onQuran) return void go(chapter, ayah);
        const key = `${chapter}:${ayah}`;
        if (!document.querySelector(`[data-verse-key="${key}"], [data-word-location^="${key}:"]`)) {
          try {
            sessionStorage.setItem(REOPEN_KEY, String(Date.now()));
          } catch {}
        }
        go(chapter, ayah);
      },
      rendered() {
        fit();
        drawn();
      },
    });
  }

  // "Go to ayah": scroll to it if it's on this page, otherwise open it.
  // The ayah is on this page (on another site: among the words adapt.js marked).
  const here = (chapter, ayah) => !!document.querySelector(`[data-word-location^="${chapter}:${ayah}:"]`);
  function go(chapter, ayah) {
    const key = `${chapter}:${ayah}`;
    const el = document.querySelector(`[data-verse-key="${key}"], [data-word-location^="${key}:"]`);
    if (el) el.scrollIntoView({ block: "center", behavior: still() ? "auto" : "smooth" });
    else location.href = `https://quran.com/${chapter}?startingVerse=${ayah}`;
  }

  // ---------- Glass ----------

  const pieces = () => (app ? [...app.querySelectorAll(PIECES)].filter((el) => !el.classList.contains("leave")) : []);

  const sized = new ResizeObserver((entries) => {
    if (!isOpen) return;
    for (const e of entries) if (e.target.isConnected) glass.lens(e.target, lensFor());
  });

  // Fit the refraction to every piece, and bring in any piece that is new to an open panel.
  function fit() {
    if (!glass || !isOpen || panel.hidden) return;
    glass.place();
    const fresh = [];
    const lens = lensFor();
    for (const el of pieces()) {
      glass.lens(el, lens);
      if (!el.hfSeen) {
        el.hfSeen = true;
        sized.observe(el);
      }
      if (!el.hfShown) fresh.push(el);
    }
    if (fresh.length) materialize(fresh, true);
  }

  // Pieces come in (or go) one after another, top first: their blur, tint, rim light,
  // shadow and the bending at their edges all grow from nothing.
  let generation = 0;
  function materialize(list, show, done) {
    const gen = ++generation;
    const dur = show ? 520 : 190;
    const gap = show ? 45 : 0;
    const t0 = performance.now();
    for (const el of list) {
      el.hfShown = show;
      el.hfGen = gen;
    }
    const frame = (now) => {
      let busy = false;
      list.forEach((el, i) => {
        if (el.hfGen !== gen) return; // something newer took this piece over
        const t = still() ? 1 : Math.min(1, Math.max(0, (now - t0 - i * gap) / dur));
        if (t < 1) busy = true;
        const m = show ? 1 - Math.pow(1 - t, 3) : 1 - t * t * t;
        el.style.setProperty("--m", m.toFixed(3));
        if (glass) glass.bend(el, m);
      });
      if (busy) requestAnimationFrame(frame);
      else if (done) done();
    };
    frame(t0);
  }

  // The light on the rims follows the pointer across the panel.
  function light(e) {
    if (still()) return;
    for (const el of pieces()) {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--lx", `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
      el.style.setProperty("--ly", `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
    }
  }

  // A pressed button lights up from where it was touched.
  function press(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled || still()) return;
    const r = b.getBoundingClientRect();
    const at = { "--px": `${e.clientX - r.left}px`, "--py": `${e.clientY - r.top}px` };
    try {
      b.animate(
        [
          { ...at, opacity: 0 },
          { ...at, opacity: 1, offset: 0.15 },
          { ...at, opacity: 0 },
        ],
        { duration: 700, easing: "ease-out", pseudoElement: "::before" }
      );
    } catch {}
  }

  // ---------- Opening and closing ----------

  async function open() {
    if (isOpen) return;
    isOpen = true;
    if (!building) building = build();
    await building;
    await firstDraw;
    if (!isOpen) return;
    ctl.reset(); // a fresh main screen, as a newly opened popup would show
    for (const el of pieces()) {
      el.hfShown = false;
      el.style.setProperty("--m", "0");
    }
    panel.hidden = false;
    panel.scrollTop = 0;
    ctl.render(); // now that it's laid out: fit the glass, bring every piece in, fill the goal line
    if (!still()) {
      app.animate([{ transform: "translate(8px, -12px) scale(0.93)" }, { transform: "none" }], {
        duration: 560,
        easing: "cubic-bezier(0.2, 1.15, 0.3, 1)",
      });
    }
    panel.focus({ preventScroll: true });
  }

  function close() {
    if (!isOpen || !panel) {
      isOpen = false;
      return;
    }
    isOpen = false;
    if (panel.contains(panel.getRootNode().activeElement)) panel.getRootNode().activeElement.blur();
    if (!still()) {
      app.animate([{ transform: "none" }, { transform: "translate(4px, -6px) scale(0.97)" }], {
        duration: 190,
        easing: "ease-in",
        fill: "forwards",
      }).finished.then((a) => a.cancel(), () => {});
    }
    materialize(pieces(), false, () => {
      if (!isOpen) panel.hidden = true;
    });
  }

  // After the surah list took the page to another surah, the panel comes back on the new page.
  try {
    const at = Number(sessionStorage.getItem(REOPEN_KEY));
    sessionStorage.removeItem(REOPEN_KEY);
    if (at && Date.now() - at < 20000) setTimeout(open, 600);
  } catch {}

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg || msg.type !== "hf-panel") return false;
    if (isOpen) close();
    else open();
    reply({ ok: true });
    return false;
  });

  // It closes like a popup: a click anywhere else, or Escape.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (isOpen && host && !e.composedPath().includes(host)) close();
    },
    true
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (isOpen && e.key === "Escape") close();
    },
    true
  );
  addEventListener("resize", () => {
    if (isOpen) fit();
  });
})();

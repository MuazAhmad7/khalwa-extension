// Lets a floating piece be moved: press on it anywhere that isn't a field and drag. Where it
// was left is remembered for that kind of piece (in the browser's storage, so every tab
// agrees), it is kept inside the window, and a double click puts it back where it belongs.
// While it is being dragged the piece swells a little, and springs back when let go, the
// way a button does under the pointer.
// A plain script for content scripts (globalThis.HFDrag). The piece is moved with the
// `translate` property, so whatever `transform` it has for its own motion is left alone.
(function (scope) {
  if (scope.HFDrag) return;
  const KEY = "places";
  const SLOP = 5; // px the pointer must travel before a press becomes a drag (a click stays a click)
  const EDGE = 8; // px kept between a moved piece and the window's edge
  const FIELDS = "input, select, textarea, [contenteditable], [data-nodrag]";
  const SPRING = "cubic-bezier(.3, 1.3, .4, 1)";
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const all = new Set();
  let places = {};

  const sync = () => {
    for (const d of all) if (!d.busy) d.apply();
  };
  try {
    chrome.storage.local.get(KEY).then((s) => {
      places = s[KEY] || {};
      sync();
    }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[KEY]) return;
      places = changes[KEY].newValue || {};
      sync();
    });
  } catch {}
  addEventListener("resize", sync, { passive: true });

  function save(name, at) {
    places = { ...places };
    if (at) places[name] = at;
    else delete places[name];
    try {
      chrome.storage.local.set({ [KEY]: places }).catch(() => {});
    } catch {}
    sync();
  }

  // `el` is moved. options: handle (what is pressed, `el` if not given), box (what must stay
  // inside the window, `el` if not given), skip (a selector for parts that keep their own drag).
  function make(el, name, options = {}) {
    const handle = options.handle || el;
    const box = options.box || el;
    let dx = 0;
    let dy = 0;

    function put(x, y, smooth) {
      const r = box.getBoundingClientRect();
      // (A piece that was never moved is left exactly where its own styles put it.)
      if ((x || y) && r.width && r.height) {
        // Where the piece would be with no offset, and how far it may go from there.
        // (Its offset right now, which on its way back is not yet the one it was given.)
        const now = getComputedStyle(el).translate.split(" ").map(parseFloat);
        const left = r.left - (now[0] || 0);
        const top = r.top - (now[1] || 0);
        const fit = (v, lo, hi) => (hi < lo ? Math.min(Math.max(v, hi), lo) : Math.min(Math.max(v, lo), hi));
        x = fit(x, EDGE - left, innerWidth - EDGE - r.width - left);
        y = fit(y, EDGE - top, innerHeight - EDGE - r.height - top);
      }
      dx = Math.round(x);
      dy = Math.round(y);
      el.style.transition = smooth ? `${el.style.transition ? el.style.transition + ", " : ""}translate .32s cubic-bezier(.3, 1.3, .4, 1)` : el.style.transition.replace(/(, )?translate [^,]*\)/, "");
      el.style.translate = dx || dy ? `${dx}px ${dy}px` : "";
    }

    // Held: a little bigger (about 14px on its longer side, so a big piece grows no more
    // than a small one). The `scale` property, so its own `transform` is left alone.
    let swell = null;
    function hold(on) {
      if (!box.animate || (on && calm.matches)) return;
      if (!on && !swell) return;
      try {
        const now = getComputedStyle(box).scale;
        const to = on ? 1 + Math.min(0.045, 14 / Math.max(box.offsetWidth, box.offsetHeight, 1)) : 1;
        const next = box.animate([{ scale: now === "none" ? "1" : now }, { scale: String(to) }], { duration: on ? 240 : 340, easing: SPRING, fill: on ? "forwards" : "none" });
        if (swell) swell.cancel();
        swell = on ? next : null;
      } catch {}
    }

    const d = {
      busy: false,
      apply() {
        const at = places[name];
        put(at ? at[0] : 0, at ? at[1] : 0, false);
      },
      moved: () => !!(dx || dy),
    };
    all.add(d);
    d.apply();
    // A piece that grows or shrinks is fitted into the window again.
    try {
      new ResizeObserver(() => !d.busy && d.apply()).observe(box);
    } catch {}

    const mine = (e, selector) => {
      for (const node of e.composedPath()) {
        if (node === handle) return false;
        if (node.matches && node.matches(selector)) return true;
      }
      return false;
    };

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.isPrimary || mine(e, FIELDS) || (options.skip && mine(e, options.skip))) return;
      const from = { x: e.clientX, y: e.clientY, dx, dy };
      let dragging = false;
      const move = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        if (!dragging) {
          if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < SLOP) return;
          dragging = true;
          d.busy = true;
          handle.style.cursor = "grabbing";
          handle.style.userSelect = "none";
          try {
            handle.setPointerCapture(e.pointerId); // the buttons under the pointer get no click from this
            getSelection().removeAllRanges();
          } catch {}
          hold(true);
          if (options.start) options.start();
        }
        ev.preventDefault();
        put(from.dx + ev.clientX - from.x, from.dy + ev.clientY - from.y, false);
      };
      const up = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        removeEventListener("pointermove", move, true);
        removeEventListener("pointerup", up, true);
        removeEventListener("pointercancel", up, true);
        if (!dragging) return;
        handle.style.cursor = "";
        handle.style.userSelect = "";
        // The click that ends a drag is nobody's.
        const eat = (c) => {
          c.stopPropagation();
          c.preventDefault();
        };
        addEventListener("click", eat, { capture: true, once: true });
        setTimeout(() => removeEventListener("click", eat, true), 0);
        d.busy = false;
        hold(false);
        save(name, dx || dy ? [dx, dy] : null);
        if (options.end) options.end();
      };
      addEventListener("pointermove", move, true);
      addEventListener("pointerup", up, true);
      addEventListener("pointercancel", up, true);
    });

    // Back to where it belongs.
    handle.addEventListener("dblclick", (e) => {
      if (!(dx || dy) || mine(e, FIELDS) || mine(e, "button, a, label") || (options.skip && mine(e, options.skip))) return;
      put(0, 0, true);
      save(name, null);
    });
    return d;
  }

  scope.HFDrag = { make };
})(globalThis);

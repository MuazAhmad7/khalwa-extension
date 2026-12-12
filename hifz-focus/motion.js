// Motion: lets the bar on quran.com and the popup redraw without throwing their
// elements away. `sync` changes what is on screen into the HTML you give it, keeping
// every element that is still there (so CSS transitions run and nothing flickers),
// marking the ones that are new with the class "enter" and, if asked, letting the
// ones that go play a closing animation under the class "leave".
//
// Loaded as a plain script by the popup and as a content script on quran.com.
(function (scope) {
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Two elements are "the same" across redraws when their keys match: data-k if set,
  // else what the button does, else the tag and first class.
  function keyOf(n) {
    if (n.nodeType !== 1) return "#text";
    const d = n.dataset || {};
    if (d.k) return d.k;
    if (d.act) return `${d.act}:${d.ayah || ""}`;
    if (n.id) return `#${n.id}`;
    return `${n.tagName}.${(n.getAttribute("class") || "").split(" ")[0]}`;
  }

  // Line breaks between tags in the templates are not content.
  const isGap = (n) => n.nodeType === 3 && /\n/.test(n.nodeValue) && !n.nodeValue.trim();
  const KEEP = new Set(["enter", "morph", "grow", "sizing"]); // classes that belong to the element, not the template

  function patch(old, want, opts) {
    if (old.nodeType !== 1) {
      if (old.nodeValue !== want.nodeValue) {
        old.nodeValue = want.nodeValue;
        const p = old.parentElement;
        // A label that changes (data-fx) settles in instead of snapping.
        if (p && p.hasAttribute("data-fx") && !still()) {
          p.animate([{ opacity: 0.3, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
        }
      }
      return;
    }
    const lensed = old.hasAttribute("data-hf-lens"); // glass.js owns this element's inline style
    for (const a of [...old.attributes]) {
      if (want.hasAttribute(a.name) || a.name.startsWith("data-hf-") || (lensed && a.name === "style")) continue;
      old.removeAttribute(a.name);
    }
    for (const a of want.attributes) {
      let value = a.value;
      if (a.name === "class") for (const c of KEEP) if (old.classList.contains(c)) value += ` ${c}`;
      if (old.getAttribute(a.name) === value || (lensed && a.name === "style")) continue;
      old.setAttribute(a.name, value);
      // What you typed wins over the attribute, so set the live value too.
      if (a.name === "value" && "value" in old) old.value = a.value;
    }
    if (old.tagName === "INPUT" && old.type === "checkbox") old.checked = want.hasAttribute("checked");
    children(old, want, opts);
    if (old.tagName === "SELECT") {
      const picked = [...old.options].find((o) => o.hasAttribute("selected"));
      if (picked && old.value !== picked.value) old.value = picked.value;
    }
  }

  function children(parent, want, opts) {
    const olds = new Map();
    for (const n of [...parent.childNodes]) {
      if (n.nodeType === 1 && n.classList.contains("leave")) continue;
      if (isGap(n)) {
        n.remove();
        continue;
      }
      const k = keyOf(n);
      if (!olds.has(k)) olds.set(k, []);
      olds.get(k).push(n);
    }
    // First decide which element each wanted piece is (one that is there, or a new one),
    // so what is left over is known before anything is put in order.
    const plan = [];
    for (const w of [...want.childNodes]) {
      if (isGap(w)) continue;
      const pool = olds.get(keyOf(w));
      const old = pool && pool.length && pool[0].nodeType === w.nodeType && pool[0].nodeName === w.nodeName ? pool.shift() : null;
      if (old) patch(old, w, opts);
      else if (w.nodeType === 1) w.classList.add("enter");
      plan.push(old || w);
    }
    const gone = new Set();
    for (const pool of olds.values()) for (const n of pool) gone.add(n);
    // Then put them in order without disturbing the ones that are leaving, which stay
    // where they were.
    let cursor = parent.firstChild;
    for (const node of plan) {
      while (cursor && (gone.has(cursor) || (cursor.nodeType === 1 && cursor.classList.contains("leave")))) cursor = cursor.nextSibling;
      if (node === cursor) cursor = cursor.nextSibling;
      else parent.insertBefore(node, cursor);
    }
    for (const n of gone) {
      const ms = n.nodeType === 1 && opts.exit && !still() ? opts.exit(n) : 0;
      if (ms > 0) {
        n.classList.add("leave");
        n.setAttribute("aria-hidden", "true");
        // Taken out after `ms`, or once its own animations end if they are still going.
        setTimeout(() => {
          const going = n.getAnimations ? n.getAnimations().filter((a) => a.playState === "running") : [];
          if (!going.length) return n.remove();
          Promise.allSettled(going.map((a) => a.finished)).then(() => n.remove());
        }, ms);
      } else n.remove();
    }
  }

  // Make `parent` hold `html`. opts.exit(el) may return how long (ms) a removed element
  // should stay, under the class "leave", before it is taken out.
  function sync(parent, html, opts = {}) {
    const t = document.createElement("template");
    t.innerHTML = html;
    children(parent, t.content, opts);
  }

  // Slide an element from the width it had to the width it has now.
  function widen(el, from, ms = 320) {
    if (el.hfWiden) el.hfWiden.cancel();
    const to = el.offsetWidth;
    if (still() || !from || Math.abs(to - from) < 2 || !el.animate) return null;
    el.classList.add("sizing");
    const a = el.animate([{ width: `${from}px` }, { width: `${to}px` }], { duration: ms, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)" });
    const done = () => el.classList.remove("sizing");
    a.onfinish = done;
    a.oncancel = done;
    el.hfWiden = a;
    return a;
  }

  scope.HFMotion = { sync, widen, still };
})(globalThis);

// Liquid glass: makes a rounded element bend what is behind it, the way a thick piece
// of glass does at its rim. Chrome can run an SVG filter as a backdrop-filter, so each
// piece of glass gets a displacement map: an image whose red and green channels say how
// far, and in which direction, every pixel shifts the page underneath.
//
// Loaded as a plain script by the blocked page and as a content script on quran.com.
(function (scope) {
  if (scope.HFGlass) return; // two of the extension's scripts on one page both ask for it
  const NS = "http://www.w3.org/2000/svg";

  // How strongly a convex, squircle-shaped rim bends light at each depth in from the
  // edge (0 = the edge, 1 = where the rim ends), for glass with refractive index 1.5.
  const STEPS = 160;
  const PROFILE = [];
  let peak = 0;
  for (let i = 0; i <= STEPS; i++) {
    const t = Math.max(i / STEPS, 0.004);
    const u = 1 - Math.pow(1 - t, 4);
    const slope = Math.atan(Math.pow(1 - t, 3) * Math.pow(u, -0.75));
    const bend = Math.tan(slope - Math.asin(Math.sin(slope) / 1.5)) * Math.pow(u, 0.25);
    PROFILE.push(bend);
    if (bend > peak) peak = bend;
  }

  // A gentler rim for big pieces that lie over text (`keep`). The rim above shows, at the
  // very edge, what lies `strength` px further in, so whatever is under the outer part of
  // the rim is never seen: words that end just under the edge of the glass are cut off.
  // This one shifts nothing at the edge and nothing where the rim ends, and in between
  // never more than would fold the page over itself: everything under the glass is still
  // there to see, squeezed towards the edge the way a bubble gathers what is behind it.
  const KEEP = (t) => Math.pow(t, 0.35) - t;
  const KEEP_PEAK = 0.3694; // the most KEEP reaches (at t = 0.199)

  // The map for a w x h rounded rectangle with corner radius r. `bezel` is how wide the
  // bending rim is, `strength` the furthest it shifts anything (both px), and `magnify`
  // adds a slight overall lens.
  function lensMap({ w, h, r, bezel, strength, magnify = 0, keep = false }) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(w, h);
    const d = img.data;
    const most = keep ? Math.min(strength, bezel * KEEP_PEAK) : strength;
    const reach = most + (magnify * Math.max(w, h)) / 2 || 1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - w / 2;
        const py = y + 0.5 - h / 2;
        const qx = Math.abs(px) - (w / 2 - r);
        const qy = Math.abs(py) - (h / 2 - r);
        const depth = r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
        let ox = 0;
        let oy = 0;
        if (depth > 0) {
          let nx = 0;
          let ny = 0;
          if (qx > 0 && qy > 0) {
            const len = Math.hypot(qx, qy) || 1;
            nx = (qx / len) * Math.sign(px);
            ny = (qy / len) * Math.sign(py);
          } else if (qx > qy) nx = Math.sign(px);
          else ny = Math.sign(py);
          const t = depth / bezel;
          const m = t >= 1 ? 0 : keep ? (KEEP(t) / KEEP_PEAK) * most : (PROFILE[Math.round(t * STEPS)] / peak) * strength;
          // Each pixel shows what lies a little further in, towards the middle.
          const mag = keep ? magnify * Math.min(1, t) : magnify;
          ox = -nx * m - px * mag;
          oy = -ny * m - py * mag;
        }
        const i = (y * w + x) * 4;
        d[i] = 128 + (ox / reach) * 127;
        d[i + 1] = 128 + (oy / reach) * 127;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return { url: canvas.toDataURL("image/png"), scale: reach * 2 };
  }

  function radiusOf(el, w, h) {
    const v = getComputedStyle(el).borderTopLeftRadius || "0";
    const r = v.includes("%") ? (parseFloat(v) / 100) * Math.min(w, h) : parseFloat(v) || 0;
    return Math.min(r, w / 2, h / 2);
  }

  const amount = (v, size, fallback) => (typeof v === "function" ? v(size) : typeof v === "number" ? v : fallback);
  let sheets = 0;

  // One hidden <svg> that holds the filters for a document or a shadow root.
  // `lens(el, opts)` gives `el` a filter that fits its current size; call it again when
  // the element may have changed size. Returns false if the element isn't laid out yet.
  function sheet(root) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none";
    const made = new Map();
    const uid = ++sheets;
    let serial = 0;

    const place = () => {
      const parent = root.body || root;
      if (svg.parentNode !== parent) parent.appendChild(svg);
    };

    // Where the glass is softened: everything but the rim, faded in gently, so the rim
    // stays clear and bends the page while the middle, where text sits, is soft. `clear`
    // scales how wide that clear rim is (1 as the bar has it; less, and the softness
    // reaches nearly to the edge, so the piece reads as a pane all the way out).
    function softMask(w, h, r, bezel, clear) {
      const inset = Math.round(Math.max(3, Math.min(bezel * 0.9, Math.min(w, h) * 0.22) * clear));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      ctx.filter = `blur(${Math.max(2, inset * 0.45).toFixed(1)}px)`;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.roundRect(inset, inset, Math.max(1, w - 2 * inset), Math.max(1, h - 2 * inset), Math.max(0, r - inset));
      ctx.fill();
      return c.toDataURL("image/png");
    }

    function filterFor(w, h, r, bezel, strength, magnify, soft, keep, clear) {
      const key = [w, h, r, bezel, strength, magnify, soft, keep ? 1 : 0, clear].join("-");
      let id = made.get(key);
      if (id) return id;
      const { url, scale } = lensMap({ w, h, r, bezel, strength, magnify, keep });
      id = `hf-lens-${uid}-${++serial}`;
      const filter = document.createElementNS(NS, "filter");
      const set = (node, attrs) => Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
      set(filter, { id, x: 0, y: 0, width: w, height: h, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
      const image = document.createElementNS(NS, "feImage");
      set(image, { href: url, x: 0, y: 0, width: w, height: h, preserveAspectRatio: "none", result: "map" });
      const bend = document.createElementNS(NS, "feDisplacementMap");
      set(bend, { in: "SourceGraphic", in2: "map", scale: scale.toFixed(2), xChannelSelector: "R", yChannelSelector: "G", result: "bent" });
      filter.append(image, bend);
      if (soft > 0) {
        // The bent page, softened, laid back over itself everywhere but the rim.
        const blur = document.createElementNS(NS, "feGaussianBlur");
        set(blur, { in: "bent", stdDeviation: soft, result: "soft" });
        const mask = document.createElementNS(NS, "feImage");
        set(mask, { href: softMask(w, h, r, bezel, clear), x: 0, y: 0, width: w, height: h, preserveAspectRatio: "none", result: "mask" });
        const middle = document.createElementNS(NS, "feComposite");
        set(middle, { in: "soft", in2: "mask", operator: "in", result: "middle" });
        const merge = document.createElementNS(NS, "feMerge");
        for (const from of ["bent", "middle"]) {
          const node = document.createElementNS(NS, "feMergeNode");
          node.setAttribute("in", from);
          merge.appendChild(node);
        }
        filter.append(blur, mask, middle, merge);
      }
      svg.appendChild(filter);
      made.set(key, id);
      // Sizes come and go while a window is resized; keep only the recent ones.
      if (made.size > 16) {
        const [oldKey, oldId] = made.entries().next().value;
        made.delete(oldKey);
        const old = svg.querySelector(`#${oldId}`);
        if (old) old.remove();
      }
      return id;
    }

    // Makes `el` glass. opts: bezel, strength (px, or a function of the element's smaller
    // side), magnify, soft (how much to blur the middle, px; 0 keeps it all clear), keep
    // (the rim never hides what is under it: for big pieces over text), clear (how much of
    // the rim stays unsoftened, 1 if not given), and pre/post (CSS filters before and after
    // the bending).
    function lens(el, opts = {}) {
      try {
        const w = Math.round(el.offsetWidth);
        const h = Math.round(el.offsetHeight);
        if (w < 8 || h < 8) return false;
        const m = Math.min(w, h);
        const r = Math.round(radiusOf(el, w, h));
        const bezel = Math.round(Math.max(4, Math.min(amount(opts.bezel, m, m * 0.32), m / 2)));
        const strength = Math.round(amount(opts.strength, m, bezel * 0.8));
        const soft = Math.round(amount(opts.soft, m, 0) * 10) / 10;
        const id = filterFor(w, h, r, bezel, strength, opts.magnify || 0, soft, !!opts.keep, opts.clear === undefined ? 1 : Math.max(0, Number(opts.clear) || 0));
        place();
        const chain = `${opts.pre ? opts.pre + " " : ""}url(#${id})${opts.post ? " " + opts.post : ""}`;
        if (el.dataset.hfLens !== chain) {
          el.style.setProperty("-webkit-backdrop-filter", chain);
          el.style.setProperty("backdrop-filter", chain);
          el.dataset.hfLens = chain;
        }
        return true;
      } catch {
        return false; // the plain blur from the stylesheet stays
      }
    }

    // How strongly `el`'s glass bends (and softens) light, from 0 (flat) to 1 (full), so
    // a piece can materialize by its light bending in rather than by fading.
    function bend(el, k) {
      const m = /url\(#([\w-]+)\)/.exec(el.dataset.hfLens || "");
      const filter = m && svg.querySelector(`#${m[1]}`);
      if (!filter) return;
      const f = Math.max(0, Math.min(1, k));
      for (const [sel, attr] of [["feDisplacementMap", "scale"], ["feGaussianBlur", "stdDeviation"]]) {
        const node = filter.querySelector(sel);
        if (!node) continue;
        if (!node.dataset.full) node.dataset.full = node.getAttribute(attr);
        node.setAttribute(attr, (Number(node.dataset.full) * f).toFixed(2));
      }
    }

    return { lens, bend, place, svg };
  }

  scope.HFGlass = { lensMap, sheet };
})(globalThis);

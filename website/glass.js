// Liquid glass, as in the extension: an SVG filter used as a backdrop-filter, so an element's
// rim bends what is behind it while its middle is softened for text. Chrome-family browsers
// only; elsewhere site.css frosts the same elements with a plain blur.
(function () {
  const bends = /Chrom(e|ium)\//.test(navigator.userAgent);

  // How far, and in which direction, each pixel bends what is behind it (red = x, green = y).
  function lens(w, h, r, { bezel, strength, magnify }) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d"), img = ctx.createImageData(w, h), d = img.data;
    const N = 160, curve = [];
    for (let i = 0; i <= N; i++) {
      const t = Math.max(i / N, 0.004), u = 1 - (1 - t) ** 4;
      const a = Math.atan((1 - t) ** 3 * u ** -0.75);              // slope of the rounded rim
      curve.push(Math.tan(a - Math.asin(Math.sin(a) / 1.5)) * u ** 0.25);
    }
    const top = Math.max(...curve), reach = strength + magnify * Math.max(w, h) / 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
      const inside = r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
      let nx = 0, ny = 0, ox = 0, oy = 0;
      if (inside > 0) {
        if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy) || 1; nx = qx / l * Math.sign(px); ny = qy / l * Math.sign(py); }
        else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py);
        const m = inside < bezel ? curve[Math.round(inside / bezel * N)] / top * strength : 0;
        ox = -nx * m - px * magnify; oy = -ny * m - py * magnify;
      }
      const i = (y * w + x) * 4;
      d[i] = 128 + ox / reach * 127; d[i + 1] = 128 + oy / reach * 127; d[i + 2] = 128; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { url: c.toDataURL(), scale: (reach * 2).toFixed(1) };
  }

  // Where the glass is softened: everything but the rim.
  function middle(w, h, r, edge) {
    const c = document.createElement("canvas"), k = Math.round(Math.max(4, Math.min(edge * 0.9, Math.min(w, h) * 0.22)));
    c.width = w; c.height = h;
    const x = c.getContext("2d");
    x.filter = `blur(${Math.max(2, k * 0.45).toFixed(1)}px)`;
    x.fillStyle = "#fff"; x.beginPath();
    x.roundRect(k, k, Math.max(1, w - 2 * k), Math.max(1, h - 2 * k), Math.max(0, r - k)); x.fill();
    return c.toDataURL();
  }

  let count = 0;
  const NS = "http://www.w3.org/2000/svg";
  const node = (name, at, kids = []) => {
    const e = document.createElementNS(NS, name);
    for (const k in at) e.setAttribute(k, at[k]);
    e.append(...kids);
    return e;
  };

  // look(width, height) gives { radius, bezel, strength, magnify, edge, blur }.
  window.glass = function (el, look) {
    if (!bends) return;
    const id = `glass-${++count}`, box = { x: 0, y: 0, preserveAspectRatio: "none" };
    const bend = node("feImage", { ...box, result: "bend" }), mask = node("feImage", { ...box, result: "mask" });
    const push = node("feDisplacementMap", { in: "SourceGraphic", in2: "bend", xChannelSelector: "R", yChannelSelector: "G", result: "bent" });
    const blur = node("feGaussianBlur", { in: "bent", result: "soft" });
    const filter = node("filter", { id, x: 0, y: 0, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" }, [
      bend, push, blur, mask, node("feComposite", { in: "soft", in2: "mask", operator: "in", result: "middle" }),
      node("feMerge", {}, [node("feMergeNode", { in: "bent" }), node("feMergeNode", { in: "middle" })]),
    ]);
    const svg = node("svg", { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute" }, [filter]);
    document.body.append(svg);
    let was = "";
    new ResizeObserver(() => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (w < 40 || h < 20 || was === `${w} ${h}`) return;
      was = `${w} ${h}`;
      const o = look(w, h), map = lens(w, h, o.radius, o);
      for (const e of [filter, bend, mask]) { e.setAttribute("width", w); e.setAttribute("height", h); }
      bend.setAttribute("href", map.url); mask.setAttribute("href", middle(w, h, o.radius, o.edge));
      push.setAttribute("scale", map.scale); blur.setAttribute("stdDeviation", o.blur);
      el.style.backdropFilter = `url(#${id}) saturate(1.2)`;
    }).observe(el);
  };
})();

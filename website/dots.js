// The photographs behind the ring, drawn as halftone dots (WebGL, one point per dot).
// A dot's size comes from the photo. When one photo turns into the next, the change runs out
// from a point of the ring as a wave of gold. Dots shrink away around the ring and any words.
(function () {
  const VERTEX = `
    attribute vec2 p;
    uniform sampler2D photos;
    uniform vec2 size, ring, from, scene, unit, shift;
    uniform float radius, gap, ratio, change, reach, show;
    uniform vec4 words[8];
    uniform vec3 top, bottom;
    varying float r;
    varying vec3 color;

    // The photo at this dot. Photos are stacked; each covers 6.4 by 4.05 ring radii.
    float photo(float n, float u, float dx) {
      vec2 q = vec2(((p.x - ring.x) / u + dx + 3.2) / 6.4, ((p.y - ring.y) / u + 1.85) / 4.05);
      q = clamp(q, vec2(.005), vec2(.995));
      return texture2D(photos, vec2(q.x, (n + q.y) / 5.)).r;
    }

    void main() {
      float d = distance(p, from) / reach;
      float t = smoothstep(0., 1., (change * 1.5 - d) / .5);
      float front = 4. * t * (1. - t) * step(.002, change) * step(change, .998);
      float a = mix(photo(scene.x, unit.x, shift.x), photo(scene.y, unit.y, shift.y), t);
      float y = p.y / size.y, q = distance(p, ring) / radius;
      a *= smoothstep(0., .2, y) * (1. - smoothstep(.74, 1., y));   // fades at the top and bottom
      a *= 1. - .66 * (1. - smoothstep(.6, .86, q));                // lighter behind the bubble's text
      float z = gap * .6 * sqrt(a) * (1. - .28 * front) * show;
      z *= smoothstep(4., 17., abs(q - 1.) * radius);               // clear of the ring's line
      for (int i = 0; i < 8; i++) {
        vec2 b = abs(p - words[i].xy) - words[i].zw + 10.;
        z *= smoothstep(3., 46., length(max(b, 0.)) + min(max(b.x, b.y), 0.) - 10.);
      }
      r = z * ratio;
      color = mix(mix(top, bottom, smoothstep(.35, 1., y)), vec3(.77, .57, .23), front * .85);
      vec2 w = p + (p - from) / max(distance(p, from), 1.) * front * 5.;
      gl_Position = z < .3 ? vec4(2., 2., 0., 1.) : vec4(w.x / size.x * 2. - 1., 1. - w.y / size.y * 2., 0., 1.);
      gl_PointSize = 2. * r + 2.;
    }`;
  const FRAGMENT = `
    precision mediump float;
    uniform float ink;
    varying float r;
    varying vec3 color;
    void main() {
      float a = smoothstep(r + .6, r - .6, length(gl_PointCoord - .5) * (2. * r + 2.)) * ink;
      gl_FragColor = vec4(color * a, a);
    }`;
  const LOOK = {
    light: { top: [0.17, 0.18, 0.22], bottom: [0.56, 0.42, 0.2], ink: 0.84 },
    dark: { top: [0.86, 0.85, 0.82], bottom: [0.78, 0.66, 0.45], ink: 0.9 },
  };

  // stage: the screen the dots fill. dial: the ring's square (its line is at 42% of the width).
  window.halftone = function (canvas, stage, dial, onReady) {
    const gl = canvas.getContext("webgl", { antialias: false });
    const size = {};
    let at, words = [], theme, ready = false;
    if (!gl) return null;

    function setUp() {
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s);
      }
      gl.bindAttribLocation(program, 0, "p");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);
      at = new Proxy({}, { get: (seen, name) => (seen[name] ??= gl.getUniformLocation(program, name)) });
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      size.w = 0; ready = false;
      return true;
    }
    if (!setUp()) return null;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); ready = false; });
    canvas.addEventListener("webglcontextrestored", () => { if (setUp()) { const t = theme; theme = null; api.theme(t); } });

    const api = {
      theme(name) {
        if (name === theme) return;
        theme = name;
        const img = new Image();
        img.onload = () => {
          if (name !== theme) return;
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, gl.UNSIGNED_BYTE, img);
          const l = LOOK[name];
          gl.uniform3fv(at.top, l.top); gl.uniform3fv(at.bottom, l.bottom); gl.uniform1f(at.ink, l.ink);
          ready = true; api.fit(); onReady();
        };
        img.src = window.PHOTOS[name];
      },

      fit() {
        const w = stage.clientWidth, h = stage.clientHeight, ratio = Math.min(window.devicePixelRatio || 1, 2);
        if (!w || !h) return;
        if (w !== size.w || h !== size.h || ratio !== size.ratio) {
          const gap = Math.max(4.8, Math.min(9, 4.2 + w * 0.0015)), points = [];
          for (let y = 0, row = 0; y < h + gap; y += gap * 0.866, row++)
            for (let x = row % 2 ? gap / 2 : 0; x < w + gap; x += gap) points.push(x, y);
          Object.assign(size, { w, h, ratio, gap, count: points.length / 2 });
          canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
        }
        const s = stage.getBoundingClientRect(), d = dial.getBoundingClientRect();
        size.x = d.left + d.width / 2 - s.left; size.y = d.top + d.height / 2 - s.top; size.radius = d.width * 0.42;
        size.unit = Math.max(size.radius, size.x / 3.2, (w - size.x) / 3.2, size.y / 1.8, (h - size.y) / 2.2);   // photos always fill the screen
      },

      // Where the words are now; the cleared space follows them. True while it is still moving.
      clear(elements) {
        const s = stage.getBoundingClientRect(), was = words;
        let moving = false;
        words = Array.from({ length: 8 }, (_, i) => {
          const b = elements[i]?.getBoundingClientRect();
          const to = b?.width ? [b.left + b.width / 2 - s.left, b.top + b.height / 2 - s.top, b.width / 2, b.height / 2] : [-999, -999, 0, 0];
          const old = was[i] && Math.abs(was[i][1] - to[1]) < 60 ? was[i] : to;
          return old.map((v, j) => {
            if (Math.abs(to[j] - v) < 0.4) return to[j];
            moving = true;
            return v + (to[j] - v) * 0.2;
          });
        });
        return moving;
      },

      // Photo a turning into photo b (change 0 to 1), spreading from (x, y) given in % of the dial.
      draw({ a, b, change, show, x, y }) {
        if (!ready || !size.count) return;
        const dialWidth = size.radius / 0.42, narrow = size.w < 700;
        const shift = (n) => (narrow ? [0, 0, 0, 1.25, -1.7][n] : 0);      // on a phone, show the best part
        const unit = (n) => (n === 0 ? size.radius : size.unit);           // the medallion fits the ring
        gl.uniform2f(at.size, size.w, size.h);
        gl.uniform2f(at.ring, size.x, size.y);
        gl.uniform2f(at.from, size.x + (x / 100 - 0.5) * dialWidth, size.y + (y / 100 - 0.5) * dialWidth);
        gl.uniform2f(at.scene, a, b);
        gl.uniform2f(at.shift, shift(a), shift(b));
        gl.uniform2f(at.unit, unit(a), unit(b));
        gl.uniform1f(at.radius, size.radius); gl.uniform1f(at.gap, size.gap); gl.uniform1f(at.ratio, size.ratio);
        gl.uniform1f(at.change, change); gl.uniform1f(at.reach, Math.hypot(size.w, size.h) * 0.62); gl.uniform1f(at.show, show);
        gl.uniform4fv(at.words, words.flat());
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.POINTS, 0, size.count);
      },
    };
    return api;
  };
})();

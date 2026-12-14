// The ring: scrolling fills it point by point, hovering a point previews it, clicking one
// scrolls there. The photo behind it changes along. Below it, the panel to try.
(function () {
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const track = $(".track"), stage = $(".stage"), dial = $(".dial"), bubble = $(".bubble"), ink = $(".ink");
  const points = $$(".point"), panes = $$(".pane"), words = [...stage.querySelectorAll("[data-words]")];
  const says = $(".says"), spoken = $(".spoken"), typed = $(".typed"), story = $(".story");
  const calm = matchMedia("(prefers-reduced-motion: reduce)"), dark = matchMedia("(prefers-color-scheme: dark)");
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), smooth = (t) => t * t * (3 - 2 * t);

  const STEP = 0.7;                                          // how much scrolling a point gets, in screens
  const last = points.length;                                // 0 is the opening, 1 to 4 the points
  const spot = [{ x: 79.7, y: 20.3 }, ...points.map((p) => ({ x: parseFloat(p.style.getPropertyValue("--x")), y: parseFloat(p.style.getPropertyValue("--y")) }))];

  let scrolled = 0, finish = 0, leaving = 0;                 // from the scroll position
  let hover = null, hoverY = 0, unhover = 0;                 // a point being previewed
  let open = 0;                                              // what the bubble shows
  let filled = 0, photo = 0, held = 0;                       // what is drawn now, catching up
  const turn = { a: 0, b: 1, change: 0, to: -1 };            // one photo turning into another
  let frame = 0, before = 0, born = 0;


  // What the bubble, the points and the typed line show.
  function show() {
    const now = hover ?? Math.round(scrolled);
    if (now === open) return;
    open = now;
    dial.classList.toggle("open", now > 0);
    panes.forEach((p, i) => (p.hidden = i !== now - 1));
    points.forEach((p, i) => {
      p.classList.toggle("past", i < now - 1);
      p.classList.toggle("now", i === now - 1);
      if (i === now - 1) p.setAttribute("aria-current", "true"); else p.removeAttribute("aria-current");
    });
    bubble.style.transformOrigin = `${(spot[now].x - 12.5) / 0.75}% ${(spot[now].y - 12.5) / 0.75}%`;
    if (!calm.matches) bubble.animate([{ transform: "scale(.93)" }, { transform: "none" }], { duration: 800, easing: "cubic-bezier(.3, 1.35, .5, 1)" });
    type((now ? points[now - 1] : says).dataset.says);
  }

  let typing = 0;
  function type(line) {
    const [strong, rest] = line.split("|"), whole = strong + rest, [b, s] = typed.children;
    clearInterval(typing);
    spoken.textContent = whole;
    let n = calm.matches ? whole.length : 0;
    const put = () => { b.textContent = strong.slice(0, n); s.textContent = rest.slice(0, Math.max(0, n - strong.length)); wake(); };
    put();
    typed.classList.toggle("typing", n < whole.length);
    if (n < whole.length) typing = setInterval(() => {
      n++;
      if (n <= whole.length) put();
      if (n > whole.length + 24) { clearInterval(typing); typed.classList.remove("typing"); }
    }, 42);
  }


  // Where the page is scrolled to. Each point rests for a while before the next one comes.
  function read() {
    const screen = stage.clientHeight, y = -track.getBoundingClientRect().top / screen;
    const at = clamp(y / STEP, 0, last), n = Math.floor(at);
    scrolled = Math.min(last, n + smooth(clamp((at - n - 0.3) / 0.6)));
    finish = clamp((y - last * STEP - 0.05) / 0.3);          // the ring closes before the page moves on
    leaving = clamp((y - last * STEP - 0.35) / 0.8);
    const b = story.getBoundingClientRect();
    story.style.setProperty("--read", (clamp((innerHeight * 0.72 - b.top) / b.height, -0.16, 1) * 100).toFixed(1) + "%");
    if (hover !== null && Math.abs(scrollY - hoverY) > 8) hover = null;
    show(); wake();
  }

  function wake() { frame ||= requestAnimationFrame(tick); }

  function tick(now) {
    const dt = Math.min(50, now - (before || now - 16)), ease = calm.matches ? 1 : 1 - Math.exp(-dt * 0.008);
    const towards = (v, to) => { const n = v + (to - v) * ease; if (Math.abs(to - n) < 0.002) return to; busy = true; return n; };
    let busy = false;
    frame = 0; before = now; born ||= now;

    filled = towards(filled, hover ?? scrolled);
    const length = (filled < 1 ? 12.5 * filled : 25 * filled - 12.5) + (hover === null && filled > last - 0.02 ? 12.5 * finish : 0);
    ink.setAttribute("stroke-dasharray", `${length.toFixed(2)} 200`);
    ink.setAttribute("opacity", Math.min(1, filled * 8).toFixed(2));

    if (dots) {
      const goal = hover ?? Math.round(scrolled);
      if (held !== hover) {                                  // starting or ending a preview: go there directly
        held = hover;
        if (goal === turn.a) turn.to = 0;
        else if (goal === turn.b) turn.to = 1;
        else { if (turn.change > 0.5) turn.a = turn.b; Object.assign(turn, { b: goal, change: 0, to: 1 }); }
      }
      if (turn.to >= 0) {
        turn.change = calm.matches ? turn.to : turn.change + (turn.to ? dt : -dt) / 950;
        busy = true;
        if (turn.change >= 1 || turn.change <= 0) { photo = turn.change >= 1 ? turn.b : turn.a; Object.assign(turn, { a: photo, b: photo, change: 0, to: -1 }); }
      } else if (hover === null) {                           // otherwise the scroll turns the photos
        photo = towards(photo, scrolled);
        turn.a = Math.floor(photo); turn.b = Math.min(last, turn.a + 1); turn.change = photo - turn.a;
      }
      const arrived = calm.matches ? 1 : clamp((now - born) / 1300);
      if (arrived < 1) busy = true;
      if (dots.clear(words)) busy = true;
      dots.draw({ a: turn.a, b: turn.b, change: turn.to >= 0 ? smooth(turn.change) : turn.change, show: (1 - (1 - arrived) ** 3) * (1 - leaving), ...spot[turn.b] });
    }
    if (busy) wake(); else before = 0;
  }


  const unpeek = () => { clearTimeout(unhover); unhover = setTimeout(() => { hover = null; show(); wake(); }, 220); };
  points.forEach((p, i) => {
    const peek = () => { clearTimeout(unhover); hover = i + 1; hoverY = scrollY; show(); wake(); };
    p.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") peek(); });
    p.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") unpeek(); });
    p.addEventListener("focus", () => { if (p.matches(":focus-visible")) peek(); });
    p.addEventListener("blur", unpeek);
    p.addEventListener("click", () => {
      clearTimeout(unhover); hover = null;
      scrollTo({ top: track.offsetTop + (i + 1) * STEP * stage.clientHeight + 2, behavior: calm.matches ? "auto" : "smooth" });
      show(); wake();
    });
  });

  // A previewed point stays open while the mouse is inside its bubble, so it can be read and
  // its links reached; it closes when the mouse leaves the bubble too.
  bubble.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && hover !== null) clearTimeout(unhover); });
  bubble.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && hover !== null) unpeek(); });

  glass(bubble, (w) => ({ radius: w / 2, bezel: Math.round(w * 0.16), strength: Math.round(w * 0.12), magnify: 0.04, edge: w * 0.11, blur: 6 }));
  $$(".tile").forEach((t) => glass(t, () => ({ radius: 28, bezel: 30, strength: 24, magnify: 0.02, edge: 20, blur: dark.matches ? 6 : 5 })));

  const dots = halftone($(".dots"), stage, dial, () => { born = 0; wake(); });
  const theme = () => dots?.theme(dark.matches ? "dark" : "light");
  theme(); dark.addEventListener("change", theme);
  new ResizeObserver(() => { dots?.fit(); read(); }).observe(stage);
  addEventListener("scroll", read, { passive: true });
  read(); type(says.dataset.says);


  // The panel to try: two more ayahs and youtube.com opens.
  const ayahs = $$(".ayahs > span").slice(0, 3), when = $(".when"), mark = $(".mark"), check = mark.querySelector("svg");
  let done = 1;
  mark.addEventListener("click", () => {
    done = done === 3 ? 1 : done + 1;
    const left = 3 - done;
    ayahs.forEach((a, i) => (a.className = i < done ? "done" : i === done ? "now" : ""));
    $(".count").textContent = done;
    $(".bar").style.setProperty("--done", done);
    when.textContent = left ? `opens in ${left} ayah${left === 1 ? "" : "s"}` : "is open again";
    mark.lastElementChild.textContent = left ? `Ayah ${done + 1} memorized` : "Play it again";
    check.style.display = left ? "" : "none";
  });
})();

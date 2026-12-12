// What is shown during the first wait for the listening model: connecting, downloading,
// setting it up. A row of lines that fills as it downloads and ripples while there is
// nothing to count. recite.js puts it in a card on quran.com, captions.js over a video.
// A plain script (globalThis.HFWait).
(function (scope) {
  const REST = 0.42; // how tall a line is when nothing is happening at it
  const TALL = [1, 0.78, 0.62, 0.5]; // the line the download has reached, then its neighbors
  const STALL_MS = 8000; // a download that says nothing for this long is waiting for the internet

  // The colors are the host's: --w-ink and --w-off (a line not yet reached), --w-sub (small text).
  const css = `
    .hfw { display: flex; flex-direction: column; gap: 12px; text-align: left; direction: ltr; font-variant-numeric: tabular-nums; color: var(--w-ink); }
    .hfw-top { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; font-size: 15.5px; line-height: 1.3; font-weight: 600; letter-spacing: -.01em; }
    .hfw-lines { display: flex; align-items: flex-end; gap: 3px; height: var(--w-tall, 30px); }
    .hfw-lines i { flex: 1; min-width: 0; height: 100%; border-radius: 2px; background: var(--w-off); transform: scaleY(var(--h, ${REST})); transform-origin: 50% 100%; transition: transform .3s cubic-bezier(.3, .7, .2, 1), background-color .3s ease; }
    .hfw-lines i.on, .hfw.opening .hfw-lines i { background: var(--w-ink); }
    .hfw.connecting .hfw-lines i, .hfw.opening .hfw-lines i { animation: hfw 1.5s ease-in-out infinite; animation-delay: calc(var(--n) * 28ms); }
    @keyframes hfw { 0%, 55%, 100% { transform: scaleY(${REST}); } 25% { transform: scaleY(.88); } }
    .hfw-facts { display: flex; justify-content: space-between; gap: 12px; min-height: 17px; font-size: 13px; line-height: 17px; color: var(--w-sub); }
    .hfw-note { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--w-sub); }
    .hfw-note:empty { display: none; }
    .hfw-say { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (prefers-reduced-motion: reduce) { .hfw-lines i { transition: none; } .hfw.connecting .hfw-lines i, .hfw.opening .hfw-lines i { animation: none; } }
  `;

  const MB = 1048576;
  const size = (at) => `${Math.round(at.done / MB)} of ${Math.round(at.total / MB)} MB`;

  // Seconds as someone would say them, so that the line doesn't count every second aloud.
  function left(s) {
    if (s === null || s === undefined) return "";
    if (s < 8) return "A few seconds left";
    if (s < 55) return `About ${Math.round(s / 5) * 5} seconds left`;
    const min = Math.round(s / 60);
    return min <= 1 ? "About a minute left" : `About ${min} minutes left`;
  }

  // Returns { el, set(at, note) }: `at` is what HFListen.progress gives.
  // o: { title, lines (how many), once (said after the megabytes, where there is no note) }
  function create(o) {
    const add = (parent, tag, cls, text) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text) node.textContent = text;
      parent.append(node);
      return node;
    };
    const el = document.createElement("div");
    el.className = "hfw";
    el.setAttribute("aria-live", "off"); // the numbers aren't read out as they change: `say` is
    const top = add(el, "div", "hfw-top");
    add(top, "span", "", o.title);
    const percent = add(top, "span", "hfw-pc");
    const row = add(el, "div", "hfw-lines");
    row.setAttribute("role", "progressbar");
    row.setAttribute("aria-label", o.title);
    row.setAttribute("aria-valuemin", "0");
    row.setAttribute("aria-valuemax", "100");
    const lines = Array.from({ length: o.lines }, (_, i) => {
      const line = add(row, "i");
      line.style.setProperty("--n", i);
      return line;
    });
    const facts = add(el, "div", "hfw-facts");
    const first = add(facts, "span");
    const second = add(facts, "span");
    const note = add(el, "p", "hfw-note");
    const say = add(el, "span", "hfw-say");
    say.setAttribute("aria-live", "polite");
    const write = (node, text) => node.textContent !== text && (node.textContent = text);

    let stall = 0;
    function set(at, words = "") {
      clearTimeout(stall);
      const loading = at.phase === "downloading";
      el.className = `hfw ${at.phase}`;
      write(percent, loading ? `${at.percent}%` : "");
      write(first, loading ? `${size(at)}${o.once ? ". This happens once" : ""}` : at.phase === "connecting" ? "Connecting" : at.total ? "Downloaded. Setting it up" : "Setting it up");
      write(second, loading ? left(at.left) : "");
      write(note, words);
      write(say, loading ? "Downloading" : at.phase === "connecting" ? "Connecting" : "Setting it up");
      if (loading) row.setAttribute("aria-valuenow", at.percent);
      else row.removeAttribute("aria-valuenow");
      const reached = Math.round(((o.lines - 1) * at.percent) / 100);
      lines.forEach((line, i) => {
        line.classList.toggle("on", loading && i <= reached);
        line.style.setProperty("--h", (loading && TALL[Math.abs(i - reached)]) || REST);
      });
      if (loading) stall = setTimeout(() => write(second, "Waiting for the internet"), STALL_MS);
    }
    return { el, set, end: () => clearTimeout(stall) };
  }

  scope.HFWait = { css, create, left };
})(globalThis);

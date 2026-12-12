// Runs on every site but quran.com. When the page holds the Quran's text as real text (find.js
// recognises it, in any script), each word of every whole ayah is marked the way quran.com
// marks its own words (data-word-location="surah:ayah:word"), and the bar is asked for. From
// there the page works like quran.com: the session, hiding, reciting and what was heard
// differently all go by surah and ayah, so they are the same on every site.
// A page that draws the Quran as pictures, or in a font of drawn pages, has no text to find.
(() => {
  if (window.top !== window || globalThis.__hfAdapt || !globalThis.HFFind) return;
  globalThis.__hfAdapt = true;

  const MIN_LETTERS = 60; // Arabic letters on the page before it is looked at
  const MIN_AYAHS = 3; // whole ayahs before the page is one to memorize from,
  const MIN_WORDS = 12; // or one long ayah of this many words
  const SETTLE_MS = 900; // after the page changes
  const MOST_LOOKS = 40; // a page that keeps undoing the marks is left alone after this many
  const OURS = "#hifz-focus-dock, #hifz-focus-panel, #hifz-focus-note, #hifz-focus-captions";
  const SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, OPTION: 1, TITLE: 1 };

  let index = null;
  let asked = false;
  let looks = 0;
  let timer = 0;
  let busy = false;

  function arabicNodes(doc = document) {
    const nodes = [];
    let letters = 0;
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.nodeValue;
      if (text.length < 2) continue;
      let any = false;
      for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c >= 0x0621 && c <= 0x06d3) {
          any = true;
          letters++;
        }
      }
      if (!any) continue;
      const el = n.parentElement;
      if (!el || SKIP[el.tagName] || el.isContentEditable || el.closest(OURS)) continue;
      nodes.push(n);
    }
    return { nodes, letters };
  }

  // The end of an ayah, as a place of its own after its last word (quran.com has the ayah's
  // number there): where the ayah's own mark shows. It takes no room until it has one.
  function endMark(surah, ayah, position, after) {
    const end = document.createElement("span");
    end.setAttribute("data-word-location", `${surah}:${ayah}:${position}`);
    end.setAttribute("data-hf-end", "");
    after.after(end);
  }

  async function look() {
    if (busy || !document.body || looks >= MOST_LOOKS) return;
    if (!/[ء-ي]{2}/.test(document.body.textContent)) return;
    const { nodes, letters } = arabicNodes();
    if (letters < MIN_LETTERS) return;
    busy = true;
    try {
      if (!index) index = HFFind.load(await (await fetch(HFAlive.url("quran-index.json"))).json());
      const words = HFFind.scan(nodes, index).filter((w) => w.whole);
      const ayahs = new Map(); // "surah:ayah" -> its words on the page, in the page's order
      for (const w of words) {
        const key = `${w.surah}:${w.ayah}`;
        if (!ayahs.has(key)) ayahs.set(key, []);
        ayahs.get(key).push(w);
      }
      if (!asked && ayahs.size < MIN_AYAHS && !(ayahs.size && words.length >= MIN_WORDS)) return;
      looks++;
      // From the end of each text node to its start, so that what is still to be marked keeps its place.
      const byNode = new Map();
      for (const w of words) {
        const el = w.node.parentElement;
        if (el && el.hasAttribute("data-hf-word")) continue; // marked before
        if (!byNode.has(w.node)) byNode.set(w.node, []);
        byNode.get(w.node).push(w);
      }
      for (const [node, list] of byNode) {
        list.sort((a, b) => b.start - a.start);
        for (const w of list) {
          const range = document.createRange();
          range.setStart(node, w.start);
          range.setEnd(node, w.end);
          const span = document.createElement("span");
          span.setAttribute("data-word-location", `${w.surah}:${w.ayah}:${w.word}`);
          span.setAttribute("data-hf-word", "");
          try {
            range.surroundContents(span);
            w.el = span;
          } catch {}
        }
      }
      for (const [key, list] of ayahs) {
        if (document.querySelector(`[data-hf-end][data-word-location^="${key}:"]`)) continue;
        const last = list.reduce((a, b) => (b.word >= a.word ? b : a));
        const el = last.el || (last.node.parentElement && last.node.parentElement.closest("[data-hf-word]"));
        const [surah, ayah] = key.split(":").map(Number);
        const count = index.ayahStart[index.surahStart[surah - 1] + ayah] - index.ayahStart[index.surahStart[surah - 1] + ayah - 1];
        if (el) endMark(surah, ayah, count + 1, el);
      }
      if (!asked) {
        asked = true;
        if (!document.getElementById("hf-adapt-css")) {
          const style = document.createElement("style");
          style.id = "hf-adapt-css";
          style.textContent = `[data-hf-end]::before{content:"";display:inline-block;width:0;height:.34em;margin:0;border-radius:50%;background:currentColor;vertical-align:middle;opacity:0;transition:opacity .3s ease,width .3s ease,margin .3s ease}`;
          document.head.appendChild(style);
        }
        document.documentElement.setAttribute("data-hf-adapted", "");
        HFAlive.send({ type: "quranPage" }).catch(() => {});
      }
    } catch {
      // (the extension was updated under the page, or the page forbade the change: leave it)
    } finally {
      busy = false;
    }
  }

  const soon = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(look, ms);
  };

  // ---------- Another surah, on this same site ----------
  // The recitation went to a surah this page doesn't show (recite.js). quran.com's addresses
  // are known; another site's are its own, so they are worked out from the page: its address
  // with the surah's number changed, its list of 114 surahs, or a link built the way this
  // page's own link is. Nothing is taken on trust: the page behind a candidate address is
  // read first (the same request the browser makes when it goes there) and the surah's text
  // must be in it. A site that draws its pages with scripts can't be read that way; there,
  // only a change after the "#" is tried, in place, and undone if the surah doesn't come.
  const FETCH_MS = 6000;
  const MOST_TRIES = 4; // candidate addresses read
  const MOST_CHARS = 4e6;
  const HASH_WAIT_MS = 5000;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // The surahs marked on this page, the one with the most words first.
  function surahsHere() {
    const count = new Map();
    for (const el of document.querySelectorAll("[data-hf-word]")) {
      const s = Number(el.getAttribute("data-word-location").split(":")[0]);
      count.set(s, (count.get(s) || 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  }

  // An address with every number that is surah `from` changed to `to` (zeros in front kept).
  function swapNumber(href, from, to) {
    let hit = false;
    const swap = (s) =>
      s.replace(/\d+/g, (d) => {
        if (Number(d) !== from) return d;
        hit = true;
        return d.length > String(from).length ? String(to).padStart(d.length, "0") : String(to);
      });
    try {
      const u = new URL(href);
      u.pathname = swap(u.pathname);
      u.search = swap(u.search);
      u.hash = swap(u.hash);
      return hit ? u.href : null;
    } catch {
      return null;
    }
  }

  const bare = (href) => href.replace(/#.*$/, "");

  function candidates(from, to) {
    const out = [];
    const add = (href) => {
      try {
        const u = new URL(href, location.href);
        if (u.origin === location.origin && /^https?:$/.test(u.protocol) && u.href !== location.href && !out.includes(u.href)) out.push(u.href);
      } catch {}
    };
    // 1. This page's own address, for the other surah.
    add(swapNumber(location.href, from, to));
    const links = [];
    for (const a of document.querySelectorAll("a[href]")) {
      if (a.closest(OURS)) continue;
      try {
        const u = new URL(a.getAttribute("href"), location.href);
        if (u.origin === location.origin && /^https?:$/.test(u.protocol)) links.push({ a, href: u.href });
      } catch {}
    }
    // 2. A list of exactly 114 different links, or a menu of 114 choices: the surahs, in order.
    const lists = new Map();
    for (const l of links) {
      let box = l.a.parentElement;
      for (let depth = 0; box && depth < 3; depth++, box = box.parentElement) {
        if (!lists.has(box)) lists.set(box, []);
        const list = lists.get(box);
        if (!list.includes(l.href)) list.push(l.href);
      }
    }
    for (const list of lists.values()) if (list.length === 114) add(list[to - 1]);
    // (A menu often has a first line that is no surah: "Choose a surah".) Its values are the
    // site's own addresses or the ends of them; a bare number says nothing by itself.
    for (const menu of document.querySelectorAll("select")) {
      const extra = menu.options.length - 114;
      if ((extra !== 0 && extra !== 1) || menu.closest(OURS)) continue;
      const value = (menu.options[to - 1 + extra].value || "").trim();
      if (value && !/^\d+$/.test(value)) add(value);
    }
    // 3. A link built like one to this page's surah, with the other surah's number.
    const all = new Set(links.map((l) => l.href));
    for (const l of links) {
      const back = swapNumber(l.href, to, from);
      if (back && (all.has(back) || bare(back) === bare(location.href))) add(l.href);
    }
    return out;
  }

  // Is the surah's text in the page at this address? Answers the address the site sends back.
  async function holds(href, surah, ayah) {
    const stop = new AbortController();
    const timeout = setTimeout(() => stop.abort(), FETCH_MS);
    try {
      const r = await fetch(href, { credentials: "include", signal: stop.signal, headers: { Accept: "text/html" } });
      if (!r.ok || !/html/i.test(r.headers.get("content-type") || "") || new URL(r.url).origin !== location.origin) return null;
      const html = await r.text();
      if (html.length > MOST_CHARS) return null;
      const doc = new DOMParser().parseFromString(html, "text/html");
      if (!doc.body) return null;
      const ayahs = new Set();
      for (const w of HFFind.scan(arabicNodes(doc).nodes, index)) if (w.whole && w.surah === surah) ayahs.add(w.ayah);
      return ayahs.has(ayah) || ayahs.size >= MIN_AYAHS ? r.url : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  // Only what follows the "#" differs: the page is asked to change in place.
  async function inPlace(href, surah) {
    const before = location.hash;
    location.hash = new URL(href).hash;
    const end = Date.now() + HASH_WAIT_MS;
    while (Date.now() < end) {
      await wait(250);
      if (document.querySelector(`[data-hf-word][data-word-location^="${surah}:"]`)) return true;
    }
    location.hash = before;
    return false;
  }

  // { url } to go to, { here: true } when the page brought the surah in itself, or null.
  const asked114 = new Map(); // surah -> what was found, for as long as this page lives
  async function elsewhere(surah, ayah) {
    if (!index || !(surah >= 1 && surah <= 114)) return null;
    if (document.querySelector(`[data-hf-word][data-word-location^="${surah}:"]`)) return { here: true };
    if (asked114.has(surah)) return asked114.get(surah);
    const find = (async () => {
      const from = surahsHere()[0];
      if (!from || from === surah) return null;
      let tries = 0;
      for (const href of candidates(from, surah)) {
        if (bare(href) === bare(location.href)) {
          if (await inPlace(href, surah)) return { here: true };
          continue;
        }
        if (tries++ >= MOST_TRIES) break;
        const url = await holds(href, surah, ayah || 1);
        if (url) return { url };
      }
      return null;
    })();
    asked114.set(surah, find);
    const found = await find;
    if (found && found.here) asked114.delete(surah); // the page changes again later
    return found;
  }
  globalThis.HFAdapt = { elsewhere };
  const arabic = /[ء-ي]{2}/;
  new MutationObserver((records) => {
    if (busy) return;
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (n.nodeType === 1 && (n.hasAttribute("data-hf-word") || n.hasAttribute("data-hf-end") || n.id === "hf-adapt-css" || (n.id || "").startsWith("hifz-focus"))) continue;
        if (arabic.test(n.textContent || "")) return soon(SETTLE_MS);
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  soon(300);
})();

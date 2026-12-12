// Is the extension behind this page's scripts still there? When the extension is reloaded
// or updated, the scripts it put in pages that were already open are left behind: they keep
// running, but every word to the extension (chrome.runtime, chrome.storage) now throws
// instead of answering. This is the one place that knows: the other page scripts send their
// messages and read and write their settings through it, so a left-behind script goes quiet
// instead of filling the extension's error list, and can say so on the page (the bar on
// quran.com asks for the page to be reloaded).
// A plain script, first in every list of page scripts (globalThis.HFAlive).
(function (scope) {
  if (scope.HFAlive) return;
  const WATCH_MS = 4000;
  const leaving = [];
  let gone = false;

  const there = () => {
    try {
      return !!chrome.runtime.id;
    } catch {
      return false;
    }
  };

  // True while the extension is there. The first time it isn't, everything that asked to be
  // told (onGone) is told, once.
  function ok() {
    if (gone) return false;
    if (there()) return true;
    gone = true;
    clearInterval(watch);
    for (const leave of leaving.splice(0)) {
      try {
        leave();
      } catch {}
    }
    return false;
  }
  // Looked at now and then, and just before the page's own handlers see a press or a key.
  const watch = setInterval(ok, WATCH_MS);
  for (const type of ["pointerdown", "keydown", "visibilitychange"]) addEventListener(type, ok, true);

  // run() as it is while the extension is there; `otherwise` once it is gone.
  function ask(run, otherwise) {
    if (!ok()) return Promise.resolve(otherwise);
    try {
      return Promise.resolve(run()).catch((error) => {
        if (ok()) throw error;
        return otherwise;
      });
    } catch (error) {
      return ok() ? Promise.reject(error) : Promise.resolve(otherwise);
    }
  }

  scope.HFAlive = {
    ok,
    onGone: (leave) => (gone ? leave() : leaving.push(leave)),
    send: (msg) => ask(() => chrome.runtime.sendMessage(msg), undefined),
    // Settings: what is stored, or (gone) the defaults that were asked for.
    get: (keys) => ask(() => chrome.storage.local.get(keys), keys && typeof keys === "object" && !Array.isArray(keys) ? { ...keys } : {}),
    set: (items) => ask(() => chrome.storage.local.set(items), undefined),
    // The address of one of the extension's files, or one that fetches nothing.
    url(file) {
      try {
        if (ok()) return chrome.runtime.getURL(file);
      } catch {
        ok();
      }
      return "about:invalid";
    },
  };
})(globalThis);

// How a tab or an extension page reaches the listener: a port to the background worker,
// which opens the listening tab if it has to and passes everything through to
// listen/listener.js. A plain script (globalThis.HFListen).
(function (scope) {
  // Returns { send(msg), close() }. `onMessage` gets everything the listener says. `onClose`
  // is called if the listener goes away: its tab was closed, or the listening page
  // couldn't be reached (then an { type: "error", cmd: null } message comes first).
  function connect(onMessage, onClose) {
    let port;
    try {
      port = chrome.runtime.connect({ name: "hf-listen" });
    } catch {
      // The extension was reloaded or updated under this page: there is no listener to reach.
      if (onClose) setTimeout(onClose, 0);
      return { send() {}, close() {} };
    }
    let closed = false;
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(() => {
      if (!closed && onClose) onClose();
      closed = true;
    });
    return {
      send(msg) {
        if (closed) return;
        try {
          port.postMessage(msg);
        } catch {}
      },
      close() {
        closed = true;
        port.disconnect();
      },
    };
  }

  // Follows the listener's status messages while the model gets ready. take(msg) returns
  //   { phase: "connecting" | "downloading" | "opening" | "ready", done, total (bytes),
  //     percent (0 to 100), left (seconds, or null while that can't be told) }
  // "downloading" is only said while something is really being downloaded: when the model
  // is already on this computer the SDK reports it whole at once. now() is given by tests.
  const SPEED_MS = 8000; // the speed is taken over the last few seconds
  const TELL_MS = 1500; // and not told from less than this
  function progress(now = () => performance.now()) {
    const at = { phase: "connecting", done: 0, total: 0, percent: 0, left: null };
    let seen = []; // [time, bytes done]
    return function take(msg) {
      if (!msg || msg.type !== "status") return { ...at };
      if (msg.stage === "download" && msg.total > 0) {
        const t = now();
        const done = Math.max(0, Math.min(msg.done || 0, msg.total));
        if (done < at.done || msg.total !== at.total) seen = []; // started over
        Object.assign(at, { done, total: msg.total, percent: Math.floor((done / msg.total) * 100), left: null });
        at.phase = done < msg.total ? "downloading" : "opening";
        seen.push([t, done]);
        while (seen.length > 2 && t - seen[1][0] >= SPEED_MS) seen.shift();
        const [t0, d0] = seen[0];
        if (at.phase === "downloading" && t - t0 >= TELL_MS && done > d0) at.left = Math.ceil((((msg.total - done) / (done - d0)) * (t - t0)) / 1000);
      } else if (msg.stage === "model" || msg.stage === "text") {
        Object.assign(at, { phase: "opening", left: null });
      } else if (msg.stage === "ready") {
        Object.assign(at, { phase: "ready", percent: 100, left: null });
      }
      return { ...at };
    };
  }

  scope.HFListen = { connect, progress };
})(globalThis);

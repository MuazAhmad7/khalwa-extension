// The listening page out of sight: an offscreen document of the extension's with the
// listening page (BRIDGE_URL) in a frame, instead of a pinned tab. The extension's
// listen/listener.js runs inside the frame as it does in the tab. Nothing outside a frame can
// open a port into it, so when the background worker wants one it says so here, this page
// passes the word into the frame, and the listener connects back to the worker.
// When this is used, and when the tab still is: background.js, "The listening page out of sight".
import { BRIDGE_URL } from "../shared.js";

const frame = document.getElementById("page");
const origin = new URL(BRIDGE_URL).origin;
frame.src = BRIDGE_URL;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "hiddenDial" && typeof msg.id === "string" && frame.contentWindow) frame.contentWindow.postMessage({ hf: 1, dial: msg.id }, origin);
  return false;
});

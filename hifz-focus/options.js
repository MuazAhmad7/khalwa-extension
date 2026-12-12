import { DEFAULTS, MARK_SVG, applyTheme, getSettings, isLocked, parseDomainList } from "./shared.js";

const $ = (id) => document.getElementById(id);
$("brand").innerHTML = `${MARK_SVG}Khalwa`;
let wasLocked = null;

async function load() {
  const s = await getSettings();
  applyTheme(s.theme);
  const locked = isLocked(s);
  // Only refill the boxes on first load or when the lock flips, so typing isn't overwritten.
  if (wasLocked === null || wasLocked !== locked) {
    $("blocklist").value = s.blocklist.join("\n");
    $("allowlist").value = s.allowlist.join("\n");
  }
  wasLocked = locked;
  for (const id of ["blocklist", "allowlist", "save", "reset"]) $(id).disabled = locked;
  $("lockBanner").hidden = !locked;
}

function flash(text) {
  $("saved").textContent = text;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => ($("saved").textContent = ""), 2500);
}

$("save").addEventListener("click", async () => {
  if (isLocked(await getSettings())) return load();
  const blocklist = parseDomainList($("blocklist").value);
  const allowlist = parseDomainList($("allowlist").value);
  await chrome.storage.local.set({ blocklist, allowlist });
  $("blocklist").value = blocklist.join("\n");
  $("allowlist").value = allowlist.join("\n");
  flash(`Saved: ${blocklist.length} blocked, ${allowlist.length} allowed`);
});

$("reset").addEventListener("click", async () => {
  if (isLocked(await getSettings())) return load();
  await chrome.storage.local.set({ blocklist: DEFAULTS.blocklist, allowlist: DEFAULTS.allowlist });
  $("blocklist").value = DEFAULTS.blocklist.join("\n");
  $("allowlist").value = DEFAULTS.allowlist.join("\n");
  flash("Defaults restored");
});

chrome.storage.onChanged.addListener((_c, area) => {
  if (area === "local") load();
});

setInterval(load, 5000);
load();

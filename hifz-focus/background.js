// The background worker does two jobs.
//
// 1. Blocking. Focus is on when any of these is true:
//      - a sprint is running,
//      - you ended a sprint early and the cool-down hasn't run out,
//      - auto mode is on, a quran.com tab is open, and you're not on an earned break.
//    While it's on, a declarativeNetRequest rule redirects blocked sites to blocked.html,
//    and tabs already sitting on a blocked site are sent there too.
//
// 2. Goals and sprints. The popup and the quran.com page send messages here
//    (start a sprint, mark an ayah, end it...) and this is the only place that
//    changes that state, so every screen stays in step.

import {
  BRIDGE_URL,
  BRIDGE_HOST,
  LISTEN_HIDDEN,
  cooldownMinutes,
  QURAN_DOMAIN,
  QURAN_TAB_PATTERNS,
  TRANSLATION,
  breakMinutes,
  dayString,
  getSettings,
  inCooldown,
  isBlockedUrl,
  isQuranHost,
  onBreak,
  surahPlain,
  surahIndopak,
  surahTajweed,
  surahText,
  surahTotal,
  surahTranslation,
  yesterdayString,
} from "./shared.js";

const RULE_ID = 1;
const ALARM_COOLDOWN = "session-end";
const ALARM_BREAK = "break-end";
const BLOCKED_PAGE = chrome.runtime.getURL("blocked.html");

// ---------- Blocking ----------

async function quranTabOpen() {
  const tabs = await chrome.tabs.query({ url: QURAN_TAB_PATTERNS });
  return tabs.length > 0;
}

function buildRule(settings) {
  const condition = {
    // Capture the host so the blocked page can say which site was blocked.
    regexFilter: "^https?://([^/?#:]+).*$",
    resourceTypes: ["main_frame"],
  };
  if (settings.strict) {
    condition.excludedRequestDomains = [...new Set([QURAN_DOMAIN, BRIDGE_HOST, ...settings.allowlist])];
  } else {
    const domains = settings.blocklist.filter((d) => !isQuranHost(d));
    if (domains.length === 0) return null;
    condition.requestDomains = domains;
  }
  return {
    id: RULE_ID,
    priority: 1,
    action: {
      type: "redirect",
      redirect: { regexSubstitution: `${BLOCKED_PAGE}?site=\\1` },
    },
    condition,
  };
}

async function applyRule(active, settings) {
  const rule = active ? buildRule(settings) : null;
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [RULE_ID],
    addRules: rule ? [rule] : [],
  });
}

function blockedPageFor(url) {
  let site = "";
  try {
    site = new URL(url).hostname;
  } catch {}
  return `${BLOCKED_PAGE}?site=${encodeURIComponent(site)}`;
}

// Tabs that were already open on a blocked site (or got there without a fresh
// page load, e.g. the back button) are not caught by the rule, so move them.
async function sweepTabs(settings) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs
      .filter((t) => t.url && isBlockedUrl(t.url, settings))
      .map((t) => chrome.tabs.update(t.id, { url: blockedPageFor(t.url) }).catch(() => {}))
  );
}

async function setAlarm(name, when) {
  if (when) await chrome.alarms.create(name, { when });
  else await chrome.alarms.clear(name);
}

// Before 3.8.1 sites were also blocked whenever quran.com was open, and that default could
// not be told apart from a choice. It is now a setting that starts off, so the first run of
// this version turns it off once; anyone who wants it can turn it back on.
const SETTINGS_REV = 1;
let migrated = false;
async function migrate() {
  if (migrated) return;
  const { settingsRev } = await chrome.storage.local.get({ settingsRev: 0 });
  if (settingsRev < SETTINGS_REV) await chrome.storage.local.set({ autoMode: false, breakUntil: 0, settingsRev: SETTINGS_REV });
  migrated = true;
}

async function evaluate() {
  await migrate();
  const settings = await getSettings();
  const now = Date.now();
  const cooling = inCooldown(settings, now);
  const breaking = onBreak(settings, now);

  await setAlarm(ALARM_COOLDOWN, cooling ? settings.sessionEnd : 0);
  await setAlarm(ALARM_BREAK, breaking ? settings.breakUntil : 0);
  const expired = {};
  if (!cooling && settings.sessionEnd !== 0) expired.sessionEnd = 0;
  // A break only means something while "While quran.com is open" is on.
  if ((!breaking || !settings.autoMode) && settings.breakUntil !== 0) expired.breakUntil = 0;
  if (Object.keys(expired).length) await chrome.storage.local.set(expired);

  const sp = settings.sprint;
  const active = !!sp || cooling || (settings.autoMode && !breaking && (await quranTabOpen()));
  await applyRule(active, settings);
  if (active) await sweepTabs(settings);

  const badge = sp ? `${sp.done - sp.from + 1}/${sp.to - sp.from + 1}` : cooling ? "WAIT" : active ? "ON" : "";
  await chrome.action.setBadgeText({ text: badge });
  if (badge) {
    await chrome.action.setBadgeBackgroundColor({ color: sp ? "#17875a" : "#1d1d1f" });
    await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  }
}

// Run evaluations one at a time; collapse bursts of events into one extra run.
let running = null;
let again = false;
function schedule() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      try {
        await evaluate();
      } catch (err) {
        console.error("Khalwa:", err);
      }
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.tabs.onRemoved.addListener(schedule);
chrome.tabs.onUpdated.addListener((_tabId, change) => {
  if (change.url || change.status === "complete") schedule();
});
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") schedule();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_COOLDOWN || alarm.name === ALARM_BREAK) schedule();
});

// ---------- The toolbar button ----------
// On a website the button opens the glass panel on the page (panel.js) instead of
// Chrome's popup window, which can't be anything but a solid square. Where the panel
// can't run (Chrome's own pages, the Web Store, a tab that was open before Khalwa
// loaded) it opens the popup.

const onWeb = (url) => /^https?:\/\//i.test(url || "");
function routeAction(tabId, url) {
  chrome.action.setPopup({ tabId, popup: onWeb(url) ? "" : "popup.html" }).catch(() => {});
}
async function routeAll() {
  for (const t of await chrome.tabs.query({})) routeAction(t.id, t.url);
}
chrome.runtime.onInstalled.addListener(routeAll);
chrome.runtime.onStartup.addListener(routeAll);
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === "loading") routeAction(tabId, tab.url);
});
chrome.action.onClicked.addListener(async (tab) => {
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "hf-panel" });
    if (res && res.ok) return;
  } catch {}
  await chrome.action.setPopup({ tabId: tab.id, popup: "popup.html" }).catch(() => {});
  chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
});

// The panel can't open the settings page itself (content scripts can't).
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "openOptions") chrome.runtime.openOptionsPage();
  return false;
});

// ---------- Goals and sprints ----------

const int = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : NaN);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fail = (message) => {
  throw new Error(message);
};

function checkChapter(v) {
  const chapter = int(v);
  if (!(chapter >= 1 && chapter <= 114)) fail("Pick a surah.");
  return chapter;
}

// Each handler takes the current settings and returns just the keys to change.
const handlers = {
  // Typed in the popup: which surah, how much is memorized, where the goal is.
  setPlan(s, msg) {
    if (s.sprint) fail("Finish or end your session first.");
    const chapter = checkChapter(msg.chapter);
    const total = surahTotal(chapter);
    const memorized = clamp(int(msg.memorized) || 0, 0, total);
    const goal = clamp(int(msg.goal) || total, Math.max(1, memorized), total);
    return { plan: { chapter, memorized, goal }, last: null };
  },

  // A surah chosen in the surah list: it becomes the one in hand, with what was memorized
  // of it before and the whole surah as its goal.
  openSurah(s, msg) {
    const chapter = checkChapter(msg.chapter);
    if (s.plan && s.plan.chapter === chapter) return {};
    if (s.sprint) fail("Finish or end your session first.");
    const total = surahTotal(chapter);
    const memorized = clamp(int((s.progress || {})[chapter]) || 0, 0, total);
    return { plan: { chapter, memorized, goal: total }, last: null };
  },

  // What the engine read in an ayah just recited (recite.js). With nothing heard
  // differently the ayah's earlier marks go; otherwise these replace them. Each flag gets
  // its word's text, for the lists.
  async saveMark(s, msg) {
    const chapter = checkChapter(msg.surah);
    const ayah = int(msg.ayah);
    if (!(ayah >= 1 && ayah <= surahTotal(chapter))) fail("No such ayah.");
    const marks = { ...(s.marks || {}) };
    const mine = { ...(marks[chapter] || {}) };
    const flags = msg.mark && Array.isArray(msg.mark.flags) ? msg.mark.flags.slice(0, 40) : [];
    if (!flags.length) {
      if (!mine[ayah]) return {};
      delete mine[ayah];
    } else {
      const text = await surahText(chapter).then((t) => String(t[ayah] || "").split(/\s+/).filter(Boolean), () => []);
      const fits = text.length === int(msg.mark.words);
      mine[ayah] = {
        tone: msg.mark.tone === "red" ? "red" : "amber",
        words: int(msg.mark.words) || 0,
        at: Date.now(),
        // The set it was read at, when the reciter chose one that catches more (its card says so).
        ...(["balanced", "sensitive", "very_sensitive"].includes(msg.mark.set) ? { set: msg.mark.set } : {}),
        flags: flags.map((f) => ({ ...f, text: fits ? text[f.word] || "" : "" })),
      };
    }
    if (Object.keys(mine).length) marks[chapter] = mine;
    else delete marks[chapter];
    return { marks };
  },

  clearMarks(s, msg) {
    const chapter = checkChapter(msg.surah);
    if (!(s.marks || {})[chapter]) return {};
    const marks = { ...s.marks };
    delete marks[chapter];
    return { marks };
  },

  // "I know up to here" on the page.
  setMemorized(s, msg) {
    if (s.sprint) fail("Finish or end your session first.");
    const chapter = checkChapter(msg.chapter);
    const total = surahTotal(chapter);
    const memorized = clamp(int(msg.ayah) || 0, 0, total);
    const same = s.plan && s.plan.chapter === chapter;
    const goal = same ? Math.max(s.plan.goal, memorized) : total;
    return { plan: { chapter, memorized, goal }, last: null };
  },

  // Either `count` ayahs from where you are, or up to a specific ayah (`to`) picked on the page.
  startSprint(s, msg, now) {
    if (s.sprint) fail("A session is already running.");
    let plan = s.plan;
    if (msg.chapter != null) {
      const chapter = checkChapter(msg.chapter);
      if (!plan || plan.chapter !== chapter) plan = { chapter, memorized: 0, goal: surahTotal(chapter) };
    }
    if (!plan) fail("Set a goal first.");
    plan = { ...plan };
    const total = surahTotal(plan.chapter);
    const from = plan.memorized + 1;
    let to;
    if (msg.to != null) {
      to = clamp(int(msg.to) || 0, 0, total);
      if (to < from) fail("You've already memorized that ayah.");
      if (to > plan.goal) plan.goal = to;
    } else {
      to = Math.min(plan.memorized + Math.max(1, int(msg.count) || 1), plan.goal);
      if (to < from) fail("You've reached your goal. Set a new one.");
    }
    return {
      plan,
      sprint: { chapter: plan.chapter, from, to, done: from - 1, startedAt: now },
      last: null,
      breakUntil: 0,
    };
  },

  // Make the running sprint longer or shorter by moving its last ayah. It can't end
  // before the ayah you're on, and going past the goal moves the goal with it.
  resizeSprint(s, msg) {
    const sp = s.sprint;
    if (!sp) fail("No session is running.");
    const to = clamp(int(msg.to) || 0, Math.max(sp.from, sp.done + 1), surahTotal(sp.chapter));
    if (to === sp.to) return {};
    const patch = { sprint: { ...sp, to } };
    if (s.plan && s.plan.chapter === sp.chapter && to > s.plan.goal) patch.plan = { ...s.plan, goal: to };
    return patch;
  },

  // Ayahs are marked in order, so only the next one counts. `through` marks a run of
  // ayahs in one go (when you practise several together on the page).
  markAyah(s, msg, now) {
    const sp = s.sprint;
    if (!sp) fail("No session is running.");
    if (int(msg.ayah) !== sp.done + 1) return {};
    const done = clamp(int(msg.through) || sp.done + 1, sp.done + 1, sp.to);
    if (done < sp.to) return { sprint: { ...sp, done } };
    return finishSprint(s, now);
  },

  // Take back the last ayah you marked. Right after a sprint finishes, this reopens it
  // as it was before the final mark (sites are blocked again until you finish).
  unmark(s) {
    const sp = s.sprint;
    if (sp) return { sprint: { ...sp, done: Math.max(sp.from - 1, sp.done - 1) } };
    const undo = s.last && s.last.undo;
    if (!undo) fail("Nothing to undo.");
    return { sprint: undo.sprint, plan: undo.plan, stats: undo.stats, sessionEnd: undo.sessionEnd, breakUntil: 0, last: null };
  },

  // Ending a session early: ayahs already marked still count, and that is all. With the
  // cool-down setting on it costs something: the streak resets and sites stay blocked a while.
  giveUp(s, _msg, now) {
    const sp = s.sprint;
    if (!sp) fail("No session is running.");
    const kept = sp.done - sp.from + 1;
    return {
      sprint: null,
      plan: s.plan ? { ...s.plan, memorized: Math.max(s.plan.memorized, sp.done) } : s.plan,
      stats: s.cooldown ? { ...s.stats, streak: 0, lastDay: "", totalAyahs: s.stats.totalAyahs + kept } : { ...s.stats, totalAyahs: s.stats.totalAyahs + kept },
      sessionEnd: s.cooldown ? now + cooldownMinutes(s) * 60_000 : 0,
      breakUntil: 0,
      last: { kind: "gaveUp", chapter: sp.chapter, from: sp.from, to: sp.to, done: sp.done, reset: !!s.cooldown, at: now },
    };
  },

  dismissLast() {
    return { last: null };
  },
};

function finishSprint(s, now) {
  const sp = s.sprint;
  const count = sp.to - sp.from + 1;
  const plan = { ...s.plan, memorized: Math.max(s.plan.memorized, sp.to) };

  const stats = { ...s.stats };
  stats.totalAyahs += count;
  stats.sprints += 1;
  const today = dayString(new Date(now));
  if (stats.lastDay !== today) {
    stats.streak = stats.lastDay === yesterdayString(new Date(now)) ? stats.streak + 1 : 1;
    stats.lastDay = today;
  }
  stats.best = Math.max(stats.best, stats.streak);

  return {
    sprint: null,
    plan,
    stats,
    sessionEnd: 0, // finishing a sprint also clears any cool-down
    breakUntil: s.autoMode ? now + breakMinutes(count) * 60_000 : 0,
    last: {
      kind: plan.memorized >= plan.goal ? "goalDone" : "done",
      chapter: sp.chapter,
      from: sp.from,
      to: sp.to,
      at: now,
      // Enough to put things back if the last mark was a mistake.
      undo: { sprint: sp, plan: s.plan, stats: s.stats, sessionEnd: s.sessionEnd },
    },
  };
}

// ---------- Listening (captions and reciting) ----------

// The listening model runs in a tab of its own: the listening page (BRIDGE_URL), with the
// extension's listen/listener.js running in it (or, where it may, out of sight: see "The
// listening page out of sight" below). A tab or page that wants to listen connects
// a port named "hf-listen" here; this opens the tab if it isn't open and passes the port's
// messages through, both ways. The tab is pinned and stays in the background, and
// listener.js asks for it to be closed when nobody has listened for a while.
const LISTEN_PORT = "hf-listen";
const LISTENER_WAIT_MS = 12000; // how long the tab gets to load and answer

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const onBridge = (tab) => !!tab && ((tab.url || "").startsWith(BRIDGE_URL) || (tab.pendingUrl || "").startsWith(BRIDGE_URL));

// When the extension is reloaded or updated, a listening tab from before is left with the
// old listener in it: nothing can reach it any more, it holds the model, and it can't ask
// to be closed. It is closed when the new worker starts and before another one is opened.
// (Only the pinned tab this extension opens: a tab somebody opened on that address by hand
// is theirs.)
async function closeStaleListeners(keep) {
  const tabs = await chrome.tabs.query({ pinned: true }).catch(() => []);
  for (const tab of tabs) if (tab.id !== keep && onBridge(tab)) await chrome.tabs.remove(tab.id).catch(() => {});
}

async function listenerTab() {
  const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
  if (id != null) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (onBridge(tab)) return id;
  }
  await closeStaleListeners();
  const tab = await chrome.tabs.create({ url: BRIDGE_URL, active: false, pinned: true });
  // A tab the browser discards to save memory would take the model with it.
  chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
  await chrome.storage.session.set({ listenerTab: tab.id });
  return tab.id;
}

// Whatever opens, moves or closes the listening page does it one at a time, so two clients
// arriving together share one page and nobody loses it while it moves.
let turn = Promise.resolve();
function inTurn(run) {
  const mine = turn.then(run);
  turn = mine.catch(() => {});
  return mine;
}
const ensureListenerTab = () => inTurn(listenerTab);
chrome.runtime.onInstalled.addListener(() => {
  inTurn(async () => {
    const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
    await closeStaleListeners(id);
  }).catch(() => {});
});

async function closeListenerTab() {
  const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
  if (id == null) return;
  await chrome.storage.session.remove("listenerTab");
  await chrome.tabs.remove(id).catch(() => {});
}

// ---------- The listening page out of sight ----------

// Instead of a pinned tab, the listening page can be a frame in a hidden page of the
// extension's own (an offscreen document, listen/hidden.html), with the same listener.js in
// it. Quran Lab allows that since 12 December 2026, for a key that names this extension.
//
// It is used only while Quran Lab's SDK isn't asking people about sharing recordings (the
// listening page's "sharing" says so; it never asks in local development). Its question
// comes up on the listening page after a take, and in a hidden page nobody would see it:
// while it may come, listening stays in the tab, which is brought into a small window for
// it. The page is asked once per browser session, and whatever goes wrong on the way (no
// offscreen pages in this browser, the page refusing to be framed, Quran Lab refusing the
// frame) means the tab, as before.
const HIDDEN_PAGE = "listen/hidden.html";
const BACK_PORT = "hf-listen-back:";
const HIDDEN_WAIT_MS = 8000; // how long the hidden page gets to load and connect
const SHARING_WAIT_MS = 16000; // and to say whether the SDK asks about sharing
const HIDDEN_AGAIN_MS = 10 * 60000; // after it couldn't be reached or opened, it is tried again
// The SDK never answering there is how a refusal looks: Quran Lab's own frame only loads
// under pages its key names, and until the key names this extension the SDK waits for a
// frame that never comes. That costs every waiting second again, so it is tried once a day.
const HIDDEN_REFUSED_MS = 24 * 3600000;
const dials = new Map(); // a port asked of the hidden listener -> who takes it

const hiddenThere = async () => !!chrome.offscreen && (await chrome.offscreen.hasDocument().catch(() => false));
async function openHidden() {
  if (await hiddenThere()) return;
  await chrome.offscreen.createDocument({
    url: HIDDEN_PAGE,
    reasons: ["IFRAME_SCRIPTING", "WORKERS"],
    justification: "Holds the page that runs the listening model for Quran recitation, and passes it the sound a tab is listening to.",
  });
}
async function closeHidden() {
  if (await hiddenThere()) await chrome.offscreen.closeDocument().catch(() => {});
}

// A port to the listener in the hidden page: asked for through the page around it, and the
// listener connects back (see below). Asked again until the frame has loaded.
async function hiddenPort() {
  const until = Date.now() + HIDDEN_WAIT_MS;
  while (Date.now() < until) {
    const id = crypto.randomUUID();
    const port = await new Promise((resolve) => {
      dials.set(id, resolve);
      chrome.runtime.sendMessage({ type: "hiddenDial", id }).catch(() => {});
      setTimeout(() => resolve(null), 400);
    });
    dials.delete(id);
    if (port) return port;
  }
  throw new Error("the hidden listening page did not connect");
}
chrome.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith(BACK_PORT)) return;
  const take = dials.get(port.name.slice(BACK_PORT.length));
  const from = port.sender || {};
  // Only the listening page inside the extension's own hidden page: a frame in a tab has a tab.
  if (!take || from.tab || !(from.url || "").startsWith(BRIDGE_URL)) return port.disconnect();
  take(port);
});

// What the hidden listener answers to one command, or null.
function hiddenAsk(port, cmd, waitMs) {
  return new Promise((resolve) => {
    const late = setTimeout(() => resolve(null), waitMs);
    port.onMessage.addListener((msg) => {
      if (!msg || msg.cmd !== cmd) return;
      clearTimeout(late);
      resolve(msg);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      resolve(null);
    });
    port.postMessage({ cmd });
  });
}

// May this browser session listen out of sight? Decided once, by asking the page itself.
// `listenHiddenWhy` keeps the reason, for the listening check page.
async function hiddenFits() {
  if (!LISTEN_HIDDEN || !chrome.offscreen) return false;
  const { listenHidden, listenHiddenAgain } = await chrome.storage.session.get(["listenHidden", "listenHiddenAgain"]);
  if (listenHidden === "yes") return true;
  if (listenHidden && !(listenHiddenAgain && Date.now() >= listenHiddenAgain)) return false;
  const { hiddenRefused } = await chrome.storage.local.get("hiddenRefused");
  if (hiddenRefused && Date.now() < hiddenRefused.until) {
    await chrome.storage.session.set({ listenHidden: "no", listenHiddenWhy: hiddenRefused.why, listenHiddenAgain: 0 });
    return false;
  }
  let why = "";
  let asks = false; // the SDK's own word that it asks here: that stands for the session
  let silent = false; // the SDK never answered
  try {
    await openHidden();
    const port = await hiddenPort();
    const says = await hiddenAsk(port, "sharing", SHARING_WAIT_MS);
    port.disconnect();
    silent = !says || (says.type === "error" && !!says.error && says.error.code === "no_answer");
    if (silent) why = "Quran Lab's SDK did not start inside the extension's page (does its key name chrome-extension://" + chrome.runtime.id + "?)";
    else if (says.type === "error") why = `${(says.error && says.error.code) || "error"}: ${(says.error && says.error.message) || ""}`.slice(0, 300);
    else if (!says.value || says.value.available !== false) {
      asks = true;
      why = "Quran Lab's SDK asks about sharing recordings here";
    }
  } catch (e) {
    why = String((e && e.message) || e);
  }
  await chrome.storage.session.set({ listenHidden: why ? "no" : "yes", listenHiddenWhy: why, listenHiddenAgain: why && !asks && !silent ? Date.now() + HIDDEN_AGAIN_MS : 0 });
  if (silent) await chrome.storage.local.set({ hiddenRefused: { until: Date.now() + HIDDEN_REFUSED_MS, why } });
  else if (hiddenRefused) await chrome.storage.local.remove("hiddenRefused");
  if (why) await closeHidden();
  return !why;
}

// The hidden listener's port for one client, or null when listening is in the tab.
async function hiddenListener() {
  if (!(await hiddenFits())) return null;
  try {
    await openHidden();
    return await hiddenPort();
  } catch (e) {
    await chrome.storage.session.set({ listenHidden: "no", listenHiddenWhy: String((e && e.message) || e), listenHiddenAgain: Date.now() + HIDDEN_AGAIN_MS });
    await closeHidden();
    return null;
  }
}

// From here on, this browser session listens in the tab.
async function leaveHidden(why) {
  await chrome.storage.session.set({ listenHidden: "no", listenHiddenWhy: why, listenHiddenAgain: 0 });
  await closeHidden();
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || sender.tab || !(sender.url || "").startsWith(BRIDGE_URL)) return false;
  // Nobody has listened for a while: the hidden page goes, and the model with it.
  if (msg.type === "listenerIdle") inTurn(closeHidden).catch(() => {});
  // The SDK may ask about sharing after all (the listener looks before every take), or its
  // question is already up where nobody sees it: listening goes to the tab.
  else if (msg.type === "listenerLeave" || (msg.type === "listenerSheet" && msg.open)) inTurn(() => leaveHidden("Quran Lab's SDK asks about sharing recordings here")).catch(() => {});
  return false;
});

// ---------- The listening page in a window of its own ----------

// Quran Lab's SDK asks people, in its own sheet on the listening page, whether to share
// recordings with Quran Lab. That page is a tab in the background, where nobody would see
// the question, so while the sheet is there the page stands in a small window at the bottom
// right of the browser. The settings row "Sharing recordings" opens the same window on
// Quran Lab's own switch. It is always the one listening page that moves: two of them
// wouldn't know of each other's answer.
const SHEET = { width: 400, height: 780 };
const SETTINGS = { width: 400, height: 520 };
const SHEET_EDGE = 22;

async function sheetBounds(wanted) {
  const size = { ...wanted };
  const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
  if (!w || w.state === "minimized" || !(w.width > 0)) return size;
  size.height = Math.max(420, Math.min(wanted.height, w.height - 2 * SHEET_EDGE));
  return { ...size, left: Math.max(0, Math.round(w.left + w.width - size.width - SHEET_EDGE)), top: Math.max(0, Math.round(w.top + w.height - size.height - SHEET_EDGE)) };
}

async function sheetWindow(what, size) {
  const bounds = await sheetBounds(size);
  const open = (extra) => chrome.windows.create({ ...what, type: "popup", focused: true, ...extra });
  // Chrome refuses a place that is mostly off the screen: then it chooses one itself.
  return open(bounds).catch(() => open(size));
}

async function showListener(view) {
  const hash = view ? `#${view}` : "";
  const size = view ? SETTINGS : SHEET;
  const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
  const tab = id == null ? null : await chrome.tabs.get(id).catch(() => null);
  if (!onBridge(tab)) {
    if (!view) return;
    const win = await sheetWindow({ url: BRIDGE_URL + hash }, size);
    const made = win.tabs && win.tabs[0];
    if (made) await chrome.storage.session.set({ listenerTab: made.id });
    return;
  }
  const win = await chrome.windows.get(tab.windowId);
  if (win.type === "popup") await chrome.windows.update(win.id, { state: "normal", focused: true });
  else await sheetWindow({ tabId: id }, size);
  if (view) await chrome.tabs.update(id, { url: BRIDGE_URL + hash });
}

// After the answer the window goes, and the listening page with it (the next time something
// listens, it opens in the background again). While somebody is using it, it only steps aside.
async function hideListener(busy) {
  const { listenerTab: id } = await chrome.storage.session.get("listenerTab");
  const tab = id == null ? null : await chrome.tabs.get(id).catch(() => null);
  if (!onBridge(tab) || /#sharing$/.test(tab.url || "")) return;
  const win = await chrome.windows.get(tab.windowId).catch(() => null);
  if (!win || win.type !== "popup") return;
  if (busy) await chrome.windows.update(win.id, { state: "minimized" });
  else await closeListenerTab();
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return false;
  if (msg.type === "openSharing") inTurn(() => showListener("sharing")).catch(() => {});
  else if (msg.type === "quranPage" && sender.tab && sender.frameId === 0) {
    // A page of another site that holds the Quran's text (adapt.js marked its words): it gets
    // the bar quran.com has. The rest of what the bar needs is on every page already.
    chrome.scripting.executeScript({ target: { tabId: sender.tab.id }, files: ["alive.js", "recite.js", "content.js"] }).catch(() => {});
  } else if (msg.type === "listenerSheet" && onBridge(sender.tab)) inTurn(() => (msg.open ? showListener() : hideListener(!!msg.busy))).catch(() => {});
  return false;
});

// A port to listener.js in the tab. Until the page has loaded there is nobody to take
// the port and it closes at once, so this tries again until the listener says hello.
async function listenerPort(tabId) {
  const until = Date.now() + LISTENER_WAIT_MS;
  while (Date.now() < until) {
    const port = chrome.tabs.connect(tabId, { name: LISTEN_PORT });
    const ok = await new Promise((resolve) => {
      const done = (v) => {
        port.onMessage.removeListener(hello);
        port.onDisconnect.removeListener(gone);
        resolve(v);
      };
      const hello = (msg) => msg && msg.type === "hello" && done(true);
      const gone = () => {
        void chrome.runtime.lastError;
        done(false);
      };
      port.onMessage.addListener(hello);
      port.onDisconnect.addListener(gone);
    });
    if (ok) return port;
    await pause(250);
  }
  throw new Error("no listener");
}

chrome.runtime.onConnect.addListener((client) => {
  if (client.name !== LISTEN_PORT) return;
  let listener = null;
  let closed = false;
  const early = []; // what the client says before the listener is reached (sound isn't kept)
  client.onMessage.addListener((msg) => {
    if (listener) listener.postMessage(msg);
    else if (msg && msg.cmd !== "audio") early.push(msg);
  });
  client.onDisconnect.addListener(() => {
    closed = true;
    if (listener) listener.disconnect();
  });
  (async () => {
    try {
      const port = (await inTurn(hiddenListener)) || (await listenerPort(await ensureListenerTab()));
      if (closed) return port.disconnect();
      listener = port;
      port.onMessage.addListener((msg) => {
        try {
          client.postMessage(msg);
        } catch {}
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (!closed) client.disconnect();
      });
      early.splice(0).forEach((msg) => port.postMessage(msg));
    } catch {
      // The page didn't load (not served, or offline): don't leave a broken tab behind.
      await closeListenerTab();
      if (closed) return;
      try {
        client.postMessage({ type: "error", cmd: null, error: { code: "bridge_unreachable", message: `The listening page at ${new URL(BRIDGE_URL).origin} did not answer` } });
      } catch {}
      client.disconnect();
    }
  })();
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "listenerIdle" || !sender.tab) return false;
  chrome.storage.session.get("listenerTab").then(({ listenerTab: id }) => {
    if (id === sender.tab.id) closeListenerTab();
  });
  return false;
});

// The panel on a site other than quran.com asks whether quran.com is open, and to go there.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || (msg.type !== "quranOpen" && msg.type !== "openQuran")) return false;
  (async () => {
    const [tab] = await chrome.tabs.query({ url: QURAN_TAB_PATTERNS });
    if (msg.type === "openQuran") {
      if (tab) {
        // `go`: take the open quran.com tab to that surah (the surah list).
        await chrome.tabs.update(tab.id, msg.go ? { active: true, url: `https://quran.com/${Math.max(1, Math.min(114, Number(msg.chapter) || 1))}?startingVerse=${Math.max(1, Number(msg.ayah) || 1)}` } : { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
      } else {
        const chapter = Math.max(1, Math.min(114, Number(msg.chapter) || 1));
        await chrome.tabs.create({ url: `https://quran.com/${chapter}?startingVerse=${Math.max(1, Number(msg.ayah) || 1)}` });
      }
    }
    return { ok: true, open: !!tab };
  })().then(sendResponse, () => sendResponse({ ok: false, open: false }));
  return true;
});

// The text of a surah for the captions (captions.js): asked for here because a page's own
// rules can stop a script in it from reaching quran.com's API.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "captionText") return false;
  const chapter = Number(msg.chapter);
  if (!(chapter >= 1 && chapter <= 114)) return false;
  // Plain is everyday spelling and IndoPak is the King Fahd Complex's IndoPak text; tajweed colors
  // belong to the Uthmani text only.
  const arabic = msg.script === "plain" ? surahPlain : msg.script === "indopak" ? surahIndopak : surahText;
  Promise.all([arabic(chapter), surahTranslation(chapter).catch(() => null), msg.tajweed && arabic === surahText ? surahTajweed(chapter).catch(() => null) : null]).then(
    ([arabic, translation, tajweed]) => sendResponse({ ok: true, arabic, translation, tajweed, translationName: TRANSLATION.name }),
    (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
  );
  return true;
});

// One message at a time, so two quick clicks can't both read the same state.
let queue = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = msg && handlers[msg.type];
  if (!handler) return false;
  const run = queue.then(async () => {
    const settings = await getSettings();
    const patch = await handler(settings, msg, Date.now());
    if (!patch || !Object.keys(patch).length) return;
    // What is memorized of the surah in hand is kept per surah too (with a running
    // session's marked ayahs), so the surah list can show every surah.
    const next = { ...settings, ...patch };
    if (next.plan) {
      const done = next.sprint && next.sprint.chapter === next.plan.chapter ? next.sprint.done : 0;
      const have = Math.max(next.plan.memorized, done);
      if ((next.progress || {})[next.plan.chapter] !== have) patch.progress = { ...(next.progress || {}), [next.plan.chapter]: have };
    }
    await chrome.storage.local.set(patch);
  });
  queue = run.catch(() => {});
  run.then(
    () => sendResponse({ ok: true }),
    (err) => sendResponse({ ok: false, error: err.message || String(err) })
  );
  return true;
});

// Chrome's popup: the screens from ui.js in the small window under the toolbar button.
// (On quran.com the button opens the same screens as glass on the page; see panel.js.)
import { QURAN_TAB_PATTERNS, applyTheme } from "./shared.js";
import { mount } from "./ui.js";

mount(document.getElementById("app"), {
  glass: globalThis.HFGlass ? HFGlass.sheet(document) : null,
  theme: (t) => applyTheme(t),
  quranOpen: async () => (await chrome.tabs.query({ url: QURAN_TAB_PATTERNS })).length > 0,
  async open(sprint) {
    const [tab] = await chrome.tabs.query({ url: QURAN_TAB_PATTERNS });
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url: `https://quran.com/${sprint.chapter}?startingVerse=${sprint.done + 1}` });
    }
    window.close();
  },
  options: () => chrome.runtime.openOptionsPage(),
  // A surah or an ayah chosen in the surah list: quran.com goes there.
  goTo(chapter, ayah) {
    chrome.runtime.sendMessage({ type: "openQuran", chapter, ayah, go: true }).catch(() => {});
    window.close();
  },
});

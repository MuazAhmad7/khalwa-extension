# Khalwa: the interface, piece by piece

Pictures of every piece of the extension as it looks in use, on Surah Al-Waqi'ah (56), for
showing people. Open `index.html` to see them all on one page.

- `pieces/`: each piece by itself, with a little of the page around it (glass needs something
  behind it, so there are no cut-outs on a transparent ground). 2x, for sharp use at any size.
- `in-the-page/`: the same moments as the whole browser window, 2880 x 1800.
- A name ending in `-dark` is the same piece on a dark page.

| Name | What it shows |
|---|---|
| `bar`, `bar-session` | The bar before a session and in one |
| `text-hidden`, `reciting` | The ayahs hidden to recite from memory, and the words coming back as they are heard |
| `card-heard`, `card-list` | A word that was heard differently, and the list of what to look at again |
| `card-first-wait` | The first wait, while the listening model downloads |
| `panel`, `panel-surahs`, `panel-settings` | The panel behind the toolbar button, on quran.com |
| `panel-other-site` | The same panel on any other website |
| `captions`, `captions-question` | Captions over a recitation, and the question that comes first |
| `blocked-site` | A blocked site during a session (whole window only) |
| `settings-page` | The blocked sites page (whole window only) |

## How they are made

`node tools/brand-ui.mjs` takes them all again from the real extension (a few minutes; give
names to retake only some, e.g. `node tools/brand-ui.mjs captions panel-dark`).

- The page behind the bar, the cards and the panel is the live quran.com.
- Listening is a stand-in model that "recites" what it is told, so no voice is needed.
- The marked word (the third word of 56:1, a natural lengthening held for about four counts
  instead of two) is an example put in by hand, with the rule the extension's own table gives
  that word. It is not a recording of anyone.
- The photo behind the captions and the dark panel is "Nasir al-Mulk Mosque - Shiraz" by
  Faraz ahanin, CC0, Wikimedia Commons.

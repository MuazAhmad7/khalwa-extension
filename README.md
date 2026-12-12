# Khalwa

A Chrome extension for memorizing the Quran without distraction. You set aside a Khalwa
session (khalwa, خلوة: seclusion, time set apart), pick its ayahs on quran.com, and
distracting sites stay blocked until you have memorized them.

Website: https://khalwa.ai

![The Khalwa panel during a session on Surah Al-Waqi'ah](brand/ui/pieces/panel.png)

## What it does

- **Sessions.** Choose a surah and a goal, begin a session of a few ayahs, and mark each one
  as you memorize it. The bar at the bottom of the page follows where you are.
- **Blocking.** The sites you list are blocked only while a session runs.
- **Reciting from memory.** Hide the ayahs and recite: the words come back as they are
  heard, and a card shows a word that was heard differently. Listening happens on your
  computer. Automatic feedback can be wrong, and it does not replace a teacher.
- **Captions.** When a video or audio player on any site plays a recitation, the ayah and
  its translation (Saheeh International) can be shown over it.

Pictures of every piece of the interface are in [`brand/ui`](brand/ui).

## What is in this repository

| Folder | What it is |
|---|---|
| `hifz-focus/` | The extension itself (Manifest V3, plain JavaScript, no build step). Its [README](hifz-focus/README.md) describes everything it does. The folder keeps the project's first name. |
| `bridge/` | The small web page that hosts Quran Lab's listening SDK for the extension. See its [README](bridge/README.md). |
| `website/` | The site at khalwa.ai. |
| `tests/` | End-to-end tests that drive the real extension in Chromium, and tests of the listening logic. |
| `tools/` | Scripts that build the store package, the site, the bundled Quran text and tables, and the pictures. |
| `store/`, `brand/` | The Chrome Web Store listing and pictures of the product. |

## Run it from source

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose
   the `hifz-focus` folder. Sessions, blocking and hiding work at once.
2. Listening (reciting and captions) uses Quran Lab's TajweedFormer through their SDK, which
   needs a key of your own. Get a free web key at https://sdk.quranlab.ai, then follow
   "Set up for development" in [`bridge/README.md`](bridge/README.md). The keys Khalwa is
   published with are not in this repository and work only for Khalwa's own addresses.

## Tests

The tests use [Playwright](https://playwright.dev) with Chromium. Install it once, tell the
tests where it is, then run one:

```bash
npm install -g playwright && npx playwright install chromium
export PLAYWRIGHT_PATH="$(npm root -g)/playwright"
node tests/listen/hidden-test.mjs hifz-focus bridge
```

The listening tests use a stand-in for the model (`tests/listen/stub-loader.js`), so they
need no key and no microphone. The header of each test file says how to run it.

## Licence

Khalwa's own code is under the [MIT licence](LICENSE). Some files in this repository belong
to others and keep their own terms; the MIT licence does not cover them:

- `hifz-focus/listen/madd-table.js` is made from Quran Lab's dataset
  quran-tajweed-phonetics and is distributed under the Quran-Lab No-Profit License 1.2
  ([`LICENSES/NPL-1.2.txt`](LICENSES/NPL-1.2.txt)): it may not be sold, and anything made
  from it stays under that licence.
- The listening model is not in this repository. It is Quran Lab's TajweedFormer, used
  through their SDK under their licence, which among other things does not allow putting a
  model-powered feature behind a payment.
- The fonts in `hifz-focus/fonts/` and the IndoPak text in `hifz-focus/text/` are the King
  Fahd Glorious Quran Printing Complex's and the Amiri Project's, unchanged, each under its
  maker's licence.
- The follower in `hifz-focus/listen/follow.js` is a port of parts of Taraweeh Live (MIT).
- The photos in `brand/photos/` are under the Unsplash License. Screenshots show quran.com,
  which belongs to its makers.

[`hifz-focus/NOTICE`](hifz-focus/NOTICE) and [`brand/credits.md`](brand/credits.md) give
the details and sources.

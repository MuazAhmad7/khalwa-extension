# Khalwa

A Chrome extension for memorizing the Quran without distraction. You set aside a Khalwa
session (khalwa, خلوة: seclusion, time set apart), pick its ayahs on quran.com, and
distracting sites stay blocked until you have memorized them.

Website: https://khalwa.ai

<p>
  <img src="brand/ui/pieces/panel.png" alt="The Khalwa panel during a session on Surah Al-Waqi'ah" width="400">
  <img src="brand/ui/pieces/panel-other-site.png" alt="The same panel on another website, in dark glass" width="400">
</p>

Khalwa does three things: it keeps you on the ayahs you set out to memorize, it listens
while you recite them from memory, and it shows the ayah when you listen to a recitation.

## Memorize

Choose a surah and a goal, then begin a session of a few ayahs. The ayahs of the session
stay bright and the rest of the page is dimmed. Press **Memorized** as you finish each one.
The sites you list (YouTube, social media, anything you choose) are blocked only while the
session runs, and open again when its ayahs are done.

<img src="brand/ui/pieces/bar-session.png" alt="The bar at the bottom of quran.com during a session" width="560">

The panel behind the toolbar button holds your progress in every surah:

<img src="brand/ui/pieces/panel-surahs.png" alt="The surah list with how much of each surah is memorized" width="640">

and the settings for blocking and listening:

<img src="brand/ui/pieces/panel-settings.png" alt="The settings: blocking and listening" width="340">

## Recite

Press the eye to hide the ayahs, turn the microphone on, and recite from memory. Khalwa
listens and follows you on the page: each word comes back as you recite it, the page
scrolls with you, and if you move to another surah it goes there with you.

<img src="brand/ui/pieces/reciting.png" alt="The bar while listening to a recitation" width="560">

After each ayah you recite from beginning to end, a word that was heard differently from
what the ayah has gets a quiet mark. Point at it and a card shows what was heard and what
the ayah has there; for a long vowel, it shows about how many counts were heard against the
counts of its rule. What is marked is kept in a list to look at again, until you recite
that ayah with nothing to mark.

<p>
  <img src="brand/ui/pieces/card-heard.png" alt="A long vowel that was held for about four counts where the ayah has two" width="400">
  <img src="brand/ui/pieces/card-list.png" alt="The list of what to look at again" width="400">
</p>

The listening runs on your own computer, with Quran Lab's TajweedFormer model, which is
downloaded once (about 55 MB). **Automatic feedback can be wrong. It does not replace a
teacher.**

## Listen

When a video, a live stream or an audio player on any website plays a recitation, Khalwa
can show the ayah being recited over it: the Arabic with the current word lit, its
translation (Saheeh International), and the surah and ayah number. Nothing is shown for
anything that is not Quran. It is off until you turn it on; the first video whose title
mentions Quran asks once.

![The ayah and its translation over a video of a recitation](brand/ui/pieces/captions.png)

The captions come in four styles and four Arabic scripts (Uthmani, IndoPak, Amiri and
plain), with tajweed colors if you want them.

Pictures of every piece of the interface, in light and dark, are in [`brand/ui`](brand/ui).
The marked word in these pictures is an example; the page behind the interface is quran.com.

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
- The photos in `brand/photos/` are under the Unsplash License, and `plants.jpg` under the
  Pexels License. Screenshots show quran.com and YouTube, which belong to their makers.

[`hifz-focus/NOTICE`](hifz-focus/NOTICE) and [`brand/credits.md`](brand/credits.md) give
the details and sources.

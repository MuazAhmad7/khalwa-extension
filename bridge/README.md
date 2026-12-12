# Khalwa listening page

A Chrome extension can't run Quran Lab's listening model itself: the SDK is hosted code and
its key is tied to a website. This small page hosts the SDK. When something needs to listen,
the extension opens the page in a pinned background tab, and a script of the extension
running in that tab (`hifz-focus/listen/listener.js`) passes audio in and the model's output
out. The page decides nothing about what was recited; that happens in the extension. The tab
closes by itself after two minutes with nothing listening.

Quran Lab's frame only starts under pages its key names. Until 12 December 2026 that could
only be a website, so the page had to be a tab of its own (asked of Quran Lab in
https://github.com/Quran-Lab/tajweedformer-web/issues/4). Now a web key also takes
`chrome-extension://<id>`, and the extension can hold this page in a frame of a hidden page
of its own (`hifz-focus/listen/hidden.html`): the key lists both origins, and this page must
allow that extension as a frame ancestor. The page's `sharing` command tells the extension
whether the SDK is asking people about sharing recordings; while it is, the extension keeps
to the tab, because the SDK's question has to be seen. See the extension's README,
"Out of sight instead of a tab".

## Set up for development

1. Get a web key at https://sdk.quranlab.ai (sign in, accept the licence, create a web app).
   Give it the origin `http://localhost:*`.
2. Copy `config.example.js` to `config.js` (git-ignored) and put the key in it.
3. Serve this folder on port 8765:

   ```bash
   python3 -m http.server 8765 --directory bridge
   ```

4. Reload the extension, then open `chrome-extension://<its id>/listen/check.html` and press
   Run check.

## Going public

Host this folder on an https address, make a production key for that origin, and set the
address in `hifz-focus/shared.js` (`BRIDGE_URL`) and in the manifest's content script for
`listen/listener.js`.

## Terms

The model is Quran Lab's TajweedFormer, used through their SDK under the Quran-Lab No-Profit
License: free only, never bundled or extracted, and its output is never a religious ruling.

## Online

The same page is served to everybody at https://khalwa.ai/listen/ (the site's first address,
https://khalwa.up.railway.app/listen/, still answers and the key allows both), with a production key
that only works there (`config.production.js`, git-ignored; a production key refuses localhost, and the
development key refuses the website).

- `python3 -I tools/build-site.py` puts the website and this page together in `deploy/site/`, then
  `cd deploy/site && railway up --ci --service khalwa` puts it online. Never upload from `website/`
  alone: that takes the listening page away from everybody who uses the extension.
- `python3 -I tools/build-store.py` makes `deploy/khalwa-<version>.zip`: the extension with the online
  page's address in place of `http://localhost:8765/`. The folder `hifz-focus/` itself stays on localhost.

Quran Lab's question about sharing recordings comes up by itself on this page, at the end of a good
recitation, from the third or fourth visit on. The page is a tab in the background, so `bridge.js` tells the
extension when the question is there (`{type: "sheet", open}`), and the extension moves this same tab into a
small window at the bottom right of the browser until it is answered (`showListener` and `hideListener` in
`hifz-focus/background.js`). `#sharing` on the address shows Quran Lab's own sharing switch instead: the
settings row "Sharing recordings" opens it. A development key never asks. The answer is always the person's:
nothing here may answer, delay or hide the question.

## Test

- `node tests/listen/plumbing-test.mjs hifz-focus bridge <folder for screenshots>` runs the whole
  path in Chromium against a stand-in for the SDK (no key, nothing sent to Quran Lab; it serves
  its own copy of this page, so a bridge running on port 8765 is left alone).
- `node tests/listen/real-extension.mjs hifz-focus bridge <profile folder> <folder for screenshots>`
  runs the extension's listening check against the real SDK with the key in `config.js`.
- `node tests/listen/record.mjs bridge <profile folder> tests/listen/fixtures` reads the expected
  sounds of every ayah and the model's rows for its sample clips through the SDK into a
  git-ignored folder, and `node tests/listen/follow-test.mjs` then tests the follower
  (`hifz-focus/listen/follow.js`: which ayah and word is being recited) on them.
- `node tests/listen/real-follow.mjs hifz-focus bridge <profile folder>` plays the model's clip
  of 112:1 through the extension and prints the words it followed.
- `node tests/listen/real-page.mjs bridge <profile folder> <report file>` runs this page alone.
- `node tests/extension/recite.mjs hifz-focus bridge <folder for screenshots>` tests the microphone
  button on quran.com, `node tests/extension/wait.mjs hifz-focus bridge <folder for screenshots>`
  the first wait for the model, with a stand-in that takes its time, `node tests/extension/captions.mjs hifz-focus bridge <folder for screenshots>`
  the captions on a local page with a video, `node tests/extension/feedback.mjs hifz-focus bridge
  <folder for screenshots>` hiding, reciting and the marks of what was heard differently (with
  Quran Lab's published engine readings), and `node tests/extension/panel.mjs hifz-focus
  <folder for screenshots>` the glass panel on a site that isn't quran.com. All use the
  stand-in model and their own ports, so a bridge served on 8765 is left alone.
- `node tests/extension/sharing.mjs hifz-focus bridge <folder for screenshots>` tests the small window for
  Quran Lab's question and the settings row, with a stand-in for the question.
- With the same three arguments (`hifz-focus bridge <folder for screenshots>`): `tests/extension/audio.mjs`
  (captions on audio players, also ones that play an ayah per clip), `drag.mjs` (moving the bar,
  panel and captions), `tail.mjs` (when an ayah is read, the "wasn't checked" note, how much is
  marked) and `anysite.mjs` (another website's page of the Quran gets the bar and the marks).
- `node tests/extension/update.mjs hifz-focus <a new, empty folder>` is the only one with a
  different second argument: it empties that folder. It refuses a folder that holds anything
  but its own browser profile.
- `node tests/listen/progress-test.mjs` checks how the first wait for the model is told (connecting, downloading, opening).
- `node tests/listen/engine-test.mjs` runs Quran Lab's engine vectors through `hifz-focus/listen/engine.js`.
- `python3 -I tools/build-madd-table.py <folder with Quran Lab's dataset> tests/listen/fixtures` makes
  `hifz-focus/listen/madd-table.js` (what each long vowel has), checking it against the model's reference
  and the engine vectors. It is only run again when the dataset or the model's vocabulary changes.

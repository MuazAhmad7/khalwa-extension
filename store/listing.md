# Khalwa in the Chrome Web Store: what to fill in

Dashboard: https://chrome.google.com/webstore/devconsole. Upload `deploy/khalwa-4.9.0.zip`
(made by `python3 -I tools/build-store.py`), then copy the fields below. The pictures are in
this folder (made by `node tools/store-pictures.mjs`).

## Store listing

**Title and summary** come from the extension itself.

**Description**

```
Khalwa helps you memorize the Quran a few ayahs at a time, on quran.com and on other websites that show the Quran as text.

Pick a surah, choose how many ayahs to memorize now, and begin a Khalwa session. The sites that distract you stay closed until you finish.

- Memorize: see what you've memorized and which ayah is next, hide the ayahs, and recite them from memory. Every surah's progress is kept.
- Recite: turn on the microphone and the words come back as you say them. Words heard differently are marked: a letter, a vowel, or how long a vowel was held.
- Stay with it: choose which sites are blocked. A blocked site shows how many ayahs are left, with a way back.
- Captions (optional, off until you turn them on): when a video or an audio player plays a recitation, see the ayah and its translation, in Uthmani, IndoPak, Amiri or plain script.

Private: no account and no ads. Your progress stays in your browser. Your recitation is heard on your own computer, by Quran Lab's TajweedFormer model (it downloads once, about 57 MB). Recordings are only shared with Quran Lab if you say yes when it asks.

Automatic feedback can be wrong. It does not replace a teacher.

Khalwa is an independent project. It isn't made by quran.com or Quran Lab.
```

**Category:** Education. **Language:** English.

**Store icon:** `hifz-focus/icons/icon128.png`
**Screenshots:** `screenshot-1-session.png`, `screenshot-2-blocked.png`, `screenshot-3-recite.png`,
`screenshot-4-heard.png`, `screenshot-5-captions.png`, in this order. The store takes five at
most; `screenshot-6-website-dark.png` (the website's front page in the dark) is an extra to
swap in for one of them.
**Small promo tile:** `promo-small.png`. **Marquee promo tile:** `promo-marquee.png`
**Homepage URL:** https://khalwa.ai

## Privacy

**Single purpose**

```
Khalwa helps people memorize the Quran: it sets up short memorizing sessions on quran.com and other pages of the Quran, follows the recitation, and keeps distracting sites closed until the session is finished.
```

**storage**

```
Saves the user's memorizing goal, progress, sessions, settings and list of blocked sites in their own browser.
```

**tabs**

```
During a session, the extension needs the address of open tabs to compare it with the user's list of blocked sites, to return the user to the quran.com tab they already have open, and to open and close the page that listens to the recitation. Addresses are not saved or sent anywhere.
```

**scripting**

```
When a page on another website holds the Quran's text, the extension adds its own packaged scripts (alive.js, recite.js and content.js, the same ones that run on quran.com) to that tab, so the memorizing bar works there too. Only files inside the package are added, never code from the network.
```

**alarms**

```
Ends a break or a block at the right time, even when the extension's background worker is asleep.
```

**declarativeNetRequest**

```
Sends the sites on the user's block list to the extension's own "blocked" page while a session is running.
```

**Host permissions (all sites)**

```
The user chooses which sites are blocked, so this can be any site. Three other features also work on any site: the panel behind the toolbar button; the memorizing bar, which comes up on any page that shows the Quran as text (the page's Arabic text is compared, inside the browser, with a list of the Quran's words that ships in the package); and the optional captions, which show the ayah when a video or an audio player is reciting the Quran. Captions are off until the user turns them on. No page content or browsing history is collected.

One of the sites is our own, https://khalwa.ai/listen/. Quran Lab's speech model runs there, on the user's computer, as an ordinary web page without access to extension APIs. The packaged script listen/listener.js passes it sound and gets recognized sounds back as data. Following the ayah and showing the result happen in the packaged code (listen/follow.js, listen/engine.js).
```

**Remote code:** "No, I am not using remote code."

**Data usage.** Tick only **User activity**. Quran Lab's software on the listening page sends
anonymous daily totals and, only from people who agree, recordings of their recitation. (The list
has no entry for voice; this is the closest one.) Leave "Web history" unticked: addresses are
compared inside the browser and never saved or sent. Then tick the three statements underneath:
all three are true.

**Privacy policy URL:** https://khalwa.ai/privacy/

## Test instructions (for the reviewer)

```
No account needed.
1. Open https://quran.com/112. In the bottom bar press "Pick ayah", then click ayah 2.
2. Open youtube.com: our page shows instead, with the ayahs left.
3. Back on quran.com press "Memorized" twice. youtube.com opens again.
4. Press the microphone and recite Al-Ikhlas. The first time, a 57 MB model downloads.
Listening runs on our website (khalwa.ai/listen/) in a pinned background tab, without access to extension APIs. It only returns recognized sounds as data.
```

## Distribution

Free, public, all regions.

## After it is approved

Put the store address in the website's two "Add to Chrome" buttons (`#add-to-chrome` in
`website/index.html`), then build and upload the website (`tools/build-site.py`).

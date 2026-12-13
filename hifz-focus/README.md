# Khalwa

A Chrome extension for memorizing Quran on quran.com, and on other websites that show the
Quran as text. You set aside a Khalwa
session, pick its ayahs, and distracting sites stay blocked until you've memorized them.

## Install

1. Open `chrome://extensions` in Chrome (or Edge, Brave, Arc).
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `hifz-focus` folder.
4. Pin the extension so its icon and badge are visible.

If you had the earlier version loaded, click the reload arrow on its card instead.

## How it works

**1. Set your goal.** Click the extension icon and choose a surah, how far you've
memorized (0 if you're starting), and the ayah you want to reach. The goal defaults
to the whole surah. In the panel, **Memorized 84 of 96 ayahs** can be changed at any
time outside a session: type the number, or use the lines under it. There is one line
for each ayah: green for what is memorized, amber or red for an ayah with something to
look at again. Under the pointer the lines grow, the one it is on the most, and a label
names its ayah; a click (or a drag, or the arrow keys) sets what is memorized up to there.

**The surah list.** Click the surah's name. A list opens to the left of the panel (it
takes the screen in the popup): a search field, the surah in hand with how much of it is
memorized and its places to look at again, and every surah with its percent. Choosing a
surah makes it the one in hand, with what you had memorized of it (kept per surah), and
opens it on quran.com at the next ayah. A place to look at again opens that ayah.

**2. Begin a Khalwa session.** A session is called a Khalwa session (khalwa, خلوة:
seclusion, time set apart). In the popup or panel, type how many ayahs (or use **−** and
**+**; the size is remembered) and press **Begin**. The bar at the bottom of quran.com
has **Begin** too. Before there is a goal, its **Pick ayah** button lets you click an
ayah on the page: the one to reach, or the last one you know. (In the code and in storage a session is still called a sprint.)

**3. Memorize.** On the page, the ayahs in your session stay bright and the rest are
dimmed. The ayah you're on is outlined, finished ones turn green, and a flag marks
the last one. Press **Memorized** as you finish each ayah. The size of a running
session is changed in the panel (type it, or **−** and **+**). A session can't end before
the ayah you're on, and adding ayahs past your goal moves the goal with it.

**Practise several ayahs together.** The outline can cover more than one ayah. The
bar has one dot per ayah of the session: click a dot to stretch the outline to that
ayah (or Shift-click the ayah on the page), and click the same dot again to pull it
back. Stretch it forward and **Memorized** marks everything in the outline.

**Undo.** The arrow in the bar (or **Undo** in the popup) takes back the last ayah
you marked. If that mark finished the session, **Undo** on the "memorized" message
reopens the session as it was.

**4. Finish, or don't.**

| What happens | Result |
| --- | --- |
| You finish the session | Sites unlock straight away and stay open until you begin another. Your day streak goes up. |
| You end the session early | It just ends. The ayahs you marked still count, nothing stays blocked and your streak is kept. |
| You end it early with **Cool-down** turned on in settings | It asks first. Your streak resets to 0 and sites stay blocked for the cool-down (5 to 60 minutes, 15 to start with). Finishing a new session lifts that early. |
| You walk away | Sites stay blocked until you finish or end the session. |

## Hiding and reciting

**The eye** in the bar hides every ayah on the page, in a session or not. Click a hidden
ayah to look at it, and again to hide it. Turn the microphone on and the words come back
as you recite them, from the word you began at, and stay shown.

**The microphone** listens while you recite and follows you on the page: the word you
are on is lit, the page scrolls with you, and if you are reciting another surah the page
goes there and keeps listening. While it listens the button shows five bars that move
with your voice and the number of the ayah it is on (dimmed until it has heard you
there). During a session the rest of the surah is dimmed: the ayahs you recite come back
to full ink. Two quiet notes play when listening starts and stops.

**So it starts without a wait**, the listening model is opened ahead of time when
reciting is likely (the eye is turned on, a session is running, or the pointer is over
the microphone), it expects the ayah that is up next, and the microphone is heard from
the moment it is allowed: what you recite while the model is still getting ready is
kept and passed on.

**What was heard differently.** After each ayah you recite from its beginning to its
end, with a short pause after it, Quran Lab's engine reads the take with the model's own
thresholds. Where it heard something other than what the ayah has, the word gets a mark
(red for a letter, amber for a vowel or its length) and the ayah's end mark takes that
color; an ayah with nothing to mark gets a green end mark. **Automatic feedback can be
wrong. It does not replace a teacher.** Settings can turn the marks off or draw them as
dots, an underline or a highlight.

**The feedback card.** (It, the list, the "wasn't checked" note and the first-wait card are
the bar's own glass: a lit rim that bends the page, a softened middle, and glass wells for
**Heard** and **The ayah has**.) Point at a mark and a card comes up at the bottom right of the
window: the place, the word, a line that is typed out saying what kind of difference it
is, and two boxes, **Heard** and **The ayah has**.

**To look at again.** What was heard differently is kept, per surah, until that ayah is
recited with nothing to mark. The list button in the bar (beside the microphone, with a
count) opens the list for the surah on the page; a row goes to that word and shows its
card, and **Clear** forgets the surah's marks. The panel's lines and the surah list
show the same marks.

- Only checks the model's calibration lists as validated are shown, at its strictest
  set: letters, short vowels and their length, and lengthening (madd). Qalqalah, shadda
  and ghunna are not shown.
- **Lengthening.** For each long vowel the card says about how many counts were heard
  against the counts the ayah has there ("about 4 counts" against "2 counts", or "4 or 5
  counts"), names the rule, and says where the books state it, as Quran Lab's dataset
  cites it. What each long vowel has (its class, counts and rule) is a table made once
  from Quran Lab's dataset with `../tools/build-madd-table.py` and kept in
  `listen/madd-table.js`; the dataset itself is not in the project. The script checks
  the table against the model's reference on all 6,236 ayahs and against Quran Lab's
  engine vectors. On the vectors' clean clips (14 long vowels) nothing is marked.
- An ayah that was not recited from its start to its end in one go is not read, and
  nothing is marked on it. When that happens after a few seconds of reciting, a small card
  says so and why ("This ayah wasn't checked"), then leaves by itself.
- **When it is read.** An ayah is read once you rest after its last word, never while you
  are still reciting. If the last word could not be followed but your voice went on for
  about as long as the rest of the ayah takes at your own pace, the ayah is still read
  (`saidToEnd` in `listen/listener.js`). This was checked with the stand-in model in
  `../tests/extension/tail.mjs`, not yet with a voice.
- **How much is marked** (settings): **Careful** is Quran Lab's `strict` set and the one
  it gives as the default. By its own figures it catches a minority of slips (about a
  third of vowel mistakes, a quarter of vowel lengths, half of consonants) and rarely
  marks a correct recitation. **More** (`balanced`) and **Most** (`sensitive`) catch more
  and are wrong more often; a mark made with them says so on its card. The thresholds are
  Quran Lab's own and are not in this project.
- **Counting what you recite.** An ayah recited while hidden (not opened for a look) and
  read with nothing to mark counts as memorized: in a session it marks the session's next
  ayah; outside one it moves **Memorized** up, on your goal's surah, when it is the next
  ayah after what you have. Anything else is left for you to mark.
- Listening runs on your computer with Quran Lab's TajweedFormer model, in a pinned
  background tab that stays while quran.com may need it and closes two minutes after.
  The first use downloads the model (about 55 MB) once.
- **Out of sight instead of a tab (not published yet).** Since 12 December 2026 Quran Lab
  lets an extension embed the listening page, so it can be a frame in a hidden page of the
  extension's (`listen/hidden.html`, an offscreen document) with no tab at all. It is built
  and tested, and switched on only against a listening page on this computer
  (`LISTEN_HIDDEN` in `shared.js`; the public build leaves the page and the `offscreen`
  permission out, `HIDDEN_LISTENING` in `tools/build-store.py`). The background worker asks
  the page first whether Quran Lab's SDK is asking people about sharing recordings: its
  question comes up on the listening page after a take, and in a hidden page nobody would
  see it. So the hidden page is used only while the SDK isn't asking (it never does in
  local development); otherwise, and whenever anything on the way fails, listening is in
  the tab as before. The listener looks again before every take, and the hidden page is
  left the moment a question could come. Before this can be published: khalwa.ai must let
  the published extension frame the listening page (it sends `frame-ancestors 'none'`),
  the Quran Lab key must name `chrome-extension://<the store's id>`, and Quran Lab has to
  say how its question is to be shown to someone listening out of sight.
  `tests/listen/hidden-test.mjs` checks all of it with the stand-in SDK;
  `listen/check.html` says where the page answered from.
  With Quran Lab's real SDK (12 December 2026, the development key naming this copy's
  `chrome-extension://` address): the model opens and hears a clip inside the hidden page,
  and a model downloaded earlier in the tab is used again, not downloaded twice.
- **The first wait.** While that happens a card at the bottom right says how far it is:
  connecting, downloading (with the megabytes and the time left), then setting it up,
  which takes longer than the download on a fast connection. It leaves when listening
  starts, and isn't shown again unless there is a new version to download. Over a video
  the same shows where the caption will be, the first time captions are used.
- For now this needs the listening page in `../bridge` to be served on this computer
  (see `../bridge/README.md`).
- The following is a port of Taraweeh Live's search and tracker (see `NOTICE`).
- One short ayah recited somewhere else in the Qur'an is not enough to find the place;
  it is found a few seconds into the next one.

## Other Quran websites

On any other site, `adapt.js` looks at the page's Arabic text and `find.js` compares it
with the Quran's words (`quran-index.json`, built once from quran.com's text with
`../tools/build-quran-index.py`). Letters are compared without their marks and without
alef, waw, ya and hamza, so the Uthmani, plain and IndoPak spellings all match. When a
page holds a few whole ayahs, each word is marked the way quran.com marks its own, and
the background adds `recite.js` and `content.js` to the tab: the bar, the session, hiding,
reciting and the marks then work as on quran.com. Everything is kept by surah and ayah,
so a mark made on one site shows on the others.

- Tried with the extension on surahquran.com, equran.id, tanzil.net and quran411.com; the
  recogniser alone also found the text on quranenc.com, alquran.cloud, quranwbw.com,
  searchtruth.com and ar.wikisource.org.
- A site that draws the Quran as pictures, or in a font of drawn pages (corpus.quran.com,
  the page-by-page mushaf fonts), has no text to find.
- A page with Arabic that is not the Quran, or with a quotation shorter than three ayahs
  (or twelve words of one), gets nothing.
- What is memorized has a green wash there; the session's other ayahs are dimmed. The
  site's own translation is not hidden with the eye, and the hover buttons
  ("Session up to here") are quran.com's only.
- The glass is light or dark with the page the text sits on: the nearest painted
  background behind the first marked word, then `<html>`, then the browser's own page.
  Many sites paint their page on `<html>` or on a wrapper and leave `<body>` see-through;
  reading only the body drew light glass with a bright rim over such a dark site.
- **Reciting another surah there** takes the page to that surah on the same site, and
  listening goes on, as on quran.com. A site's addresses are its own, so `adapt.js` works
  them out from the page: its address with the surah's number changed, its list or menu
  of 114 surahs, or a link built like the page's own. Before the page goes anywhere, the
  page behind that address is read (the same request the browser makes when it goes
  there) and the surah's text must be in it. A site drawn by scripts can't be read that
  way; there only a change after the `#` is tried, in place, and undone if the surah
  doesn't come. Tried on the four sites above: all four go to their own page of the surah.
- Where the surah can't be found on the site, the page stays and a note says so, with a
  button that opens the surah on quran.com.

## Moving things

The bar, the panel, the feedback cards and the caption can be dragged anywhere in the
window (`drag.js`). The place is remembered, the same in every tab, and they cannot be
dragged out of the window. Double-click an empty part to put one back, or **Put everything
back** in settings.

## Captions

On any other site, when a playing video or live stream is reciting Quran, the ayah being
recited appears over the video in a strip of dark glass: its Arabic with the current word
lit, its translation (Saheeh International, from quran.com's API) and the surah and ayah
number. Pause the video and the ayah stays up to read.

- **The icon.** A small chip with five bars sits at the corner of every video and sound
  that plays while captions are on. It says **Listening** while it works out what is
  playing, **Not Quran** when none was heard (click it to listen again), and its bars
  move while a recitation is followed. Click it, or the strip's **×**, to fold the
  caption away: the chip then names the ayah, and a click brings the caption back. A new
  video always starts with its captions showing.
- It is off until you turn it on: the first video whose title mentions Quran asks once,
  and **Quran captions on videos** is in settings, with a switch for the translation.
- **Caption style** (settings): **Glass** (the strip above), **Bubble** (a rounder,
  brighter drop of glass), **Plain** (only the words, with a shadow) and **Classic**
  (black boxes, like a player's own captions).
- **Arabic script** (settings): **Uthmani** (the Madinah mushaf's letters, in the King Fahd
  Complex's typeface), **IndoPak** (the spelling and signs of South Asian mushafs: the King
  Fahd Complex's own IndoPak text in its Nastaleeq typeface), **Amiri** (the Uthmani spelling
  in Amiri Quran) and **Plain** (everyday spelling in your computer's own Arabic font). The
  three typefaces and the IndoPak text come with the extension (`fonts/`, `text/`, credited
  in `NOTICE`); nothing is fetched for them. The IndoPak text is written by
  `python3 -I tools/build-indopak.py <folder with the Complex's download>`, which changes
  nothing in it. Where a text counts an ayah's words differently from the listener (18 ayahs
  in IndoPak), the whole ayah is lit instead of one word.
- **Tajweed colors** (settings, with Uthmani and Amiri) colors the letters by their tajweed rule, as quran.com's
  tajweed text marks them. The letters shown are always the ayah's plain text; a word
  whose marking does not fit it letter for letter is left uncolored.
- To keep it cheap, a video is only listened to in short probes (20 seconds at the start,
  again after 2 and 5 minutes, then never) until Quran is found in it; a video whose title
  mentions Quran, or one Quran was found in, is listened to more. Only the tab you are
  looking at is listened to, and the microphone on quran.com always goes first.
- It uses the same listening tab and model as reciting (above). The sound of the video is
  read in the page; it stays on your computer unless you choose to share recordings with Quran
  Lab.
- A player that protects its video (DRM), or plays media from another site that doesn't
  allow it, gives no sound to listen to: the chip says so. In a player's full screen
  the strip shows when the site puts its own container in full screen (YouTube does).
- **Audio too.** A page's audio player is captioned like a video, with the caption at the
  bottom middle of the window. Sites that play an ayah at a time, each as its own short
  clip (also through players that are not on the page: `listen/loose.js` tells the
  extension about those), are followed as one recitation as long as the clips come within
  four seconds of each other.
- Blocked sites are blocked during a session, captions or not.

## Blocking

- **During a session or cool-down**, the sites on your block list turn into the
  Khalwa page in every tab (see **The blocked page** below), with a button back
  to the ayah you're on.
- Settings are behind the gear in the popup:
  - **While quran.com is open** (off by default) also blocks any time a quran.com
    tab is open, even without a session. With it on, finishing a session earns a break
    of 5 minutes per ayah (5 to 30 minutes) before sites lock again.
  - **Strict mode** blocks every website except Quran sites.
  - **Cool-down** (off by default) resets the streak and keeps sites blocked after you end a session early, for
    **Cool-down length** (5 to 60 minutes, 15 to start with). Off, ending a session
    opens sites straight away.
  - **Blocked sites** opens the full list. It can't be edited during a session or
    cool-down.

The badge on the icon shows session progress (`1/3`), `WAIT` during a cool-down, or
`ON` when blocking is on because quran.com is open.

## The blocked page

A blocked site shows the logo's ring, open at the top right where its dot sits. The
ring fills with ink as far as you've memorized, with a point for each ayah of the
session: solid for memorized, an outlined dot with a gold glow for the one you're on,
and a small grey dot for what's next. The middle shows the surah and the ayah you're on.
On load the ring fills, the dot pulses, and the message types out beside it:
**youtube.com opens in 2 ayahs** during a session, **Finish a session to open youtube.com**
during a cool-down, **youtube.com is blocked while quran.com is open** when that setting
is what blocks it, and **youtube.com is open again** once it isn't blocked. Click the dot to play it again.

**Hover a point** (or Tab to it) and a glass bubble grows out of it into the middle
of the ring, and that ayah writes itself in, word by word, with whether it's memorized.
Move off the point (or press Escape) and the bubble closes back into it. On a touch
screen, tap a point to open it and tap again to close it. A session or goal of more than
30 ayahs shows just the point you're on, and an ayah longer than 22 words shows its
opening words.

The text is quran.com's Uthmani script from its public API (`api.quran.com`), set in
Amiri Quran. The page asks for a surah once and keeps its last three surahs in the
browser, so it works offline after that; if it can't load, the bubble says so.

It's white with a soft gold haze rising from the bottom, or near-black with a warm glow
when quran.com is in dark mode (with no quran.com theme saved yet, it follows the
system). On a narrow window the message moves under the ring. With reduced motion on,
everything appears at once. (`blocked.html`, `blocked.css`, `blocked.js`; the bubble's
bending rim is `glass.js`.)

## Look

Everything takes its colors from quran.com: the bar and highlights on the page, and
also the popup and settings, so they all follow quran.com's light, sepia and dark
themes when you switch. (The blocked page has just a light and a dark look.) Until you've opened quran.com once, the popup
follows your system's light or dark mode. Green is only ever used for "memorized".

The bar on quran.com, the panel, the caption strip and the blocked page's bubble
are liquid glass: their rims bend what is behind them, the way thick glass does. This
uses an SVG filter as a backdrop filter, which works in Chrome-family browsers
(`glass.js`).

On quran.com the bar and the panel are clear glass. The Quran text shows through them,
and near each rim it visibly bends, the way it would through a thick piece of glass.
Only the middle, where their own text sits, is softened and lightly tinted with the
page's own color (not white), so it stays readable. The panel's pieces are much bigger
than the bar, so they are a little more tinted than it, and the words on them have a
faint glow of the page's color around them (`--halo`): the ayahs behind stay there to
see, and the settings stay readable over them. The panel, the feedback cards and the
caption strip have a bubble's edge rather than a border: the lit line around them is thin
and faint, light gathers softly inside the whole edge, the edge bends the page more than
the bar's does, and the soft tint reaches nearly to the edge (`clear` in the lens options).
On the panel and the cards the edge never hides what is under it (`keep` in `glass.js`):
words that end just under a piece are squeezed towards its edge, not cut off. Any piece
being dragged swells a little and springs back when let go (`drag.js`; not with reduced
motion). The glass catches light along its
top edge and casts a soft shadow. In light and sepia its rim has a faint rainbow, as a
glass edge splits light; in dark mode that all but disappears. (In `panel.css`,
`--frost`, `--soft`, `--bend` and `--iri` set how tinted, how soft in the middle, how
strongly bent and how rainbow-edged it is; the bar's are in `content.js`.) In the popup,
soft light falls across the paper behind the cards. Buttons are
plain: the one main action (**Memorized**, **Begin**) is a solid white capsule,
everything else a quiet translucent one. The goal line fills up to where you are each
time you open the popup or panel.

**When the extension is reloaded or updated** the scripts it put in pages that were
already open are left behind, and everything they say to the extension would throw. So
they all go through `alive.js` (first in every list of page scripts), which notices and
lets them go quiet: the bar on quran.com says "Khalwa was updated. Reload this page.", an
open panel closes, and the listening tab from before is closed by the new background
worker (`closeStaleListeners` in `background.js`). `tests/extension/alive.mjs` checks it
with a stand-in for the extension, since a real reload can't be made in the test browser.

**On any website the toolbar button opens a glass panel instead of the popup.** Chrome
draws the popup's window itself (square, with a solid background), so on a website
the same screens float over the page at the top right as separate pieces of glass,
like Control Center, each one bending the page behind it. The main screen is two pieces:
the surah with how far you are, and one card for the session (its size, the button that
marks an ayah, and under it the quiet actions: go to the ayah, undo, end the session). It follows Apple's
Liquid Glass guidance: soft enough behind the text to read on, pieces appear by
their light-bending coming in rather than by fading, the light on the rims follows the
pointer, and a pressed button gives a little and lights up where you pressed. It
closes like a popup: click anywhere else, press Escape, or press the toolbar button
again. On quran.com **Go to ayah** scrolls to the ayah you're on; elsewhere **Open on
quran.com** goes to your quran.com tab. On Chrome's own pages and the Web Store, and on a
tab that was already open before the extension loaded (refresh it), the button opens
the normal popup. (`panel.js`, `panel.css`; the screens themselves are
`ui.js`, shared with the popup.) If your system is set to reduce transparency, the
glass of the panel and the bar is made nearly solid.

Things move a little instead of snapping: the bar slides to its new width and folds
into its small button when you hide it, messages
rise in and sink away when you close them, the outline cross-fades to the next ayah,
hidden ayahs blur and clear gradually, the popup's screens settle in, and the panel's
glass materializes piece by piece (`motion.js`, `panel.js`). If your system is set to reduce motion, none of it plays.

## Good to know

- Works in both quran.com layouts: Reading (mushaf, including tajweed) and Verse by Verse.
- Ayahs are counted in order from the start of the surah: "memorized up to 10" means ayahs 1 to 10.
- Your goal, sessions and settings are stored in your browser only. The blocked page and
  the captions fetch ayah text (and the captions its translation) from quran.com's API,
  asking for a surah by its number, and the blocked page loads the Amiri Quran font from
  Google Fonts. Listening happens on your computer: Quran Lab's SDK sends itself daily counts
  of use (never sound or text), including how many ayahs of each surah were recited.
- After a few recitations Quran Lab asks, in a small window at the bottom right, whether you'd
  like to share recordings of your recitation with it. Nothing is shared unless you say yes,
  and **Sharing recordings** in the settings changes your answer or deletes what you shared.
  (The copy that listens through `localhost` never asks.) The sound of videos is never shared.
- It only works in the browser it's installed in, and anyone can turn an extension
  off at `chrome://extensions`. It's a guardrail, not a lock.
- To block in Incognito too, open the extension's details and turn on **Allow in Incognito**.

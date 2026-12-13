# Brand pictures

The pictures in `linkedin/` are real desk photos with real screenshots in them. Nothing is generated:
the page on the laptop is a screenshot of quran.com (or of khalwa.ai) fitted to the display, and the
glass in front of it is Khalwa's own interface, drawn by the browser over the photo.

Make them again with `node tools/brand-pictures.mjs` (or one of `session`, `heard`, `site`).

## Photos

All three are free photos from Unsplash, under the Unsplash License (free for commercial use, no
credit required). Crediting the photographer in the post is still a kind thing to do.

| Picture | Photo | Photographer | Page |
| --- | --- | --- | --- |
| `khalwa-session` | `photos/light-wood.jpg` | Kari Shea | https://unsplash.com/photos/1SAnrIxw5OY |
| `khalwa-heard` | `photos/wooden-table.jpg` | Taan Huyn | https://unsplash.com/photos/X9kU8Q3RQxM |
| `khalwa-site` | `photos/sun-streaks.jpg` | Ozkan Guner | https://unsplash.com/photos/OgaMSy-LFK0 |

## What was changed in the photos

- The laptop's screen was replaced with the screenshot.
- In `sun-streaks`, the glow of the photo's original screen was toned down in the bezel and in the trackpad.
- In `khalwa-heard`, the "heard" card comes from the stand-in listening model used for the store pictures, not from a live recitation.

# Floating pictures (`floating/`)

Khalwa's glass a couple of inches in front of a photographed screen, in the photo's own
perspective. Nothing is generated: the photo is real, the page on the screen is a real
screenshot (quran.com, or a YouTube watch page), and the glass is the extension's own
interface, drawn by the browser over the part of the photo that is behind it and then put
back into the photo on a plane parallel to the screen. The camera (lens, and how the screen
is turned) is worked out from the screen's four corners. `floating/index.html` shows them
all side by side.

Make them again with `node tools/brand-floating.mjs` (or a photo, a scene, or `photo-scene`:
`plants`, `captions`, `book-heard-verse`), and the mark with `node tools/brand-mark.mjs`.
The 3D is `tools/brand-plane.py`.

## Photos

| Name | File | Photographer | Page | Licence |
| --- | --- | --- | --- | --- |
| `plants` | `photos/plants.jpg` | Ekrulila | https://www.pexels.com/photo/11231727/ | Pexels License |
| `book` | `photos/book.jpg` | Vick Bufano | https://unsplash.com/photos/JL7eHUMQPfg | Unsplash License |
| `lamp` | `photos/lamp.jpg` | Zac Edmonds | https://unsplash.com/photos/mkLwEW1fsYc | Unsplash License |
| `garden` | `photos/garden.jpg` | Aleksey Cherenkevich | https://unsplash.com/photos/SJJZ3Hasdic | Unsplash License |

Both licences allow commercial use without credit. Crediting the photographer is still kind.

## What was changed

- The screen's picture was replaced with the screenshot, toned to the photo's light, focus and grain.
  In `book` the laptop was off; in `lamp` the monitor showed a desktop.
- The piece of Khalwa that floats is also left on the screen, out of focus, where it came from.
- The floating glass has a shadow on the lid, an edge and a faint reflection added so it sits in
  the room. Things nearer the camera stay in front of it (the leaves in `plants`, the pens in `book`).
- `lamp`: the monitor's right side is outside the photo, so the panel is where a user would have
  dragged it (the left). The monitor's far corners are worked out from its edges and its dock.
- What the "heard" card and the captions say comes from the stand-in listening model used for
  the store pictures and from the SDK's engine vectors, not from a live recitation.
- `captions`: the page is the real YouTube watch page of a recitation of Surah Al-Mulk, with its
  real title. The video's frame is covered with our own photo (Nasir al-Mulk Mosque, Shiraz, by
  Faraz ahanin, CC0, Wikimedia Commons), and YouTube's advertisements, pop-ups, recommended
  videos and the channel's picture are hidden, so nobody's face or artwork is in the picture.
- `garden-mark`: the screen can't be seen, so the site's mark floats above the laptop instead:
  the halftone medallion, the ring with its dot, and the headline. A soft dark circle behind the
  words keeps them readable over the leaves.

## The mark (`mark/`)

`khalwa-halftone.svg` (for light backgrounds) and `khalwa-halftone-dark.svg` (for dark ones) are
the dots the site draws around its ring, written out as circles: the same photograph (the shamsa
of a Qur'an in the Chester Beatty Library, public domain, as on the site) and the same sums as
`website/dots.js`. The words are text in the site's font (the system font), not outlines.

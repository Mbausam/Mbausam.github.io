# samuel mbau: portfolio

The source of my portfolio site, which is live at <https://mbausam.github.io/>. One page, written by hand in HTML, CSS and JavaScript, with no framework and no build step.

## Look at it

Online, at the address above. On a computer, get a copy with

```
git clone https://github.com/Mbausam/Mbausam.github.io.git
```

then double-click `index.html`, or serve the folder so that everything behaves as it does online:

```
python -m http.server 8765
```

then open <http://127.0.0.1:8765/>.

## What is where

```
index.html              the page: every word on the site is in this one file
assets/css/site.css     how it looks (the colours and the two typefaces are named at the top)
assets/js/site.js       the three things the page does: runs the piece at the top, plays the films, builds the contact links
assets/img/             pictures: stills of the pieces, video posters, photos, the link-preview image (og.jpg)
assets/video/           one film opening and four Shorts, shrunk for the web
assets/fonts/           Alegreya and Sofia Sans, with their licences
unseen/                 the gallery of thirteen animations (a copy of the originals, plus a "hero" mode in lib/kit.js)
watershed/              the valley simulation
404.html                what a wrong address shows
robots.txt, sitemap.xml for search engines
```

## Changing things

- **Words:** edit `index.html`. Each section starts with a comment line such as `<!-- ============ about ============ -->`.
- **A number:** change it in the text and in its footnote at the bottom of `index.html`. Every figure on the page has one, so keep it that way.
- **Email or phone:** in `index.html`, look for `id="mail"` and `id="phone"`. They are stored in two halves (`data-u` / `data-d`, `data-c` / `data-n`) so that address harvesters don't find them, and `assets/js/site.js` joins them. The `<noscript>` line just below repeats them for browsers without JavaScript.
- **A new social link:** add a row to the `<dl class="reach">` list in the contact section, and to `sameAs` in the block of JSON near the top.
- **The address of the site:** it appears as `https://mbausam.github.io/` in the `<head>` of `index.html` (the `canonical` and `og:` lines and the JSON block), in `robots.txt` and in `sitemap.xml`. Change all of them together if the site moves.

## The piece at the top

The first screen runs `unseen/pieces/lightwake.html` in a frame, with `?hero` on its address. In that mode the piece draws no text of its own, and the page passes it the pointer and pauses it by `postMessage` (see section 1 of `site.js` and the `hero` lines in `unseen/lib/kit.js`). The page keeps the real pointer so that it can still be scrolled on a phone. If the browser has no WebGL2, or asks for reduced motion, the still picture stays.

## Publishing a change

GitHub Pages serves the `main` branch of this repository as it is, so a push to `main` is a release: the change is online a minute or two later. There is no test copy of the site, so look at the page on a computer first. The empty `.nojekyll` file tells Pages to serve the files as they are.

Pages minds capital letters in file names and Windows does not, so a link with a wrong capital works on a laptop and breaks online. Keep file names in small letters.

`CLAUDE.md` holds the rules of the page (how a work is added, how footnotes are numbered, what to check before a push) for whoever edits it next, person or AI model.

## Credits

- Typefaces: [Alegreya](https://github.com/huertatipografica/Alegreya) by Juan Pablo del Peral, Huerta Tipográfica, and [Sofia Sans](https://github.com/lettersoup/Sofia-Sans) by Lettersoup. Both are under the SIL Open Font License; the licence texts are in `assets/fonts/`.
- Everything else here (the words, the pictures, the films, the animations and the code) is mine. I directed and reviewed the site; Claude, Anthropic's AI model, wrote much of the code.

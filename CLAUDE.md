# Portfolio site

Samuel Mbau's portfolio, live at https://mbausam.github.io/. GitHub Pages serves the `main` branch of this repository as it is, so **a push to `main` publishes within a minute or two**. There is no test copy of the site. Look at the page locally before pushing, and push only when asked to.

## What it is

One hand-written page with no framework, no build step and no dependencies. Keep it that way: no npm, no bundler, no CSS or JavaScript libraries, no fonts loaded from another site.

- `index.html`: every word of the site. Each section starts with a comment such as `<!-- ============ about ============ -->`.
- `assets/css/site.css`: the look. The colours and the two typefaces are tokens at the top, in `:root`.
- `assets/js/site.js`: three small parts: the live piece at the top, the video players, the contact links.
- `unseen/` and `watershed/`: two of the works, hosted whole. They are copies of projects kept elsewhere, and `unseen/lib/kit.js` here has a `?hero` mode that the original lacks, so port fixes by hand.
- `README.md`: the same map written for a person, plus how to change the email, phone, social links and the site's address.

Preview with `python -m http.server 8765` in this folder, then open http://127.0.0.1:8765/. The page also works opened straight from disk.

## Rules the page keeps

1. **Every figure has a footnote that says how it was measured.** The introduction promises this to the reader. A new number needs a new footnote that names the command, file, log or test it came from. If a number can't be counted or measured from the real project, leave it out. Never estimate, round up or invent one.
2. **Read the project before writing about it.** Run it, read its tests and its history, and count from the repository itself. Don't describe a project from its README alone.
3. **Footnotes are numbered in order of first appearance.** The first reference to a note carries `id="rN"`, later references to the same note carry no id, and the note is `<li id="fnN">` in the footer with a back-link to `#rN`. A note added in the middle means renumbering everything after it: references, notes and back-links.
4. **Tags are claims.** `tag tag--true` (green) marks something that was verified, with a short label saying how: Counted, Measured, Tested, Checked, Logged, Real output, Public. `tag tag--open` (coral) marks a caveat or something unfinished: In review, Private for now, Disputed, Not live yet, Not started. A green tag never goes on something that was not actually checked.
5. **No AI-generated pictures or video** anywhere on the site. Pictures are screenshots or renders of the real work, or the owner's own photos.
6. **The site says what was made with AI.** The colophon and the method section state that AI agents write much of the code. Keep that, and don't overstate the human part.

## Adding a work

Works are `<article class="work" id="...">` blocks inside the `#work` section. Each is a label (`.placard`) beside a plate (`.plate`), like a placard beside a picture in a museum. Copy the Watershed entry, the simplest one, and keep the order of its parts:

- `<h3><cite>Title</cite></h3>`. Titles of works are italic through `<cite>`, here and wherever they are mentioned.
- `<p class="placard__meta">year<br>what it is built with</p>`
- one or two paragraphs that say what the thing is, in plain words, to someone who has never seen it
- `<ul class="checks">` with two or three tagged claims, footnoted where they carry a figure
- `<p class="placard__links">` with links whose text says what happens: "Play it", "Read the source". Link to source only when the repository is public, and say so when it is private.
- the plate. `plate plate--picture` around one linked image is the default. The studio entry shows video players and the Reddington entry shows a quotation with a data record.

A project with less to show goes in the table under "What came before?" as one row.

When the set of works changes, also update the figures in the introduction if they are affected, the description in the `<head>` (the `description`, `og:` and JSON lines), and `sitemap.xml` if a new hosted page was added.

## Pictures and video

- Stills are WebP at 16:10. A work's plate is up to 1600 x 1000 with an 800-wide copy for `srcset`; gallery tiles are 800 x 500. Always give `width`, `height`, `loading="lazy"`, `decoding="async"` and an `alt` that describes what is in the picture.
- Video is H.264 (high profile) with AAC sound and `+faststart`, at CRF 25 or 26, 960 x 540 when wide and 540 x 960 when tall, with a WebP poster. Keep a clip under about 1.5 MB. The whole site is about 6 MB and should stay small.
- File names use small letters, digits and dashes only. GitHub Pages minds capitals and Windows does not, so a wrong capital works on a laptop and breaks online.

## The look

A night-blue ground and pale ink. Gold is for figures and for the one primary action; green and coral appear only on tags. Alegreya (serif) sets prose, headings and titles; Sofia Sans sets numbers, labels and tags. Section headings are questions ("What have I made?"). A link with no class gets the three-colour "wake" underline by itself.

The design leaves these out on purpose: labels in capitals, small labels above headings, cards with shadows, gradients as decoration, things that fade in on scroll, arrows added to links, and em dashes or middle dots in the text. The only thing that moves by itself is the piece at the top.

## Writing

First person, plain words, short sentences, sentence case. Say what a thing is and does without selling it. Say what is unfinished or disputed as plainly as what works.

## Before pushing

- The browser console shows no errors on the page or on any hosted work that was touched.
- Nothing scrolls sideways at 390 px wide. Look at 390, 768 and 1440.
- The piece at the top starts (the label says "Live") and stops with its button. With reduced motion switched on, it waits for Play.
- Tab moves through the page in a sensible order and the focus ring shows.
- Every `#fnN` has exactly one `id="rN"`, and the numbers run in order.
- Every local link matches its file name exactly, capitals included.
- With JavaScript off the page still works: a still picture at the top, the browser's own video controls, a plain contact line.

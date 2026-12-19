# Portfolio site

Samuel Mbau's portfolio, live at https://mbausam.github.io/. GitHub Pages serves the `main` branch of this repository as it is, so **a push to `main` publishes within a minute or two**. There is no test copy of the site. Look at the page locally before pushing, and push only when asked to.

## What it is

One hand-written page with no framework, no build step and no dependencies. Keep it that way: no npm, no bundler, no CSS or JavaScript libraries, no fonts loaded from another site.

- `index.html`: every word of the site. Each section and each room starts with a comment such as `<!-- ============ about ============ -->`.
- `assets/css/site.css`: the look. The colours and the two typefaces are tokens at the top, in `:root`.
- `assets/js/site.js`: three small parts: the live piece at the top, the video players, the contact links.
- `unseen/`, `afterimage/` and `watershed/`: three of the works, hosted whole. They are copies of projects kept elsewhere, so port fixes by hand. `unseen/lib/kit.js` here has a `?hero` mode that the original lacks. `afterimage/` here leaves out the preview clips (`clips: false` in `shared/manifest.js`, read by `hub.js`), keeps smaller posters, and links back to this page.
- `tools/check.mjs`: checks what a machine can check (see "Before pushing"). It is not a build step and the page does not need it.
- `README.md`: the same map written for a person, plus how to change the email, phone, social links and the site's address.

Preview with `python -m http.server 8765` in this folder, then open http://127.0.0.1:8765/. The page also works opened straight from disk.

The work shown comes from two GitHub accounts, `Mbausam` and `ringed-in-craft`, and from two laptops. `gh` is usually signed in as `Mbausam` only, which is the account that owns this site. The private repositories of `ringed-in-craft` (Underline, the Fund Salvage Tool, the client marketplace, Ember) cannot be read without the owner's help.

## Rules the page keeps

1. **Every figure has a footnote that says how it was measured.** The introduction promises this to the reader. A new number needs a new footnote that names the command, file, log or test it came from. If a number can't be counted or measured from the real project, leave it out. Never estimate, round up or invent one.
2. **Read the project before writing about it.** Run it, read its tests and its history, and count from the repository itself. Don't describe a project from its README alone: a README is written once and the code moves on, so a figure in one may be out of date or may rest on a record that was never kept. The page says only what was re-run or recounted, and its footnotes carry the date.
3. **Footnotes are numbered in order of first appearance.** The first reference to a note carries `id="rN"`, later references to the same note carry no id, and the note is `<li id="fnN">` in the footer with a back-link to `#rN`. A note added in the middle means renumbering everything after it: references, notes and back-links. `node tools/check.mjs` says when the numbering is off.
4. **Tags are claims.** `tag tag--true` (green) marks something that was verified, with a short label saying how: Counted, Measured, Tested, Checked, Logged, Real output, Public, Live, To scale. `tag tag--open` (coral) marks a caveat or something unfinished: In progress, In review, Early, Private, Not released, One scenario, Not proven live, Not mine to publish, Machine-tagged, Can't be proven, Disputed, Waiting on me, Not live yet, Not started. A green tag never goes on something that was not actually checked. "Live" means the link was opened and the thing ran.
5. **No AI-generated pictures or video** anywhere on the site. Pictures are screenshots or renders of the real work, or the owner's own photos.
6. **The site says what was made with AI.** The colophon and the method section state that AI agents write much of the code, and the method section counts the commits that carry Claude's co-author line. Keep that, and don't overstate the human part.
7. **Client work stays discreet.** The marketplace in the table of smaller builds was made for a client. The page gives neither the client's name nor the product's working name, and describes its industry only as "age-restricted". Do not add detail, pictures or a full entry for it without asking the owner. Nothing on the page names the owner's employer or day job.

## How the work is arranged

The `#work` section holds, in order: a heading, the index (`<nav class="index">`), and five rooms (`<div class="room" id="room-...">`). A room has a `room__head` (an `<h3>` and one sentence) and then its works.

Works are `<article class="work" id="...">` blocks. Each is a label (`.placard`) beside a plate (`.plate`), like a placard beside a picture in a museum. Copy the Watershed entry, the simplest one, and keep the order of its parts:

- `<h4><cite>Title</cite></h4>`. Titles of works are italic through `<cite>`, here and wherever they are mentioned.
- `<p class="placard__meta">year<br>what it is built with</p>`
- one or two paragraphs that say what the thing is, in plain words, to someone who has never seen it
- `<ul class="checks">` with two to four tagged claims, footnoted where they carry a figure
- `<p class="placard__links">` with links whose text says what happens: "Play it", "Read the source". Link to source only when the repository is public, and say so when it is private.
- the plate. Kinds in use:
  - `plate plate--picture`: one linked image, the default
  - `plate plate--stack`: several things one above another (a picture with its caption in a `figure.shot`, a `figure.term` of real output, a `.pair` of a tall clip beside a tall picture, an `ol.steps` of numbered stages, a `table.builds.builds--tasks`)
  - `plate plate--screens`: video players, with `.shorts` holding tall players and the `.tally` of counts
  - `plate plate--tiles`: a grid of linked stills
  - `plate plate--term` and `plate plate--quote`: terminal output, and a quotation with a data record

A project with less to show goes in the table under "What else is there?" as one row. A row with no link is not public, and its text says so.

When the set of works changes, update all of these together:

- the index at the top of the work section (a line in the right room, with a status tag)
- the sentence under "What have I made?" (the number of works and rooms) and the "Smaller builds" line in the index (the number of rows in the table)
- the four figures in the introduction and their footnotes: the count of things that run live (and its list), the total of automated tests (and its list), the benchmark tasks, the finished videos
- the description in the `<head>` (the `description`, `og:` and JSON lines)
- the path and the kit in the about section, if the work adds something to them
- `sitemap.xml`, if a new hosted page was added

## Pictures and video

- Stills are WebP at 16:10 where the source allows. A work's plate is up to 1600 x 1000 with an 800-wide copy for `srcset`; gallery tiles are 800 x 500. Always give `width`, `height`, `loading="lazy"`, `decoding="async"` and an `alt` that describes what is in the picture. Underline's pictures keep the size they were rendered at (1024 x 640, and 736 x 902 for the sheet of looks) rather than being enlarged.
- Video is H.264 (high profile) with AAC sound and `+faststart`, at CRF 25 or 26, 960 x 540 when wide and 540 x 960 when tall, with a WebP poster. Keep a clip under about 1.5 MB. The one exception is Underline's flip: six silent seconds at 300 x 534, converted from the capture in its own repository.
- The studio entry shows three clips and no more. The owner asked for fewer videos on the page on 19 December 2026; say what the studios made in words and counts instead.
- The whole site is about 6.5 MB and should stay small.
- File names use small letters, digits and dashes only. GitHub Pages minds capitals and Windows does not, so a wrong capital works on a laptop and breaks online.

## The look

A night-blue ground and pale ink. Gold is for figures and for the one primary action; green and coral appear only on tags. Alegreya (serif) sets prose, headings and titles; Sofia Sans sets numbers, labels and tags. Section headings are questions ("What have I made?"); room headings are plain names. A link with no class gets the three-colour "wake" underline by itself.

The design leaves these out on purpose: labels in capitals, small labels above headings, cards with shadows, gradients as decoration, things that fade in on scroll, arrows added to links, and em dashes or middle dots in the text. The only thing that moves by itself is the piece at the top.

## Writing

First person, plain words, short sentences, sentence case. Say what a thing is and does without selling it. Say what is unfinished or disputed as plainly as what works. Don't put feelings or opinions in the owner's mouth that he has not expressed: state what the repositories show.

## Before pushing

- `node tools/check.mjs` reports nothing wrong. It checks that the footnotes are numbered in order with one `id="rN"` each, that every local link and picture exists with the right capitals, that every `#anchor` on the front page lands on something, that file names are in small letters, that pictures carry sizes and descriptions, and that the text has no em dashes or middle dots.
- The browser console shows no errors on the page or on any hosted work that was touched.
- Nothing scrolls sideways at 390 px wide. Look at 390, 768 and 1440.
- The piece at the top starts (the label says "Live") and stops with its button. With reduced motion switched on, it waits for Play.
- Tab moves through the page in a sensible order and the focus ring shows.
- With JavaScript off the page still works: a still picture at the top, the browser's own video controls, a plain contact line.
- If a figure was re-measured, its footnote carries the new date.

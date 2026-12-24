# studio — Project rules

Node webapp to see the study program and report what is wrong. The code lives only on this remote.

- **Backend**: `node:*` modules only, no npm dependency, no build; frontend in `public/` (HTML/JS/CSS served as they are).
- **Data**: the tutor's files in `STUDIO_DIR` (format in `docs/formato.md`), never in the repo. The app reads them and writes only `segnalazioni.md` (reports and `fatto` lines with the minutes, never doubled).
- **The files are untrusted data** (an AI that reads the web writes them): text always with `textContent`, never raw HTML, only `http(s)` links with `rel="noopener noreferrer"`, strict CSP.
- **Safe by default**: listens on `LISTEN_HOST` (`127.0.0.1`), the server does not start without a password.
- **Tests for every change**: `./ci` green (parser, server, interface at phone width with repeated taps if Chromium is there).
- **All texts in English** (interface, messages, comments, docs). In the study files the words are English too (`docs/formato.md`); the old Italian ones are still read (`lib/parser.js`), while API values stay as they were.
- **UI**, for the phone: targets >= 44px, contrast 4.5:1, no horizontal scroll; colours, spaces and radii only from the CSS variables of `public/style.css` (light and dark theme, `test/style.test.js` checks the contrast).
- **Structure**: bottom menu with at most 5 entries (icon plus label), secondary pages under «More»; «Today» shows a single area with the next step and its actions; the page of an area has the next step with its actions right below the title (no description before it: the introduction is closed under «Goal and method») and the program below, with only the current part and week open; the actions of a step are the same everywhere (`stepBody`). The right arrow leads to another page, the down arrow opens in place. Fixed app text: one line where it is needed, the rest in «How it works» (under «More»). Screenshots with sample data: `node scripts/shot.js '#/page' chiaro|scuro [width] > file.png` (`chiaro` light, `scuro` dark). SVG icons drawn in `public/app.js`, never emoji. Every page has its address (`#/…`) and old addresses stay valid.
- No personal data or deploy environment value in the repo. Work: GitHub issues.

# studio

The study program in the browser, designed for the phone, installable on the Home screen like an app (light and dark theme). The pages:

- **Today**: the next step (of 15, 30 or 60 minutes), the hours of the week against the goal, the study day streak, the cards to reread and the notices (part ready for its test, tutor files not changing).
- **Program by area**: parts and weeks with their steps; every step has the same actions (resource, «Done» with the minutes and, if you like, easy, just right or hard, note in Obsidian, question to the tutor).
- **Review and Cards**: the gaps to go over again and the review cards, with «Test yourself».
- **Progress and Statistics**: sessions, tests, streak and week records, actual against estimated time.
- **Calendar**: the week, with the previous ones and the next one.
- **Goals**: why you study, from `obiettivi.md`.
- **Search**: steps, gaps, notes, cards and the history of sessions and tests.
- **Reports**: the open ones, the «done» steps waiting for the tutor and the «Report a problem» form.
- **More**: the resources and «How it works».

The details of every feature and the format of the files are in `docs/formato.md`.

    STUDIO_DIR=/path/to/data AUTH_PASSWORD_FILE=/path/to/password PORT=8080 node server.js

Variables:

- `STUDIO_DIR`: data folder, required.
- `AUTH_PASSWORD` or `AUTH_PASSWORD_FILE`; `AUTH_USER` (default `studio`).
- `STATE_DIR` (optional): folder for the login sessions (`sessions.json`, only an HMAC-SHA-256 of each token, keyed with the user and password, permissions 0600, so they survive a restart; changing either credential ends all sessions) and for the cards marked «Reread» (`riletta.json`, permissions 0600, the same on all devices). Put it outside `STUDIO_DIR`, which others may write to. Without it, sessions are kept in memory only.
- `STUDIO_SESSION_URL` and `STUDIO_SESSION_NAME` (optional): where to open the tutor session, or just its name.
- `STUDIO_SESSION_URL_FILE` (optional, for an address that changes at every restart): a one-line file with the current `https://` address, written by whoever hosts the app and reread on every request; if it is missing, empty or invalid, `STUDIO_SESSION_URL` applies. Put it outside `STUDIO_DIR`.
- `STUDIO_NOTICES_FILE` (optional): notices of whoever hosts the app, at the top of «Today»; see below.
- `STUDIO_GOAL_HOURS`: weekly goal in hours, whole or half hours from 1 to 40, default 7; an invalid value gives the default.
- `LISTEN_HOST` (default `127.0.0.1`), `PORT` (default 8080).

File format: `docs/formato.md`.

### Notices of whoever hosts the app

`STUDIO_NOTICES_FILE` is a JSON file written by whoever hosts the app for what the app cannot work out on its own. Put it outside `STUDIO_DIR`, which others may write to.

    {"notices":[{"id":"sync","text":"Sync has stopped","since":"2026-12-22T14:30Z"}]}

`since` is in UTC (`AAAA-MM-GGTHH:MMZ`, that is year-month-day and time). At most 5 notices are shown, the text as plain text and truncated at 300 characters; an incomplete or invalid entry (`id` from 1 to 100 characters) is discarded. If the file is missing, unreadable, not JSON or larger than 64 KiB there is no notice. The server rereads it at most every 5 seconds: to remove one, remove it from the file. `/api/overview` exposes them in `notices`.

## Android app

`android/` contains an Android shell (Kotlin, AndroidX only): the APK shows the study web app full screen, without rebuilding it.

- **Downloading the APK**: from the Releases page of the repo on GitHub, file `studio.apk` of the latest `android-v*` tag. To publish one: `git tag android-vX.Y && git push origin android-vX.Y`. The `android-release` workflow signs the APK with the key in the repo secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (never in the repo; create the key with `keytool -genkeypair -keystore release.jks -alias studio -keyalg RSA -keysize 2048 -validity 10000` and the secret with `base64 -w0 release.jks`). PRs that touch `android/` build the debug APK.
- **First start**: the app asks for the server address (`https://` only), checks it with a request and saves it. You log in with the web login page and stay logged in after a restart.
- **Changing the address**: app menu, «Change address».
- Links to pages of the same address stay in the app; the others (`obsidian://`, `mailto:`, external sites) open with the system app. Without network a page with «Try again» appears.
- **Streak widget**: after opening the app and logging in at least once, long-press the Home screen, choose «Widgets», look for «Studio» and drag «Study streak». It is resizable: small (2x1, flame and number of days in a row) and medium (4x2, with the 7 days of the week: study, rest, empty, today highlighted). The flame is lit if there is already a session today. It reads `/api/overview` with the app's session cookie (no new secret) every 30 minutes, when you open the app and shortly after a «Done». Without network or session it shows the last value in grey with the time; with no data ever, «Open studio to log in». A tap opens the app on «Today».
- **Reminder**: off by default. App menu, «Reminder»: the first time you turn it on Android asks for the notification permission (with the option off the app asks for no permission and schedules nothing). When on, at the time of a `calendario.md` entry of today you get «Studio: Area, 30 min» and a tap opens the app on «Today». It does not arrive if today is rest, if there is no entry or if the minutes done have already reached those in the calendar («Done for today»). It uses WorkManager (no exact alarm, no special permission): the time may slip by a few minutes, and up to 20 minutes if the phone is saving battery. It reads `todayPlan` from `/api/overview`, the same data as the widget (a single request, repeated at most every 5 minutes), with no external services or new secrets. You turn it off from the same menu.
- **System bars (Android 15)**: the page stays below the status bar and above the gesture or button bar, and the keyboard does not cover the fields. The `insets` job of `android.yml` checks it on an API 35 emulator (gestures and three buttons, light and dark theme) and saves the screenshots in the artifacts. Whoever installs it has nothing to do: the new `android-v*` Release is enough.

`./ci` skips the Android part if the SDK is missing (and says so); the build runs in GitHub Actions and `ci-ok` requires it only if the PR touches `android/` or its workflows.

## Screenshots for the usability review

`./ui-shots OUTDIR` takes screenshots of the main screens with invented data (phone first, then 1280 wide, light and dark; at most 60 PNG). It needs Node and `chromium`. The server runs it before the pull request of a change under `public/` (header `# ui-page:`); a new page goes in the lists of `scripts/ui-shots.js`.

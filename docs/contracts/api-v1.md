# Ember API contract v1.51

v1.51 (2026-12-29, issue #184, Nico: "The setting is optional, we default to local midnight."): an account can say at which hour its day ends (`dayEndHour`, whole hours 0 to 12, default 0 = midnight). Until then every "local day", "local today" and "today" in this contract is the day before. `Me` and both widget answers carry the hour, `PATCH /api/me` sets it, and a data document names it only when it isn't 0. Additive: an account that never sets it behaves as before. See "Day end v1.51".

v1.50 (2026-12-29, issue #183): a build habit also carries `yesterday`, the day object of the open day before `today`, so Today can offer its check-in after midnight. Additive: older apps ignore it. See "Yesterday on Today v1.50".

v1.49 (2026-12-18, Nico's OK on issue #112 and his choice "Raw key in memory"): a locked device can get the journal key from an unlocked device of the same account by QR code, with a 6-digit check code both users confirm. New `/api/me/journal-link` endpoints relay opaque values in memory only; unlocked devices hold the raw key bytes in memory to send them. Additive: nothing existing changes, and an older app simply doesn't offer it. See "Device link v1.49".

v1.48 (2026-12-13, the maintainer on version names: "beta-0.11.1 everywhere"): app and web versions are named `beta-<major>.<minor>.<patch>` from beta-0.11.1 on. The minimum-version gate reads that shape as the beta of its numbers and orders it against the old one (`0.11.0-beta.1` < `beta-0.11.1` < `0.11.1`), and `Ember:Android:MinVersion` and `Ember:Web:MinVersion` take either shape. Additive: old names parse and order as before. See "Minimum app version v1.33".

v1.47 (2026-12-12, Nico's decision card 5 on ticket 35, "build": a web tech report with a minimal policy edit, no re-consent): `POST /api/diagnostics` also takes `platform: "web"` from the web app, with `os` one of a fixed set of operating system names, `device` a fixed browser name with an optional major version (or null), and empty `launches` and `exits`. `installation` is a random id per page load, never stored by the client. Same rate limits, queue, ref and stored body shape; Lookout takes any platform. Additive: Android uploads are unchanged. See "Diagnostics v1.26".

v1.46 (2026-12-12, Nico on Moments reflections and "What helps me" with the private journal off: change the policy so both can be stored with the journal off, no re-consent, "just give the update \"We updated our policy\" and we're good"): the "What helps me" list can be stored as plaintext while Private mode is off (`GET`/`PUT /api/me/helps` gain `items`), and is sealed while it is on, like day notes; a Private mode turn-off keeps it as plaintext instead of deleting it. A Moments reflection with the journal off is a plaintext day note (no API change). Additive in the API, but an app from before v1.46 reads `encrypted` as always present and can't finish a turn-off while the list is sealed; the release already raises the minimum app version (v1.44). See "What helps me in plaintext v1.46".

v1.45 (2026-12-11, Nico on "Started on": wants it in 0.11; let-go habits added 2026-12-12 before release, ticket 42 round 2): a habit can start on a day before the one it was created, so every day from then up to today can be checked in, and a let-go habit counts its days without from it. `POST /api/habits` and `PATCH /api/habits/{id}` take `startDate` (`yyyy-MM-dd`); the habit's `startDate` was already on the wire and now follows it. Additive in the API; an older app never sends it. Data documents carry `startedOn` only on habits that have one. See "Started on v1.45".

v1.44 (2026-12-11, Nico on longer intervals: "As long as the user checks it in once a month, it's fine. We probably shouldn't even add streaks for that"): habits can be due once every 2, 3 or 4 weeks (`frequency: "weekly"` with `periodWeeks` 2 to 4) or once a calendar month (`frequency: "monthly"`), with an optional reminder day (`reminderDay`: a weekday for weekly habits, a day of the month for monthly ones). `stats.period` carries the period holding today for every weekly and monthly habit. Additive in the API, but an app from before v1.44 reads `monthly` and every-few-weeks habits as daily or plain weekly ones, so the release raises the minimum app version. Data documents carry `periodWeeks`, `periodAnchor` and `reminderDay` only on habits that have them: deploy the server before an app that writes them. See "Longer intervals v1.44".

v1.43 (2026-12-11, Nico on Private mode: "We can and should still offer the option for encryption of any data that reaches our server ... This has to be option but recommended."; passphrase plus recovery code in 0.11.0-beta.1): the private journal's key has an optional passphrase wrap (`passphrase` is null while there is none; the recovery wrap stays required), and the pill slots' names and notes can be sealed into one blob per habit while the slot times stay readable (`HabitDto.pillSlotText`, `pillSlotText` on `POST` and `PATCH /api/habits`, `POST /api/habits/{id}/pill-slot-text`). `Me.journal.plaintextLeft` and `encryptedLeft` count them. Additive in the API; older apps ignore the new keys, but they read `passphrase` as always present, so only clients that know v1.43 may make a key without one. Data documents are read strictly, so an older server or app refuses an export or backup that carries `habits[].pillSlotText` or a `journalKey` without a passphrase: deploy the server before an app that writes them. See "Private mode v1.43".

v1.42 (2026-12-11, Nico on the pill box: "Let's do that in beta 1 too, we have the time to push out all changes now as a full version update."): a day's check-ins now name the slots they ticked, so Evening never ticks Morning and the export can correct a wrong dose. `DayDto` gains `slots` (0-based slot numbers, ascending, as many as `count`); `PUT /api/habits/{id}/days/{date}` accepts `{ slots: int[] }`. Additive in the API; older apps ignore the key and still send counts. Data documents are read strictly, so an older server or app refuses an export or backup that carries the new `logs[].slots`: deploy the server before an app that writes it. See "Pill box slots v1.42".

v1.41 (2026-12-11, Nico on the note offer: he wants to choose which habits get it): each habit has its own note offer switch (`offerNote`, default on), in the API, the no-account mode, export and import. The account's `offerHabitNote` stays the master switch. Additive in the API; older apps ignore the new key. Data documents are read strictly, so an older server or app refuses an export or backup that carries it: deploy the server before an app that writes it. See "Per-habit note offer v1.41".

v1.40 (2026-12-11, the staging app): the native Discord sign-in takes the app's scheme, `scheme=app.ember.habits` or `scheme=app.ember.habits.staging`, and ends at `{scheme}://auth/discord`, so the staging app installed next to the beta app gets its own sign-in back. Only a server with `Ember:StagingApp` on (staging) hands out the staging scheme. Without `scheme`, or with any other value, it ends at `app.ember.habits://auth/discord` as before. Additive; older apps send no `scheme`. See "Native Discord sign-in".

v1.39 (2026-12-10, Nico on the pill box: "Honestly, separate time per slot, now. We still bring this into beta 7."): each pill slot has its own optional reminder time (`pillSlots[i].time`, `HH:mm` or null). For a pills habit the slot times are the reminder schedule and `reminderTimes` is derived from them. A `PATCH` whose slots carry no `time` key (older apps, the Discord bot) keeps each slot's time; a create or import whose slots carry no non-null `time` gets its `reminderTimes` on the slots from the top. Additive; older apps ignore the new key. See "Slot times (v1.2)" in `habit-visuals-v1.md`.

v1.38 (2026-12-10, beta.7 resume telemetry): the launch vocabulary gains six return events: `resume_focus`, `resume_touch`, `resume_stop`, `resume_recovered` (`ms`), `resume_stuck` (`then` `recreate|none`) and `resume_web` (`ms`, `frame`, `main` `filled|empty|none`, `visible`). Additive. Deploy it before an Android app that sends them: an older server leaves them out of the stored report (v1.37), and one before v1.37 refuses the whole upload. See "Diagnostics v1.26".

v1.37 (2026-12-10, beta.7 resume telemetry): `POST /api/diagnostics` leaves out a launch event that matches the event grammar but whose name or key it doesn't know, instead of refusing the whole upload, and answers `dropped` with their count. A newer app's events no longer break "Send" on an older server. Additive; older apps ignore `dropped`. See "Diagnostics v1.26".

v1.36 (2026-12-03, weekly-cheer review): `GET /api/widget/weekly` also answers the account's `timeZone`, so a phone whose stored zone the account has since left moves its weekly cheer to the account's zone. Additive; older apps ignore it. See "Weekly summary switch and weekly cheer v1.32".

v1.35 (2026-11-30, architecture review R5/R7, step 4): export and import use one data document, format v3 (camelCase, UUID ids, records as stored), in JSON and CSV. `POST /api/me/import` reads only v3 and answers a v2 file with 426 `update_required`; a retried import is harmless; a file naming another account's records gets a generic 409. The merge preview gains `keptNoteDates`. Ships in one release with step 3. See "Data document v3 v1.35". The same release adds a web minimum: a web build below `Ember:Web:MinVersion` gets 426 `update_required` like an old Android app, and its update screen reloads into the current build. See "Minimum app version v1.33".

v1.34 (2026-11-30, architecture review R3, step 3): habits, routines and moods get UUID ids, written lowercase with dashes. New records get a UUIDv7 from whoever creates them, existing records a UUIDv8 derived from their old int id, and create endpoints take an optional `id`. An int id where a UUID belongs gets 426 `update_required`. Ships in one release with step 4. See "Record ids v1.34".

v1.33 (2026-11-29, Nico on the minimum app version: "Yes, update screen"): an Android app below `Ember:Android:MinVersion` gets 426 `update_required` on every `/api` route and shows a full-screen update view. Unset, nothing changes. See "Minimum app version v1.33".

v1.32 (2026-11-29, Nico on the weekly summary: "Build both (Recommended)"): the account gains `discordWeeklySummary` (the Sunday DM can be turned off on its own), in the API, export and import, and the widget key can read the week's cheer for the phone (`GET /api/widget/weekly`). See "Weekly summary switch and weekly cheer v1.32".

v1.31 (Nico on the pill box: "you'd need a way to customize each part of the widget (aka the 1st, 2nd, 3rd)"): a habit with the pills picture can give each slot a name and a note (`pillSlots`), in the API, export and import. See "Pill slots (v1.1)" in `habit-visuals-v1.md`.

Request and response shapes: `openapi.json` next to this file, written by the API build, is their source; this contract describes behavior.

v1.30 (2026-11-28, Nico on the habit visuals concept: "Both look conceptually good, build them as is please."): a build habit can show an optional picture on Today (`picture`, `portionAmount`, `portionUnit`, `pictureOfferAnswered`), and the account gains `suggestPictures` and `units`, in the API, export and import. See `habit-visuals-v1.md`.

v1.29 (2026-11-24, Nico on Ember's copy of feedback in Lookout: "Ember keeps a copy (Recommended)"): Lookout owns feedback's board, status, comments and email. Ember keeps what a signed-in user sent only for the export and the deletion, so the export's reports no longer have `status`, `resolved_at` and pictures, and the daily digest, `--feedback-status` and the ops board are gone. See "Feedback copy v1.29".

v1.28 (2026-11-23, Nico: "Build this too." on "Habit timer: 'Walk for 30 minutes' starts a timer that tells you when it's done. You liked this one."): a build habit can have a timer length in minutes (`timerMinutes`), in the API, export and import. The running timer lives on the device and is never sent. See "Habit timer length v1.28".

v1.27 (2026-11-21, the server and the phone couldn't tell a skip from a count of 0): a check-in log stores whether it was written by a skip. Day objects gain `skipped`, a skip of today ends that day's reminders on every channel and leaves the habit out of its routine's reminder, a routine whose members left are skipped closes like a done one, and the missed-day message leaves out a skipped day. A Discord skip keeps the day's check-ins; the web's "Not done" writes count 0. See "Skip marker v1.27".

v1.26 (2026-11-21, Send diagnostics): the Android app can send an anonymous technical report (versions, launch events, recent exit reasons) to the Ember team and gets a reference code to quote in Discord (`POST /api/diagnostics`). See "Diagnostics v1.26".

v1.25 (2026-11-21, Lookout #9 review): an account import keeps the Today order: `settings.today_order` is remapped to the new ids under the `PUT /api/me/today-order` rules, and the no-account upgrade sends the device's order. The web export (`GET /api/me/export`) now holds the account's linked feedback reports with their pictures and its sign-in sessions (decision D7); the bot's `/export` is unchanged. See "Export format v2".

v1.24 (2026-11-20, Nico on a tester's wish for "a passed tick, for the good feeling"): a let-go habit can be marked "made it today", a warm acknowledgement only, with no streak, no effect on days without or any number, and no nudge when it is skipped. See "Made it today v1.24".

v1.23 (2026-11-19, Nico on the Fireside storyboard, boards 10 to 15: "Looks good."): Today shows only what is for today, in an order the account can set (`todayOrder`, `PUT /api/me/today-order`), and each habit can carry a short note per day (`/api/habit-notes`, `/api/habits/{id}/notes/{date}`), offered after a check-in only when `offerHabitNote` is on. See "Today order and habit notes v1.23".

v1.22 (2026-11-18, Nico: "one person generates an 8-digit or -letter code and the other person adds that in their app. Like that we don't even need to deal with requests."): Fireside ("Am Lagerfeuer" in German), friends who send each other one of five fixed warmth messages, added with single-use codes, off by default, no seen markers, counts or replies. See "Fireside v1.22".

v1.21 (2026-11-18, Nico: "It should work both ways, helping with getting rid of a bad / unwanted habit while simultaneously helping with keeping good ones." and "Build both"): a habit is either built up or let go of; let-go habits count days free instead of a streak, a slip is one tap and never a failure, and the moment flow gains a craving practice. See "Let go habits v1.21".

v1.20 (2026-11-18, user feedback: the order of routines sets the focus when opening the app): users choose the order of their routines. See "Routine order v1.20".

v1.19 (2026-11-18, user feedback: browser reminders should say which habit they are about): each browser can opt in to reminders that name the habit or routine, off by default. See "Browser reminder names v1.19".

v1.18 (2026-11-14, Nico: "when the user first creates a habit, we prompt them if they want streaks active or not ... it makes sense to point users in the direction of something that app can do when the time is right. We don't want to overload them, but we do want them to have the chance to experience everything"): the app shows one-time tips at the right moment, starting with the streaks question after the first habit; which tips an account has seen is stored on the account. See "Tips v1.18" and the Tips section of docs/contracts/companion-v1.md.

v1.17 (2026-11-13, Nico: "Localization. At least english and german", and he chose to hold the companion release for it): every account has a language (`en` or `de`) used for the app, emails, notifications and the Discord bot. See "Language v1.17" and docs/contracts/i18n-v1.md.

v1.16 (2026-11-13, Nico chose "Full pivot now": "The moment flow plus repositioning Ember as a companion now: new pitch on both sites and in-app, streaks off by default, legal check started."): Ember becomes a companion with an "I need a moment" flow that runs entirely on the device; streaks become an account setting, off for new accounts; a journal entry for today no longer needs a habit. See "Companion v1.16" and docs/contracts/companion-v1.md.

v1.14 (2026-11-12, Nico: "what if we just make it so that every habit always reminds you everywhere you have allowed it?" and "I believe we should not limit to one device."): reminders go to every destination the user allowed: Discord DMs (after the bot asks once), each browser and each phone running the app, each switched on or off in Settings (`GET`/`PATCH /api/me/reminder-destinations`, `POST /api/me/phones`); habits and routines store only the destinations they skip (`reminderExclusions`); `reminderChannels` is derived and deprecated; logging anywhere closes the browser notification. See "Reminder destinations v1.14".

v1.15 (2026-11-12, Nico: "It should be limited to pictures, but not one. Maybe up to 5 with a combined size of like at most 10mb or something?", and: "the feedback should give the options for a title, a description, attachments and it should auto send the version, the time at which it was sent and the user that sent it. ... unless they choose to be anonymous."): feedback has a title, up to 5 pictures and an anonymous option, in the apps and in Discord; pictures stay on the server until the report is handled, and the digest names their ids only. See "Feedback pictures v1.14".

v1.13 (2026-11-12, Nico: "Well we can change that, no?", and on the email: "we should probably make it so resend sends it like once a day or something, if something new exists."): in-app feedback from the web app, the Android app and Discord (`POST /api/feedback`, `/feedback`), mailed to the operator in one daily digest when there is new feedback. See "Feedback v1.13".

v1.12 (2026-11-11, after v1.11, Nico: "we need the option to set when that happens throughout the day"): a habit has several reminder times a day (`reminderTimes`), up to its `timesPerDay`; `POST /api/habits` takes `reminderChannels`. See "Reminder times v1.12".

v1.11 (2026-11-11, Nico: "We can also make the mail send you a code that you just add in the app instead of using your password"): the confirmation email carries a 6-digit code; entering it (or opening the emailed link) confirms the email and signs in (`POST /api/auth/confirm-email-code`). See "Sign-up code v1.11".

v1.10 (2026-11-11, Nico: "Done action on reminders outside Discord"): one-tap Done on single-habit web push reminders through a one-time token (`POST /api/reminders/done`); push subscriptions follow their sign-in session. See "Reminder Done v1.10".

v1.9 (2026-11-11, Nico: "Android Discord sign-in"): the Android app signs in with Discord through the system browser, PKCE and a one-time code (`POST /api/auth/discord/native/token`). See "Native Discord sign-in".

v1.7 follow-up (2026-11-03): enabling 2FA and importing a journal key need the login password; import, merge and body details pinned from team backend's defaults.

v1.7 (2026-11-03, Nico: "I still want all of them to exist"): three levels of privacy. No account (data only on the device), an account (synced, the default), and an account with an end-to-end encrypted private journal (opt-in). Two-factor sign-in (TOTP). Importing device data into a new account. See "Privacy levels v1.7".

v1.6 (2026-11-03, Nico: "do all 5"): the leaderboard is gone; flexible schedules (set weekdays, several times a day); routines; a journal for the day with moods; day stats for the year view; native "Done" from a reminder and an Android home-screen widget. See "Features v1.6". Defaults marked *(default)* are the department lead's until Nico says otherwise.

v1.5 (2026-11-03): bearer access tokens live 15 minutes; a password reset lifts a lockout; mail limits per client IP, per address across clients and per day; request bodies are capped at 64 KiB.

v1.4 (2026-11-02, Nico): the theme is an account setting synced across devices; an account without a chosen timezone takes the device's zone automatically.

v1.3 (2026-11-01): auth rate limits cover only credential and mail endpoints; native app (Capacitor) origins and bearer flow; `mobile` reminder channel; offline day edits.

v1.2 (2026-11-01): login never reports `LockedOut` (a locked account answers `Failed`); email confirmation needs the account's password, so a confirmation link can't activate a password someone else chose.

v1.1 (2026-11-01): CSP allows inline styles, `returnUrl` rejects control characters, static serving includes `/legal/*.md`, test host seeding takes `habitStartDate`.

Shared interface between `src/Ember.Api` (producer, team `api`) and `web/` (consumer, team `web`). Changes go only through the department lead and bump the version.

## Conventions

- Same origin. All endpoints live under `/api`, except `GET /health`. In production the API also serves the built web app; static files include `/legal/*.md` (served as `text/markdown`), and its SPA fallback to `index.html` never applies to `/api/**` or `/health` (an unknown `/api` path is a JSON 404).
- Ports: the API listens on `http://localhost:5080` (team `api`) or `5081` (team `web`'s own runs); the Angular dev server proxies `/api` to it.
- JSON with camelCase names. Dates are local calendar days as `yyyy-MM-dd`, times of day as `HH:mm`, instants as ISO 8601 UTC. Enums are lowercase strings.
- Errors are RFC 7807 problem details (`application/problem+json`). Apart from the Identity endpoints listed below, `type` holds one of these codes:

| HTTP | `type` | Meaning |
| --- | --- | --- |
| 400 | `validation` | Bad input; `errors` maps field name to messages |
| 401 | `unauthenticated` | Not signed in (never a redirect) |
| 403 | `forbidden` | Signed in but not allowed |
| 403 | `consent_required` | Health-data consent for the current policy version is missing or withdrawn; the client shows the consent step |
| 403 | `fireside_consent_required` | Turning Fireside on needs the current Fireside consent (`consentVersion`); the client shows the Fireside consent step |
| 403 | `antiforgery` | Missing or wrong `X-XSRF-TOKEN` |
| 404 | `not_found` | Missing, or belongs to another user (never reveal which) |
| 409 | `habit_limit` | 25 habits already |
| 409 | `conflict` | Linking, unlinking or merge not allowed, or a create's chosen `id` belongs to another account (v1.34); `detail` is a short user-facing reason |
| 401 | `invalid_code` | An emailed sign-up code that didn't work, for any reason (v1.11) |
| 410 | `expired` | A reminder action token that can no longer be used (v1.10) |
| 422 | `before_habit_start` / `in_future` | Day outside the editable range |
| 422 | `invalid_id` | A create's chosen `id` isn't a UUIDv7 (v1.34) |
| 426 | `update_required` | The Android app is below the minimum version, or the request names a habit, routine or mood by an int id; the client shows its update screen (v1.33, v1.34) |
| 413 | `too_large` | A diagnostics upload whose stored report would be over 64 000 bytes (v1.26) |
| 429 | `rate_limited` | Too many attempts; `Retry-After` header set |
| 500 | `internal` | No detail leaks |
| 503 | `busy` | The diagnostics queue is full for now; try again later (v1.26) |

- Clients send `X-Ember-Client: {platform}/{version}` on their own `/api` calls (platform `web`, `android` or `discord`; version 1 to 32 of `0-9A-Za-z.+_-`, for example `android/1.4.2`). The API stores it on the sign-in session (`AuthSession.Platform`, `AppVersion`) and ignores any other value.
- Every endpoint acts only on the signed-in user. Another user's habit ID behaves exactly like a missing one (404).
- Consent gating follows Core exactly: an endpoint returns `consent_required` where the Core call does (`HabitWriteResult.ConsentRequired` from `AddHabitAsync`; any `DayEditResult.ConsentRequired`, which includes every check-in write; `SlipResult.ConsentRequired` when adding a slip), and also for `POST /api/account/merge`. Clearing a day and removing slips stay allowed. Reads, settings, export and delete never need consent. A withdrawn consent counts as no consent.
- `POST` and `DELETE` endpoints that take a JSON body need at least `{}` even when every field is optional (for example `journal-key/turn-off`); without a body they answer 404.
- Every `/api` response has `Cache-Control: no-store`. The app sends `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy` with `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; frame-ancestors 'none'`, and HSTS outside Development.

## Auth

Browser: cookie auth. Mobile (Phase 7): bearer tokens from `/api/auth/login` (or `/api/auth/discord/native/token`) and `/api/auth/refresh`.

### Native app (Phase 7)

- The Capacitor app runs the same Angular build from the origins `https://localhost` (Android) and `capacitor://localhost` (iOS). CORS allows these in addition to `Ember__WebOrigin`, configurable as `Ember__NativeOrigins` (comma-separated, exact origins only, `*` rejected), with `Authorization` and `Content-Type` headers and without credentials; only the web origin gets credentials. These origins identify nothing (every Capacitor Android app is `https://localhost`); auth is the bearer token alone.
- The native app uses bearer tokens only: `POST /api/auth/login` without cookie flags, then `POST /api/auth/refresh`. It sends `Authorization: Bearer`, never cookies, so antiforgery doesn't apply. The access token lives in memory only; the refresh token only in the platform's secure storage (Android Keystore-backed, iOS Keychain), never in `localStorage` or Preferences. On a 401 the app refreshes once (single flight) and retries. The native build calls the absolute `{WebOrigin}` API base; the web build stays relative and same-origin.
- Bearer tokens belong to a server-side session like cookies (see Sessions below): logout with the bearer token ends that session, and its access and refresh tokens stop working at once. A refresh token also fails once its session ends. Native logout and account delete wipe the stored tokens and the device's local state for that user (scheduled notifications, cached habits, queued offline edits).
- Discord link and merge are browser-only in v2. The app's Settings shows the Discord state and opens `{WebOrigin}/settings` in the system browser to link, and re-reads `GET /api/me` when the app resumes. Discord sign-in works in the app (see "Native Discord sign-in" under Discord).
- Sign-up, confirm and reset links open the web app (`{WebOrigin}`); the user then signs in in the app.

### Antiforgery

- `GET /api/auth/antiforgery` → 204 and sets the `XSRF-TOKEN` cookie (readable by JS). The token is tied to the signed-in identity, so the client fetches it on app start, after login, after Discord sign-in and after logout.
- The browser sends it as the `X-XSRF-TOKEN` header on every POST, PUT, PATCH and DELETE (Angular `HttpClient` does this by default).
- Enforced on every unsafe request authenticated by the cookie scheme → 403 `antiforgery`. Exempt: anonymous JSON-only auth POSTs (register, login, confirmEmail, confirm-email-code, resendConfirmationEmail, forgotPassword, resetPassword) and bearer-authenticated requests.

### Identity endpoints (`/api/auth`)

These keep the routes, request and response shapes of ASP.NET Core Identity's API endpoints; Ember maps them itself over Identity's user and sign-in managers:

- `POST /api/auth/register` `{ email, password }` → 200 for any well-formed request, whether or not the email is taken (a taken address gets an "already registered" email instead). 400 `validation` problem with Identity error codes as `errors` keys (`PasswordTooShort`, `InvalidEmail`, ...) for a bad password or email. Password rule: at least 10 characters, no composition rules.
- `POST /api/auth/login?useCookies=true` or `?useSessionCookies=true` (when "stay signed in" is off) `{ email, password }` → 200 and the cookie. Failure: 401 problem whose `detail` is `Failed` (wrong credentials, or the account is locked; the two are indistinguishable on purpose) or `NotAllowed` (email not confirmed). The client shows these as a login error, not as a session expiry. Without either flag it returns `{ tokenType, accessToken, expiresIn, refreshToken }`.
- `POST /api/auth/refresh` `{ refreshToken }` → new tokens.
- `POST /api/auth/confirmEmail` `{ userId, code, password }` → 200 and the email is confirmed (the client then signs in normally). 401 problem for a bad or expired code or a wrong password (indistinguishable). Rate-limited like login and counted towards lockout. The web page `/confirm-email` asks for the password the user chose at sign-up and links to forgot-password; a successful password reset through the emailed code also confirms the email. `GET` on this path is not supported. Kept for links in emails sent before v1.11; newer emails carry the sign-up code instead (see "Sign-up code v1.11").
- `POST /api/auth/resendConfirmationEmail` `{ email }` → 200 always. Mails a new sign-up code that replaces the old one (v1.11).
- `POST /api/auth/forgotPassword` `{ email }` → 200 always.
- `POST /api/auth/resetPassword` `{ email, resetCode, newPassword }` → 200, or 400 `validation` problem.
- `/api/auth/manage/*` is not exposed (404). No email or password change in v2 besides reset.

Custom:

- `POST /api/auth/logout` → 204, clears the cookie and ends this device's session only (cookie or bearer); other devices stay signed in. Anonymous → 204, no-op.
- `POST /api/auth/logout-everywhere` → 204, same shape and antiforgery rule as logout: ends every session of the account (this device included) and rotates the security stamp. Anonymous → 204, no-op.
- **Sessions.** Every sign-in (password, 2FA, Discord; cookie or bearer) creates a server-side session whose ID travels in the `ember:sid` claim of the cookie and of both bearer tokens. A cookie, access token or refresh token is accepted only while its session exists and hasn't expired (checks cached up to 60 s in the API process, dropped at once when a session ends); one without the claim, issued before sessions existed, is rejected, so its holder signs in again. A session lives 14 days, like the cookie and the refresh token, and slides forward while in use; a user keeps at most 50, and a new sign-in ends the oldest beyond that. Expired sessions are deleted daily. A new cookie sign-in (password, 2FA or Discord) on a browser that already has a session ends that session. A password reset ends every session; turning 2FA on or off, linking or unlinking Discord and an account merge end every other session and keep the current one (cookie or bearer, refresh token included). Starting 2FA setup (`/me/2fa/setup`, a new authenticator key while 2FA is off) ends no session. Account deletion ends every session at once, and a merge ends every session of the merged-away account; the web export lists the sessions without their ids (v1.25).

Identity options: confirmed email required to sign in, unique emails, lockout after 5 failures for 15 minutes; a successful password reset lifts the lockout. Security stamp changes on password reset, Discord link, unlink and merge; cookies revalidate every 5 minutes, and the cookie and refresh token are accepted whatever their stamp while their session is live (sessions are what signs devices out).

Emails link to the web app, built from the configured `Ember__WebOrigin` (never the request host), with URL-encoded values: `{WebOrigin}/confirm-email?userId=…&code=…` and `{WebOrigin}/reset-password?email=…&code=…`. The web pages call the API and then remove `code` from the address bar.

Rate limits: per client IP (after forwarded headers) on the credential endpoints only (register, login, refresh, confirmEmail, confirm-email-code, resendConfirmationEmail, forgotPassword, resetPassword), plus on the mail-sending ones (register, resendConfirmationEmail, forgotPassword): per endpoint, email address and client IP (5 per hour), per email address across clients (20 per hour), per client IP (10 per hour) and in total (200 per day), each answering 429 `rate_limited`. Every other `/api/auth` request (antiforgery, logout, the Discord redirect steps, and any endpoint added later) falls under a loose per-IP cap of 300 per minute instead.

### Discord

- OAuth2 scope `identify`. The callback path is exactly `/api/auth/discord/callback`; the full redirect URI registered with Discord is `{WebOrigin}/api/auth/discord/callback`.
- `GET /api/auth/discord/login?returnUrl=/today` → challenge. On return:
  - a known Discord ID signs in its account (migrated and bot-only users included);
  - an unknown Discord ID creates an account through Core `ResolveOrCreateDiscordUserAsync` (the same bot-only shape) and signs it in;
  - redirects to `returnUrl` when it is a local path (starts with a single `/`, not `//` or `/\`, and contains no control characters, raw or percent-encoded such as `%09`), else `/today`.
- `POST /api/auth/discord/link/start` `{ password }` (signed in, antiforgery) → 204 and a link grant: an opaque, HttpOnly, SameSite=Strict cookie (Secure outside Development) for `/api/auth/discord/link`, bound to the signed-in user, valid 5 minutes, used once. A wrong password answers 400 `validation` on `password` and counts toward lockout (a locked-out account gets the same answer); rate-limited like the 2FA endpoints. 409 `conflict` for an account without a password.
- `GET /api/auth/discord/link` (signed in) → challenge. An account with a password needs a link grant first; the request consumes it, and without a valid one (missing, expired, used or another user's) it redirects to `/settings?discord=password` instead. An account without a password (it signed up with Discord) needs no grant. The flow is bound to the user who started it; on return, a different or missing signed-in user ends at `/settings?discord=error`. Otherwise it redirects to:
  - `/settings?discord=linked` when the Discord ID was free (login added) or already this account's;
  - `/link/merge` when the Discord ID belongs to a bot-only account (no password, no email). A pending merge is stored in a data-protected, HttpOnly cookie bound to the signed-in user's ID and security stamp, valid 15 minutes, used once;
  - `/settings?discord=conflict` when it belongs to an account with a password, or this account already has a different Discord login.
- Any OAuth failure (user cancelled, `access_denied`, remote error) redirects to `/login?discord=error` (login flow) or `/settings?discord=error` (link flow).

#### Native Discord sign-in (Android app)

- The app makes a PKCE verifier (32 random bytes, base64url, kept in memory only) and opens the system browser at `{WebOrigin}/api/auth/discord/login?client=native&challenge=<base64url SHA-256 of the verifier>&scheme=<its application ID>` (v1.40). `returnUrl` is not sent; the app keeps it. A challenge that isn't 43 base64url characters redirects straight to the error below.
- The Discord flow runs in the browser with the same callback (`{WebOrigin}/api/auth/discord/callback`, no extra redirect URI at Discord) and the same accounts rule as the web: a known Discord ID is its account, an unknown one creates the bot-only shaped account. Nothing signs the browser in. It ends in a redirect to the fixed app URL `{scheme}://auth/discord?code=<code>`, where `{scheme}` is one of the two fixed schemes `app.ember.habits` (the default, also for a missing or unknown `scheme`) and `app.ember.habits.staging` (the staging app, only with `Ember:StagingApp` on, so production never ends there), never a URL from the request; a cancel or failure ends at `{scheme}://auth/discord?error=discord`.
- The code is 32 random bytes (base64url, 43 characters), kept only as a SHA-256 hash in the API process's memory, bound to the user and the challenge, valid 2 minutes, one exchange at a time. The app accepts only that exact URL with exactly one `code` (43 base64url characters) or `error` parameter while a sign-in it started is pending, and ignores any other URL.
- `POST /api/auth/discord/native/token` `{ code, verifier, twoFactorCode?, twoFactorRecoveryCode? }` (anonymous, no antiforgery, rate-limited like login) → 200 with the same bearer token response as `POST /api/auth/login` (`tokenType`, `accessToken`, `expiresIn`, `refreshToken`), with a new session. An unknown, used or expired code, or a verifier whose SHA-256 isn't the challenge, answers 401 `Failed`; a wrong verifier or an expired code also ends the code. Once used, the code is gone.
- An account with 2FA: the exchange without a code answers 401 `RequiresTwoFactor`, keeps the code and gives it 5 minutes; the app asks for the second factor and repeats the exchange with the same code and verifier plus `twoFactorCode` or `twoFactorRecoveryCode`. A wrong code answers 401 `Failed`, keeps the code and counts toward lockout as on `POST /api/auth/discord/2fa`; a locked-out account answers `Failed`.
- Android: `MainActivity` (`singleTask`) has a `VIEW`/`BROWSABLE` intent filter for `{its application ID}://auth/discord`; the app listens with `@capacitor/app` `appUrlOpen` and closes the browser. Another app can claim the same scheme and see the code, which PKCE makes useless to it. PKCE does not stop a malicious app from starting its own flow with its own verifier and receiving the code for an account whose owner approves it in the browser (client impersonation, RFC 8252 §8.6); a verified Android App Link (`https` redirect plus `/.well-known/assetlinks.json` with the release signing certificate) closes that and is planned before a public Play release.
- `DELETE /api/me/discord` → 204. 409 `conflict` unless the account has a password and a confirmed email (otherwise it could no longer sign in).

### Account merge *(Superseded in v1.14, see "Reminder destinations v1.14".)*

- `GET /api/account/merge` → 200 `{ habits: int, logs: int, dayMarks: int, habitNames: string[], kept: { timezone, graceDaysPerWeek, leaderboardOptIn } }`, or 404 when no valid merge is pending. `kept` is the signed-in account's settings, which win.
- `POST /api/account/merge` → 204. Needs consent on the signed-in account. In one transaction, after re-checking that the source is still bot-only, the Discord login still points at it and the signed-in account still has no Discord login:
  - moves habits and their logs to the signed-in account; both habits stay when names collide; the 25-habit limit does not block a merge;
  - moves day marks, keeping one when both accounts marked the same day;
  - moves the Discord login, deletes the now-empty bot-only account, reschedules reminders in the signed-in account's timezone, and consumes the pending merge.
  - 404 when nothing valid is pending; 409 `conflict` when a re-check fails.
- `DELETE /api/account/merge` → 204, cancels.

## Me

- `GET /api/me` →
  ```json
  {
    "id": "guid", "email": "a@b.c", "emailConfirmed": true, "hasPassword": true,
    "discord": { "linked": true, "id": "123" },
    "timezone": "Europe/Berlin", "timezoneSet": true, "localToday": "2026-11-01",
    "graceDaysPerWeek": 1, "theme": null,
    "consent": { "given": true, "policyVersion": "2026-11-v3", "currentPolicyVersion": "2026-11-v3", "withdrawnAt": null, "deletesAt": null },
    "dmReminders": { "paused": false }
  }
  ```
  `email` is null for accounts created through Discord. `discord.id` is null when not linked.
- `PATCH /api/me` `{ timezone?, graceDaysPerWeek? (0–3), theme? }` → 200 `Me`. Unknown IANA zone → 400. (`leaderboardOptIn` was removed in v1.6; a PATCH that still sends it is not an error, the field is ignored.)
- `theme` is the account's theme id: `hearthlight`, `fieldnotes`, `tidepool`, `marigold`, or null (never chosen; the app shows the default, Hearthlight). A PATCH sets it to one of those ids; any other value → 400 `validation`. A PATCH without `theme` leaves it unchanged. The bot ignores it; export includes it.
- Clients (web and native): after sign-in, when `timezoneSet` is false, the app sends `PATCH /api/me { timezone }` once with the device's IANA zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`) if the server knows it; a failure is ignored and retried on the next app start. A zone the user picked (`timezoneSet: true`) is never changed automatically.
- `consent.given` is false while the consent is withdrawn. `withdrawnAt` (instant or null) is when it was withdrawn or declined (or, for an account that held health data without ever agreeing, when that rule shipped). `deletesAt` is `withdrawnAt` + 30 days while withdrawn with health data left, else null. Then Ember deletes the habits (with check-ins, slips and reminders), low days, day notes, moods and "What helps me" list, and keeps the account, settings and routines. A reminder goes out 3 days before; the deletion waits at least 3 days after it.
- `POST /api/me/consent` `{ policyVersion, ageConfirmed }` → 204. 400 `validation` on `ageConfirmed` unless it is `true`, and on `policyVersion` when it isn't the current version. Agreeing again clears `withdrawnAt` and cancels the deletion.
- `POST /api/me/consent/withdraw` → 204, also when there was nothing to withdraw. While withdrawn nothing new is saved (`consent_required`), reminders, the weekly summary and the missed-day reflection stop, and export stays available.
- `POST /api/me/consent/decline` → 204 ("No thanks"). Withdraws like `withdraw` when the account has current consent or health data; otherwise it only holds back the bot's consent prompt.
- `POST /api/me/dm-reminders/resume` → 204.
- `GET /api/me/export?format=json|csv` → file download. Same content as the bot's `/export`, plus the account's email and Discord ID (and, after the push slice, reminder channels and push subscription endpoints). *(Superseded in v1.14, see "Reminder destinations v1.14".)*
- `POST /api/me/delete` `{ password?, confirm: "DELETE" }` → 204, deletes everything, signs out. Needs the current password when the account has one; otherwise the typed `confirm` value. 400 `validation` on a mismatch.

## Habits

`Habit`:

```json
{
  "id": 1, "name": "Water", "frequency": "daily", "weeklyTarget": null,
  "reminderTime": "09:00", "pausedFrom": null, "pausedUntil": null, "pausedToday": false,
  "createdAt": "2026-10-01T08:00:00Z", "startDate": "2026-10-01",
  "today": { "date": "2026-11-01", "state": "pending", "completed": null, "count": 0, "skipped": false },
  "stats": { "streak": 4, "graceUsed": 0, "bestStreak": 9, "last7": 5, "week": { "done": 2, "target": 3 } }
}
```

- `state` is one of `beforestart`, `done`, `notdone`, `pending`, `lowday`, `paused` (Core `DayState`). The web app never renders `notdone` as "missed" or in red; it is just an empty day.
- Daily habits: `stats.streak`, `graceUsed` and `bestStreak` from Core `ConsecutiveStreak` and `BestStreak`; `last7` from `FlexibleStreak`; `week` is null.
- Weekly habits: `stats.streak`, `graceUsed` and `bestStreak` are null; `week` from `PeriodProgress` (Monday to Sunday); `last7` as for daily habits. Every-few-weeks and monthly habits (v1.44) have `week` null too; every weekly and monthly habit has `stats.period` (see "Longer intervals v1.44").

Endpoints:

- `GET /api/habits` → `Habit[]`.
- `GET /api/habits/{id}` → `Habit`.
- `POST /api/habits` `{ name (1–100 chars after trimming), reminderTime?, frequency, weeklyTarget? (1–6, weekly only) }` → 201 `Habit`.
- `PATCH /api/habits/{id}` `{ name?, reminderTime?, clearReminder?, frequency?, weeklyTarget? }` → 200 `Habit`. All fields are validated before anything is written.
- `DELETE /api/habits/{id}` → 204.
- `POST /api/habits/{id}/pause` `{ until: "yyyy-MM-dd" | null }` → 200 `Habit`. `null` resumes (Core `PauseHabitAsync` rules). `until` before the user's local today → 400.
- `GET /api/habits/{id}/days?from=yyyy-MM-dd&to=yyyy-MM-dd` → `[{ date, state, completed, count, skipped }]` (`count` v1.6, `skipped` v1.27), oldest first. Default: the 14 days ending today. At most 366 days per request; any past day back to the habit's start can be fetched.
- `PUT /api/habits/{id}/days/{date}` `{ completed: bool }` → 200 `Habit`. Check-in and backfill.
- `DELETE /api/habits/{id}/days/{date}` → 200 `Habit`. Clears the day.
- `GET /api/habit-templates` → `[{ key, name, description, suggestedReminderTime: "HH:mm", frequency, weeklyTarget }]` from Core `HabitTemplates` (`name` is `DisplayName` with its emoji; `weeklyTarget` is null for daily templates).

## Low days and stats

- `GET /api/low-days?from&to` → `string[]` of dates (default: the last 366 days).
- `PUT /api/low-days/{date}` → 204. `in_future` after the local today, `before_habit_start` before the user's earliest habit start. `DELETE /api/low-days/{date}` → 204.
- `GET /api/stats/weekly` → `{ totalDone, totalPossible, headline, footer, habits: [{ habitId, name, done, possible, streak }] }` for the 7 days ending yesterday (Core `WeeklySummary`). `headline` and `footer` are plain text: Discord markdown stripped, emoji kept. `streak` is null for weekly and monthly habits; an every-few-weeks or monthly habit's `possible` is its `done` (v1.44). When nothing was possible that week (`totalPossible` 0, Core `HasSummarableWeek` false, the bot sends no summary), `headline` and `footer` are empty strings.

## Web push (Phase 6 server slice)

- `GET /api/push/vapid-public-key` → `{ key }`.
- `POST /api/me/push-subscriptions` `{ endpoint, keys: { p256dh, auth } }` → 204. `endpoint` must be `https` on a known push service host (Google FCM, Mozilla, Microsoft WNS, Apple); anything else → 400. An endpoint already stored for another account moves to the caller (shared device). At most 10 per account.
- `DELETE /api/me/push-subscriptions?endpoint=<url-encoded>` → 204, only the caller's own. The web app calls it before logout.
- `Habit.reminderChannels`: `("discord" | "webpush" | "mobile")[]`, settable via `PATCH /api/habits/{id}`. Default: `discord` for habits created in the bot or before this slice, `webpush` for habits created in the web app. Empty means no reminders. A channel the user can't receive (no Discord login, no push subscription) is skipped silently. `mobile` is never dispatched by the server: the native app schedules local notifications on the device for habits that have it, so they fire offline. Turning on "Remind me on this phone" for a habit sets its channels to `mobile` only (replacing `discord` and `webpush`), so the same reminder never arrives twice; the UI says so. Turning it off restores the channels this device remembered for the habit, or else `discord` when the account has Discord, else `webpush` (the server doesn't store the creation channel). Adding `discord` or `webpush` to a `mobile` habit removes `mobile`. *(Superseded in v1.14, see "Reminder destinations v1.14".)*
- Notification payload (Angular service worker shape): `{ "notification": { "title": "Ember", "body": "<text>", "data": { "onActionClick": { "default": { "operation": "navigateLastFocusedOrOpen", "url": "/today" } } } } }`. The body names no habit by default ("A gentle nudge from Ember"), since it can show on a lock screen.
- Until the slice lands these return 501 and `reminderChannels` is absent; the web app hides push settings on 501. *(Superseded in v1.14, see "Reminder destinations v1.14".)*

## Health

- `GET /health` → 200 when the API and database are reachable.

## Minimum app version v1.33

- Config: `Ember:Android:MinVersion` (`Ember__Android__MinVersion`), an Android `versionName` such as `beta-0.11.1`, `0.11.0` or `0.11.0-beta.2`, and since v1.35 `Ember:Web:MinVersion` (`Ember__Web__MinVersion`), a web build's version, which is the newest entry in `release-notes.json` (for example `beta-0.11.1` or `0.10.0-beta.6`). Each gates only its own platform. Unset or blank gates nothing. A value that isn't a version stops the API from starting.
- Versions are 1 to 4 dot-separated numbers, then an optional `-` pre-release and an ignored `+` build suffix, ordered like SemVer: missing numbers count as 0 (`1.4` = `1.4.0`), and a pre-release comes before its release (`0.11.0-beta.2` < `0.11.0`).
- Since v1.48 versions are named `beta-<major>.<minor>.<patch>` (from beta-0.11.1). Such a name is the beta of its numbers, read as `<numbers>-beta`, and letter-led dot identifiers after the numbers continue that pre-release (the staging app's `beta-0.11.1.stg.<build>` is `0.11.1-beta.stg.<build>`). Both shapes order against each other: `0.11.0-beta.1` < `beta-0.11.1` < `beta-0.11.1.stg.<build>` < `0.11.1` < `beta-0.11.2`; `beta-0.11.1` equals `0.11.1-beta` and sorts below `0.11.1-beta.1`. A minimum may be written in either shape.
- Gate: a request to any `/api` route whose `X-Ember-Client` is `android/<v>` or `web/<v>` with `<v>` below that platform's minimum gets 426 `update_required` (problem details, `Cache-Control: no-store`, the usual CORS headers), before rate limits and authentication. Nothing outside `/api` is gated: `/health`, the web app, `/download/latest.json` and `/release-notes.json` stay open. The update screen needs no API call.
- Never gated: `discord/*` clients, a missing, repeated or unreadable header, and a version that doesn't parse. The Android widget's own fetches send no `X-Ember-Client`, so they are not gated either.
- Why web has a minimum (v1.35): the server always serves the current web build, but a browser keeps running the bundle its service worker cached until the user accepts "A new version is ready", and a plain refresh keeps the old worker in control. A minimum keeps such a bundle from reading or writing in an older wire format. The worker also takes over on its own when the wire format changes (`WIRE_VERSION` in `web/src/sw-handlers.ts`); the minimum catches whatever that misses.
- 426 sits outside every client branch that acts on an error: it ends no session (401), drops no offline edit (400, 404, 422), and isn't read as offline (status 0, the maintenance 503). Apps and web builds from before v1.33 show their generic error and keep their queue and session.
- Client: any `update_required` answer replaces every screen with an update view, heading focused. On Android it says "Please update Ember": the Play build links its Play listing (`app.ember.habits`), and the sideloaded beta offers the newer build through its updater once `latest.json` names one, and until then keeps checking on return to the app and every minute, and shows that it's looking. On the web (v1.35) it says a new version is ready, and "Reload Ember" activates the waiting service worker, or reloads the page when none waits. Nothing on the device is cleared: the session, cached data and queued edits stay, and the updated app carries on. No-account mode answers `/api` on the device, so it is never gated; only its server-bound calls (feedback) can be.
- Fallback answer: while the origin is down, the fallback Worker answers `/api/*` with 503 `application/problem+json`, `type: "maintenance"`, the header `X-Ember-Fallback: 1`, `Cache-Control: no-store` and the usual CORS headers. Since beta.7 the body adds `reason`: `"updating"` while an update is flagged, with `minutes` (a whole number, how long it usually takes), the title "Ember is updating" and `Retry-After: 60`; `"unreachable"` when no update is flagged or the flag can't be read, with `Retry-After: 120`. An older Worker and the staging fallback send no `reason`; clients read that as an update without minutes.
- Client, maintenance: the fallback's 503 stays status 0 for every offline path (offline queue, device copies, offline sign-in), whatever its `reason`. The client tells three cases apart (`unreachableKind` in `web/src/lib/problem.ts`): the device being offline (`navigator.onLine` false) wins, and only it says "You may be offline"; a fallback answer with `reason: "updating"` or none is an update; `reason: "unreachable"`, or any other status 0 while online, is the server being down. Where nothing is on screen yet, Today and sign-in show the update ("Ember is updating", with the minutes when sent; `/login?reason=maintenance`) or the server being down ("The Ember server can't be reached right now", with the contact address; `/login?reason=unreachable`). Both retry on their own after `Retry-After`, kept within 5 to 30 seconds (20 without one). The offline sign-in (`/login?reason=offline`) keeps its Try again. Error lines built by `problemToMessage` name the same three cases. A server error while signing in (`me` answering 5xx) also goes to `/login?reason=unreachable`.

## Test host (team `api` produces, team `web` and the department lead consume)

A runnable host in the test tree, never in `src/` or the Docker image: `dotnet run --project tests/Ember.Api.TestHost -- --urls http://localhost:<port>`. It starts a throwaway Postgres container, applies the migrations, runs the real API with:

- the real Discord OAuth handler, with Discord's token and user endpoints faked at the backchannel HTTP boundary. `GET /test/discord/next?id=<discordId>` sets the Discord ID the next authorization returns. The authorize step redirects straight to the callback.
- a captured outbox instead of SMTP: `GET /test/outbox?email=<address>` returns the latest email's links.
- `POST /test/users/bot-only` `{ discordId, habitStartDate? }` creates a bot-only user with one habit (for the merge journey). `habitStartDate` (`yyyy-MM-dd`) backdates that habit's creation so past days can be backfilled; omitted means today.

## Offline day edits (Phase 7, also used by the PWA)

- The client queues `PUT`/`DELETE /api/habits/{id}/days/{date}` made while offline (keyed by user ID) and replays them in order once online. The server needs no change and replays are idempotent. "Last write wins" means last replayed: an older offline edit can overwrite a newer edit made elsewhere, accepted for v2.
- Dates are computed in the account's timezone (`me.timezone`), not the device's.
- A replay is dropped (with a gentle notice) only on 404, 422 `before_habit_start`/`in_future`, or 400 `validation` (a body the server can no longer accept, for example after the habit changed shape); it never blocks the queue.
- Day notes: a queued day-note edit refused with 400 because the journal changed form in between (queued as plaintext, journal now private, or the reverse) is never silently lost. The client converts it to the journal's current form (encrypts it with the unlocked key, or decrypts it while turning off) and replays it; if it can't right now (journal locked on this device), it moves out of the queue into a held list that doesn't block later edits and is replayed after the next unlock. Any other 400 drops it with the gentle notice, which shows the text so the user can copy it. On `consent_required` it stays queued and the app shows the consent step. On 401, 429, 5xx or network failure it stays queued and is retried.

## Features v1.6

Producer: team `backend` (`src/Ember.Core`, `src/Ember.Bot`, `src/Ember.Api`, migrations, `tests/`). Consumer: team `clients` (`web/`, `mobile/`). Every new user-data table cascades on account delete, is included in both export formats (JSON and CSV), and is merged by account merge like habits are.

### Leaderboard removal

- The bot's `/leaderboard` command, its help text and `User.LeaderboardOptIn` are removed; a migration drops the column. Export no longer has `leaderboard_opt_in` / `leaderboardOptIn`. The web settings toggle and the merge page's leaderboard mention go. Privacy texts (`docs/legal`, the bot's privacy module) drop the leaderboard.

### Schedules

`Habit` gains:

```json
{ "frequency": "daily" | "weekly" | "weekdays", "days": ["mon","wed","fri"] | null, "timesPerDay": 1 }
```

- `weekdays`: `days` lists 1–6 distinct weekdays (`mon`…`sun`, any order in, Monday-first order out); all seven is rejected (use `daily`). `days` is null for `daily` and `weekly`.
- A day that isn't in `days` has the new state `offday`: nothing is expected, it can still be checked in (it then counts as `done`), it is never `pending` or `notdone`, and streaks step over it (it neither extends nor breaks a streak). Grace days apply to scheduled days only.
- `timesPerDay` 1–10 for `daily` and `weekdays` (always 1 for `weekly`). A day carries `count` (0…timesPerDay). The day is `done` when `count >= timesPerDay`; a day with `0 < count < timesPerDay` has the new state `partial`. Streaks count `done` days only; `partial` days count as "showed up" in day stats.
- Day objects (`today` and `GET .../days`) gain `count`: `{ date, state, completed, count }`. `completed` stays (true when done, false when explicitly not done, null otherwise). v1.27 adds `skipped` (see "Skip marker v1.27").
- `PUT /api/habits/{id}/days/{date}` accepts `{ completed: bool }` (unchanged: true sets `count = timesPerDay`, false sets `count = 0` and marks not done, a skip since v1.27) or `{ count: int }` (absolute; a count above `timesPerDay` is clamped to it, so a queued offline edit still lands after the target was lowered; a negative count → 400). Absolute values keep offline replays idempotent. `DELETE` clears the day as before.
- `POST`/`PATCH /api/habits` accept `frequency`, `days`, `timesPerDay`, `weeklyTarget` with the rules above; an invalid combination → 400 `validation` naming the field. Changing `timesPerDay` never takes a done day away: a day that reached its target when it was checked in stays `done` (stored with the day), and a past day whose count reaches a lowered target counts as done too. Only today's day is recomputed against the new target. A checked-in offday counts as `done` and extends the streak like any done day.
- Bot: shows `2/3` style progress for multi-count habits, its check-in button adds one (capped), and the habit setup offers weekdays and times per day. Offdays show as rest, never as missed. Weekly summary and DM reminders skip offdays.
- Reminders (all channels) fire only on scheduled days, and not once the day is `done`.

### Routines

```json
{ "id": 1, "name": "Morning", "reminderTime": "07:30" | null, "reminderChannels": ["mobile"], "habitIds": [3, 1] } *(Superseded in v1.14, see "Reminder destinations v1.14".)*
```

- `GET /api/routines` → `Routine[]`. `POST /api/routines` `{ name (1–50 after trimming), reminderTime?, reminderChannels?, habitIds? }` → 201. `PATCH /api/routines/{id}` (any of those, `clearReminder?`) → 200. `DELETE /api/routines/{id}` → 204 (its habits stay, ungrouped). At most 10 routines per user → 409 `conflict`.
- `habitIds` is ordered and sets membership: a habit belongs to at most one routine; listing it moves it from its old routine. Unknown or foreign ids → 404. `Habit` gains `routineId: int | null`.
- *(default)* While a habit is in a routine with a reminder, the routine's reminder replaces the habit's own (the habit keeps its `reminderTime` for when it leaves the routine; the UI shows it as overridden). A routine reminder fires once per scheduled day for the member habits that are still `pending` or `partial`, and not at all when none are.
- Channels work as for habits (`discord`, `webpush` dispatched by the server; `mobile` scheduled by the app). A routine created without `reminderChannels` gets `webpush`, like a habit created on the web; the native app sends `["mobile"]` when the user picks "Remind me on this phone". The Discord DM may list the pending habit names with check-in buttons (DMs are private). Web push uses the generic body. *(Superseded in v1.14, see "Reminder destinations v1.14".)*
- Routines are in the export and merge; the bot doesn't manage routines (web and app only). Routine writes need no consent.

### Journal for the day (Nico: free text, five moods plus your own)

```json
{ "date": "2026-11-03", "text": "Slept badly, still went for a walk." | null, "mood": "okay" | "custom:4" | null }
```

- One entry per account per local day, not per habit. `text` is free text, 1–2000 chars after trimming (line breaks kept), or null. At least one of `text`/`mood` is set; a PUT with both null deletes the entry.
- `mood` is one of the five built-ins `low`, `meh`, `okay`, `good`, `great`, or `custom:<id>` for one of the user's own moods.
- Own moods: `GET /api/moods` → `[{ id, label, emoji, archived }]`; `POST /api/moods` `{ label (1–24 chars after trimming), emoji? (one emoji grapheme or null) }` → 201; `PATCH /api/moods/{id}` `{ label?, emoji?, archived? }` → 200. At most 20 non-archived moods → 409 `conflict`. There is no hard delete: archiving hides a mood from the picker while past days keep showing it. A day can't be set to an archived or foreign mood → 400 `validation`.
- `GET /api/day-notes?from&to` → `DayNote[]` oldest first (default and maximum: 366 days). `PUT /api/day-notes/{date}` `{ text?, mood? }` → 200 `DayNote` (absolute, so offline replays are idempotent). `DELETE /api/day-notes/{date}` → 204.
- Same date rules as low days (`in_future`, `before_habit_start`) for new entries; rewriting an entry that already exists (for example its form while the private journal is switched on or off) is always allowed, even if the habits that dated it are gone; writes need consent (`consent_required`), reads don't. A `PUT` with both `text` and `mood` null deletes the entry and answers 200 `{ date, text: null, mood: null }`.
- Never shown by the bot, in any notification, or in the weekly summary. Entries and own moods are included in export, delete and merge (on merge, own moods with the same label are combined).
- Offline: the client queues `PUT`/`DELETE /api/day-notes/{date}` exactly like day edits (moods are edited online only).

### Day stats (year view)

- `GET /api/stats/days?from&to` → `[{ date, scheduled, done, partial, showedUp }]` oldest first (default: the 366 days ending today; maximum 366). Per local day across all habits: `scheduled` = habits expected that day (started, not paused, not offday), `done` / `partial` = how many reached each state, `showedUp` = true when any habit has a check-in that day (any `count > 0` or `completed: true`, offdays included). Weekly habits count as scheduled every day. Range rules as for `/api/habits/{id}/days` (`to` after today → 400).
- The client words it gently ("you showed up 18 of the last 30 days"); never "missed", never red.

### Native: check in from a reminder, home-screen widget (clients only)

- *(default)* A per-device setting "Show habit names in reminders", off by default. Off: reminders keep the generic body and only open the app. On: the title names the habit (or routine), and single-habit reminders get a "Done" action.
- Local notification `extra`: `{ "userId", "habitId" | "routineId", "date" }`. "Done" opens the app, which adds one to that habit's count for `date` (absolute `PUT { count }` through the offline queue) and shows a short confirmation. A stale or foreign `extra` (other user, deleted habit) just opens Today.
- Android widget "Today in Ember": today's scheduled habits for the signed-in user with their state (up to 6, then "+N more"). Tapping a habit opens the app and adds one, like "Done"; tapping elsewhere opens Today. The app pushes a snapshot to the widget after every habit change and clears it on sign-out, session end and account delete. The widget receives only explicit, immutable intents; extras are validated (numeric habit id, ISO date, matching user) before anything is written.

## Privacy levels v1.7

### Private journal (end-to-end encrypted, opt-in)

Encryption happens only in the client (WebCrypto, available in the browser and the Android WebView). The server stores and returns opaque blobs and never sees a key, passphrase or recovery code.

- **Keys.** Enabling the private journal makes a random 256-bit journal key (AES-GCM). It is wrapped twice: by a key derived from a **journal passphrase** the user chooses (PBKDF2-SHA256, 600,000 iterations, 16-byte random salt; the UI recommends a passphrase different from the login password), and by a key derived from a **recovery code** shown once (128 random bits, shown as 8 groups of 4 Crockford base32 characters; HKDF-SHA256 with its own salt). A login password change or reset never touches the journal key.
- **Crypto details (fixed for cross-device compatibility).** Passphrases are Unicode NFC-normalized before PBKDF2. Wrapping is AES-GCM over the raw 32-byte journal key with a 12-byte random IV (`iv`, `wrapped`), no AAD. The recovery code is normalized (uppercase, strip spaces and dashes, `I`/`L` → `1`, `O` → `0`), decoded to its 16 bytes and run through HKDF-SHA256 with a 16-byte random salt and info `ember-journal-recovery-v1`. Entries and moods use AES-GCM with a fresh 12-byte IV each time; the AAD is `ember-day-note:v1:<date>` for entries (so a stored entry can't be moved to another day) and `ember-mood:v1` for own moods. Encrypted reads look like `{ "date", "encrypted": { "v", "iv", "ct" } }` and `{ "id", "encrypted", "archived" }`.
- `GET /api/me/journal-key` → 404 when the private journal is off, else `{ "version": 3, "passphrase": { "salt", "iterations", "iv", "wrapped" } | null, "recovery": { "salt", "iv", "wrapped" } }` (all binary fields base64; `passphrase` is null while the key has no passphrase wrap, v1.43). `version` increments on every change.
- `PUT /api/me/journal-key` with that shape (without `version`; a missing or null `passphrase` stores none, one that is sent must hold all four fields, 400 `validation` on `passphrase.<field>`; the recovery wrap is always required) plus `{ "password"?: string, "ifVersion"?: int }` → 200 with the stored shape. Creating needs no `ifVersion`; replacing (new passphrase, new recovery code) needs the current `ifVersion` (mismatch → 409 `conflict`). Accounts with a login password must send it on create and replace (wrong → 400 `validation`). Discord-only accounts can't be locked out of their own data this way because replacing needs the same session plus `ifVersion`.
- **Turning it off.** `POST /api/me/journal-key/turn-off` `{ password? }` → 200: the key stays (so devices can still decrypt), `GET /api/me/journal-key` gains `"turningOff": true`, and plaintext writes are accepted again alongside encrypted ones. The client decrypts and re-uploads every entry and own mood as plaintext, then calls `DELETE /api/me/journal-key` `{ password?, discardEncrypted: false }` → 204 (409 `conflict` while any encrypted entry or mood remains). While `Me.journal.turningOff` is true, any device *offers* to finish the turn-off and re-uploads plaintext only after the user confirms with the login password (never automatically: a compromised server could otherwise set the flag and collect the journal in plaintext). Finishing an interrupted switch-on (`plaintextLeft > 0`) stays automatic, since it only encrypts. "I lost both passphrase and recovery code": `DELETE` with `discardEncrypted: true` deletes every encrypted entry and own mood with the key, in any state. All of these need the login password when the account has one.
- **Encrypted entries.** While a journal key exists and isn't turning off, `PUT /api/day-notes/{date}` must be `{ "encrypted": { "v": 1, "iv", "ct" } }` (base64; `ct` is AES-GCM over the UTF-8 JSON `{ "text", "mood" }`; at most 16 KiB base64); a plaintext body → 400 `validation`. Own moods likewise: `POST`/`PATCH /api/moods` take `{ "encrypted": {...}, "archived"? }` with `ct` over `{ "label", "emoji" }`. Reads return entries and moods in whichever form they're stored. Built-in mood keys only ever appear inside the ciphertext then.
- **Switching on.** `Me` gains `journal: { "encrypted": bool, "turningOff": bool, "plaintextLeft": int, "encryptedLeft": int }`. After creating the key, the client encrypts every existing plaintext entry and own mood (PUT/PATCH each); if it's interrupted, the next unlock on any device finishes the job while `plaintextLeft > 0`.
- **Unlocking.** Each device unlocks once with the passphrase or the recovery code. The native app keeps the unwrapped key in secure storage (Android Keystore); the web app keeps it as a non-extractable `CryptoKey` in IndexedDB when "remember on this device" is ticked, otherwise in memory. Sign-out, session end and account delete forget it. Using the recovery code makes the user choose a new passphrase (re-wrap, `PUT` with `ifVersion`). A device can also get the key from an unlocked device by QR code (see "Device link v1.49").
- **Export and merge.** Server export includes the encrypted blobs and the wrapped key as stored; the app offers "Export my journal (decrypted)" built on the client. Account merge moves encrypted entries and moods unchanged; if both accounts have a journal key the merge is refused with 409 `conflict` and a short reason.
- What stays readable to the server, by design: email, Discord ID, habit and routine names (the bot and reminders need them), check-ins and their times, low days.

### Two-factor sign-in (TOTP)

- `GET /api/me/2fa` → `{ "enabled": bool, "recoveryCodesLeft": int }`.
- `POST /api/me/2fa/setup` → `{ "sharedKey", "authenticatorUri" }` (otpauth URI, issuer `Ember`); repeating it replaces an unconfirmed key.
- `POST /api/me/2fa/enable` `{ "code", "password"? }` → `{ "recoveryCodes": string[10] }` shown once; wrong code → 400 `validation`. Accounts with a login password must send it (wrong or missing → 400 on `password`), so a stolen session alone can't turn 2FA on and lock the owner out. Discord-only accounts enable with the code alone (no password exists; accepted risk until Nico decides otherwise).
- `POST /api/me/2fa/disable` `{ "password"?, "code"? }` → 204 (the login password, or for Discord-only accounts a current code); with 2FA already off → 204 without changes.
- `POST /api/me/2fa/recovery-codes` `{ "code" }` → `{ "recoveryCodes": string[10] }`, replacing the old ones.
- Sign-in: `POST /api/auth/login` accepts `twoFactorCode` or `twoFactorRecoveryCode`. A correct password without a code answers 401 with `detail: "RequiresTwoFactor"` (only after the password was right, so it reveals nothing new); a wrong code counts toward lockout like a wrong password. Discord sign-in for an account with 2FA ends on `/login?step=2fa` (keeping a safe `returnUrl`: `/login?step=2fa&returnUrl=…`) and needs the code too (`POST /api/auth/discord/2fa` `{ code? , recoveryCode? }`). Native bearer sign-in sends the code in the same login call; native Discord sign-in sends it with the one-time code.
- 2FA is independent of the private journal: it protects the login, not the content.

### No account (device only)

Client only (team `local`), except the import endpoint below.

- The welcome screen offers "Use Ember without an account". Everything (habits, check-ins, low days, routines, journal, moods, settings) lives on the device: IndexedDB on the web, the same in the Android WebView. Nothing is sent to the server; no Discord, no sync, no web push. The native app's local reminders, "Done" action and widget work as with an account.
- The rules (day states including `offday` and `partial`, streaks, grace days, weekly progress, routines, day stats) run in the client (`web/src/lib/local/`), matching Core. Parity tests use shared fixtures in `docs/contracts/fixtures/rules-v1.json` (produced by team `backend` from Core: inputs plus expected states and stats).
- The app warns clearly, once and in settings: the data exists only on this device; browsers may delete site data (Safari after 7 days without a visit; installing the PWA helps); uninstalling the app deletes it. It offers "Export backup" and "Import backup" (the server's JSON export format, v1.7) and a gentle backup reminder every 30 days.
- "Create an account and keep my data": after sign-up, the client uploads the device data with `POST /api/me/import` (body: the JSON export format; only into an account with no habits, else 409 `conflict`; 25-habit limit applies; needs consent; validated like the individual endpoints; all or nothing). The local copy is removed after a successful import. With the private journal chosen at sign-up, the journal is encrypted before upload.

### Export format v2 (JSON export, backup files and `POST /api/me/import`; superseded in v1.35, see "Data document v3 v1.35")

snake_case like today, plus `"format_version": 2` at the top level (an export without it is the old format; import accepts only 2). Existing sections (`settings`, `habits`, `logs`, `day_marks`, `account`, push data) keep their names. Additions:

- `habits[]`: `days` (`["mon",…]` or null), `times_per_day`, `timer_minutes` (or null, v1.28), `routine_id` (or null), `routine_position` (or null).
- `logs[]`: `count`, `skipped` (v1.27; CSV column `skipped`).
- `account`: `created_at` (instant or null; CSV `account_created_at`).
- `routines`: `[{ id, name, reminder_time, reminder_channels }]` (membership lives on the habits). *(Superseded in v1.14, see "Reminder destinations v1.14".)*
- `moods`: `[{ id, label, emoji, archived }]` or, when encrypted, `[{ id, encrypted: { v, iv, ct }, archived }]`.
- `day_notes`: `[{ date, text, mood }]` or, when encrypted, `[{ date, encrypted: { v, iv, ct } }]`.
- `journal_key`: `{ passphrase: { salt, iterations, iv, wrapped } | null, recovery: { salt, iv, wrapped } }` or null (`passphrase` null since v1.43).
- Ids in a file are only references inside that file; import assigns new ids and remaps `routine_id`, log `habit_id`, `custom:<id>` moods inside plaintext notes and the `h:<id>`/`r:<id>` keys of `settings.today_order` (more than 500 entries → 400 on `settings.today_order`). `account`, push subscriptions, DM state and consent fields are ignored on import.
- The CSV export gets the matching columns and record types; import is JSON only.
- `feedback` (v1.25, web export only, decision D7): the reports linked to the account, oldest first: `[{ id, platform, version, title, text, created_at }]`. `version` is the app version, times UTC. Anonymous reports are never included. v1.29: no `status`, `resolved_at` and `images`. CSV: one `feedback` row per report (`feedback_id`, `platform`, `app_version`, `title`, `text`, `created_at`).
- `sessions` (v1.25, web export only, decision D7): the account's sign-in sessions, oldest first: `[{ created_at, expires_at, last_seen_at, platform, app_version, widget_key_set }]` (times UTC, `last_seen_at`, `platform` and `app_version` may be null). The session id (a credential) and the widget key hash are never exported. CSV: one `session` row per session (`created_at`, `expires_at`, `last_seen_at`, `platform`, `app_version`, `widget_key_set`).
- Import ignores `feedback` and `sessions`.
- Rate limit (v1.25): `GET /api/me/export` (JSON or CSV) runs at most once at a time per account and at most `ExportPerHour` (`Ember:RateLimits`, default 10) times per account per hour, in memory (a restart resets it). An export while another one is still running, or past the hourly limit, → 429 `rate_limited` with `Retry-After`; a rejected concurrent export doesn't count against the hour.
- A `journal_key` in an import needs the login password inside it (`journal_key.password`) on accounts that have one, like `PUT /api/me/journal-key` (wrong or missing → 400 on `password`).
- Before importing, the client sends `PATCH /api/me { timezone }` with the device's zone (as for any new account); otherwise a first-day log can fall before a habit's start and the whole import is refused.
- Import answers 204. On account merge, the signed-in account's day note wins when both accounts have one for the same date, and same-label plaintext moods are combined.
- `POST /api/me/import` accepts bodies up to 5 MiB (signed-in callers only) and `POST /api/feedback` up to 14 MiB for signed-in callers (v1.15); every other endpoint, and anonymous feedback, keeps the 64 KiB cap. Larger → 413.
- *(Superseded in v1.35.)* Upgrading with the private journal chosen: the client imports everything except `moods` and `day_notes` (sent empty, since the server can't remap mood ids inside ciphertext), then creates the journal key and uploads encrypted moods and entries through the journal endpoints. No plaintext journal data is ever sent. The local copy stays until every step succeeded, and a retry resumes where it stopped.

## Reminders v1.8

v1.8 (2026-11-10, Nico): old reminder buttons disappear once they can no longer be used, so the reminder message means something; and an optional second reminder for people who did the task but forgot to tap. Defaults marked *(default)* are the department lead's until Nico says otherwise.

### Reminder buttons close (Discord)

- A Discord reminder (habit or routine) keeps its buttons from the moment it is sent until the first of:
  1. 10:00 local time on the day after the reminder's local day (`ReminderExpiry.ExpiresLocal`, when the "Log yesterday" check-in takes over) *(default)*;
  2. every habit on it being done for that day, logged anywhere (bot, web, app, widget); for a routine, every member due that day being done (none pending, partial or not done: a member on a rest day, paused or on a low day isn't due);
  3. a second reminder for the same habit or routine and day being sent (see below);
  4. the user tapping a button on it (as today).
- Closing removes every button and keeps the text, adding one subtext line: `-# ✅ Logged.` when its habits are done for that day (rule 2), `-# This reminder has closed.` otherwise. A message superseded by a second reminder is deleted instead (closed as above if deleting fails).
- The bot remembers each reminder message it sent (Discord channel and message id, user, habit or routine, local day) only until that message is closed; the record is then removed. It is deleted with the user, habit or routine and is not part of the export.
- Done and Skip on a reminder no longer work forever: tapping them after rule 1 answers ephemerally `This reminder has closed. You can still fill in that day with /habit history or on the web. 💙` and closes the message. This also covers messages sent before v1.8 (no record exists for them). Snooze keeps its own window.
- Closing is best effort: a message Discord can't edit (deleted by the user, DMs closed) just drops its record.

### Second reminder (all channels)

- New account setting `secondReminderMinutes`: `0` (off, the default), `15`, `30`, `60` or `120`. One setting for all of the user's habit and routine reminders *(default: per account, not per habit)*.
- When it is on, every regular reminder that was sent is followed once, that many minutes later, by a second reminder on the same channels, but only if, at that moment, the habit is still not done for that local day (a routine: at least one member habit still pending or partial), the habit isn't paused, the local day hasn't changed since the first reminder, and it isn't stale (same `StaleAfter` rule). Never a third.
- A snooze replaces the pending second reminder (the user picked their own time). A second reminder is never sent for a snoozed reminder.
- Discord text for a habit: `🔔 One more nudge for **{name}**, in case the first one got buried. Did you get to it today?` with the usual Done / Skip / Snooze buttons. Routine: `🔔 One more nudge for your **{routine}** routine. Still open today:` plus the list and Done buttons as in the first one. The first message is deleted (see above).
- Web push: same as the first reminder's payload, body `One more nudge, in case the first one got buried.`
- `GET /api/me` gains `"secondReminderMinutes": 0`. `PATCH /api/me` accepts `secondReminderMinutes`; any other value → 400 `validation` on `secondReminderMinutes`; absent leaves it unchanged.
- Bot: `/habit second-reminder` with one required choice (`Off`, `15 minutes`, `30 minutes`, `1 hour`, `2 hours`), answering ephemerally in Ember's tone, like `/habit grace`.
- Export: `settings.second_reminder_minutes`; import accepts it (missing → 0, invalid → 400 `validation`). The CSV export gets the matching column.
- Native app: schedules a second local notification `secondReminderMinutes` after each planned reminder, for the same habit or routine and date, same title and "Done" action, body `One more nudge, in case the first one got buried.`, dropped when it would fall on another local day. Both go away together when the day is checked in (the plan already drops done days). No-account mode keeps the setting on the device, with the same choices, and uses it for these local notifications only.
- Web and app Settings: a "Second reminder" control (Off, 15 minutes, 30 minutes, 1 hour, 2 hours) in the reminder area, explained in one gentle line: `If you haven't checked in yet, Ember nudges you once more.`

## Reminder Done v1.10

v1.10 (2026-11-11, Nico: "Done action on reminders outside Discord", including on Android with habit names hidden): a single-habit reminder can be checked off from the notification on web push and in the native app, while the notification still names no habit.

### Web push payload

- A single-habit reminder (first or second, not a routine) adds a "Done" action and a one-time token; the rest of the payload is unchanged and the title stays `Ember`:
  `{ "notification": { "title": "Ember", "body": "<text>", "actions": [{ "action": "done", "title": "Done" }], "data": { "onActionClick": { "default": { "operation": "navigateLastFocusedOrOpen", "url": "/today" } }, "doneToken": "<token>" } } }`. A routine reminder has neither `actions` nor `doneToken`. *(Superseded in v1.14, see "Reminder destinations v1.14".)*
- The service worker shows the action. Tapping the notification itself still opens `/today`. Tapping "Done" posts `{ token }` to `POST /api/reminders/done` without cookies and without opening the app; on 204 it shows a notification titled `Ember` with the body `Logged. Nice work. ✅` (no habit name); on any other answer or a network failure it opens `/today`.

### Tokens

- The bot creates one random 256-bit token (base64url, 43 characters) per sent reminder, shared by the user's push subscriptions. The database stores only its SHA-256 hash, with the user, habit and the reminder's local day; a lookup is by hash. Tokens are never logged.
- Only push subscriptions registered by a sign-in session that is still live (not ended, not expired) get the token; any other subscription (saved before v1.10, or its session expired) gets the plain nudge without "Done".
- A token expires when the reminder's Discord buttons would (10:00 local time on the day after the reminder's day, `ReminderExpiry.IsExpired`), works once, and is deleted with the user or habit. An account merge moves them with the habits. Expired tokens are purged by the daily account cleanup job. Not part of the export.

### Push subscriptions follow their session

- `POST /api/me/push-subscriptions` records the caller's session with the subscription (re-registering updates it).
- Ending a session server-side (logout, logout everywhere, a password reset, a security change that signs out the other devices, account delete, merge, signing in again over an existing session, the 50-session cap) deletes the push subscriptions that session registered, whether or not the client unsubscribed. Logout everywhere, a password reset and every other "end all sessions" also delete every push subscription not registered by the session that stays (including ones saved without a session) and all of the account's Done tokens.
- On logout the web app closes the Ember notifications still showing before it unsubscribes.

### `POST /api/reminders/done`

- Anonymous, antiforgery-exempt (the token is its own secret), rate-limited per client IP like the credential endpoints. Body `{ "token": "<token>" }`.
- Applies the same rule as the Discord "Done" button: adds one check-in to that habit on the token's day (capped at `timesPerDay`), with the usual day rules and the health-data consent.
- 204: logged now, or the token was already used (nothing is added again). A write that doesn't land (rejected or failed) leaves the token unused. 404 `not_found`: unknown, missing or malformed token, or its habit is gone. 410 `expired`: the token expired or its day can't be logged (for example before the habit's start). 403 `consent_required`: no current consent; nothing is written and the token stays usable.

### Native app

- Replaces the v1.6 rule that only named reminders get "Done": every single-habit local notification has the "Done" action, whether or not "Show habit names in reminders" is on; with names off the title stays `Ember` and the body generic. Routine reminders still have none.
- Android opens the app for a notification action (Capacitor 8 LocalNotifications starts an activity for every action), so "Done" adds one to that habit for the notification's `date` as before, then lands on Today with the short confirmation.

## Sign-up code v1.11

v1.11 (2026-11-11, Nico: "you have to go back to sign in and sign in again, effectively putting your password in 3 times before you get in. We can reduce that. We can also make the mail send you a code that you just add in the app instead of using your password."): the confirmation email's code confirms the email and signs in, without the password.

### Email

- Sent on register and on `resendConfirmationEmail`. Carries a 6-digit numeric code on its own line and the link `{WebOrigin}/confirm-email?user=<userId>&code=<6 digits>`. Plain text: "Welcome to Ember." / "Your code:" / the code / "Enter it in Ember to confirm your email address and sign in, or open this link:" / the link / "The code works for 15 minutes. If you didn't create an Ember account, you can ignore this email."
- A code works for 15 minutes and for 5 tries (right or wrong). Sending a new code replaces the old one and resets the tries; a burned or expired code needs `resendConfirmationEmail`. The server stores only the code's SHA-256 hash.
- Links in emails sent before v1.11 (`/confirm-email?userId=…&code=…`) still go to `POST /api/auth/confirmEmail` with the password.

### `POST /api/auth/confirm-email-code`

- Anonymous, antiforgery-exempt, rate-limited like login. Body `{ email?, userId?, code }`: one of `email` (as typed in the app) or `userId` (the link's `user`); `userId` wins when both are sent.
- `?useCookies=true` (web) → 200 and a persistent cookie, as `/login?useCookies=true`. Without it (native app) → 200 `{ tokenType, accessToken, expiresIn, refreshToken }`, as `/login`. Either way the email is confirmed and a sign-in session starts exactly as on a password sign-in. The client then continues with the normal consent step.
- Only for an account whose email is not yet confirmed; a confirmed account is never signed in by a code.
- Every failure (unknown account, wrong, expired, burned or replaced code, already confirmed) → the same 401 problem, `type` `invalid_code`, `detail` "That code didn't work. Check the newest email or send a new code." The answer never reveals whether an account exists.
- 2FA on → the same `invalid_code` (a code never gets around 2FA).

### Same device only

Nico chose "Same device only": the code alone signs in only on the device that signed up, so nobody can pre-register someone else's address with their own password and have the owner unknowingly activate it.

- The client makes a random `signupKey` (32 random bytes, base64url) when the sign-up form is submitted, keeps it with the sign-up email for 24 hours, and sends it as the header `X-Ember-Signup-Key` on `POST /api/auth/register` and `POST /api/auth/resendConfirmationEmail`. The server stores only its SHA-256 hash next to the code. Only `register` binds the code to the key it was sent with; a resend keeps the binding when it sends the same key and otherwise drops it (the new code then needs the password), so a resend can't tie a code to another device. Values over 128 characters or not base64url count as none.
- `POST /api/auth/confirm-email-code` takes `signupKey?` and `password?`. A valid code signs in when the key matches the stored hash, or else with the account's password.
- Valid code, no matching key, no password → 401 problem `type` `password_required`, `detail` "Enter your password to finish on this device." It counts as a try. A valid code with a wrong password → `invalid_code`, also a try (the code's 5 tries are the limit, so this doesn't add to the account's lockout). A locked-out account gets `invalid_code`.

## Reminder times v1.12

`Habit` gains:

```json
{ "reminderTimes": ["08:00", "13:00", "20:00"] }
```

- `reminderTimes`: `"HH:mm"` local times, sorted ascending, without repeats, 0 to `timesPerDay` entries (so never more than 10; weekly habits have at most 1). Empty means no reminder. `reminderTime` stays in responses as the first entry, or null, for older clients.
- `POST /api/habits` and `PATCH /api/habits/{id}` take `reminderTimes?: string[]`. When present it wins and `reminderTime` is ignored; an empty array clears the reminder. A request with only `reminderTime` sets `[reminderTime]` (on PATCH this replaces all times), and PATCH `clearReminder: true` clears them all. Input in any order is accepted and stored sorted. 400 `validation` on `reminderTimes`: an entry that isn't `HH:mm`, a repeated time, more entries than the habit's `timesPerDay` (the request's `timesPerDay` when it sends one), or `reminderTimes` combined with `clearReminder: true`.
- Lowering `timesPerDay` (also by switching to `weekly`) keeps the earliest `timesPerDay` times. A PATCH that sends both `timesPerDay` and `reminderTimes` checks the times against the new `timesPerDay`.
- Dispatch: the next reminder is the next of any of the times in the user's timezone. Each time sends like a single reminder (same channels, buttons, Done token, skip rules): only while the day is still open (`count < timesPerDay`), not paused and scheduled. A skip of the user's local today (`PUT /api/habits/{id}/days/{date} { completed: false }`, `/habit history` not done, the Discord Skip button or `/habit checkin` Skip) ends that day's reminders for the habit, first and second, leaves it out of its routine's reminder and counts as settled when the routine's reminder closes (v1.27); `{ count: 0 }` and `DELETE` are not skips and keep them. A second reminder (v1.8) still follows a delivered regular reminder, but is skipped when the habit's next regular reminder comes first or at the same time. Routines keep one `reminderTime`; a habit in a routine with a reminder still sends none of its own.
- Weekly habits: a reminder (regular or second) is sent only on a day without a check-in yet and while the week's `weeklyTarget` isn't reached, counting check-ins in the user's local Monday–Sunday week, the same week as the weekly progress. Once the target is met, its reminders stay quiet until the next Monday; the next reminder time still advances day by day.
- The native app schedules one local notification per entry for habits with the `mobile` channel. *(Superseded in v1.14, see "Reminder destinations v1.14".)*
- Discord shows all times (`Reminders: 08:00, 13:00, 20:00 your time` in `/habit list`). Setting a reminder in Discord still sets one time: it replaces all of the habit's times with it, and the bot's reply names the times it replaced when there were several.
- Export: JSON `habits[]` gains `reminder_times` (`["08:00:00", …]`, sorted; `reminder_time` stays as the first). The CSV `reminder_time` column of a habit row lists all times joined with `;`. Import reads `reminder_times` (wins) or else `reminder_time`; more distinct times than the habit's `times_per_day` → 400 on `reminder_times`. Account merge moves habits with their times.
- `POST /api/habits` also takes `reminderChannels?` with the same values and validation as `PATCH /api/habits/{id}` (`discord`, `webpush`, `mobile`; empty means no reminders; an unknown value → 400 `validation`). Without it a web-created habit gets `webpush`, as before. *(Superseded in v1.14, see "Reminder destinations v1.14".)*

## Reminder destinations v1.14

Every reminder (first and second) goes to every destination that is switched on and that the habit or routine doesn't exclude. Each browser counts on its own: excluding one never mutes another.

### Destinations

- Ids are strings, scoped to the account: `discord`, `browser-<pushSubscriptionId>`, `phone-<phoneId>`.
- `ReminderDestination`: `{ "id": "browser-12", "kind": "discord" | "browser" | "phone", "label": "Firefox on Linux", "enabled": true, "current": false }`.
- `current` is true when the push subscription or phone was registered by the caller's own sign-in session. Discord is never current.
- Discord is listed only when the account has a Discord login, labelled `Discord DMs`. Its `enabled` is the account's answer: `true` only after yes; never answered and no are both `false`.
- Browser label: derived server-side from the `User-Agent` of every `POST /api/me/push-subscriptions` and stored with the subscription: `<Browser> on <OS>`. Browsers are checked in this order: Samsung Internet (`SamsungBrowser/`), Edge (`Edg/`, `EdgA/`, `EdgiOS/`), Opera (`OPR/`), Firefox (`Firefox/`, `FxiOS/`), Chrome (`Chrome/`, `CriOS/`), then Safari (`Safari/`); systems: Windows, iOS (`iPhone`, `iPad`, `iPod`), macOS, Android, ChromeOS (`CrOS`), Linux. An unknown browser is `Browser` (`Browser on Linux`); with an unknown system the label is the browser alone. Subscriptions saved before v1.14 have no label and show `Browser` until they are saved again.
- A browser that subscribes again with a new endpoint is a new destination; the old one's exclusions don't carry over.
- Phone label: sent by the app (the model from the WebView User-Agent; a model shorter than 2 characters or none gives `Android phone`), trimmed, at most 60 characters; control characters, Unicode format characters (bidi controls included) and line or paragraph separators → 400. Empty or missing → `Android phone`.

### Endpoints

All need a signed-in session and only ever see the caller's own destinations.

- `GET /api/me/reminder-destinations` → 200 `ReminderDestination[]`: Discord first, then browsers, then phones, each ordered by id.
- `PATCH /api/me/reminder-destinations/{id}` `{ "enabled": bool }` → 200 `ReminderDestination`. Off means nothing goes there for any habit or routine. A missing `enabled` → 400 `validation`. An unknown or malformed id, an id of another account, and `discord` without a Discord login all answer the same 404 `not_found`. Turning `discord` on or off records the account's answer, so the bot never asks again.
- `POST /api/me/phones` `{ "installId": string, "label"?: string }` → 200 `ReminderDestination` (`current: true`). `installId` is 16 to 64 characters of `A-Z a-z 0-9 _ -`, else 400 `validation`. Upsert by `installId`: registering again from the same account keeps the id and `enabled` and updates label and session; an install stored for another account moves to the caller as a new phone (new id, enabled), like a shared push endpoint. At most 10 phones per account; registering an 11th removes the least recently registered. The app registers on every reminder rebuild (only with notification permission) and caches the result for offline rebuilds.
- `POST /api/me/push-subscriptions` is unchanged on the wire (until v1.19 adds `showNames`, see "Browser reminder names v1.19"). Saving again keeps the subscription's `enabled` while the endpoint stays with the same account; an endpoint that moves to another account starts enabled.

### Phones follow their session

Exactly like push subscriptions (v1.10): ending a session deletes the phones it registered; ending all other sessions deletes every phone not registered by the kept session; deleting the account deletes them; and when expired sessions are cleaned up, phones whose session no longer exists are deleted. So after signing out and in again a phone comes back enabled.

### Habits and routines

- Habit and Routine responses gain `reminderExclusions: string[]` (destination ids the item does not remind on; only ids of the caller's current destinations are returned, ids of destinations that are gone are left out) and `serverReminders: boolean`: true when the bot sends the item's reminder to at least one destination right now (Discord linked, answered yes, DM reminders not paused and not excluded; or an enabled browser not excluded). The phone skips its own second reminder when it is true; a phone that is the only destination keeps both.
- `reminderChannels` stays in responses, deprecated and derived: `["mobile"]` when `serverReminders` is false, else the server channels that are targets (`discord`, `webpush`). Apps before v1.14 keep scheduling their local reminders only for items no server destination reaches.
- `POST /api/habits`, `PATCH /api/habits/{id}`, `POST /api/routines`, `PATCH /api/routines/{id}` take `reminderExclusions?: string[]`, replacing the whole set; duplicates collapse. Each value must be the id of one of the caller's current destinations, else 400 `validation` on `reminderExclusions`. Absent keeps the current set (create: none, so a new item reminds everywhere, and a new destination covers every item). `reminderChannels` in a request is ignored entirely (never validated, never 400).
- Existing habits and routines start with no exclusions.

### Discord asks first

- `User.DiscordReminders` (null = never answered) and when the bot asked. Until the answer is yes, Discord is not a target.
- Each minute the bot DMs at most 20 accounts that have a Discord login, never answered, were never asked, and have a habit with reminder times or a routine with a reminder time: "Want me to send your reminders here as Discord DMs?" with the buttons "Yes, remind me here" and "No thanks". The ask is recorded whether or not the DM arrives and is never repeated, except after a transient send failure (timeout, network error, Discord 5xx or 429), which clears the mark so a later minute asks again.
- Setting a reminder time through the bot counts as yes when the account never answered (the ask is then recorded too, so it is not sent). When the answer is no, the bot's confirmation adds that Discord reminders are off, so it won't DM this one, and how to turn them back on.
- Yes edits the message to a short confirmation pointing to Settings. No edits it to a confirmation with a "Turn them on" button. The latest answer wins, from a button, the `/reminders` command or Settings.
- Off and on inside Discord (v1.18, Nico 2026-11-14: "No, add it to this release"): `/reminders` with a required choice `off` / `on` sets `User.DiscordReminders` (false / true; also records the ask so the one-time question is never sent afterwards). It changes only Discord as a destination; browsers and phones stay as they are. Ephemeral reply in the account's language: off says the bot won't DM reminders anymore and that `/reminders on` or Settings → Reminders turn them back on; on confirms. A user without an Ember account yet gets the account created as for any bot command.
- Every reminder DM (habit and routine reminders, the second reminder) carries a secondary button "Stop Discord reminders" (custom id `discordreminders:stop:{discordUserId}`, only the owner can press it). It does what `/reminders off` does, then edits that message to drop the button and show the off confirmation with the existing "Turn them on" button (`discordreminders:yes:{id}`). Existing reminder buttons (Done and the like) stay.
- The bot's `/help` lists `/reminders`. EN and DE resx. The release note gets one line: Discord reminders can now be turned off and on right in Discord with `/reminders` or the button under a reminder.
- Accounts that got Discord reminders before v1.14 (a Discord login and a habit with the Discord channel and a reminder time, or a routine with the Discord channel and a reminder time) count as yes.
- The weekly summary and missed-day DMs are not affected by the answer.

### Web push payload

- Reminder notifications gain `notification.tag`: `habit-<id>` or `routine-<id>` (no name, lock-screen safe). The service worker passes it to `showNotification` with `renotify: true` whenever a tag is present, so the second reminder replaces the first and still alerts.
- Clear payload: `{ "clear": { "tag": "habit-<id>" }, "notification": { "title": "Ember", "body": "Logged. Nice work. ✅", "data": { "onActionClick": { "default": { "operation": "navigateLastFocusedOrOpen", "url": "/today" } } } } }`. A v1.14 service worker shows `Ember` with that tag, body and `silent: true`, then closes every notification with the tag, so nothing remains. A service worker before v1.14 ignores `clear` and shows the "Logged" notification.
- When a habit or routine reminder delivered by web push becomes done for its day (logged anywhere; a routine as in rule 2 of "Reminder buttons close"), the bot's minute job sends the clear payload once to the account's push subscriptions that are enabled and not excluded for the item, then forgets the delivery. Deliveries that expire (10:00 local the next day) are forgotten without a push. Known risk: Chrome may show its generic "site updated in the background" notification if its silent-push budget runs out; at most one clear per delivered reminder.

### Account merge

- In addition to "Account merge": the signed-in account takes the source's Discord answer and ask time when it has no answer of its own; phones move like push subscriptions (one without a session joins the merging session; at most 10 kept); push subscriptions keep their label and `enabled`.

### Export and import

- Habits and routines: `reminder_channels` is replaced by `reminder_exclusions` (JSON array of destination ids; CSV column `reminder_exclusions`, joined with `;`).
- `push_subscriptions[]` gain `label` (null before v1.14) and `enabled`; new `phones[]`: `{ label, enabled, created_at }` (CSV `record_type` `phone`; the install id is not exported). CSV gains an `enabled` column.
- Import ignores `reminder_channels` and `reminder_exclusions` (ids belong to one account): imported items remind everywhere. Local (no-account) backups keep their own `reminder_channels`.

### Migration

- `MultiDeviceReminders`: adds the columns and the `ReminderPhones` and `PushReminders` tables, sets the Discord answer to yes as above, then drops `ReminderChannels` from habits and routines. Bot and API deploy together.
- Down is approximate: `ReminderChannels` comes back as discord, web push and mobile, without discord where the account's answer isn't yes or the item excluded Discord; phones, delivered-push records, labels and switches are dropped.

## Feedback v1.13

### `POST /api/feedback`

- Anonymous or signed in (cookie or bearer); outside the signed-in group. A signed-in caller's account is stored with the feedback, else none. Cookie-authenticated calls need `X-XSRF-TOKEN` like every other cookie POST; anonymous and bearer calls don't.
- Body `{ "text": string, "platform": "web" | "android", "version"?: string | null }`. Unknown members are ignored and never stored.
- `text`: trimmed, then 1 to 2000 UTF-16 code units, without control characters other than tab, line feed and carriage return, without bidi controls (U+202A to U+202E, U+2066 to U+2069) and without unpaired surrogates. `platform`: exactly `web` or `android` (`discord` is the bot's only). `version`: when present, 1 to 32 characters of `0-9 A-Z a-z . + _ -`.
- 204 on success. 400 `validation` with errors on `text`, `platform` or `version`. 429 `rate_limited` with `Retry-After`.
- Rate limits (`Ember:RateLimits`): `FeedbackPerHour` (default 5) per signed-in account; an anonymous sender per client IP (an IPv6 caller by its /64) and `FeedbackPerDay` (default 200) across all anonymous senders. Signed-in senders don't count toward and aren't stopped by that anonymous daily limit. The per-sender limit is taken first, so a sender over it doesn't use up the daily allowance. These limits are separate from the mail limits.
- Global cap: at most 300 feedback accepted in any 24 hours across every platform (web, Android, Discord), also counting reports deleted since (v1.29). Beyond it the API answers 429 `rate_limited` with `Retry-After: 3600` and stores nothing; the bot answers "Ember has had a lot of feedback today. 💙 Try again tomorrow."

### Discord `/feedback`

- Top-level command; opens a modal with one paragraph field (1 to 2000 characters). The text gets the same check as `text` above; an empty or invalid one gets a gentle ephemeral error. Stored with platform `discord`, no version, and the user's Ember account when the Discord user has one (none is created). The answer is ephemeral.
- At most 5 per Discord user per hour, in memory (a bot restart resets it): checked when the command opens the modal and counted on submit; over the limit the command answers ephemerally instead.

### Storage and retention

- Table `Feedback`: id, account (nullable), platform (`web`, `android`, `discord`), version, text, created time. Deleted with the account; an account merge moves it to the target. Linked reports are in the web export (v1.25, see "Export format v2").
- Feedback is deleted 12 months after it was submitted.

## Feedback pictures v1.15

Replaces the parts of "Feedback v1.13" it names; the rest stays.

### `POST /api/feedback`

- Body `{ "title"?: string, "text": string, "platform": "web" | "android", "version"?: string | null, "images"?: string[], "anonymous"?: boolean }`.
- `title`: trimmed, 1 to 100 UTF-16 code units, the same character rules as `text`, and on one line (no line feed, carriage return, tab, U+2028 or U+2029: "Keep the title on one line."). Missing (app versions before v1.14) → the first line of the text, cut to 100. Present but empty → 400 "Required.".
- `anonymous: true` stores no account with the report, also for a signed-in caller. Signed out it changes nothing (already anonymous).
- `images`: signed-in callers only (anonymous or not), each a standard base64 string of one picture file, no `data:` prefix. At most 5, at most 10 MiB decoded together. The server decides the type by magic bytes, not by any declared type: JPEG, PNG or WebP only, still (no animated WebP), at most 4096 px per side. It removes metadata without decoding pixels: JPEG keeps only the segments needed to decode (APP14, DQT, DHT, DRI, SOF, SOS scans, at most 64), PNG keeps IHDR, PLTE, IDAT, IEND, tRNS, gAMA, cHRM, sRGB, sBIT, bKGD, pHYs (CRCs checked), WebP keeps VP8X (only the alpha flag), ALPH and VP8/VP8L. EXIF (also GPS), XMP, ICC, text chunks, the JFIF thumbnail and anything after the image end are gone. Pictures are stored in upload order.
- 400 `validation` on `images`: "Sign in to add pictures." (signed out), "Up to 5 pictures.", "One of the pictures is empty.", "Pictures can be up to 10 MB together.", "One of the pictures couldn't be read. Try another one.", "Ember can take JPEG, PNG or WebP pictures.", "That picture is too large, up to 4096 pixels per side.", "Ember can take still pictures only, no animations.". 400 on `title` as above.
- Body size: signed-in callers up to 14 MiB, everyone else 64 KiB (413 beyond). A signed-in body over 64 KiB first takes one of 2 server-wide upload slots and then a per-account permit (`FeedbackPerHour` per hour); without either → 429 `rate_limited` before the body is read. Such an upload must keep at least 50 KiB/s after 10 s, else the server drops it.
- Rate limits: a report with pictures counts as one feedback (`FeedbackPerHour` per account, 300 per 24 h across platforms). The per-account hourly permit is taken before pictures are decoded. Plus 30 MiB of pictures per account per 24 h (in memory, also for anonymous reports; a restart resets it) and 100 MiB of accepted pictures across everyone per 24 h (database, also counting pictures deleted since, v1.29). Over a limit → 429 `rate_limited` with `Retry-After`, nothing stored.
- When the account no longer exists by the time the report is saved, it is stored without account and without its pictures.
- Clients: the web app and the Android app shrink each picture on the device first (longest side 1920 px, WebP, else JPEG on white), show the picker only with an account, and before sending pictures make sure the session is fresh; on 413 or "Sign in to add pictures." they refresh once and retry. A send with pictures waits up to 120 s.

### Discord `/feedback`

- Opens a modal: Title (1 to 100), "What would make Ember better?" (1 to 2000), a file upload (0 to 5 files) and "Send as" (with my Ember account, the default, or anonymously).
- Declared sizes over 10 MiB together or more than 5 files → gentle ephemeral error before downloading. Files are fetched only from `https://cdn.discordapp.com` or `https://media.discordapp.net` (default port, no redirects, 15 s for the whole download, read capped at the declared size), then get the same checks and stripping as the API. If any file isn't a JPEG, PNG or WebP picture, the whole report is refused with a gentle ephemeral message. 30 MiB of pictures per Discord user per 24 h, in memory.
- Stored with platform `discord`; with "anonymously", or when the Discord user has no Ember account, without account.

### Storage and retention

- `Feedback` gains `Title` (existing reports got the first line of their text). New table `FeedbackImages`: id (opaque UUID), report (cascade), content type, size, bytes (Postgres `bytea`).
- Pictures are never kept past 12 months after the report. Deleted with the account through the report, unless the report was anonymous (it has no link to the account). An account merge moves reports with their pictures. No HTTP endpoint serves pictures.

## Feedback copy v1.29

Replaces the digest, status and retention parts of "Feedback v1.13" and "Feedback pictures v1.15". No client change.

- Every report goes to Lookout through `LookoutOutbox`. Lookout owns its status, comments, board and email. `Feedback` loses `Status`, `ResolvedAt` and `DigestedAt`.
- Kept: the report as sent (title, text, platform, version, time) for 12 months after it was submitted, for the web export and the account deletion. After 12 months it goes in any case, also when Lookout never got it.
- With `Feedback:DeleteSentCopies` (off by default) an anonymous report is deleted as soon as Lookout confirmed receipt (200 or 201). A report Lookout hasn't answered for, or refused (parked), stays until then.
- Pictures are not exported. Those of a confirmed report are deleted 30 days after it was submitted (with `Feedback:DeleteSentCopies` as soon as Lookout confirmed), those of a report Lookout hasn't confirmed after 12 months. Lookout keeps the pictures while a report is open and 30 days after it is resolved or declined.
- New table `FeedbackIntake` (`Id`, `CreatedAt`, `ImageBytes`): one row per accepted report for the 24-hour limits, no content and no sender, deleted once it is older than 24 hours.
- `FeedbackRetention` runs daily at 08:00 Europe/Berlin in the API. `Feedback:RetentionEnabled=false` holds it back.

### Homeserver commands (not HTTP)

Run from the Ember compose directory. They reach only reports Lookout hasn't confirmed, because those can be read nowhere else:

- `docker compose exec -T api dotnet Ember.Api.dll --list-feedback`: oldest first, as text: id, `waiting`, `parked {status}` or `not queued`, created time (UTC), platform, version, `linked` or `anonymous`, quoted title and text, picture ids. Read-only.
- `tools/feedback-images.sh <out-dir> <id>...` (wraps `--feedback-images <id>...`): each id is a report id or a picture id; writes `{out-dir}/{reportId}/{pictureId}.{jpg|png|webp}`. Unknown ids are named on stderr; exit 1 when nothing was found.

## Companion v1.16

Additive. Older clients keep working (they ignore `showStreaks` and keep showing streaks).

### Streaks setting

- `Me` gains `"showStreaks": bool`. `PATCH /api/me` accepts `showStreaks?: bool` (absent leaves it unchanged; a non-bool → 400 `validation` on `showStreaks`).
- Stored as `User.ShowStreaks`. The migration adds it and sets it `true` for every existing row; every account created afterwards (email, Discord, bot-only) starts `false`. Reversible (Down drops the column).
- The API keeps computing and returning streak stats unchanged; clients hide streaks when `showStreaks` is false. The Discord bot reads the same setting: with it off, `/habit list`, `/habit streak`, the weekly summary and `/habit share` show no streak lines (last 7/30 days and totals stay), and the `/habit streak` reply carries a "Show streaks" / "Hide streaks" button that flips it. Copy that promises "your streak is safe" is reworded neutrally for everyone.
- Export: `settings.show_streaks` (bool). Import: optional; absent leaves the account's value.
- Local (no-account) profiles: a missing field reads as `true` (existing device profiles), a new profile writes `false`.

### Day notes without habits

- `PUT /api/day-notes/{date}`: a new entry for the user's local today is allowed even when the account has no habits (no `before_habit_start`). Every other date keeps the existing rules; `in_future`, consent and the encrypted-only rule of the private journal are unchanged.

### Moments (client only)

- There is no moments endpoint. Choosing a feeling, the intensity and the practice never leave the device's memory. The only thing that can reach the server is a reflection the user explicitly saves, appended to today's day note, and only while the private journal is on (not turning off) and unlocked: the server sees day-note ciphertext only. Nothing about moments goes to Discord, notifications, the weekly summary, feedback or logs.

## Language v1.17

- `Me` gains `"language": "en" | "de"`. `PATCH /api/me` accepts `language?` (`en` or `de`; anything else → 400 `validation` on `language`; absent leaves it unchanged). Export `settings.language`; import optional.
- Stored as `User.Language` (non-null, default `en`; the migration sets `en` for existing rows). A new account takes it from the sign-up request's `language` field when given (`en` or `de`; the email sign-up and Discord sign-in requests accept it), else from its `Accept-Language` (any `de` or `de-*` first match → `de`, else `en`); an account the Discord bot creates takes it from the interaction's `UserLocale` the same way.
- The server uses `User.Language` for everything it writes to the user: emails (sign-up code, confirmation, password reset, and any other mail to the user), web push and phone reminder texts, the Discord bot's replies, DMs, reminders, weekly summary and share card. Mail before an account exists (none today) would use `Accept-Language`. The operator's feedback digest stays English.
- Validation messages in 400 responses stay English; clients show their own translated text for known errors.

## Companion extras v1.17

Nico (2026-11-13), on "Your moments", "What helps me" and a calm mode: "Add it to this version as well please. Before the entire design review".

### Calm mode

- `Me` gains `"calmMode": bool` (default `false`; the migration sets `false`). `PATCH /api/me` accepts `calmMode?: bool` (non-bool → 400 `validation`). Export `settings.calm_mode`; import optional. No-account profiles keep it on the device.

### What helps me (end-to-end encrypted)

Superseded in part by "What helps me in plaintext v1.46": the list is plaintext while Private mode is off, and a turn-off keeps it.

- `GET /api/me/helps` → 200 `{ "encrypted": string, "version": int }`, or 404 when there is none.
- `PUT /api/me/helps` `{ "encrypted": string, "version": int }` → 200 `{ "version": int }`. `version` is the version the client last read (0 when there was none); a mismatch → 409 `conflict` (another device saved first; the client re-reads and merges). Only while the private journal is on and not turning off, else 409 `conflict`. `encrypted` is the same envelope as an encrypted day note, at most 16 KiB → 400 `validation` beyond. Writes need consent (`consent_required`).
- `DELETE /api/me/helps` → 204.
- The server never sees plaintext. Finishing a private-journal turn-off (`DELETE /api/me/journal-key`) and discarding the journal also delete it. Deleted with the account. The account export includes the ciphertext as `helps_encrypted`; the app's decrypted export includes the list.
- Stored as one row per account (`UserHelps`: user id, ciphertext, version, updated at).

## Tips v1.18

Additive. Older clients ignore `tipsSeen`.

- `Me` gains `"tipsSeen": string[]`: the ids of the tips this account has answered or dismissed. Known ids: `streaks`, `private-journal`, `routines`, `android`, `discord`.
- `PUT /api/me/tips/{id}` → 204: marks the tip seen. Idempotent. Unknown id → 400 `validation` on `id`. Never needs consent (a setting).
- `PATCH /api/me` with `showStreaks` also marks `streaks` seen, and so does the Discord bot's streak button: a user who chose either way is never asked.
- Stored on the user (`User.TipsSeen`, a text array or JSON list, non-null, default empty). The migration sets `["streaks"]` for every existing row (they keep streaks on and are not asked); every account created afterwards starts empty. Reversible.
- Export `settings.tips_seen` (list); import optional (absent leaves it; known ids only, unknown ignored). Account merge takes the union.
- No-account profiles keep the list on the device; a missing field reads as `["streaks"]` for an existing device profile that already has habits (as `showStreaks` reads `true`), else empty.

### Discord bot

- The bot asks the streaks question once: when it creates a habit for an account whose `tipsSeen` lacks `streaks` and whose `showStreaks` is false, an ephemeral follow-up to the confirmation asks "Do you want to see streaks?" with "Show streaks" and "Not for me" buttons (in the account's language; a separate message so the confirmation keeps its own buttons; asked again on each new habit until answered). Either button sets `showStreaks` accordingly and marks `streaks` seen, then edits the message to drop the buttons. No other tips in the bot.


## Browser reminder names v1.19

- `POST /api/me/push-subscriptions` takes `showNames?: boolean`. Set: stored with the subscription. Absent: kept while the endpoint stays with the same account; a new endpoint, or one that moves to another account, starts with `false`.
- With `showNames` true, web push reminders to that subscription name the item: "A gentle nudge for <habit>" / "Time for your <routine> routine", and on the second reminder "One more nudge for <habit>, in case the first one got buried." / "One more nudge for your <routine> routine, in case the first one got buried." (German in the account's language). Otherwise the body stays generic. Tag, actions and token are unchanged.
- The web app keeps the switch per browser (localStorage `ember.browserReminderNames`), shows it in Settings under the destinations while this browser is one of them, sends the value with every registration, and turns it off when the browser subscription goes (logout, account deletion).

## Routine order v1.20

- Each routine has a place in its user's list. `GET /api/routines` and the export list routines in that order; a new routine goes to the end. Existing routines keep their oldest-first order.
- `PUT /api/routines/order` `{ ids: int[] }` sets the order: `ids` must list each of the caller's routines exactly once → 204. Missing `ids` or a repeated id → 400 `validation` on `ids`. Any other set (a routine left out, an unknown or foreign id) → 409 `conflict`, nothing changed.
- Import keeps the file's routine order. A merge puts the moved routines after the target's own, in their order.
- The web app's Routines page moves a routine with Move up / Move down buttons and saves the whole list; Today shows routines in this order.

## Let go habits v1.21

### Product (Nico's words: "It should work both ways, helping with getting rid of a bad / unwanted habit while simultaneously helping with keeping good ones.")

- A habit is either **build up** (every habit today) or **let go of** (something the user wants to stop or do less).
- A let-go habit never shows a streak to protect. It shows **days free** (since the last slip, or since its start), the **longest stretch**, and **free days this month**. A slip never erases those numbers and is never called a failure.
- "I slipped" is one tap. An optional reason can be picked from a fixed list; anything longer goes into the day's journal (the existing journal, so the private-journal encryption still applies). No free-text field on the slip itself.
- No reminders by default. One optional quiet evening check-in time.
- The moment flow gains a craving practice (urge surfing).

### Data

- `Habit.Kind`: `Build` (default, all existing rows) | `LetGo`. Set at creation, never changed (PATCH with a different `kind` → 400 `validation` on `kind`).
- Let-go constraints (POST/PATCH → 400 `validation` on the field): `frequency` must be `daily`, `timesPerDay` 1, `weeklyTarget`/`days` null, at most 1 reminder time, no routine (`routineId` must be null; adding a let-go habit to a routine → 400).
- New table `HabitSlips`: `Id`, `HabitId` (FK, cascade), `Date` (user-local `DateOnly`), `Count` (≥1, one row per habit and date, unique index), `Reasons` (list of reason ids, may be empty), `UpdatedAt`.
- Reason ids: `stressed`, `bored`, `tired`, `lonely`, `sad`, `aroundOthers`, `other`. EN labels: Stressed, Bored, Tired, Lonely, Sad, Around others, Something else. DE labels are provisional and go to Nico.
- Let-go habits have no `HabitLog` rows. Pauses apply (paused days are neither free nor slipped and do not count toward "free days this month"; days free keeps counting from the last slip but skips paused days). Low days and grace days do not apply. The streaks setting (`showStreaks`) does not hide days free.

### API

- `Habit` gains `kind: "build" | "letGo"`. For `letGo` habits, `stats` is `{ daysFree, longestStretch, freeDaysThisMonth, slipDaysLast30 }` (ints) and `today` is `{ date, state: "free" | "slipped" | "paused" | "beforestart", slips: int }`. Build habits keep today's shape exactly.
- `POST /api/habits` accepts `kind` (default `build`).
- `GET /api/habits/{id}/slips?from&to` → `[{ date, count, reasons }]`, oldest first, same range rules as `/days`.
- `POST /api/habits/{id}/slips` `{ date: "yyyy-MM-dd", reason?: id }` → 200 `Habit`. Adds one slip that day (count+1, reason appended if new). Date after the user's local today or before the habit's start → 400. A build habit → 400.
- `DELETE /api/habits/{id}/slips/{date}` → 200 `Habit`. Removes that day's slips (undo).
- Every place that counts check-ins ignores let-go habits: Today's done counts, `/stats/weekly`, `/stats/days` (year view), routines, the Android widget, weekly Discord recap counts, "all habits" history.
- Reminder for a let-go habit (only if the user set a time): text "A quiet check-in for {name}. If anything happened today, you can note it in Ember." No Done/Skip/Snooze buttons on any channel; tapping opens the habit. Never a second reminder.
- Export v2 carries `kind` and `slips`; import restores them; account merge moves them. No-account mode (`web/src/lib/local/backend.ts`) supports let-go habits the same way.

### Clients

- Habit form: a first choice "Build up" / "Let go of" (EN wording provisional: "Something to build up" / "Something to let go of").
- Today: let-go habits in their own section below build habits. Row: name, "{n} days free", button "I slipped". The slip sheet: optional reason chips, "Add a note to today's journal" link, Save. After saving: a gentle line that names the longest stretch, never a broken-streak animation.
- History for a let-go habit: month calendar marks slip days softly (no red); tiles: days free, longest stretch, free days this month. The year view's habit picker leaves let-go habits out.
- Moment: a feeling option for cravings and an urge-surfing practice (notice the urge, breathe, watch it rise and fall, it passes). Works offline and without an account like every practice.
- Discord bot: let-go habits appear in the habit list and menus with "{n} days free" and an "I slipped" button (no reason picker needed in Discord); they are created and edited on the web or in the app only (the bot says so). The weekly recap mentions let-go habits only as days free, never slip counts.
- Guide: new answers for what a let-go habit is and how a slip counts; restamp per AGENTS.md.

### Out of scope

Limits ("at most 2 coffees a day"), insights, slip notifications to anyone.

## Fireside v1.22

Approved storyboard (Nico, 2026-11-18): https://claude.ai/artifact/JUckrvBQmSZSqqikn1x9jA . Screens 1 to 9 there are the target UX; this section wins where they differ.

### Product rules (Nico's rulings, verbatim where quoted)

- Friends send each other "warmth": one of five fixed messages. No free text, no "seen", no counts, no levels, no streaks between friends, no reply expected. Friends see only your Fireside name, plus what you choose per friend.
- Name: "Fireside" in English, "Am Lagerfeuer" in German.
- Adding friends: "one person generates an 8-digit or -letter code and the other person adds that in their app. Like that we don't even need to deal with requests." Codes: single use, valid 30 minutes, a new code turns the old one off. No usernames, no search, no requests.
- The code owner sees "{name} joined your fireside" on the Fireside page, with "Okay" and "Not someone I know" (removes the friend and turns the owner's active code off). Nobody is told about a removal.
- Notifications: "toggle this on the Fireside page. So if you want a notification you will get one, off by default."
- Check-in flame: "Togglable per user": per friend, what that friend sees; off by default.
- Limits: "One per friend per day seems good as a default, if someone puts a "Need warmth" after, you should be able to send another one though. 20 friends seems okay."
- Name changes: "keep a little notice saying "Lena has changed their name to LenaABC" or something whenever someone changes their name."
- Asking for warmth: after a moment (and from the Fireside page), a user can show "Could use some warmth today" to all friends until their local midnight. Friends never learn why.
- Muting a friend hides their warmth; they are not told. Off by default everywhere: Fireside itself, notifications, the flame.
- Fireside needs an account; hidden in no-account mode.

### Data

- `User`: `FiresideEnabled` (bool, default false), `FiresideName` (string?, stored trimmed, 1 to 32 chars, no control or format characters such as zero-width or bidi marks, not unique; escaped wherever the bot shows it), `FiresideNotify` (bool, default false), `WarmthAskUntilUtc` (DateTime?).
- `FiresideCodes`: `UserId` (PK, one active code per user), `CodeHash` (SHA-256 of the normalized code), `ExpiresAtUtc`. Codes: 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0, O, 1, I, L), cryptographically random, displayed `XXXX XXXX`, matched case-insensitively ignoring spaces. `CodeProtected` (nullable) holds the code encrypted with the API's Data Protection keys so `GET /api/fireside` can show it again; when it is null or can't be decrypted, `code` is `null` and the user makes a new one. The bot can't decrypt: `/fireside code` always makes a fresh code and shows it once.
- `FiresideLinks`: one row per direction (`OwnerId`, `FriendId`, unique pair). Per row, owned by `OwnerId`: `Muted`, `ShareFlame`, `KnownName` (the friend's name the owner last acknowledged), `JoinedViaMyCode` (pending "joined your fireside" notice), `CreatedAt`. Created and deleted in pairs.
- `Warmth`: `Id`, `FromUserId`, `ToUserId`, `Message` (`thinking` | `proud` | `easy` | `notAlone` | `blanket`), `SentAtUtc`, `DismissedAtUtc?`. Deleted after 30 days. EN texts: Thinking of you · Proud of you · Go easy on yourself today · You're not alone · Sending a warm blanket. DE texts are provisional and go to Nico.
- Account deletion removes all of the user's codes, links (both directions) and warmth. Account merge moves links (deduplicated, cap still 20, the target keeps all its own links; the source's links fill the target's free places up to 20, oldest first, and the rest are dropped; a link between the two merged accounts or to a friend both already share is dropped) and settings (the source's Fireside settings apply only when the target has Fireside off). The merge result is reported before merging: `GET /api/account/merge` gains `firesideDropped: int` (how many friends would not come along), shown on the merge screen only when > 0; `POST /api/account/merge` stays 204. Export carries the user's own Fireside settings only (no friends, no warmth); import ignores Fireside.

### API (all require a signed-in account; any foreign or unknown id → 404)

- `GET /api/fireside` → `{ enabled, name, notify, askingUntil, code: { code, expiresAt } | null, friends: Friend[], warmth: Warmth[], consentVersion, consentGiven }`. `consentVersion` is the current Fireside consent version; `consentGiven` is whether the stored Fireside consent is for it. `Friend` = `{ id (the caller's link id, never a user id), name, asking, checkedInToday (bool, or null when that friend's ShareFlame for the caller is off), muted, shareFlame, renamedFrom (string or null), joinedViaMyCode, canSendWarmth }`. `warmth` = undismissed warmth from non-muted friends, newest first: `{ id, friendId, name, message, sentAt }`.
- `PUT /api/fireside` `{ enabled, name?, notify?, consentVersion? }` → 200 same body as GET. Enabling requires a valid `name` (400 `validation`). Enabling while the stored Fireside consent isn't current also requires `consentVersion` equal to the current one, else 403 `fireside_consent_required`; the consent is then stored with the time. Saving while already on with current consent needs no `consentVersion`. Disabling removes every link of the user in both directions, the code and their warmth, and clears the Fireside consent (the client confirms first: "You'll leave everyone's fireside."). The migration that added the consent turned Fireside off this way for everyone who had it on.
- `POST /api/fireside/code` → 200 `{ code, expiresAt }` (replaces any active code). `DELETE /api/fireside/code` → 204.
- `POST /api/fireside/join` `{ code }` → 200 `Friend`. Invalid, expired, used or own code → 400 `validation` on `code` with ONE generic message (no oracle). Already friends → 200 the existing `Friend`, code still consumed. Either side at 20 friends → 409 `conflict` with one neutral message that never says which side. Fireside off for the caller → 409. More than 10 failed attempts per account per hour → 429. The count lives in the database (on the user row, inside the join transaction) so the API and the bot share it; a code over 64 characters or outside the alphabet counts as a failure. A successful join consumes the code and sets `JoinedViaMyCode` on the owner's link row.
- `POST /api/fireside/friends/{id}/warmth` `{ message }` → 204. Allowed once per sender, friend and sender-local day, plus one more that day if the friend's ask is active when sending. Over the limit → 409 `conflict`. Sending to someone who muted you returns 204 and stores nothing visible (no oracle).
- `PATCH /api/fireside/friends/{id}` `{ muted?, shareFlame? }` → 200 `Friend`.
- `POST /api/fireside/friends/{id}/acknowledge` `{ rename?: bool, joined?: bool }` → 200 `Friend` (clears `renamedFrom` by setting `KnownName`, clears `joinedViaMyCode`).
- `DELETE /api/fireside/friends/{id}?revokeCode=true|false` → 204. Removes both directions; `revokeCode=true` also deletes the caller's active code ("Not someone I know").
- `POST /api/fireside/warmth/{id}/dismiss` → 204.
- `PUT /api/fireside/ask` → 200 `{ askingUntil }` (end of the caller's local day, UTC). `DELETE /api/fireside/ask` → 204.
- `checkedInToday` = the friend has at least one completed check-in today in the friend's local date (build habits only).
- Notifications (only when the receiver's `notify` is on): new warmth and "joined your fireside" go to the receiver's existing reminder destinations: web push and Discord DM (Discord DM: embed with the message and the sender's name, buttons "Send some back" (opens a message picker) and "Okay" (dismisses that warmth like `POST /api/fireside/warmth/{id}/dismiss`, so its banner leaves Today, and removes the buttons, like closed reminders; only the receiver's own warmth is dismissed, any other click just removes the buttons)). The Android app has no server push: it shows warmth when opened, and the Fireside page says so on Android. Never notify about removals, mutes, asks or renames.

### Clients

- Settings › People: the Fireside card (screen 1) with "Use Fireside" and the name field. Turning off confirms first.
- Nav: a Fireside item appears only while Fireside is on.
- Fireside page (screens 2 to 4, 9): your code with "New code" and the remaining minutes, "Got a code from someone?" field, friends list with Send warmth / Sent today, the rename notice ("Lena has changed their name to LenaABC", Okay), the joined notice (screen 3), the "Could use some warmth today" switch (shown with a friend), the notifications switch, per-friend page (what they see, mute, remove).
- Send sheet (screen 5), warmth banner on Today (screen 6, one at a time, "Send some back" and "Okay"), the ask step at the end of a moment and the ask/stop-asking switch on the Fireside page (screen 7).
- Discord: `/fireside code`, `/fireside join <code>`, `/fireside send` (pick a friend and a message with select menus), the DM delivery above. Turning Fireside on and choosing the name happen on the web or in the app; the bot says so when Fireside is off.
- Guide: new answers for what Fireside is, what friends see, and how codes work; restamp per AGENTS.md.

### Out of scope

Free-text messages, friend search, group firesides, any public profile, Android server push (FCM).

## Today order and habit notes v1.23

### Today order

- `Me` gains `todayOrder: string[] | null`. Keys: `h:<habitId>` for a habit outside a routine (let-go habits too), `r:<routineId>` for a routine. Null means automatic (reminder time, then name). The order inside a routine stays the routine's own `habitIds`.
- `PUT /api/me/today-order` `{ "order": string[] | null }` → 200 `{ "order": string[] | null }`. The server keeps only well-formed keys (canonical ids, no leading zeros) of the caller's own habits outside a routine and own routines, each once at its first place, and drops the rest (malformed, unknown, foreign, routine member, duplicate). Null resets. More than 500 entries → 400 `validation` on `order` and nothing changes. Not consent-gated (it holds ids only). The client sends the full list and adopts the trimmed response.
- The server never inserts keys; the client places items missing from the saved order. Stored keys of habits deleted or moved into a routine later stay until the next save.
- Export: `settings.today_order` (JSON) and `today_order` (CSV, keys joined with `;`), full export only. Import remaps its keys to the new ids like `routine_id` and stores it under the `PUT` rules above (missing or null keeps the account's order; more than 500 entries → 400 `validation` on `settings.today_order` and nothing is written). The no-account upgrade sends the device's order there. Deleted with the account.

### Habit note offer

- `Me` gains `offerHabitNote: boolean` (default false). `PATCH /api/me` `{ offerHabitNote }` → 200 `Me`. Export `settings.offer_habit_note` and CSV `offer_habit_note`; import sets it like `show_streaks` (missing keeps the account's value).

### Habit notes

```json
{ "habitId": 3, "date": "2026-11-19", "text": "Short loop in the rain." }
{ "habitId": 3, "date": "2026-11-19", "encrypted": { "v": 1, "iv": "…", "ct": "…" } }
```

- One note per habit and local day, stored on the habit (no user id): it goes with the habit on delete, account deletion and merge.
- `GET /api/habit-notes?from&to[&habitId]` → `HabitNote[]` of the caller's habits, oldest first (default and maximum: 366 days, `from` not after `to`, else 400 `validation`). A `habitId` that isn't the caller's gives `[]`.
- `PUT /api/habits/{id}/notes/{date}` `{ text?: string, encrypted?: { v, iv, ct } }` → 200 `HabitNote`. Checks in this order: date format (400), consent (403 `consent_required`), the habit is the caller's (404 `not_found` for foreign or unknown), `in_future` (422), `before_habit_start` (422, before that habit's own start, unless the date is today or a note already exists), then the body (400 `validation`). `text` is 1 to 280 chars after trimming (line breaks kept); an empty or missing `text` without `encrypted` is a 400 on `text`: clear a note with `DELETE`. `encrypted` follows the day-note rules (`v` 1, `iv` 12 bytes, `ct` base64 of at least 16 bytes and at most 4096 characters, not mixed with `text`, needs a journal key); plaintext is refused on `encrypted` while the private journal is on and not turning off.
- `DELETE /api/habits/{id}/notes/{date}` → 204 (also when there was no note), 404 for a foreign or unknown habit. Not consent-gated.
- Online only: the client doesn't queue habit-note writes offline.
- Private journal: `Me.journal.plaintextLeft` and `encryptedLeft` count habit notes. `DELETE /api/me/journal-key` with `discardEncrypted` also deletes encrypted habit notes; without it, any encrypted habit note → 409. Clients migrate and re-upload habit notes per habit (`habitId` filter) in 366-day windows.
- Crypto: AES-GCM with AAD `ember-habit-note:v1:<date>`, payload `{ "text": "…" }`. Accepted risk: the AAD binds the kind and the date, not the habit, because habit ids change on import. A server could swap two same-day notes between habits without the client noticing.
- Export (full only, never the bot's `/export`): `habit_notes: [{ habit_id, date, text, encrypted }]` (`encrypted` null for plaintext, `text` null when encrypted) and CSV `habit_note` rows (`habit_id`, `date`, `text`, cipher columns). Import remaps `habit_id` to the new habit and checks each note: date not after today and not before that habit's start, one per habit and day, `text` up to 280 chars or a valid `encrypted` (which needs a journal key in the file or the account).
- Never shown by the bot, in any notification, or in the weekly summary.

## Made it today v1.24

### Product (Nico's decision)

- An optional "made it today" tick on let-go habits: a warm acknowledgement only. No streak of its own and no change to days without, the longest stretch or any other number. No nudge, reminder or guilt when it is skipped.

### Data

- New table `MadeItDays`: `Id`, `HabitId` (FK, cascade), `Date` (user-local `DateOnly`, one row per habit and date, unique index), `CreatedAt` (UTC). Health data like slips: the write needs the health-data consent, a withdrawal deletes it with the habit, both exports carry it, a merge moves it with its habit.
- A slip and a mark exclude each other on a day: noting a slip removes that day's mark, and removing slips removes it too, so it never comes back.
- `LetGoDay.MadeIt` is true only on a `free` day that has a mark. A mark on a day that later became paused (or one that arrived with a slip) is kept but reads false. Marks change no stat (`docs/contracts/fixtures/letgo-v1.json` proves it in Core and the client).

### API

- A let-go habit's `today` gains `madeIt: boolean`: `{ date, state, slips, madeIt }`.
- `GET /api/habits/{id}/made-it?from&to` → `[{ date }]`, oldest first, same range rules as `/slips` (`[]` for a build habit).
- `PUT /api/habits/{id}/made-it/{date}` → 200 `Habit`. Marks the day; marking a marked day again is fine. Checks in this order: date format (400 `validation` on `date`), the habit is the caller's (404), a build habit (400 on `kind`), after the user's local today, before the habit's start, a paused day, a day with a slip (each 400 on `date`), then consent (403 `consent_required`).
- `DELETE /api/habits/{id}/made-it/{date}` → 200 `Habit`. Removes the mark (undo); fine when there is none. Not consent-gated.
- Export (format version stays 2): JSON `made_it_days: [{ habit_id, date }]` in the web and the Discord export; CSV rows `made_it` with `habit_id` and `date`. Import takes optional `made_it_days`: each must name a let-go habit of the file, a date from that habit's start to today, and at most one per habit and day (400 `validation` on the item otherwise). A mark on a day the file has a slip for is skipped, so an account's own export always imports.
- No-account mode (`web/src/lib/local/backend.ts`) supports the same routes, its backup carries the marks, and moving device data into an account sends them along.

### Clients

- Today, let-go row: on a free day, "Made it today" next to "I slipped". Tapping it marks the day and shows a short warm line once (no motion in calm mode or with reduced motion), then a quiet done state for the rest of the day that undoes on tap. A slipped, paused or not-yet-started day offers no tick. No counters, no badges.
- History, let-go habit: marked days look distinct but soft; the day panel of a free day (today or past) can mark or unmark it; the legend names it.
- Guide: the let-go answers mention the tick.

### Out of scope

The Discord bot (it shows no tick; its slips still clear the mark through Core) and the Android widget.

## Skip marker v1.27

- `HabitLog.Skipped` (boolean, `NOT NULL DEFAULT false`): true on any day written by a skip, past days too: `PUT /api/habits/{id}/days/{date} { completed: false }`, `/habit history` not done, the Discord Skip button on a reminder and `/habit checkin` Skip. A skipped day is never done: `skipped` true always comes with `completed` false and `0 ≤ count < timesPerDay`. Any check-in, count change (also `{ count: 0 }`) or clear (`DELETE`, which removes the log) resets it, and so does a lower `timesPerDay` that makes the skipped day done. Existing logs are not backfilled: a skip, a count lowered to 0 and a history "Not done" could not be told apart, so they read `skipped: false`.
- Day objects (`today` of a build habit and `GET /api/habits/{id}/days`) gain `skipped: boolean`: `{ date, state, completed, count, skipped }`. False without a log. A skipped day keeps its `state` (`pending` on an open day, `notdone` on a closed one, `partial` with `completed: null` when the skip kept some check-ins); `skipped` changes no streak, stat or day stats.
- Which count a skip keeps: a Discord skip (`/habit checkin` Skip, the Skip button on a reminder) keeps the day's count, sets `skipped` and leaves the day not done, so a partly done day stays partial; on a day without check-ins it writes count 0. The web's "Not done" (`PUT { completed: false }`) and `/habit history` not done are an explicit not done: count 0 and `skipped` true, also on a partly done day. The API has no separate skip call, and "Not done" is the web's only skip. A Discord skip of a day already done keeps it done and doesn't mark it skipped (it still ends today's reminders); an explicit not done overwrites it as before.
- Reminders: only a skip of the local today ends reminders: that day's first and second reminders of the habit stay quiet, also when a change of its reminder times, a snooze or a timezone change moves the next one to later that day. A routine's reminder and second reminder leave out members skipped today and aren't sent when no other member is open. A member skipped on the reminder's day, whatever its count, is settled: once every other build member is done (or not due), the routine's Discord reminder closes as logged and its notifications clear, like a done routine. The native app's local plan follows the same rules from `skipped`.
- Export: JSON `logs[].skipped`, CSV `log` rows' `skipped` column. Import reads optional `skipped` (missing → false); `skipped: true` on a completed day (`completed: true`, or `count` at or above the habit's `timesPerDay`, which makes it completed) → 400 `validation` on `logs[i].skipped`; `skipped: true` with `0 < count < timesPerDay` is valid. Account merge moves logs with their marker. No-account mode stores the same marker, its backups carry it, older backups restore as not skipped, and moving device data into an account sends it.
- Missed-day message (10:00 the next morning): a daily or weekdays habit skipped yesterday isn't listed as open and gets no "log it" button; when no habit is left open and no weekly habit needs a catch-up, no message is sent.
- `docs/contracts/fixtures/rules-v1.json`: logs take optional `skipped`, expected days and edit logs carry it, `routinePending` leaves out members skipped today, and `routineDone` counts a member skipped today as settled.

## Diagnostics v1.26

### `POST /api/diagnostics`

- Anonymous for everyone, outside the signed-in group: the API never reads the user, a cookie or the `Authorization` header, so an upload is never linked to an account, signed in or not. No `X-XSRF-TOKEN` needed. Clients send it without credentials.
- Body: `{ installation, platform, version, os, device, launches: [{ at, event }], exits: [{ at, reason, signal, exception: string[], frames: string[] }] }`; unknown members are ignored.
  - `installation`: 16 to 64 of `A-Za-z0-9_-`, random per install (web, v1.47: per page load, held in memory only), used only for the rate limit (as an HMAC with a per-process key; never stored or logged).
  - `platform`: `android` or (v1.47) `web`; anything else is 400 at `platform`. `version`: as for feedback, or null.
  - `android`: `os` `Android {release} (API {level})`, release 1 to 20 of `A-Za-z0-9._`. `device`: 1 to 64 of `A-Za-z0-9 ._+()-`, or null.
  - `web` (v1.47): `os` exactly one of `Windows`, `macOS`, `iOS`, `Android`, `ChromeOS`, `Linux`, `Other` (never a version). `device` exactly one of `Chrome`, `Edge`, `Firefox`, `Opera`, `Safari`, `Samsung Internet`, `Other`, optionally followed by a space and a major version of 1 to 4 digits, or null. `launches` and `exits` must be empty (400 at `launches` or `exits`, "Empty for web."). The client derives both names from the user agent when the report is opened; the full user agent is never sent in the body.
  - Every `at`: UTC cut to the minute, exactly `yyyy-MM-ddTHH:mm:00Z`. `launches` (at most 50) and `exits` (at most 5) newest first.
  - `event`: one of the fixed launch vocabulary, `name key=value ...` with the keys in this order, each optional: `launch` (`cold`, `saved`, `source`, `history`, `webview`), `new_intent` (`source`), `page_loaded` (`ms`), `visual_state` (`ms`), `first_draw` (`ms`), `first_touch` (`ms`), `resume_visual` (`ms`), `resume_focus` (`ms`), `resume_touch` (`ms`), `resume_stop` (`ms`), `resume_stuck` (`then`), `resume_recovered` (`ms`), `resume_web` (`ms`, `frame`, `main`, `visible`), `renderer_gone` (`crashed`, `priority`, `then`), `route_ignored` (`reason`), `destroy` (`finishing`, `config_change`). Booleans `true|false`, integers 1 to 9 digits, `source` `user|notification|system`, `then` `recreate|finish|none` (`resume_stuck`: `recreate|none`), `main` `filled|empty|none`, `reason` `restoring|no_bridge|from_history|rejected`, `webview` 1 to 40 of `0-9A-Za-z._-`.
  - `reason`: an `ApplicationExitInfo` `REASON_*` name without the prefix (`UNKNOWN`, `EXIT_SELF`, `SIGNALED`, `LOW_MEMORY`, `CRASH`, `CRASH_NATIVE`, `ANR`, `INITIALIZATION_FAILURE`, `PERMISSION_CHANGE`, `EXCESSIVE_RESOURCE_USAGE`, `USER_REQUESTED`, `USER_STOPPED`, `DEPENDENCY_DIED`, `OTHER`, `FREEZER`, `PACKAGE_STATE_CHANGE`, `PACKAGE_UPDATED`). `signal`: a Linux signal name, `SIGHUP` to `SIGSYS` (1 to 31), or null.
  - `exception`: at most 10 type names, each 1 to 200 of `A-Za-z0-9_$.`. `frames`: at most 40, each a Java frame `name(location)` (name 1 to 300 of `A-Za-z0-9_$.<>/-`, location 0 to 200 of `A-Za-z0-9_$.: -`) or a native frame `#NN pc {hex} {library} ({symbol})` (symbol optional, of `A-Za-z0-9_:~<>,. -`). ASCII only; anything else is refused, never cleaned up.
- Every `at` must lie from `createdAt - 7 days + 1 minute` to `createdAt + 1 hour` (device clock skew), with `createdAt` the server time; any launch or exit outside that window is 400 `validation` with the key `clock` (the device clock is off). Never dropped.
- A launch `event` that matches the event grammar (`name` 1 to 40 of `a-z_`, then up to 8 ` key=value`, `key` 1 to 20 of `a-z_`, `value` 1 to 40 of `A-Za-z0-9_.:-`; Lookout's) but whose name, or one of whose keys, is not in this server's vocabulary is a newer app's event (v1.37): the upload is still valid and that event is left out of the stored report. A string outside the grammar, a bad value of a known key, a repeated key and keys out of order stay 400 `validation`. So the stored report is the preview the user saw less the launch events this server doesn't know; nothing else is ever dropped.
- Order: 400 `validation` (field-named, for example `exits[0].frames`, or `clock`; the value is never echoed), then 503 `busy` while 200 uploads wait to be sent, then the rate limits (`Ember:RateLimits`): `DiagnosticsPerIpPerDay` (default 6) per client IP (an IPv6 caller by its /64), `DiagnosticsPerInstallationPerDay` (default 3) per installation and `DiagnosticsPerHour` (default 20) across all senders, each 429 `rate_limited` with `Retry-After`. Then the API builds the stored report; over 64 000 UTF-8 bytes → 413 `too_large`.
- 201 `{ "ref": "EMB-XXXXXXXX" }`: the reference code, `EMB-` and 8 Crockford base32 characters (`0-9`, `A-Z` without `I`, `L`, `O`, `U`) from 40 random bits. With `"dropped": n` only when the server left `n > 0` unknown launch events out (v1.37); clients may ignore it.
- The stored report is Lookout's `DiagnosticsInput`: compact JSON `{ ref, platform, version, os, device, createdAt, userRef: null, launches, exits }` in that order, the same bytes as the web preview's `JSON.stringify` (golden pairs in `tests/fixtures/diagnostics`). `createdAt` is the server time, `yyyy-MM-ddTHH:mm:ss.fffZ`.

### Data

- New table `LookoutDiagnostics`: `Id` (send order), `Key` (version 7 GUID, unique), `Ref` (unique), `Body` (the exact bytes sent), `CreatedAt`, `NextAttemptAt`, `Attempts`. No user, installation or IP. Not part of the export; untouched by merges and account deletion. An upload unsent for 30 days is deleted.
- The `lookout-sender` sends uploads with `PUT diagnostics/{key}` after every user deletion and ticket. 200 or 201 deletes the row; 400, 409, 413 or 415 drop it; any other answer or a network failure retries only that upload later, with its own backoff, so it never holds up tickets or deletions. Logs row id and status only; the API never logs an upload, except, at Information, the ref and the count of launch events it left out (never the events).

## Habit timer length v1.28

- `Habit.TimerMinutes` (`int`, null without one): the length of the habit's timer in whole minutes, 1 to 240. Existing habits have none. Let-go habits never have one.
- Only the length is stored with the habit. A running, paused or ended timer lives on the device, keyed by the signed-in user, and is never sent to the server; a check-in at its end is an ordinary day write. No server push, no widget field and no Discord text carries the timer.
- `Habit` gains `timerMinutes: int | null`, null for every let-go habit.
- `POST /api/habits` accepts optional `timerMinutes` (missing or null: none).
- `PATCH /api/habits/{id}` accepts `timerMinutes` and `clearTimer`: `timerMinutes` missing or null keeps the length, a number sets it, `clearTimer: true` removes it. Both together → 400 `validation` on `timerMinutes` ("Can't be combined with clearTimer."). No consent is needed, as for the schedule. Old clients never send either field, so their edits keep the length.
- Outside 1 to 240, or any value for a let-go habit ("Never set for let-go habits.") → 400 `validation` on `timerMinutes`; nothing is written. A value that isn't a whole number is an unreadable body → 400, like any other field of the wrong type. `clearTimer` on a let-go habit changes nothing.
- Export: JSON `habits[].timer_minutes` (null without one), CSV `habit` rows' `timer_minutes` column, right after `times_per_day`. Import reads optional `timer_minutes` (missing or null: none) with the same checks → 400 `validation` on `habits[i].timer_minutes`. Account merge moves habits with their length. No-account mode stores the same field, its backups carry it, older backups restore without one, and moving device data into an account sends it.

## Weekly summary switch and weekly cheer v1.32

### Discord weekly summary switch

- `User.DiscordWeeklySummary` (`bool`, not null, default true; existing accounts keep getting the DM). Off: the Sunday weekly summary DM is skipped for that account; nothing else changes (reminders, pauses, the Today card).
- `GET /api/me` gains `discordWeeklySummary: boolean`. `PATCH /api/me` accepts `discordWeeklySummary?` (missing: unchanged; not a boolean → 400 like any field of the wrong type).
- Export: JSON `settings.discord_weekly_summary`, CSV settings row column `discord_weekly_summary` right after `units`. Import reads it optionally (missing: unchanged). Account merge keeps the target's value, like every setting.
- Settings shows the switch under Reminders & sounds only while Discord is linked. No-account mode has no Discord and no field.
- Migration `AddDiscordWeeklySummary`: `AspNetUsers.DiscordWeeklySummary boolean NOT NULL DEFAULT true`.

### `GET /api/widget/weekly` (weekly cheer on the phone)

- Authorized by the widget key alone (`Authorization: Widget <key>`, as `/api/widget/today`), same rate limit; 401 `unauthenticated` without a live key, 403 `consent_required` without the health-data consent.
- 200 `{ date, timeZone, show, totalDone, totalPossible, headline, footer }`: `date` is the user's local today in their `timeZone` (v1.36, as `/api/me` `timezone`); the numbers and lines are those of `GET /api/stats/weekly` (the 7 days ending yesterday, Discord markdown stripped), never habit names. `show` is true when Today shows the "Last 7 days" card: `totalPossible > 0` and a build habit started at least 7 days before `date`.
- The Android app's opt-in "Weekly cheer" (a device setting, off by default) posts one local notification on Sunday at 9:00 in the account's zone (the DM's send hour), with the card's text: the headline and footer for a quiet or a full week, otherwise the card's "N check-ins in the last 7 days" line. With an account the phone fetches this endpoint at send time (a job that waits for a network), and posts only when the answer is for that Sunday and `show` is true; any failure posts nothing. When the answer's `timeZone` differs from the zone the phone scheduled in (the account moved on another device), the phone takes it over: it waits for Sunday 9:00 there when that is still ahead, posts at once when that Sunday 9:00 has passed, and skips a Sunday that is already over there (v1.36). Without an account the app makes the text from the device data for the coming Sunday (and for today on a Sunday) and hands it to the phone with every reminder rebuild and whenever it leaves the foreground, the last moment device data can change; the phone posts a text only on the Sunday it was made for. Tapping opens Today.

## Record ids v1.34

- Habits, routines and moods have UUID ids, written lowercase with dashes (`0192f3c4-5b6a-7c8d-9e0f-1a2b3c4d5e6f`). Every field and key that names one carries that string instead of a number: `id`, `habitId`, `routineId`, `habitIds`, the Today order keys `h:<id>` and `r:<id>`, and the mood key `custom:<id>`. Day facts (logs, slips, made-it days, habit notes, low days, day notes), feedback, Fireside and reminder bookkeeping keep their own ids, which never leave the server.
- **New records:** a UUIDv7, made by whoever creates the record (a client, the bot or the server).
- **Existing records:** the UUIDv8 derived from the old int id, `LegacyId(kind, n)`: the first 16 bytes of SHA-256 over the UTF-8 text `ember-legacy:{kind}:{n}` (`kind` is `habit`, `routine` or `mood`, `n` the decimal id), with the version nibble set to 8 and the RFC 9562 variant bits set, read big-endian. `fixtures/legacy-ids-v1.json` holds the shared cases; the server, the web app and the migration all match it. Anything that still holds an old int (a Discord button, a queued offline edit, a push URL, a `custom:<n>` mood inside an encrypted note, a v2 file) computes the new id itself. There is no mapping table and no `legacyId` field on the wire.
- **Create with an id:** `POST /api/habits`, `POST /api/routines` and `POST /api/moods` take an optional `id`. Missing: the server makes a UUIDv7.
  - Present, it must be a UUIDv7 (version 7, RFC 9562 variant) with dashes, else 422 `invalid_id`, nothing stored. This check comes before any lookup, so a derived UUIDv8 or a random UUIDv4 is refused the same way whether or not a record has it. `POST /api/moods` checks the health-data consent first, as before.
  - The same account sending an id it already owns gets the stored record back exactly as a create answers: 201, the same `Location`, the record as stored. The body of the retry is ignored, nothing changes and nothing is stored twice, so a retried create (an offline queue, a lost response) is harmless. A retry still passes the body's validation first, and a retry at the habit, routine or mood limit gets its record, not the limit error.
  - An id that belongs to another account → 409 `conflict` with the fixed detail "This id can't be used. Make a new one.", the same for every kind and owner, so it says nothing about whose it is.
  - Two creates racing with the same id end the same way: the database key decides, the loser answers as a retry (its own account) or 409 (another account), and one record is stored.
- **Old clients:** a habit, routine or mood named by an int id answers 426 `update_required` (see "Minimum app version v1.33"), never 404 or 400, so an offline queue keeps its edits until the app is updated. Nothing is written.
  - Routes: a path `/api/habits/<digits>`, `/api/routines/<digits>` or `/api/moods/<digits>`, with or without anything after it, any method. Id routes match only a UUID (`{id:guid}`), so an unknown UUID or another account's stays 404 and any other malformed id stays the generic 404.
  - Bodies: a JSON number or an all-digit string where a habit, routine or mood id belongs (`id`, `habitId`, `habitIds`, `ids`), a Today order key `h:<digits>` or `r:<digits>` (`PUT /api/me/today-order`), and a day note mood `custom:<digits>` (`PUT /api/day-notes/{date}`). Any other `id`, `habitId`, `habitIds` or `ids` that isn't a UUID with dashes stays 400 `validation`; other Today order keys and moods keep their rules.
  - Query strings keep their type check: `GET /api/habit-notes?habitId=<digits>` answers 400 `validation`; nothing is queued for a read.
  - Exempt: `POST /api/me/import`, which reads its file with its own rules (see "Data document v3 v1.35": a v2 file gets 426, an int id in a v3 file 400 `validation`), and the Fireside routes, whose ids stay ints.
- **Mood key:** `custom:<uuid>`, 43 characters. A day note's stored mood allows 64.
- **Export and import (until v1.35):** the v2 export writes these ids as UUID strings; `format_version` stays 2. Import reads a file id as either an int (taken as `LegacyId` of its kind) or a UUID string, uses it only to resolve the file's own references (`routine_id`, log `habit_id`, `custom:<id>` in plaintext notes, `settings.today_order`), and still gives every imported habit, routine and mood a new UUIDv7. Superseded by "Data document v3 v1.35": the server no longer reads v2 files.
- **Migration `UuidIds`:** one transaction. Each Habits, Routines and Moods row gets `LegacyId` of its int id as its key; the int stays in a nullable `LegacyId` column until step 5. Every foreign key follows its parent, and the stored Today order keys and plaintext `custom:<n>` moods are rewritten in place, keeping their order. `Down` restores the int keys from `LegacyId` and numbers rows created after the migration after the largest one.

## Data document v3 v1.35

Plan: `docs/architecture/step-4-data-document-v3.md`. Replaces "Export format v2" for the server's export and import. Device backups are written as v3; a device restore still reads v2 by converting it to v3 on the device. The no-account upgrade is one `POST /api/me/import` of a v3 document that keeps the device's ids, so a retry after a lost answer stores one copy. Before it the client sets the time zone, settings and language with `PATCH /api/me` and, with the private journal chosen, creates the key with `PUT /api/me/journal-key`; it then encrypts moods, day notes and habit notes on the device, so no plaintext journal data is sent.

- **Shape:** `{ formatVersion: 3, settings, habits, routines, logs, slips, madeItDays, habitNotes, dayMarks, dayNotes, moods, journalKey, helps, account }`. camelCase keys, enums as camelCase strings (`letGo`, `lowDay`), ISO dates, UTC timestamps, times of day `HH:mm`, ids as lowercase dashed UUIDs, ciphertexts as `{ v, iv, ct }`. Records mirror the stored rows and keep their ids. `account` (email, Discord id, consent, DM and 2FA state, the Discord reminder answer `discordReminders` (null until answered) with `discordRemindersAskedAt`, Fireside switches, push subscriptions, phones, feedback, sessions) is a report only: import never reads it. The goldens pin every member: `tests/Ember.Tests/Golden/document-v3.json` (web) and `document-v3-discord.json` (bot), `document-v3.csv`.
- **Export:** `GET /api/me/export?format=json|csv` sends the web document; the bot's `/export` sends the Discord document, which leaves out `habitNotes`, `dayNotes`, `moods`, `journalKey`, `helps` and the account's email, Discord id, creation time, push subscriptions, phones, feedback and sessions (null). File names (`ember-export-<yyyy-MM-dd>.json|csv`), content types, the rate limit and the 404 for an unknown user are unchanged.
- **CSV:** one row per record, `record_type` first (`settings`, `habit`, `routine`, `log`, `slip`, `made_it`, `habit_note`, `day_mark`, `day_note`, `mood`, `journal_key`, `helps`, `account`, `push_subscription`, `phone`, `feedback`, `session`), then the snake_case property paths of the records in record order. The formula guard and the base64 exemption stay. Changes from the v2 CSV:
  - each record's own id column is `id`, and ids are UUIDs;
  - `cipher_version`, `cipher_iv`, `cipher_text` are `encrypted_v`, `encrypted_iv`, `encrypted_ct`;
  - `reminder_time` is `reminder_times`;
  - the account columns move to one `account` row;
  - the kinds `let_go` and `low_day` are written `letGo` and `lowDay`;
  - the column order follows the records;
  - `account_created_at` is `created_at`, `helps_encrypted` is `encrypted`, and feedback's `feedback_id` is `id` (still an int).
  - Readable form (v1.42, no document change): the file starts with a UTF-8 byte order mark; `habit_id` and `routine_id` stay and are followed by `habit_name` and `routine_name` (the name of the habit or routine, the id when it is unknown), and Today order lists names; every timestamp column ends in `_utc` (`created_at_utc`, `expires_at_utc`, `next_reminder_utc`).
- **`POST /api/me/import`** takes a v3 JSON document (signed in, body up to 5 MiB, the credential rate limit and the antiforgery rule as before) and applies it in one transaction, all or nothing. The document's settings (not the timezone) and Today order apply, and the habit, routine and active-mood limits and the date rules hold. No habit may be created and no day record dated before 2020-01-01 (`Limits.EarliestDate`; Ember is younger, so no real account has older data). A day-record section (`logs`, `slips`, `madeItDays`, `habitNotes`, `dayMarks`, `dayNotes`) may hold at most one entry per habit (or per kind, or per day for `dayNotes`) and day from 2020-01-01 to the user's today; a larger section is one error at the section (`dayMarks`), and its records aren't checked one by one. One import per account runs at a time. Records keep the file's ids. The account may already hold records the file holds, so a retried upload (a lost response) answers 204 again and stores nothing twice. A habit, routine or mood the account already holds must match the file's record of it (its reminder exclusions and next reminder aside), else the file is a 400 at that record (`habits[0]`: "Doesn't match this account's record with this id."); day records are checked against the stored habit, and the active-mood limit counts the account's active moods plus the file's new active ones. A journal key, a sealed "What helps me" list and the `account` section are never taken from a file (a plaintext list is, since v1.46, see "What helps me in plaintext v1.46"): encrypted entries import only into an account that already has a journal key.

  | Status | When |
  | --- | --- |
  | 204 | Applied, or already applied |
  | 400 `validation` | A file that isn't v3 or can't be read (unknown or missing member, wrong type, an int id): one error at the first wrong document path (`formatVersion`, `habits[0].name`, `body` for the whole file) |
  | 400 `validation` | A readable file that breaks a rule: every error, keyed by document path (`habits[1].name`, `settings.theme`, `dayMarks[0].date`) |
  | 403 `consent_required` | No health-data consent |
  | 409 `conflict` | The account holds a record the file doesn't (the existing "Import only works into an account without ..." detail) |
  | 409 `conflict` | A habit, routine or mood id of the file belongs to another account; the fixed detail "This file can't be imported into this account." says nothing about whose it is. Nothing is written |
  | 426 `update_required` | A v2 file (`format_version: 2`, or `formatVersion: 2`): only an updated app can turn it into v3. Nothing is written |
  | 429 `rate_limited` | Another import of the account is still running (`Retry-After: 60`), or the client IP is over the credential rate limit. Nothing is written |

- **Legacy ids (accepted risk):** import takes the UUIDv8 ids of records from before v1.34 so that re-importing an old export works, so the foreign-id 409 tells whether legacy record #n exists in some account; that reveals only existence, as the sequential int ids did before, and nothing about whose it is.
- **v2 sunset:** the server reads no v2 file from v1.35 on. Apps keep reading v2 backup files (and turn them into v3) until the sunset, proposed for 12 months after the public release (open for Nico).
- **Merge:** `GET /api/account/merge` gains `keptNoteDates: string[]` (ISO dates, in order): the days on which the Discord account's day or habit note would not be joined into the signed-in account's note, because one of them is encrypted or the joined text would be too long, so the signed-in account's note stays. Shown before confirming. Plain notes on the same day are joined, the signed-in account's first. `POST /api/account/merge` stays 204, and a document the merge can't apply keeps the existing 409 `conflict` ("This Discord account can no longer be merged into yours.").

## Per-habit note offer v1.41

- `Habit.OfferNote` (`bool`, not null, default true): whether a check-in that finishes this habit's day offers a short note. The sheet opens only when the account's `offerHabitNote` (the master switch in Settings, "Offer a note after check-in") is on and the habit's `offerNote` is on. Master off means no offer for any habit, whatever their own switch says; turning it back on brings back the offer for every habit still on. Let-go habits carry the field too, but nothing offers them a note.
- `Habit` gains `offerNote: boolean`, after `pillSlots`.
- `POST /api/habits` accepts optional `offerNote` (missing or null: true). `PATCH /api/habits/{id}` accepts `offerNote` (missing or null: unchanged). No consent is needed, as for the timer. Old clients never send it, so their edits keep it. Not a boolean → 400 like any field of the wrong type.
- Today: after the check-in the sheet shows "Not for this habit" next to "Not now"; it sends `PATCH { offerNote: false }` for that habit and says where to turn it back on. It replaces "Don't ask again"; turning all offers off is the master switch in Settings. The habit form has the switch "Ask for a note after check-in" for build habits.
- Data document v3: `habits[].offerNote` (boolean), the last member of a habit record; CSV `offer_note`, the last column of `habit` rows. Import reads it optionally (missing: true), so v3 files from before v1.41 still import, and checks it like the other members of a habit the account already holds. Account merge moves habits with it. The Discord export carries it as well.
- No-account mode stores the same field (missing reads as true), its backups carry it, older backups restore with it on, and moving device data into an account sends it.
- Migration `AddHabitOfferNote`: `Habits.OfferNote boolean NOT NULL DEFAULT true`, so every existing habit keeps the offer. The EF model sets the same default with a `true` sentinel, so a new habit created with the offer off stores false.
- Never read by the bot, any notification, the widget or the weekly summary.

## Pill box slots v1.42

A day's check-ins are the slots they ticked. Slot `i` (0-based) is the `i`th compartment of a pill box, or the `i`th check-in of any habit with several a day; the day's `count` is how many slots are ticked, always.

- **Storage:** `HabitLog.SlotMask` (`int`, `NOT NULL DEFAULT 0`), bit `i` set when slot `i` is ticked, at most `Limits.TimesPerDay` (10) bits. Written by every path that writes a day (`HabitService.WriteSlotsAsync`): `completed: true` ticks all `timesPerDay` slots, `completed: false` and `DELETE` none (a skip keeps the day's slots), `{ count }` and `AddCheckInAsync` (the bot, reminder buttons, the widget, the timer) fill the lowest open slots to reach the count or take back the highest ticked ones (`DaySlots.Resize`; ticks in slots at or above `timesPerDay` are dropped first, which is also what lowering a habit's `timesPerDay` does to the logs it recomputes), `{ slots }` sets exactly those. Read through `DaySlots.MaskOf`: a log whose bit count differs from `count` (written by a version without slots, after a rollback) reads as its first `count` slots, which is how a count was always shown.
- **API:** `DayDto.slots` (`int[]`, always present, ascending, as many as `count`) on `today` and on `GET /api/habits/{id}/days`. `PUT /api/habits/{id}/days/{date}` takes exactly one of `completed`, `count` or `slots`; `slots` must be distinct whole numbers from 0 to `timesPerDay - 1`, else 400 `validation` on `slots` ("Must be different slots from 0 to N."); sent with `completed` or `count`: 400 on `slots` ("Can't be combined with completed or count."). Same day rules and consent as the other writes. Absolute like `count`, so offline replays stay idempotent; the client queues it (`DayEdit.slots`).
- **Pill box behavior (web):** only the next open slot can be taken and only the last taken slot can be taken back; a tap on any other slot changes nothing and the page says why. A take-back shows an "Undo" toast that puts the slot back. The server accepts any distinct subset, so a client can offer out-of-order ticks later without a contract change.
- **Data document v3:** `logs[].slots` (`int[]`), the last member of a log record; CSV `slots` (`;` separated). Import reads it optionally (missing: the first `count` slots), checks that the slots are distinct, below the habit's `timesPerDay` and as many as `count` (400/`logs[i].slots` otherwise). When an import or an account merge finds a log for a day the account already holds, the log with the higher `count` brings its slots; at equal counts the stored slots stay.
- No-account mode stores `slots` per day only when they are not the first `count` slots (missing reads as them); backups carry them (always written, so a restore into any version keeps which slot was ticked); moving device data into an account sends them. `slots` that disagree with `count` in a backup damage it.
- Migration `AddHabitLogSlotMask`: `HabitLogs.SlotMask integer NOT NULL DEFAULT 0`, then `AddHabitLogSlotMask.BackfillSql` sets the first `Count` slots on every existing log (`UPDATE ... SET "SlotMask" = (1 << least("Count", 10)) - 1 WHERE "Count" > 0 AND "SlotMask" = 0`). Existing counts were always shown as that many slots filled from the top, so no tick moves. The SQL is safe to run again: after a rollback to a version without slots, run it after the roll forward for logs the older version wrote (reads repair a mismatch meanwhile). Down drops the column; older versions read `Count` only.
- Never read by the bot's texts, reminders, the weekly summary or the widget (they use `count`).
- Contract fixture `fixtures/day-slots-v1.json` holds the slot rules (`resize`, `read`, `valid` cases), run by Core (`DaySlotsTests`) and the client (`lib/day-slots.test.ts`).

## Private mode v1.43

"Private mode" is the private journal widened to everything the user writes. The server side of beta.1: a key whose passphrase wrap is optional, and pill slot names and notes sealed per habit. Plan: `Ember/.briefs/0.11-b9-private-mode-plan.md`. The key model is one random data key (made on the client), wrapped by the **recovery code (required)** and, optionally, a **passphrase**; a later wrap (a passkey) is one more optional wrap next to those and needs no change to what is sealed. Nothing here is bound to a domain.

- **Key without a passphrase.** `JournalKeys.PassphraseSalt`, `PassphraseIterations`, `PassphraseIv` and `PassphraseWrapped` are nullable, all set or all null (`passphrase` on the wire is an object or null). `PUT /api/me/journal-key` with `passphrase` null or missing stores none; a replace (`ifVersion`) adds a passphrase or drops it, keeping the recovery wrap. The server can't judge a passphrase's strength (it never sees it); the floor on `iterations` stays 600,000. Migration `JournalPassphraseOptional` only drops NOT NULL: no data changes. Down makes the columns required again and gives a key without a passphrase empty values, which no passphrase unlocks; its recovery wrap still does.
- **Rollback.** A server from before v1.43 (beta.6.1) requires all four passphrase fields, and `GET /api/me` loads the journal key for every signed-in user, so a key without a passphrase makes `/api/me`, the export and every note or mood write answer 500 for that user: the whole app fails for them. Down alone runs only when the migrations are undone, so prepare the data before rolling back the server. In one transaction, keep which keys had no passphrase and fill their four fields with the empty values Down uses: `BEGIN; CREATE TABLE "JournalKeysNoPassphraseBackup" AS SELECT "UserId" FROM "JournalKeys" WHERE "PassphraseWrapped" IS NULL; UPDATE "JournalKeys" SET "PassphraseWrapped" = '', "PassphraseSalt" = '', "PassphraseIv" = '', "PassphraseIterations" = 0 WHERE "PassphraseWrapped" IS NULL; COMMIT;`. The owners unlock with their recovery code meanwhile. On roll-forward, restore the nulls the key hasn't replaced meanwhile and drop the backup: `BEGIN; UPDATE "JournalKeys" AS k SET "PassphraseWrapped" = NULL, "PassphraseSalt" = NULL, "PassphraseIv" = NULL, "PassphraseIterations" = NULL FROM "JournalKeysNoPassphraseBackup" AS b WHERE k."UserId" = b."UserId" AND k."PassphraseWrapped" = ''; DROP TABLE "JournalKeysNoPassphraseBackup"; COMMIT;`. The runbook's "Journal keys SQL" holds the same statements.
- **Sealed pill slot text (storage).** `Habits.PillSlotsCipherVersion` (`int`, null), `PillSlotsCipherIv` (`varchar(64)`), `PillSlotsCipherText` (`varchar(8192)`, base64): the same blob shape as a note, in the `DayNote` pattern. The sealed payload (client-made, AES-GCM, fresh 12-byte IV) is the UTF-8 JSON `{ "v": 1, "slots": [{ "name", "note" }] }` with AAD `ember-pill-slots:v1` (no habit id, so the blob moves with a merge or import, the same integrity-only trade-off as habit notes). **Entry `i` belongs to slot `i`.** The blob may hold more entries than the stored slots (a trailing slot with no text and no time is dropped from `Habits.PillSlots`); the client ignores extra entries and treats a missing one as empty. `ct` is at most 8192 base64 characters (ten slots of 24 + 80 characters of 3-byte text fit) and decodes to at least 16 bytes. Migration `AddHabitPillSlotsCipher` adds the three nullable columns: no rewrite, every existing habit stays plaintext until a client seals it.
- **A habit holds slot text in one form.** With a blob, the `name` and `note` of every stored slot are empty (`""`) and only the `time` is plain, so reminders, the widget and the bot are unaffected; without one, the text is plaintext as before. The reminder schedule always reads the plain times.
- **Read.** `HabitDto.pillSlotText`: `{ "v", "iv", "ct" }` or null, after `offerNote`. While it is set, every `pillSlots[i].name` and `.note` is `""`. Old clients ignore the key and show the default slot labels.
- **Write.** `POST /api/habits` and `PATCH /api/habits/{id}` take `pillSlotText`: `{ "v": 1, "iv", "ct" }` sets it, `null` removes it, a missing key keeps it (create: none). Time edits (`pillSlots[i].time`, `reminderTimes`) never need it. 400 `validation`, keyed `pillSlotText`, `pillSlotText.v`, `.iv` or `.ct`:
  1. a blob while no journal key exists ("The private journal is off. Send this as plaintext.");
  2. a blob for a habit that isn't a pills habit after the write ("Only for the pills picture.");
  3. a blob together with plaintext slot text in the same body ("Can't be combined with plaintext fields.");
  4. a malformed blob (version not 1, IV not 12 bytes, `ct` too short or over 8192 characters);
  5. a blob without `pillSlots` while the habit's stored slots still hold plaintext text ("Seal it with POST /api/habits/{id}/pill-slot-text or send the slots."), so nothing in the body is applied;
  6. **while a key exists and isn't turning off, plaintext slot text that differs from what the habit holds**, keyed `pillSlots` ("Update Ember to save pill box text privately."; keyed `pillSlots` so a client from before v1.43 shows it at the pill slots). Slots that repeat the stored text, or change only their times, stay writable, so a new client can edit the times of a habit that isn't sealed yet.
- **A write that sends no slot text can't blank the plaintext text a pills habit still holds** while a key exists and isn't turning off: names and notes the stored slots hold that the sent slots leave empty are kept. A habit is cleared of text by sealing it or, with the key off or turning off, by sending the new plaintext (`pillSlotText: null` removes a blob in the same write).
- **The blob goes whenever its slots do:** the picture leaves pills (`PATCH` with another `picture` or `clearPicture`), or plaintext slot text is written while the key is turning off. A lower `timesPerDay` keeps it and clears the slot times past the new count, as before.
- **Consent.** Writing a blob the habit doesn't hold yet needs the health-data consent like new plaintext slot text (403 `consent_required`, nothing written); a repeated or removed blob doesn't.
- **Sealing an existing habit: `POST /api/habits/{id}/pill-slot-text`** `{ "pillSlotText": { "v", "iv", "ct" }, "pillSlotsWas": [{ "name", "note" }] }` → 200 with the `HabitDto`. `pillSlotsWas` is the names and notes the client read and sealed (at most 10 entries, a name up to 24 and a note up to 80 characters; a missing field is empty; entry `i` for slot `i`; trailing empty entries and missing ones count the same). The server runs one conditional `UPDATE` in a transaction that holds the journal key row `FOR UPDATE`, so a turn-off can't slip in: it applies only while the habit is a pills habit that holds some plaintext text and no blob, and its stored names and notes equal `pillSlotsWas` (compared in SQL on the stored `jsonb`; no hash of the text exists anywhere), blanks the stored names and notes and stores the blob. `pillSlotsWas` is plaintext: it is never logged or stored (request bodies are not logged). No consent is needed (it seals text the server already holds, so a habit without text can't be sealed this way: it is written with `PATCH`, which needs consent). Errors: 400 `validation` (`pillSlotText*` as above, or `pillSlotsWas` missing, over a limit or holding a null character), 404 `not_found`, 409 `conflict` when Private mode is off or turning off, or the stored text differs from `pillSlotsWas` (another device edited it), the habit isn't a pills habit, holds no text or already holds a blob. On 409 the client re-reads the habit and retries once.
- **Concurrent edits.** A habit write that touches a pills habit (`PATCH`, the schedule, the bot) locks the habit row and works on its current state, so a seal that commits meanwhile is neither undone nor left next to plaintext text. A write that stores a blob (`POST`, `PATCH`) takes the key row `FOR SHARE` first and one that edits a pills habit does too, then locks the habit row, in the order sealing and `DELETE /api/me/journal-key` use (key row first). After reloading the habit under those locks the write is checked again: **409 `conflict`** ("The slot text changed meanwhile or Private mode isn't on. Reload and try again.", the habit's own fields unwritten; a schedule change sent in the same `PATCH` is its own transaction and may already be saved) when it would store plaintext slot text that differs from what the habit holds now while a key exists and isn't turning off (another device sealed the text after the first check), or a blob while the key is gone or turning off. The client reloads the habit and the user saves again.
- **Counters.** `Me.journal.plaintextLeft` also counts, while a journal key exists, pills habits whose stored slots still hold text and have no blob; `encryptedLeft` counts the habits with a blob. `DELETE /api/me/journal-key` without `discardEncrypted` → 409 `conflict` ("Some journal entries, moods or pill box texts are still encrypted. ...") while any blob remains; with it, every blob is dropped (the slot times stay). A client from before v1.43 doesn't know blobs, so it can't finish a turn-off while one remains.
- **Turn-off.** After `POST /api/me/journal-key/turn-off` the client decrypts each blob and sends the plaintext names and notes with `pillSlotText: null` (one `PATCH`), then finishes with `DELETE`.
- **Data document v3 (format version unchanged).** `habits[].pillSlotText` (`{ v, iv, ct }` or null), the last member of a habit record; CSV `pill_slot_text_v`, `pill_slot_text_iv`, `pill_slot_text_ct` after `offer_note`. `journalKey.passphrase` may be null (CSV: empty `passphrase_*` cells). Import and merge read both optionally (missing: null) and check a blob like a write: it needs a journal key (the account's, or the document's in a merge into an account without one), pills habits only, no plaintext text next to it. **An import refuses plaintext slot text next to a key that isn't turning off** (400 on `habits[i].pillSlots`); a merge takes it, as it takes plaintext notes, and the client seals it on its next unlock (`plaintextLeft`). An import never takes a key, so a file with blobs only imports into an account that already has one. A habit the account already holds must match its record including the blob. The Discord export leaves `pillSlotText` out (its slot names are blank). An account merge moves a source's key and its habits' blobs unchanged, so the wraps stay valid: nothing in a wrap or in the blob's AAD names an account.
- **Unchanged.** Consent text and consent version; the bot, reminders, the widget and the weekly summary never read slot text; habit and routine names, slot times, check-ins, the Fireside name and feedback stay readable; with the journal off, Moments reflections and "What helps me" behave as before.

## Longer intervals v1.44

A habit can be due once per period: every week (as before), every 2, 3 or 4 weeks, or once a calendar month. A period is done once it has `target` completed check-ins (1, or `weeklyTarget` for a weekly habit due every week), on any day of it: low days and pauses don't change that and create no protected days. Period habits have no streak. Let-go habits stay daily. Templates are unchanged. Plan: `Ember/.briefs/beta8-longer-intervals-plan.md`.

- **Storage.** `FrequencyType.Monthly = 3` (stored as its integer, like the others). Migration `AddHabitPeriods` adds three nullable `Habits` columns, null for every existing habit: `PeriodWeeks` (`int`, 2 to 4, weekly habits only; null is every week), `PeriodAnchor` (`date`, the Monday the periods of an every-few-weeks habit are counted from; set only while `PeriodWeeks` is, server-owned) and `ReminderDay` (`int`: weekly 1 = Monday to 7 = Sunday, monthly 1 to 31; null for none and for other frequencies). Down drops the columns; it does not turn monthly habits back into weekly ones (see Rollback).
- **Periods (Core `HabitRules.PeriodOf`).** Every week: Monday to Sunday. Every N weeks: blocks of 7 x N days counted from `PeriodAnchor`, forwards and backwards (a row without an anchor counts from the Monday of its creation week). Monthly: the 1st to the last day of the month. All in the user's local days.
- **`Habit`** gains `periodWeeks` (`int` or null: 1 to 4 for weekly habits, 1 meaning every week; null for other frequencies) and `reminderDay` (`int` or null). `frequency` gains `"monthly"`. `weeklyTarget` is null for every-few-weeks and monthly habits. `timesPerDay` is always 1 and `reminderTimes` holds at most one time, as for weekly habits. `periodAnchor` is never on the wire.
- **`stats.period`**: `{ "from": "yyyy-MM-dd", "to": "yyyy-MM-dd", "done", "target" }` for every weekly and monthly habit, null for the others: the period holding the user's local today and its completed check-ins. `stats.week` stays set for weekly habits due every week only (same `done` and `target`); `streak`, `graceUsed` and `bestStreak` are null for all of them.
- **Days.** Unchanged: an unlogged closed day of a period habit is `notdone` (never shown as missed), as for weekly habits. Day stats (year view) count a period habit as scheduled only on a day it has a check-in.
- **Create** `POST /api/habits` takes `periodWeeks?` (weekly only, 1 to 4) and `reminderDay?`. An every-few-weeks habit counts its periods from the Monday of the week it is created in (the user's timezone).
- **Change** `PATCH /api/habits/{id}` takes `periodWeeks?`, `reminderDay?` and `clearReminderDay?` (bool). A body with only these is a schedule change too. Rules:
  - `periodWeeks` missing keeps it while the habit stays weekly; switching to weekly from another frequency without it is every week.
  - Becoming every-few-weeks, or changing the number of weeks, restarts the periods on the Monday of the user's local today; anything else keeps the anchor. Leaving every-few-weeks clears it.
  - The stored weekly target follows the schedule: every-few-weeks and monthly store none (a stored 3 is dropped, never a 400); back to every week without `weeklyTarget` is 3.
  - `reminderDay` missing keeps it while the frequency stays (weekly to weekly, any `periodWeeks`, or monthly to monthly); any other frequency change clears it. `clearReminderDay: true` clears it, and so does `clearReminder: true`.
  - An older client's PATCH (only `name`, only `timesPerDay`, and so on) keeps `periodWeeks`, the anchor and `reminderDay`.
- **Validation** (400 `validation`, on create and change, against the schedule the request leads to): `frequency` not one of `daily`, `weekly`, `weekdays`, `monthly` ("Must be daily, weekly, weekdays or monthly."); `periodWeeks` for a habit that isn't weekly ("Only for weekly habits.") or outside 1 to 4 ("Must be between 1 and 4."); `weeklyTarget` for a monthly habit ("Only for weekly habits.") or an every-few-weeks one ("Only for weekly habits due every week."); `reminderDay` for a habit that isn't weekly or monthly ("Only for weekly and monthly habits."), outside 1 to 7 (weekly) or 1 to 31 (monthly) ("Must be between 1 and N."), or with `clearReminderDay` or `clearReminder` ("Can't be combined with ..."); `timesPerDay` other than 1 for weekly and monthly habits ("Always 1 for weekly and monthly habits.").
- **Reminders (server, Core `IsReminderDay`).** A reminder (regular or second) of a period habit is sent only on a reminder day, while the period isn't done, and not on a day that is checked in, skipped, paused or a low day:
  - every week: on `reminderDay`'s weekday, or every day without one (as before);
  - every few weeks: on `reminderDay`'s weekday, Monday without one, in each week of the period, so an unmet block gets one more reminder in its next week;
  - monthly: on day `reminderDay` of the month, the 1st without one; a day past the month's end (31 in February) is the month's last day.
  The next reminder time still advances day by day. Routine reminders list a period habit only on its reminder day and while its period isn't done, and such a member counts as settled otherwise.
- **Missed-day reflection (Discord).** A period habit is never listed as an open day. Like a weekly habit, it gets the gentle catch-up line when its period has one or two days left, isn't done and wasn't checked in yesterday.
- **Weekly summary** (`GET /api/stats/weekly`, the Discord recap and the widget cheer): an every-few-weeks or monthly habit is never short: its `possible` is its `done` in the 7 days.
- **Widget** (`GET /api/widget/today`): a period habit is listed until its period is done, then again from the next period's first day.
- **Data document v3 (format version unchanged).** `habits[].periodWeeks`, `periodAnchor` (`yyyy-MM-dd`) and `reminderDay`, after `pillSlotText`, written only when set, so a file without such habits is byte for byte what v1.43 wrote. CSV `period_weeks`, `period_anchor`, `reminder_day` after `pill_slot_text_ct` (empty when unset). Import and merge read them optionally and check them like a create (400 at `habits[i].periodWeeks` or `.reminderDay`); an anchor that isn't a Monday, or a missing one, becomes the Monday of the habit's start week. An app or server from before v1.44 refuses a file that carries them.
- **Rollback.** A server from before v1.44 can't write `FrequencyType` 3 (its wire converter refuses unnamed values, `FrequencyRollbackTests`), so every habit list of a user with a monthly habit would fail. Before rolling back: back up the three columns and the frequency of the affected habits, then turn monthly and every-few-weeks habits into weekly ones with target 1 (`UPDATE "Habits" SET "FrequencyType" = 1, "WeeklyTarget" = 1 WHERE "FrequencyType" = 3 OR "PeriodWeeks" IS NOT NULL`). Take the backup in the same transaction as that UPDATE: `BEGIN; CREATE TABLE "HabitPeriodsBackup" AS SELECT "Id", "FrequencyType", "WeeklyTarget", "PeriodWeeks", "PeriodAnchor", "ReminderDay" FROM "Habits" WHERE "FrequencyType" = 3 OR "PeriodWeeks" IS NOT NULL; UPDATE "Habits" SET "FrequencyType" = 1, "WeeklyTarget" = 1 WHERE "FrequencyType" = 3 OR "PeriodWeeks" IS NOT NULL; COMMIT;`. The backup keeps all three columns, so it still holds them if `AddHabitPeriods` is also rolled back with Down. On roll-forward, once the v1.44 server has migrated up again, restore and drop it: `BEGIN; UPDATE "Habits" AS h SET "FrequencyType" = b."FrequencyType", "WeeklyTarget" = b."WeeklyTarget", "PeriodWeeks" = b."PeriodWeeks", "PeriodAnchor" = b."PeriodAnchor", "ReminderDay" = b."ReminderDay" FROM "HabitPeriodsBackup" AS b WHERE h."Id" = b."Id"; DROP TABLE "HabitPeriodsBackup"; COMMIT;`. Habits deleted in between are simply not restored, and a frequency or target changed on the old server in between is overwritten by the backup. `NextReminderUtc` values keep their dates through the rollback; the old server then reminds these habits by its every-week rules.
- **Unchanged.** Consent text and consent version; templates; let-go habits.

## Started on v1.45

A habit counts from its `startDate`: every day from it up to the user's local today can be checked in (a let-go habit: a slip or made-it day noted), skipped, noted and read in History; earlier days stay `beforestart`. Without a chosen day that is the day the habit was created, as before. A let-go habit's `daysFree` and `longestStretch` count its free days from it (`LetGoRules.StatsOn`), so a habit quit three months before it was made shows about 90 days without right away; the web form labels the field "Letting go since". Streaks, stats and every other rule are unchanged: the date alone never makes or breaks a streak. Plan: Lookout ticket 42.

- **Storage.** Migration `AddHabitStartedOn` adds `Habits.StartedOn` (`date`, nullable), null for every existing habit (no backfill): null means the creation day. A chosen day equal to the creation day is stored as null on create and change (an import and a restored backup keep a day as the file gives it). Core `HabitRules.StartDate` is the one reader; it is `StartedOn` or else the creation day in the user's timezone, and every rule that asked for a habit's start already used it.
- **Create** `POST /api/habits` takes `startDate?`, either kind; missing means today.
- **Change** `PATCH /api/habits/{id}` takes `startDate?`; missing keeps it, and a body with only other fields is unchanged. A day equal to the habit's current `startDate` changes nothing. The habit's row is locked while it is set. An every-few-weeks habit keeps its period anchor, which is set from the start week on create.
- **Validation** (400 `validation`, key `startDate`): not a date ("Must be a date as yyyy-MM-dd."); after the user's local today ("Can't be after today."); before 2020-01-01 ("Can't be before 2020-01-01."); on PATCH only, after the habit's first entry, which is its earliest check-in, slip, made-it day or note, or a low day or day note of the account that no other habit's start covers ("Can't be after the first entry on {yyyy-MM-dd}."). Moving the day earlier is never refused, and the entry checks run only when the day moves later than the current one. A start later than the creation day is allowed (the habit begins counting from then); a low day or day note left before every habit's start by deleting the habit that covered it still stops a move later, naming that day.
- **Earliest start.** `PUT /api/low-days/{date}` and `PUT /api/day-notes/{date}` (`before_habit_start`) compare against the earliest `startDate` of all the user's habits, not their oldest habit's.
- **Data document v3 (format version unchanged).** `habits[].startedOn` (`yyyy-MM-dd`), the last member of a habit record, written only when set, so a file without one is byte for byte what v1.44 wrote. CSV `started_on` after `reminder_day`. Import checks it like a create (400 at `habits[i].startedOn`, key as above) and then every day record against the habit's start; merge reads it optionally. An app or server from before v1.45 ignores or refuses it by its own file rules.
- **Rollback.** A server from before v1.45 ignores `Habits.StartedOn` and counts the habit from its creation day: check-ins and notes from before it stay stored but read as before the start (and a habit whose chosen day is later than its creation day takes check-ins on the days between, which read as before the start again after the roll-forward), and an export of such an account fails to import (day records before the habit's start). Nothing to restore: the column stays and is read again after the next roll-forward. Dropping it (Down) loses the chosen days, so back them up first in the same transaction as the Down: `CREATE TABLE "HabitStartedOnBackup" AS SELECT "Id", "StartedOn" FROM "Habits" WHERE "StartedOn" IS NOT NULL;`, and after migrating up again restore and drop it: `UPDATE "Habits" AS h SET "StartedOn" = b."StartedOn" FROM "HabitStartedOnBackup" AS b WHERE h."Id" = b."Id"; DROP TABLE "HabitStartedOnBackup";`.
- **Unchanged.** Consent text and consent version; the bot (no control for it; it reads the same start day), reminders, the weekly summary (it already lists a let-go habit only from its start day), templates.

## What helps me in plaintext v1.46

The "What helps me" list follows the journal's form, like day notes: plaintext while Private mode is off or turning off, sealed while it is on. A Moments reflection with Private mode off is appended to that day's plaintext day note through `PUT /api/day-notes/{date}` (`appendReflection`, contract companion-v1); there is no API change for it. Plan: Lookout ticket 37 (persona-37 r2).

- **Storage.** Migration `AddUserHelpsItems` makes `UserHelps.Encrypted` nullable and adds `UserHelps.Items` (`jsonb`, nullable), with a check constraint that exactly one of the two is set. Existing rows keep their ciphertext; nothing is rewritten. `Items` is the list `[{ "id", "text", "practiceId"?, "addedAt" }]` in the client's order.
- **Item rules** (both forms; the server checks the plaintext one): at most 20 items; `id` 1 to 64 characters, unique in the list; `text` trimmed 1 to 80 characters; `practiceId` missing or 1 to 64 characters; `addedAt` a UTC timestamp; no null character anywhere. 400 `validation`, keyed `items`, `items[i].id`, `items[i].text`, `items[i].practiceId` or `items[i].addedAt`.
- **Read.** `GET /api/me/helps` → 200 `{ "encrypted": string | null, "items": [...] | null, "version": int }`, exactly one of `encrypted` and `items` set, or 404 when there is none.
- **Write.** `PUT /api/me/helps` `{ "encrypted"?: string, "items"?: [...], "version": int }` → 200 `{ "version": int }`. Checks in this order: consent (403 `consent_required`), shape (400 `validation`: exactly one of `encrypted` and `items`, keyed `encrypted`, "Send either encrypted or items."; the limits above; `version` as before), then, inside one transaction that holds the journal key row `FOR UPDATE`:
  1. `encrypted` while no key exists or it is turning off → 409 `conflict` ("The private journal is off or turning off."), as before;
  2. `items` while a key exists and isn't turning off → 400 `validation` keyed `items` ("Private mode is on. Reload and try again."); the client re-reads `Me.journal` and seals the list;
  3. a version mismatch → 409 `conflict`, as before.
  A write replaces the stored form: saving `items` drops the ciphertext and the reverse. Accepted race: a plaintext write that commits while another request creates the key (no key row to lock yet) leaves a plaintext list next to the new key; `plaintextLeft` counts it and the client seals it on its next unlock, as after a merge.
- **Counters.** `Me.journal.plaintextLeft` also counts a plaintext list while a journal key exists (1 or 0); `encryptedLeft` counts a sealed list.
- **Switching on.** After creating the key, and on every later unlock while `plaintextLeft > 0`, the client seals a plaintext list (`PUT` with `encrypted` and the version it read; on 409 it re-reads and tries again once).
- **Turn-off and discard.** Inside the user-confirmed finishing step of "Turning it off" (never automatically: a device that only sees `turningOff` never sends `items`), the client decrypts a sealed list and sends it as `items` (one `PUT`), then finishes with `DELETE /api/me/journal-key`. While turning off, the list is not loaded or edited. `DELETE /api/me/journal-key` no longer deletes the list: without `discardEncrypted` it is 409 `conflict` while the list is sealed ("Some journal entries, moods, pill box texts or your “What helps me” list are still encrypted. ..."); with it, a sealed list is deleted and a plaintext one stays. Consent withdrawal, account deletion and `DELETE /api/me/helps` delete the list in either form, as before.
- **Data document v3 (format version unchanged).** `helps` is `{ "encrypted": string | null, "items": [...] }` with `items` written only when set, so a file with a sealed list is byte for byte what v1.45 wrote and a plaintext one has `"encrypted": null`. CSV: the `helps` row gains `items` after `encrypted`, one JSON array cell (empty when sealed). The Discord export still leaves `helps` out.
- **Import and merge.** Import now takes a plaintext list from the file when the account holds none (a retried import stores nothing twice), so a backup restores it; a list the account already holds stays and the file's is ignored. It imports only while the account has no key or it is turning off (else 400 at `helps.items`, "Private mode is on. Save this list after the upload."). A client that imports a list while Private mode is on leaves `helps` out of the upload and saves the list sealed through `PUT /api/me/helps` afterwards; the web app's only import, the no-account upgrade, carries no list (no-account mode has none). A sealed list in a file is never taken (as before): the server can't tell which key sealed it, and one sealed under another key would be unreadable and block a later turn-off. The item rules apply (400 at `helps.items[i]...`). Merge moves a list in either form when the target has none, as before; a plaintext list next to a key is sealed by the client on its next unlock (`plaintextLeft`).
- **Rollback.** A server from before v1.46 (beta.6.1) maps `Encrypted` as required, so loading a plaintext list (`GET /api/me/helps`, the export) fails there with 500 for that user, its turn-off deletes the list, and a v1.46 export holding a plaintext list (`"encrypted": null`, `items`) fails to import there. Before rolling back, back up and delete the plaintext lists in one transaction: `BEGIN; CREATE TABLE "UserHelpsItemsBackup" AS SELECT "UserId", "Items", "Version", "UpdatedAt" FROM "UserHelps" WHERE "Items" IS NOT NULL; DELETE FROM "UserHelps" WHERE "Items" IS NOT NULL; COMMIT;`. Down does the same delete (so `Encrypted` can be required again) and loses them without the backup. On roll-forward, restore the rows the account hasn't replaced meanwhile and drop the backup: `BEGIN; INSERT INTO "UserHelps" ("UserId", "Encrypted", "Items", "Version", "UpdatedAt") SELECT b."UserId", NULL, b."Items", b."Version", b."UpdatedAt" FROM "UserHelpsItemsBackup" AS b JOIN "AspNetUsers" AS u ON u."Id" = b."UserId" WHERE u."ConsentWithdrawnAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "UserHelps" AS h WHERE h."UserId" = b."UserId"); DROP TABLE "UserHelpsItemsBackup"; COMMIT;`. Note when the backup was taken and, after the restore, replay the deletions since then (`DeletionReplayCli`), so a withdrawal followed by a new consent in between doesn't bring a deleted list back.
- **Policy.** Privacy policy sections 2, 3.1, 3.3, 3.4, 3.12, 7 and 9 and the English summary say both are stored as plaintext while the private journal is off. No new consent: the consent text already names day notes and "What helps me", and the consent version is unchanged. The new Stand shows the existing one-time "We updated the privacy policy" notice (per device, see legal README question 42).
- **Unchanged.** Consent text and consent version; `DELETE /api/me/helps`; the bot never reads the list; local (no-account) mode has no "What helps me" list.

## Device link v1.49

A device where Private mode is locked can get the journal key from an unlocked device of the same account by QR code, instead of typing the passphrase or recovery code (issue #112). The new device D shows the QR code; the unlocked device P scans it with its camera. The server relays opaque values only and never sees the journal key. The QR code commits to D's public key, and D reveals the key only after P's offer is fixed, so even a server that saw the QR code can't choose a key that gives both screens the same check code. Devices without a camera keep unlocking with the passphrase or recovery code.

- **Endpoints** (signed in, own user only; another user's link, a missing one and an expired one all answer 404 `not_found`):
  - `POST /api/me/journal-link` `{}` → 200 `{ "id", "expiresAt" }`. `id` is 16 random bytes as base64url without padding; a link lives 5 minutes. One live link per user: a new one replaces the older. 404 while the private journal is off or turning off.
  - `GET /api/me/journal-link/{id}` → 200 `{ "expiresAt", "offer": { "publicKey" } | null, "reveal": { "publicKey" } | null, "key": { "iv", "ct" } | null }`. `offer` is P's public key, `reveal` D's. `key` is returned only to the sign-in session that created the link and to the one that sent it (so a sender whose answer got lost can see that its key arrived).
  - `POST /api/me/journal-link/{id}/offer` `{ "publicKey" }` → 200 with the link as `GET` returns it to that session. `publicKey` is base64 of a 65-byte uncompressed P-256 point (400 `validation`). 409 `conflict` when the link already has an offer or the creating session offers to its own link.
  - `POST /api/me/journal-link/{id}/reveal` `{ "publicKey" }` → 200 as above, same validation. 409 `conflict` before an offer, when already revealed, or from any session but the creating one.
  - `POST /api/me/journal-link/{id}/key` `{ "iv", "ct" }` → 200 as above. `iv` 12 and `ct` 48 bytes, base64 (400 `validation`). 409 `conflict` before the reveal, from any session but the offering one, or when a key was already sent.
  - `DELETE /api/me/journal-link/{id}` (no body) → 204, from either session.
- **Storage.** In memory only, never in the database; a restart drops live links. Turning the private journal off and deleting the key drop the user's link. No rate limit: one link per user and 128-bit ids bound the state.
- **Protocol v1 (client).** D makes an ECDH P-256 key pair and shows `ember-link:1:<id>:<c>` with `c` = SHA-256 of `D_pub` (the 65-byte raw public key), base64url without padding. P parses it strictly, makes its own ECDH P-256 key pair and sends `offer`. When D sees the offer it sends `D_pub` as `reveal`; P accepts it only when its SHA-256 equals `c`. Both derive from `shared = ECDH` with `salt = id || D_pub || P_pub` (raw bytes): the check code `HKDF-SHA256(shared, salt, "ember-journal-link-code-v1")`, 4 bytes as a big-endian integer mod 1,000,000, shown as 6 digits; and the transfer key `K = HKDF-SHA256(shared, salt, "ember-journal-link-key-v1")` (AES-GCM-256). Only after its user confirms that both screens show the same code does P seal the 32 raw journal key bytes under `K` with a fresh 12-byte IV and AAD `ember-journal-link:v1:<keyId>` (`keyId` = the `recovery.salt` of P's own key) and send `key`. Only after its own user confirms does D read `key` from a fresh `GET`, open it with the AAD of the server's current `recovery.salt`, import it and keep it like an unlock ("remember on this device" as usual), then delete the link. A different code on either side deletes the link; nothing is sent or kept. A 404 at any step means expired or cancelled and never unlocks.
- **Raw key in memory.** To send the key, a device holds its raw bytes in memory while it is unlocked (never in web storage; the native app reads them from secure storage when it remembers the key). Lock, sign-out, session end, a turn-off and a replaced key wipe them. A web device that restored a remembered key after a reload has no raw bytes and asks for the passphrase or recovery code once before it can send.
- **Android.** The app declares the `CAMERA` permission (camera not required) and asks for it only when scanning.
- **Unchanged.** Key wraps, entry encryption, `GET`/`PUT /api/me/journal-key`, unlocking with the passphrase or recovery code.

## Yesterday on Today v1.50

A habit someone gets to after midnight belongs to the day before, which stays open (`HabitRules.OpenDays`).

- `Habit` gains `yesterday`, after `reminderDay`: the same day object as `today`, for the user's local yesterday, on every response that returns a habit. Null for let-go habits. A day before the habit's start is `beforestart`.
- Writes are unchanged: `PUT /api/habits/{id}/days/{date}` with yesterday's date, whose answer carries the new `yesterday`. Offline edits for that date update it like `today`.
- The web app lists a daily or weekdays habit under "Still open from yesterday" on Today while that day is `pending` or `partial` and not skipped. Weekly and monthly habits have no due day and are never listed. Hiding the list is kept on the device, for that day only.
- No-account mode returns the same field. A client that finds it missing (an older server or cache) shows no list.

## Day end v1.51

Someone who goes to bed in the morning checks in the evening routine after midnight. With "My day ends at" set to 10:00, Ember counts everything before 10:00 as the day before (issue #184).

- **The rule.** The user's day is the date on the wall clock in the account's timezone, minus one while the clock shows an hour before `dayEndHour`. It compares the wall clock and never subtracts hours from an instant, so clock changes need no special case. The user's day `X` starts at `dayEndHour`:00 on `X`: at the first valid time after it when the clock skips that hour, at its first occurrence when the clock repeats it. Core `TimeZones.LocalDay`, web `web/src/lib/local-date.ts` and Android `DayClock` implement it, each checked against [`fixtures/day-end-v1.json`](fixtures/day-end-v1.json).
- **What follows it.** Every "local day", "local today" and "today" in this contract: `Me.localToday`, `today` and `yesterday` of a habit, the `in_future` limits, History, streaks, low days, notes, stats, the widget's day, a reminder's day and the bot.
- **What stays on the calendar date.** `createdAt` and the start day derived from it, deletion dates, the import's "not after today" check, export file names, and reminder times themselves, which stay wall-clock times.
- **Setting.** `Me.dayEndHour` (int). `PATCH /api/me` `{ dayEndHour }`, 0 to 12, else 400 `validation` ("Must be between 0 and 12."); missing or null keeps it, 0 is midnight. It takes effect at once and reschedules the account's reminders like a timezone change; like one, a change on the day itself can repeat or skip that day's missed-day message or weekly summary, and skip the phone's weekly cheer. No stored day ever moves: after a change that turns today back by a day, entries already on the later date stay stored and count again when that day starts.
- **A new habit** made before the day ends starts on the day still running, stored as its `startDate` because it differs from the creation date.
- **Reminders.** A reminder time before `dayEndHour` belongs to the day before: a Monday habit's 02:00 reminder comes on Tuesday at 02:00 and is skipped when Monday is done. A second reminder and a snooze never cross the day's end. A reminder expires on the next date at 10:00 or at `dayEndHour`, whichever is later, and the missed-day message comes at that hour. The weekly summary and the phone's weekly cheer come on Sunday at 9:00 or at `dayEndHour`, whichever is later.
- **Fireside.** A day's warmth limit and `askingUntil` run to the caller's own day end; an ask already on keeps its end when the hour changes. `checkedInToday` follows the friend's own day. No answer names a friend's hour, but the moment their flame or ask ends can show it.
- **Widget.** `GET /api/widget/today` and `GET /api/widget/weekly` add `dayEndHour`, so a phone knows when its stored day is over. `POST /api/widget/check-in` still takes only the user's today.
- **Data document v3 (format version unchanged).** `settings.dayEndHour`, after `timezone`, written only when it isn't 0, so other accounts' JSON files are byte for byte what v1.50 wrote; missing reads as 0. CSV `day_end_hour` after `timezone`, for every account. Import checks it like `PATCH` (400 at `settings.dayEndHour`) and applies it with the other settings; a merge keeps the signed-in account's. A server or app from before v1.51 refuses a file that names it.
- **Storage.** Migration `AddDayEndHour` adds `AspNetUsers.DayEndHour` (`integer`, `NOT NULL DEFAULT 0`), so an older server can still insert accounts.
- **Older clients.** An app from before v1.51 ignores the hour: its widget and its phone reminders change day at midnight, and a widget tap between midnight and `dayEndHour` names the next day, is refused and waits on the phone. A client that finds `dayEndHour` missing (an older server or cache) reads 0.
- **Rollback.** A server from before v1.51 ignores the column: days end at midnight again and every entry keeps its date. An app that has the hour set without an account can't move its data into an account meanwhile (the older import refuses `settings.dayEndHour`); it keeps the data and can after the roll-forward. If the minimum app or web version was raised with this release, lower it first. Nothing to restore: the column is read again after the roll-forward. Dropping it (Down) loses the hours and breaks a v1.51 server still running, so stop that first and back them up in the same transaction as the Down: `CREATE TABLE "DayEndHourBackup" AS SELECT "Id", "DayEndHour" FROM "AspNetUsers" WHERE "DayEndHour" <> 0;`, and after migrating up again restore and drop it: `BEGIN; UPDATE "AspNetUsers" AS u SET "DayEndHour" = b."DayEndHour" FROM "DayEndHourBackup" AS b WHERE b."Id" = u."Id" AND u."DayEndHour" = 0; DROP TABLE "DayEndHourBackup"; COMMIT;`, which keeps an hour chosen since.
- **Unchanged.** Consent text and consent version; the bot has no control for the setting.

# Ember: technical notes

Everything about the Discord commands, running your own instance and working on the code. For what Ember is and how to get it, see the [README](README.md).

## Discord commands

There are 15 commands. Most answer with a card of buttons and menus that only you can see. Three take an option: `/done`, `/export` and `/settings`.

### Habits

| Command | What it does |
|---|---|
| `/today` | See the habits that are for today, by the same rules and in the same order as the app, and check them off with one tap each. Also undo, low day, let-go habits and "I need a moment" |
| `/done habit:` | Check off a habit by its name; suggestions are the habits still open today |
| `/habit add` | Start a habit in a form: type a name or pick a ready-made one |
| `/habit manage` | Change one habit: skip today, rename it, set how often it's due (daily, 1 to 6 times a week, every 2 weeks, once a month, specific weekdays, up to 10 times a day), set or remove its reminder, pause it (today only, 3 days or 1 week, or resume it early) or delete it. A let-go habit has "Made it today" and "I slipped" here |
| `/habit progress` | See all habits with their stats, and the last 14 days of one of them: fill in or fix any day, and mark low days |
| `/habit share` | Post a public card of one habit in the current channel |

### Settings

| Command | What it does |
|---|---|
| `/settings [timezone:]` | Timezone, reminders on Discord, second reminder (15 minutes, 30 minutes, 1 hour or 2 hours after the first, or off), weekly summary, streaks, flex days (0 to 3 a week) and language. With `timezone:` it also sets the timezone; start typing your city or region |

> Set your timezone before adding reminders so they arrive at the right local time. The bot asks for it before the first one.

### Fireside

| Command | What it does |
|---|---|
| `/fireside` | Send warmth to a friend, get a code for a friend or enter one. Turn Fireside on and choose your name in the app or on the web |

### Privacy and your data

| Command | What it does |
|---|---|
| `/export [format: csv\|json]` | Get your settings, habits, check-ins, low days and routines as CSV (default) or JSON in your DMs. Day notes, moods and account details are never sent through Discord; the full export is in the web app's Settings |
| `/privacy withdraw` | Withdraw your consent, after you confirm with a button: Ember saves nothing new, reminders stop, and after 30 days it deletes your data |
| `/privacy delete` | Permanently delete everything Ember stores about you, after you confirm with a button. An account with a password or two-step sign-in is deleted in the web app's Settings instead, and the bot links there |

### Other

| Command | What it does |
|---|---|
| `/help` | See all commands in one place |
| `/moment` | Breathe along with a slow circle, go through 5-4-3-2-1 or find a crisis line for your country, in a message only you can see. Works without an account; Ember stores nothing from it |
| `/link` | Open the web app (Sign in with Discord uses the same account), or link Discord to an email account and optionally move your habits there |
| `/feedback` | Tell the Ember team what would make Ember better: a title, a description and up to 5 pictures (JPEG, PNG or WebP, 10 MB together), with your Ember account or anonymously (up to 5 per hour) |

<details>
<summary>How days, reminders and consent work</summary>

- **After an update.** Buttons in direct messages Ember sent earlier keep working. A button on another older message can say that it is from an older version of Ember, and points to `/help`.
- **Backfill.** `/habit progress` shows the last 14 days of a habit as buttons. Each tap moves a day on: not logged, then one more check-in per tap until the day is done, then not done, then not logged again. Days before the habit started are greyed out. The web app's History goes back month by month to the habit's start.
- **Open days.** Today and yesterday stay open. An open day that isn't logged yet doesn't count against a streak. It only becomes a gap once it closes.
- **Low days.** Pick a day in the menu under those buttons, or tap **It was a low day** in the "Log yesterday" DM. A low day covers all your habits. It doesn't break or extend a streak, and it counts as kept in the 7 and 30 day views. Pick it again to remove it.
- **Reminder buttons** stop working at 10:00 the next morning, or once that day is logged anywhere (Discord or the web), whichever comes first. A routine's reminder also stops once every habit in it that's due that day is done; habits on a rest day, paused or on a low day don't hold it open. Then the message says `✅ Logged.` or `This reminder has closed.` You can still fill in the day with `/habit progress` or on the web.
- **Second reminder.** Switched on in `/settings`, it is one more nudge after a reminder if the day is still open and the habit isn't done. It replaces the first message, and there is never a third. **Skip for today** and **Snooze 1h** cancel a pending nudge.
- **Where reminders go.** Every reminder goes to each place you switched on in Settings under "Where Ember reminds you": Discord DMs (Ember asks once before it DMs you), each browser and each phone running the app. Each habit and routine can skip some of them under "Remind me on". Logging anywhere clears the browser notification too.
- **Snooze.** **Snooze 1h** moves that reminder one hour later. It only works if the snoozed reminder still falls on the same local day, and within 24 hours of the original.
- **Done outside Discord.** A web push reminder for a single habit has a **Done** button that logs the day without opening Ember. The notification doesn't name the habit. The Android app's single habit reminders have **Done** too, even when habit names are hidden. Names are off by default.
- **Reminders that fail.** A send that fails for a temporary reason (a timeout, a network error, or Discord answering 5xx or 429) is tried up to two more times, 5 minutes apart. If 3 DMs in a row can't be delivered, your reminders pause. Ember tells you the next time you use it, with a **Try again** button. Reminders more than 2 hours late, for example after downtime, are skipped.
- **Consent.** Habit names, check-ins, low days, day notes and moods can reveal things about your health, so Ember asks for your consent before it stores them. It asks again when the consent text changes. If you choose **No thanks**, the Discord prompt waits 30 days before it asks again. You can withdraw any time with `/privacy withdraw`.
- **Unconfirmed accounts.** A web signup whose email is never confirmed is deleted after 7 days, unless it has a linked login or any data.

</details>

## Self-hosting

You can run your own instance from this source code. Ember has two containers:

- `ember`, the Discord bot (`docker/bot.Dockerfile`).
- `api`, the HTTP API (`docker/api.Dockerfile`). It also serves the built web app. Only the web app and the Android app need it.

You need:

- Docker with Compose.
- A Discord application with a bot user. For sign-in with Discord, add this OAuth2 redirect URI: `<WEB_ORIGIN>/api/auth/discord/callback`.
- A PostgreSQL server that the containers reach as host `postgres` on an existing external Docker network called `homeserver-net`. The database is `emberdb`.

Steps:

1. Create a `.env` file next to `docker-compose.yml`. Git ignores it. Fill in the variables below.
2. Start the bot: `docker compose up -d --build`. On startup the bot applies pending database migrations and registers its slash commands.
3. Optional. Start the API and the web app: `docker compose --profile api up -d --build`. The API doesn't apply migrations, so start the bot once on a new database before the API.
4. Check the API: `docker compose ps` shows its health status. The health check calls the API's `/health` endpoint, which also checks the database.

Back up the database before you deploy a build with a new migration.

| Variable | Purpose |
|---|---|
| `BOT_TOKEN` | Discord bot token. Required by `ember`. |
| `DB_USER`, `DB_PASSWORD` | PostgreSQL login for `emberdb`. |
| `DEV_GUILD_ID` | Optional. Registers the slash commands on this server right away. Ember also registers them globally. |
| `PRIVACY_POLICY_URL` | Optional. Privacy policy link shown in the consent prompt and in `/help`. If it ends in `/legal/privacy`, `/help` also links the imprint at `/legal/imprint` on the same site. |
| `WEB_ORIGIN` | Public `https://` address of the web app, for example `https://example.com`. Required by `api`. The bot uses it for links, and `api` uses it for links in emails and for CORS. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional. Web push keys and a contact address. Set all three or none. Without them, no web push reminders are sent. The API serves the public key to the web app. |
| `API_KNOWN_PROXY`, `API_KNOWN_NETWORK` | `api` only. Set at least one. The reverse proxy address, or the network it sits in (CIDR), whose forwarded client IP the API trusts. See below. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | `api` only. Mail server for account emails. `SMTP_HOST` and `SMTP_FROM` are required. The port defaults to 587. |
| `SMTP_REPLY_TO` | `api` only, optional. `Reply-To` address for account emails. Without it, replies go to `SMTP_FROM`. |
| `FEEDBACK_DELETE_SENT_COPIES` | `api` and `lookout-sender`, optional. `true` deletes Ember's copy of an anonymous report, and of every report's pictures, as soon as Lookout confirmed it. Off by default. Turn it on only while Lookout's store is backed up and the deleted refs are recorded. |
| `FEEDBACK_RETENTION_ENABLED` | `api` only, optional. `false` holds back the daily deletion of feedback Ember no longer keeps; the API logs a warning at startup. On by default. |
| `EMBER_DELETION_LEDGER_FILE` | `ember` and `api`, optional. The deletion ledger inside the containers, `/ledger/deletions.jsonl` on production. Without it Ember keeps no ledger. See "Restoring a backup" below. |
| `EMBER_DELETION_LEDGER_DIR` | Optional. Host directory mounted at `/ledger` in `ember` and `api`. Defaults to `./deletion-ledger`. Set it together with `EMBER_DELETION_LEDGER_FILE`: otherwise Docker creates the default directory owned by root and every ledger write fails. |
| `LOOKOUT_INGEST_URL` | `lookout-sender` only, optional. Lookout's ingest address as an IP literal, `http://172.31.250.18:8081` on the homeserver. Set it only on production; without it the sender sends nothing. |
| `LOOKOUT_DB_USER`, `LOOKOUT_DB_PASSWORD` | `lookout-sender` only, optional. Its own PostgreSQL login for `emberdb`, `ember_lookout` on production. Set both. Without them the sender uses `DB_USER` and `DB_PASSWORD`. |
| `LOOKOUT_DELETED_REFS_FILE` | `lookout-sender` only, optional. The deleted refs inside the container, `/deleted-refs/refs.jsonl` on production. Without it no ref is recorded, and the deletions can't be repeated in a restored Lookout store. Never unset it once it is on; if a sender ever ran without it, delete the file before the next start, so it says from when it is complete. See "Restoring Lookout's store" below. |
| `LOOKOUT_DELETED_REFS_DIR` | Optional. Host directory mounted at `/deleted-refs` in `lookout-sender`. Defaults to `./lookout-deleted-refs`. Set it together with `LOOKOUT_DELETED_REFS_FILE` to a directory owned by uid 1000 with mode 700, outside Lookout's own folder and never under `~/backups`. |
| `ANDROID_MIN_VERSION` | `api` only, optional. The lowest Android app version (`versionName`, for example `beta-0.11.1`, `0.11.0` or `0.11.0-beta.2`) the API still answers. Older apps show a "Please update Ember" screen and keep everything on the phone. Unset, no app is asked to update. A value that isn't a version stops the API from starting. |
| `WEB_MIN_VERSION` | `api` only, optional. The lowest web build (the newest version in `web/public/release-notes.json`, for example `beta-0.11.1` or `0.10.0-beta.6`) the API still answers. A browser whose service worker still runs an older build shows "A new version of Ember is ready" with a reload button, and keeps its queued edits. Raise it with a release that breaks older bundles. Unset, no web build is asked to reload. A value that isn't a version stops the API from starting. |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | `api` only. Discord OAuth application for signing in with Discord and linking it, on the web and in the Android app. |
| `VITE_PUBLIC_ORIGIN` | Optional build argument for the `api` image. Your public origin, for example `https://example.com`. It adds a canonical link and a sitemap to the web build. |

**Client IP behind a tunnel.** Rate limits are keyed on the client IP. The API only reads it from `X-Forwarded-For` when the request comes from a trusted proxy. From anywhere else it ignores the header, and then every visitor shares one limit. If cloudflared runs as a container on `homeserver-net`, Docker assigns its address and may change it on restart, so trust the network rather than one address: get the subnet with `docker network inspect homeserver-net --format '{{(index .IPAM.Config 0).Subnet}}'` and set it as `API_KNOWN_NETWORK` (for example `172.18.0.0/16`). Every container on that network can then claim any client IP, so only do this if you trust all of them. Otherwise give cloudflared a fixed `ipv4_address` and set that as `API_KNOWN_PROXY`. Keep the API port bound to `127.0.0.1` (the compose file does this) so the tunnel is the only way in from outside. To check the setup, send a burst of login attempts from one connection, then make sure a second connection still gets through.

**Deploying (maintainer).** Copy `deploy.ps1.example` to `deploy.ps1` (gitignored), fill in your server details and the path to the homeserver-deploy tool (a separate, private repository), then run `.\deploy.ps1`. Its usage line is `.\deploy.ps1 [-DryRun] [-SkipTests]`. The example's config runs `dotnet test` on `tests/Ember.Tests` first, unless you pass `-SkipTests`. Set `EMBER_REMOTE_PATH` to deploy to another directory on the server, for example a staging copy.

**Migrations without the bot.** The bot applies database migrations when it starts. An instance without a bot (for example staging) can apply them and exit with `docker compose run --rm ember --migrate-only` (or `dotnet Ember.Bot.dll --migrate-only`); it needs only the connection string.

**Restoring a backup (maintainer).** A restore brings back what users deleted after the backup was taken. Ember keeps a deletion ledger for that: one line per account deletion, health-data deletion and consent withdrawal (including a "No thanks" that withdraws), with only the account id, the kind and the time, kept for 40 days. To restore:

1. Stop Ember: `docker compose --profile api --profile lookout stop`.
2. Restore the dump into `emberdb`.
3. If the backup is older than the deployed build, apply the migrations: `docker compose run --rm ember --migrate-only`.
4. Repeat the deletions since the backup's time, in UTC: `docker compose --profile api run --rm api --replay-deletions 2026-11-19T03:00:00Z`. Accounts are deleted the normal way, so Lookout gets their deletion too, health data is deleted again unless the account is gone, and a consent the backup still has as given is withdrawn again from the original time, so the deletion after 30 days runs on schedule. A consent given again after the withdrawal isn't recorded, so those users are simply asked again. It prints counts only and is safe to run again. It refuses a missing or unreadable ledger, a time without `Z` or an offset, and a backup time more than 40 days ago or before the ledger started (its first line), because then some deletions are missing.
5. Start Ember again.

When unsure of the backup's time, give an earlier one: that only repeats more deletions.

On production the ledger lives on the backup disk, outside the database it repairs. Both containers run as uid 1654, the .NET images' `APP_UID`:

```bash
mkdir -p ~/backups/ember-ledger
setfacl -m u:1654:rwx ~/backups/ember-ledger
```

Then set `EMBER_DELETION_LEDGER_DIR=/home/nico/backups/ember-ledger` and `EMBER_DELETION_LEDGER_FILE=/ledger/deletions.jsonl` in `.env` and recreate the containers (`docker compose --profile api up -d`). A deletion whose ledger line can't be written still happens; the container logs a warning.

**The sender's own login (maintainer).** `ops/sql/ember_lookout.sql` creates or updates the role `ember_lookout`, which reaches only the columns the sender uses: the outbox, the reports and pictures in it without the account they belong to, and the diagnostics uploads. Its header says how to run it with a password from `~/.config/ember-ops/ember_lookout` (mode 600, at least 24 letters and digits). Run it after the migrations and before you set `LOOKOUT_DB_USER=ember_lookout` and `LOOKOUT_DB_PASSWORD` in `.env` and recreate the sender. Run it again after a migration that changes a column the sender uses. The sender refuses to start and logs the missing rights while any is missing, and a test fails while the script and the sender differ.

**Restoring Lookout's store (maintainer).** A copy of Lookout's `lookout.db` brings back feedback of accounts deleted since. The `lookout-sender` therefore records the random ref of every deletion Lookout confirmed, with the time and never with the account id, in `LOOKOUT_DELETED_REFS_FILE`, and keeps it 30 days. Deletions Lookout hasn't confirmed yet still wait in the outbox. Set it up once:

```bash
mkdir -p -m 700 ~/.local/share/ember-lookout-refs
```

Set `LOOKOUT_DELETED_REFS_DIR=/home/nico/.local/share/ember-lookout-refs` and `LOOKOUT_DELETED_REFS_FILE=/deleted-refs/refs.jsonl` in `.env` and recreate the sender (`docker compose --profile lookout up -d lookout-sender`). It creates the file when it starts, which is the time deletions are known from.

Lookout's `docs/restore.md` has the whole procedure. Ember's part is its step 4, with Lookout's hub stopped and from the Ember compose directory:

1. Print every ref, whatever its age, into a file only you can read. The command must exit with 0:

   ```bash
   mkdir -p -m 700 ~/.local/share/lookout-restore && chmod 700 ~/.local/share/lookout-restore
   (umask 077 && docker compose --profile lookout exec -T lookout-sender dotnet Ember.Api.dll --lookout-deleted-refs > ~/.local/share/lookout-restore/ember-refs)
   ```

   If the sender isn't running, use `docker compose --profile lookout run --rm --no-deps -T lookout-sender --lookout-deleted-refs` instead.
2. Stderr gives `Total: <count>` and since when refs are recorded. Never restore a copy older than that time, because deletions before it are unknown, or older than the 14 days Lookout's `docs/restore.md` allows.
3. From Lookout's checkout (`~/lookout`), pass that count, never one counted from the file: `host/lookout-apply-deletions.py ember <copy> <count> < ~/.local/share/lookout-restore/ember-refs`
4. Go on with Lookout's steps. Its last one deletes `~/.local/share/lookout-restore`, so the refs file too.

Leave the sender running or start it after the hub: a deletion still waiting in the outbox then reaches the restored store too. The command fails, printing no ref, when the file isn't configured or can't be read, or when any line of it is malformed. Lookout's store comes back without the tickets sent after the copy, and Ember doesn't send those again.

**Reading feedback (maintainer).** Feedback is read, answered and moved in Lookout. Ember keeps the copy of a signed-in user's report only for their export and the deletion with their account, and no command reads it. Only reports Lookout hasn't confirmed (waiting, parked, or never queued) can be read on the homeserver, from the Ember compose directory:

```bash
# Reports Lookout hasn't confirmed, with their delivery state and picture ids
docker compose exec -T api dotnet Ember.Api.dll --list-feedback
# Save their pictures by report id or picture id to ./feedback/{reportId}/{pictureId}.{ext}
tools/feedback-images.sh ./feedback 42 0193a6f2-...
```

Feedback is never kept past 12 months after the report. Pictures are deleted 30 days after the report once Lookout confirmed it. There is no HTTP endpoint for any of this.

**Sending feedback to Lookout (maintainer).** Every new report, and every account deletion of a user who sent feedback, goes into an outbox in `emberdb`. The `lookout-sender` container (profile `lookout`; enable it with `--profile lookout` or `COMPOSE_PROFILES`) delivers the outbox to Lookout's ingest at `LOOKOUT_INGEST_URL` from the pinned address `172.31.250.20`, with the key from `~/.config/lookout/apps/ember.key`: account deletions first, then reports, each in order. Without that profile and `LOOKOUT_INGEST_URL` nothing is sent. The container runs the `api` service's image, so build or start it together with `--profile api`. Reports Lookout refuses are parked (`ParkedAt`, `ParkedStatus` in `LookoutOutbox`) and logged without content. Anonymous "Send diagnostics" uploads from the Android app wait in their own table `LookoutDiagnostics` and go out after the outbox; one Lookout refuses is dropped, and one still unsent after 30 days is deleted.

## Development

Code layout:

- `src/`: the .NET projects. `Ember.Core` (shared logic and the database model), `Ember.Bot` (the Discord bot) and `Ember.Api` (the HTTP API).
- `web/`: the React web app. `mobile/android`: the Android project. `tests/`: the .NET test projects. `docs/`: API contract and legal status. `design/`: theme and layout notes.

Checks (from the repository root): `scripts/check.sh` runs what CI runs. Each CI job calls it with its own name, so a stage that passes locally ran the same commands: `build-and-test`, `migration-order`, `repo-tools`, `web`, `web-build`, `android` and `e2e`. Without arguments it runs every stage in that order, stops at the first failure and ends with a summary per stage. `scripts/check.sh web e2e` runs only those stages, and arguments after `--` go to Playwright (`scripts/check.sh e2e -- routines.spec.ts`). Outside CI it runs under `nice -n 15` with at most 2 workers and waits while another test run is active on the machine. `build-and-test` and `e2e` need Docker and fail when it is unreachable. The `android` stage finds the SDK through `ANDROID_HOME`, `local.properties` or `~/Android/Sdk`.

.NET (from the repository root):

```bash
dotnet build
dotnet test
```

`Ember.slnx` is the solution, including the ops dashboard projects under `ops/`. The tests that touch a database run on PostgreSQL, like production, and need Docker. Without Docker, a plain `dotnet test` skips them locally (set `CI=true` to force them to run), except the ops tests, which always need Docker; `scripts/check.sh` never skips them.

Web (from `web/`, using Bun 1.4.5):

| Task | Command |
|---|---|
| Install | `bun install --frozen-lockfile` |
| Dev server on port 4200 | `bun --bun run dev` |
| Unit tests | `bun run test` (runs on Node 22) |
| Lint (ESLint, config `eslint.config.js`) | `bun --bun run lint` |
| Quick check while working: API types, typecheck, lint and unit tests (before pushing, run `scripts/check.sh`) | `bun --bun run check` |
| Regenerate the API types (`src/lib/api-schema.gen.ts`) after the API build changed `docs/contracts/openapi.json` | `bun --bun run api:types` |
| Production build (output `dist/ember-web/browser`) | `bun --bun run build` |
| Mobile build (output `dist/ember-mobile/browser`) | `bun --bun run build:mobile` |
| Sync the Android project | `bunx --bun cap sync android` |

The dev server proxies `/api` to an API on port 5081.

Android (from `mobile/android`): run `./gradlew assembleDebug` to build a debug APK (on Windows, `gradlew.bat assembleDebug`). Before that, run the mobile build and the Capacitor sync in `web/` (the two commands in the table above, in that order). Release signing and Play upload steps are in [mobile/STORE.md](mobile/STORE.md).

Android tests and lint (from `mobile/android`, after the same two `web/` steps; Gradle finds the Android SDK through `ANDROID_HOME` or `sdk.dir` in `local.properties`): `./gradlew testBetaDebugUnitTest testPlayDebugUnitTest` runs the JVM unit tests, and `./gradlew lintBetaDebug lintPlayDebug` runs Android lint, which reports only issues missing from `app/lint-baseline.xml`. New tests go in Kotlin under `app/src/test/kotlin` (beta-only ones in `app/src/testBeta`, Play-only ones in `app/src/testPlay`). They run against Android's stub `android.jar` with default return values, use the real `org.json` library, and use `InMemoryContext` for code that reads SharedPreferences. After fixing a baselined lint issue, regenerate the baseline with `./gradlew updateLintBaselineBetaDebug` and keep its paths relative.

The HTTP API is described in [docs/contracts/api-v1.md](docs/contracts/api-v1.md); its request and response shapes are in [docs/contracts/openapi.json](docs/contracts/openapi.json), which every build of `src/Ember.Api` rewrites. CI fails when either generated file is stale.

CI (`.github/workflows/ci.yml`) runs every job on every pull request and on each push to `staging` and `main`; a branch without a pull request runs it by hand (`gh workflow run ci.yml --ref <branch>`). Its last job, `ci-passed`, succeeds only when every other job did. On a push to `staging`, the first job, `already-tested`, skips the long jobs when the merge commit holds exactly the files a successful pull request run tested; a merge of a branch that was behind `staging` runs everything. Every other job sets up its tools and runs `scripts/check.sh <job>`; a new check goes into the script's stage, never into the workflow alone. For .NET it restores, checks for vulnerable packages, builds and runs the tests, the ops suite included. For the web it runs the unit tests and both builds. An Android job runs the JVM unit tests, and an end-to-end job runs the tests below and uploads the Playwright report, traces and test host log when they fail. The `migration-order` job fails when a new migration's id sorts before the newest one on the pull request's base (on a push, the branch before the push).

When `staging` moved on under an open pull request, bring the branch up to date. `gh pr update-branch <pr>` is enough while it merges cleanly and nothing below needs settling; otherwise run `git fetch origin && git merge origin/staging` in your checkout, so `origin/staging` there is current, and settle these files:

- Migrations, when `staging` gained a migration and yours now sorts before it (`migration-order` fails) or `src/Ember.Core/Data/Migrations/EmberDbContextModelSnapshot.cs` conflicts: copy any hand-written code out of your migration (`migrationBuilder.Sql(...)`, edits to `Up` or `Down`), take `staging`'s snapshot (`git checkout origin/staging -- src/Ember.Core/Data/Migrations/EmberDbContextModelSnapshot.cs`), delete your migration's two files and, once the solution builds, create it again: `dotnet ef migrations add <Name> --project src/Ember.Core --startup-project src/Ember.Bot`. Put the hand-written code back, check the generated diff, and update tests that name the old migration id. Don't use `dotnet ef migrations remove`: it removes the newest migration, which may be the other one. With several migrations, fold them into one when they may ship together; if they must stay apart (expand, then contract), recreate them one at a time, each with only its own model changes in place.
- `docs/contracts/api-v1.md`: keep the other change's version entry, give yours the next number and check it still holds next to the other change.
- `docs/contracts/openapi.json` and `web/src/lib/api-schema.gen.ts`: build `src/Ember.Api` and run `bun --bun run api:types` instead of merging them by hand.
- `web/src/lib/guide/guide-fingerprints.json`: stamps of different answers merge on their own. It conflicts when both pull requests changed what one answer describes, or one added or removed the entry next to it. Keep every entry from both sides (for an answer both changed, either stamp) with the commas JSON needs, then re-read that answer against both changes and run `bun run guide:stamp <entry id>` from `web/`; the guide test names any entry still out of date.

### End-to-end tests

Playwright journeys in `web/e2e` run against `tests/Ember.Api.TestHost`: the real API with a throwaway PostgreSQL container (needs Docker), a fake Discord and an in-memory outbox. `scripts/check.sh e2e` does all of the steps below and stops the host afterwards. By hand, the test host serves the built web app on the same origin:

```bash
# from web/
bun --bun run build && bunx playwright install chromium
# from the repository root, and keep it running
dotnet run --project tests/Ember.Api.TestHost -- --urls http://localhost:5081 --webroot web/dist/ember-web/browser
# from web/, in a second shell
E2E_BASE_URL=http://localhost:5081 bunx playwright test                    # desktop and phone
E2E_BASE_URL=http://localhost:5081 bunx playwright test --project=chromium # desktop only
E2E_BASE_URL=http://localhost:5081 bunx playwright test --project=phone    # phone only
```

The `chromium` project (Desktop Chrome) runs every journey. The `phone` project (Pixel 7) runs the ones where the phone layout matters: bottom navigation and back links, Today check-ins and routines. Run Playwright on Node (`bunx playwright`, not `bunx --bun`): under the Bun runtime its request fixture fails on responses that set cookies. Tests run in parallel; `E2E_WORKERS` (default 3) sets how many. CI runs both projects the same way, split over three parallel jobs (`--shard=1/3` to `3/3`).

## Tech stack

| Part | Technology |
|---|---|
| Discord bot | C# on .NET 10, Discord.Net 3.20.2 |
| API | ASP.NET Core on .NET 10, ASP.NET Core Identity, sign-in with Discord (AspNet.Security.OAuth.Discord), MailKit for email |
| Scheduler | Quartz.NET 3.18 (in the bot) |
| Web push | Lib.Net.Http.WebPush 3.3 (in the bot) |
| Database | PostgreSQL through Npgsql and EF Core 10 (the tests use PostgreSQL 17) |
| Web app | React 19, TypeScript 5.9, Vite 8, Tailwind CSS 4, TanStack Query 5, React Router 8, Workbox 7 for the service worker |
| Android app | Capacitor 8 around the web build |
| Package manager and runtime | Bun 1.4.5 |
| Tests | xUnit with Testcontainers for PostgreSQL (.NET); Vitest 5 and Playwright (web) |
| Hosting | Docker Compose, with .NET 10 and Bun images |

## Legal

The privacy policy (Datenschutzerklärung), the terms of use (Nutzungsbedingungen) and the imprint (Impressum) are German texts with English summaries. They live in [`web/public/legal/`](web/public/legal/), and the web app serves them at `/legal/privacy`, `/legal/terms` and `/legal/imprint`. They are drafts written from the code and have not been checked by a lawyer yet. [`docs/legal/`](docs/legal/) tracks their status and the open questions.

# Ember 0.10.0-beta.6 production cutover

Release: `0.10.0-beta.6`, versionCode `13`. Landing note: [docs/architecture/step-3-4-landing.md](../architecture/step-3-4-landing.md).
Previous production release: `main` at `301876e3` (beta.5, versionCode `12`).

Every command runs on the homeserver as `nico`, in Bash. The APK is built there too: it has the Android SDK, JDK 21 and the beta keystore.

Placeholders:
- `<release SHA>`: the commit to deploy. It must be the head of `origin/main` before the deploy (section 6).
- `<hosting repo>`: the hosting project's checkout, `~/Workspace/personal/hosting`.

Owners:
- **Nico**: makes every go call and does the steps that need him (a physical phone, a browser, the production deploy).
- **Agent**: runs a step only after Nico's explicit go for that step.

## Changes from the landing note

The landing note's cutover order does not work on this server. This runbook changes it:

1. Stop `ember`, `api` and `lookout-sender` before the backup. A dump taken first loses every write made before the stop, and a rollback would lose them too.
2. Set the two minimum versions before the deploy. The deploy starts every profile in the server `.env` (`COMPOSE_PROFILES`, checked in section 1), and `api` reads the minimums when it starts.
3. The bot's compose service is named `ember`, not `bot`. Its container is `ember-ember-1`.
4. `lookout-sender` also stops during the window. It is not in the landing note. It is in the `lookout` profile, which the deploy starts when `COMPOSE_PROFILES` names it.
5. The APK is built and uploaded before the window but published inside it, after the backup and before the deploy (2.6). A beta.6 app talks only to a beta.6 server: it sends UUID ids, and nothing checks the server's version. Published early, `latest.json` would offer beta.6 to beta.5 phones while the old server still runs. Inside the window the API is down, so an early updater just waits offline.
6. The deploy's `docker compose up -d --build` starts `ember`, `api` and `lookout-sender` again. Section 8 checks them rather than starting them.
7. `tools/ember-release.sh` does not stop anything. Sections 3 and 4 stop the writers and take the dump by hand, and section 6 checks that they are still stopped before it runs the script.

## 1. Preconditions and go/no-go

Owner: Nico decides, an agent checks.

- [ ] **No automatic production deploy.** The autodeploy timer runs every 2 minutes and deploys a new `origin/main` at once while `~/ember-autodeploy/production.enabled` exists, without the stop, the backup or the minimum versions. Check before the merge:
  ```bash
  test ! -e ~/ember-autodeploy/production.enabled && echo "flag absent"
  ```
  Expected: `flag absent`. If the flag exists, stop here and ask Nico. Do not remove it without his go.
- [ ] **Release SHA.** `<release SHA>` is pushed and is the head of `origin/main`. Before the merge `origin/main` is `301876e3` (beta.5). Merging to `main` is Nico's call.
- [ ] **CI green on `<release SHA>`.** Check:
  ```bash
  gh run list --repo Tzanto01/Ember --commit <release SHA> --json headSha,conclusion,status,workflowName
  ```
  The `CI` run must show `status: completed` and `conclusion: success`.
- [ ] **Web version.** The web bundle reports the newest version in `web/public/release-notes.json` (`X-Ember-Client: web/<version>`), and section 5 sets `WEB_MIN_VERSION` to `0.10.0-beta.6`. If the newest entry were older, every beta.6 browser would get 426. Check:
  ```bash
  git -C ~/ember-autodeploy/src fetch -q origin main && git -C ~/ember-autodeploy/src show <release SHA>:web/public/release-notes.json | jq -r '.[0].version'
  ```
  Expected: `0.10.0-beta.6`.
- [ ] **Guide answers checked.** A reviewer read every in-app guide answer against the diff since `301876e3` and the list of wrong answers is fixed (`AGENTS.md`, "In-app guide").
- [ ] **Restore rehearsal (S7): done.** The owner reports that the S7 test passed on a production copy: migration 2.4 s, identical row counts, all id checks 0. It was not re-run for this runbook. The script is kept for reference: `ops/s7-rehearsal.sh [report path]` from the repo root on the homeserver. It creates and then drops `ember_s7`.
- [ ] **Compose profiles.** The deploy starts the profiles the server `.env` names. Print only that line:
  ```bash
  grep '^COMPOSE_PROFILES=' ~/ember/.env
  ```
  Expected: `COMPOSE_PROFILES=api,lookout`. With `api` only, the deploy does not start `lookout-sender`; section 8 starts it.
- [ ] **APK built and checked.** Sections 2.1 to 2.5 pass. Publishing (2.6) waits for the window.
- [ ] **Ops checkout clean.** `~/ember-ops` has no local changes. It follows `main` from this release on (`ops/README.md`, step 4 of the setup), and section 7 switches it.
  ```bash
  git -C ~/ember-ops status --short
  ```
  Expected: no output.
- [ ] **Go, per step.** Nico has said go for: the merge to `main`, the APK publish, the maintenance stop, the backup, the server `.env` edit, the deploy, the ops update and grants, and the start.

## 2. Publish the beta.6 APK

Owner: Nico, or an agent under his go, builds and signs on the homeserver. The hosting thread publishes. Do not publish from the Ember checkout.

Timing: 2.1 to 2.5 before the window. 2.6 and 2.7 inside it, after section 5 and before section 6. 2.8 after section 8.

CI does not build an APK. `.github/workflows/ci.yml` (`android` job) runs `build:mobile`, `cap sync`, the Android unit tests and lint. It has no `assemble` or `bundle` task.

### 2.1 Save the current manifest for rollback

Read-only. Keeps a copy of beta.5's `latest.json` for section 10.

```bash
mkdir -p ~/ember-cutover && curl -sS https://beta.ember-glow.app/download/latest.json -o ~/ember-cutover/latest-beta5.json && cat ~/ember-cutover/latest-beta5.json
```

Expected: `versionCode` 12, `versionName` `0.10.0-beta.5`.

### 2.2 APK size on the download page

Nothing to set. The download page reads the version and size from the published `latest.json` when it opens (`web/src/lib/downloads.ts`), so one build is enough. Until 2.6 it shows beta.5's values, after 2.6 beta.6's.

### 2.3 Build the web bundle and the APK

Owner: Nico, or an agent under his go, on the homeserver.

The beta key is the one beta.5 was signed with. Android refuses an update signed with another key. The signing properties are passed as `ORG_GRADLE_PROJECT_<name>` variables. They hold paths and the alias, never a password: Gradle reads the password from the file, and it also serves as the key password (`mobile/android/app/build.gradle`). Nobody prints the keystore or the password file.

`web/.env.mobile` (tracked) sets `VITE_API_BASE` and `VITE_WEB_ORIGIN` to the placeholder `https://ember.invalid`. The release build overrides both with `https://beta.ember-glow.app` from the environment, which Vite ranks above `.env` files. The publish script (2.6) refuses an APK whose bundle does not name `https://beta.ember-glow.app`.

Build from a clean clone of `<release SHA>`, never from a working checkout:

```bash
REL=$(mktemp -d ~/ember-apk-build.XXXX)
git clone -q https://github.com/Tzanto01/Ember.git "$REL/src"
git -C "$REL/src" checkout -q <release SHA>

cd "$REL/src/web"
bun install --frozen-lockfile
VITE_API_BASE=https://beta.ember-glow.app VITE_WEB_ORIGIN=https://beta.ember-glow.app nice -n 15 bun --bun run build:mobile
bun run cap:sync

cd "$REL/src/mobile/android"
ANDROID_HOME="$HOME/Android/Sdk" \
ORG_GRADLE_PROJECT_emberUploadStoreFile="$HOME/.config/ember-signing/ember-beta.jks" \
ORG_GRADLE_PROJECT_emberUploadStorePasswordFile="$HOME/.config/ember-signing/password" \
ORG_GRADLE_PROJECT_emberUploadKeyAlias=ember-beta \
nice -n 15 ./gradlew --no-daemon --max-workers=2 assembleBetaRelease -PemberVersionCode=13 -PemberVersionName=0.10.0-beta.6

ls app/build/outputs/apk/beta/release/
mkdir -p ~/ember-apk-staging
cp app/build/outputs/apk/beta/release/app-beta-release.apk ~/ember-apk-staging/ember-beta-0.10.0-beta.6.apk
```

Expected: the web build ends without error, Gradle ends with `BUILD SUCCESSFUL`, and `ls` shows `app-beta-release.apk` (the Android Gradle plugin's default name for module `app`, flavor `beta`, type `release`; if `ls` shows another name, copy that file). A Gradle error "Release signing is not set up" names the missing property.

After 2.4 passes, remove the build folder: `rm -rf "$REL"`.

### 2.4 Check the APK

Owner: Nico or an agent (read-only).

```bash
BT=$(ls -d "$HOME"/Android/Sdk/build-tools/* | sort -V | tail -1)
APK=~/ember-apk-staging/ember-beta-0.10.0-beta.6.apk
"$BT/aapt2" dump badging "$APK" | head -1
for f in "$APK" ~/preview/downloads/ember/ember-beta-0.10.0-beta.5.apk; do
  "$BT/apksigner" verify --print-certs "$f" | grep 'certificate SHA-256 digest'
done
sha256sum "$APK"
stat -c %s "$APK"
```

Expected:
- package `app.ember.habits`, `versionCode='13'`, `versionName='0.10.0-beta.6'`;
- two identical `certificate SHA-256 digest` lines: beta.6 is signed with beta.5's key;
- a SHA-256 and a size to compare in 2.7.

### 2.5 Staging copy

The build in 2.3 already put the APK at `~/ember-apk-staging/ember-beta-0.10.0-beta.6.apk`, outside the publish folder. Nothing to transfer.

Only if the APK was built on another machine: `scp` is blocked on the dev machine, so use the base64 transfer that `homeserver-deploy` uses (`Send-RemoteFile` in `Deploy.ps1`) to that path, then check that `sha256sum` matches on both sides.

### 2.6 Publish

Owner: the hosting thread, on Nico's go. Read `personal/hosting/CLAUDE.md`, section "Reaching this thread", for how to reach it. Run it inside the window, after section 5 and before section 6.

On the homeserver, in `<hosting repo>`:

```bash
tools/publish-ember-apk.sh ~/ember-apk-staging/ember-beta-0.10.0-beta.6.apk
```

Expected output: `published app.ember.habits 0.10.0-beta.6 (13): https://beta.ember-glow.app/download/ember-beta-0.10.0-beta.6.apk, sha256 ..., <bytes> bytes`.

The script refuses the APK when:
- its versionCode is not above the published one (12);
- its bundled assets do not name `https://beta.ember-glow.app`.

It writes `ember-beta-0.10.0-beta.6.apk`, the `ember-beta.apk` alias and `latest.json` into `~/preview/downloads/ember/`. The `ember-downloads` Caddy container serves them through the tunnel.

Side effects, covered by the same go:
- it copies the three files to `tunnel/worker/site/download/`;
- it runs `tools/deploy-ember-fallback.sh`, which runs `bun test` and then deploys the fallback Worker.

### 2.7 Check the public files

Owner: an agent (read-only).

```bash
curl -sS https://beta.ember-glow.app/download/latest.json
T=$(mktemp -d)
curl -sS -o "$T/ember-beta.apk" https://beta.ember-glow.app/download/ember-beta.apk
sha256sum "$T/ember-beta.apk"
stat -c %s "$T/ember-beta.apk"
rm -rf "$T"
```

Expected: `versionCode` 13, `versionName` `0.10.0-beta.6`, and the `sha256` and `size` of the local APK. The downloaded alias has the same SHA-256.

### 2.8 Install on a phone

Owner: Nico (physical).

On a phone that has beta.5 installed, let the app offer the update (or use the update check in Settings). Install beta.6 and open it.

Expected: the install goes over beta.5 with the data kept. The version shows as `0.10.0-beta.6`.

Do this after section 8, when the beta.6 server runs. The beta.5 app learns about beta.6 only from `latest.json`, and from then on its `/api` calls get 426 with the update screen.

## 3. Maintenance stop

Owner: an agent under go, or Nico.

Run in the Ember compose project directory (`~/ember`, project `ember`):

```bash
cd ~/ember
docker compose --profile api --profile lookout stop ember api lookout-sender
docker compose ps
```

Expected: `ember`, `api` and `lookout-sender` are stopped. None is running.

## 4. Backup

Owner: an agent under go, or Nico.

Take the dump after the stop (section 3), so no write is missing from it. The dump excludes the data of `LookoutDiagnostics`, the same as the hosting release scripts do.

```bash
mkdir -p ~/backups/ember-cutover
dump=~/backups/ember-cutover/emberdb-$(date +%Y%m%d-%H%M)-pre-beta6.dump
docker exec homeserver-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc --exclude-table-data="$1" emberdb' sh 'public."LookoutDiagnostics"' > "$dump"
ls -l "$dump"
sha256sum "$dump"
docker exec -i homeserver-postgres pg_restore --list < "$dump" > /dev/null && echo "dump lists OK"
```

Expected: a non-empty file, a SHA-256 to write in the cutover log, and `dump lists OK`. If the `pg_restore --list` line fails although the file is non-empty, list it from inside the container instead:

```bash
docker cp "$dump" homeserver-postgres:/tmp/emberdb-check.dump
docker exec homeserver-postgres pg_restore --list /tmp/emberdb-check.dump > /dev/null && echo "dump lists OK"
docker exec homeserver-postgres rm -f /tmp/emberdb-check.dump
```

Keep the dump in `~/backups/ember-cutover/` until beta.7 ships. Do not keep it in `~/backups/ember/`: the config repo's `backup/server/pg_backup.sh` deletes `emberdb-*.dump` there after 35 days. Whether Proton Drive mirrors the new folder is not verified.

## 5. Minimum versions, before the deploy

Owner: an agent under go, or Nico. The server `.env` is secret. Do not print it. Only the two keys below are touched.

Keep a private copy first (mode 600, outside the repo):

```bash
install -m 600 ~/ember/.env ~/backups/ember-cutover/env-pre-beta6
```

Set both keys. Each one is replaced if present, appended if not:

```bash
cd ~/ember
for key in ANDROID_MIN_VERSION WEB_MIN_VERSION; do
  if grep -q "^$key=" .env; then
    sed -i "s/^$key=.*/$key=0.10.0-beta.6/" .env
  else
    [ -z "$(tail -c1 .env)" ] || printf '\n' >> .env
    printf '%s=0.10.0-beta.6\n' "$key" >> .env
  fi
done
grep -nE '^(ANDROID|WEB)_MIN_VERSION=' .env
```

Expected: exactly two lines, `ANDROID_MIN_VERSION=0.10.0-beta.6` and `WEB_MIN_VERSION=0.10.0-beta.6`.

Why web too: a browser keeps running the beta.5 bundle that its service worker cached until the user accepts the reload. The beta.5 bundle misreads UUIDs. With the minimum, its `/api` calls get 426 and its offline queue keeps the edits. The API reads these values at start, and an invalid version stops it from starting.

## 6. Deploy

Owner: Nico runs it. The hosting README says the auto-mode classifier refuses production deploys from an agent.

### 6.1 Production route (preferred)

First check that the writers are still stopped. The script itself stops nothing, and a writer that came back would write after the dump.

```bash
cd ~/ember
docker compose --profile api --profile lookout ps --status running --services ember api lookout-sender
```

Expected: no output. If a service is listed, repeat section 3 and section 4 before going on.

Then, in `<hosting repo>`:

```bash
cd ~/Workspace/personal/hosting
tools/ember-release.sh <release SHA>
```

What the script does, in order:
1. Checks that `origin/main` is `<release SHA>`.
2. Builds the image `ember-migrate:<short SHA>` from a clean clone.
3. Takes a pre-release dump into `~/backups/ember/` (35-day pruning applies).
4. Runs the migrator with that image: `--migrate-only`, which runs `AppHost.MigrateAsync` with a 15-minute command timeout. This is where `UseUuidIds` runs.
5. Runs `EMBER_DEPLOY_PRODUCTION=1 tools/ember-autodeploy.sh`. That runs the shim (6.2), writes `DEPLOYED_SHA` and syncs the fallback Worker.

Expected last line: `production live on <short SHA>`. The log is `~/ember-autodeploy/logs/production-<short SHA>.log`.

The script and the autodeploy each take one more dump into `~/backups/ember/`. With the writers stopped they match the dump from section 4; the section 4 dump stays the one to restore. The shim runs the bot tests before it ships (`Tests` in `deploy.ps1`), so the window lasts at least as long as those tests.

If the script fails, the writers stay stopped. Do not start them. Give Nico its output and the autodeploy log; he decides between a fix and re-run and section 10.

### 6.2 The shim, for reference

`~/Workspace/personal/Ember/deploy.ps1` is the shim. It runs the shared engine `homeserver-deploy/Deploy.ps1`. It runs the tests first unless `-SkipTests` is given. It ships `git archive HEAD` of the checkout it runs in. So run it only from a clean clone of `<release SHA>`, as the autodeploy script does:

```bash
work=$(mktemp -d)
git clone -q https://github.com/Tzanto01/Ember.git "$work/src"
git -C "$work/src" checkout -q <release SHA>
cp ~/Workspace/personal/Ember/deploy.ps1 "$work/src/deploy.ps1"
mkdir -p "$work/.tmp"
cd "$work/src"
EMBER_REMOTE_PATH="$HOME/ember" TEMP="$work/.tmp" WORKSPACE_ROOT="$HOME/Workspace" DOTNET_hostBuilder__reloadConfigOnChange=false DOTNET_USE_POLLING_FILE_WATCHER=1 pwsh -NoProfile -File ./deploy.ps1 -DryRun
```

Drop `-DryRun` for the real run. The engine's dry run prints each step and changes nothing. The engine uses `$env:TEMP` and `$env:WORKSPACE_ROOT`, so they are set on Linux. Its `docker compose up -d --build` starts every profile in `.env`, including `api` and `lookout-sender`. That is why section 5 comes first.

### 6.3 Confirm the migration ran

Run after the deploy:

```bash
docker exec -i homeserver-postgres psql -U finvarex -d emberdb -tA -f - <<'SQL'
SELECT "MigrationId" FROM "__EFMigrationsHistory" ORDER BY "MigrationId" DESC LIMIT 1;
SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Habits' AND column_name = 'Id';
SQL
```

Expected: `20261130090000_UseUuidIds`, then `uuid`.

The migrator's output is printed by `tools/ember-release.sh` (the container is `--rm`). Logs of the bot are in `docker logs ember-ember-1`. Whether EF logs "Applying migration" at the bot's log level is not verified. The history table is the reliable check.

## 7. Ops update and grants

Owner: an agent under go, or Nico.

The ops checkout `~/ember-ops` follows `main` from this release on (`ops/README.md`). Until now it followed `v2/next`, so switch it once, then check that it is on the release:

```bash
cd ~/ember-ops
git status --short
git fetch https://github.com/Tzanto01/Ember.git main && git switch -C main FETCH_HEAD
git rev-parse HEAD
grep -o LegacyId ops/sql/ember_dashboard.sql | wc -l
```

Expected: `git status` prints nothing, `git rev-parse` prints `<release SHA>`, and the count is at least 2. The checkout's `origin` is the local main checkout, which can lag behind GitHub, so fetch from GitHub. On a later release only `git fetch https://github.com/Tzanto01/Ember.git main && git merge --ff-only FETCH_HEAD` is needed.

Then the grants, then the container from the same code:

```bash
cd ~/ember-ops
DASH_PW="$(cat ~/.config/ember-ops/ember_dashboard)" docker exec -i -e DASH_PW homeserver-postgres psql -U finvarex -d emberdb -f - < ops/sql/ember_dashboard.sql
BUILD_SHA=$(git rev-parse --short HEAD) docker compose -f ops/compose.yml up -d --build
docker inspect --format '{{.State.Health.Status}}' ember-ops
```

Expected: the grant script prints one line and no error. The container health becomes `healthy` after its start period (about 30 seconds; repeat the last line until it does).

Check that the dashboard role cannot read `LegacyId`:

```bash
docker exec -i homeserver-postgres psql -U finvarex -d emberdb -tA -f - <<'SQL'
SELECT has_column_privilege('ember_dashboard', '"Habits"', 'LegacyId', 'SELECT'),
       has_column_privilege('ember_dashboard', '"Routines"', 'LegacyId', 'SELECT');
SQL
```

Expected: `f|f`.

The `ember_lookout` role needs no re-run. The UUID migration changes no table the sender reads (`LookoutOutbox`, `Feedback`, `FeedbackImages`, `LookoutDiagnostics`). If the sender refuses to start with a missing right, re-run `ops/sql/ember_lookout.sql` as its header says.

## 8. Check api and bot

Owner: an agent under go, or Nico.

The deploy (section 6) already started the three services. This command is a no-op then and starts any that did not come up:

```bash
cd ~/ember
docker compose --profile api --profile lookout up -d ember api lookout-sender
docker compose ps
```

Expected: `ember`, `api` and `lookout-sender` are running. `api` reports `healthy` after its start period.

Health checks:

```bash
curl -fsS http://127.0.0.1:5080/health; echo "rc=$?"
for c in android/0.10.0-beta.5 web/0.10.0-beta.5 android/0.10.0-beta.6; do
  printf '%s ' "$c"; curl -s -o /dev/null -w '%{http_code}\n' -H "X-Ember-Client: $c" http://127.0.0.1:5080/api/me
done
docker exec ember-api-1 sh -c 'echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"'
docker logs --tail 100 ember-ember-1 2>&1 | grep -iE 'error|exception' || echo "no errors in the bot's last 100 lines"
```

Expected:
- `/health` returns 200 (`rc=0`).
- beta.5 on Android: 426. beta.5 on the web: 426. beta.6 on Android: 401 (past the gate, not signed in).
- The two minimum values print as `0.10.0-beta.6 0.10.0-beta.6`.
- No errors in the bot log.

The `ember-api-1` container name comes from `~/ember` (see `ops/README.md`, "Container names"). The `sh -c` line assumes the image has `sh`, which is not verified.

## 9. Smoke test

Owner: Nico, except where noted. Run it on the production site, `https://beta.ember-glow.app`.

| Check | How | Owner |
|---|---|---|
| Sign in, open Today, check in | Sign in in a browser, open Today, check in | Nico |
| Old history link | Open `/history/<a habit id from before the cutover>`. The habit's history loads. | Nico |
| Export | Export JSON and CSV from the settings. The JSON has `formatVersion` 3. | Nico |
| Old Discord reminder | Press a button on a reminder sent before the cutover. It works. | Nico, in Discord |
| Widget on beta.6 | Check in from the home screen widget on the beta.6 APK | Nico, on the phone |
| Old APK gets the update screen | Open the beta.5 app. It shows the update screen. Its offline edits are still there. The gate check in section 8 covers the server side. | Nico, on the phone |
| Browser still on beta.5 | Open the site in a browser that has the beta.5 bundle. The next visit or refresh reloads it into beta.6 without the prompt. | Nico, in a browser |
| Download page | Open `/download` in a desktop browser. It shows "Version 0.10.0-beta.6" and the size from `latest.json` in MB. | An agent or Nico |

If any check fails, stop and go to section 10 only with Nico's go.

## 10. Rollback

Read this before section 3.

### 10.1 Limits

- A restore is safe only before the first write after the database reopens. Once users write on beta.6, a restore loses those writes.
- The UUID migration is one way in place. The dump is the only way back.
- These cannot be undone, even with the dump (from the landing note, "Reverting"):
  - notes re-sealed with UUID moods;
  - converted device stores;
  - Discord and push messages sent with UUIDs;
  - files users downloaded.
- Device stores: `web/src/lib/device-migration.ts` only converts ints to UUIDs. It has no downgrade. A beta.5 bundle that reads a converted store misreads the ids. The landing note says edit pages then show the habit as gone, and writes can send wrong ids. The minimum version gate exists to stop exactly that.
- Stranded devices: after a rollback, phones with the beta.6 APK and browsers with the beta.6 bundle send UUIDs to the beta.5 server. Expect them to fail to sync. How the beta.5 server answers a UUID is not verified. No-account data stays on the device.
- Nico decides between a rollback and a forward fix (beta.6.1 or beta.7) before the restore.

### 10.2 Steps (Nico's go, destructive)

1. **Stop writers.**
   ```bash
   cd ~/ember
   docker compose --profile api --profile lookout stop ember api lookout-sender
   ```
2. **Make sure the timer will not redeploy beta.6.** The autodeploy timer deploys `origin/main` whenever `production.enabled` exists, and it skips commits that are not descendants of the live SHA. The rollback is not a descendant, so the timer will not do it. Check that the flag is absent:
   ```bash
   test ! -e ~/ember-autodeploy/production.enabled && echo "flag absent"
   ```
3. **Restore the dump.** Keep the owner name of `emberdb` first, because `createdb` must recreate it with the same owner.
   ```bash
   docker exec -i homeserver-postgres psql -U finvarex -d postgres -tA -f - <<'SQL'
   SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'emberdb';
   SQL
   ```
   Then, with `<owner>` set to that name and `dump` set to the newest section 4 dump:
   ```bash
   dump=$(ls -t ~/backups/ember-cutover/emberdb-*-pre-beta6.dump | head -1); echo "$dump"
   docker exec homeserver-postgres dropdb -U finvarex --force emberdb
   docker exec homeserver-postgres createdb -U finvarex -O <owner> emberdb
   docker cp "$dump" homeserver-postgres:/tmp/emberdb-restore.dump
   docker exec homeserver-postgres pg_restore -U finvarex -d emberdb --exit-on-error /tmp/emberdb-restore.dump
   docker exec homeserver-postgres rm -f /tmp/emberdb-restore.dump
   ```
   Expected: `pg_restore` exits 0. `LookoutDiagnostics` data stays empty (it was excluded from the dump). Check the restored rows with the same aggregate checks as S7.
4. **Re-run the ops grants** from the code that matches the restored database, then rebuild the dashboard from it:
   ```bash
   cd ~/ember-ops
   git switch --detach 301876e3
   DASH_PW="$(cat ~/.config/ember-ops/ember_dashboard)" docker exec -i -e DASH_PW homeserver-postgres psql -U finvarex -d emberdb -f - < ops/sql/ember_dashboard.sql
   BUILD_SHA=$(git rev-parse --short HEAD) docker compose -f ops/compose.yml up -d --build
   ```
   After the forward fix reaches `main`, `git switch main` and section 7 bring it back.
5. **Redeploy `301876e3`.** Use the shim as in 6.2, with `<release SHA>` replaced by `301876e3`. Do not use `ember-release.sh` or the autodeploy timer for this (they refuse a rollback). Then record the live version:
   ```bash
   echo 301876e > ~/ember/DEPLOYED_SHA
   ```
6. **Reset the minimum versions.** The beta.5 code ignores them (its compose file and API do not read them), but an empty value keeps `.env` honest:
   ```bash
   cd ~/ember
   sed -i 's/^ANDROID_MIN_VERSION=.*/ANDROID_MIN_VERSION=/; s/^WEB_MIN_VERSION=.*/WEB_MIN_VERSION=/' .env
   grep -nE '^(ANDROID|WEB)_MIN_VERSION=' .env
   ```
7. **Put beta.5 back in the manifest.** The publish script refuses a lower versionCode, so the hosting thread copies the saved files back by hand (Nico's go):
   - `~/ember-cutover/latest-beta5.json` to `latest.json`;
   - `ember-beta-0.10.0-beta.5.apk` (kept as a versioned file) to the `ember-beta.apk` alias;
   - then `tools/deploy-ember-fallback.sh` for the Worker copy.

   Without this, beta.5 phones are offered beta.6 (versionCode 13), which the rolled-back server cannot serve.
8. **Verify.**
   ```bash
   curl -fsS http://127.0.0.1:5080/health; echo "rc=$?"
   curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Ember-Client: android/0.10.0-beta.5' http://127.0.0.1:5080/api/me
   curl -sS https://beta.ember-glow.app/download/latest.json
   ```
   Expected: `rc=0`, the beta.5 client gets 401 (not 426), and `latest.json` says versionCode 12.

### 10.3 Who is stranded

- Phones on the beta.6 APK with an account: no sync until a forward fix.
- Browsers on the beta.6 bundle with an account: same.
- Devices with a converted store: a beta.5 bundle misreads it.
- No-account users: their data stays on the device and keeps working offline.

## Not verified in this runbook

- The live `COMPOSE_PROFILES` value. Hosting `INVENTORY.md` says `api,lookout` in one place and `api` in another; section 1 prints it.
- That the dump's `pg_restore --list` works with stdin through `docker exec -i` (not run).
- That the bot log shows "Applying migration" (the history table is used instead).
- How the beta.5 server answers a UUID on an int route.
- That `sh` exists in the `ember-api-1` image.
- Whether Proton Drive mirrors `~/backups/ember-cutover/`.
- The APK file name `app-beta-release.apk`: the Gradle default, not built for this runbook; 2.3 lists the folder.
- The contents of `web/.env.mobile` (tracked in git; not read). The publish script checks that the bundle names the production origin.
- That `git switch -C main --track origin/main` in `~/ember-ops` keeps the `ops-status` timer working: its unit files are symlinks into the checkout and exist on `main` too.

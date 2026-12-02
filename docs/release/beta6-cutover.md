# Ember 0.10.0-beta.6 production cutover

Release: `0.10.0-beta.6`, versionCode `13`. Landing note: [docs/architecture/step-3-4-landing.md](../architecture/step-3-4-landing.md).
Previous production release: `main` at `301876e3` (beta.5, versionCode `12`).

Placeholders:
- `<release SHA>`: the commit to deploy. It must be the head of `origin/main` before the deploy (section 6).
- `<hosting repo>`: the checkout of the hosting project on the homeserver.
- `<homeserver>`: the SSH target for the homeserver.

Owners:
- **Nico**: makes every go call and does the steps that need him (keystore, passwords, a physical phone, a browser).
- **Agent**: runs a step only after Nico's explicit go for that step.

## Changes from the landing note

The landing note's cutover order does not work on this server. This runbook changes it:

1. Stop `ember`, `api` and `lookout-sender` before the backup. A dump taken first loses every write made before the stop, and a rollback would lose them too.
2. Set the two minimum versions before the deploy. Hosting `INVENTORY.md` says the server `.env` enables the `api` profile (not re-checked here). If it does, the deploy starts `api`, and `api` reads the minimums when it starts.
3. The bot's compose service is named `ember`, not `bot`. Its container is `ember-ember-1`.
4. `lookout-sender` also stops during the window. It is not in the landing note. It is in the `lookout` profile, which the deploy starts too.
5. The APK is built and uploaded before the window but published inside it, after the backup and before the deploy (2.6). A beta.6 app talks only to a beta.6 server: it sends UUID ids, and nothing checks the server's version. Published early, `latest.json` would offer beta.6 to beta.5 phones while the old server still runs. Inside the window the API is down, so an early updater just waits offline.
6. The deploy's `docker compose up -d --build` starts `ember`, `api` and `lookout-sender` again. Section 8 checks them rather than starting them.

## 1. Preconditions and go/no-go

Owner: Nico decides, an agent checks.

- [ ] **Release SHA.** `<release SHA>` is pushed and is the head of `origin/main`. Before the merge `origin/main` is `301876e3` (beta.5). Merging to `main` is Nico's call.
- [ ] **CI green on `<release SHA>`.** Check:
  ```bash
  gh run list --branch <branch> --limit 3 --json headSha,conclusion,status,workflowName
  ```
  The `CI` run with `headSha` equal to `<release SHA>` must show `conclusion: success`.
- [ ] **Restore rehearsal (S7): done.** The owner reports that the S7 test passed on a production copy: migration 2.4 s, identical row counts, all id checks 0. It was not re-run for this runbook. The script is kept for reference: `ops/s7-rehearsal.sh [report path]` from the repo root on the homeserver. It creates and then drops `ember_s7`.
- [ ] **APK built, checked and uploaded.** Sections 2.1 to 2.5 pass. Publishing (2.6) waits for the window.
- [ ] **Ops checkout current.** `~/ember-ops` holds the release's `ops/sql/ember_dashboard.sql`. Run `cd ~/ember-ops && git status`, then `grep -c LegacyId ops/sql/ember_dashboard.sql` (expect at least 2 after the update). The ops README says this checkout follows `v2/next`. Confirm which branch it should follow after the merge.
- [ ] **Go, per step.** Nico has said go for: the merge to `main`, the APK publish, the maintenance stop, the backup, the server `.env` edit, the deploy, the ops grants and the start.

## 2. Publish the beta.6 APK

Owner: Nico builds and signs. The hosting thread publishes. Do not publish from the Ember checkout.

Timing: 2.1 to 2.5 before the window. 2.6 and 2.7 inside it, after section 5 and before section 6. 2.8 after section 8.

CI does not build an APK. `.github/workflows/ci.yml` (`android` job) runs `build:mobile`, `cap sync`, the Android unit tests and lint. It has no `assemble` or `bundle` task.

### 2.1 Save the current manifest for rollback

Read-only. Keeps a copy of beta.5's `latest.json` for section 10.

```bash
mkdir -p ~/ember-cutover && curl -sS https://beta.ember-glow.app/download/latest.json -o ~/ember-cutover/latest-beta5.json && cat ~/ember-cutover/latest-beta5.json
```

Expected: `versionCode` 12, `versionName` `0.10.0-beta.5`.

### 2.2 Set the APK size

Owner: Nico (or an agent in the release checkout).

`web/src/lib/downloads.ts` holds `sizeMb` (now `4.5`). The value is part of the web bundle, so it must be right before the build:

1. Build once (2.3) and measure the APK with `stat -c %s`.
2. Set `sizeMb` to the size in MB, one decimal. Commit it. This is part of `<release SHA>`.
3. Build again from the final commit and publish that APK.

### 2.3 Build the web bundle and the APK

Owner: Nico, on his build machine. Needs the Android SDK, JDK 21 and the beta keystore.

Prerequisites:
- `web/.env.mobile` is tracked in git. It must define `VITE_API_BASE` and `VITE_WEB_ORIGIN`. The vite config refuses a mobile build without them. Nobody has read its contents for this runbook. Check that it holds only public URLs.
- Signing properties go in `~/.gradle/gradle.properties` (outside the repo) or in `ORG_GRADLE_PROJECT_<name>` variables:
  - `emberUploadStoreFile`: path to the beta keystore.
  - `emberUploadStorePasswordFile`: a file outside the repo, mode 600, holding the store password. It also supplies the key password.
  - `emberUploadKeyAlias`: the beta key alias.
- Use the same beta key as beta.5. Android refuses an update signed with another key.

```bash
cd <release checkout>/web
bun install --frozen-lockfile
bun --bun run build:mobile
bunx --bun cap sync android

cd <release checkout>/mobile/android
./gradlew --no-daemon assembleBetaRelease -PemberVersionCode=13 -PemberVersionName=0.10.0-beta.6
```

Expected: the web build ends without error, and the Gradle build ends with `BUILD SUCCESSFUL`. The APK is under `mobile/android/app/build/outputs/apk/beta/release/`. Run `ls` there to get the file name.

The keystore and password properties are read from Gradle properties (section above), so keep them off the command line.

### 2.4 Check the APK before upload

Owner: Nico or an agent with the SDK.

```bash
BT=$(ls -d "$HOME"/Android/Sdk/build-tools/* | sort -V | tail -1)
APK=<path to the built beta APK>
"$BT/aapt2" dump badging "$APK" | head -1
"$BT/apksigner" verify --print-certs "$APK"
sha256sum "$APK"
stat -c %s "$APK"
```

Expected:
- package `app.ember.habits`, `versionCode='13'`, `versionName='0.10.0-beta.6'`;
- the signer SHA-256 equal to beta.5's (the publish script prints it; compare with `apksigner verify --print-certs` on the beta.5 file);
- the size you wrote into `sizeMb`.

### 2.5 Upload to the homeserver

Owner: Nico gives the go. An agent or Nico transfers the file.

`scp` is blocked on the dev machine. Use the base64 transfer that `homeserver-deploy` uses (`Send-RemoteFile` in `Deploy.ps1`): send the file in chunks over ssh, then compare SHA-256 on both sides. Target path, outside the publish folder:

```
~/ember-apk-staging/ember-beta-0.10.0-beta.6.apk
```

Check: `sha256sum ~/ember-apk-staging/ember-beta-0.10.0-beta.6.apk` on the homeserver matches the local value from 2.4.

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

Expected: a non-empty file, a SHA-256 to write in the cutover log, and `dump lists OK`. If the container has no stdin path for `pg_restore --list`, run it on the host with the same file.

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

Owner: the hosting production route, run by Nico or an agent under go.

### 6.1 Production route (preferred)

On the homeserver, in `<hosting repo>`:

```bash
tools/ember-release.sh <release SHA>
```

What the script does, in order:
1. Checks that `origin/main` is `<release SHA>`.
2. Builds the image `ember-migrate:<short SHA>` from a clean clone.
3. Takes a pre-release dump into `~/backups/ember/` (35-day pruning applies).
4. Runs the migrator with that image: `--migrate-only`, which runs `AppHost.MigrateAsync` with a 15-minute command timeout. This is where `UseUuidIds` runs.
5. Runs `EMBER_DEPLOY_PRODUCTION=1 tools/ember-autodeploy.sh`. That runs the shim (6.2), writes `DEPLOYED_SHA` and syncs the fallback Worker.

Expected last line: `production live on <short SHA>`. The log is `~/ember-autodeploy/logs/production-<short SHA>.log`.

The script does not stop `api` or `ember`. Section 3 must already be done.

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

## 7. Ops grants

Owner: an agent under go, or Nico. Run from the ops checkout (the repo root that holds `ops/sql/ember_dashboard.sql`):

```bash
cd ~/ember-ops
DASH_PW="$(cat ~/.config/ember-ops/ember_dashboard)" docker exec -i -e DASH_PW homeserver-postgres psql -U finvarex -d emberdb -f - < ops/sql/ember_dashboard.sql
docker restart ember-ops
docker inspect --format '{{.State.Health.Status}}' ember-ops
```

Expected: the script prints one line and no error. The container health becomes `healthy` after its start period (about 30 seconds).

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
   Then, with `<owner>` set to that name:
   ```bash
   docker exec homeserver-postgres dropdb -U finvarex --force emberdb
   docker exec homeserver-postgres createdb -U finvarex -O <owner> emberdb
   docker cp "$dump" homeserver-postgres:/tmp/emberdb-restore.dump
   docker exec homeserver-postgres pg_restore -U finvarex -d emberdb --exit-on-error /tmp/emberdb-restore.dump
   docker exec homeserver-postgres rm -f /tmp/emberdb-restore.dump
   ```
   Expected: `pg_restore` exits 0. `LookoutDiagnostics` data stays empty (it was excluded from the dump). Check the restored rows with the same aggregate checks as S7.
4. **Re-run the ops grants** from the checkout that matches the restored code, as in section 7. Then `docker restart ember-ops`.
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

- The live server `.env`: whether `COMPOSE_PROFILES` contains `api` and `lookout`. Hosting `INVENTORY.md` says `api,lookout` in one place and `api` in another.
- That the dump's `pg_restore --list` works with stdin through `docker exec -i` (not run).
- That the bot log shows "Applying migration" (the history table is used instead).
- How the beta.5 server answers a UUID on an int route.
- That `sh` exists in the `ember-api-1` image.
- Whether Proton Drive mirrors `~/backups/ember-cutover/`.
- The exact APK file name in the Gradle output folder.
- The contents of `web/.env.mobile` (tracked in git; not read).

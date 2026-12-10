# Ember 0.10.0-beta.7 release

Release: `0.10.0-beta.7`, versionCode `15`. Outgoing production release: `main` at `02571f32` (beta.6.1, versionCode `14`). The one-page version for the go is [beta7-go-checklist.md](beta7-go-checklist.md).

Every command runs on the homeserver as the deploy user, in Bash, unless a step says otherwise.

Placeholders:
- `<release SHA>`: the head of `origin/v2/next` that Part 1 tests. Part 2 deploys the same SHA.
- `<hosting repo>`: Hosting's checkout on the homeserver.
- `<production origin>`: the public origin every released APK is built for (`ORIGIN` of the production lane in `<hosting repo>/tools/publish-ember-apk.sh`).
- `<staging origin>`: the tailnet-only staging origin that serves both `/api/*` and `/download/` (`ORIGIN` of the staging lane in the same script; Hosting's README, "Ember staging and auto-deploy").
- The shim: the Ember deploy shim the autodeploy uses (`SHIM` in `<hosting repo>/tools/ember-autodeploy.sh`), which calls Hosting's engine `homeserver-deploy/Deploy.ps1`. 1.1 and 2.4 do its steps by hand.
- `REPO`: the GitHub URL of this repository, read from the autodeploy clone: `REPO=$(git -C ~/ember-autodeploy/src remote get-url origin)`.

Owners:
- **Nico** makes every go call, merges to `main`, runs the production deploy and does the phone steps on his own phone.
- **Runner** (the Ember runner, an agent) runs a step only after Nico's go for that step: the test push, Part 1, the APK builds.
- **Hosting** (the hosting thread, `personal/hosting/CLAUDE.md`, "Reaching this thread") deploys the fallback Worker and publishes APKs.

## Two-part gate

"Two-part gate" already has a meaning here: [beta7-release-gate.md](beta7-release-gate.md), from Nico's answers of 5 December, with Part 1 on staging before the production go and Part 2 with the real outgoing APK right after the production deploy. This runbook keeps that meaning and puts each gate part in its release part:

- **Part 1, "push test":** `test` moves to `<release SHA>`, staging deploys it, and the staging half of the gate runs.
- **Part 2, production:** after Nico's go, the fallback Worker goes first, then the migrations with the old bot and API stopped, then the new API, then the APK, then the production half of the gate.

## What this release changes on the server

- **One data migration, `20261210130000_AssignPillSlotTimes` (#28, a time per pill slot).** It changes no schema: it puts each pill habit's reminder times on its slots from the top, in the `PillSlots` jsonb (`"time": "HH:mm"`). Row locks only, on pill habits with reminder times. Down is empty; beta.6.1 reads the slots and ignores `time`. The migration must run before the beta.7 API serves, and no beta.6.1 API or bot may save a pill habit between the migration and the new start (1.1 and 2.4 stop them first). Its SQL is `AssignPillSlotTimes.Sql`, copied in [Pill slot times SQL](#pill-slot-times-sql); it is safe to run again and does nothing on rows that already agree. Beta.7 also reads a row the migration missed correctly (the stored reminder times win), so a miss costs no reminder. The checks are in [Pill slot times (#28)](#pill-slot-times-28).
- **API contract v1.37 and v1.38, both additive** (`docs/contracts/api-v1.md`): `POST /api/diagnostics` leaves out launch events it doesn't know instead of refusing the upload (v1.37), and knows six new return events (v1.38: `resume_focus`, `resume_touch`, `resume_stop`, `resume_recovered`, `resume_stuck`, `resume_web`).
- **API contract v1.39, additive** (#28): each `pillSlots` entry has a `time`, and for a pills habit the slot times are its reminder times. A beta.6.1 app sends slots without `time`; the API then keeps each slot's time, so its renames, time edits and count changes keep the reminders (`PillSlotTimesApiTests` replays its bodies). The Discord bot's "set reminder" on a pill habit replaces all slot times with its one time, as for any habit.
- **ASP.NET Core 10.0.16** (packages and the .NET base images) for CVE-2026-136581 / GHSA-47j5-f64q-w7xc, a medium denial-of-service fix in ASP.NET Core. Nico chose to ship it with beta.7 rather than as a server-only hotfix.
- **The bot** gets the .NET 10.0.16 runtime image, Discord.Net 3.19.1 to 3.20.2, and a gentler weekly recap text in Discord (`WeeklySummary.cs`, `Strings*.resx`). The Discord.Net bump is the riskiest bot change; 2.6 and 2.9 check the bot.
- **Both API and bot** get the Npgsql EF Core provider 10.0.4 (was 10.0.3) and EF Core 10.0.16.
- **Sign-in:** the API's Discord sign-in library `AspNet.Security.OAuth.Discord` goes from 10.0.0 to 10.1.0, and the web build image `oven/bun` from 1.3.14 to 1.4.5. The smokes in 1.7 and 2.9 sign in with Discord.
- **Minimum versions stay** at `ANDROID_MIN_VERSION=0.10.0-beta.6` and `WEB_MIN_VERSION=0.10.0-beta.6` (the production `.env`, passed to the API as `Ember__Android__MinVersion` and `Ember__Web__MinVersion` by `docker-compose.yml`, read by `ClientVersionGate`). No API change breaks a beta.6 or beta.6.1 client: the diagnostics changes only accept more, the web wire format is unchanged (`WIRE_VERSION` 2 in `web/src/sw-handlers.ts`), the offline cache only gained an optional `routines` field that an older bundle ignores, and #28 keeps the old pill-slot shape working. Raising the Android minimum would put every beta.6.1 phone on the update screen for nothing.
- **The fallback Worker** adds `reason` and `minutes` to its maintenance answer, serves `/_ops/updating`, and its CORS preflight allows `X-Ember-Client` (2.0). The app tells an update, a server that is down and an offline device apart from it.
- **Privacy policy, Stand 10 December 2026:** section 3.14 names the returns to the app in the technical report (`docs/legal/README.md`, question 41). Signed-in accounts see a one-time "We updated the privacy policy" notice per Stand, kept on the device. No new consent.
- **Client only, nothing on the server:** the note offer's "Don't ask again" turns off the existing "Offer a note after check-in" setting.
- **Lookout** needs no change: its ingest checks only the event grammar (`TicketIngest.Diagnostics.cs` in the Lookout repo), which the new events follow.

## Release order

1. **Fallback Worker first** (2.0), so the deploy's update flag and the "updating" answer exist before anything goes down.
2. **Migrations before the new API serves** (2.4): stop the old bot and API, take the dump, migrate with the release's own image, then start the new bot and API.
3. **API before APK** (2.6 before 2.7). A beta.7 app sends the new return events in its technical report. A beta.6.1 server knows none of them and refuses the whole upload with 400, so "Send" would fail on every beta.7 phone until the API is deployed. The other way round is safe: no endpoint a beta.6.1 app calls changed in a breaking way, and the gate probes in 1.4 and 2.6 show it still passes the version gate.

The gate's old rule "publish the APK before or together with the server deploy" is for a release that raises the Android minimum. Beta.7 doesn't, so old apps reach the update through the banner, which checks on every return.

## 0. Preconditions

- [ ] **#28 landed** on `v2/next`, and `v2/next-beta7-release` is merged into `v2/next` after it. CI is green on `<release SHA>`:
  ```bash
  gh run list --commit <release SHA> --json headSha,conclusion,status,workflowName
  ```
  Expected: the `CI` run shows `completed` and `success`. Run it from a checkout of this repository, so `gh` knows the repo.
- [ ] **Web version.** The newest release-notes entry is beta.7, so the web bundle sends `X-Ember-Client: web/0.10.0-beta.7`:
  ```bash
  REPO=$(git -C ~/ember-autodeploy/src remote get-url origin)
  tmp=$(mktemp -d) && git clone -q --filter=blob:none --no-checkout "$REPO" "$tmp" && git -C "$tmp" show <release SHA>:web/public/release-notes.json | jq -r '.[0] | .version, .date'; rm -rf "$tmp"
  ```
  Expected: `0.10.0-beta.7`, then the release day. If production goes out on another day than `2026-12-10`, change the `date` on `v2/next` before Part 1 (it shows in "What's new"). A change after Part 1 makes a new `<release SHA>`, and Part 1 runs again on it.
- [ ] **Guide answers checked.** A reviewer read every guide answer against `02571f32..<release SHA>`, and the list is fixed (`AGENTS.md`, "In-app guide").
- [ ] **Privacy policy read.** Question 41 in `docs/legal/README.md` says the 3.14 text came from a legal-advisor read and the Ember runner, not from Nico's approval. Nico reads the policy diff since `02571f32` (`web/public/legal/datenschutzerklaerung.md`) before Part 2.
- [ ] **Hosting dependencies.** In Hosting's `main`: the staging `/download/` lane with `publish-ember-apk.sh --staging` (live) and the Worker CORS fix for `X-Ember-Client` (merged, deployed in 2.0). **Not yet merged:** the updating state (`feat/ember-updating-state`: the Worker's `/_ops/updating`, `tools/ember-updating.sh` and the autodeploy hook). It must be merged before 2.0, or 2.0 deploys a Worker without it and 2.4 has no update flag. Hosting confirms all three on the day.
- [ ] **Ops container runtime.** `ops/Dockerfile` uses the floating `aspnet:10.0` image, and `ember-ops` is an ASP.NET Core server too. Check its runtime:
  ```bash
  docker exec ember-ops dotnet --list-runtimes | grep AspNetCore
  ```
  Below `10.0.16`, rebuild it from `~/ember-ops` with a fresh base image (Nico's go): `BUILD_SHA=$(git -C ~/ember-ops rev-parse --short HEAD) docker compose -f ~/ember-ops/ops/compose.yml build --pull && BUILD_SHA=$(git -C ~/ember-ops rev-parse --short HEAD) docker compose -f ~/ember-ops/ops/compose.yml up -d`, then the health check of `beta6-cutover.md` section 7.

## Part 1: push test (staging)

### 1.1 Rehearse the production stop on staging and time it

Owner: runner, under "push test". Staging is deployed the way 2.4 deploys production, before `test` moves, and the outage is timed from the stop until the API answers `/health`. Two reasons: the staging autodeploy would start the new API first and migrate after it (`ember-autodeploy.sh`: the shim's `docker compose up -d --build`, then `--migrate-only`, then an API restart), so the new API would serve the old schema in between; and the Worker tells users an update "usually" takes `minutes` (1 today), a value measured on deploys that never stopped the old containers.

**The deploy by hand.** 1.1 and 2.4 do by hand what the shim's engine (`homeserver-deploy/Deploy.ps1`) does, in another order, so the stop holds only the migration and the container swap (and the dump on production). The engine uploads `git archive` over ssh to the same host, runs the remote tests, then prunes the shim's `PruneDirs` (`src tests docker web mobile tools`), extracts and runs `docker compose up -d --build`; all of that ran inside the stop and took 742 s on staging. Here, while the old version serves:
- the release is cloned and archived on the host itself (no upload);
- no remote test run: section 0 requires CI's `build-and-test` green on `<release SHA>`, which runs `dotnet test` over the whole solution, a superset of the engine's remote `tests/Ember.Tests` run, and a second run would only spend the server's CPU next to the live services;
- the archive is extracted into the deploy path after the same prune (the running containers keep the images they started from; their bind mounts, `deletion-ledger` and `lookout-deleted-refs`, are not pruned);
- `docker compose build` builds the new images under the compose tags. The running containers keep their old images until the swap, and those old images get a `:rollback` tag first, so a rollback is a re-tag, not a rebuild. The server uses the containerd image store: a container records the platform manifest it runs (`ImageManifestDescriptor.Digest`), and the image index it was created from can be gone, so the tag line first checks that the compose tag's `linux/amd64` manifest is the one the container runs, then tags the compose tag;
- the migrator image is built from the clone.

Then the stop only stops, migrates and runs `docker compose up -d` without `--build`, which recreates the containers on the new images. Between the extract and the stop, nothing else may run `docker compose` in the deploy path: it would start the new images before the migration. So the first line takes the autodeploy timer's lock (`ember-autodeploy.sh` exits while it is held) and the last line of "After" frees it. If it prints nothing, the timer is running: wait for it to finish and run the line again. `nice` only lowers the `docker` command itself; the build runs in Docker at normal priority, next to the live services.

Run each block in one shell (the lock and the variables live in it), inside `tmux` or `screen` so a dropped connection keeps it, line by line, and stop at the first line that fails. The stop is one chained command, so it stops by itself at a failure. The live archive and the `:rollback` tag outlive the shell: they stay in `~/ember-cutover/` and the image store until the smoke has passed.

**Before the stop** (staging still serves). First the "before" counts of 1.6. Then:

```bash
exec 9>~/ember-autodeploy/lock && flock -n 9 && echo "timer held"
REPO=$(git -C ~/ember-autodeploy/src remote get-url origin)
work=$(mktemp -d)
git clone -q "$REPO" "$work/src" && git -C "$work/src" checkout -q <release SHA>
short=$(git -C "$work/src" rev-parse HEAD | cut -c1-7)
live=$(cat ~/ember-staging/DEPLOYED_SHA) && mkdir -p ~/ember-cutover && git -C "$work/src" archive --format=tar.gz "$live" -o ~/ember-cutover/live-ember-staging.tar.gz
git -C "$work/src" archive --format=tar.gz HEAD -o "$work/release.tar.gz"
[ "$(docker inspect -f '{{.ImageManifestDescriptor.Digest}}' ember-staging-api-1)" = "$(docker image inspect --platform linux/amd64 -f '{{.ID}}' ember-staging-api)" ] && docker tag ember-staging-api ember-staging-api:rollback && echo "ember-staging-api:rollback tagged" || echo "STOP: ember-staging-api-1 is not on ember-staging-api"
cd ~/ember-staging && rm -rf src tests docker web mobile tools && tar -xzf "$work/release.tar.gz"
nice -n 15 docker compose --profile api build -q api
nice -n 15 docker build -q -f "$work/src/docker/bot.Dockerfile" -t ember-migrate:staging "$work/src"
printf 'services:\n  ember:\n    image: ember-migrate:staging\n    pull_policy: never\n' > "$work/migrate.yml"
```

Expected: `timer held`, `ember-staging-api:rollback tagged` (on `STOP`, stop before the extract and give Nico the output), then no output until the migrator's image id. `~/ember-cutover/live-ember-staging.tar.gz` and `ember-staging-api:rollback` are the version staging runs, for the rollback.

**The stop** (timed). Staging runs no bot and no Lookout sender, so only the API stops; it takes no dump (synthetic data):

```bash
t0=$(date +%s)
cd ~/ember-staging && docker compose --profile api stop api \
  && docker compose -p ember-staging-migrate -f docker-compose.yml -f docker-compose.override.yml -f "$work/migrate.yml" run --rm --no-deps ember --migrate-only \
  && docker compose --profile api up -d api \
  && timeout 300 sh -c 'until curl -fsS http://127.0.0.1:5081/health >/dev/null 2>&1; do sleep 1; done' \
  && echo "staging outage $(( $(date +%s) - t0 )) s" || echo "FAILED after $(( $(date +%s) - t0 )) s"
```

**After:**

```bash
echo "$short" > ~/ember-staging/DEPLOYED_SHA
docker rmi -f ember-migrate:staging >/dev/null; rm -rf "$work"
exec 9>&-
```

Expected: the migrator applies #28's migration (or "No migrations were applied" when staging already has it), `up -d` recreates `ember-staging-api-1` (or only starts it when the image didn't change), and a `staging outage <n> s` line. Write `<n>` into the release log, and whether `up -d` recreated or only started the container; Part 2 needs it (2.0). The window holds the stop, the migration, the container start and the API's start-up. Production adds the dump and the bot and Lookout sender restarts. For scale, on 10 December at `2208972b`: the first rehearsal's #28 migration took 8 s; a rerun on the same SHA took 6 s with a no-op migration and `up -d` only starting the stopped container; a separately timed stop and forced recreate of the API took 3 s to `/health`. Then the "after" checks in 1.6.

Keep `ember-staging-api:rollback` and `~/ember-cutover/live-ember-staging.tar.gz` until 1.7 passes; then `docker rmi -f ember-staging-api:rollback; rm -f ~/ember-cutover/live-ember-staging.tar.gz`.

**If a line fails** (give Nico the output in every case). "Old version back" means `[ -s ~/ember-cutover/live-ember-staging.tar.gz ] && cd ~/ember-staging && rm -rf src tests docker web mobile tools && tar -xzf ~/ember-cutover/live-ember-staging.tar.gz && docker tag ember-staging-api:rollback ember-staging-api`: the old source and the old image under the compose tag, so a later `docker compose up -d` can't start the release unmigrated.
- **Before the stop:** staging still serves the old container. If the extract ran, old version back.
- **The stop or the migrator** (the chain ended before `up -d`): `docker compose --profile api start api` starts the old container again (`start` keeps its image); the old version runs on the migrated data too (it ignores slot times). Then old version back.
- **`up -d` or no `/health` within the 300 s:** `up -d` may already have replaced the old container. Look at `docker compose --profile api ps -a` and `docker logs --tail 50 ember-staging-api-1`. To go back: old version back, then `docker compose --profile api up -d api`; the migration stays.

Then the cleanup of "After" without the `DEPLOYED_SHA` line, and the rollback tag and archive as above.

### 1.2 Push test

Owner: runner, under Nico's "push test".

```bash
git fetch origin
git merge-base --is-ancestor origin/test <release SHA> && echo "fast-forward"
git push origin <release SHA>:refs/heads/test
```

Expected: `fast-forward`, and a plain push (never a force push). The staging autodeploy skips any commit that is not a descendant of the live staging SHA (`cat ~/ember-staging/DEPLOYED_SHA`).

### 1.3 The autodeploy takes the SHA as live

`ember-autodeploy.timer` checks every 2 minutes. Since `~/ember-staging/DEPLOYED_SHA` already names `<release SHA>` (1.1), it records the SHA as tried and deploys nothing:

```bash
sha=$(git rev-parse <release SHA>); short=${sha:0:7}
for i in $(seq 10); do [ "$(cat ~/ember-autodeploy/staging.tried 2>/dev/null)" = "$sha" ] && break; sleep 30; done
cat ~/ember-autodeploy/staging.tried
grep -E "staging: .*$short" ~/ember-autodeploy/logs/autodeploy.log | tail -3
```

Expected: the full `<release SHA>`, and no `staging: deploying <short SHA>` line. A `deploying` line means 1.1's `DEPLOYED_SHA` didn't match; then wait for `staging: live <short SHA>` (it migrates nothing more) and check 1.4. On `skip` or `checkout ... failed`, stop and ask Nico.

### 1.4 Check the staging API

```bash
curl -fsS http://127.0.0.1:5081/health; echo " rc=$?"
docker exec ember-staging-api-1 sh -c 'echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"'
docker exec ember-api-1 sh -c 'echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"'
docker exec ember-staging-api-1 dotnet --list-runtimes | grep AspNetCore
for c in android/0.10.0-beta.6.1 android/0.10.0-beta.7 web/0.10.0-beta.6 web/0.10.0-beta.7 android/0.10.0-beta.5; do
  printf '%s ' "$c"; curl -s -o /dev/null -w '%{http_code}\n' -H "X-Ember-Client: $c" http://127.0.0.1:5081/api/habits
done
```

Expected:
- `/health` 200 (`rc=0`).
- Staging's two minimums equal production's (`0.10.0-beta.6 0.10.0-beta.6` on both lines). If they differ, the probes below prove nothing; fix staging's `.env` first (Nico's go).
- `Microsoft.AspNetCore.App 10.0.16`.
- Every beta.6, beta.6.1 and beta.7 client gets 401 (past the gate, not signed in). The beta.5 control gets 426.

### 1.5 Diagnostics: the unknown-event probe

First check that staging sends nothing to Lookout, so the upload never becomes a ticket: `(cd ~/ember-staging && docker compose ps --services)` lists no `lookout-sender`. If it does, skip 1.5; CI's `DiagnosticsTests` cover the contract.

Then a synthetic upload with one new beta.7 event and one event no server knows, from the repository root of a checkout at `<release SHA>`:

```bash
now=$(date -u +%Y-%m-%dT%H:%M:00Z)
jq --arg at "$now" '.version = "0.10.0-beta.7" | .installation = "stagingProbe0000000001" | .exits = []
  | .launches = [{at: $at, event: "resume_web ms=120 frame=true main=filled visible=true"}, {at: $at, event: "future_event ms=5"}]' \
  tests/fixtures/diagnostics/request.json \
| curl -sS -X POST -H 'Content-Type: application/json' -H 'X-Ember-Client: android/0.10.0-beta.7' --data-binary @- http://127.0.0.1:5081/api/diagnostics; echo
```

Expected: `{"ref":"EMB-…","dropped":1}`. `"dropped":2` means staging runs v1.37 without v1.38 (it drops `resume_web` too); a 400 means an API before v1.37.

### 1.6 #28 on staging data

The counts before the stop in 1.1 and after it, the re-run and one spot-check habit: [Pill slot times (#28)](#pill-slot-times-28), "Staging".

### 1.7 Staging smoke

Owner: Nico, or the runner with a synthetic staging account, in a browser on `<staging origin>`. Mail goes to staging's Mailpit.

| Check | Expected |
|---|---|
| Open the site | "What's new" shows the beta.7 notes |
| Sign up a new synthetic account | The consent page asks one question, with the full text behind "What exactly Ember saves and who sees it" |
| Sign out, then "Sign in with Discord" with a test Discord account | Discord's consent page, then back in Ember, signed in |
| Signed in, first page | "We updated the privacy policy." once, with a link to it; after "Okay", a reload doesn't show it again |
| Today | The campfire next to the title, "New habit" in the For today header, two-row cards |
| Check in, then mark a low day | The check-in stays pressed and counts; a second tap clears it |
| Check in with note offers on, then "Don't ask again" | The offer closes and says where to turn it back on; Settings shows "Offer a note after check-in" off |
| A let-go habit | Tapping its name folds it; a reload keeps it folded |
| Settings | Privacy, Terms and Imprint at the end of the list; no footer |
| The spot-check pill habit (1.6), in the editor | Each slot row shows its own time next to its name and note; the list is open |
| Change one slot's time, save, open Today | The slot shows the new time; a slot without a name shows its time instead of its ordinal |

Once the smoke passes, remove 1.1's rollback copies: `docker rmi -f ember-staging-api:rollback; rm -f ~/ember-cutover/live-ember-staging.tar.gz`.

### 1.8 Staging APKs and the staging manifest

Gate steps 2 and 3 ([beta7-release-gate.md](beta7-release-gate.md)). Owner: runner builds, runner publishes with Hosting's script.

Two APKs, each from a fresh clone at its SHA, both signed with the homeserver's Android debug key and built for `<staging origin>`:
- **Old:** `02571f32` with `-PemberVersionCode=14 -PemberVersionName=0.10.0-beta.6.1`. Installed on the test device directly, never published.
- **Candidate:** `<release SHA>` with `-PemberVersionCode=15 -PemberVersionName=0.10.0-beta.7`. Published on the staging lane.

```bash
REPO=$(git -C ~/ember-autodeploy/src remote get-url origin)
STAGING=<staging origin>
SHA=<release SHA>; CODE=15; NAME=0.10.0-beta.7   # the old build: SHA=02571f32; CODE=14; NAME=0.10.0-beta.6.1
REL=$(mktemp -d ~/ember-apk-build.XXXX)
git clone -q "$REPO" "$REL/src" && git -C "$REL/src" checkout -q "$SHA"
cd "$REL/src/web"
bun install --frozen-lockfile
VITE_API_BASE="$STAGING" VITE_WEB_ORIGIN="$STAGING" nice -n 15 bun --bun run build:mobile
bun run cap:sync
pw=$(mktemp) && printf android > "$pw"
cd "$REL/src/mobile/android"
ANDROID_HOME="$HOME/Android/Sdk" \
ORG_GRADLE_PROJECT_emberUploadStoreFile="$HOME/.android/debug.keystore" \
ORG_GRADLE_PROJECT_emberUploadStorePasswordFile="$pw" \
ORG_GRADLE_PROJECT_emberUploadKeyAlias=androiddebugkey \
nice -n 15 ./gradlew --no-daemon --max-workers=2 assembleBetaRelease -PemberVersionCode=$CODE -PemberVersionName=$NAME
rm -f "$pw"
mkdir -p ~/ember-apk-staging
cp app/build/outputs/apk/beta/release/app-beta-release.apk ~/ember-apk-staging/ember-staging-$NAME.apk
```

Check each, then remove `$REL`:

```bash
BT=$(ls -d "$HOME"/Android/Sdk/build-tools/* | sort -V | tail -1)
APK=~/ember-apk-staging/ember-staging-$NAME.apk
"$BT/aapt2" dump badging "$APK" | head -1
"$BT/apksigner" verify --print-certs "$APK" | grep 'certificate SHA-256 digest'
keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android | grep 'SHA256:'
unzip -p "$APK" 'assets/public/assets/*.js' | grep -c "$STAGING"
```

Expected: `versionCode` and `versionName` as built; the signer digest equals the debug key's SHA-256 (keytool prints it with colons); a count above 0. Then the candidate goes out:

```bash
cd <hosting repo> && tools/publish-ember-apk.sh --staging ~/ember-apk-staging/ember-staging-0.10.0-beta.7.apk
curl -sD - "<staging origin>/download/latest.json"
```

Expected: `staging signer 28c6288c` and `published app.ember.habits 0.10.0-beta.7 (15): <staging origin>/download/ember-staging-0.10.0-beta.7.apk, ...`; the manifest answers with `Cache-Control: no-cache`, `Access-Control-Allow-Origin: *`, versionCode 15 and that `url`. Download the APK at the `url` and compare its `sha256sum` and size with the manifest. The script refuses any key but the debug key and a versionCode not above the published one, so a second candidate needs versionCode 16 (or Hosting clears the staging `latest.json`).

### 1.9 Gate Part 1 and the two phone checks

Owner: Nico, on a test device that is not his daily phone (it has the release-signed app).

1. Gate step 4 ([beta7-release-gate.md](beta7-release-gate.md)): the old staging APK gets the in-app offer, installs the candidate, and Today loads as beta.7.
2. **Offline:** with the candidate signed in, airplane mode on, force-stop Ember and open it. Expected: the offline copy ("You're offline, so this is what Ember saved on this device." above the cached Today, or "You may be offline" on the sign-in page), never "Ember is updating" or "The Ember server can't be reached".
3. **Server down:** airplane mode off, mobile data off, on a Wi-Fi without internet (a router with its uplink unplugged, or a hotspot with no data). Force-stop and open. Expected: the server-down copy ("Ember can't reach its server right now, so this is what it saved on this device." above the cached Today, or "The Ember server can't be reached right now" with the support address on the sign-in page), never the offline copy. If Android shows the offline copy here, it treats that Wi-Fi as no network: record it with a screenshot and tell Nico; it is not a server problem.
4. If Hosting's staging maintenance 503 is live, gate step 7 on staging with the candidate installed.

Remove the screenshots after the check.

### Part 1 rollback

Staging only, and nothing to restore: the migration only adds slot times that beta.6.1 ignores. After putting staging back on beta.6.1 and forward again, run [Pill slot times SQL](#pill-slot-times-sql) against the staging database once. Fix forward on `v2/next` and push `test` again (1.2). To put staging back on an older SHA, run the shim from a clean clone of it with `EMBER_REMOTE_PATH="$HOME/ember-staging"` (`beta6-cutover.md` 6.2), because the timer never deploys a non-descendant.

## Part 2: production (after Nico's go)

Go needed for: the fallback Worker deploy, the merge to `main`, the maintenance stop and deploy, and the APK publish. Part 1 has passed. The runner builds and checks the production APK (2.2) before the go, once `<release SHA>` is fixed; building publishes nothing.

### 2.0 Deploy the fallback Worker

Owner: Hosting, under Nico's production go (one approval, part of this go). It runs before any API, migration or APK step.

1. Hosting deploys the fallback Worker from its `main` (`tools/deploy-ember-fallback.sh`), with the CORS fix and the updating state. While the origin is down, it answers `/api/*` with a `reason` (`updating` with `minutes`, or `unreachable`; `docs/contracts/api-v1.md`, "Fallback answer"), and it serves `/_ops/updating`.
2. Hosting checks the flag: `tools/ember-updating.sh status`, which calls `GET /_ops/updating`.

Expected: `{"updating":false}`. On anything else, stop before 2.1 and give Nico the output. Beta.7 also works with the old Worker: a maintenance answer without `reason` reads as an update.

**The minutes users see.** While the flag is on, the app says the update is "usually back within `minutes`", the Worker constant `UPDATE_MINUTES` (1 today). If the staging outage from 1.1 was above about 60 s, Hosting first sets `UPDATE_MINUTES` to the production estimate in whole minutes, rounded up: the staging outage plus the dump and the bot restart (seconds at today's data size), then deploys the Worker. It is a Worker constant, so no app release is needed.

### 2.1 Save the current manifest

```bash
mkdir -p ~/ember-cutover && curl -sS <production origin>/download/latest.json -o ~/ember-cutover/latest-beta6.1.json && cat ~/ember-cutover/latest-beta6.1.json
```

Expected: `versionCode` 14, `versionName` `0.10.0-beta.6.1`. Keep it until beta.8 ships.

### 2.2 Build and check the APK

Owner: the runner, before the go, so the publish in 2.7 follows the deploy at once. Follow `beta6-cutover.md` 2.3 and 2.4 with:
- the clean clone at `<release SHA>` (clone `REPO`);
- `VITE_API_BASE` and `VITE_WEB_ORIGIN` set to `<production origin>`;
- `-PemberVersionCode=15 -PemberVersionName=0.10.0-beta.7`;
- the APK copied to `~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk`;
- the signer compared with the published beta.6.1 APK (`~/preview/downloads/ember/ember-beta-0.10.0-beta.6.1.apk`).

Expected: package `app.ember.habits`, `versionCode='15'`, `versionName='0.10.0-beta.7'`, two identical `certificate SHA-256 digest` lines. Remove the build folder after.

### 2.3 Merge to main

Owner: Nico (a protected merge).

```bash
test ! -e ~/ember-autodeploy/production.enabled && echo "flag absent"
git fetch origin
git merge-base --is-ancestor origin/main <release SHA> && echo "fast-forward"
git push origin <release SHA>:refs/heads/main
```

Expected: `flag absent` (otherwise the timer deploys `main` at once; stop and ask Nico), `fast-forward`, a plain push. Then CI green on `<release SHA>` as in section 0.

### 2.4 Maintenance stop, migrate, deploy

Owner: Nico runs it (the auto-mode classifier refuses production deploys from an agent). Run the three blocks in one shell (the lock and the variables live in it), inside `tmux` or `screen` so a dropped connection keeps it, line by line, and stop at the first line that fails. The stop is one chained command, so it stops by itself at a failure.

The same steps as `tools/ember-release.sh` and the autodeploy, with one change: everything that doesn't need the database quiet runs before the stop, by hand as in 1.1 ("The deploy by hand": no upload, no remote test run, the extract and the image build before the stop). The release script can't do that today (it stops nothing, and its deploy runs the bot tests and builds the images inside the window); see [Requests to Hosting](#requests-to-hosting). Once Hosting ships them, this section goes back to one script call.

**Before the stop** (production still serves). This holds the autodeploy timer off (1.1, "The deploy by hand"), checks that `main` is the release, clones and archives it, keeps an archive and `:rollback` tags of the live version, extracts the release into `~/ember` after the engine's prune, and builds the new images under their compose tags and the migrator image:

```bash
exec 9>~/ember-autodeploy/lock && flock -n 9 && echo "timer held"
git -C ~/ember-autodeploy/src fetch -q origin '+refs/heads/main:refs/remotes/origin/main'
sha=$(git -C ~/ember-autodeploy/src rev-parse origin/main); short=${sha:0:7}
[ "$sha" = "$(git -C ~/ember-autodeploy/src rev-parse <release SHA>)" ] && echo "main is the release"
REPO=$(git -C ~/ember-autodeploy/src remote get-url origin)
work=$(mktemp -d)
git clone -q "$REPO" "$work/src" && git -C "$work/src" checkout -q <release SHA>
live=$(cat ~/ember/DEPLOYED_SHA) && mkdir -p ~/ember-cutover && git -C "$work/src" archive --format=tar.gz "$live" -o ~/ember-cutover/live-ember.tar.gz
git -C "$work/src" archive --format=tar.gz HEAD -o "$work/release.tar.gz"
for s in ember api; do [ "$(docker inspect -f '{{.ImageManifestDescriptor.Digest}}' ember-$s-1)" = "$(docker image inspect --platform linux/amd64 -f '{{.ID}}' ember-$s)" ] && docker tag ember-$s ember-$s:rollback && echo "ember-$s:rollback tagged" || echo "STOP: ember-$s-1 is not on ember-$s"; done
[ "$(docker inspect -f '{{.ImageManifestDescriptor.Digest}}' ember-lookout-sender-1)" = "$(docker inspect -f '{{.ImageManifestDescriptor.Digest}}' ember-api-1)" ] && echo "lookout sender on the API image"
cd ~/ember && rm -rf src tests docker web mobile tools && tar -xzf "$work/release.tar.gz"
nice -n 15 docker compose --profile api --profile lookout build -q ember api
nice -n 15 docker build -q -f "$work/src/docker/bot.Dockerfile" -t "ember-migrate:$short" "$work/src"
printf 'services:\n  ember:\n    image: ember-migrate:%s\n    pull_policy: never\n' "$short" > "$work/migrate.yml"
```

Expected: `timer held` (if nothing prints, the timer is running: wait and run the line again), `main is the release` (otherwise stop: 2.3 has not landed), `ember-ember:rollback tagged`, `ember-api:rollback tagged`, `lookout sender on the API image` (on `STOP` or a missing line, stop before the extract and give Nico the output), then the migrator's image id. `~/ember-cutover/live-ember.tar.gz` and the `:rollback` tags hold the version production runs (`DEPLOYED_SHA`, `02571f3`).

**The stop** (timed). The update flag goes on first, so phones say "Ember is updating" instead of "can't be reached". The old bot, API and Lookout sender stop before the dump, so nothing writes after it and no old code runs on the new schema:

```bash
t0=$(date +%s); dump=~/backups/ember/emberdb-$(date +%Y%m%d-%H%M)-pre-release-$short.dump
(cd <hosting repo> && tools/ember-updating.sh on) \
  && cd ~/ember && docker compose --profile api --profile lookout stop ember api lookout-sender \
  && [ -z "$(docker compose --profile api --profile lookout ps --status running --services ember api lookout-sender)" ] && echo "all three stopped" \
  && docker exec homeserver-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -Fc --exclude-table-data="$1" emberdb' sh 'public."LookoutDiagnostics"' > "$dump" && [ -s "$dump" ] && ls -l "$dump" \
  && docker compose -p ember-migrate -f docker-compose.yml -f docker-compose.override.yml -f "$work/migrate.yml" run --rm --no-deps ember --migrate-only \
  && docker compose --profile api --profile lookout up -d ember api lookout-sender \
  && timeout 300 sh -c 'until curl -fsS http://127.0.0.1:5080/health >/dev/null 2>&1; do sleep 1; done' \
  && echo "production outage $(( $(date +%s) - t0 )) s" || echo "FAILED after $(( $(date +%s) - t0 )) s"
```

Expected: `updating flag on`; `all three stopped`; a non-empty dump (the one from before the migration); the migrator applies #28's migration; `up -d` recreates the bot, API and Lookout sender on the new images; a `production outage <n> s` line close to 1.1's plus the dump. The flag expires by itself after 30 minutes.

**After:**

```bash
echo "$short" > ~/ember/DEPLOYED_SHA
(cd <hosting repo> && tools/ember-updating.sh off && tools/sync-ember-fallback.sh && tools/ember-updating.sh status)
docker rmi -f "ember-migrate:$short" >/dev/null; rm -rf "$work"
exec 9>&-
```

Expected: `updating flag off`, `fallback app synced: assets/index-….js`, `{"updating":false}`. `DEPLOYED_SHA` tells the timer that `main` is live, so it never deploys it again. The `:rollback` tags and `~/ember-cutover/live-ember.tar.gz` stay until 2.9 passes, so "Part 2 rollback" step 1 needs no rebuild; 2.10 removes them.

**If a line fails**, give Nico the output in every case. "Old version back" means `[ -s ~/ember-cutover/live-ember.tar.gz ] && cd ~/ember && rm -rf src tests docker web mobile tools && tar -xzf ~/ember-cutover/live-ember.tar.gz && docker tag ember-ember:rollback ember-ember && docker tag ember-api:rollback ember-api`: beta.6.1's source and images under the compose tags again, with no rebuild, so a later `docker compose up -d` can't start the release on the old schema. "Flag off" means `(cd <hosting repo> && tools/ember-updating.sh off)`.
- **Before the stop:** production still serves the old containers. If the extract ran, old version back.
- **The chain ended before `up -d`, and the history table (2.5) shows no new migration** (the flag, the stop, the dump or the migrator failed): start the old containers (`cd ~/ember && docker compose --profile api --profile lookout start ember api lookout-sender`; `start` keeps their images), flag off, then old version back.
- **The chain ended before `up -d`, after the migration:** the old containers can start the same way, since beta.6.1 runs on the migrated data (it ignores slot times; see "Part 2 rollback" for what its pill edits do). Nico decides between that, a fix and the rollback. Either way, flag off once the containers serve, and old version back when the old containers start.
- **`up -d` failed, or no `/health` within the 300 s:** `up -d` may already have replaced the old containers, so `start` has nothing to start. Look at `docker compose --profile api --profile lookout ps -a` and `docker logs --tail 50 ember-api-1`. Going back to beta.6.1: old version back, then `docker compose --profile api --profile lookout up -d ember api lookout-sender`, then flag off; the migration stays.

Then the cleanup of "After" without the `DEPLOYED_SHA` and fallback lines (the migrator image, `$work`, the lock). Keep the `:rollback` tags and the live archive until Nico has decided.

A fix makes a new SHA, which goes through 2.3 again; then run [Pill slot times SQL](#pill-slot-times-sql) once after it.

### 2.5 Confirm the migration

```bash
docker exec homeserver-postgres sh -c 'psql -U "$POSTGRES_USER" -d emberdb -tAc "SELECT \"MigrationId\" FROM \"__EFMigrationsHistory\" ORDER BY \"MigrationId\" DESC LIMIT 1"'
```

Expected: `20261210130000_AssignPillSlotTimes`. Then the production checks in [Pill slot times (#28)](#pill-slot-times-28): the counts, and [Pill slot times SQL](#pill-slot-times-sql) once, expecting `UPDATE 0` (the migration already covered every pill habit). A higher count means a beta.6.1 save slipped in; the statement just fixed those rows, so note the count and go on.

### 2.6 Check the API

```bash
cat ~/ember/DEPLOYED_SHA
curl -fsS http://127.0.0.1:5080/health; echo " rc=$?"
docker exec ember-api-1 sh -c 'echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"'
docker exec ember-api-1 dotnet --list-runtimes | grep AspNetCore
docker exec ember-ember-1 dotnet --list-runtimes | grep NETCore
for c in android/0.10.0-beta.6.1 web/0.10.0-beta.6 web/0.10.0-beta.7 android/0.10.0-beta.5; do
  printf '%s ' "$c"; curl -s -o /dev/null -w '%{http_code}\n' -H "X-Ember-Client: $c" http://127.0.0.1:5080/api/habits
done
(cd ~/ember && docker compose --profile api --profile lookout ps)
docker logs --tail 100 ember-ember-1 2>&1 | grep -iE 'error|exception' || echo "no errors in the bot's last 100 lines"
```

Expected: `<short SHA>`, `rc=0`, `0.10.0-beta.6 0.10.0-beta.6`, `Microsoft.AspNetCore.App 10.0.16`, `Microsoft.NETCore.App 10.0.16`, 401 for beta.6.1, beta.6 and beta.7, 426 for beta.5, `ember`, `api` and `lookout-sender` running, no bot errors. If a service is missing, `(cd ~/ember && docker compose --profile api --profile lookout up -d)`. No diagnostics probe on production: an upload would become a Lookout ticket; 1.5 proved the contract.

### 2.7 Publish the APK

Owner: Hosting, on Nico's go, only after 2.6 passes.

```bash
cd <hosting repo>
tools/publish-ember-apk.sh ~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk
```

Expected: `production signer 5cc4b00d` and `published app.ember.habits 0.10.0-beta.7 (15): <production origin>/download/ember-beta-0.10.0-beta.7.apk, sha256 ..., <bytes> bytes`. It refuses a versionCode not above 14, any key but the beta key, and a bundle that doesn't name `<production origin>`. If it fails only at its last step, the Worker deploy, `latest.json` is already published: run `tools/deploy-ember-fallback.sh` again, do not re-publish.

### 2.8 Gate Part 2 and the two phone checks

[beta7-release-gate.md](beta7-release-gate.md), steps 5 and 6: the production manifest and its APK, then the real beta.6.1 APK on Nico's phone takes the in-app offer and installs beta.7. Then the two phone checks of 1.9 (offline, server down) once on that phone with beta.7.

### 2.9 Production smoke

Owner: Nico, on `<production origin>`.

| Check | Expected |
|---|---|
| Sign out, then "Sign in with Discord" | Back in Ember, signed in |
| Open the site, signed in | "What's new" shows beta.7; the privacy policy notice shows once; Today shows the campfire; a check-in works |
| `/download` | "Version 0.10.0-beta.7", the size, and the APK's SHA-256 equal to 2.7 |
| Beta.7 on the phone | Today loads; Settings, "Help right now", the technical report preview opens (no need to send) |
| A pill habit, if Nico has one | The editor shows each slot's time; they match the reminder times it had on beta.6.1 |
| Discord | The bot shows online; `/habit list` answers; a reminder button still answers |

### 2.10 Ops checkout

```bash
REPO=$(git -C ~/ember-autodeploy/src remote get-url origin)
cd ~/ember-ops && git status --short && git fetch "$REPO" main && git merge --ff-only FETCH_HEAD && git rev-parse HEAD
```

Expected: no local changes, then `<release SHA>`. Only an `ops` test project changed since beta.6.1, so the ops container needs no rebuild.

Then remove `~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk` and the staging APKs once 2.8 passed, and beta.6.1's rollback copies once 2.9 passed: `docker rmi -f ember-ember:rollback ember-api:rollback; rm -f ~/ember-cutover/live-ember.tar.gz`.

### Part 2 rollback

Nico's go. Nothing to restore in the database: the pill slot migration stays applied (an older migrator only applies its own pending ids), and beta.6.1 reads the slots and ignores their `time`. The rollback restores no dump: that would lose every check-in since 2.4.

**Pill slot times while rolled back to `02571f32`.** Beta.6.1 keeps reminding from each pill habit's reminder times, so no reminder is lost. A pill habit edited there gets out of step with its slot times: a slot name edit drops the slot times, a reminder time edit leaves the old ones. Beta.7 reads such a row with its stored reminder times winning, so after a roll forward every reminder is right without any step. To also bring the stored slots in line, run [Pill slot times SQL](#pill-slot-times-sql) once after the roll forward (expect `UPDATE` with the number of pill habits edited while rolled back). It stores each slot's time where beta.7 already shows it: a slot keeps its time when the count of times is the same or its time is still set, so an evening-only slot whose time was edited on beta.6.1 stays evening. Only a slot name edit on beta.6.1, which dropped the slot times, brings that habit's times back from the top.

1. **Server back to beta.6.1.** Until 2.10 removes them, the `:rollback` tags and `~/ember-cutover/live-ember.tar.gz` make this a swap without a rebuild: "Old version back" from 2.4, then `docker compose --profile api --profile lookout up -d ember api lookout-sender` in `~/ember`. Without them, run the shim from a clean clone of `02571f32` (`beta6-cutover.md` 6.2, with `<release SHA>` replaced by `02571f32`; `ember-release.sh` and the timer refuse a rollback). Then:
   ```bash
   echo 02571f3 > ~/ember/DEPLOYED_SHA
   cd <hosting repo> && tools/sync-ember-fallback.sh
   ```
   Expected: `fallback app synced: assets/index-….js`, so the Worker's copy of the web app is beta.6.1's again. This also takes ASP.NET Core back to the version with the DoS issue; prefer a forward fix when the problem allows it.
2. **The data beyond pill slots.** Everything else beta.7 stores is on the device (the policy notice, folded let-go cards) or in a setting beta.6.1 already has ("Offer a note after check-in").
3. **The APK, only if it was published and is itself the problem.** Hosting copies `~/ember-cutover/latest-beta6.1.json` back to `latest.json` and `ember-beta-0.10.0-beta.6.1.apk` to the `ember-beta.apk` alias, then runs `tools/deploy-ember-fallback.sh` (as in `beta6-cutover.md` 10.2, step 7). Phones that installed beta.7 keep it: Android can't go down a versionCode.
4. **Who is affected.** Beta.7 phones keep working against beta.6.1, except "Send" on the technical report, which the old API refuses (400) because of the new events. Browsers on the beta.7 bundle keep working (`web/0.10.0-beta.7` is above the minimum). A pill box saved or created on a beta.7 phone or browser sends its slots together with the reminder times they give, so the old API reminds at the slot times (clearing every slot time stops the reminders). The old API drops the slot times themselves, so such a habit's slots show their times again only after the roll forward, placed from the top by the read rule and [Pill slot times SQL](#pill-slot-times-sql) as for a beta.6.1 slot name edit above.
5. **The Worker stays.** The new Worker serves beta.6.1 too: old clients read any maintenance answer as an update.
6. **Roll forward later.** Through 2.3 to 2.6 with the fixed SHA (the migration finds nothing pending), then [Pill slot times SQL](#pill-slot-times-sql) once, as above.
7. **Verify.**
   ```bash
   curl -fsS http://127.0.0.1:5080/health; echo " rc=$?"
   curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Ember-Client: android/0.10.0-beta.7' http://127.0.0.1:5080/api/habits
   curl -sS <production origin>/download/latest.json
   ```
   Expected: `rc=0`, 401, and the manifest you meant to leave (14 after step 3, else 15).

## Pill slot times (#28)

The migration `20261210130000_AssignPillSlotTimes` and API v1.39 are described in "What this release changes on the server"; what a rollback does with slot times, and the reconcile after a roll forward, in "Part 2 rollback". This section holds the data checks. All of them read only, except [Pill slot times SQL](#pill-slot-times-sql), which repairs rows that disagree and changes nothing on rows that agree.

The counts query, used on both databases:

```sql
SELECT count(*) AS pill_habits,
       count(*) FILTER (WHERE cardinality("ReminderTimes") > 0 AND "TimesPerDay" > 0) AS with_reminder_times,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jsonb_array_elements("PillSlots") AS e(slot)
                                      WHERE e.slot ->> 'time' IS NOT NULL)) AS with_slot_times
FROM "Habits" WHERE "Picture" = 1;
```

### Staging (1.1 and 1.6)

Owner: runner. First find staging's database without printing the connection string's password:

```bash
docker exec ember-staging-api-1 sh -c 'printf %s "$ConnectionStrings__DefaultConnection"' | tr ';' '\n' | grep -E '^(Host|Database)='
db=$(docker exec ember-staging-api-1 sh -c 'printf %s "$ConnectionStrings__DefaultConnection"' | tr ';' '\n' | sed -n 's/^Database=//p')
q() { docker exec -i homeserver-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$1" -tA -v ON_ERROR_STOP=1' sh "$db"; }
```

The `Host` line names the Postgres server; if it is not `homeserver-postgres`, use that container in `q`. Run a query as `q <<'SQL'`, the query, then a line `SQL`.

1. **Before the stop in 1.1:** the counts query through `q`, and one spot-check habit:
   ```sql
   SELECT "Id", "TimesPerDay", "ReminderTimes", "PillSlots" FROM "Habits"
   WHERE "Picture" = 1 AND cardinality("ReminderTimes") >= 2 ORDER BY "Id" LIMIT 1;
   ```
   Expected: `with_slot_times` 0 (no build before #28 stores a slot time). Note the counts and the habit's `Id`. If no row comes back, first make one in the staging web app (still the old version) with a synthetic account: a pill box with two slots, one named, and two reminder times; then run the query again.
2. **After 1.1:** the counts query again, and the spot-check habit by its `Id` (`... WHERE "Id" = '<Id>'`).
   Expected: `pill_habits` and `with_reminder_times` as before; `with_slot_times` equal to `with_reminder_times`. The spot-check habit keeps its slot names and notes, and its first slots carry its reminder times as `"time": "HH:mm"`, earliest first, one per slot up to its times per day.
3. **The re-run:** [Pill slot times SQL](#pill-slot-times-sql) through `q` (replace its first line with `q <<'SQL'`). Expected: `UPDATE 0`, and the counts unchanged. Run it a second time: `UPDATE 0` again.
4. **The smoke rows** in 1.7 use the spot-check habit.

### Production (2.5)

Owner: runner, read-only, after Nico's deploy:

```bash
qp() { docker exec -i homeserver-postgres sh -c 'psql -U "$POSTGRES_USER" -d emberdb -tA -v ON_ERROR_STOP=1'; }
```

1. The counts query through `qp`. Expected: `with_slot_times` equal to `with_reminder_times`.
2. [Pill slot times SQL](#pill-slot-times-sql) once, as written. Expected: `UPDATE 0`; a higher count means a beta.6.1 save slipped in before the stop, and the statement just fixed those rows: note the count and go on.

### Pill slot times SQL

`AssignPillSlotTimes.Sql` (`src/Ember.Core/Data/Migrations/20261210130000_AssignPillSlotTimes.cs`), word for word; a test keeps this copy equal to it. For every pill habit whose slot times disagree with its reminder times, it puts the reminder times on the slots where beta.7 already shows them (a slot keeps its own time where it can, else from the top), and leaves every other row alone.

```bash
docker exec -i homeserver-postgres sh -c 'psql -U "$POSTGRES_USER" -d emberdb -v ON_ERROR_STOP=1' <<'SQL'
UPDATE "Habits" AS h SET "PillSlots" = coalesce((
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'name', coalesce(h."PillSlots" -> (i - 1) ->> 'name', ''),
               'note', coalesce(h."PillSlots" -> (i - 1) ->> 'note', ''),
               'time', r.t[i])) ORDER BY i)
    FROM (SELECT greatest(h."TimesPerDay", 0) AS n) AS c
    CROSS JOIN LATERAL (
        SELECT coalesce(((SELECT array_agg(DISTINCT to_char(x, 'HH24:MI') ORDER BY to_char(x, 'HH24:MI'))
                          FROM unnest(h."ReminderTimes") AS x))[1:c.n], ARRAY[]::text[]) AS tt,
               ARRAY(SELECT h."PillSlots" -> (j - 1) ->> 'time' FROM generate_series(1, c.n) AS j ORDER BY j) AS st) AS a
    CROSS JOIN LATERAL (
        SELECT ARRAY(SELECT j FROM generate_series(1, c.n) AS j WHERE a.st[j] IS NOT NULL ORDER BY j) AS timed,
               ARRAY(SELECT CASE WHEN a.st[j] = ANY(a.tt) THEN a.st[j] END FROM generate_series(1, c.n) AS j ORDER BY j) AS kept) AS k
    CROSS JOIN LATERAL (
        SELECT ARRAY(SELECT x FROM unnest(a.tt) WITH ORDINALITY AS u(x, o)
                     WHERE x <> ALL(array_remove(k.kept, NULL)) ORDER BY o) AS rest) AS m
    CROSS JOIN LATERAL (
        SELECT ARRAY(SELECT coalesce(k.kept[j], m.rest[(SELECT count(*) FROM generate_series(1, j) AS g WHERE k.kept[g] IS NULL)::int])
                     FROM generate_series(1, c.n) AS j ORDER BY j) AS filled) AS f
    CROSS JOIN LATERAL (
        SELECT CASE
            WHEN cardinality(k.timed) = cardinality(a.tt)
                THEN ARRAY(SELECT a.tt[array_position(k.timed, j)] FROM generate_series(1, c.n) AS j ORDER BY j)
            WHEN coalesce((SELECT bool_and(q.v > q.p) FROM (SELECT u.v, lag(u.v) OVER (ORDER BY u.o) AS p
                           FROM unnest(f.filled) WITH ORDINALITY AS u(v, o) WHERE u.v IS NOT NULL) AS q), true)
                THEN f.filled
            ELSE a.tt END AS t) AS r
    CROSS JOIN LATERAL generate_series(1, greatest(
        (SELECT coalesce(max(e.n), 0)::int FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
         WHERE e.slot ->> 'name' <> '' OR e.slot ->> 'note' <> ''),
        (SELECT coalesce(max(u.o), 0)::int FROM unnest(r.t) WITH ORDINALITY AS u(v, o) WHERE u.v IS NOT NULL))) AS i
), '[]')
WHERE h."Picture" = 1 AND (
    ARRAY(SELECT e.slot ->> 'time' FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
          WHERE e.slot ->> 'time' IS NOT NULL ORDER BY e.n)
    IS DISTINCT FROM
    coalesce(((SELECT array_agg(DISTINCT to_char(x, 'HH24:MI') ORDER BY to_char(x, 'HH24:MI'))
               FROM unnest(h."ReminderTimes") AS x))[1:greatest(h."TimesPerDay", 0)], ARRAY[]::text[])
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
               WHERE e.n > h."TimesPerDay" AND e.slot ->> 'time' IS NOT NULL));
SQL
```

For staging, run it through `q` from "Staging" above (replace the first line with `q <<'SQL'`). Never print the staging connection string: it holds the database password.

## Requests to Hosting

What 1.1 and 2.4 do by hand because the scripts can't do it yet. None of it blocks beta.7.

1. **`tools/ember-release.sh` takes the stop itself, after the slow parts.** Today it stops nothing and migrates while the old bot and API serve. Wanted order: check `main`; clone; build the migrator and the release images; then flag on, stop `ember api lookout-sender`, dump, migrate, swap the containers, wait for `/health`, flag off, write `DEPLOYED_SHA`, sync the fallback. A release without migrations can skip the stop.
2. **The deploy engine splits into a prepare step and a swap step.** Prepare: archive, remote tests (skippable for a SHA whose CI is green; today `-SkipTests` skips only the local tests), prune, extract, `docker compose build`. Swap: `docker compose up -d`. Then 1.1 and 2.4 call the engine around the stop instead of doing its steps by hand. Its base64-over-ssh upload to the same host and the remote tests took most of the 742 s staging stop of the first beta.7 rehearsal.
3. **The staging autodeploy migrates before it starts the new API.** Today it runs the shim (which starts the new API), then `--migrate-only`, then an API restart.
4. **`UPDATE_MINUTES` follows the measured window** (2.0) after each release that stops the API.

## Not verified in this runbook

- The staging minimums and `COMPOSE_PROFILES` on staging (1.4 prints the minimums).
- That `dotnet --list-runtimes` exists in the runtime-only API image (the ASP.NET image ships the `dotnet` host; not run here).
- How long the production stop in 2.4 lasts. 1.1 measures it on staging; production adds the dump and the bot and Lookout sender restarts.
- That staging's database lives on `homeserver-postgres` ("Pill slot times (#28)", "Staging", prints the host).
- That Android keeps a Wi-Fi without internet as its network with mobile data off, so the app sees it as online (1.9, step 3).
- The Hosting branch states on the release day.

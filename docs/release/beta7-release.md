# Ember 0.10.0-beta.7 release

Release: `0.10.0-beta.7`, versionCode `15`. Outgoing production release: `main` at `02571f32` (beta.6.1, versionCode `14`).

Every command runs on the homeserver as `nico`, in Bash, unless a step says otherwise.

Placeholders:
- `<release SHA>`: the head of `origin/v2/next` that Part 1 tests. Part 2 deploys the same SHA.
- `<hosting repo>`: `~/Workspace/personal/hosting`.

Owners:
- **Nico** makes every go call, runs the production deploy and does the phone steps.
- **Agent** runs a step only after Nico's go for that step.

## Two-part gate

"Two-part gate" already has a meaning here: [beta7-release-gate.md](beta7-release-gate.md), from Nico's answers of 5 December, with Part 1 on staging before the production go and Part 2 with the real outgoing APK right after the production deploy. This runbook keeps that meaning and puts each gate part in its release part:

- **Part 1, "push test":** `test` moves to `<release SHA>`, staging deploys it, and the staging half of the gate runs.
- **Part 2, production:** after Nico's go, the API deploys first, then the APK is published, then the production half of the gate runs.

## What this release changes on the server

- **No migrations.** `src/Ember.Core/Data/Migrations` is unchanged since `02571f32` (newest is still `20261130090000_UseUuidIds`). The migrator in `tools/ember-release.sh` finds nothing to apply. CI's `migration-order` job passes trivially.
- **API contract v1.37 and v1.38, both additive** (`docs/contracts/api-v1.md`): `POST /api/diagnostics` leaves out launch events it doesn't know instead of refusing the upload (v1.37), and knows six new return events (v1.38: `resume_focus`, `resume_touch`, `resume_stop`, `resume_recovered`, `resume_stuck`, `resume_web`). Nothing else in the API changed.
- **ASP.NET Core 10.0.16** (packages and the .NET base images) for CVE-2026-136581 / GHSA-47j5-f64q-w7xc, a medium denial-of-service fix in ASP.NET Core. Nico chose to ship it with beta.7 rather than as a server-only hotfix.
- **Minimum versions stay** at `ANDROID_MIN_VERSION=0.10.0-beta.6` and `WEB_MIN_VERSION=0.10.0-beta.6`. No API change breaks a beta.6 or beta.6.1 client: the diagnostics changes only accept more, the web wire format is unchanged (`WIRE_VERSION` 2 in `web/src/sw-handlers.ts`), and the offline cache only gained an optional `routines` field that an older bundle ignores. Raising the Android minimum would put every beta.6.1 phone on the update screen for nothing.
- **Lookout** needs no change: its ingest checks only the event grammar (`TicketIngest.Diagnostics.cs` in the Lookout repo), which the new events follow.

## Release order: API before APK

Deploy the API, check it, then publish the APK. A beta.7 app sends the new return events in its technical report. A beta.6.1 server knows none of them and refuses the whole upload with 400, so "Send" would fail on every beta.7 phone until the API is deployed. The other way round is safe: a beta.6.1 app against the beta.7 API works exactly as before (the gate probes in 1.3 and 2.5 prove it).

The gate's old rule "publish the APK before or together with the server deploy" is for a release that raises the Android minimum. Beta.7 doesn't, so old apps reach the update through the banner, which checks on every return.

## 0. Preconditions

- [ ] **Release branch landed.** `v2/next-beta7-release` is merged into `v2/next`, and CI is green on `<release SHA>`:
  ```bash
  gh run list --repo Tzanto01/Ember --commit <release SHA> --json headSha,conclusion,status,workflowName
  ```
  Expected: the `CI` run shows `completed` and `success`.
- [ ] **Web version.** The newest release-notes entry is beta.7, so the web bundle sends `X-Ember-Client: web/0.10.0-beta.7`:
  ```bash
  git -C ~/ember-autodeploy/src fetch -q https://github.com/Tzanto01/Ember.git v2/next && git -C ~/ember-autodeploy/src show <release SHA>:web/public/release-notes.json | jq -r '.[0] | .version, .date'
  ```
  Expected: `0.10.0-beta.7`, then the release day. If production goes out on another day than `2026-12-10`, change the `date` on `v2/next` before Part 2 (it shows in "What's new").
- [ ] **Guide answers checked.** A reviewer read every guide answer against `02571f32..<release SHA>`, and the list is fixed (`AGENTS.md`, "In-app guide").
- [ ] **Hosting dependencies live**, each in Hosting's batch on Nico's go, through the hosting thread (`personal/hosting/CLAUDE.md`, "Reaching this thread"):
  - `fix/worker-cors-ember-client`: the fallback Worker's CORS preflight allows `X-Ember-Client`. Needed for gate step 7 and for the native "Application upgrade in progress" screen during any later deploy.
  - `feat/ember-staging-downloads`: the staging `/download/` lane, `publish-ember-apk.sh --staging` and the staging maintenance preflight. Needed for gate steps 2 to 4.
  As of 10 December both branches were not merged into the hosting `main`. Without the staging lane, Part 1 can still run 1.1 to 1.5, and gate steps 2 to 4 wait.
- [ ] **Privacy policy 3.14.** The policy describes the report's launch entries as "App-Starts". Beta.7 also records returns to the app and whether the screen showed something then (the in-app description already says so: `diagnostics.description`). Nico decides whether 3.14 needs a sentence before Part 2; a change goes through the legal process in `docs/legal/README.md`.

## Part 1: push test (staging)

### 1.1 Push test

Owner: Nico says "push test"; an agent may push under that go.

```bash
git fetch origin
git merge-base --is-ancestor origin/test <release SHA> && echo "fast-forward"
git push origin <release SHA>:refs/heads/test
```

Expected: `fast-forward`, and a plain push (never a force push). The staging autodeploy skips any commit that is not a descendant of the live staging SHA.

### 1.2 Staging deploys

`ember-autodeploy.timer` checks every 2 minutes. It deploys `origin/test` to `~/ember-staging`, then runs `--migrate-only` and restarts the API.

```bash
short=$(git rev-parse --short <release SHA>)
until [ "$(cat ~/ember-staging/DEPLOYED_SHA 2>/dev/null)" = "$short" ]; do sleep 30; grep -q "staging: FAILED $short" ~/ember-autodeploy/logs/autodeploy.log && break; done
tail -3 ~/ember-autodeploy/logs/autodeploy.log
```

Expected: `staging: live <short SHA>`. On `staging: FAILED`, read `~/ember-autodeploy/logs/staging-<short SHA>.log`; the previous staging version keeps running.

### 1.3 Check the staging API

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

### 1.4 Diagnostics on staging

A synthetic upload with one new beta.7 event and one event no server knows, from the repo root of a checkout at `<release SHA>`:

```bash
now=$(date -u +%Y-%m-%dT%H:%M:00Z)
jq --arg at "$now" '.version = "0.10.0-beta.7" | .installation = "stagingProbe0000000001" | .exits = []
  | .launches = [{at: $at, event: "resume_web ms=120 frame=true main=filled visible=true"}, {at: $at, event: "future_event ms=5"}]' \
  tests/fixtures/diagnostics/request.json \
| curl -sS -X POST -H 'Content-Type: application/json' -H 'X-Ember-Client: android/0.10.0-beta.7' --data-binary @- http://127.0.0.1:5081/api/diagnostics; echo
```

Expected: `{"ref":"EMB-…","dropped":1}`. A 400 means staging still runs an API before v1.38.

### 1.5 Staging smoke

Owner: Nico, or an agent with a synthetic staging account, in a browser on the staging origin (tailnet only, `hosting/README.md`, "Ember staging and auto-deploy"). Mail goes to staging's Mailpit.

| Check | Expected |
|---|---|
| Open the site | "What's new" shows the beta.7 notes |
| Sign up a new synthetic account | The consent page asks one question, with the full text behind "What exactly Ember saves and who sees it" |
| Today | The campfire next to the title, "New habit" in the For today header, two-row cards |
| Check in, then mark a low day | The check-in stays pressed and counts; a second tap clears it |
| A let-go habit | Tapping its name folds it; a reload keeps it folded |
| Settings | Privacy, Terms and Imprint at the end of the list; no footer |

### 1.6 Gate Part 1

Run [beta7-release-gate.md](beta7-release-gate.md), steps 1 to 4: two staging APKs (old `02571f32` as versionCode 14, candidate `<release SHA>` as 15), the staging manifest, and the in-app update on a test device. Then, if Hosting's staging maintenance 503 is live, step 7 on staging with the candidate installed.

### Part 1 rollback

Staging only, and nothing to restore: there is no migration. Fix forward on `v2/next` and push `test` again (1.1). To put staging back on an older SHA, run the shim from a clean clone of it with `EMBER_REMOTE_PATH="$HOME/ember-staging"` (`beta6-cutover.md` 6.2), because the timer never deploys a non-descendant.

## Part 2: production (after Nico's go)

Go needed for: the merge to `main`, the deploy, the APK build with the beta key, and the APK publish. Part 1 has passed.

### 2.1 Save the current manifest

```bash
mkdir -p ~/ember-cutover && curl -sS https://beta.ember-glow.app/download/latest.json -o ~/ember-cutover/latest-beta6.1.json && cat ~/ember-cutover/latest-beta6.1.json
```

Expected: `versionCode` 14, `versionName` `0.10.0-beta.6.1`. Keep it until beta.8 ships.

### 2.2 Build and check the APK

Before the deploy, so the publish in 2.6 follows the deploy at once. Follow `beta6-cutover.md` 2.3 and 2.4 with:
- the clean clone at `<release SHA>`;
- `-PemberVersionCode=15 -PemberVersionName=0.10.0-beta.7`;
- the APK copied to `~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk`;
- the signer compared with `~/preview/downloads/ember/ember-beta-0.10.0-beta.6.1.apk`.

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

### 2.4 Deploy the API

Owner: Nico runs it (the auto-mode classifier refuses production deploys from an agent). No maintenance stop: nothing migrates, and the fallback Worker answers while the containers restart.

```bash
cd ~/Workspace/personal/hosting
tools/ember-release.sh <release SHA>
```

Expected last line: `production live on <short SHA>`. The script checks `origin/main`, takes a dump into `~/backups/ember/`, runs the migrator (nothing to apply), then deploys. Its log is `~/ember-autodeploy/logs/production-<short SHA>.log`. If it fails, the previous version keeps running; give Nico the output.

### 2.5 Check the API

```bash
cat ~/ember/DEPLOYED_SHA
curl -fsS http://127.0.0.1:5080/health; echo " rc=$?"
docker exec ember-api-1 sh -c 'echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"'
docker exec ember-api-1 dotnet --list-runtimes | grep AspNetCore
for c in android/0.10.0-beta.6.1 web/0.10.0-beta.6 web/0.10.0-beta.7 android/0.10.0-beta.5; do
  printf '%s ' "$c"; curl -s -o /dev/null -w '%{http_code}\n' -H "X-Ember-Client: $c" http://127.0.0.1:5080/api/habits
done
(cd ~/ember && docker compose --profile api --profile lookout ps)
docker logs --tail 100 ember-ember-1 2>&1 | grep -iE 'error|exception' || echo "no errors in the bot's last 100 lines"
```

Expected: `<short SHA>`, `rc=0`, `0.10.0-beta.6 0.10.0-beta.6`, `Microsoft.AspNetCore.App 10.0.16`, 401 for beta.6.1, beta.6 and beta.7, 426 for beta.5, `ember`, `api` and `lookout-sender` running, no bot errors. No diagnostics probe on production: an upload would become a Lookout ticket; 1.4 proved the contract.

### 2.6 Publish the APK

Owner: the hosting thread, on Nico's go, only after 2.5 passes.

```bash
cd ~/Workspace/personal/hosting
tools/publish-ember-apk.sh ~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk
```

Expected: `published app.ember.habits 0.10.0-beta.7 (15): https://beta.ember-glow.app/download/ember-beta-0.10.0-beta.7.apk, sha256 ..., <bytes> bytes`. It refuses a versionCode not above 14 and a bundle that doesn't name `https://beta.ember-glow.app`.

### 2.7 Gate Part 2

[beta7-release-gate.md](beta7-release-gate.md), steps 5 and 6: the production manifest and its APK, then the real beta.6.1 APK on Nico's phone takes the in-app offer and installs beta.7.

### 2.8 Production smoke

Owner: Nico, on `https://beta.ember-glow.app`.

| Check | Expected |
|---|---|
| Open the site, signed in | "What's new" shows beta.7; Today shows the campfire; a check-in works |
| `/download` | "Version 0.10.0-beta.7", the size, and the APK's SHA-256 equal to 2.6 |
| Beta.7 on the phone | Today loads; Settings, "Help right now", the technical report preview opens (no need to send) |
| Discord | A reminder button still answers |

### 2.9 Ops checkout

```bash
cd ~/ember-ops && git status --short && git fetch https://github.com/Tzanto01/Ember.git main && git merge --ff-only FETCH_HEAD && git rev-parse HEAD
```

Expected: no local changes, then `<release SHA>`. Only an `ops` test project changed since beta.6.1, so the ops container needs no rebuild.

Then remove `~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk` once 2.7 passed.

### Part 2 rollback

Nico's go. Nothing to restore in the database: beta.7 adds no migration and stores nothing beta.6.1 can't read.

1. **Server back to beta.6.1.** Run the shim from a clean clone of `02571f32` (`beta6-cutover.md` 6.2, with `<release SHA>` replaced by `02571f32`; `ember-release.sh` and the timer refuse a rollback), then:
   ```bash
   echo 02571f3 > ~/ember/DEPLOYED_SHA
   ```
   This also takes ASP.NET Core back to the version with the DoS issue; prefer a forward fix when the problem allows it.
2. **The APK, only if it was published and is itself the problem.** The hosting thread copies `~/ember-cutover/latest-beta6.1.json` back to `latest.json` and `ember-beta-0.10.0-beta.6.1.apk` to the `ember-beta.apk` alias, then runs `tools/deploy-ember-fallback.sh` (as in `beta6-cutover.md` 10.2, step 7). Phones that installed beta.7 keep it: Android can't go down a versionCode.
3. **Who is affected.** Beta.7 phones keep working against beta.6.1, except "Send" on the technical report, which the old API refuses (400) because of the new events. Browsers on the beta.7 bundle keep working (`web/0.10.0-beta.7` is above the minimum).
4. **Verify.**
   ```bash
   curl -fsS http://127.0.0.1:5080/health; echo " rc=$?"
   curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Ember-Client: android/0.10.0-beta.7' http://127.0.0.1:5080/api/habits
   curl -sS https://beta.ember-glow.app/download/latest.json
   ```
   Expected: `rc=0`, 401, and the manifest you meant to leave (14 after step 2, else 15).

## Not verified in this runbook

- The staging minimums and `COMPOSE_PROFILES` on staging (1.3 prints the minimums).
- That `dotnet --list-runtimes` exists in the runtime-only API image (the ASP.NET image ships the `dotnet` host; not run here).
- The Hosting branch states after 10 December.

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

- **One data migration, `20261210130000_AssignPillSlotTimes` (#28, a time per pill slot).** It changes no schema: it puts each pill habit's reminder times on its slots from the top, in the `PillSlots` jsonb (`"time": "HH:mm"`). Row locks only, on pill habits with reminder times. Down is empty; beta.6.1 reads the slots and ignores `time`. The migration must run before the beta.7 API serves, and no beta.6.1 API or bot may save a pill habit between the migration and the new start (2.4 stops them first). Its SQL is `AssignPillSlotTimes.Sql`, copied in "Pill slot times SQL" below; it is safe to run again and does nothing on rows that already agree. Beta.7 also reads a row the migration missed correctly (the stored reminder times win), so a miss costs no reminder.
- **API contract v1.37 and v1.38, both additive** (`docs/contracts/api-v1.md`): `POST /api/diagnostics` leaves out launch events it doesn't know instead of refusing the upload (v1.37), and knows six new return events (v1.38: `resume_focus`, `resume_touch`, `resume_stop`, `resume_recovered`, `resume_stuck`, `resume_web`).
- **API contract v1.39, additive** (#28): each `pillSlots` entry has a `time`, and for a pills habit the slot times are its reminder times. A beta.6.1 app sends slots without `time`; the API then keeps each slot's time, so its renames, time edits and count changes keep the reminders (`PillSlotTimesApiTests` replays its bodies). The Discord bot's "set reminder" on a pill habit replaces all slot times with its one time, as for any habit.
- **ASP.NET Core 10.0.16** (packages and the .NET base images) for CVE-2026-136581 / GHSA-47j5-f64q-w7xc, a medium denial-of-service fix in ASP.NET Core. Nico chose to ship it with beta.7 rather than as a server-only hotfix.
- **The bot** gets the .NET 10.0.16 runtime image, Discord.Net 3.19.1 to 3.20.2, and a gentler weekly recap text in Discord (`WeeklySummary.cs`, `Strings*.resx`). The Discord.Net bump is the riskiest bot change; 2.5 and 2.8 check the bot.
- **Both API and bot** get the Npgsql EF Core provider 10.0.4 (was 10.0.3) and EF Core 10.0.16.
- **Minimum versions stay** at `ANDROID_MIN_VERSION=0.10.0-beta.6` and `WEB_MIN_VERSION=0.10.0-beta.6`. No API change breaks a beta.6 or beta.6.1 client: the diagnostics changes only accept more, the web wire format is unchanged (`WIRE_VERSION` 2 in `web/src/sw-handlers.ts`), and the offline cache only gained an optional `routines` field that an older bundle ignores. Raising the Android minimum would put every beta.6.1 phone on the update screen for nothing.
- **The fallback Worker** adds `reason` and `minutes` to its maintenance answer and serves `/_ops/updating` (2.0). The app tells an update, a server that is down and an offline device apart from it.
- **Lookout** needs no change: its ingest checks only the event grammar (`TicketIngest.Diagnostics.cs` in the Lookout repo), which the new events follow.

## Release order: API before APK

Deploy the API, check it, then publish the APK. A beta.7 app sends the new return events in its technical report. A beta.6.1 server knows none of them and refuses the whole upload with 400, so "Send" would fail on every beta.7 phone until the API is deployed. The other way round is safe: no endpoint a beta.6.1 app calls changed, and the gate probes in 1.3 and 2.5 show it still passes the version gate.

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
  Expected: `0.10.0-beta.7`, then the release day. If production goes out on another day than `2026-12-10`, change the `date` on `v2/next` before Part 1 (it shows in "What's new"). A change after Part 1 makes a new `<release SHA>`, and Part 1 runs again on it.
- [ ] **Guide answers checked.** A reviewer read every guide answer against `02571f32..<release SHA>`, and the list is fixed (`AGENTS.md`, "In-app guide").
- [ ] **Hosting dependencies live**, each in Hosting's batch on Nico's go, through the hosting thread (`personal/hosting/CLAUDE.md`, "Reaching this thread"):
  - `fix/worker-cors-ember-client`: the fallback Worker's CORS preflight allows `X-Ember-Client`. **Required before Part 2.** Without it the beta.7 app shows "Ember can't be reached" instead of "Application upgrade in progress" during a deploy, and the beta.7 release notes promise the latter.
  - `feat/ember-staging-downloads`: the staging `/download/` lane, `publish-ember-apk.sh --staging` and the staging maintenance preflight. Needed for gate steps 2 to 4.
  As of 10 December both branches were not merged into the hosting `main`. Without the staging lane, Part 1 can still run 1.1 to 1.5, and gate steps 2 to 4 wait.
- [ ] **Ops container runtime.** `ops/Dockerfile` uses the floating `aspnet:10.0` image, and `ember-ops` is an ASP.NET Core server too. Check its runtime:
  ```bash
  docker exec ember-ops dotnet --list-runtimes | grep AspNetCore
  ```
  Below `10.0.16`, rebuild it from `~/ember-ops` with a fresh base image (Nico's go): `BUILD_SHA=$(git -C ~/ember-ops rev-parse --short HEAD) docker compose -f ~/ember-ops/ops/compose.yml build --pull && BUILD_SHA=$(git -C ~/ember-ops rev-parse --short HEAD) docker compose -f ~/ember-ops/ops/compose.yml up -d`, then the health check of `beta6-cutover.md` section 7.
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
for i in $(seq 60); do
  [ "$(cat ~/ember-staging/DEPLOYED_SHA 2>/dev/null)" = "$short" ] && break
  grep -qE "staging: (FAILED|skip|checkout) $short" ~/ember-autodeploy/logs/autodeploy.log && break
  sleep 30
done
tail -3 ~/ember-autodeploy/logs/autodeploy.log
```

Expected: `staging: live <short SHA>` (the loop gives up after 30 minutes). On `staging: FAILED`, read `~/ember-autodeploy/logs/staging-<short SHA>.log`; the previous staging version keeps running. On `skip` (not a descendant of the live staging SHA) or `checkout ... failed`, stop and ask Nico.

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

First check that staging sends nothing to Lookout, so the upload never becomes a ticket: `(cd ~/ember-staging && docker compose ps --services)` lists no `lookout-sender`. If it does, skip 1.4; CI's `DiagnosticsTests` cover the contract.

Then a synthetic upload with one new beta.7 event and one event no server knows, from the repo root of a checkout at `<release SHA>`:

```bash
now=$(date -u +%Y-%m-%dT%H:%M:00Z)
jq --arg at "$now" '.version = "0.10.0-beta.7" | .installation = "stagingProbe0000000001" | .exits = []
  | .launches = [{at: $at, event: "resume_web ms=120 frame=true main=filled visible=true"}, {at: $at, event: "future_event ms=5"}]' \
  tests/fixtures/diagnostics/request.json \
| curl -sS -X POST -H 'Content-Type: application/json' -H 'X-Ember-Client: android/0.10.0-beta.7' --data-binary @- http://127.0.0.1:5081/api/diagnostics; echo
```

Expected: `{"ref":"EMB-…","dropped":1}`. `"dropped":2` means staging runs v1.37 without v1.38 (it drops `resume_web` too); a 400 means an API before v1.37.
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

Staging only, and nothing to restore: the migration only adds slot times that beta.6.1 ignores. After putting staging back on beta.6.1 and forward again, run "Pill slot times SQL" against the staging database once. Fix forward on `v2/next` and push `test` again (1.1). To put staging back on an older SHA, run the shim from a clean clone of it with `EMBER_REMOTE_PATH="$HOME/ember-staging"` (`beta6-cutover.md` 6.2), because the timer never deploys a non-descendant.

## Part 2: production (after Nico's go)

Go needed for: the fallback Worker deploy, the merge to `main`, the deploy, the APK build with the beta key, and the APK publish. Part 1 has passed.

### 2.0 Deploy the fallback Worker

Owner: the hosting thread, under Nico's production go (one approval, part of this go). It runs before any API, migration or APK step, so the release's own autodeploy can already set the update flag.

1. Hosting deploys the updated fallback Worker with Hosting's deploy script. While the origin is down, it answers `/api/*` with a `reason` (`updating` with `minutes`, or `unreachable`; `docs/contracts/api-v1.md`, "Fallback answer"), and it serves `/_ops/updating`.
2. Hosting checks the flag with `GET /_ops/updating`.

Expected: `{"updating":false}`. On anything else, stop before 2.1 and give Nico the output. Beta.7 also works with the old Worker: a maintenance answer without `reason` reads as an update.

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

Owner: Nico runs it (the auto-mode classifier refuses production deploys from an agent). The pill slot migration must not overlap a beta.6.1 save, so stop the old API and bot first; the fallback Worker answers while they are down. `ember-release.sh` then migrates with the release's own image and deploys, which starts the new containers.

```bash
(cd ~/ember && docker compose --profile api stop api ember)
cd ~/Workspace/personal/hosting
tools/ember-release.sh <release SHA>
```

Expected last line: `production live on <short SHA>`. The script checks `origin/main`, takes a dump into `~/backups/ember/`, runs the migrator (nothing to apply), then deploys. Its log is `~/ember-autodeploy/logs/production-<short SHA>.log`. If it fails, the previous version keeps running; give Nico the output.

"production live" also prints when the fallback Worker's copy of the web app failed to sync. Check it:

```bash
grep 'production: fallback' ~/ember-autodeploy/logs/autodeploy.log | tail -1
```

Expected: `production: fallback app synced`. On `FAILED`, run `tools/sync-ember-fallback.sh` in `<hosting repo>` and expect `fallback app synced: assets/index-….js`.

### 2.5 Check the API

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

Then run "Pill slot times SQL" once against production (it checks and repairs in one statement).

Expected: `<short SHA>`, `rc=0`, `0.10.0-beta.6 0.10.0-beta.6`, `Microsoft.AspNetCore.App 10.0.16`, `Microsoft.NETCore.App 10.0.16`, 401 for beta.6.1, beta.6 and beta.7, 426 for beta.5, `ember`, `api` and `lookout-sender` running, no bot errors, and `UPDATE 0` from the SQL (the migration already covered every pill habit). A higher count means a beta.6.1 save slipped in; the statement just fixed those rows, so note the count and go on. No diagnostics probe on production: an upload would become a Lookout ticket; 1.4 proved the contract.

### 2.6 Publish the APK

Owner: the hosting thread, on Nico's go, only after 2.5 passes.

```bash
cd ~/Workspace/personal/hosting
tools/publish-ember-apk.sh ~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk
```

Expected: `published app.ember.habits 0.10.0-beta.7 (15): https://beta.ember-glow.app/download/ember-beta-0.10.0-beta.7.apk, sha256 ..., <bytes> bytes`. It refuses a versionCode not above 14 and a bundle that doesn't name `https://beta.ember-glow.app`. If it fails only at its last step, the Worker deploy, `latest.json` is already published: run `tools/deploy-ember-fallback.sh` again, do not re-publish.

### 2.7 Gate Part 2

[beta7-release-gate.md](beta7-release-gate.md), steps 5 and 6: the production manifest and its APK, then the real beta.6.1 APK on Nico's phone takes the in-app offer and installs beta.7.

### 2.8 Production smoke

Owner: Nico, on `https://beta.ember-glow.app`.

| Check | Expected |
|---|---|
| Open the site, signed in | "What's new" shows beta.7; Today shows the campfire; a check-in works |
| `/download` | "Version 0.10.0-beta.7", the size, and the APK's SHA-256 equal to 2.6 |
| Beta.7 on the phone | Today loads; Settings, "Help right now", the technical report preview opens (no need to send) |
| Discord | The bot shows online; `/habit list` answers; a reminder button still answers |

### 2.9 Ops checkout

```bash
cd ~/ember-ops && git status --short && git fetch https://github.com/Tzanto01/Ember.git main && git merge --ff-only FETCH_HEAD && git rev-parse HEAD
```

Expected: no local changes, then `<release SHA>`. Only an `ops` test project changed since beta.6.1, so the ops container needs no rebuild.

Then remove `~/ember-apk-staging/ember-beta-0.10.0-beta.7.apk` once 2.7 passed.

### Part 2 rollback

Nico's go. Nothing to restore in the database: the pill slot migration stays applied (an older migrator only applies its own pending ids), and beta.6.1 reads the slots and ignores their `time`.

**Pill slot times while rolled back to `02571f32`.** Beta.6.1 keeps reminding from each pill habit's reminder times, so no reminder is lost. A pill habit edited there gets out of step with its slot times: a slot name edit drops the slot times, a reminder time edit leaves the old ones. Beta.7 reads such a row with its stored reminder times winning, so after a roll forward every reminder is right without any step. To also bring the stored slots in line, run "Pill slot times SQL" once after the roll forward (expect `UPDATE` with the number of pill habits edited while rolled back). It stores each slot's time where beta.7 already shows it: a slot keeps its time when the count of times is the same or its time is still set, so an evening-only slot whose time was edited on beta.6.1 stays evening. Only a slot name edit on beta.6.1, which dropped the slot times, brings that habit's times back from the top.

1. **Server back to beta.6.1.** Run the shim from a clean clone of `02571f32` (`beta6-cutover.md` 6.2, with `<release SHA>` replaced by `02571f32`; `ember-release.sh` and the timer refuse a rollback), then:
   ```bash
   echo 02571f3 > ~/ember/DEPLOYED_SHA
   cd ~/Workspace/personal/hosting && tools/sync-ember-fallback.sh
   ```
   Expected: `fallback app synced: assets/index-….js`, so the Worker's copy of the web app is beta.6.1's again. This also takes ASP.NET Core back to the version with the DoS issue; prefer a forward fix when the problem allows it.
2. **The APK, only if it was published and is itself the problem.** The hosting thread copies `~/ember-cutover/latest-beta6.1.json` back to `latest.json` and `ember-beta-0.10.0-beta.6.1.apk` to the `ember-beta.apk` alias, then runs `tools/deploy-ember-fallback.sh` (as in `beta6-cutover.md` 10.2, step 7). Phones that installed beta.7 keep it: Android can't go down a versionCode.
3. **Who is affected.** Beta.7 phones keep working against beta.6.1, except "Send" on the technical report, which the old API refuses (400) because of the new events. Browsers on the beta.7 bundle keep working (`web/0.10.0-beta.7` is above the minimum). A pill box saved or created on a beta.7 phone or browser sends its slots together with the reminder times they give, so the old API reminds at the slot times (clearing every slot time stops the reminders). The old API drops the slot times themselves, so such a habit's slots show their times again only after the roll forward, placed from the top by the read rule and "Pill slot times SQL" as for a beta.6.1 slot name edit above.
4. **Verify.**
   ```bash
   curl -fsS http://127.0.0.1:5080/health; echo " rc=$?"
   curl -s -o /dev/null -w '%{http_code}\n' -H 'X-Ember-Client: android/0.10.0-beta.7' http://127.0.0.1:5080/api/habits
   curl -sS https://beta.ember-glow.app/download/latest.json
   ```
   Expected: `rc=0`, 401, and the manifest you meant to leave (14 after step 2, else 15).

## Pill slot times SQL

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

For staging, the same with the staging database name (`docker exec ember-staging-api-1 sh -c 'echo $ConnectionStrings__DefaultConnection'` shows it).

## Not verified in this runbook

- That `deploy.ps1` (through `ember-autodeploy.sh`) starts the `api` and `ember` services 2.4 stopped. 2.5's `docker compose ps` shows it; if either is missing, `(cd ~/ember && docker compose --profile api up -d)`.

- The staging minimums and `COMPOSE_PROFILES` on staging (1.3 prints the minimums).
- That `dotnet --list-runtimes` exists in the runtime-only API image (the ASP.NET image ships the `dotnet` host; not run here).
- The Hosting branch states after 10 December.

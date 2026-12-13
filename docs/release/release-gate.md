# Ember release gate

The outgoing release must reach the in-app update offer against the new server. This gate proves it in two parts: Part 1 on staging before the production go, Part 2 with the real outgoing APK right after the production deploy and before announcing. It holds for every production go; the release's runbook (for example [0.11.0-beta.1-release.md](0.11.0-beta.1-release.md)) puts each step in its place.

Why two parts: a released APK has its server address built in (`env.apiBase` is the build-time `VITE_API_BASE`, `web/src/lib/env.ts`, the production origin for every published APK), and `parseManifest` accepts only an https update URL on that same origin (`web/src/lib/native/updater.ts`). So the real outgoing APK can never talk to staging. Part 1 uses staging builds of the outgoing and the candidate SHA; Part 2 uses the real artifact against production.

## Release-order rule

The server deploys before the APK is published, and a release that raises `Ember:Android:MinVersion` raises it only after the APK is published:

1. **Server first.** A new app may write fields an older server refuses (exports and backups are read strictly), so it never reaches users before its server.
2. **APK next.** `latest.json` names the new versionCode.
3. **Minimum last.** An app below the minimum gets 426 and shows its update screen. Apps from before beta.7 check the manifest only once on that screen, so the update must already be there when they land on it. The API reads the minimums at start, so raising them is a `.env` change and an API recreate.

A release that keeps the minimum skips step 3: old apps get the update banner, which checks again on every return to the app.

## Part 1: staging, before the go

1. **Server.** Read staging's minimums on the staging API container (`docker exec ember-staging-api-1 sh -c 'echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"'`). `curl` the staging origin without a session, with `X-Ember-Client: android/<outgoing versionName>`, on a gated route (`/api/habits`). With staging's minimums equal to the values production runs after the release: 426 when the release raises the minimum, 401 when it keeps it. Then the same request with the candidate's versionName: 401. An unauthenticated request is a valid probe: `ClientVersionGate` answers before rate limits and authentication (`src/Ember.Api/Hosting/ClientVersionGate.cs`). `/api/me` is exempt from the gate for Android, so it proves nothing here.

2. **Two staging APKs**, built on the homeserver, each from a fresh clone at its SHA, following the build block in `beta6-cutover.md` section 2.3 with these differences:
   - `VITE_API_BASE` and `VITE_WEB_ORIGIN` both set to the staging origin. It must be the one origin that serves both `/api/*` and `/download/`: `checkForUpdate` fetches `{apiBase}/download/latest.json`, and `parseManifest` accepts only an https APK url on that same origin.
   - Flavor `beta`, build type `release`, through `assembleBetaRelease` (as shipped).
   - Signed with the homeserver's Android debug key (`~/.android/debug.keystore`, alias `androiddebugkey`, the well-known debug password read from a temporary file), passed through the same `ORG_GRADLE_PROJECT_emberUpload*` properties. Never the beta release key, so these APKs can never install over a real Ember.
   - **Old:** the outgoing release SHA with its published versionCode and versionName (both must match the production `latest.json`; re-read it before building).
   - **Candidate:** the release SHA with its versionCode and versionName (the `VERSION` name, `beta-<major>.<minor>.<patch>` since beta-0.11.1), always above the old one. Pass both properties for both builds: `build.gradle` defaults to the newest release, which is wrong for the old one.
   - `nice -n 15`, Gradle `--max-workers=2`.
   - Check each APK's signer with `apksigner verify --print-certs`: expect the debug certificate (compare its SHA-256 with `keytool -list -v` on the debug keystore), never the beta release certificate. Remove the build folders after.

3. **Staging manifest.** The candidate APK and its `latest.json` go on the staging `/download/` lane through Hosting's `tools/publish-ember-apk.sh --staging`, which accepts only the debug key and a versionCode above the staging-published one. Check it before any device step:
   - `curl -sD -` on the staging `latest.json` shows `Cache-Control: no-cache`, `Access-Control-Allow-Origin: *`, the candidate's versionCode and an https `url` on the staging origin.
   - Download the APK at that `url` and compare its `sha256sum` and byte size with the manifest.

4. **Device**, only after step 3 passes. On a device or emulator that is not the homeserver (an emulator on the maintainer's PC or a spare phone; never the maintainer's daily phone, which has the release-signed app): install the old staging APK, or force-stop it if it was already installed, then sign in with a synthetic staging account and open it. Expect the in-app offer (in the banner, or on the update screen when the release raises the minimum); tap "Update now"; Android's installer opens; the app reopens as the candidate and Today loads. Then, with the candidate signed in, two manual checks, each after a force-stop:
   - **Airplane mode on:** the offline view ("You're offline, so this is what Ember saved on this device." above the cached Today, or "You may be offline" on the sign-in page).
   - **Airplane mode off, mobile data off, a Wi-Fi without internet:** the server-down copy ("Ember can't reach its server right now…" above the cached Today, or "The Ember server can't be reached right now" on the sign-in page), never the offline view.

   Record screenshots, and remove them after the check.

## Part 2: production, right after the deploy, before announcing

5. **Production manifest.** `curl -sD -` on the production `latest.json` (`<production origin>/download/latest.json`) shows `Cache-Control: no-cache` and the release's versionCode and versionName. Download the APK at its `url` and compare its `sha256sum` and byte size with the manifest.

6. **Real outgoing APK**, after step 5 passes (and, when the release raises the minimum, after the raise). On a phone with the real outgoing release APK (the maintainer's), force-stop Ember first, then open it. It gets the in-app offer and installs the release. This is the only check with the real artifact.

7. **Native maintenance check** (the native half of the "Ember is updating" screen). The fallback Worker's CORS preflight must allow `X-Ember-Client` (its Worker test lists it); without that, the app's preflight fails during a deploy and it shows "can't be reached" instead. During a deploy, a phone with beta.7 code or later (0.11.0-beta.1 is the first published one), opened cold, shows "Ember is updating" with "Waiting for the update to finish. Your habits are safe.", not "The Ember server can't be reached right now". No published app has this screen before 0.11.0-beta.1, so check it at the next production deploy after it, or on staging with the candidate installed and the staging maintenance 503 on.

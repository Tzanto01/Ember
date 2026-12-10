# Ember 0.10.0-beta.7 release gate

The outgoing release must reach the in-app update offer against the new server. This gate proves it in two parts: Part 1 on staging before the production go, Part 2 with the real outgoing APK right after the production deploy and before announcing. It holds for beta.7 and every later production go.

Why two parts: a released APK has its server address built in (`env.apiBase` is the build-time `VITE_API_BASE`, `web/src/lib/env.ts`, the production origin for every published APK), and `parseManifest` accepts only an https update URL on that same origin (`web/src/lib/native/updater.ts`). So the real outgoing APK can never talk to staging. Part 1 uses staging builds of the outgoing and the candidate SHA; Part 2 uses the real artifact against production.

## Release-order rule

A release that raises `Ember:Android:MinVersion` publishes the APK (`latest.json`) before or together with that server deploy, never after: apps from before beta.7 check the manifest only once on their update screen.

Beta.7 keeps the minimum, so old apps get the in-app offer through the update banner, which checks again on every return to the app. Its order is the other way round: deploy the API first, then publish the APK, because a beta.7 app's technical report carries events (contract v1.38) that a beta.6.1 server refuses. [beta7-release.md](beta7-release.md) has the steps.

## Part 1: staging, before the go

1. **Server.** First read staging's minimums on the staging API container (the `docker exec … echo "$Ember__Android__MinVersion $Ember__Web__MinVersion"` form from `beta6-cutover.md` section 8) and require them to equal the values production will run with beta.7. Then `curl` the staging origin without a session, with `X-Ember-Client: android/<outgoing versionName>`, on a gated route (`/api/habits`). **Pass only on 401.** A 426 `update_required` fails the gate, because beta.7 keeps the Android minimum. An unauthenticated request is a valid probe: `ClientVersionGate` answers before rate limits and authentication (`src/Ember.Api/Hosting/ClientVersionGate.cs`). `/api/me` is exempt from the gate for Android, so it proves nothing here; skip it. Control probe, when an Android minimum is set: the same request with a version below it must answer 426.

2. **Two staging APKs**, built on the homeserver, each from a fresh clone at its SHA, following the build block in `beta6-cutover.md` section 2.3 with these differences:
   - `VITE_API_BASE` and `VITE_WEB_ORIGIN` both set to the staging origin. It must be the one origin that serves both `/api/*` and `/download/`: `checkForUpdate` fetches `{apiBase}/download/latest.json`, and `parseManifest` accepts only an https APK url on that same origin.
   - Flavor `beta`, build type `release`, through `assembleBetaRelease` (as shipped).
   - Signed with the homeserver's Android debug key (`~/.android/debug.keystore`, alias `androiddebugkey`, the well-known debug password read from a temporary file), passed through the same `ORG_GRADLE_PROJECT_emberUpload*` properties. Never the beta release key, so these APKs can never install over a real Ember.
   - **Old:** the outgoing release SHA (beta.6.1, `02571f32`) with `-PemberVersionCode=14 -PemberVersionName=0.10.0-beta.6.1`. Both must match the production `latest.json`; re-read it before building.
   - **Candidate:** the beta.7 SHA with `-PemberVersionCode=15 -PemberVersionName=0.10.0-beta.7`, always above the old one. Pass both properties for both builds: `build.gradle` defaults to the newest release (15 and `0.10.0-beta.7`), which is wrong for the old one.
   - `nice -n 15`, Gradle `--max-workers=2`.
   - Check each APK's signer with `apksigner verify --print-certs`: expect the debug certificate (compare its SHA-256 with `keytool -list -v` on the debug keystore), never the beta release certificate. Remove the build folders after.

3. **Staging manifest.** The candidate APK and its `latest.json` go on the staging `/download/` lane through Hosting's `tools/publish-ember-apk.sh --staging`, which accepts only the debug key. Check it before any device step:
   - `curl -sD -` on the staging `latest.json` shows `Cache-Control: no-cache`, `Access-Control-Allow-Origin: *`, versionCode 15 and an https `url` on the staging origin.
   - Download the APK at that `url` and compare its `sha256sum` and byte size with the manifest.

4. **Device**, only after step 3 passes (the old app's banner checks on launch and on return, at most once an hour per process). On a device or emulator that is not the homeserver (an emulator on the maintainer's PC or a spare phone; never the maintainer's daily phone, which has the release-signed app): install the old staging APK, or force-stop it if it was already installed, then sign in with a synthetic staging account and open it. Expect the in-app offer in the banner; tap "Update now"; Android's installer opens; the app reopens as beta.7 and Today loads. Then, with the candidate signed in, two manual checks, each after a force-stop:
   - **Airplane mode on:** the offline view ("You're offline, so this is what Ember saved on this device." above the cached Today, or "You may be offline" on the sign-in page).
   - **Airplane mode off, mobile data off, a Wi-Fi without internet:** the server-down copy ("Ember can't reach its server right now…" above the cached Today, or "The Ember server can't be reached right now" on the sign-in page), never the offline view.

   Record screenshots, and remove them after the check.

## Part 2: production, right after the deploy, before announcing

5. **Production manifest.** `curl -sD -` on the production `latest.json` (`<production origin>/download/latest.json`) shows `Cache-Control: no-cache` and the beta.7 versionCode and versionName. Download the APK at its `url` and compare its `sha256sum` and byte size with the manifest.

6. **Real outgoing APK**, after step 5 passes. On a phone with the real outgoing release APK (the maintainer's), force-stop Ember first, then open it. It gets the in-app offer and installs beta.7. This is the only check with the real artifact.

7. **Native maintenance check** (the native half of the "Ember is updating" screen). Before the release, Hosting confirms that the fallback Worker's CORS preflight allows `X-Ember-Client` (its Worker test lists it); without that, the app's preflight fails during a deploy and it shows "can't be reached" instead. During a deploy, a phone with beta.7 or later, opened cold, shows "Ember is updating" with "Waiting for the update to finish. Your habits are safe.", not "The Ember server can't be reached right now". Beta.7 is the first app with this screen, so during the beta.7 deploy itself no phone can show it: check it on staging in Part 1 with the candidate installed and the staging maintenance 503 on, or at the next production deploy.

# Ember release checklist

The standing checklist the release skills follow: `release` for a normal release (`## Pre-release`, then `## Post-release`) and `release-hotfix` for a fix straight onto `main` (`## Hotfix`). Steps marked **(Nico)** are his; steps marked **(Hosting)** belong to the hosting side (homeserver deploy lanes, publish scripts, the production auto-deploy flag, the fallback Worker); unmarked steps are the agent's. The gate itself, with its commands and expected outputs, is [release-gate.md](release-gate.md).

Rules for every step: merge commits only (no squash, no rebase), no force pushes, no credentials or private hostnames in anything committed. Say "the staging origin" and "the production origin".

## Pre-release

1. [ ] Read `VERSION` on `staging`: that is the version being released. Find its milestone (named exactly like `VERSION`) and its release issue `Release <version>`.
2. [ ] Ask **(Nico)** for the next version's name (used in Post-release).
3. [ ] Check the feature freeze: the release issue carries the label `frozen`. If not, stop and ask **(Nico)** to set it; after the freeze only `bug` pull requests are merged.
4. [ ] Check that every issue in the milestone is closed or moved to the next milestone, and every pull request for this version is merged or moved. Then collect the release notes: read the `## Release note` section of every pull request merged into `staging` with this milestone (`gh pr list --repo Tzanto01/Ember --base staging --state merged --search "milestone:<version>" --json number,title,body --limit 200`). `none` adds nothing; for a pull request without the section, write the note from its issue if users notice the change. Add one entry at the top of `web/public/release-notes.json` with `version` spelled exactly like `VERSION` (the web build takes its version from this entry) and the intended date, English and German, and merge it through a pull request from `chore/release-notes-<version>` that touches only that file.
5. [ ] Confirm that `staging` CI is green on the release SHA and that the homeserver has deployed that SHA to staging **(Hosting)**.
6. [ ] Check that the newest entry of `web/public/release-notes.json` is this version with the intended date, and that its text matches the milestone's changes.
7. [ ] Check the Android version defaults in `mobile/android/app/build.gradle` (`emberVersionName`, `emberVersionCode`): versionName matches `VERSION` (named `beta-<major>.<minor>.<patch>` since beta-0.11.1, for example `beta-0.11.1`), versionCode is above the one in the production `latest.json`.
8. [ ] Decide the Android minimum: raised or kept (`Ember:Android:MinVersion`, `Ember:Web:MinVersion`). A raise follows the release-order rule in [release-gate.md](release-gate.md#release-order-rule) and is applied in Post-release step 6.
9. [ ] Guide re-read: a reviewer reads every in-app guide answer against the diff since the last release tag or deployed SHA and lists what is now wrong (`AGENTS.md`, "Release QA"); fix the list before the release.
10. [ ] New or changed German wording is written as carefully as possible; before the public release **(Nico)** reads all German once (`AGENTS.md`, "German wording").
11. [ ] For a public release (not a beta), run [public-release-checklist.md](public-release-checklist.md) too.
12. [ ] Build the old and the candidate staging APKs and publish the candidate to the staging download lane **(Hosting)**, as in [release-gate.md](release-gate.md#part-1-staging-before-the-go), steps 2 and 3.
13. [ ] Run release-gate Part 1 on staging: the server probe (step 1), the manifest check (step 3).
14. [ ] Device check of the update from the old to the candidate staging APK, plus the offline and server-down screens (release-gate step 4) **(Nico)**.
15. [ ] Staging smoke: sign in with a synthetic account, check the release's new features and a check-in on the staging origin.
16. [ ] Check the pending database migrations against the production schema; for anything destructive or slow, rehearse it on staging first.
17. [ ] Check that the production auto-deploy flag is on **(Hosting)**; if it is off, only **(Nico)** turns it on.
18. [ ] Take a database dump of production before the deploy and check that it lists (`pg_restore --list`); keep it outside the 35-day backup folder **(Hosting)**.
19. [ ] Open the pull request `staging` -> `main` titled `Release <version>`, linking the release issue and listing the milestone's changes.
20. [ ] Merge the pull request into `main` (a merge commit) **(Nico)**.

## Post-release

1. [ ] Check that the homeserver deployed the merged `main` SHA to production and the API and the bot report healthy **(Hosting)**.
2. [ ] Check the database migrations that ran (the API log, the migrations table) and apply any repair statements the release needs.
3. [ ] Production API check: unauthenticated probes with `X-Ember-Client` of the outgoing and the new version return the expected 401 or 426 (release-gate Part 1 step 1, against the production origin).
4. [ ] Publish the production APK and `latest.json` through the production lane **(Hosting)**; only after the server check passed (release order: server, APK, minimum).
5. [ ] Release-gate Part 2, step 5: production `latest.json` shows `Cache-Control: no-cache` and the new versionCode and versionName; the APK's `sha256sum` and size match.
6. [ ] If the release raises the minimum: raise `Ember:Android:MinVersion` and `Ember:Web:MinVersion` in the production `.env` and recreate the API, only after step 4 **(Hosting)**. Write each minimum exactly as the published name (`beta-0.11.1`, not `0.11.1-beta.1` or `0.11.1`): `beta-0.11.1` sorts below both, so either would send the new app a 426.
7. [ ] Release-gate Part 2, steps 6 and 7: the real outgoing APK gets the in-app offer and installs the release; the "Ember is updating" screen on a deploy where it applies **(Nico)**.
8. [ ] Production smoke: sign in, "What's new" shows the release, a check-in works, `/download` shows the version and the SHA-256, the bot answers **(Nico)**.
9. [ ] Create the branch `released/<version>` from `main` and push it.
10. [ ] Create the next milestone and its release issue `Release <next>` (label `release`) from the name Nico gave in Pre-release.
11. [ ] Bump `VERSION` on `staging` through a `chore/release-<next>` pull request and merge it.
12. [ ] Delete the work branches of the released pull requests.
13. [ ] Close the old milestone and the release issue `Release <version>`.
14. [ ] For every waiting pull request of the new version: `gh pr update-branch`, then merge it when checks are green.
15. [ ] Announce the release (Discord, the download page note, release notes) **(Nico)**, only after steps 5 to 8 passed.
16. [ ] Clean up: remove the staging APKs and test screenshots, and the rollback image tags and archives once **(Nico)** closes the rollback window **(Hosting)**.

## Hotfix

1. [ ] Take the branch Nico names or the fix he describes; create `hotfix/<slug>` from `main`.
2. [ ] Keep the change to the fix; add a regression test where there is a reachable path.
3. [ ] Check CI green on the hotfix branch; if its push started no `CI` run, start one with `gh workflow run ci.yml --ref hotfix/<slug>`. Its pull request into `main` runs CI again.
4. [ ] If the fix touches an in-app guide answer or release notes, update them (a release-notes entry and a patch version if an APK ships).
5. [ ] If an APK ships, set versionCode and versionName above the production ones and run the staging Part 1 checks of [release-gate.md](release-gate.md) that apply.
6. [ ] Take a database dump of production before the deploy and check that it lists **(Hosting)**.
7. [ ] Open the pull request `hotfix/<slug>` -> `main`; **(Nico)** merges it (a merge commit).
8. [ ] Check that the homeserver deployed the merged `main` SHA and the API and the bot are healthy **(Hosting)**.
9. [ ] Production check: the fix works on the production origin; if an APK shipped, publish it **(Hosting)** and run release-gate Part 2.
10. [ ] Merge `main` back into `staging` through a pull request whose head is `main` (a merge commit), and merge it once checks are green.
11. [ ] Delete `hotfix/<slug>` and tell **(Nico)** what shipped.

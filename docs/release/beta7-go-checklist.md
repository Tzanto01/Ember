# Beta.7 go checklist

One page for the production go of `0.10.0-beta.7` (versionCode 15). The commands and every expected output are in [beta7-release.md](beta7-release.md); the step numbers below are its sections. Outgoing production: `02571f32` (beta.6.1, versionCode 14).

## Ready for "release" when

- [ ] Part 1 passed on staging at `<release SHA>`: 1.1 to 1.9, including the two phone checks.
- [ ] CI green on `<release SHA>`; the beta.7 notes date is the release day.
- [ ] #28's section in the runbook is filled in, and its staging checks passed.
- [ ] Every guide answer read against `02571f32..<release SHA>`, and the list fixed.
- [ ] Nico has read the privacy policy change (3.14, Stand 10 December 2026).
- [ ] Hosting's `main` has the Worker CORS fix and the updating state (`/_ops/updating`, `tools/ember-updating.sh`).
- [ ] `ember-ops` runs ASP.NET Core 10.0.16 or newer (section 0).
- [ ] The runner built and checked the production APK (2.2), before the go: versionCode 15, beta key, bundle on the production origin. Nothing published.

## Nico says "release"

| # | Step | Who | Expected |
|---|---|---|---|
| 1 | 2.0 Deploy the fallback Worker | Hosting | `GET /_ops/updating` answers `{"updating":false}` |
| 2 | 2.1 Save the beta.6.1 manifest | Runner | versionCode 14 saved in `~/ember-cutover/` |
| 3 | 2.3 Merge `<release SHA>` to `main` | Nico | `fast-forward`, plain push, CI green |
| 4 | 2.4 `main` is the release; update flag on; stop bot, API and Lookout sender | Nico | `main is the release`, `updating flag on`; nothing running |
| 5 | 2.4 `tools/ember-release.sh <release SHA>` (dump, migrate, deploy) | Nico | `production live on <short SHA>`, healthy, flag off, fallback synced |
| 6 | 2.5 and 2.6 Migration and API checks | Runner | #28's migration id; 401 for beta.6 to beta.7, 426 for beta.5; runtimes 10.0.16; bot without errors |
| 7 | 2.7 Publish the APK (only after 6) | Hosting | `production signer 5cc4b00d`, `published … 0.10.0-beta.7 (15)` |
| 8 | 2.8 Gate Part 2 | Nico | Manifest 15 with a matching APK; his beta.6.1 phone takes the offer and runs beta.7 |
| 9 | 2.8 Two phone checks | Nico | See below |
| 10 | 2.9 Production smoke | Nico | Sign in with Discord, What's new, policy notice once, campfire, check-in, `/download`, pill times, the bot |
| 11 | 2.10 Ops checkout, clean up APKs | Runner | `~/ember-ops` at `<release SHA>` |

Stop at the first step that doesn't match and hand the output to Nico. The previous version keeps running, except after step 4: then the old containers stay stopped, and a same-SHA re-run of step 5 needs Hosting to clear `production.tried` first (runbook 2.4).

## The two phone checks

On beta.7, signed in, each after a force-stop of Ember:

1. **Airplane mode on.** Expected: the offline view ("You're offline, so this is what Ember saved on this device." or "You may be offline").
2. **Airplane mode off, mobile data off, a Wi-Fi without internet.** Expected: the server-down copy ("Ember can't reach its server right now…" or "The Ember server can't be reached right now"), not the offline view.

## Rollback (Nico's go)

1. Server back to `02571f32` with the shim from a clean clone, then `DEPLOYED_SHA` and the fallback sync (runbook, "Part 2 rollback", step 1). Nico runs it.
2. No dump restore. The schema stays migrated; run #28's reconcile step from its section.
3. Only if the APK itself is the problem: Hosting puts the beta.6.1 manifest and alias back. Phones on beta.7 keep it.
4. The Worker stays.
5. Verify: `/health` 200, beta.7 probe 401, the manifest you meant to leave.

After a rollback, beta.7 phones work except "Send" on the technical report (400) and what #28's section names.

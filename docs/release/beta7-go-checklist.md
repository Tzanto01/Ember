# Beta.7 go checklist

One page for the production go of `0.10.0-beta.7` (versionCode 15). The commands and every expected output are in [beta7-release.md](beta7-release.md); the step numbers below are its sections. Outgoing production: `02571f32` (beta.6.1, versionCode 14).

## Nico's preconditions

- [ ] **Nico reads the 3.14 privacy text** (`web/public/legal/datenschutzerklaerung.md`, Stand 10 December 2026). The text came from a legal-advisor read and the runner, not from his approval (`docs/legal/README.md`, question 41).
- [ ] **Hosting merges `feat/ember-updating-state`** (the Worker's `/_ops/updating`, `tools/ember-updating.sh`), so step 1 deploys it with the CORS fix. Without it, 2.4 has no update flag.

## Ready for "release" when

- [ ] Part 1 passed on staging at `<release SHA>`: 1.1 to 1.9, including the two phone checks.
- [ ] The staging outage from 1.1 is written down. Above about 60 s, Hosting has set the Worker's `UPDATE_MINUTES` to the production estimate (runbook 2.0), ready for step 1.
- [ ] CI green on `<release SHA>`; the beta.7 notes date is the release day.
- [ ] The pill slot checks on staging passed (1.6): counts before and after, `UPDATE 0` on the re-run, the spot-check habit.
- [ ] Every guide answer read against `02571f32..<release SHA>`, and the list fixed.
- [ ] Hosting's `main` has the Worker CORS fix.
- [ ] `ember-ops` runs ASP.NET Core 10.0.16 or newer (section 0).
- [ ] The runner built and checked the production APK (2.2), before the go: versionCode 15, beta key, bundle on the production origin. Nothing published.

## Nico says "release"

| # | Step | Who | Expected |
|---|---|---|---|
| 1 | 2.0 Deploy the fallback Worker (with the updating state and, if needed, the new `UPDATE_MINUTES`) | Hosting | `GET /_ops/updating` answers `{"updating":false}` |
| 2 | 2.1 Save the beta.6.1 manifest | Runner | versionCode 14 saved in `~/ember-cutover/` |
| 3 | 2.3 Merge `<release SHA>` to `main` | Nico | `fast-forward`, plain push, CI green |
| 4 | 2.4 Before the stop: hold the autodeploy timer, `main` is the release, clone, archives, `:rollback` tags, extract into `~/ember`, build the new images, migrator image | Nico | `timer held`, `main is the release`, the migrator's image id; production still serves on the old images |
| 5 | 2.4 The stop (one chained command): flag on, stop bot, API and Lookout sender, dump, migrate, `docker compose up -d`, `/health` | Nico | `updating flag on`, `all three stopped`, a dump, the migration applied, `production outage <n> s` close to staging's plus the dump |
| 6 | 2.4 After: `DEPLOYED_SHA`, flag off, fallback sync | Nico | `updating flag off`, `fallback app synced`, `{"updating":false}` |
| 7 | 2.5 and 2.6 Migration and API checks | Runner | `20261210130000_AssignPillSlotTimes`; slot-time counts equal; `UPDATE 0` from the pill slot SQL; 401 for beta.6 to beta.7, 426 for beta.5; runtimes 10.0.16; bot without errors |
| 8 | 2.7 Publish the APK (only after 7) | Hosting | `production signer 5cc4b00d`, `published … 0.10.0-beta.7 (15)` |
| 9 | 2.8 Gate Part 2 | Nico | Manifest 15 with a matching APK; his beta.6.1 phone takes the offer and runs beta.7 |
| 10 | 2.8 Two phone checks | Nico | See below |
| 11 | 2.9 Production smoke | Nico | Sign in with Discord, What's new, policy notice once, campfire, check-in, `/download`, pill times, the bot |
| 12 | 2.10 Ops checkout, clean up APKs and beta.6.1's rollback copies | Runner | `~/ember-ops` at `<release SHA>` |

Stop at the first step that doesn't match and hand the output to Nico. The previous version keeps running, except inside step 5: a failure there leaves the old containers stopped, and they can start again on the migrated data (beta.6.1 ignores slot times). A failure in step 4 after the extract, or in step 5, also needs the old version back (the live archive and the `:rollback` image tags, no rebuild); runbook 2.4 has the rollback for each point.

## The two phone checks

On beta.7, signed in, each after a force-stop of Ember:

1. **Airplane mode on.** Expected: the offline view ("You're offline, so this is what Ember saved on this device." or "You may be offline").
2. **Airplane mode off, mobile data off, a Wi-Fi without internet.** Expected: the server-down copy ("Ember can't reach its server right now…" or "The Ember server can't be reached right now"), not the offline view.

## Rollback (Nico's go)

1. Server back to `02571f32`: until step 12, "Old version back" from runbook 2.4 plus `up -d` (no rebuild); after it, the shim from a clean clone. Then `DEPLOYED_SHA` and the fallback sync (runbook, "Part 2 rollback", step 1). Nico runs it.
2. No dump restore. The pill slot migration stays applied; beta.6.1 ignores slot times and keeps every reminder. After the later roll forward, run "Pill slot times SQL" once (runbook).
3. Only if the APK itself is the problem: Hosting puts the beta.6.1 manifest and alias back. Phones on beta.7 keep it.
4. The Worker stays.
5. Verify: `/health` 200, beta.7 probe 401, the manifest you meant to leave.

After a rollback, beta.7 phones work except "Send" on the technical report (400); pill boxes saved there keep their reminders, and their slots show times again after the roll forward.

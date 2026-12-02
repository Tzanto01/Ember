# Landing steps 3 and 4 (UUID ids, data document v3) in beta.6

Branch `arch/step3`. It holds `v2/next` up to b2ad2b16 (the beta.6 release notes and the privacy policy of 30 November).

## What lands

- **Step 3, UUID record ids.**
  - Habits, routines and moods get UUIDv7 ids, and records from before the release get derived UUIDv8 ids.
  - An int id in a route or body gets `426 update_required`, contract v1.34.
  - The Discord bot reads legacy button ids.
  - The web app converts the data on the device at start.
  - The Android widget holds string ids.
- **Step 4, data document v3.**
  - One format for export, import and device backups, with CSV generated from it.
  - One `DataApply` for import and Discord merge.
  - v2 files get 426.
  - Contract v1.35.
  - Server import (`POST /api/me/import`) has no UI of its own: by design only the no-account to account upgrade uses it (`local/upgrade.ts`), and device backups restore on the device (`local/backup.ts`).

## Reverting

The two steps depend on each other: v3 carries UUIDs, and the v3 import keeps ids. They revert as one unit: the merges on `arch/step3` after 58b8e43d, first-parent `5fe9d8a0` through the last commit on `arch/step3` before it merges.

After the cutover the database can't be rolled back with git. Rolling back means restoring the pre-cutover dump, and only before the first write after reopening. These are one-way:
- notes re-sealed with UUID moods;
- converted device stores;
- Discord and push messages sent with UUIDs;
- files users downloaded.

## Checks

| Check | Result (on 0e36833c, plus the security fixes at 4eb522ba) |
| --- | --- |
| `dotnet test` Core | 767 passed (772 at 4eb522ba) |
| `dotnet test` API | 661 passed (663 at 4eb522ba) |
| vitest | 1982 passed (4eb522ba) |
| tsc, lint, `api:types:check`, build | pass |
| Kotlin unit tests, `assembleBetaDebug` | 175 passed, builds |
| Full Playwright (chromium, phone, visual) | 236 passed at 4eb522ba; 36 visual with no diffs. One stale spec (a digit-only habit id regex) is fixed and passes |

Reviews:
- Security, step 3 API and bot: SHIP. The one Low item is fixed in e8ad190a.
- Adversarial, step 3 web device migration: FIX FIRST, all 7 fixed (dd5b0e1b).
- Security, step 4 import and merge: FIX FIRST. 1 High and 4 Low are fixed (4eb522ba); the High was O(n²) apply with no date floor. One Low is accepted and documented in the contract: legacy v8 ids in an import reveal whether that record exists.

## Cutover (needs Nico's go)

Order matters. The exact commands are in [docs/release/beta6-cutover.md](../release/beta6-cutover.md), which changes this order where the server needs it (stop before the dump, minimums and the APK publish inside the window, bot service `ember`).

1. **Publish the beta.6 APK** (0.10.0-beta.6, versionCode 13, built from this branch) to the beta track, and wait until it can be installed. The old APK keeps working against the old server until step 6.
2. **Restore test (S7)** on a scratch copy of production inside `homeserver-postgres`:
   1. `pg_dump emberdb`, then `pg_restore` into a scratch database.
   2. Run the migrator against the scratch database and time it.
   3. Check aggregates only:
      - row counts per table;
      - the number of habits, routines and moods with their `LegacyId`;
      - Today-order keys all resolving;
      - bot-only accounts whose document fails merge validation, which a merge now refuses with 409.
   4. Drop the scratch database.
3. **Back up:** `pg_dump emberdb` on the server and keep it until beta.7.
4. **Maintenance stop:** stop `api` and `bot`. The migration takes `ACCESS EXCLUSIVE` on about 11 tables.
5. **Deploy** with `homeserver-deploy`. The migrator runs `UseUuidIds` with its longer timeout.
6. **Raise the minimum versions:** set `ANDROID_MIN_VERSION=0.10.0-beta.6` and `WEB_MIN_VERSION=0.10.0-beta.6` in the server `.env`, before `api` starts.
   - Why web too: a browser keeps running the beta.5 bundle its service worker cached until the user accepts "A new version is ready", and a plain refresh keeps that worker in control. The beta.5 bundle misreads UUIDs: edit pages say the habit is gone, and writes such as the Today order can send wrong ids. With the minimum, it gets 426 on every `/api` call instead, and its offline queue keeps those edits.
   - The beta.6 worker also takes over by itself (`WIRE_VERSION` 2 in `web/src/sw-handlers.ts`): the beta.5 worker stored no wire version, so the new one skips waiting, claims every window and reloads it. The minimum covers a browser whose new worker hasn't installed yet.
7. **Re-run the ops grants** so the dashboard role can't read `LegacyId`, then restart the ops container:
   `DASH_PW="$(cat ~/.config/ember-ops/ember_dashboard)" docker exec -i -e DASH_PW homeserver-postgres psql -U finvarex -d emberdb -f - < ops/sql/ember_dashboard.sql`
8. **Start** `api` and `bot`.
9. **Smoke test:**
   - sign in, open Today, check in;
   - open a habit's history through an old `/history/<digits>` link;
   - export JSON and CSV;
   - press a button on an old Discord reminder;
   - widget check-in on the new APK;
   - on an old APK: the update screen appears, and its offline edits stay on the phone;
   - in a browser still on beta.5: the next visit or refresh reloads it into beta.6 without the prompt.

## Privacy policy and release notes (beta.6)

Users see these changes:

- **Downloads (JSON and CSV):**
  - `formatVersion: 3`;
  - camelCase keys and enum spellings;
  - UUID ids, where records from before the release get derived ids;
  - a new `account` section (the Discord reminder preference is not in it yet: `AccountRecord` has no field for it);
  - CSV column changes, per the step 4 plan, "CSV".
- **Device backups:** written as v3; v2 backups can still be restored until the sunset.
- **Import:**
  - one at a time per account;
  - dates before 2020-01-01 are refused;
  - a re-upload must match the records the account already holds;
  - v2 files get "please update".
- **Linking a Discord account (merge):**
  - plain day notes on the same date are joined, target first, where before the target's note won;
  - encrypted notes, or joined notes over the length limit, keep the target's note, and the preview lists those dates;
  - the Discord account's data is checked first, and a merge is refused if it fails today's rules (S7 counts how many accounts that affects).
- **Moving from no-account to an account:** one upload that keeps the device's ids. With the private journal, everything is encrypted on the device first.

## Open

- **v2 sunset:** the proposal is 12 months after the public release (Nico).
- **A no-account user mid-upgrade across the release:** if the old app already sent its import, they see "already has habits". Their data is in the account and the device copy stays. There is no legacy path; the odds in the beta are close to zero.

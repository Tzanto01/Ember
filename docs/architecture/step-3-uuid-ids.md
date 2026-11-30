# Step 3: UUID ids (R3)

Plan for replacing server-made int ids with UUIDs for the records that leave the server. Source: `architecture-review-2026-11.md` R3 and section 9. Built on `v2/next-architecture`; ships together with step 4 (data document v3) as one release.

## Scope

| Records | Key after step 3 | Why |
| --- | --- | --- |
| Habit, Routine, Mood | `uuid`, assigned by whoever creates the record (client, bot or server) | Referenced across stores: Today order, routine membership, mood keys, files, Discord, widget |
| HabitLog, HabitSlip, MadeItDay, HabitNote, DayMark, DayNote | int key stays; `HabitId` becomes `uuid` | Identified by (habit, date) and never exported with their own id; step 5 replaces these tables |
| Push and reminder bookkeeping, destinations | int stays, foreign keys to habits and routines become `uuid` | Step 6 replaces them |
| Feedback, Lookout, Fireside | int stays | Server-only, never imported; ops and Lookout depend on them |

## Ids

- New records: UUIDv7. .NET `Guid.CreateVersion7()`; TS `uuidv7()` in `web/src/lib/ids.ts`. Keys are `ValueGeneratedNever()` and set in the Core command.
- Existing records: `LegacyId(kind, n)` is the first 16 bytes of `SHA-256("ember-legacy:{kind}:{n}")`, with the version nibble set to 8 and the RFC 9562 variant bits set (UUIDv8). One fixture, `docs/contracts/fixtures/legacy-ids-v1.json`, which C#, TS and the migration SQL all match. C# builds the Guid with `bigEndian: true`.
- Why derived and not stored: anything that still holds an old int (a Discord button, a queued offline edit, a push URL, a `custom:N` mood inside an encrypted note the server can't rewrite, a v2 file) computes the new id itself. No mapping table and no `legacyId` field on the wire.
- Wire form: lowercase dashed `D`. Old Kotlin `optLong` then returns 0 on a UUID instead of misreading an all-digit hex string.
- Create endpoints take an optional `id`:
  - It must be v7, otherwise 422.
  - The same user sending the same id gets the existing record back, so retries are idempotent.
  - An id owned by another account gets a generic 409.

## Database migration

One hand-written migration, run in one transaction with a temporary `pg_temp.legacy_uuid` function:

1. Drop the foreign keys to Habits, Routines and Moods.
2. For each parent table:
   - add a `uuid` column and backfill it with the derived value;
   - rename the int column to `LegacyId` and make it nullable without identity;
   - set the primary key on the uuid column.
3. For each child foreign key, swap the column the same way.
4. Recreate the unique indexes and the foreign keys with their cascade rules.
5. Rewrite the `TodayOrder` keys and the plaintext `custom:N` moods, keeping their order.
6. Run `ANALYZE`.

It takes `ACCESS EXCLUSIVE` on about 11 tables, so api and bot stop while it runs, and the migrator gets a longer command timeout.

`Down` restores the int keys from `LegacyId`. In production, rollback means restoring the dump before the first write after reopening. Truly one-way: re-sealed encrypted notes, converted device stores, Discord and push messages already sent with UUIDs, and files users have downloaded. `LegacyId` is dropped in step 5.

## Compatibility

The wire cutover goes out together with raising `ANDROID_MIN_VERSION`:

- **API routes and bodies:** an int id gets `426 update_required`, never 404, so offline queues keep their edits.
- **Discord bot:** parses legacy digits through `LegacyId`, so buttons on old messages keep working.
- **Web router:** redirects legacy ids to the UUID route.
- **Encrypted notes:** decrypting one resolves an old `custom:<digits>` mood.
- **On-device data:** the first device migration runner converts the offline queue, the habit cache, the widget's pending taps and the no-account store.

## Slices

| Slice | Owner | After | Content |
| --- | --- | --- | --- |
| S1 | backend | — | Contract v1.34, the legacy-id fixture, models, DbContext, the migration, `Rules/Ids.cs`, Core services, Today-order keys, mechanical changes to export, import and merge, `rules-v1.json` ids, Core tests, a migration up/down test |
| S2 | backend | S1 | Discord CustomIds, plus one `HabitRef.TryParse` for a UUID or legacy digits; golden with a legacy section |
| S3 | api | S1 | `{id:guid}` routes, DTOs, the int-id 426 rule, optional create ids with ownership checks, widget endpoints, OpenAPI regeneration, contract goldens |
| S6 | backend | S1 | Ops seeds and probes, plus a check that grants still hold |
| S4 | web | S3 | String ids, `ids.ts`, the device migration runner, router redirects, legacy mood resolution, guide re-stamps |
| S5 | mobile | S3 | Kotlin `Long` to `String` ids, tolerating old prefs, an old-APK check |
| S7 | department lead | all, plus step 4 | Restore test on a scratch copy of production inside `homeserver-postgres`: `pg_dump` into `pg_restore`, the migrator timed, aggregate checks only. Also counts the bot-only accounts whose document fails merge validation (a merge now validates first and refuses with 409). Needs Nico's go |

## Release (needs Nico's go)

- A `pg_dump` on the server.
- A short maintenance stop: api and bot are down while the migration runs.
- The restore test passes first.
- `ANDROID_MIN_VERSION` is raised to the build that understands UUIDs.

## Cutover steps (collected while building)

- After the migration, re-run the dashboard grant script (idempotent). The column rename moves any old grants on `Id` to `LegacyId`, and the script revokes them. Then restart the ops container:
  `DASH_PW="$(cat ~/.config/ember-ops/ember_dashboard)" docker exec -i -e DASH_PW homeserver-postgres psql -U finvarex -d emberdb -f - < ops/sql/ember_dashboard.sql`

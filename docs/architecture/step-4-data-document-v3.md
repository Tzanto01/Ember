# Step 4: data document v3 and merge as import (R5, R7)

Ships with step 3 (`step-3-uuid-ids.md`) as one release, which beta.6 waits for.

## Decisions

| Question | Decision | By |
| --- | --- | --- |
| CSV | Kept, generated from the v3 records | Nico, P2 |
| The same habit on the same day on both sides | Higher count wins; a done day stays done; notes from both sides are joined, target first | Nico, P3 |
| A note that is encrypted on either side, or a joined plain note over the length limit | The target's note stays, and the merge preview lists those dates before confirming | Nico, 2026-11-30 |
| v3 shape | Records mirror today's tables (`logs`, `slips`, `madeItDays`, `habitNotes`, `dayMarks`, `dayNotes`). Step 5 adds v4 with a pure v3→v4 converter | Lead (step 5's Entry/Day shape isn't designed yet) |
| Account state, sessions, consent, DM state, 2FA flag | Exported as a report-only `account` section that Apply never reads (Art. 15, decision D7) | Lead |
| Import into a non-empty account | As today, with one relaxation: the account may hold records the document also holds, so a retried upload is idempotent | Lead (no product widening) |
| v2 files | One pure `v2 → v3` converter in TypeScript (device restore and upgrade). The server answers v2 bodies with 426. Sunset is written in the contract (proposed: 12 months after the public release) | Lead |
| Pending-merge cookie | Stays until step 8; R9's Grant replaces it | Lead |
| `Section` | Two names: the v3 JSON path and today's CSV `record_type` (`made_it`, `habit`, ...), which stay unchanged | Lead, after D1a |
| `helps` | Exported as the stored envelope text, not parsed, so any stored value exports and round-trips | Lead, after D1a |
| `journalKey` and `helps` on Merge | Taken from the source only when the target has none; a journal conflict is refused before that | Lead, after D1a |
| Fireside links and warmth on Merge | Not part of the document; Merge moves them as today, before Apply | Lead, after D1a |
| `DiscordReminders` and its asked-at time | Added to `account` (Art. 15) | Lead, after D1a |
| Reading a v3 file | Strict: unknown members and a `formatVersion` other than 3 are refused | Lead, after D1a |

## Shape

`{ formatVersion: 3, settings, habits, routines, logs, slips, madeItDays, habitNotes, dayMarks, dayNotes, moods, journalKey, helps, account }`:
- camelCase keys, enums as camelCase strings, ISO dates, UUID strings;
- `settings` is the `UserSettings` record;
- encrypted values use `{ v, iv, ct }`.

These are never exported, as today: password hashes, email codes, push keys, session ids, widget-key hashes, Identity tokens, Fireside links/codes/warmth, reminder bookkeeping, Lookout rows.

The registry (`DataLifecycle`) replaces `MergeRule` and `MergeNote` with:
- `Section`: the v3 section and the CSV `record_type`;
- `MovesOnMerge`: rows not in the document that move to the target as they are.

## Apply(document, mode)

- **`Import`** is used for restore and upgrade.
  - Precondition as above. The file's settings and Today order apply, and limits apply.
  - An id owned by another account gets a generic 409, and nothing is written.
- **`Merge`** is used for Discord linking.
  - The target keeps its settings, and seen tips are combined. P3 applies, and plain moods with the same label are combined.
  - Ids are kept, so old Discord buttons still resolve.
  - Steps, in one transaction:
    1. Lock both users.
    2. Re-check "bot-only" through one Core predicate.
    3. Refuse a journal conflict.
    4. Build the source document.
    5. Move the Discord login and the `MovesOnMerge` rows.
    6. Delete the source.
    7. Apply.
    8. Set a new security stamp.
- **Both modes:**
  - Validate the whole document first, all or nothing, through `HabitValidation`, `SettingsValidation` and `JournalValidation` (which moves to Core).
  - Run in one transaction.
  - Never take a journal key from a file.

## CSV

Generic flattening of the v3 records: snake_case property paths as headers, and `record_type` from `Section`. The formula guard and the base64 exemption stay. Declared changes from today's CSV:
- Each record's own id column becomes `id`; ids are UUIDs.
- `cipher_version/iv/text` become `encrypted_v/iv/ct`.
- `reminder_time` becomes `reminder_times`.
- Account columns move to an `account` row.
- `let_go` and `low_day` become `letGo` and `lowDay`.
- The column order follows the records.
- `account_created_at` becomes `created_at`, `helps_encrypted` becomes `encrypted`, and feedback's `feedback_id` becomes `id` (still an int).

## Slices

| Slice | Owner | After | Content |
| --- | --- | --- | --- |
| D1a | backend | step 3 S1, S2 | v3 records and builder, `DocumentCsv`, registry columns, `ExportModule`, export goldens, guide re-stamp |
| D1b | backend | D1a | `DataApply`, `JournalValidation` to Core, Import and Merge rewritten; `MergeRule`, `MergeNote`, `ImportData` and `MergeMoodsAsync` deleted |
| A1 | api | D1b, step 3 S3 | `ImportEndpoints` down to about 50 lines with 426 for v2, export, merge endpoints, contract v1.35 "Data document v3", OpenAPI |
| W1 | web | A1, step 3 S4 | `lib/document/*` (v3 reader/writer, `v2ToV3`), `backup.ts`, `backend.ts`, `upgrade.ts` as one idempotent POST, locales, link-merge, e2e |

## Tests that must exist

- Applying the same document twice leaves the export byte-identical.
- An upgrade retry after a lost response creates one copy.
- P3 rules:
  - a higher count wins;
  - a done day stays done;
  - slips take the max count and combine reasons;
  - plain notes are joined, and joining again changes nothing;
  - encrypted or too-long notes keep the target's note and are listed.
- A foreign id gives 409 and writes nothing.
- A merge moves the login, keeps ids, rotates the stamp and refuses a journal conflict.
- A merge that fails halfway writes nothing.

## Privacy policy (beta.6, Ember Lead)

Users see these changes in their download:
- `formatVersion: 3`, camelCase keys, UUID ids (records from before the migration get derived ids), and camelCase enum spellings;
- an `account` section;
- the CSV changes above;
- device backups are written as v3, and v2 stays readable until the sunset;
- a merge now checks the Discord account's data first and refuses with 409 when it fails the rules a new record must meet (S7 counts how many production accounts that affects);
- a merge now joins plain day notes, where before the target's note won. It keeps the target's note for encrypted notes or notes over the length limit, and lists those dates first.

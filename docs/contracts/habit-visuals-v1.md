# Habit pictures contract v1.2 (API v1.39)

v1.2 (API v1.39), Nico on the pill box: "Honestly, separate time per slot, now. We still bring this into beta 7." Each pill box slot has its own optional reminder time, and a pill habit's reminder times are its slot times. See "Slot times (v1.2, API v1.39)".

Nico, 2026-11-28, on the habit visuals concept: "Both look conceptually good, build them as is please." A build habit can show an optional picture on Today that you tap to check in once. Taps, not real amounts; free; five pictures. This file is the contract for the data, the API, the stores and the export. `api-v1.md` v1.30 points here.

v1.1 (API v1.31), Nico on the pill box: "you'd need a way to customize each part of the widget (aka the 1st, 2nd, 3rd)". Each pill box slot gets an optional name the user types ("Morning", "With lunch", "Bedtime") and an optional short note ("Vitamin D, magnesium"). See "Pill slots (v1.1)".

## Inventory this builds on

- Multi-count check-ins: `Habit.TimesPerDay` (1 to `Limits.TimesPerDay` = 10, always 1 for weekly habits) and `HabitLog.Count`. A tap is `PUT /api/habits/{id}/days/{date} { count: current + 1 }`; "undo one" and a pill slot undo are the same call with a lower count. No new day endpoint.
- Optional habit field pattern: `Habit.TimerMinutes` (v1.28) end to end: entity, migration `AddHabitTimerMinutes`, `HabitValidation`, `HabitService.AddHabitAsync`/`EditHabitAsync`, `HabitDto`, export and import, web model, local store and backups.
- Enum pattern: `Habit.Kind` (integer column, lowercase string on the wire, snake case in export).
- Account preference pattern: one field on the `UserSettings` record (`CalmMode`, `OfferHabitNote`), through `GET`/`PATCH /api/me`, `SettingsChange` and `SettingsValidation` in Core, the export `settings` record, `LocalProfile`.
- Tips: `tip-slot.tsx` and `lib/tips.ts` choose one tip at a time; the per-user `TipsSeen` list is not per habit, so the "asked once" answer lives on the habit.

## Habit fields

| Field (C# / JSON / export) | Type | Default | Meaning |
| --- | --- | --- | --- |
| `Picture` / `picture` / `picture` | `HabitPicture?` stored as nullable integer; wire `"bottle" \| "pills" \| "kindling" \| "shelf" \| "trail" \| null` | null (plain) | The picture Today shows. Integer values: Bottle 0, Pills 1, Kindling 2, Shelf 3, Trail 4. |
| `PortionAmount` / `portionAmount` / `portion_amount` | `int?` | null | What one tap means, in the canonical unit below. |
| `PortionUnit` / `portionUnit` / `portion_unit` | `PortionUnit?` stored as nullable integer; wire `"ml" \| "min" \| "pages" \| "m" \| null` | null | Milliliters 0, Minutes 1, Pages 2, Meters 3. |
| `PictureOfferAnswered` / `pictureOfferAnswered` / `picture_offer_answered` | `bool`, not null | false | The picture offer for this habit was answered (either way); it is never offered again on any device. |
| `PillSlots` / `pillSlots` / `pill_slots` | `List<PillSlot>` (`{ name, note, time? }`) stored as `jsonb`, not null | empty | v1.1: the pill box slot names and notes; see "Pill slots (v1.1)". v1.2: each slot's optional reminder time; see "Slot times (v1.2, API v1.39)". |

Portion rules (the server enforces them; amount and unit are always set together or both null):

| Picture | Allowed units | Amount range | Default when the picture is set without a portion |
| --- | --- | --- | --- |
| `bottle` | `ml` | 50 to 2000 | 250 ml |
| `shelf` | `min`, `pages` | min 1 to 240, pages 1 to 500 | 15 min |
| `trail` | `min`, `m` | min 1 to 240, m 100 to 50000 | 10 min |
| `pills`, `kindling` | none | none | none (a portion sent for them → 400) |

- Canonical units are stored; imperial is display only. Trail distance is stored in meters and shown as km or mi.
- Let-go habits never have a picture or portion: any `picture` or `portionAmount` for one → 400 `validation` "Never set for let-go habits." `pictureOfferAnswered` may be set on any habit.
- Weekly habits may have a picture; Today shows one tap of one.

## API

Habit read (`GET /api/habits`, `GET /api/habits/{id}`, create and patch responses): `HabitDto` gains `picture`, `portionAmount`, `portionUnit`, `pictureOfferAnswered`, in that order after `timerMinutes`. A let-go habit always has `picture`, `portionAmount` and `portionUnit` null.

`POST /api/habits` accepts optional `picture`, `portionAmount`, `portionUnit`, `pictureOfferAnswered` (missing: null, null, null, false). A picture without a portion gets the default portion above.

`PATCH /api/habits/{id}`:

- `picture` (a kind) sets the picture. With it, `portionAmount` + `portionUnit` set the portion. Without them: the same picture as now keeps the current portion (an edit form that resends the whole body loses nothing); a different picture gets that picture's default portion (null for `pills` and `kindling`), so switching pictures never leaves a portion of the wrong kind.
- `portionAmount` + `portionUnit` without `picture` change the portion of the current picture; for a habit without a picture, or one whose picture takes none → 400 on `portionAmount`.
- `clearPicture: true` removes the picture and the portion. It is the only way to clear: `picture: null` is the same as a missing field. `clearPicture` together with `picture` or a portion → 400 `validation` on `picture` ("Can't be combined with clearPicture."). `clearPicture` on a habit without a picture, or on a let-go habit, changes nothing.
- `pictureOfferAnswered: true` records the answer. `false` is accepted and changes nothing (the answer is never taken back).
- Missing fields keep their values, so old clients keep the picture.
- No consent is needed for these fields, as for the schedule and the timer.
- Atomic: the endpoint checks every picture rule against the habit's kind and current picture before its first write (the schedule write comes first today), so a rejected PATCH writes nothing. The picture is written through extra optional parameters on `HabitService.EditHabitAsync` (and `AddHabitAsync` on create).

Validation errors are `400 validation` with the field name as the key, nothing written:

- `picture`: unknown kind → "Must be one of bottle, pills, kindling, shelf, trail."
- Checked in this order, first failure only: picture kind; unknown unit name → on `portionUnit` "Must be one of ml, min, pages, m."; let-go; for `pills`/`kindling` any portion field → on `portionAmount` "Pills and kindling have no portion."; only one of amount and unit sent → on `portionAmount` "Send portionAmount and portionUnit together."; a portion for a habit without a picture → on `portionAmount` "Choose a picture first."; unit not allowed for the picture → on `portionUnit` "Must be ml for bottle." / "Must be min or pages for shelf." / "Must be min or m for trail."; out of range → on `portionAmount` "Must be between {min} and {max}."
- A value of the wrong JSON type is an unreadable body → 400, like any other field.

The rules live in one Core class, `Ember.Core.Rules.PictureRules` (like `LetGoRules`): the allowed units, ranges, defaults, and a `ThrowIfInvalid` that `HabitService` calls. `HabitValidation` (API errors), the import path (which builds `Habit` entities directly in `ImportEndpoints`) and the service all use it, so no path can write an invalid combination. The shared rules fixtures (`RulesFixtureTests` and web `rules-parity.test.ts`) get the picture cases so the web's local copy cannot drift; the cases live in `docs/contracts/fixtures/pictures-v1.json` (a let-go error goes on `picture` when one is sent, else on `portionAmount`).

## Account preferences

| Field (C# / JSON / export) | Type | Default | Meaning |
| --- | --- | --- | --- |
| `SuggestPictures` / `suggestPictures` / `suggest_pictures` | `bool`, not null | true | "Suggest pictures for habits". Off stops the new-habit offer and the Today tip. Pictures already chosen stay. |
| `Units` / `units` / `units` | `UnitSystem` stored as integer, not null; wire `"metric" \| "imperial"` | metric (0); imperial 1 | How portions and totals are shown. Display only. |

`GET /api/me` gains both. `PATCH /api/me` accepts `suggestPictures?` and `units?` (missing: unchanged; another `units` value → 400 `validation` on `units`, "Must be metric or imperial.").

## Export and import (format v2, additive)

- JSON `habits[]`: `picture` (string or null), `portion_amount`, `portion_unit` (string or null), `picture_offer_answered`, after `timer_minutes`. Enum values on export: the wire strings above.
- JSON `settings`: `suggest_pictures`, `units`.
- CSV `habit` rows: columns `picture`, `portion_amount`, `portion_unit`, `picture_offer_answered` right after `timer_minutes`; the settings row gets `suggest_pictures`, `units`.
- Import (`POST /api/me/import`, backups): all optional (habit fields missing: null/false; settings fields nullable, null leaves the account's value, so a new account keeps true/metric), same checks as the API, errors on `habits[i].picture`, `habits[i].portion_amount`, `habits[i].portion_unit`, `settings.units`. Account merge moves habits with their picture fields; the signed-in account's settings win as for the other settings.

## Migration

One migration `AddHabitPictures`: `Habits` gains nullable integer `Picture`, `PortionAmount`, `PortionUnit` and `PictureOfferAnswered boolean NOT NULL DEFAULT false`; `AspNetUsers` gains `SuggestPictures boolean NOT NULL DEFAULT true` (existing accounts get the preference on, as the concept wants) and `Units integer NOT NULL DEFAULT 0`. The EF model sets the same defaults (`HasDefaultValue`) so new rows match. `PostgresMigrationTests` covers the defaults on existing rows. With the preference on, every existing matching habit becomes tip eligible at once; the tip still shows one habit at a time under the existing tip pacing.

## Web

- `models.ts` `Habit` gains optional `picture?: HabitPicture | null`, `portionAmount?: number | null`, `portionUnit?: PortionUnit | null`, `pictureOfferAnswered?: boolean` (missing from older servers and caches: plain, not answered). `HabitPicture = 'bottle' | 'pills' | 'kindling' | 'shelf' | 'trail'`, `PortionUnit = 'ml' | 'min' | 'pages' | 'm'`. Create and patch bodies take the API fields above, patch also `clearPicture`.
- `Me` gains `suggestPictures?: boolean` (missing: true) and `units?: 'metric' | 'imperial'` (missing: metric); `MePatch` takes both.
- Local no-account store: `LocalHabit` gets the same four fields, `LocalProfile` the two preferences, with the same rules in `lib/local/backend.ts` (mirroring the limits in `lib/local/limits.ts`). Backups carry the habit fields (the preferences stay out of local backups, like `calmMode`; moving into an account sends them with `PATCH /api/me`); older backups restore as plain and not answered; moving device data into an account sends them.
- Conversion (display only): 1 US fl oz = 29.5735 ml, 1 mi = 1609.344 m. Metric shows ml below 1000 and L with up to two decimals above ("1.25 L"); km with one decimal. Imperial shows whole fl oz and mi with one decimal. A portion typed in fl oz or mi is converted to whole ml or m and stored canonically.
- Goal from a target (form only, daily and weekdays habits; hidden for weekly): a bottle offers a daily goal (default 2 L) and a portion (default 250 ml) and sets the form's existing `timesPerDay` field to `ceil(goal / portion)`. The goal itself is not stored; the edit form shows it as `timesPerDay × portion`. Above 10 taps the form keeps 10 and says so, suggesting a bigger portion (for example 3 L needs 300 ml or more per tap). The text under it states the real total when rounding changes it ("7 taps, 2.1 L"). On edit it changes `timesPerDay` exactly as typing the number does today, with the same existing behavior for past days.

## Today behavior (web and Android, one code path)

- The picture replaces nothing: the row keeps its name, check button and undo-one; the picture sits beside them like `TimerControl`. Paused habits and let-go habits show no picture.
- **Tap** on the picture = one check-in: `count + 1`, never above `timesPerDay`. At `timesPerDay` the picture is full and a tap does nothing but say so in its label. Every count the client sends is clamped to 0 to `timesPerDay` before it is sent or queued offline (`offline-queue.ts` drops 400s).
- **Bottle hold** (press and hold about 500 ms, or a separate small "More" button that is in the tab order, for keyboard and screen readers): a small picker with `+1`, `+2`, `+3` portions labelled in the display unit ("+250 ml", "+500 ml", "+750 ml"), only those that fit what's left, and Close. Escape closes it and returns focus. One choice sends one count write.
- **Pill box**: `timesPerDay` slots. Slot `i` with a non-empty `pillSlots[i].name` (v1.1) is labelled with that name and shows its note, if any; the other slots are labelled with their own `time` (v1.2, locale time format) when they have one, otherwise ordinals ("1st, 2nd, 3rd" / "1., 2., 3."). Before v1.2 a slot without a name took the habit's reminder time `i` when `reminderTimes.length === timesPerDay`; times that rise from slot to slot keep that older label right. A slot named by `pillSlots[i].name` shows its `time` with it ("8:00 AM, Morning"). A tap names the slot it ticks (API v1.42, `slots`): the next open slot is taken, the last taken slot is taken back with an "Undo" toast, and a tap on any other slot changes nothing and says why. Each slot is a toggle button with `aria-pressed`; the page announces "Morning taken, 1 of 2. Next: Evening.".
- **Kindling, shelf, trail**: one tap = one check-in, as above.
- **Text progress**, always visible, `aria-live="polite"`: `"{count} of {timesPerDay}"`, plus the total for pictures with a portion: bottle `"5 of 8, 1.25 L"`, shelf `"2 of 3, 30 min"` or `"2 of 3, 40 pages"`, trail `"1 of 2, 10 min"` or `"1 of 2, 1.5 km"`. Pills and kindling show the count only. The total is converted once from `count × portion` in the canonical unit, never per tap (4 × 250 ml = 1000 ml = "1 L" = "34 fl oz"). Metric volume: ml below 1000, else L with up to two decimals, trailing zeros dropped ("1 L", "1.25 L"). Metric distance: m below 1000 rounded to 10 m, else km with one decimal. Imperial volume: whole fl oz. Imperial distance: mi with two decimals below 1 mi, one decimal above.
- **Label**: the picture button's accessible name says what it is, the progress and what a tap does ("Drink water, 5 of 8 glasses. Add 250 ml.").
- A new day starts at zero without any comment; nothing drains, wilts or empties. Calm mode and reduced motion: no fill or grow transition, calm color tokens. Never color only.

## Offers

- **Keywords** (on device, `web/src/lib/habit-visuals/keywords.ts`, EN and DE, nothing sent): bottle: water, drink, hydrate, wasser, trinken; pills: pill, tablet, medication, meds, vitamin, tablette, medikament; shelf: read, book, lesen, buch; trail: walk, run, steps, hike, spazieren, laufen, gehen. Matching: the name lowercased and split into words on anything that is not a letter; a keyword of 4 letters or fewer matches a whole word, alone or with one of the endings s, es, ed, er, ers, ing; before a vowel ending the last letter may double or a final e drop ("run" matches "running" and "runner", "hike" matches "hiking", "read" doesn't match "ready", "pill" doesn't match "pillow"). A longer keyword matches anywhere in a word (German compounds: "spazierengehen", "Wassertrinken"). Checked in the order bottle, pills, shelf, trail; first match wins. Kindling is never offered.
- **New habit**: when `suggestPictures` is on, the kind is build, the picture is still plain and the name matches, a small offer appears under the name with the matched picture: [Try the {picture}] sets the picture in the form; [Keep it plain] hides the offer. Either answer creates the habit with `pictureOfferAnswered: true`. Ignoring it leaves `false`, so Today may ask once later.
- **Existing habits (Today tip)**: a new tip in `lib/tips.ts` with the lowest priority, after every existing tip, under the same one-tip-at-a-time and quiet-day pacing. It is not a `TipIds` entry: its "seen" state is the habit's `pictureOfferAnswered`. Eligible: `suggestPictures` on, a build habit due today and not paused, no picture, not answered, name matches. The first eligible habit in Today order is offered. [Show me] sends `PATCH { picture, pictureOfferAnswered: true }` and then says where to undo it ("You can switch it off in the habit's settings."); [Not for this habit] sends `PATCH { pictureOfferAnswered: true }`.
- `suggestPictures` off: neither offer appears; chosen pictures stay.

## Settings rows (components only, not mounted)

`HabitPicturesSetting` (the `suggestPictures` switch) and `UnitsSetting` (metric or imperial) in `web/src/components/habit-visuals/`, each taking the current value and an `onChange`, with tests. The department lead mounts them after the Settings regroup merges.

## Pill slots (v1.1)

`pillSlots` is a list of `{ name, note }` objects, default empty, only meaningful while `picture` is `pills`. Entry `i` describes slot `i` (0 based). Both fields are strings; an empty string means unset: an empty `name` keeps the slot's default label (reminder time or ordinal, as in "Today behavior"), an empty `note` shows no note.

Stored form, the same on every path (API, import, local store, backups): `name` and `note` trimmed (a missing or `null` field, or a `null` entry, counts as empty), trailing entries whose name and note are both empty dropped, so all-empty is the empty list; an empty entry before a filled one is kept, so slot positions hold. At most 10 entries (`Limits.TimesPerDay`), names at most 24 characters (`Limits.PillSlotNameLength`), notes at most 80 (`Limits.PillSlotNoteLength`), all checked on the stored form. Entries beyond `timesPerDay` are kept but not shown, so lowering and raising times per day loses nothing.

API:

- Read: `HabitDto` gains `pillSlots` (always an array of `{ name, note }`, both always strings) after `pictureOfferAnswered`.
- `POST /api/habits` and `PATCH /api/habits/{id}` accept optional `pillSlots`. Missing keeps the slots (empty on create); `[]` clears them. Slot names and notes are free text (often medication), so a write that stores slot text the habit doesn't hold yet needs health-data consent like a name change (403 `consent_required`, nothing written); clearing, dropping slots or resending the same slots doesn't; changing a slot's text, even shortening it, does. An entry that isn't an object, or a field that isn't a string, is an unreadable body → 400, like any other wrong JSON type.
- The slots are checked against the picture the write leads to (the picture after this request's `picture` and `clearPicture`). Slots that are not empty after normalizing, for a habit whose resulting picture isn't `pills` (a let-go habit never has one) → 400. Sending `[]` (or only empty entries) is accepted on any habit, so an edit form that resends the whole body never fails.
- A write that leaves the habit without the `pills` picture (`picture` set to another kind, or `clearPicture`) clears the slots.
- Atomic like the picture: checked before the first write, so a rejected PATCH writes nothing.

Validation errors are `400 validation` on `pillSlots`, after the picture checks, first failure only, in this order:

- slots for a habit whose resulting picture isn't pills → "Only for the pills picture."
- more than 10 entries → "At most 10 slots."
- a name longer than 24 characters → "Each name is at most 24 characters."
- a note longer than 80 characters → "Each note is at most 80 characters."

The rules live in `PictureRules` (`NormalizePillSlots`, `ValidatePillSlots`, `ApplyPillSlots`), shared by `HabitValidation`, the import path and `HabitService.AddHabitAsync`/`EditHabitAsync` (optional `pillSlots` parameter; `ArgumentException` with parameter name `pillSlots` on a broken rule). The web's copy is in `lib/local/picture-rules.ts`. `pictures-v1.json` gains `pillSlotCases`: the picture the write leads to, the slots as sent, and either the stored slots or the field and message; Core (`PictureFixtureTests`) and web (`pictures-parity.test.ts`) both run them.

Export and import:

- JSON `habits[]`: `pill_slots` (array of `{ "name", "note" }`, always present) after `picture_offer_answered`.
- CSV `habit` rows: column `pill_slots` right after `picture_offer_answered`, holding the slots as one JSON-encoded array (`[{"name":"Morning","note":"Vitamin D, magnesium"}]`; empty cell for none), since names and notes may contain `;` or `,`. The cell is quoted by the usual CSV rules.
- Import (`POST /api/me/import`, backups): `pill_slots` optional (missing: empty), normalized and checked as above against the imported habit's picture, errors on `habits[i].pill_slots`. Account merge moves habits with their slots.

Migration `AddPillSlots`: `Habits.PillSlots jsonb NOT NULL DEFAULT '[]'`, the slots as a JSON array of `{"name","note"}`. One `jsonb` column rather than two parallel `text[]` columns (the `ReminderExclusions` pattern), so a name and its note can never get out of step and the stored shape is the wire shape. EF maps `List<PillSlot>` to it with a JSON value converter and comparer in `EmberDbContext`; the SQLite test and dev hosts store the same JSON as text. `PostgresMigrationTests` covers the default on existing rows.

Web: `models.ts` gains `PillSlot = { name: string; note: string }`; `Habit` gains `pillSlots?: PillSlot[]` (missing from older servers and caches: empty); the create and patch bodies take `pillSlots?: PillSlot[]`. `LocalHabit` gets `pillSlots` with the same rules in `lib/local/backend.ts`; backups carry `pill_slots` (older backups restore with none, `damaged()` rejects slots that break a rule); moving device data into an account sends them. `lib/habit-visuals/progress.ts` `pillSlots` labels a slot with kind `'name'` when its name is non-empty, before reminder time and ordinal, and gives every slot `note: string | null` (null when empty).

## Slot times (v1.2, API v1.39)

Each slot has an optional `time` (`HH:mm`, null for none): the reminder time of that check-in. For a habit with the `pills` picture the slot times are the reminder schedule and the habit's `reminderTimes` are derived from them: the times of slots `0` to `timesPerDay - 1`, in order. Other pictures keep editing `reminderTimes` directly.

Rules (`PictureRules.ValidatePillSlots`, after the v1.1 rules, first failure only, on `pillSlots`):

- a time on a slot at or past `timesPerDay` → "Only the first {timesPerDay} slots can have a time, one per check-in."
- a time not later than every time above it (gaps are fine) → "Each time must be later than the slot times above it."
- a `time` that isn't `HH:mm` → "Each time must be a time as HH:mm."

Times must rise from slot to slot so taps fill the earliest slot first and older apps, which label slot `i` with `reminderTimes[i]`, still label them right. A trailing slot with only a time is kept.

API (`PictureRules.ApplyPillSlots`, the same for `POST` and `PATCH`, the bot and imports, except how the new shape is told apart):

- Read: every `pillSlots` entry has `time` (string or null). For a pills habit whose stored slot times don't match its `reminderTimes` (rows from before v1.39, or edited by an older server after a rollback), the response puts the `reminderTimes` on the slots: the reminder times win.
- New shape: a `PATCH` in which some slot has a `time` key, even null; a `POST` or an import in which some slot has a non-null `time` (an import file can't tell a missing key from a null one, and create follows import), so a create whose slot times are all null takes the old shape and gets any sent `reminderTimes` on its slots from the top. The sent slots are the whole new state, and a slot without a time has none. `reminderTimes` or `reminderTime`, when sent too, must equal the times the slots give, else 400 on `reminderTimes` "Must be the pill slots' times."; `clearReminder` with any slot time is 400 on `pillSlots` "Can't hold times with clearReminder."; `clearReminder` with every time null clears both.
- Old shape: anything else, so no slots sent or none with a `time` key, for a `POST` or import none with a time (apps before v1.39, the Discord bot). Sent names and notes replace the stored ones by index, and every slot keeps its time, also past the end of the sent list (with an empty name and note there). Then `reminderTimes`/`reminderTime` are placed on the slots: when as many times are sent as slots have times now, they replace those times in order (an evening-only slot stays in the evening); otherwise a slot whose time is still sent keeps it and the other times fill the free slots from the top (all from the top when that would break the rising order). `clearReminder` clears every slot time. So the Discord "set reminder" replaces all slot times with its one time, as it replaces all reminder times of any habit.
- The write is checked against the count after the request (`timesPerDay`, 1 for weekly). A lower count first drops the reminder times past it, keeping the earliest, and puts the rest on the slots as above, so an old app that lowers the count and renames a slot in one request keeps both times when they still fit.
- Leaving the pills picture keeps `reminderTimes` and clears the slots. Choosing it puts the current `reminderTimes` on the slots from the top.
- A time is not slot text: a write that changes only slot times needs no health-data consent.

Storage: the `PillSlots` jsonb entries gain `"time": "HH:mm"`, left out when null, so rows without times are byte-identical. Migration `AssignPillSlotTimes` (data only) puts each pill habit's `reminderTimes` on its slots from the top; its SQL (`AssignPillSlotTimes.Sql`) is safe to run again and the release runbook re-runs it after a rollback and roll forward. Older versions read the slots and ignore `time`; they keep reminding from `ReminderTimes`.

Export and import (format stays v3): each `pillSlots` entry has `time` when set. The export writes the slots as the reminder times say, so a file's slot times always match its `reminderTimes`. A habit whose slots have no time but whose `reminderTimes` are not empty (files from before v1.39) gets its reminder times on its slots from the top on import, exactly as the migration does, so the re-import check compares equal.

Web: `PillSlot` gains `time?: string | null`. The editor sends every check-in row with a `time` key, and with the slots always the `reminderTimes` they give (`[]` for none), so a server from before v1.39, which ignores `time`, still reminds at the slot times; Today labels a slot by its name, then its own time, then its ordinal. The local store keeps the same rules (`lib/local/picture-rules.ts`), checked against `fixtures/pictures-v1.json` `pillSlotWriteCases` by both Core and the client.

## Sealed slot text (v1.3, API v1.43)

With Private mode on, a pills habit's slot names and notes live in one blob (`HabitDto.pillSlotText`, `{ v, iv, ct }`) and every stored slot's `name` and `note` is `""`; the slot `time` stays plain, so reminders and the widget are unchanged. Entry `i` of the sealed `{ v: 1, slots: [{ name, note }] }` belongs to slot `i`; entries past the stored slots are ignored and missing ones are empty (a trailing slot with no text and no time isn't stored). A slot with an empty `name` shows its time or ordinal as before. Writes, the sealing endpoint, the rules and the document shape are in `api-v1.md`, "Private mode v1.43". Clients before this version show the default slot labels for a sealed habit, and a name typed there is refused with 400 on `pillSlotText`.

## Other places that carry the fields

API contract goldens (`tests/Ember.Api.Tests/Contract`), `ExportCsvGoldenTests`, `MergeTests`, web `backup.ts` (`damaged()` rejects a picture or portion on a let-go habit and an invalid combination, as it does for `timer_minutes`), `upgrade.ts` (moving device data into an account).


## Unaffected

- Discord bot: no picture text, no new command option; it reads habits through Core services and keeps working (export goes through `ExportBuilder`).
- Android widget: stays text, no new field.
- Server pushes and reminders: unchanged.

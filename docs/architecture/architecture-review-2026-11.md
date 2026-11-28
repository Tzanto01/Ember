# Ember architecture review from first principles, November 2026

Reviewed commit: `cd19d33` (`v2/next` = `test`), 2026-11-28. Read-only review: no product code changed.

Method: Parnas, "On the Criteria To Be Used in Decomposing Systems into Modules" (CACM 15:12, 1972). His criterion: list the design decisions that are hard or likely to change, then give each one module that hides it. Modules should not follow processing steps (his "flowchart" decomposition), and a data format should be known to one module only. I started from what the product needs and treated existing code as a hypothesis, not as evidence of a need.

Scope: `src/` (Core, Api, Bot), `web/src`, `mobile/android`, `ops/`, `docs/contracts`. The earlier debt audit (`docs/architecture/audit-2026-11.md`, `89c9fa9`) listed local debts and most of its fixes have landed (HabitService split, `Rules/` extracted, CustomIds, DataLifecycle registry). This review asks a different question: which concepts should exist at all.

Terms:

- **Essential complexity**: the product needs it. It would exist in any good design.
- **Accidental complexity**: an earlier design choice created it.
- **Compensating code**: code whose only job is to patch an earlier choice. Each piece below names the choice it patches and the design under which it would never have been written.

File and line references are at `cd19d33`. They come from six read-only passes. I re-read the load-bearing ones myself (marked ✓).

---

## 1. Verdict

1. **Ember's essential domain is small:** habits, what happened on a day, reminders, a private journal, friends, and privacy duties. About 15 concepts. The code has about 3 to 6 representations of most of them: 26 entities, 103 API records, about 60 web model types, and Kotlin JSON plus C# records for the widget. Most of the extra concepts are accidental.
2. **Five root decisions cause almost all the compensating code.** Each was reasonable when it was made.
   - **R1.** The no-account mode fakes the HTTP server in the browser.
   - **R2.** The server ships computed views, so clients re-derive them for optimistic and offline work.
   - **R3.** Records get server integer ids, so every move between stores remaps ids.
   - **R4.** Reminders, destinations and day facts grew one channel or kind at a time as parallel tables and fields.
   - **R5.** Discord-only people are full separate accounts that are merged later.
3. **The redesign:** facts go over the wire and views are computed by one rules module per runtime. Records get client-made UUIDs. There is one portable data document. Reminder targets, destinations and deliveries each become one concept. Merge, upgrade, backup restore and import become the same operation.
4. **Deletable in total, roughly 6,000 to 8,000 lines of product code, plus their tests.** The no-account HTTP fake, the upgrade and restore id remapping, per-entity merge, per-field settings plumbing, the reminder twin paths, the DTO and enum mapping layers, and the widget merge logic go.
5. **Some things look complex but are essential and stay:** two rule runtimes (C# and TypeScript) with shared fixtures, local reminder scheduling on phones, end-to-end journal crypto, consent and the deletion ledger, Fireside, and the Moment flow. The task is to make each of them exist once per runtime, not to remove them.

---

## 2. The product need, from first principles

What Ember must do, stated without reference to the code:

| # | Need | Source |
|---|---|---|
| N1 | Record what a person did on a local day: per habit (did it n times, skipped it, slipped n times with reasons, "made it", a note) and per day (low day, journal note, mood). | README "What makes it gentle", contract v1.6, v1.21 |
| N2 | Derive gentle views from those records: Today, History month and year, kept days, optional streak with grace, let-go days free, weekly recap. | README, `HabitRules.cs` docs |
| N3 | Remind at local times, a second time if wanted, stop once done, and let the person act from the reminder. | README "Reminders where you are" |
| N4 | Work in a browser, on Android with a widget, and optionally in Discord, with one account synced everywhere. | README "Get Ember" |
| N5 | Work with no account and offline on one device, and move that data into an account later. | README, contract "No account (device only)" |
| N6 | Privacy: consent before health data, an optional end-to-end encrypted journal, export, import, deletion that survives backup restores. | contract v1.7, legal |
| N7 | "I need a moment": offline, no account, nothing stored. | README |
| N8 | Fireside: friends share a flame and send warmth. | contract (Fireside) |
| N9 | Operate it: feedback, crash diagnostics, an ops dashboard. | contract v1.13 to v1.29, `ops/` |

From these needs alone, the essential type model is:

| Concept | Why it must exist | Today it is spread over |
|---|---|---|
| **Person** with 1..n **Logins** (password, Discord) | N4 | `User` (identity plus about 35 other columns), Identity logins, bot-only users, a merge path |
| **Settings** (one record) | N2, N3, N4 | 13 `User` columns, `UserSettingsService` setters, `SettingsUpdate`, `ImportSettings`, `SettingsRecord`, `MeDto`, web `Me`, `LocalProfile` |
| **Habit**: Build or LetGo, a schedule and a goal | N1 | `Habit` entity, 5 API shapes, 6 web shapes |
| **Routine** (a group of habits) | N3 | `Routine`, with reminder fields copied from `Habit` |
| **Entry**: habit × local date (count, mark, reasons, note) | N1 | `HabitLog`, `HabitSlip`, `MadeItDay`, `HabitNote` |
| **Day**: person × local date (low day, note, mood) | N1 | `DayMark` (an enum with one value), `DayNote` |
| **Sealed text** (plain or end-to-end encrypted) | N6 | cipher triplets on 5 entities, `EncryptedDto`, `EncryptedRecord`, `JournalCipher`, web `Stored*` unions |
| **Reminder plan** (times and exclusions of a habit or routine) | N3 | fields duplicated on `Habit` and `Routine`, plus `ReminderTime` alias, `ReminderChannels`, `serverReminders` |
| **Destination** (Discord, browser, phone) | N3 | `PushSubscription`, `ReminderPhone`, 5 `User` Discord DM columns, synthesized string ids |
| **Delivery** (one sent reminder) | N3 | `ReminderMessage`, `PushReminder`, in-memory `ReminderRetries`, the `SecondReminderUtc` columns |
| **Grant** (a one-time or bearer secret for a purpose) | N3, N4 | 8 mechanisms in 4 storage styles |
| **Consent** | N6 | 5 `User` columns, 3 Fireside consent columns |
| **Data document** (the portable shape of a person's data) | N5, N6 | 5 schemas: export records, CSV, import records, `ImportData`, TS backup parser |
| **Rules** (pure functions over the above) | N2, N3 | C#: `Rules/`, plus recompositions in the bot. TS: `rules.ts`, `today-plan.ts`, `reminder-plan.ts`, `device-store.ts`, `widget.ts`. Kotlin: `WidgetStore.raise` |
| Fireside, Feedback, Outbox (Lookout) | N8, N9 | about right today |

---

## 3. Modules and the decision each one hides

Today the code is cut by process and processing step: `Ember.Bot` holds the scheduler and web push because the bot process runs Quartz. The reminder flow is cut into job, channel and tracking table. The web app has a fake server, a cache, a queue and an optimistic layer, one per step of a tap. That is Parnas's modularization 1, so a change to one decision touches several modules. The target cut is by secret:

| Module | Decision it hides (likely to change) | Interface | Today |
|---|---|---|---|
| **Core.Rules** (C#), **rules** (TS) | Streak, grace, low-day, pause, schedule, let-go, Today placement, weekly recap rules | Pure functions: `(habit, entries, days, settings, today) → DayState, Stats, TodayPlan` | Mostly done in C# (`Rules/`). TS rules are scattered over 7 files. The bot recomposes stats 4 times. |
| **Core.Schedule** | How reminder instants are computed (times, time zones and DST, second reminder, "first quarter hour of hour H") | `NextOccurrences(plan, settings, tz, now)` | `TimeZones`, `ReminderPolicy`, the `SecondReminderUtc` logic in jobs, copy-pasted hour windows in 2 jobs, TS `reminder-plan.ts` (no fixture) |
| **Core.Facts** | Table layout, EF mapping, locking | Commands such as `SetEntry`, `SetDay`, `SaveHabit`, plus fact queries | Spread over `HabitService`, `JournalService` and others, which also check consent and validate |
| **Core.Notify** | Which channels exist and how each delivers, tracks and closes a message | `Deliver(target, occurrence) → Delivery`, `Close(delivery)`. One `IChannel` per kind. | `ReminderDispatchJob` (625 lines) in Bot, 2 channels, `WebPushSender` in Bot, 4 tracking types |
| **Core.Identity** | How a person proves who they are (password, Discord, 2FA, sessions) | `SignIn`, `Link`, `Session` | ASP.NET `MapIdentityApi`, bent by about 200 lines of patches (section 5, R8) |
| **Core.Grants** | How secrets are made, stored, expired and taken once | `Issue(kind, user, payload, ttl)`, `Take(kind, secret)` | 8 mechanisms |
| **Core.Privacy** | What counts as health data or user data, retention, ledger replay | `DataLifecycle` registry, read by every consumer | The registry exists but production code never reads it (✓ grep finds no reference outside its own file). 7 hand-kept lists. |
| **Core.Portability** | The portable data format and its versions | `DataDocument` plus `Apply(document, person, mode)` | 5 schemas, 3 implementations, a separate merge |
| **Settings** | Storage of preferences | One `Settings` record with defaults and validation | 6 copies of the list |
| **Api** (adapter) | HTTP shapes, auth policy, rate limits | Generated OpenAPI document | 103 hand-written records, manual enum maps |
| **Bot** (adapter) | Discord UI: commands, custom ids, message layout | Renders Core views | Also owns rules and reminder policy today |
| **web Store** (port) | Where a person's facts live (server, device) and offline sync | `load()`, `apply(command)`, `subscribe()` | `Http.local` swaps the whole HTTP layer for `LocalBackend` |
| **web Journal** | Sealing and unsealing | `seal`, `open` at the store boundary | Spread into the offline queue (`resealNote`), upgrade and backup |
| **Android widget** | Rendering a day on the home screen and queueing taps | A typed snapshot plus `SetCount` intents | Raw JSON in prefs, a second writer, merge logic |

"Uses" hierarchy (Parnas's other property): Rules and Schedule use nothing. Facts uses Privacy. Notify uses Schedule, Rules and Facts. Adapters use the Core modules only, never each other. Today `AccountService` depends on `HabitService`, `ReminderService`, `FiresideService` and `UserSettingsService`, and API endpoints call other endpoints' statics. Both edges go away once merge is import (R5) and validation lives with the command (R7).

---

## 4. Essential vs accidental complexity

| Area | Essential (stays) | Accidental (goes) |
|---|---|---|
| Day rules | Day state, grace, low days, pause, let-go stats; one implementation per runtime that needs them (C# for the bot, reminders and the widget fetch; TS for no-account and offline) with shared fixtures | The bot recomposing stats 4 times (`StatsReply.cs:46-72`, `HabitText.cs:104-116`, `HabitSelectModule.cs:244-292`, `WeeklySummaryJob.cs:133-142`); 7 client readings of day state; the Kotlin `raise` merge; 5 copies of "paused on" in TS |
| No-account mode | Facts stored on the device; the same rules; moving the facts into an account | A fake HTTP server (48 regex routes, fake `Response`s, a fake `Me` with about 20 fields, copied validators and English messages, `restoreTodayOrder` with `beta4LiveAt`) |
| Offline | A queue of writes, replayed in order | Two optimistic layers, the `ApiClient.known` map, the `CachedHabits` replay, `withDayEdit`/`stateForCount` re-deriving server views |
| Reminders | A plan per habit or routine, an occurrence schedule, destinations, delivery tracking, local scheduling on phones (works offline and with no account) | Parallel habit and routine paths (4 `Process*` methods, 5 paired Core methods), twin tracking tables, `SecondReminderUtc` columns, in-memory retries, deprecated `reminderChannels`, a boot-time backfill |
| Identity | Password, Discord, 2FA, sessions you can revoke | Bot-only users merged by per-entity code, the `Guid.Empty` sentinel, double lookups, 8 secret mechanisms, the Identity-API patch layer |
| Data portability | One versioned document; a reader for the previous version while user files exist | 5 schemas, snake_case vs camelCase, `let_go` vs `letGo`, the `Nest` error-key rewrite, name-matched upgrade, id re-offsetting on restore |
| Journal | End-to-end crypto, key wrapping, recovery | Cipher columns copied 5 times, anonymous DTOs switching on `CipherVersion`, resealing queued edits after a 400 |
| Widget | A snapshot to render, taps queued while offline | Two snapshot writers with version merge, incremental POST vs absolute PUT, 5 copies of the state vocabulary |
| Ops | Outbox to Lookout, a deletion ledger outside the DB, crash reports | Two file ledgers, ops reading tables by name with column detection |

---

## 5. Compensating code, grouped by the decision it patches

### R1. The no-account mode implements the HTTP API, not a data store

Decision: `Http.local` (`web/src/lib/http.ts:127,270-273`) routes every `/api` call to `LocalBackend.handle` (`local/backend.ts:531`), so screens never know the backend. That seam was cheap at first. Now every server feature must be written twice, once as an endpoint and once as a fake endpoint.

Compensating code:

- The `local/backend.ts` route table, 48 regexes (`:479-527`). Fake `Response` and problem+json building (`:196-217`) that `Http` then parses back. JSON deep clone (`:534`).
- Validators copied with their English messages: `validName`, `isEmoji`, `parseWeekdays`, `daysField`, `timesPerDayField`, `timerField`, `pictureFields`, `letGoFields`, `rangeOf` (`:73-375`).
- A fake `Me` with about 20 invented fields (`email: null`, `consent.policyVersion = 'device'`, `:560-585`).
- `restoreTodayOrder` replaying a server migration with a hard-coded `beta4LiveAt` (`:424-442`).
- `backend-routes.test.ts`, which exists only because routes drift from `ApiClient`, and its `serverOnly` list.
- `notEmptyDetail`, a copy of a server string (`upgrade.ts:17`).

Redesign: a client **Store port** at the level of facts, not HTTP. Two adapters: `ServerStore` (fetch facts, send commands, queue them offline) and `DeviceStore` (IndexedDB). Screens read views computed by the TS rules from the store's facts in both modes. The device adapter stores facts. It does not validate like a server and does not invent an account, because the views say "no account" directly.

Why depart from the current seam: the HTTP seam hides the wrong secret. It hides which machine answers, while the decision that actually varies is where facts live. Under a fact-level port, no-account mode costs one storage adapter (about 300 lines) instead of a second server (about 3,300 lines in `local/`).

### R2. The server ships computed views

Decision: `HabitDto` carries `today` and `stats`, computed per request from time zone, grace, low days and destinations (`HabitEndpoints.cs:305-343`; `LoadUserDays` runs on every read). The fields are typed `object` because build and let-go differ (`:24`). The client can't update a view without the server, so it re-derives views locally.

Compensating code:

- `withDayEdit`, `withTodayEdit`, `stateForCount` (`device-store.ts:38-90`).
- The `habitsCache.load` replay (`startup.ts:34-60`).
- The optimistic layer in `today.tsx:229-316`, plus a second one in `api.sendOrQueue` (`api-client.ts:395-408`).
- `ApiClient.known` (`:77,96,291`), a third copy of the habit list.
- The reminder-plan predicates `doneToday`, `weekMet`, `skippedOn`, `pendingOn`, `memberSettled` (`reminder-plan.ts:150-188`) and the widget's `widgetSnapshot` state mapping (`native/widget.ts:110-118`). Each re-reads the server's view instead of asking the rules.
- The API's `Lower<T>` and string state vocabularies, plus a second one for the widget (`done|rest|partial|open`, `WidgetEndpoints.cs:67-70,199-203`).

Redesign: **facts down, views at the edge.** The API serves habits, entries and days as plain facts. The client computes Today, History and stats with the TS rules in both modes. An optimistic update is then just "apply the command to the store and recompute": one path, no re-derivation. The server keeps C# rules for its own consumers (bot, reminders, widget fetch, weekly recap), and the fixtures keep the two runtimes equal, as they do today.

Why depart: today the client already carries the full TS rules for no-account mode, so the server's computed views save nothing. They only force a second, partial client model. History needs all entries of a habit anyway, which is about 365 small rows per habit per year.

### R3. Records get server integer ids

Decision: every entity has an `int` key made by Postgres. A record made on the device, in the offline queue, or in another account has no stable identity.

Compensating code:

- Upgrade matches habits by name and kind (`upgrade.ts:315`). It detects a landed import by comparing names (`:166-172`, `landedWithoutHabits` `:248`) and keeps a resumable state machine of 10 flags (`types.ts:165-187`).
- Backup restore re-offsets every habit, routine and mood id (`backup.ts:401-441`) and remaps `custom:N` mood keys (`:437`, `upgrade.ts:73,283`).
- Merge offsets routine positions and rewrites `DayNote.Mood = "custom:<id>"` (`AccountService.Merge.cs:71-77,158-184`).
- Import remaps the `h:<id>`/`r:<id>` Today-order keys (`ImportEndpoints.cs:353-366`).

Redesign: **UUIDv7 ids made by whoever creates the record** (device, server or bot) for every user-owned record. Import becomes idempotent (upsert by id). An upgrade becomes "send the device document"; a resend after a lost response is harmless. Restore keeps ids. Today-order keys stay valid.

Cost (justifying the departure): a primary-key migration on about 10 tables and the ops grants. Discord buttons in DMs already sent carry `int` habit ids. Reminder DMs close by 10:00 the next day (`ReminderExpiry`), so the cutover answers older buttons with "this button is out of date" instead of keeping a second id forever.

### R4. Reminders, destinations and day facts grew one case at a time

Decision: reminder fields were put on `Habit` (Discord first), copied onto `Routine`, and then channels were added one by one, each with its own table. Day facts got a table per kind: `HabitLog`, then `HabitSlip` and `MadeItDay` for let-go (v1.21), `HabitNote`, `DayMark` and `DayNote`.

Compensating code, reminders:

- 4 near-identical `Process*` methods (`ReminderDispatchJob.cs:301-515`).
- Paired Core methods: `GetDueReminderHabits`/`Routines`, `Defer…`/`DeferRoutine…`, `SaveAndAdvance…`/`…Routine…`, `ClearSecondReminder`/`ClearRoutineSecondReminder`, `GetHabitWithUser`/`GetRoutineWithUser`.
- `Reminder.HabitId` carries a routine id, `IsRoutine => PendingHabits is not null` (`IReminderChannel.cs:36`), and channels convert back with `IsRoutine ? null : ItemId`.
- `ReminderMessage` and `PushReminder`: the same shape, two tables. `SentDm` duplicates the message ids.
- `SecondReminderUtc` as a parallel column with its own path. In-memory `ReminderRetries` that resets on restart.
- `ReminderChannels` flags with a `Mobile` value that is never dispatched (✓ `Habit.cs:21-27`). The deprecated `reminderChannels` plus `LegacyChannels` (contract `api-v1.md:521` ✓) and the `[NotMapped] ReminderTime` alias over `ReminderTimes` (✓ `Habit.cs`).
- `BackfillNextRemindersAsync` on every boot, "for rows written before Ember stored the next reminder".
- Destination ids synthesized as `discord`, `browser-N`, `phone-N` over three sources (`ReminderDestinationEndpoints.cs:77-92`) and parsed back on every habit write (`ParseReminderExclusionsAsync`).
- Discord DM health on `User` (`DmFailureCount`, `DmRemindersPausedAt`, `DmPauseNoticeSentAt`, `DiscordReminders`, `DiscordRemindersAskedAt`). The pause threshold sits in the job (`job:52,565-574`), the resume in Core.

Compensating code, day facts:

- `HabitLog` encodes one state in three fields (`Completed`, `Count`, `Skipped`). `Completed` is "sticky" (✓ `HabitService.cs:216`) while import re-derives it as `count >= target` (✓ `ImportEndpoints.cs:191`), so the two write paths already disagree.
- `HabitLog.GuildId` is residue of the leaderboard removed in v1.6 (✓ written by 3 bot paths, read only by export).
- `DayMark.Kind` is an enum with the single value `LowDay`.
- `DayNote`, `HabitNote` and `Mood` each copy `CipherVersion`, `CipherIv` and `CipherText`.

Redesign:

- **Reminder plan** as one owned value `{Times, Exclusions, NextDueUtc}` on both `Habit` and `Routine`, behind one `IReminderTarget`. One dispatch path. The second reminder is just the next occurrence the schedule returns, so `SecondReminderUtc` and its path go.
- **Destination**: one table `{Id, UserId, Kind (discord | browser | phone), Address, Label, Enabled, SessionId, FailureCount, PausedAt}`. Exclusions hold real destination ids. The Discord DM columns leave `User`.
- **Delivery**: one table `{Id, DestinationId, TargetKind, TargetId, LocalDate, Occurrence, Handle, Attempts, ClosedAt}`. It replaces `ReminderMessage`, `PushReminder`, `SentDm` and `ReminderRetries`, and gives Discord buttons a row to point at (see R6).
- **Entry**: one row per habit and local date `{Count, Goal, Mark (none | skipped | madeIt), Reasons[], Note: Sealed?}`. Done means `Count >= Goal`, where `Goal` is the habit's times per day when the row was written. That keeps the "raising the goal doesn't undo past days" behaviour as a stored fact instead of a sticky-flag rule. For let-go, `Count` is the slip count. It replaces `HabitLog`, `HabitSlip`, `MadeItDay` and `HabitNote`.
- **Day**: one row per person and date `{Low, Note: Sealed?, Mood?}`. It replaces `DayMark` and `DayNote`.
- **Sealed**: one owned value type `{Version, Iv, Text}`, used by every encrypted field. Plain text is `Version = 0`.

Why depart: Ember grew one case at a time and each case got its own copy. The product need is one concept each: a thing you can be reminded of, a place reminders go, a reminder that went out, what happened to a habit on a day.

### R5. Discord-only people are separate accounts, merged later

Decision: Ember began as a Discord bot (`idea.md`), so the bot lazily creates a full `User` per Discord id (`HabitService.Discord.cs:36-73`). Linking Discord to an email account that already has bot data needs a merge.

Compensating code:

- `AccountService.Merge.cs` (189 lines): a two-row lock, one move statement per entity, mood dedupe with note rewrites, routine position offsets, push and phone trims, a `TipsSeen` union, then `ChangeTracker.Clear()`.
- `AccountMergeResult`, `MergePreview`, `FiresideService.MergeFiresideAsync` (`:598-652`), the `MergeRule` and `MergeNote` columns of the registry, `PendingMerge` (74 lines) and `MergeEndpoints` (64 lines).
- The "bot-only" predicate written twice (`Merge.cs:187`, `DiscordEndpoints.cs:249`).
- `FindDiscordUserAsync` (66 call sites) returning the `Guid.Empty` sentinel. Every caller checks it or silently queries nothing.
- `GetDiscordLanguageAsync` (95 call sites through `BotTexts.ForAsync`) runs a second lookup per interaction. A create-race catch that detaches and re-finds.

Redesign:

- **Merge is import.** With R3 ids and one data document (R7), "move a bot-only account into this account" is export the source, `Apply(document, target, mode: merge)`, then delete the source. One code path serves import, upgrade, restore and merge. Per-day conflicts get one documented rule: the higher count wins, and notes concatenate (a product rule, decision P3).
- **One resolved caller per interaction.** A Discord.Net pre-execution hook resolves `{Person, Settings, Language}` once and hands it to the module. Find-or-create happens only in commands that write. That removes the sentinel, the double lookup and the "never cache" caveat. The hook runs per interaction, so a merge between two interactions is still seen.

Why not drop bot-only accounts: Discord-only use is a shipped product path with real users. Removing it is a product call. The merge machinery, though, is accidental: the import path already validates and writes every entity.

### R6. Discord state lives in messages and strings

Compensating code:

- Routine state is read back from the buttons of the Discord message (`CheckInButtonModule.cs:62-65` ✓). The day comes from a Unix timestamp in the custom id, converted with today's time zone (`SentDayAsync`, `:44-48`), although `ReminderMessage.Date` stores it.
- Closing a message appends a line of text (`DiscordDmSender.cs:52-55`).
- About 40 `int.TryParse` / `ulong.TryParse` and `yyyyMMdd` sites in modules, plus owner-id checks repeated in 6 modules.
- The `HH:mm` preset needs three wildcards and a re-join (`ReminderIds.cs:11`).
- The English `[InputLabel]` and placeholder attributes on `ReminderModal` (`ReminderSetupModule.cs:272-276`) are unused, because the modal is built by hand. Inferred; to be confirmed when it is deleted.

Redesign: reminder buttons carry the **Delivery id** and the module loads that row (target, date, members), so the message is not state. Wildcards bind to typed parameters through Discord.Net type readers (`int`, `DateOnly`, an `Owner` type that checks the clicking user). Unverified here: whether the built-in readers cover these types, or one small reader each is needed. Old custom id formats keep parsing for as long as R3's cutover allows.

### R7. Each layer defines its own schema and validation

Compensating code:

- Habit has 5 server shapes: `CreateHabitRequest` (14 fields), `UpdateHabitRequest` (17), `HabitDto` (26), `ImportHabit`, `HabitRecord`. Routine, mood, notes and slips follow the same pattern (request, DTO, `Import*`, `*Record`).
- `ImportEndpoints.Validate` (`:89-351`) re-implements habit rules in the API layer and builds EF entities directly. `Nest` rewrites error keys to snake_case (`:394-400`).
- Export is snake_case (`ExportBuilder.JsonOptions`), the API is camelCase, and the kind is `let_go` in one and `letGo` in the other. The TS backup writer and parser convert between them (`backend.ts:129`, `backup.ts:162,214`).
- No `JsonStringEnumConverter`. Manual maps instead: `Lower<T>`, `ParseKind`, `ParseFrequency`, units, template frequency.
- PATCH needs `ClearReminder`, `ClearTimer` and `ClearPicture` flags (`HabitEndpoints.cs:33-35`), and `MePatch` and mood PATCH parse `JsonElement` by hand to tell absent from null.
- Journal responses are anonymous objects switching on `CipherVersion` (`JournalEndpoints.cs:259-269`), and Core types leak onto the wire (`FiresideFriend`, `GetDayStatsAsync`).
- Journal limits are literals in `JournalValidation.cs:12-17` and again in `HasMaxLength` (`EmberDbContext.cs:115-132`). Core re-throws on the same habit limits the API checked (`HabitService.cs:406,528`).
- The settings list exists 6 times: columns, `UserSettingsService` (one setter and one `ExecuteUpdate` per field, then `ChangeTracker.Clear()`), `SettingsUpdate`, `ImportSettings` (11 fields) vs `SettingsRecord` (24), `MeDto`, and web `Me` vs `LocalProfile`.
- `models.ts` (589 lines) mirrors `api-v1.md` by hand. The contract is an 893-line changelog with "Superseded" sections and stale text (an Angular dev server, `reminderChannels` with 501).

Redesign:

- **One wire format.** camelCase, enums as camelCase strings through one converter, `DateOnly` as ISO. Used by the API, the data document and the client.
- **Write = full replacement.** `PUT /habits/{id}` takes the whole habit record. No clear flags and no absent-vs-null, because the client holds the full fact (R2).
- **Validation lives with the Core command** (`SaveHabit`, `SetEntry`, `SaveSettings`) and returns field errors. The API, import, bot and device store all call the same command; the TS twin covers the device store through the `limits` fixture block that already exists.
- **Settings is one record** (a `jsonb` column or an owned type) with one defaults table. Adding a setting is one field.
- **Data document = the facts API's records.** Version 3 is camelCase, with UUIDs. One pure `v2 → v3` converter reads old backup files, because users keep those files, and it gets a sunset date. CSV is generated from the same records generically, if kept (decision P2).
- **Generate the TypeScript types** from the ASP.NET OpenAPI document (built in since .NET 9). `models.ts` stops being hand-written, and `api-v1.md` keeps only behaviour, not shapes.

### R8. Ember bends ASP.NET Identity's endpoints instead of owning a few

Compensating code (about 200 lines in `AuthEndpoints.cs:57,148-305` and middleware):

- `HideIdentityManage` by path prefix, plus a filter "whatever the path spelling".
- `CaptureSignUpLanguage` buffers the register body, because `RegisterRequest` drops `language`.
- A replaced `ResetPasswordAsync`. A fake duplicate-email response.
- Identity's confirm token generated then discarded around Ember's code flow (`:103,300`). `Problems.Customize` translating Identity's `Failed`/`RequiresTwoFactor` details into a second error vocabulary.

Redesign: about six endpoints of Ember's own over `UserManager` and `SignInManager`: register, confirm code, sign in, refresh, reset request, reset. One error vocabulary. Why depart: Ember already overrides most of what `MapIdentityApi` gives, so the built-in now costs more than it saves. The cryptography stays Identity's.

### R9. Each secret got its own mechanism

8 mechanisms (`AuthSessions`, widget key, native Discord code in `IMemoryCache`, link grant in `IMemoryCache` plus a cookie, `PendingMerge` cookie, `ReminderActionToken` rows, email code columns on `User`, Fireside code with DataProtection). Each re-implements expiry and take-once (`Interlocked.Exchange`, `TryTake`, `ExecuteUpdate` claims). The in-memory ones break with a second API instance.

Redesign: one **Grant** table `{HashSha256, Kind, UserId, Payload jsonb, ExpiresUtc, UsedUtc}`. Take-once is a single `UPDATE … WHERE UsedUtc IS NULL AND ExpiresUtc > now() RETURNING`. Sessions stay their own table, and Identity's own reset and 2FA tokens stay Identity's. The widget key becomes a non-expiring grant tied to a session. This removes 4 `User` columns and 3 in-memory stores.

### R10. Clients ship without a version policy

Decision: the Android APK bundles the web app, so old bundles call the new API for as long as people don't update. Nothing says when an old shape may go.

Compensating code:

- "absent on older servers and caches" optional fields (`models.ts:162,176,185`), and "data saved before" optional fields (`local/types.ts:22,42,53,150-158`).
- `?:` native plugin methods and `typeof … === 'function'` guards (`widget.ts:51-77`, `reminders.ts:245,495`).
- `reminderChannels` kept "for apps before v1.14". The boot-time backfill. Ops `EmberFeatures.DetectAsync`, which probes for newer columns (`ops/src/Ember.Ops/EmberSchema.cs:9-19`).

Redesign: a **minimum supported app version** returned by `/api/health` (or a header), with an "update Ember" screen below it. A **schema version on device data**, with ordered migrations run at startup. Compatibility code then gets a deletion date instead of living forever. The ops dashboard reads **views owned by Ember's migrations** (an `ops` schema), so grants target stable views and column probing goes.

### Smaller compensating code

| Code | Patches | Redesign |
|---|---|---|
| `ChangeTracker.Clear()` in `UserSettingsService.cs:45`, `FiresideService.cs:319,404,447`, `AccountService.Merge.cs:154`, `DiagnosticsEndpoints.cs:67` | `ExecuteUpdate` mixed with tracked entities in one scope | Commands either load and save tracked entities, or use set-based updates and return no entities, never both. Settings as one record removes the biggest case. |
| `IsNpgsql()` branches for locks and `array_append` (`ConsentService.cs:172,190`, `FiresideService.cs:156`, `UserSettingsService.cs:179`, `AccountService.cs:66`) | Bot and Core tests run on SQLite | Run those tests on Postgres (the API suite already does) and delete the branches. `TipsSeen` becomes part of the settings record. |
| Two file ledgers: `DeletionLedger` (127 lines) and `LookoutDeletedRefs` (132 lines) plus two replay CLIs | Each store got its own restore story | One ledger with a `store` field and one replay CLI. The ledger itself is essential, since it must outlive a database restore. |
| `DataLifecycle` read only by tests, plus 7 hand lists (`ConsentService.cs:57-58,199-206`, `AccountService.cs:98-100,135-151`, `AccountService.Import.cs:58-61`, `ExportBuilder.cs:72-172`, `Merge.cs:67-141`) | The registry was added beside the lists, not under them | Consumers derive their table sets from the registry. With merge as import, `MergeRule` and `MergeNote` go. |
| `WebPushSender? = null` guards in 3 jobs; `channels.OfType<…>()` | Conditional DI in the bot host | `Core.Notify` registers a no-op channel when VAPID keys are missing |
| Diagnostics grammar on device and server (`DiagnosticsGrammar.kt` vs `DiagnosticsValidation.cs`); hand-built JSON in Kotlin; `diagnosticsBody()` re-mapping | No shared definition | One grammar fixture read by both test suites. The device-side filter stays, because it keeps private data on the device. |
| Widget: two snapshot writers, `held`, revision tokens, `raise`, `keepHeld`, `claimDayRequest` (`WidgetStore.kt`, about 500 lines); incremental `POST /widget/check-in` vs absolute `PUT`; raw `JSONObject` in prefs | The widget fetch was added beside the web push; the check-in got its own verb | The widget writes the same absolute `SetCount` command as the app. One Kotlin data class parses the snapshot once. The state vocabulary is `DayState`'s names. Pending taps are an overlay merged by one rule. |
| Phone reminders: `planReminders` (301 lines) re-implements the schedule and DST with no fixture | Two schedulers without a shared contract | Keep local scheduling, which is essential for offline use and no account. Add a `schedule` block to `rules-v1.json` that `Core.Schedule` and `reminder-plan.ts` both pass. |
| `ReminderService.SaveChangesAsync` plus tracked entities across seconds of I/O | Dispatch holds tracked rows while sending | Dispatch claims the occurrence first (compare-and-set on `NextDueUtc`, as `DeferReminderAsync` already does), then sends, then records the Delivery. |
| `services.ts` late-bound callbacks (`offlineQueue.resealNote = …`, `api.onHabits`, `http.session`, …) | Construction cycles among queue, journal, API and auth | The Store owns the queue. Journal sealing happens at flush time inside the server adapter, so a queued edit is never "the wrong form". That also deletes `resealNote`, held plaintext edits and `droppedNotes`. |

---

## 6. What to delete

Grouped by the redesign that frees it. The sizes are lines at `cd19d33`, product code only. Tests that only guard the deleted seams go with them.

| Delete | Freed by | Size |
|---|---|---|
| `local/backend.ts` route table, fake responses, validators, fake `Me`, `restoreTodayOrder` (keep about 300 lines as `DeviceStore`) | R1 | about 1,000 of 1,335 |
| `backend-routes.test.ts` and its `serverOnly` list | R1 | test |
| `upgrade.ts` name matching, landed detection, the `UpgradeProgress` state machine, `notEmptyDetail` | R3, R5 | about 250 of 326 |
| `backup.ts` id re-offsetting, mood key remap, `let_go`/`letGo` conversion | R3, R7 | about 200 of 466 |
| `device-store.ts` `withDayEdit`, `withTodayEdit`, `stateForCount`; the `startup.ts` cache replay; `ApiClient.known`; the page-level optimistic layer in `today.tsx` | R2 | about 250 |
| Reminder predicates in `reminder-plan.ts` (they call the TS rules instead) | R2 | about 50 |
| Hand-written `models.ts` | R7 (generated) | 589 |
| `AccountService.Merge.cs`, `AccountMergeResult.cs`, `FiresideService` merge methods, `MergeRule`/`MergeNote` | R5 | about 290 |
| `HabitService.Discord.cs` twins, `Guid.Empty` checks, `GetDiscordLanguageAsync` | R5 | 87, plus about 60 check sites |
| `ImportEndpoints.Validate` and its entity building, `Nest`, `ImportDocument` records | R7 | about 330 of 401 |
| `AccountService.Import` `ImportData` (replaced by `Apply(document)`) | R7 | about 100 |
| Per-field `UserSettingsService` setters, `SettingsUpdate`, `ImportSettings`, `MePatch` `JsonElement` parsing | R7 | about 250 |
| `Lower<T>`, `ParseKind`, `ParseFrequency`, units and template maps, `Clear*` flags and their validations | R7 | about 120 |
| Parallel reminder paths: 3 of 4 `Process*` methods, 5 routine twins in `ReminderService.*`, `ReminderRetries`, `SecondReminderUtc` paths, `IsRoutine` flattening | R4 | about 450 |
| `ReminderMessage`, `PushReminder`, `SentDm` (become `Delivery`) | R4 | 3 types, 2 tables |
| `PushSubscription` and `ReminderPhone` as separate tables; synthesized destination ids; 5 Discord DM columns on `User` | R4 | 2 tables become 1 |
| `ReminderChannels` enum, `reminderChannels` and `LegacyChannels`, the `ReminderTime` alias, `BackfillNextRemindersAsync` | R4, R10 | about 80 |
| `HabitSlip`, `MadeItDay`, `HabitNote`, `DayMark` (become `Entry` and `Day`); `HabitLog.GuildId`; the `DayMark.Kind` enum | R4 | 4 tables plus 1 column |
| Bot stat recompositions (`StatsReply`, `HabitText.ListProgress`, share embed, weekly line) and the magic `FlexibleStreak(…, 28, null, Utc)` | Rules module | about 150 |
| `CheckInButtonModule` message read-back, the timestamp day, about 40 `TryParse` sites, the dead modal attributes | R6 | about 200 |
| Identity patch layer: `HideIdentityManage`, `CaptureSignUpLanguage`, Identity filter, reset replacement, the second error vocabulary | R8 | about 200 |
| In-memory native code and link grant stores, email code columns, the `PendingMerge` cookie format | R9 | about 150, plus 4 columns |
| `LookoutDeletedRefs` and its CLI (folded into the one ledger) | Smaller items | about 160 |
| `IsNpgsql()` branches; `ChangeTracker.Clear()` calls | Smaller items | about 60 |
| Ops `EmberFeatures.DetectAsync` and column-grant upkeep in `ember_dashboard.sql` | R10 | about 80 |
| `resealNote`, held plaintext edits, `droppedNotes`, `onDroppedNote` | Seal at flush | about 150 |
| Widget `held`, revision tokens, `raise`, `keepHeld`; the check-in POST endpoint and `CheckInDto` state logic | Widget row | about 300 |

Concept count, today → target:

| Concept | Today | Target |
|---|---|---|
| Day-fact tables | 6 | 2 (`Entry`, `Day`) |
| Reminder bookkeeping types | 7 | 3 (plan, `Destination`, `Delivery`) |
| Secret mechanisms | 8 | 3 (session, grant, Identity's own tokens) |
| Schemas of a person's data | 5 | 1 (plus a v2 reader with a sunset date) |
| Client models of a day's state | 7 | 1 (facts plus rules) |
| Habit shapes on the web | 6 | 2 (fact, view) |
| Copies of the settings list | 6 | 1 |
| Widget state vocabularies | 5 | 1 |
| JSON configurations | 9 | 2 (wire, logs) |

---

## 7. Essential, so it stays

- **Two rule runtimes with shared fixtures.** The server needs rules for Discord, reminders, the widget fetch and the weekly recap. The device needs them with no account and offline. A single runtime would mean either .NET in the browser (a heavy load for an offline crisis screen) or TypeScript on the server (a rewrite of the bot and reminders). The fixtures `rules-v1.json`, `letgo-v1.json` and `pictures-v1.json` are the right tool. Extend them with `schedule` and `document` blocks.
- **Local reminder scheduling on phones.** No account and offline both need it. Server push to phones (FCM) would add Google services and still not cover no-account use.
- **End-to-end journal crypto.** Key wrapping, recovery and per-record AAD are the product promise.
- **Consent per account, checked at every health write,** and the deletion ledger outside the database.
- **The Lookout outbox and the advisory lock,** while deploys overlap containers.
- **Fireside.** Its size matches its features. The only accidental part is merge participation (R5).
- **Single scheduler process (ADR 0001).** Keep the process, but move web push, delivery tracking and dispatch out of `Ember.Bot` into `Core.Notify`, so the bot only adds a Discord channel.
- **Weekly summary and missed-day DMs ignore the Discord reminder answer.** That looks like a bug in `WeeklySummaryJob.cs:77-80`, but the contract says so (✓ `api-v1.md:536`).

---

## 8. Decisions for Nico

Nico gave me the architecture calls on 2026-11-20. These four are product calls and stay his:

| # | Question | Recommendation | Why |
|---|---|---|---|
| P1 | Keep the no-account mode for habits, or keep it only for the Moment flow? | **Keep it**, rebuilt as `DeviceStore` (R1) | It is a privacy promise in the README, and after R1 to R3 it costs one adapter, not a second server. |
| P2 | Keep CSV export next to JSON? | **Drop CSV**, or generate it from the JSON records | JSON satisfies GDPR Art. 20 ("structured, commonly used, machine-readable"). CSV is a second schema. Legal certainty: not verified with counsel. |
| P3 | Merge conflict rule when both accounts logged the same habit day | **Higher count wins; notes concatenate** | It is predictable, and nothing gets lost. |
| P4 | Minimum app version: may old APKs be told to update? | **Yes**, an update screen below the minimum | It gives every compatibility layer a deletion date (R10). |

---

## 9. Order of work

Each step is shippable alone and leaves the app behaving the same.

1. **Foundation, no visible change.**
   - One JSON configuration with enum strings.
   - Generate OpenAPI and the TS types.
   - Validation moves into Core commands.
   - Settings becomes one record.
   - Consumers derive their table sets from `DataLifecycle`.
   - Bot and Core tests run on Postgres; the `IsNpgsql()` branches go.

   This is R7 and the smaller items. About 4 agent passes, 1 review round.
2. **Version policy (P4).** Minimum app version and device schema versions. Small. It unblocks deleting compatibility code.
3. **UUID ids (R3).** A primary-key migration and the Discord cutover. One-way for the data: it needs Nico's go and a backup.
4. **Data document v3 (R7) and merge as import (R5).** One `Apply(document, mode)`. Upgrade, restore and import use it. A v2 reader keeps old files working.
5. **Fact tables (R4, day facts):** `Entry`, `Day`, `Sealed`. A data migration, plus rules and fixtures updated in C# and TS together.
6. **Reminders (R4):** plan, `Destination`, `Delivery`, `Core.Notify`, one dispatch path, the schedule fixture. Then R6 in the bot.
7. **Client Store (R1, R2):** `ServerStore` and `DeviceStore`, views from TS rules, seal at flush, then delete `LocalBackend`. The largest step, and it can run beside 6 since the files don't overlap.
8. **Identity and grants (R8, R9).** Independent of 3 to 7. It can run in parallel after step 1.
9. **Widget (smaller items).** After 6 and 7.

Steps 3 and 5 migrate production data. Each gets a restore test against a copy of production and its own release.

---

## 10. Confidence and limits

- Confirmed by reading: every ✓ reference, the model files, `Rules/`, and the reminder and import paths quoted above.
- Taken from the read-only passes and spot-checked: the remaining line references and the counts (103 API records, 66 and 95 call sites, 48 routes).
- Not measured: the effect of client-computed views on Today's first paint for accounts with years of entries. Measure before step 7. An entries window plus server-sent kept-day counts is the fallback.
- Not checked: whether Discord.Net's built-in type readers cover `DateOnly`; whether removing CSV satisfies every legal reading (P2).

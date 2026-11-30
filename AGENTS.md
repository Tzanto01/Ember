# Ember project notes

Read `README.md` for product behavior and development commands. Ember is a .NET 10 Discord habit tracker; its menu and button flow, gentle tone, streak rules, reminder behavior, and privacy controls are product requirements. Preserve those contracts when changing them and prove changed behavior with focused tests. The README documents `dotnet build` and `dotnet test` from the repository root.

Work in the assigned checkout or worktree. Use synthetic test data; running or deploying the bot requires its separately authorized runtime scope.

## In-app guide ("How this works")

- Answers live in `web/src/lib/guide/registry.ts` with EN/DE text in the locale files. Each entry lists the 1 to 3 files whose behavior it describes (`covers`).
- When the guide fingerprint test fails, the agent making the change re-reads that answer against its change, fixes the text if needed, and runs `bun run guide:stamp` in the same commit. Never re-stamp without re-reading.
- Release QA: before any production release, have a reviewer read every guide answer against the diff since the last release tag or deployed SHA and list anything now wrong. Fix the list before the release.
- German wording: during the betas the agent writes and ships German without Nico's read, as carefully as it can. Before the public release, Nico reads all German once.

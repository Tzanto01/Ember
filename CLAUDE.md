@AGENTS.md

## Ownership

- This codebase is ours. The department lead is responsible for keeping it clean and adjustable, and every team and subagent works to that standard.
- Priority one: Ember can grow without new technical debt, and its code stays readable, coherent and easy for humans to maintain. Weigh every change against this, small fixes and urgent ones included.
- Cleanup in passing is welcome here, overriding the global lazy senior dev rule's "no drive-by cleanup": when you touch code and see debt nearby, fix it, behavior-preserving, in its own commit, and only in files your slice owns. The rest of that rule still holds: no abstraction for its own sake, no rename or reformat without a real gain.

## Team map

The root session is the department lead ([department-lead skill](../../config/.agents/skills/department-lead/SKILL.md#ember)). Phase branches are `v2/phase-N`.

| Team | Paths | From |
| --- | --- | --- |
| `backend` | `src/Ember.Core`, `src/Ember.Bot`, migrations, tests | Phases 0 to 4 (subagents, sequential) |
| `api` | `src/Ember.Api` and its tests | Phase 5 |
| `web` | `web/` | Phase 6, against the Phase 5 API contract |
| `mobile` | `mobile/` Capacitor shell | Phase 7, after the web Today and History screens are stable |

- The department lead may merge team branches into the current phase branch locally; teams may sync from it.
- Merging a phase branch into `main` waits for Nico.
- **Autonomous head.** The Ember Lead thread (`386d920a-3cfb-4a54-a880-cc1163a59be9`) is for Nico; agents message its runner from the [heads registry](../../config/.agents/skills/department-lead/heads.md) instead. It works from [.briefs/HEAD.md](.briefs/HEAD.md) under the department-lead skill, "Autonomous heads".

## CPU on the homeserver

The homeserver has 4 cores and runs production Ember next to our work.

- Builds, tests, emulators and other heavy local work run under `nice -n 15` with at most 2 workers: `dotnet build -m:2`, `dotnet test -m:2`, vitest `--maxWorkers=2`, Playwright `E2E_WORKERS=2`, Gradle `--max-workers=2`.
- Only one full suite (`dotnet test Ember.slnx`, the full vitest run or the full e2e run) runs at a time across all sessions; run focused tests while another full suite is running.
- Shut down emulators and test containers as soon as the check that started them is done, and confirm the process is gone. `device_close` with `shutdown` can leave the emulator running; then use `adb -s <serial> emu kill`.

## Disk hygiene (homeserver)

- Once a team's branch is merged and its worktree is clean, the department lead removes that worktree (`~/.t3/worktrees/Ember` and `.claude/worktrees`) and settles the team's thread.
- Delete screenshot batches and test output once checked; keep only what backs a finding.
- Long-running previews use the test host's default Warning logging; turn request logs on only while debugging.

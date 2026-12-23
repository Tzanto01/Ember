---
name: verify
description: Run Ember's checks for a change before pushing or opening a pull request. Uses scripts/check.sh, which runs the same commands as each CI job, plus the end-to-end journeys for the changed area. Use when a change is ready to verify, before a push, or when CI failed and you want to reproduce it locally.
---

# verify

`scripts/check.sh` runs the commands of the CI jobs; each stage is one job and has its name. A stage that passes locally ran exactly what CI runs. Run it from the repository root.

## Pick the stages

| Change touches | Stages |
| --- | --- |
| `src/`, `tests/`, `ops/`, `Ember.slnx`, `Directory.Build.props` | `build-and-test` (and `migration-order` when it adds a migration) |
| `web/` | `web web-build`, then `e2e` for the changed area (below) |
| `web/` code the Android app uses, `mobile/` | `android` |
| `.github/`, `tools/staging-seed/`, `scripts/` | `repo-tools` |
| An API endpoint or contract the web app calls | `build-and-test web e2e` |

Before the pull request, or when unsure, run every stage: `scripts/check.sh`. It stops at the first failure and ends with a summary per stage.

## End-to-end for the changed area

Find the journeys that cover the change: `grep -rl '<route, page or label text>' web/e2e/*.spec.ts`. Run just those, then the whole `e2e` stage before the pull request:

```bash
scripts/check.sh e2e -- routines.spec.ts today-order-notes.spec.ts --project=chromium
```

The stage builds the web app, starts `tests/Ember.Api.TestHost` on port 5081 (`E2E_PORT` changes it) and stops it afterwards.

## Rules the script already keeps

- Outside CI it runs under `nice -n 15` with at most 2 workers and waits while any other `dotnet test`, `vitest` or `playwright test` runs on the machine. Don't start suites around it.
- `build-and-test` and `e2e` need Docker and fail at once without it; Docker-backed tests are never skipped. Report a Docker failure as such, never as green.
- It warns when the local Bun version differs from CI's.

## Report

Quote the summary block at the end of the run (each stage passed, failed or not run) and, for a failure, the first error line. A stage you did not run is not verified.

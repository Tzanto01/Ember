@AGENTS.md

## Ownership

- This codebase is ours. The department lead is responsible for keeping it clean and adjustable, and every team and subagent works to that standard.
- Priority one: Ember can grow without new technical debt, and its code stays readable, coherent and easy for humans to maintain. Weigh every change against this, small fixes and urgent ones included.

## Work flow

The issue, branch, pull request, merge, freeze and release steps are in the `issue-triage`, `release` and `release-hotfix` skills and the Ember row of the authority table. What only this repository adds:

- **Public.** No thread ids, private host names, credentials or user feedback text in issues, commits or files.
- **Branches.** `main` is the live version and only Nico merges into it; `main-pr-guard` closes every pull request into `main` that is not from a trusted author on `staging` or a `hotfix/*` branch. `staging` collects the next version, the one line in `VERSION` on `staging`, deploys to the staging server on every new commit and takes changes only through pull requests.
- **`version-gate`** fails a pull request into `staging` unless its milestone equals `VERSION` on `staging`, and while the release issue `Release <version>` carries `frozen` it passes only pull requests labelled `bug`. Give a Dependabot pull request the current milestone so it can judge it.

## Checks

- `scripts/check.sh` from the repository root runs exactly what CI runs: every stage with no arguments, or named stages (`build-and-test`, `migration-order`, `repo-tools`, `web`, `web-build`, `android`, `e2e`; Playwright arguments after `--`). The `verify` skill picks the stages for a change.
- Run it before every push that asks CI for a verdict and quote its summary. It keeps the CPU rules below by itself and fails when Docker is missing; a stage it did not run is not verified.

## CPU on the homeserver

The homeserver has 4 cores and runs production Ember next to our work.

- Builds, tests, emulators and other heavy local work run under `nice -n 15` with at most 2 workers: `dotnet build -m:2`, `dotnet test -m:2`, vitest `--maxWorkers=2`, Playwright `E2E_WORKERS=2`, Gradle `--max-workers=2`.
- Only one full suite (`dotnet test Ember.slnx`, the full vitest run or the full e2e run) runs at a time across all sessions; run focused tests while another full suite is running.
- Shut down emulators and test containers as soon as the check that started them is done, and confirm the process is gone. `device_close` with `shutdown` can leave the emulator running; then use `adb -s <serial> emu kill`.

## Disk hygiene (homeserver)

- Once a team's branch is merged and its worktree is clean, the department lead removes that worktree (`~/.t3/worktrees/Ember` and `.claude/worktrees`) and settles the team's thread.
- Delete screenshot batches and test output once checked; keep only what backs a finding.
- Long-running previews use the test host's default Warning logging; turn request logs on only while debugging.

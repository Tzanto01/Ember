@AGENTS.md

## Ownership

- This codebase is ours. The department lead is responsible for keeping it clean and adjustable, and every team and subagent works to that standard.
- Priority one: Ember can grow without new technical debt, and its code stays readable, coherent and easy for humans to maintain. Weigh every change against this, small fixes and urgent ones included.
- Cleanup in passing is welcome here, overriding the global lazy senior dev rule's "no drive-by cleanup": when you touch code and see debt nearby, fix it, behavior-preserving, in its own commit, and only in files your slice owns. The rest of that rule still holds: no abstraction for its own sake, no rename or reformat without a real gain.

## Work flow

One thread does one issue. Work is tracked in GitHub issues on this repository; the milestone is the version, labels carry everything else.

- **Branches.** `main` is the live version and only Nico merges into it. `staging` collects the next version, is deployed to the staging server on every new commit, and takes changes only through pull requests. The version it collects is the one line in `VERSION` on `staging`.
- **Issue first.** Every feature or bug fix has an issue with the sections `## Summary`, `## Plan`, `## How to test`, `## Expected behaviour` and the milestone named like `VERSION`. This repository is public: no thread ids, private host names, credentials or user feedback text in issues, commits or files. Every issue, pull request and comment an agent writes ends with `Filed by an agent.` unless it posts as `nw-agents` (check with `gh api user -q .login` right before posting). Bugs may start after triage; features wait for Nico's OK.
- **Thread.** The thread is named `#<number>: <issue title>` and linked to its issue.
- **Work branch** per issue from `staging`: `{type}/{issue}-{slug}` with type `feature`, `bug`, `chore` or `docs` (for example `bug/42-streak-resets-at-midnight`). No version in branch names.
- **Pull request into `staging`** with the issue's milestone, a speaking title, a description, `Closes #<issue>` and a "How to test" section. The `version-gate` check fails unless the milestone equals `VERSION` on `staging`.
- **Merging into `staging`.** A pull request by Nico or the agent account is merged by the agent itself with `gh pr merge --merge --match-head-commit <sha>` once GitHub reports it mergeable and every check on the head SHA has completed successfully; re-run every `version-gate` run on the head SHA right before merging, since a freeze or an older red run is only refreshed that way. Never `--admin`, never squash or rebase, never force push; bring a waiting branch up to date with `gh pr update-branch`. Pull requests by anyone else, Dependabot included, are reviewed, commented on or closed by judgement and merged only on Nico's explicit OK; give a Dependabot pull request the current milestone so `version-gate` can judge it.
- **Freeze.** The label `frozen` on the release issue `Release <version>` means feature freeze: only pull requests labelled `bug` pass `version-gate`.
- **Release.** Only Nico starts a release, with the `release` skill; it follows [docs/release/checklist.md](docs/release/checklist.md) and opens the pull request from `staging` into `main`, which Nico merges. Hotfixes use the `release-hotfix` skill: a `hotfix/{slug}` branch from `main`, a pull request into `main`, then `main` merged back into `staging` through a pull request. A pull request into `main` from anyone else, or from any other branch, is closed automatically.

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

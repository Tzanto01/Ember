# Branch rulesets and Actions policy

Definitions for the repository rulesets, applied by the owner with `gh api`. GitHub does not read these files; they are the record of what is applied.

| File | Branches | Rules |
| --- | --- | --- |
| `main.json` | `main` | Only the owner (admin bypass) updates it; no force push, no deletion. |
| `staging.json` | `staging` | Pull request required (merge commits only, no approval needed), the CI checks and `version-gate` must pass; no force push, no deletion. |
| `released.json` | `released/*` | No update, no deletion after creation. |

## Apply

`staging.json` requires `version-gate` and `ci-passed`; both run on every pull request into `staging` from the workflow files of that pull request. `ci-passed` succeeds only when every other job of `ci.yml` succeeded (on a push to `staging` it also accepts long jobs that `already-tested` skipped), so a new CI job joins the gate through its `needs` list, not through this file.

```sh
gh api -X POST repos/Tzanto01/Ember/rulesets --input .github/rulesets/main.json
gh api -X POST repos/Tzanto01/Ember/rulesets --input .github/rulesets/staging.json
gh api -X POST repos/Tzanto01/Ember/rulesets --input .github/rulesets/released.json
```

To change an applied ruleset, look up its id with `gh api repos/Tzanto01/Ember/rulesets` and send the file with `gh api -X PUT repos/Tzanto01/Ember/rulesets/<id> --input <file>`.

## Actions event policy for main-pr-guard

Public repositories block `pull_request_target` unless an Actions event policy allows it, and GitHub takes a `pull_request_target` workflow from the default branch only. `main-pr-guard` therefore runs once it is on `main` and this policy is applied (Settings, Actions, Policies, or):

```sh
gh api -X POST -H 'X-GitHub-Api-Version: 2026-03-10' repos/Tzanto01/Ember/actions/policies --input .github/rulesets/actions-policy-main-pr-guard.json
```

The policy allows the event only for `.github/workflows/main-pr-guard.yml`, which never checks out or runs pull request code.

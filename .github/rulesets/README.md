# Branch rulesets

Definitions for the repository rulesets, applied by the owner with `gh api`. GitHub does not read these files; they are the record of what is applied.

| File | Branches | Rules |
| --- | --- | --- |
| `main.json` | `main` | Only the owner (admin bypass) updates it; no force push, no deletion. |
| `staging.json` | `staging` | Pull request required (merge commits only, no approval needed), the CI checks and `version-gate` must pass; no force push, no deletion. |
| `released.json` | `released/*` | No update, no deletion after creation. |

## Apply

Order matters: `staging.json` requires `version-gate` and `repo-tools`, which only report once their workflow files are on `staging`. Apply it after the pull request that adds them has merged into `staging`, or every pull request into `staging` waits for a check that never comes.

```sh
gh api -X POST repos/Tzanto01/Ember/rulesets --input .github/rulesets/main.json
gh api -X POST repos/Tzanto01/Ember/rulesets --input .github/rulesets/staging.json
gh api -X POST repos/Tzanto01/Ember/rulesets --input .github/rulesets/released.json
```

To change an applied ruleset, look up its id with `gh api repos/Tzanto01/Ember/rulesets` and send the file with `gh api -X PUT repos/Tzanto01/Ember/rulesets/<id> --input <file>`.

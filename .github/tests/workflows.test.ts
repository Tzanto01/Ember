// Runs the shell of the version-gate, main-pr-guard, already-tested and ci-passed jobs, exactly as committed,
// against a fake gh CLI, and the migration-order check against a scratch git repository.
// Run: bun test .github/tests
import { describe, expect, test } from "bun:test";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const REPO = "Tzanto01/Ember";

type Step = { run: string; env: Record<string, string> };

function loadStep(workflow: string, job: string): { step: Step; doc: any } {
  const doc = Bun.YAML.parse(readFileSync(join(root, ".github/workflows", workflow), "utf8")) as any;
  const steps = doc.jobs[job].steps.filter((s: any) => s.run);
  expect(steps).toHaveLength(1);
  return { step: steps[0], doc };
}

function fakeBin(): string {
  const bin = mkdtempSync(join(tmpdir(), "fake-gh-"));
  const gh = join(bin, "gh");
  writeFileSync(gh, readFileSync(join(import.meta.dir, "fake-gh.sh")));
  chmodSync(gh, 0o755);
  return bin;
}
const bin = fakeBin();

function run(step: Step, state: object, event: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "wf-"));
  writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  const env: Record<string, string> = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: dir,
    FAKE_GH_STATE: join(dir, "state.json"),
    FAKE_GH_LOG: join(dir, "gh.log"),
    GITHUB_STEP_SUMMARY: join(dir, "summary.md"),
    GH_TOKEN: "fake",
    REPO,
  };
  for (const [k, v] of Object.entries(step.env)) {
    if (!String(v).includes("${{")) env[k] = String(v);
  }
  Object.assign(env, event);
  const p = Bun.spawnSync(["bash", "-e", "-c", step.run], { cwd: dir, env });
  const out = p.stdout.toString() + p.stderr.toString();
  const log = existsSync(env.FAKE_GH_LOG) ? readFileSync(env.FAKE_GH_LOG, "utf8") : "";
  return { code: p.exitCode, out, log, dir };
}

describe("version-gate", () => {
  const { step, doc } = loadStep("version-gate.yml", "version-gate");

  const pr = (over: object = {}) => ({
    base: { ref: "staging" },
    head: { ref: "feature/12-streak-badge", repo: { full_name: REPO } },
    user: { login: "Tzanto01" },
    ...over,
  });
  const issue = (milestone: string | null, labels: string[] = []) => ({
    milestone: milestone ? { title: milestone } : null,
    labels: labels.map((name) => ({ name })),
  });
  const releaseIssue = (version: string, labels: string[]) => ({
    number: 7,
    title: `Release ${version}`,
    labels: ["release", ...labels].map((name) => ({ name })),
  });
  const state = (over: object = {}) => ({
    version: "0.12.0-beta.1\n",
    pr: pr(),
    files: ["web/src/app.tsx"],
    issue: issue("0.12.0-beta.1"),
    issues: [releaseIssue("0.12.0-beta.1", [])],
    ...over,
  });
  const gate = (s: object) => run(step, s, { PR_NUMBER: "5" });

  test("runs on the triggers the contract names, with read-only permissions and its own if", () => {
    expect(doc.on.pull_request_target).toBeUndefined();
    expect(doc.on.pull_request.branches).toEqual(["staging"]);
    expect(doc.on.pull_request.types).toEqual(
      expect.arrayContaining(["opened", "synchronize", "milestoned", "demilestoned", "labeled", "unlabeled"]),
    );
    expect(doc.permissions).toEqual({});
    expect(doc.jobs["version-gate"].permissions).toEqual({ contents: "read", issues: "read", "pull-requests": "read" });
    expect(doc.jobs["version-gate"].if).toContain("staging");
    expect(step.env.EVENT_ACTION).toBe("${{ github.event.action }}");
    expect(doc.jobs["version-gate"].steps.some((s: any) => String(s.uses ?? "").includes("checkout"))).toBe(false);
    expect(step.run).not.toContain("${{");
  });

  test("passes when the milestone equals VERSION on staging", () => {
    const r = gate(state());
    expect(r.code).toBe(0);
    expect(r.out).toContain("milestone 0.12.0-beta.1");
    expect(r.log).toContain("contents/VERSION?ref=staging");
  });

  test("fails on a wrong milestone and names both versions", () => {
    const r = gate(state({ issue: issue("0.11.0-beta.1") }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("milestone is 0.11.0-beta.1, but staging collects 0.12.0-beta.1");
  });

  test("fails without a milestone", () => {
    const r = gate(state({ issue: issue(null) }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("no milestone; set the milestone 0.12.0-beta.1");
  });

  test("fails while frozen when the pull request is not labelled bug", () => {
    const r = gate(state({ issues: [releaseIssue("0.12.0-beta.1", ["frozen"])], issue: issue("0.12.0-beta.1", ["feature"]) }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("0.12.0-beta.1 is frozen (release issue #7");
  });

  test("passes while frozen when the pull request is labelled bug", () => {
    const r = gate(state({ issues: [releaseIssue("0.12.0-beta.1", ["frozen"])], issue: issue("0.12.0-beta.1", ["bug"]) }));
    expect(r.code).toBe(0);
    expect(r.out).toContain("frozen, labelled bug");
  });

  test("a frozen release issue of another version does not freeze this one", () => {
    const r = gate(state({ issues: [releaseIssue("0.11.0-beta.1", ["frozen"]), releaseIssue("0.12.0-beta.1", [])] }));
    expect(r.code).toBe(0);
  });

  test("still checks the milestone while frozen", () => {
    const r = gate(state({ issues: [releaseIssue("0.12.0-beta.1", ["frozen"])], issue: issue("0.11.0-beta.1", ["bug"]) }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("milestone is 0.11.0-beta.1");
  });

  describe("milestone and labels set after the pull request was opened", () => {
    const opened = (s: object, EVENT_ACTION = "opened") => run(step, s, { PR_NUMBER: "5", EVENT_ACTION, SETTLE_SECONDS: "0" });
    const issueReads = (log: string) => log.split("\n").filter((l) => l.endsWith("/issues/5")).length;

    test("waits on opened until the milestone arrives", () => {
      const r = opened(state({ issue_reads: [issue(null), issue(null), issue("0.12.0-beta.1")] }));
      expect(r.code).toBe(0);
      expect(issueReads(r.log)).toBe(3);
    });

    test("waits on reopened during a freeze until the bug label arrives", () => {
      const r = opened(
        state({
          issues: [releaseIssue("0.12.0-beta.1", ["frozen"])],
          issue_reads: [issue("0.12.0-beta.1"), issue("0.12.0-beta.1", ["bug"])],
        }),
        "reopened",
      );
      expect(r.code).toBe(0);
      expect(r.out).toContain("frozen, labelled bug");
    });

    test("fails on opened once the wait is over and names the milestone", () => {
      const r = opened(state({ issue: issue(null) }));
      expect(r.code).toBe(1);
      expect(r.out).toContain("no milestone; set the milestone 0.12.0-beta.1");
      expect(issueReads(r.log)).toBe(1 + Number(step.env.SETTLE_TRIES));
    });

    test("does not wait on any other event", () => {
      const r = opened(state({ issue_reads: [issue(null), issue("0.12.0-beta.1")] }), "demilestoned");
      expect(r.code).toBe(1);
      expect(issueReads(r.log)).toBe(1);
    });
  });

  test("passes with a notice when staging has no VERSION yet", () => {
    const s: any = state({ issue: issue(null) });
    delete s.version;
    const r = gate(s);
    expect(r.code).toBe(0);
    expect(r.out).toContain("::notice title=version-gate::staging has no VERSION file yet");
  });

  test("passes when the head is main of this repository (a hotfix merged back)", () => {
    const r = gate(
      state({
        pr: pr({ head: { ref: "main", repo: { full_name: REPO } } }),
        files: ["src/Ember.Api/Program.cs", "web/public/release-notes.json"],
        issue: issue(null),
      }),
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain("head is main");
  });

  test("a fork branch called main gets no exemption", () => {
    const r = gate(state({ pr: pr({ head: { ref: "main", repo: { full_name: "stranger/Ember" } } }), issue: issue(null) }));
    expect(r.code).toBe(1);
  });

  test("passes a chore/release-* bump by a trusted author that touches only VERSION and release notes", () => {
    const r = gate(
      state({
        pr: pr({ head: { ref: "chore/release-0.13.0-beta.1", repo: { full_name: REPO } } }),
        files: ["VERSION", "web/public/release-notes.json"],
        issue: issue(null),
      }),
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain("release bump chore/release-0.13.0-beta.1 by Tzanto01");
  });

  test("a release bump by an untrusted author is not exempt", () => {
    const r = gate(
      state({
        pr: pr({ head: { ref: "chore/release-9.9.9", repo: { full_name: REPO } }, user: { login: "stranger" } }),
        files: ["VERSION"],
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain("may change VERSION");
  });

  test("a release bump that also touches code is not exempt", () => {
    const r = gate(
      state({
        pr: pr({ head: { ref: "chore/release-0.13.0-beta.1", repo: { full_name: REPO } } }),
        files: ["VERSION", "src/Ember.Api/Program.cs"],
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain("may change VERSION");
  });

  test("an ordinary pull request that edits VERSION fails even with the right milestone", () => {
    const r = gate(state({ files: ["web/src/app.tsx", "VERSION"] }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("may change VERSION");
  });

  test("an ordinary pull request that edits the release notes fails and points at its description", () => {
    const r = gate(state({ files: ["web/src/app.tsx", "web/public/release-notes.json"] }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("put the release note in this pull request's description under ## Release note");
  });

  test("passes a chore/release-notes-* pull request by a trusted author that touches only the release notes", () => {
    const r = gate(
      state({
        pr: pr({ head: { ref: "chore/release-notes-0.12.0-beta.1", repo: { full_name: REPO } } }),
        files: ["web/public/release-notes.json"],
        issue: issue(null),
        issues: [releaseIssue("0.12.0-beta.1", ["frozen"])],
      }),
    );
    expect(r.code).toBe(0);
  });

  test("a chore/release-notes-* pull request that also touches code is not exempt", () => {
    const r = gate(
      state({
        pr: pr({ head: { ref: "chore/release-notes-0.12.0-beta.1", repo: { full_name: REPO } } }),
        files: ["web/public/release-notes.json", "web/src/app.tsx"],
      }),
    );
    expect(r.code).toBe(1);
    expect(r.out).toContain("may edit web/public/release-notes.json");
  });

  test("renaming the release notes away counts as editing them", () => {
    const r = gate(state({ files: [{ filename: "web/public/notes.json", previous_filename: "web/public/release-notes.json" }] }));
    expect(r.code).toBe(1);
    expect(r.out).toContain("under ## Release note");
  });

  test("passes without checks when the live base is no longer staging", () => {
    const r = gate(state({ pr: pr({ base: { ref: "main" } }), issue: issue(null) }));
    expect(r.code).toBe(0);
    expect(r.log).not.toContain("contents/VERSION");
  });
});

describe("main-pr-guard", () => {
  const { step, doc } = loadStep("main-pr-guard.yml", "main-pr-guard");

  const guard = (event: Partial<Record<string, string>>) =>
    run(step, {}, {
      PR_NUMBER: "9",
      PR_STATE: "open",
      AUTHOR: "Tzanto01",
      HEAD_REF: "staging",
      HEAD_REPO: REPO,
      ...event,
    } as Record<string, string>);
  const closed = (r: { log: string }) => r.log.includes("pr close 9 --repo Tzanto01/Ember");

  test("uses pull_request_target on main, never checks out code, and has the narrowest token", () => {
    expect(doc.on.pull_request_target.branches).toEqual(["main"]);
    expect(doc.on.pull_request_target.types).toEqual(["opened", "reopened", "edited", "synchronize"]);
    expect(doc.permissions).toEqual({});
    expect(doc.jobs["main-pr-guard"].permissions).toEqual({ "pull-requests": "write" });
    expect(doc.jobs["main-pr-guard"].steps.every((s: any) => !s.uses)).toBe(true);
    expect(step.run).not.toContain("${{");
  });

  test.each([
    ["Tzanto01", "staging"],
    ["nw-agents", "staging"],
    ["Tzanto01", "hotfix/login-loop"],
  ])("keeps a pull request by %s from %s open", (AUTHOR, HEAD_REF) => {
    const r = guard({ AUTHOR, HEAD_REF });
    expect(r.code).toBe(0);
    expect(closed(r)).toBe(false);
  });

  test.each([
    ["an untrusted author from staging", { AUTHOR: "stranger" }, "its author is not a trusted author"],
    ["a trusted author from a work branch", { HEAD_REF: "feature/12-streak-badge" }, "its head is not staging or a hotfix/* branch"],
    ["dependabot", { AUTHOR: "dependabot[bot]", HEAD_REF: "dependabot/bun/web/jsdom" }, "its author is not a trusted author"],
    ["a fork branch named staging", { HEAD_REPO: "stranger/Ember" }, "its head is not a branch of this repository"],
    ["a branch that only starts like hotfix", { HEAD_REF: "hotfixes/x" }, "its head is not staging or a hotfix/* branch"],
  ])("closes %s with a comment", (_name, event, reason) => {
    const r = guard(event);
    expect(r.code).toBe(0);
    expect(closed(r)).toBe(true);
    expect(r.log).toContain(`--comment Closed automatically: ${reason}.`);
  });

  test("does not try to close a pull request that is already closed", () => {
    const r = guard({ AUTHOR: "stranger", PR_STATE: "closed" });
    expect(r.code).toBe(0);
    expect(closed(r)).toBe(false);
  });

  test("never executes text from the head branch name", () => {
    const r = guard({ AUTHOR: "stranger", HEAD_REF: "x$(touch pwned)`touch pwned2`" });
    expect(closed(r)).toBe(true);
    expect(existsSync(join(r.dir, "pwned"))).toBe(false);
    expect(existsSync(join(r.dir, "pwned2"))).toBe(false);
  });
});

describe("already-tested", () => {
  const { step, doc } = loadStep("ci.yml", "already-tested");
  const push = { EVENT: "push", REF: "refs/heads/staging", SHA: "merge" };
  const commit = (tree: string, ...parents: string[]) => ({ tree: { sha: tree }, parents: parents.map((sha) => ({ sha })) });
  const tested = (conclusion: string | null, base = "staging") => ({ conclusion, display_title: `CI into ${base} - Streak badge` });
  const state = (over: object = {}) => ({
    commits: { merge: commit("t1", "old", "head"), head: commit("t1", "older") },
    behind_by: 0,
    runs: [tested("success")],
    ...over,
  });
  const skip = (s: object, event: Record<string, string> = push) => {
    const output = join(mkdtempSync(join(tmpdir(), "out-")), "output");
    const r = run(step, s, { ...event, GITHUB_OUTPUT: output });
    expect(r.code).toBe(0);
    return { answer: readFileSync(output, "utf8").trim(), log: r.log };
  };

  test("a pull request run's name carries the base it was tested against", () => {
    expect(doc["run-name"]).toContain("format('CI into {0} - {1}', github.base_ref,");
  });

  test("reads only, and its answer is the job's output", () => {
    expect(doc.jobs["already-tested"].permissions).toEqual({ actions: "read", contents: "read" });
    expect(doc.jobs["already-tested"].outputs).toEqual({ skip: "${{ steps.compare.outputs.skip }}" });
  });

  test("skips when the merge holds the files a successful pull request run tested", () => {
    const r = skip(state());
    expect(r.answer).toBe("skip=true");
    expect(r.log).toContain("runs?head_sha=head&event=pull_request");
  });

  test.each([
    ["a pull request", { ...push, EVENT: "pull_request", REF: "refs/pull/5/merge" }],
    ["a push to main", { ...push, REF: "refs/heads/main" }],
    ["a manual run on staging", { ...push, EVENT: "workflow_dispatch" }],
  ])("runs everything for %s", (_, event) => {
    expect(skip(state(), event).answer).toBe("skip=false");
  });

  test.each([
    ["the pull request was behind staging", { behind_by: 3 }],
    ["the merge differs from the pull request", { commits: { merge: commit("t2", "old", "head"), head: commit("t1", "older") } }],
    ["the commit is not a merge", { commits: { merge: commit("t1", "old") } }],
    ["the pull request run failed", { runs: [tested("failure")] }],
    ["the pull request run has not finished", { runs: [tested(null)] }],
    ["the pull request has no run", { runs: [] }],
    ["the run tested the branch against another base", { runs: [tested("success", "feature/12-parent")] }],
    ["a commit cannot be read", { commits: {} }],
  ])("runs everything when %s", (_, over) => {
    expect(skip(state(over)).answer).toBe("skip=false");
  });
});

describe("ci-passed", () => {
  const { step, doc } = loadStep("ci.yml", "ci-passed");
  const others = Object.keys(doc.jobs).filter((job) => job !== "ci-passed");

  const long = ["build-and-test", "web", "web-build", "android", "e2e"];

  const verdict = (results: Record<string, string>, skip = "false") =>
    run(step, {}, {
      NEEDS: JSON.stringify(
        Object.fromEntries(
          others.map((job) => [job, { result: results[job] ?? "success", outputs: job === "already-tested" ? { skip } : {} }]),
        ),
      ),
    });

  test("runs on every pull request, whatever its base, and on pushes to staging and main only", () => {
    expect(doc.on.pull_request).toBeNull();
    expect(doc.on.push.branches).toEqual(["staging", "main"]);
    expect("workflow_dispatch" in doc.on).toBe(true);
  });

  test("needs every other CI job, and only already-tested can skip the long ones", () => {
    expect(doc.jobs["ci-passed"].if).toBe("always()");
    expect([...doc.jobs["ci-passed"].needs].sort()).toEqual([...others].sort());
    const conditions = others.filter((job) => doc.jobs[job].if !== undefined).map((job) => [job, doc.jobs[job].needs, doc.jobs[job].if]);
    // !cancelled() makes the jobs run when already-tested itself fails; without it GitHub would skip them.
    const unlessSkipped = "${{ !cancelled() && needs.already-tested.outputs.skip != 'true' }}";
    expect(conditions).toEqual([
      ["build-and-test", "already-tested", unlessSkipped],
      ["web", "already-tested", unlessSkipped],
      ["web-build", "already-tested", unlessSkipped],
      ["android", "already-tested", unlessSkipped],
      ["e2e", "web-build", "${{ !cancelled() && needs.web-build.result == 'success' }}"],
    ]);
    expect(conditions.map(([job]) => job)).toEqual(long);
  });

  test("passes when already-tested skipped the long jobs", () => {
    expect(verdict(Object.fromEntries(long.map((job) => [job, "skipped"])), "true").code).toBe(0);
  });

  test.each(["failure", "cancelled"])("a %s still fails when already-tested said skip", (result) => {
    expect(verdict({ "migration-order": result }, "true").code).not.toBe(0);
  });

  test("passes when every job succeeded", () => {
    expect(verdict({}).code).toBe(0);
  });

  test.each(["failure", "skipped", "cancelled"])("fails and names the job when one is %s", (result) => {
    const r = verdict({ e2e: result });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`::error title=ci-passed::e2e: ${result}`);
  });
});

describe("migration-order", () => {
  const { step, doc } = loadStep("ci.yml", "migration-order");
  const MIGRATIONS = "src/Ember.Core/Data/Migrations";
  const gitEnv = {
    PATH: process.env.PATH!,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };

  const git = (dir: string, ...args: string[]) => {
    const p = Bun.spawnSync(["git", ...args], { cwd: dir, env: gitEnv });
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
    return p.stdout.toString().trim();
  };
  const commitMigration = (dir: string, id: string) => {
    mkdirSync(join(dir, MIGRATIONS), { recursive: true });
    writeFileSync(join(dir, MIGRATIONS, `${id}_Change${id}.cs`), "");
    writeFileSync(join(dir, MIGRATIONS, `${id}_Change${id}.Designer.cs`), "");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", id);
    return git(dir, "rev-parse", "HEAD");
  };

  // origin/main has one migration and origin/staging one newer; HEAD adds `added` on top of staging.
  function pullRequest(added: string) {
    const dir = mkdtempSync(join(tmpdir(), "migrations-"));
    git(dir, "init", "-q", "-b", "work");
    git(dir, "update-ref", "refs/remotes/origin/main", commitMigration(dir, "20261101000000"));
    git(dir, "update-ref", "refs/remotes/origin/staging", commitMigration(dir, "20261201000000"));
    commitMigration(dir, added);
    return dir;
  }

  // main got a hotfix migration staging lacks, staging added 20261201000000, and HEAD is the release:
  // staging merged into main and pushed.
  function release(hotfix: string) {
    const dir = mkdtempSync(join(tmpdir(), "migrations-"));
    git(dir, "init", "-q", "-b", "main");
    const start = commitMigration(dir, "20261101000000");
    const mainBefore = commitMigration(dir, hotfix);
    git(dir, "checkout", "-q", "-b", "staging", start);
    git(dir, "update-ref", "refs/remotes/origin/staging", commitMigration(dir, "20261201000000"));
    git(dir, "checkout", "-q", "main");
    git(dir, "merge", "-q", "--no-edit", "staging");
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    return { dir, mainBefore };
  }

  // The step calls scripts/check.sh, which works on the repository it sits in: put a copy in the scratch one.
  const check = (dir: string, event: Record<string, string>) => {
    mkdirSync(join(dir, "scripts"), { recursive: true });
    copyFileSync(join(root, "scripts/check.sh"), join(dir, "scripts/check.sh"));
    chmodSync(join(dir, "scripts/check.sh"), 0o755);
    const p = Bun.spawnSync(["bash", "-e", "-c", step.run], { cwd: dir, env: { ...gitEnv, ...event } });
    return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
  };

  test("takes its base from the event, with the full history checked out", () => {
    expect(step.env).toEqual({
      BASE_REF: "${{ github.base_ref }}",
      BEFORE: "${{ github.event.before }}",
      REF_NAME: "${{ github.ref_name }}",
    });
    expect(step.run).not.toContain("${{");
    expect(doc.jobs["migration-order"].steps[0].with["fetch-depth"]).toBe(0);
  });

  test("a pull request fails on a migration that sorts before its base's newest, even when it sorts after main's", () => {
    const r = check(pullRequest("20261115000000"), { BASE_REF: "staging" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("::error::Migration 20261115000000 does not sort after 20261201000000 on staging");
  });

  test("a pull request passes a migration that sorts after its base's newest", () => {
    expect(check(pullRequest("20261218000000"), { BASE_REF: "staging" }).code).toBe(0);
  });

  test("a push to main is checked against main before the push, not against staging", () => {
    const { dir, mainBefore } = release("20261210000000");
    const r = check(dir, { BEFORE: mainBefore, REF_NAME: "main" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("Migration 20261201000000 does not sort after 20261210000000 on the branch before this push");
  });

  test("a push of several commits is checked from the commit it replaced, not only the last one", () => {
    const { dir, mainBefore } = release("20261210000000");
    writeFileSync(join(dir, "README.md"), "after the release\n");
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "docs");
    const r = check(dir, { BEFORE: mainBefore, REF_NAME: "main" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("Migration 20261201000000 does not sort after 20261210000000");
  });

  test("a push whose previous commit is unknown is checked against the first parent", () => {
    const r = check(release("20261210000000").dir, { BEFORE: "0".repeat(40), REF_NAME: "main" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("Migration 20261201000000 does not sort after 20261210000000 on the branch before this push");
  });

  test("a release whose migrations sort after main's hotfix passes, pushed or run by hand on main", () => {
    const { dir, mainBefore } = release("20261120000000");
    expect(check(dir, { BEFORE: mainBefore, REF_NAME: "main" }).code).toBe(0);
    expect(check(dir, { REF_NAME: "main" }).code).toBe(0);
  });
});

describe("check script", () => {
  const doc = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")) as any;
  const jobs = Object.keys(doc.jobs).filter((job) => !["already-tested", "ci-passed"].includes(job));

  test("every CI job runs only scripts/check.sh with its own name, so a local run runs the same commands", () => {
    for (const job of jobs) {
      expect({ job, runs: doc.jobs[job].steps.filter((s: any) => s.run).map((s: any) => s.run) }).toEqual({
        job,
        runs: [`scripts/check.sh ${job}`],
      });
    }
  });

  test("has a stage for every CI job and none besides", () => {
    const p = Bun.spawnSync(["bash", join(root, "scripts/check.sh"), "--list"], { env: { PATH: process.env.PATH!, CI: "true" } });
    expect(p.exitCode).toBe(0);
    expect(p.stdout.toString().trim().split("\n")).toEqual(jobs);
  });
});

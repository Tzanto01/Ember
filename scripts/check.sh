#!/usr/bin/env bash
# Runs the checks CI runs. Each stage is one job of .github/workflows/ci.yml, and that job calls this
# script with its name, so a stage that passes here runs the same commands as in CI.
#
#   scripts/check.sh              every stage, in order, stopping at the first failure
#   scripts/check.sh web e2e      only these stages
#   scripts/check.sh --list       the stage names
#   scripts/check.sh e2e -- routines.spec.ts --project=chromium    Playwright arguments after --
#
# Outside CI (CI is not "true") it runs under nice 15 with at most 2 workers, and a test stage first
# waits for any other test run on the machine (this script, dotnet test, vitest, playwright test).
# The build-and-test and e2e stages need Docker and fail when it is unreachable; nothing is skipped.
set -euo pipefail

STAGES=(build-and-test migration-order repo-tools web web-build android e2e)

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
self=$root/scripts/check.sh
cd "$root"

in_ci() { [ "${CI:-}" = true ]; }

if ! in_ci && [ "$(nice)" -lt 15 ]; then
  exec nice -n $((15 - $(nice))) bash "$self" "$@"
fi

usage() { sed -n '2,12s/^# \{0,1\}//p' "$self"; }

is_one_of() {
  local item=$1 candidate
  shift
  for candidate in "$@"; do [ "$candidate" != "$item" ] || return 0; done
  return 1
}

args=("$@")
selected=()
e2e_args=()
while [ $# -gt 0 ]; do
  arg=$1
  shift
  case "$arg" in
    --) e2e_args=("$@"); break ;;
    -h|--help) usage; exit 0 ;;
    --list) printf '%s\n' "${STAGES[@]}"; exit 0 ;;
    -*) echo "check.sh: unknown option $arg" >&2; usage >&2; exit 2 ;;
    *)
      is_one_of "$arg" "${STAGES[@]}" || { echo "check.sh: unknown stage $arg (stages: ${STAGES[*]})" >&2; exit 2; }
      selected+=("$arg") ;;
  esac
done
[ ${#selected[@]} -gt 0 ] || selected=("${STAGES[@]}")
if [ ${#e2e_args[@]} -gt 0 ] && ! is_one_of e2e "${selected[@]}"; then
  echo "check.sh: arguments after -- go to Playwright and need the e2e stage" >&2
  exit 2
fi

# One local test run of this script at a time, across checkouts: the homeserver runs production next to
# us. flock -o holds the lock in the flock process alone, so build servers that outlive the run don't keep it.
TEST_STAGES=(build-and-test web android e2e)
needs_lock=false
for s in "${selected[@]}"; do
  if is_one_of "$s" "${TEST_STAGES[@]}"; then needs_lock=true; fi
done
if ! in_ci && $needs_lock && [ -z "${EMBER_CHECK_LOCK:-}" ]; then
  EMBER_CHECK_LOCK=/tmp/ember-check-$(id -u).lock
  export EMBER_CHECK_LOCK
  flock -n "$EMBER_CHECK_LOCK" true || echo "Another scripts/check.sh run is testing; waiting for it to finish."
  exec flock -o "$EMBER_CHECK_LOCK" bash "$self" "${args[@]}"
fi

if in_ci; then
  msbuild_workers=()
  vitest_workers=()
  gradle_workers=()
else
  msbuild_workers=(-m:2)
  vitest_workers=(--maxWorkers=2)
  gradle_workers=(--max-workers=2)
  export E2E_WORKERS=${E2E_WORKERS:-2}
fi

fail() { echo "::error::$*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

# Test runs started outside this script (dotnet test, vitest, playwright test). Our own ancestors are left
# out: a shell that started this script may name those commands in its arguments.
wait_for_other_tests() {
  ! in_ci || return 0
  local ancestors=" " pid=$$ others said=false
  while [ -n "$pid" ] && [ "$pid" -gt 1 ]; do
    ancestors+="$pid "
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ') || break
  done
  while others=$(pgrep -u "$(id -u)" -af 'dotnet test|[ /]vitest(\.mjs)?( |$)|playwright test' | while read -r p rest; do
    [[ "$ancestors" == *" $p "* ]] || echo "$p ${rest:0:140}"
  done) && [ -n "$others" ]; do
    $said || printf 'Waiting for other test runs on this machine to finish:\n%s\n' "$others"
    said=true
    sleep 15
  done
}

require_docker() {
  docker info >/dev/null 2>&1 || fail "Docker is not reachable, and the $1 stage needs it (PostgreSQL in Testcontainers). Start Docker and run it again."
}

bun_checked=false
check_bun() {
  $bun_checked && return 0
  local want have
  want=$(sed -n "s/^ *bun-version: '\(.*\)'/\1/p;T;q" .github/workflows/ci.yml)
  have=$(bun --version)
  [ "$have" = "$want" ] || echo "Warning: Bun $have here, CI uses $want."
  bun_checked=true
}

web_installed=false
web_install() {
  $web_installed && return 0
  check_bun
  step "bun install --frozen-lockfile"
  (cd web && bun install --frozen-lockfile)
  web_installed=true
}

stage_build-and-test() {
  wait_for_other_tests
  require_docker build-and-test
  step "dotnet restore"
  dotnet restore
  step "vulnerable packages"
  local report
  report=$(dotnet list package --vulnerable --include-transitive 2>&1) || { echo "$report"; fail "dotnet list package failed"; }
  echo "$report"
  ! grep -q "has the following vulnerable packages" <<<"$report" || fail "Vulnerable NuGet packages found"
  step "dotnet format"
  dotnet format Ember.slnx --verify-no-changes --no-restore
  step "dotnet build"
  dotnet build --no-restore -c Release "${msbuild_workers[@]}"
  step "OpenAPI document is current"
  git diff --exit-code -- docs/contracts/openapi.json || fail "docs/contracts/openapi.json is stale; build the API and commit it"
  step "dotnet test"
  # CI=true keeps Docker-backed tests from skipping (DockerFactAttribute).
  CI=true dotnet test --no-build -c Release --verbosity normal "${msbuild_workers[@]}"
}

# EF Core skips a migration whose id sorts before one already applied, so new ids must sort after every id
# on the branch they land on: a pull request's base (BASE_REF), the commit a push replaced (BEFORE), main
# for a manual run on main (REF_NAME), and staging anywhere else, a local run included.
stage_migration-order() {
  local dir=src/Ember.Core/Data/Migrations base where last added id fail=0
  ids() { sed -n 's|.*/\([0-9]\{14\}\)_[^/]*\.cs$|\1|p' | sort -u; }
  if [ -n "${BASE_REF:-}" ]; then
    base=origin/$BASE_REF; where=$BASE_REF
  elif [ -n "${BEFORE:-}" ]; then
    base=$BEFORE; where="the branch before this push"
    git cat-file -e "$BEFORE^{commit}" 2>/dev/null || base=HEAD^1
  elif [ "${REF_NAME:-}" = main ]; then
    base=origin/main; where=main
  else
    base=origin/staging; where=staging
  fi
  step "new migrations sort after $where ($base)"
  last=$(git ls-tree --name-only "$base" "$dir/" | ids | tail -1)
  [ -n "$last" ] || fail "No migrations found on $where"
  added=$(git diff --name-only --no-renames --diff-filter=A "$base...HEAD" -- "$dir" | ids)
  for id in $added; do
    if [[ ! "$id" > "$last" ]]; then
      echo "::error::Migration $id does not sort after $last on $where; create it with dotnet ef migrations add" >&2
      fail=1
    fi
  done
  return $fail
}

stage_repo-tools() {
  check_bun
  step "workflow gate and staging seed tests"
  bun test ./.github/tests ./tools/staging-seed
}

stage_web() {
  wait_for_other_tests
  web_install
  cd web
  step "API types are current"
  bun --bun run api:types:check
  step "lint"
  bun --bun run lint --max-warnings 0
  step "unit tests"
  # On Node (no --bun): the same tests take a sixth less CPU time than on Bun.
  bun run test "${vitest_workers[@]}"
  cd "$root"
}

web_built=false
stage_web-build() {
  web_install
  step "web build"
  (cd web && bun --bun run build)
  web_built=true
}

stage_android() {
  wait_for_other_tests
  web_install
  if [ -z "${ANDROID_HOME:-}${ANDROID_SDK_ROOT:-}" ] && [ ! -f mobile/android/local.properties ]; then
    [ -d "$HOME/Android/Sdk" ] || fail "No Android SDK: set ANDROID_HOME or sdk.dir in mobile/android/local.properties"
    export ANDROID_HOME=$HOME/Android/Sdk
  fi
  step "mobile build and Capacitor sync"
  (cd web && bun --bun run build:mobile && bunx cap sync android)
  cd mobile/android
  step "Android unit tests"
  ./gradlew --no-daemon "${gradle_workers[@]}" testBetaDebugUnitTest testPlayDebugUnitTest
  step "Android lint"
  ./gradlew --no-daemon "${gradle_workers[@]}" lintBetaDebug lintPlayDebug
  cd "$root"
}

host_pid=
stop_host() {
  [ -n "$host_pid" ] || return 0
  kill -TERM -- "-$host_pid" 2>/dev/null || true
  # The whole group: the host outlives dotnet run while it removes its PostgreSQL container.
  for _ in $(seq 1 30); do
    kill -0 -- "-$host_pid" 2>/dev/null || break
    sleep 1
  done
  kill -KILL -- "-$host_pid" 2>/dev/null || true
  wait "$host_pid" 2>/dev/null || true
  host_pid=
}

# CI downloads the web build from the web-build job; a local run builds it unless web-build just ran.
stage_e2e() {
  wait_for_other_tests
  require_docker e2e
  local port=${E2E_PORT:-5081} webroot=web/dist/ember-web/browser
  web_install
  step "Playwright Chromium"
  if in_ci; then
    (cd web && bunx playwright install --with-deps chromium)
    [ -d "$webroot" ] || fail "$webroot is missing; the e2e job downloads it from web-build"
  else
    (cd web && bunx playwright install chromium)
    $web_built || stage_web-build
  fi
  ! curl -fs "http://localhost:$port/health" >/dev/null 2>&1 || fail "Port $port is in use; stop that server or set E2E_PORT"
  step "build test host"
  dotnet build tests/Ember.Api.TestHost -c Release "${msbuild_workers[@]}"
  step "start test host on port $port"
  setsid dotnet run --no-build -c Release --project tests/Ember.Api.TestHost -- \
    --urls "http://localhost:$port" --webroot "$webroot" >testhost.log 2>&1 &
  host_pid=$!
  local up=false
  for _ in $(seq 1 60); do
    if curl -fs "http://localhost:$port/health"; then up=true; break; fi
    kill -0 "$host_pid" 2>/dev/null || break
    sleep 2
  done
  $up || { cat testhost.log; fail "The test host did not become healthy"; }
  step "end-to-end tests${E2E_SHARD:+, shard $E2E_SHARD}"
  (cd web && E2E_BASE_URL="http://localhost:$port" bunx playwright test ${E2E_SHARD:+"--shard=$E2E_SHARD"} "${e2e_args[@]}")
  stop_host
  rm -f testhost.log
}

results=()
current=
finish() {
  local code=$?
  stop_host
  [ -z "$current" ] || results+=("$current: FAILED")
  local s ran=" ${results[*]} "
  for s in "${selected[@]}"; do
    [[ "$ran" == *" $s: "* ]] || results+=("$s: not run")
  done
  printf '\n==> check.sh summary\n'
  printf '  %s\n' "${results[@]}"
  exit $code
}
trap finish EXIT

for s in "${selected[@]}"; do
  current=$s
  "stage_$s"
  current=
  results+=("$s: passed")
done

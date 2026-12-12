#!/usr/bin/env bash
set -euo pipefail

script=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/forge-scope.sh
repo=$(mktemp -d)
trap 'rm -rf -- "$repo"' EXIT
git -C "$repo" init -q -b main
cd "$repo"
git config user.name 'Forge scope test'
git config user.email forge-scope@example.invalid
git config commit.gpgsign false
git config core.hooksPath /dev/null
mkdir -p crates/sdk tests/fixtures packages/plugin-sdk .github/workflows .github/scripts
touch README.md Cargo.lock crates/sdk/lib.rs tests/fixtures/plugin.json packages/plugin-sdk/plugin-id-corpus.json
touch .github/workflows/ci.yml .github/scripts/forge-scope.sh
git add .
git commit -qm base
base=$(git rev-parse HEAD)

prepare_merge() {
  git commit -qam fixture
  fixture=$(git rev-parse HEAD)
  git switch --quiet --detach "$base"
  GIT_AUTHOR_NAME='Forge scope test' GIT_AUTHOR_EMAIL=forge-scope@example.invalid \
    git merge --quiet --no-ff --no-edit "$fixture"
  merge=$(git rev-parse HEAD)
}
run_case() {
  local label=$1 expected=$2
  prepare_merge
  result=$(bash "$script" "$merge" "$base")
  if [[ $result != "$expected" ]]; then
    printf '%s: expected %s, got %s\n' "$label" "$expected" "$result" >&2
    exit 1
  fi
  printf 'PASS: %s\n' "$label"
  git switch --quiet --detach "$base"
}

echo update > README.md
run_case 'documentation-only change skips the Rust pilot' 'rust=false'
echo update > .github/scripts/forge-scope.sh
run_case 'a selector-only change cannot omit its Forge pilot' 'rust=true'
echo update > .github/workflows/ci.yml
run_case 'a workflow-only change cannot omit its Forge pilot' 'rust=true'
echo update > Cargo.lock
run_case 'lockfile changes are Rust inputs' 'rust=true'
git rm --quiet crates/sdk/lib.rs
run_case 'deleted Rust source still triggers the pilot' 'rust=true'
git mv tests/fixtures/plugin.json 'manifest with spaces.json'
run_case 'moving a Rust fixture outside the watched paths counts' 'rust=true'
echo update > packages/plugin-sdk/plugin-id-corpus.json
run_case 'the Rust conformance corpus counts even though it lives in packages' 'rust=true'

if bash "$script" "$merge" "$fixture" >/dev/null 2>&1; then
  echo 'incorrect PR base was accepted' >&2
  exit 1
fi
echo 'PASS: rejected the second parent instead of the tested merge base'

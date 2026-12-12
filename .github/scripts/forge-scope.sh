#!/usr/bin/env bash
# Compare GitHub's tested pull-request merge against its base parent.
# Fail closed for the optional lane: a missing diff never changes LLVM CI.
set -euo pipefail

merge_sha=${1:-}
base_sha=${2:-}
if [[ ! $merge_sha =~ ^[0-9a-f]{40}$ || ! $base_sha =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Forge scope: missing or invalid merge/base revision' >&2
  exit 1
fi
if [[ $(git rev-parse --verify "$merge_sha^1") != "$base_sha" ]]; then
  echo 'Forge scope: the supplied base is not the first parent of the tested merge' >&2
  exit 1
fi

paths=$(mktemp)
trap 'rm -f -- "$paths"' EXIT
# Both sides of a rename must count, and paths may contain whitespace/newlines.
git diff --no-ext-diff --no-renames --name-only -z "$base_sha" "$merge_sha" -- > "$paths"
while IFS= read -r -d '' file; do
  case "$file" in
    Cargo.toml|Cargo.lock|.cargo/*|rust-toolchain|rust-toolchain.toml|\
    crates/*|tests/rust/*|tests/fixtures/*|examples/*/Cargo.toml|examples/*/*.rs|examples/*/plugin.json|\
    packages/plugin-sdk/plugin-id-corpus.json|.github/workflows/ci.yml|.github/scripts/forge-scope*)
      echo 'rust=true'
      exit 0
      ;;
  esac
done < "$paths"
echo 'rust=false'

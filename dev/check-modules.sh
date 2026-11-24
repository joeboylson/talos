#!/bin/sh
# Runs every module's own check (its check.sh: typecheck alone, its tests and
# its examples' tests), wherever the module lives: talos/src/talos-* and
# talos-server/src/talos-*. MODULE=<name> runs one. The tests, the deploy and
# GitHub's checks all call this, so a new module is checked everywhere at once.
set -e
cd "$(dirname "$0")/.."
found=0
for check in talos/src/talos-*/check.sh talos-server/src/talos-*/check.sh; do
  [ -f "$check" ] || continue
  module=$(basename "$(dirname "$check")")
  [ -z "$MODULE" ] || [ "$MODULE" = "$module" ] || continue
  found=1
  echo "== $module"
  sh "$check"
done
[ "$found" = 1 ] || { echo "check-modules: no module${MODULE:+ called $MODULE}" >&2; exit 1; }

#!/bin/sh
# talos-utils' own check: typecheck it on its own, then run its tests.
# dev/check-modules.sh calls this, and the module's own repo would too.
set -e
cd "$(dirname "$0")"
bun x tsc --noEmit -p tsconfig.json
# CI=true: a stray test.only fails instead of skipping the tests beside it.
CI=true bun test .

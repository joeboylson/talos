#!/bin/sh
# The deploy's checks, run the way the deploy runs them: in Linux, as root, on
# the Bun deploy/buildspec.yml pins, with git and pgrep present as on the build
# machine, from the files git would ship (uncommitted changes included). A test
# that only passes on a Mac, or only as a normal user, fails here first.
set -e
cd "$(dirname "$0")/../.."
BUN_VERSION=$(sed -n 's/^ *BUN_VERSION: *"\(.*\)"/\1/p' deploy/buildspec.yml)
test -n "$BUN_VERSION" || { echo "deploy-check: no BUN_VERSION in deploy/buildspec.yml" >&2; exit 1; }

# Files deleted but not yet committed are still listed by git, so only paths
# that exist go in. COPYFILE_DISABLE: no macOS ._ files in the copy.
git ls-files -z --cached --others --exclude-standard |
  perl -0 -ne 'chomp; print "$_\0" if -e' |
  COPYFILE_DISABLE=1 tar --null -T - -cf - |
  docker run --rm -i "oven/bun:$BUN_VERSION" sh -c '
    set -e
    mkdir /work && cd /work && tar -xf - 2>/dev/null
    export DEBIAN_FRONTEND=noninteractive
    apt-get -qq update >/dev/null && apt-get -qq install -y git procps >/dev/null 2>&1
    bun install --frozen-lockfile >/dev/null
    echo "deploy-check: as $(whoami), on bun $(bun --version)"
    bun dev/deploy-check/pre-build-commands.ts > /tmp/checks.sh
    sh -ex /tmp/checks.sh
    echo "deploy-check: passed"'

#!/bin/sh
# Bump TAG/repo literals in the release-bearing files, then build + checksums.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run difuh.tools.bump_release.main -- "$@"

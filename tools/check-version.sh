#!/bin/sh
# Verify that install.sh's TAG is the single source of truth for the release version.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run difuh.tools.check_version.main -- "$@"

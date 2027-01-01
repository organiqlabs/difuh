#!/bin/sh
# Regenerate every copy of the staged-diff deny-list from secret-excludes.registry.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run difuh.tools.generate_excludes.main -- "$@"

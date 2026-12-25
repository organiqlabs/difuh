#!/bin/sh
# Regenerate every copy of the staged-diff deny-list from secret-excludes.registry.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run quad.tools.generate_excludes.main -- "$@"

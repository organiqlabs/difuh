#!/bin/sh
# Network release gate: verify the published TAG artifacts and perform a
# throwaway --dir install. Requires network and a pushed tag.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run difuh.tools.check_release.main -- "$@"

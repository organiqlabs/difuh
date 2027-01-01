#!/bin/sh
# Regenerate checksums.txt (or verify it with --check): sha256 of install.sh
# and the published per-platform binaries present in the tree.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run difuh.tools.checksums.main -- "$@"

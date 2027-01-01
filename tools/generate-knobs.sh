#!/bin/sh
# Regenerate the knob documentation blocks from the hook constants.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run difuh.tools.generate_knobs.main -- "$@"

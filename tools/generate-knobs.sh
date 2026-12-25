#!/bin/sh
# Regenerate the knob documentation blocks from the hook constants.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec blood run quad.tools.generate_knobs.main -- "$@"

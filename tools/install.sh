#!/bin/sh
# Run the installer from a checkout (global by default), forwarding all arguments.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec sh install.sh "$@"

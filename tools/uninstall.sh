#!/bin/sh
# Run install.sh --uninstall from a checkout, forwarding all arguments.
set -eu
CDPATH= cd -- "$(dirname -- "$0")/.." || exit 1
exec sh install.sh --uninstall "$@"

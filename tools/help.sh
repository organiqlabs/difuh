#!/bin/sh
# Print the gate/install entry points (tools/*.sh scripts).
cat <<'EOF'
difuh commands (tools/*.sh scripts are the single source of truth):

  sh tools/test.sh                  run every local gate
  sh tools/build.sh                 build hook + installer binaries for this platform
  sh tools/bump-release.sh          bump TAG/repo literals, then build + checksums (pass --check to verify only)
  sh tools/check-version.sh         verify release references match TAG
  sh tools/generate-excludes.sh     regenerate deny-list copies from secret-excludes.registry
  sh tools/generate-knobs.sh        regenerate knob docs from hook constants
  sh tools/checksums.sh             regenerate checksums.txt after an artifact edit (--check verifies)
  sh tools/check-installed-hook.sh  verify the installed hook matches checksums.txt
  sh tools/check-release.sh         verify the published TAG (network; requires a pushed tag)
  sh tools/install.sh               run install.sh (global by default; pass args after the script)
  sh tools/uninstall.sh             run install.sh --uninstall (e.g. --dir PATH)
  blood test                        run the Blood unit suites
  blood check                       type/ownership-check the whole package
  blood lint                        lint the whole package

No Bun, no npm: the hook and installer are native Blood binaries; the
bootstrap and gates are POSIX sh delegating to `blood run`/`blood build`.
EOF

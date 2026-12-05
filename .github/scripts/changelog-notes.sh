#!/usr/bin/env bash
# Print the CHANGELOG.md section for one version, used as GitHub Release notes.
# Usage: changelog-notes.sh <version>   e.g. changelog-notes.sh 0.9.2
# Exits non-zero if the "## Version <version>" section is missing or empty.
set -euo pipefail

version="${1:?usage: changelog-notes.sh <version>}"
changelog="$(dirname "$0")/../../CHANGELOG.md"

notes="$(awk -v header="## Version ${version}" '
  $0 == header { found = 1; next }
  found && /^## / { exit }
  found { print }
' "$changelog")"

# strip leading/trailing blank lines
notes="$(printf '%s\n' "$notes" | sed -e '/./,$!d' | sed -e ':a' -e '/^\n*$/{$d;N;ba' -e '}')"

if [[ -z "$notes" ]]; then
  echo "No '## Version ${version}' section with content found in CHANGELOG.md" >&2
  exit 1
fi
printf '%s\n' "$notes"

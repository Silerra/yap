#!/usr/bin/env bash
set -euo pipefail

# Attaches Windows release artifacts (setup.exe, blockmap, win.zip, latest.yml)
# and merges their entries into SHA256SUMS on a GitHub release without touching
# any macOS assets, existing release notes, or published state.
#
# Usage:
#   scripts/attach-windows-release.sh <tag> <release-dir> [--create-draft]

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  echo "Usage: $0 <tag> <release-dir> [--create-draft]" >&2
  exit 2
fi

TAG="$1"
RELEASE_DIR="$2"
CREATE_DRAFT="${3:-}"

if [[ ! "$TAG" =~ ^v[0-9] ]]; then
  echo "Refusing non-version tag: $TAG" >&2
  exit 1
fi

if [ -n "$CREATE_DRAFT" ] && [ "$CREATE_DRAFT" != "--create-draft" ]; then
  echo "Unknown flag: $CREATE_DRAFT" >&2
  exit 2
fi

shopt -s nullglob
SETUP_EXES=("$RELEASE_DIR"/Yap-*-setup.exe)
BLOCKMAPS=("$RELEASE_DIR"/Yap-*-setup.exe.blockmap)
WIN_ZIPS=("$RELEASE_DIR"/Yap-*-win.zip)
LATEST_YML="$RELEASE_DIR/latest.yml"

if [ "${#SETUP_EXES[@]}" -ne 1 ]; then
  echo "Expected exactly one Yap-*-setup.exe in $RELEASE_DIR (found ${#SETUP_EXES[@]})" >&2
  exit 1
fi
if [ "${#BLOCKMAPS[@]}" -ne 1 ]; then
  echo "Expected exactly one Yap-*-setup.exe.blockmap in $RELEASE_DIR (found ${#BLOCKMAPS[@]})" >&2
  exit 1
fi
if [ "${#WIN_ZIPS[@]}" -ne 1 ]; then
  echo "Expected exactly one Yap-*-win.zip in $RELEASE_DIR (found ${#WIN_ZIPS[@]})" >&2
  exit 1
fi
if [ ! -f "$LATEST_YML" ]; then
  echo "Missing $LATEST_YML" >&2
  exit 1
fi

SETUP_EXE="${SETUP_EXES[0]}"
BLOCKMAP="${BLOCKMAPS[0]}"
WIN_ZIP="${WIN_ZIPS[0]}"
SETUP_NAME="$(basename "$SETUP_EXE")"
ZIP_NAME="$(basename "$WIN_ZIP")"

if ! grep -Fq "$SETUP_NAME" "$LATEST_YML"; then
  echo "$LATEST_YML does not reference $SETUP_NAME" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Generate standard sha256sum lines using basenames only (matches release convention).
WIN_SUMS="$TMP_DIR/windows.sha256"
(
  cd "$RELEASE_DIR"
  sha256sum "$SETUP_NAME" "$ZIP_NAME" > "$WIN_SUMS"
)

MERGED_SUMS="$TMP_DIR/SHA256SUMS"

if gh release view "$TAG" >/dev/null 2>&1; then
  echo "Release $TAG already exists; uploading Windows assets without modifying release metadata or macOS files."

  EXISTING_ASSETS="$(gh release view "$TAG" --json assets --jq '.assets[].name')"
  if printf '%s\n' "$EXISTING_ASSETS" | grep -Fxq "SHA256SUMS"; then
    gh release download "$TAG" --pattern "SHA256SUMS" --dir "$TMP_DIR"
    # Keep all non-Windows entries (for example macOS DMGs and ZIPs) and replace our Windows entries.
    grep -Ev "  (${SETUP_NAME//./\\.}|${ZIP_NAME//./\\.})$" "$TMP_DIR/SHA256SUMS" > "$MERGED_SUMS.existing" || true
    cat "$MERGED_SUMS.existing" "$WIN_SUMS" > "$MERGED_SUMS"
  else
    cp "$WIN_SUMS" "$MERGED_SUMS"
  fi

  echo "Updated SHA256SUMS:"
  cat "$MERGED_SUMS"

  gh release upload "$TAG" \
    "$SETUP_EXE" \
    "$BLOCKMAP" \
    "$WIN_ZIP" \
    "$LATEST_YML" \
    "$MERGED_SUMS" \
    --clobber
else
  if [ "$CREATE_DRAFT" != "--create-draft" ]; then
    echo "GitHub release $TAG does not exist (pass --create-draft to create a draft release)." >&2
    exit 1
  fi

  cp "$WIN_SUMS" "$MERGED_SUMS"
  echo "Creating draft release $TAG with Windows assets and SHA256SUMS:"
  cat "$MERGED_SUMS"

  NOTES_FILE="$TMP_DIR/notes.md"
  cat > "$NOTES_FILE" <<'EOF'
## Downloads

**Windows (x64):** download and run `Yap-<version>-setup.exe` below (updates land automatically on future releases). Because the installer is currently unsigned, Windows SmartScreen may ask for confirmation ("More info" -> "Run anyway"). Local GGUF models (Parakeet, Cohere) require the Microsoft Visual C++ 2015-2022 Redistributable (x64) 14.40 or newer.

**macOS:** signed and notarized builds (Apple Silicon and Intel) are uploaded manually before this draft is published.
EOF

  gh release create "$TAG" \
    "$SETUP_EXE" \
    "$BLOCKMAP" \
    "$WIN_ZIP" \
    "$LATEST_YML" \
    "$MERGED_SUMS" \
    --draft \
    --generate-notes \
    --title "Yap ${TAG#v}" \
    --notes-file "$NOTES_FILE"
fi

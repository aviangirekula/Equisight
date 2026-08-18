#!/bin/bash
# Snapshot the Lens project source (never the 57MB Cache) into checkpoints/NN/.
# Usage: scripts/snapshot.sh NN "one-line message"
set -euo pipefail
NN="$1"; MSG="${2:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/checkpoints/$NN"
mkdir -p "$DEST"
rsync -a --delete \
  --exclude 'Cache/' --exclude '*.lock' --exclude '.virtual-scene.json' \
  --exclude 'PluginsUserPreferences/' --exclude 'Packages/' \
  "$ROOT/lens/" "$DEST/lens/"
printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$MSG" > "$DEST/MESSAGE.txt"
du -sh "$DEST" | sed "s|$ROOT/||"

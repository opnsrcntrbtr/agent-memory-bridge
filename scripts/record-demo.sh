#!/usr/bin/env bash
set -euo pipefail

DURATION="${1:-52}"
RAW_MOV="/tmp/amb-demo-raw.mov"
OUT_DIR="docs/assets"
OUT_MP4="${OUT_DIR}/agent-memory-bridge-demo.mp4"

mkdir -p "${OUT_DIR}"
rm -f "${RAW_MOV}" "${OUT_MP4}"

# Bring AgentMemoryBridge to front and read its exact CGWindowBounds via CoreGraphics
osascript -e 'tell application "agent-memory-bridge-desktop" to activate' 2>/dev/null || true
sleep 0.5

BOUNDS=$(swift -e '
import CoreGraphics
let list = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
for w in list {
  let owner = w["kCGWindowOwnerName"] as? String ?? ""
  let name = w["kCGWindowName"] as? String ?? ""
  if owner.contains("agent-memory-bridge-desktop") && name == "AgentMemoryBridge" {
    if let b = w["kCGWindowBounds"] as? [String: Any],
       let x = b["X"] as? NSNumber, let y = b["Y"] as? NSNumber,
       let width = b["Width"] as? NSNumber, let height = b["Height"] as? NSNumber {
      print("\(x.intValue),\(y.intValue),\(width.intValue),\(height.intValue)")
      break
    }
  }
}
' 2>/dev/null || true)

if [[ -n "${BOUNDS}" ]]; then
  echo "Recording AgentMemoryBridge window (${BOUNDS}) for ${DURATION}s..."
  screencapture -v -T 1 -V "${DURATION}" -R "${BOUNDS}" "${RAW_MOV}"
else
  echo "Window bounds not detected; recording main display for ${DURATION}s..."
  screencapture -v -T 1 -V "${DURATION}" "${RAW_MOV}"
fi

echo "Encoding web-optimized H.264 MP4 (CRF 26, <=1280px, faststart)..."
ffmpeg -y -i "${RAW_MOV}" \
  -c:v libx264 -crf 26 -preset slow -pix_fmt yuv420p -r 30 \
  -vf "scale='min(1280,iw)':-2" \
  -movflags +faststart -an \
  "${OUT_MP4}"

rm -f "${RAW_MOV}"
ls -lh "${OUT_MP4}"

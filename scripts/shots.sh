#!/bin/sh
# Screenshot one screen of ACE in the simulator, on bundled fixtures (no server needed).
#
#   scripts/shots.sh <screen> [fixture]
#
# <screen>: brief | thread | today | people, or "specimen" for the type and token proof sheet.
# [fixture]: the bundled contract fixture, state.<fixture>.json (default: design).
# Writes ios/screenshots/<screen>.png (ios/screenshots/<screen>.<fixture>.png when the fixture is not design).
#
# Simulator: $ACE_SIM when set, else the name in ios/SIMULATOR.txt.
# Build folder: ios/DerivedData (never Xcode's shared one). ACE_SKIP_BUILD=1 reuses the last build.
set -eu
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"

screen="${1:-}"
fixture="${2:-design}"
case "$screen" in
  brief|thread|today|people|specimen) ;;
  *) echo "usage: scripts/shots.sh brief|thread|today|people|specimen [fixture]" >&2; exit 2 ;;
esac

root="$(cd "$(dirname "$0")/.." && pwd)"
ios="$root/ios"
sim="${ACE_SIM:-$(tr -d '\n' < "$ios/SIMULATOR.txt")}"
derived="$ios/DerivedData"
app="$derived/Build/Products/Debug-iphonesimulator/ACE.app"
bundle_id="com.aasish.ace"

# The simulator's id: the first available device with exactly this name.
udid="$(xcrun simctl list devices available | sed -n "s/^ *$sim (\([0-9A-F-]*\)) (.*$/\1/p" | head -n 1)"
if [ -z "$udid" ]; then
  echo "No available simulator named \"$sim\" (set ACE_SIM or edit ios/SIMULATOR.txt)" >&2
  exit 1
fi

if [ "${ACE_SKIP_BUILD:-0}" != "1" ]; then
  (cd "$ios" && xcodegen generate --quiet)
  xcodebuild -project "$ios/ACE.xcodeproj" -scheme ACE -configuration Debug \
    -destination "id=$udid" -derivedDataPath "$derived" build -quiet
fi
[ -d "$app" ] || { echo "No build at $app" >&2; exit 1; }

xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100 \
  --cellularBars 4 --wifiBars 3 >/dev/null 2>&1 || true
xcrun simctl install "$udid" "$app"

if [ "$screen" = "specimen" ]; then
  set -- -ACESpecimen YES -ACEFixture "$fixture"
else
  set -- -ACEFixture "$fixture" -ACEScreen "$screen"
fi
xcrun simctl launch --terminate-running-process "$udid" "$bundle_id" "$@" >/dev/null
sleep "${ACE_SHOT_WAIT:-3}"

mkdir -p "$ios/screenshots"
if [ "$fixture" = "design" ]; then out="$ios/screenshots/$screen.png"; else out="$ios/screenshots/$screen.$fixture.png"; fi
xcrun simctl io "$udid" screenshot --type=png "$out" >/dev/null 2>&1
[ -s "$out" ] || { echo "Screenshot failed: $out" >&2; exit 1; }
echo "$out"

#!/bin/sh
# Screenshot one screen of ACE in the simulator, on bundled fixtures (no server needed).
#
#   scripts/shots.sh <screen> [fixture]
#
# <screen>: brief | thread | today | people, "specimen" for the type and token proof sheet, "signin" for the sign-in
# screen (Debug stub session, empty fields), or "settings" for the settings sheet (taken by the UI test
# SettingsTests/testScreenshot, which taps the wordmark first).
# [fixture]: the bundled contract fixture, state.<fixture>.json (default: design).
# Writes ios/screenshots/<screen>.png (ios/screenshots/<screen>.<fixture>.png when the fixture is not design).
# "brief desk" is taken by the UI test DeskTests/testScreenshot, which scrolls Brief so the desk card (the last
# card, below the fold at rest) shows under the rows card.
#
# ACE_LIVE_URL=<url> shoots against a live server instead of a fixture (the local one from scripts/dev.sh, bearer
# "dev", design seed): the app gets -ACEBaseURL <url>, -ACENow $ACE_NOW (default 2026-12-07T02:30:00Z, the sample
# day's 08:00 IST) and -ACENoCalendar, and the file is ios/screenshots/<screen>.live.png.
#
# The shot waits for the screen to be drawn and settled rather than a fixed sleep, so a slow first launch after a
# build is not caught on the blank launch screen or mid-fade: three identical frames 0.5 s apart, at least
# ACE_SHOT_MIN seconds (default 1.5) after launch, and not blank (a blank frame compresses to a few hundredths of a
# byte per pixel; a drawn ACE screen, glow and type, to many times that). It gives up waiting after ACE_SHOT_WAIT
# seconds (default 20; an animated screen such as listening never settles) and takes the frame it has.
#
# Simulator: $ACE_SIM when set, else the name in ios/SIMULATOR.txt.
# Build folder: ios/DerivedData (never Xcode's shared one). ACE_SKIP_BUILD=1 reuses the last build.
set -eu
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"

screen="${1:-}"
fixture="${2:-design}"
case "$screen" in
  brief|thread|today|people|specimen|signin|settings) ;;
  *) echo "usage: scripts/shots.sh brief|thread|today|people|specimen|signin|settings [fixture]" >&2; exit 2 ;;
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

mkdir -p "$ios/screenshots"
if [ "$fixture" = "design" ]; then out="$ios/screenshots/$screen.png"; else out="$ios/screenshots/$screen.$fixture.png"; fi

# Settings is a sheet, and the desk card sits below the fold: a UI test opens or scrolls to it and writes the PNG
# (settings always runs on the design fixture).
ui_test=""
if [ "$screen" = "settings" ]; then
  out="$ios/screenshots/settings.png"
  ui_test="ACEUITests/SettingsTests/testScreenshot"
elif [ "$screen" = "brief" ] && [ "$fixture" = "desk" ] && [ -z "${ACE_LIVE_URL:-}" ]; then
  ui_test="ACEUITests/DeskTests/testScreenshot"
fi
if [ -n "$ui_test" ]; then
  rm -f "$out"
  xcrun simctl boot "$udid" 2>/dev/null || true
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl status_bar "$udid" override --time "9:41" --batteryState charged --batteryLevel 100 \
    --cellularBars 4 --wifiBars 3 >/dev/null 2>&1 || true
  (cd "$ios" && xcodegen generate --quiet)
  TEST_RUNNER_ACE_SHOT_OUT="$out" xcodebuild -project "$ios/ACE.xcodeproj" -scheme ACE -configuration Debug \
    -destination "id=$udid" -derivedDataPath "$derived" test \
    -only-testing:"$ui_test" -quiet >/dev/null
  [ -s "$out" ] || { echo "Screenshot failed: $out" >&2; exit 1; }
  echo "$out"
  exit 0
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

live="${ACE_LIVE_URL:-}"
if [ "$screen" = "specimen" ]; then
  set -- -ACESpecimen YES -ACEFixture "$fixture"
elif [ "$screen" = "signin" ]; then
  live=""
  set -- -ACESignInStub -ACENoCalendar
elif [ -n "$live" ]; then
  set -- -ACEBaseURL "$live" -ACENow "${ACE_NOW:-2026-12-07T02:30:00Z}" -ACENoCalendar -ACEScreen "$screen"
else
  set -- -ACEFixture "$fixture" -ACEScreen "$screen"
fi
xcrun simctl launch --terminate-running-process "$udid" "$bundle_id" "$@" >/dev/null

mkdir -p "$ios/screenshots"
if [ -n "$live" ] && [ "$screen" != "specimen" ]; then out="$ios/screenshots/$screen.live.png"
elif [ "$fixture" = "design" ]; then out="$ios/screenshots/$screen.png"
else out="$ios/screenshots/$screen.$fixture.png"; fi

# Wait for three identical frames in a row (the screen has loaded and its entrance has finished).
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
min_ticks=$(awk "BEGIN { print int(${ACE_SHOT_MIN:-1.5} * 2) }")
max_ticks=$(awk "BEGIN { print int(${ACE_SHOT_WAIT:-20} * 2) }")
tick=0
same=0
prev=""
while :; do
  sleep 0.5
  tick=$((tick + 1))
  xcrun simctl io "$udid" screenshot --type=png "$tmp/frame.png" >/dev/null 2>&1 || true
  sum="$(cksum < "$tmp/frame.png" 2>/dev/null || echo none)"
  if [ "$sum" = "$prev" ]; then same=$((same + 1)); else same=0; fi
  bytes=$(wc -c < "$tmp/frame.png" 2>/dev/null || echo 0)
  pixels=$(sips -g pixelWidth -g pixelHeight "$tmp/frame.png" 2>/dev/null | awk '/pixel/ { p = p ? p * $2 : $2 } END { print p + 0 }')
  drawn=$(awk "BEGIN { print ($bytes >= $pixels * 0.05) ? 1 : 0 }")
  if [ "$tick" -ge "$min_ticks" ] && [ "$same" -ge 2 ] && [ "$drawn" = 1 ]; then break; fi
  if [ "$tick" -ge "$max_ticks" ]; then echo "Screen did not settle in ${ACE_SHOT_WAIT:-20} s; taking it as is" >&2; break; fi
  prev="$sum"
done
cp "$tmp/frame.png" "$out"
[ -s "$out" ] || { echo "Screenshot failed: $out" >&2; exit 1; }
echo "$out"

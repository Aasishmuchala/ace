#!/bin/sh
# Opens ACE in the simulator against the local server, on the sample day, so you can click through it yourself.
#
#   scripts/demo.sh
#
# 1. Starts the local server (scripts/dev.sh: memory store, stub assistant, bearer "dev", design seed) unless one
#    already answers on ACE_PORT (default 4127). Its log: $TMPDIR/ace-dev-<port>.log. It keeps running after this
#    script ends; stop it with: pkill -f "next dev -p <port>".
# 2. Builds the app (ios/DerivedData), boots the simulator ($ACE_SIM, else ios/SIMULATOR.txt) and opens its window.
# 3. Installs ACE and launches it with -ACEBaseURL http://localhost:<port>, -ACENoCalendar (the simulator's empty
#    calendar would otherwise replace the sample day's meetings) and -ACENow $ACE_NOW (default
#    2026-12-07T02:30:00Z, the sample day's 08:00 IST; ACE_NOW=off uses the real clock).
#
# Safe to run again: a running server is reused, the build is incremental, the app is reinstalled and relaunched.
# ACE_SKIP_BUILD=1 reuses the last build.
#
# ACE_DEMO=stage7 shows the whole of Stage 7 on the Mac, with no microphone and no OpenAI account:
#   - also starts the OpenAI stand-in (scripts/openai-standin.mjs) on 127.0.0.1:$ACE_OPENAI_PORT (default 4391)
#     unless one already answers there; its log: $TMPDIR/ace-openai-<port>.log. It keeps running after this script
#     ends; stop it with: lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill. Its tokens are made up and open nothing.
#   - launches ACE on Thread with -ACEOpenAIBase and -ACEChatGPTReset (ChatGPT starts disconnected each time;
#     Settings, Continue with ChatGPT signs in to the stand-in), the
#     scripted voice engine (-ACEVoiceMode fake: tap Talk, and ACE "hears" one sentence of $ACE_VOICE_SCRIPT per
#     turn, sentences split by "|"; default "remind me to call the bank|Add reminder|What is waiting?") and the
#     device recorders (-ACEDeviceFake: "Add reminder" and the other card buttons succeed without the real apps).
# Only Debug builds read these switches; the build this script makes is a Debug build.
#
# Ports: only ACE_PORT and ACE_OPENAI_PORT are called; nothing is ever stopped.
set -eu
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"

root="$(cd "$(dirname "$0")/.." && pwd)"
ios="$root/ios"
port="${ACE_PORT:-4127}"
url="http://localhost:$port"
now="${ACE_NOW:-2026-12-07T02:30:00Z}"
sim="${ACE_SIM:-$(tr -d '\n' < "$ios/SIMULATOR.txt")}"
derived="$ios/DerivedData"
app="$derived/Build/Products/Debug-iphonesimulator/ACE.app"
bundle_id="com.aasish.ace"
log="${TMPDIR:-/tmp}/ace-dev-$port.log"
demo="${ACE_DEMO:-}"
openai_port="${ACE_OPENAI_PORT:-4391}"
openai_url="http://127.0.0.1:$openai_port"
openai_log="${TMPDIR:-/tmp}/ace-openai-$openai_port.log"
voice_script="${ACE_VOICE_SCRIPT:-remind me to call the bank|Add reminder|What is waiting?}"
case "$demo" in
  ""|stage7) ;;
  *) echo "demo: ACE_DEMO is \"$demo\"; leave it unset or use stage7" >&2; exit 2 ;;
esac

say() { echo "demo: $*"; }

# 1. The server.
if curl -sf "$url/api/health" >/dev/null 2>&1; then
  say "server already answering on $url"
else
  if [ ! -d "$root/server/node_modules" ]; then
    say "installing server packages"
    (cd "$root/server" && pnpm install --frozen-lockfile >/dev/null)
  fi
  say "starting the local server on $url (log: $log)"
  ACE_PORT="$port" nohup sh "$root/scripts/dev.sh" >"$log" 2>&1 </dev/null &
  i=0
  until curl -sf "$url/api/health" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 120 ]; then echo "demo: the server did not answer on $url in 120 s (see $log)" >&2; exit 1; fi
    sleep 1
  done
  # dev.sh loads the design seed once the server answers; wait for the sample day to be there.
  i=0
  until curl -sf -H "Authorization: Bearer dev" "$url/api/state" 2>/dev/null | grep -q '"rows"'; do
    i=$((i + 1))
    if [ "$i" -gt 30 ]; then echo "demo: the design seed did not load (see $log)" >&2; exit 1; fi
    sleep 1
  done
  say "server up"
fi

# 1b. Stage 7: the OpenAI stand-in.
if [ "$demo" = "stage7" ]; then
  if curl -sf "$openai_url/__log" >/dev/null 2>&1; then
    say "OpenAI stand-in already answering on $openai_url"
  else
    say "starting the OpenAI stand-in on $openai_url (log: $openai_log)"
    PORT="$openai_port" nohup node "$root/scripts/openai-standin.mjs" >"$openai_log" 2>&1 </dev/null &
    i=0
    until curl -sf "$openai_url/__log" >/dev/null 2>&1; do
      i=$((i + 1))
      if [ "$i" -gt 30 ]; then echo "demo: the stand-in did not answer on $openai_url in 30 s (see $openai_log)" >&2; exit 1; fi
      sleep 1
    done
    say "stand-in up"
  fi
fi

# 2. Build, boot, open the window.
udid="$(xcrun simctl list devices available | sed -n "s/^ *$sim (\([0-9A-F-]*\)) (.*$/\1/p" | head -n 1)"
if [ -z "$udid" ]; then
  echo "demo: no available simulator named \"$sim\" (set ACE_SIM or edit ios/SIMULATOR.txt)" >&2
  exit 1
fi

if [ "${ACE_SKIP_BUILD:-0}" != "1" ]; then
  say "building ACE"
  (cd "$ios" && xcodegen generate --quiet)
  xcodebuild -project "$ios/ACE.xcodeproj" -scheme ACE -configuration Debug \
    -destination "id=$udid" -derivedDataPath "$derived" build -quiet
fi
[ -d "$app" ] || { echo "demo: no build at $app" >&2; exit 1; }

say "booting $sim"
xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b >/dev/null
# The window: Simulator.app up to Xcode 26, DeviceHub.app (which hosts the simulators) from Xcode 27.
developer="$(xcode-select -p)"
if [ -d "$developer/Applications/Simulator.app" ]; then
  open "$developer/Applications/Simulator.app" --args -CurrentDeviceUDID "$udid"
elif [ -d "$developer/../Applications/DeviceHub.app" ]; then
  open "$developer/../Applications/DeviceHub.app"
else
  open -a Simulator --args -CurrentDeviceUDID "$udid" 2>/dev/null || say "no Simulator window app found; the simulator runs headless"
fi

# 3. Install and launch against the local server.
xcrun simctl install "$udid" "$app"
set -- -ACEBaseURL "$url" -ACENoCalendar
[ "$now" = "off" ] || set -- "$@" -ACENow "$now"
if [ "$demo" = "stage7" ]; then
  set -- "$@" -ACEScreen thread -ACEOpenAIBase "$openai_url" -ACEChatGPTReset -ACEVoiceMode fake -ACEVoiceScript "$voice_script" \
    -ACEDeviceFake
fi
xcrun simctl launch --terminate-running-process "$udid" "$bundle_id" "$@" >/dev/null
say "ACE is running on $sim against $url"
if [ "$demo" = "stage7" ]; then
  say "stage 7: Settings (tap ACE at the top), Continue with ChatGPT signs in to the stand-in on $openai_url;"
  say "stage 7: in Thread tap Talk; ACE hears, in turn: $voice_script"
fi

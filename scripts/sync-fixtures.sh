#!/bin/sh
# Copy the shared contract fixtures into the Swift package's test resources.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/ios/ACEKit/Tests/ACEKitTests/Fixtures"
mkdir -p "$dest"
cp "$root"/contract/fixtures/*.json "$dest"/
echo "synced $(ls "$root"/contract/fixtures/*.json | wc -l | tr -d ' ') fixtures to $dest"

# The server keeps its own copy of the thread seed, so server/ builds without the rest of the repo.
mkdir -p "$root/server/lib/store/fixtures"
cp "$root/contract/fixtures/messages.design.json" "$root/server/lib/store/fixtures/messages.design.json"
echo "synced messages.design.json to server/lib/store/fixtures"

# The fake desk serves its own copies of the desk fixtures, for the same reason.
mkdir -p "$root/server/lib/desk/fixtures"
cp "$root"/contract/fixtures/desk/*.json "$root/server/lib/desk/fixtures/"
echo "synced $(ls "$root"/contract/fixtures/desk/*.json | wc -l | tr -d ' ') desk fixtures to server/lib/desk/fixtures"

#!/bin/sh
# Copy the shared contract fixtures into the Swift package's test resources.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/ios/ACEKit/Tests/ACEKitTests/Fixtures"
mkdir -p "$dest"
cp "$root"/contract/fixtures/*.json "$dest"/
echo "synced $(ls "$root"/contract/fixtures/*.json | wc -l | tr -d ' ') fixtures to $dest"

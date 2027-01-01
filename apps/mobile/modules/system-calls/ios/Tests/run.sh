#!/bin/bash
# The phone's calls (CallDesk) with no phone: on a Mac, or anywhere with Swift.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
"${SWIFTC:-swiftc}" -swift-version 5 CallDesk.swift CallTargets.swift CallRingPush.swift CallNames.swift Tests/main.swift -o "$work/tests"
"$work/tests"

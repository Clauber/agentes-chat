#!/bin/bash
# Pictures of the car's screens (Demo/) on the CarPlay screen of the iOS Simulator, with nobody there to touch it, and a
# call placed from there that the phone's system takes, and ends. On a Mac with an Xcode whose Simulator has iOS 26 or
# later: pictures.sh <where the pictures go>. It takes over the mouse: CarPlay's screen is a window of the Simulator's,
# opened from its menu, and its icons take only a finger.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"
car=chat.agentes.car
"$here/build.sh" "$work" > "$work/build.log" 2>&1 || { cat "$work/build.log"; exit 1; }
grep -E "(warning|error):" "$work/build.log" | sort -u
. "$here/screen.sh"
xcrun simctl install "$udid" "$work/PhoneScreen.app" && xcrun simctl install "$udid" "$work/AgentesCar.app" || exit 1
xcrun simctl privacy "$udid" grant microphone "$car"
documents=$(xcrun simctl get_app_container "$udid" "$car" data)/Documents
mkdir -p "$documents"
open_car agentes || exit 1

# scene <name> <language>: a scene of the demo, opened from the car as a driver does, with no window of it on the phone.
# `heard`: the name said to Siri there. Closed while the car shows it, CarPlay would open it again by itself, and empty.
heard=
scene() {
  go_home || return
  xcrun simctl terminate "$udid" "$car" 2> /dev/null
  printf '%s\n' "$@" ${heard:+"$heard"} > "$documents/demo"
  open_app
}
trouble=0
wrong() { echo "::error::$*"; trouble=1; }
# only_in <scene> <language>: what no other scene shows, a name or the last of what the app says there. An accent is
# read as anything. `list` has nothing of its own, as its agents are on `live` too: those two are told apart by the app
# having been left and opened again.
only_in() {
  python3 - "$1" "$here/../../assets/locales/$2.json" << 'PY'
import json, re, sys
scene, words = sys.argv[1], json.load(open(sys.argv[2]))["ios"]["Localizable.strings"]
said = {"empty": "No agents yet", "off": "Calls aren't turned on", "offline": "No connection",
        "old": "The server needs an update", "signedOut": "Not signed in"}
end = " ".join(words[said[scene]].split()[-2:]) if scene in said else "standup" if scene == "live" else "Otto"
print(re.sub(r"[^\x00-\x7f]", ".{1,2}", end))
PY
}
# shoot <scene> <language> <name> [words]: its picture, once it has the words.
shoot() {
  local words
  words=${4:-$(only_in "$1" "$2")}
  for _ in 1 2; do
    scene "$1" "$2" && settled "$3" "$words" && return
  done
  wrong "The car's screen never showed $3"
}
for language in pt-BR en; do
  for scene in list live empty off offline old; do shoot "$scene" "$language" "$language-$scene"; done
done
# With nobody signed in the words are in the phone's own language.
shoot signedOut en signedOut
for language in de ja; do shoot live "$language" "$language-live"; done
shoot list pt-BR pt-BR-people && press_till Pessoas "Rita Alves" && settled pt-BR-people "Rita Alves"
xcrun simctl ui "$udid" appearance dark
shoot live pt-BR dark-live
press_till Pessoas "Rita Alves" && settled dark-people "Rita Alves"
xcrun simctl ui "$udid" appearance light
# With their leave, Siri is offered at the top of the list.
xcrun simctl privacy "$udid" grant siri "$car"
shoot list pt-BR pt-BR-siri
xcrun simctl privacy "$udid" revoke siri "$car"

# A call from the car: the agent's row says so and the car's clock takes the sign of a call, until it is over. Another
# began in a channel meanwhile, and is joined from the same list.
shoot begins en call-1-before
press_till Otto "In a call"
settled call-2-during "In a call" || wrong "The car's list never said that the phone is on a call"
[ "$(clock "$out/call-1-before.png")" = plain ] || wrong "The car's clock had a call's sign before any"
[ "$(clock "$out/call-2-during.png")" = call ] || wrong "The phone's system never took the call"
sleep 15
settled call-3-after
on "$out/call-3-after.png" "In a call" && wrong "The car's list goes on saying there is a call"
[ "$(clock "$out/call-3-after.png")" = plain ] || wrong "The phone's system still has the call"
press_till ".*standup" "In a call"
settled call-4-joined "In a call" || wrong "The call going on wasn't joined"
[ "$(clock "$out/call-4-joined.png")" = call ] || wrong "The phone's system never took the call going on"
for _ in 1 2; do
  scene microphone en && press_till Otto microphone && break
done
settled call-5-no-microphone microphone || wrong "Nothing said why nobody can be called"
heard="a Nína" shoot list en call-6-asked-of-siri "In a call"

# Closed from the phone while the car shows it, CarPlay opens the app again by itself and leaves its screen empty. That
# one is gone by the time anybody presses the icon, or by the time they press it again.
shoot list en closed-1-before
# Only of an app that had been there for a while.
sleep 20
xcrun simctl terminate "$udid" "$car"
sleep 5
open_app
settled closed-2-after Agents
on "$out/closed-2-after.png" Agents || { go_home; open_app; settled closed-2-after Agents; }
on "$out/closed-2-after.png" Agents || wrong "Closed while the car showed it, the app's screen stays empty"
xcrun simctl spawn "$udid" log show --last 5m --style compact --predicate 'eventMessage CONTAINS "AGENTES"' \
  | sed 's/.*AGENTES/  /' | tail -20
xcrun simctl shutdown "$udid"
ls -la "$out"
exit $trouble

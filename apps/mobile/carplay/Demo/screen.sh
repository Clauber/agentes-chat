# The CarPlay screen of the iOS Simulator, read and pressed with nobody at the Mac: sourced by pictures.sh and by
# whoever tries the whole app there. Boots the newest iPhone of the newest iOS and leaves its id in `udid`; needs `work`,
# a folder to work in, `out`, where pictures go, and `here`, this folder. `own`: an icon of the car's own, in its
# language.
own=${own:-Settings}
say() { echo "== $(date +%H:%M:%S) $*"; }

udid=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
devices = json.load(sys.stdin)["devices"]
version = lambda runtime: [int(n) for n in re.findall(r"\d+", runtime.split("iOS-")[-1])]
phones = [(version(r), int(m.group(1)), d["udid"]) for r, ds in devices.items() if "iOS-" in r and version(r) >= [26, 0]
          for d in ds if (m := re.fullmatch(r"iPhone (\d+)", d["name"]))]
print(max(phones)[2] if phones else "")')
if [ -z "$udid" ]; then echo "::error::No iPhone with iOS 26 or later in this Simulator"; exit 1; fi
# What a fresh Simulator does by itself and nobody needs here takes a small Mac, such as GitHub's, for minutes: its push
# service, which gets nowhere from there and never stops trying, the widgets and the wallpapers.
boot() {
  local service domain
  xcrun simctl boot "$udid" 2> /dev/null
  xcrun simctl bootstatus "$udid" -b > /dev/null
  for service in apsd chronod PosterBoard; do
    for domain in system "user/$(id -u)"; do
      xcrun simctl spawn "$udid" launchctl bootout "$domain/com.apple.$service" > /dev/null 2>&1
    done
  done
  say "the Simulator is up"
}
xcrun simctl boot "$udid" 2> /dev/null
xcrun swiftc -O "$here/Tools/find-text.swift" -o "$work/find-text" || exit 1
command -v cliclick > /dev/null || brew install --quiet cliclick
boot

# rest [looks]: until the Mac has a third of itself to spare, for five minutes at most. A small one has nothing left while a
# Simulator starts, and a finger pressed then may never be lifted: no later one is heard.
rest() {
  for _ in $(seq "${1:-60}"); do
    [ "$(top -l 2 -s 2 -n 0 | awk '/CPU usage/ {idle = $7} END {print int(idle)}')" -ge 33 ] && return
    sleep 3
  done
}
of_simulator() { osascript -e "tell application \"System Events\" to tell process \"Simulator\" to $1" 2> /dev/null; }
picture() { xcrun simctl io "$udid" screenshot --display=external "$1" > /dev/null 2>&1; }
# Whether a picture has the words, at the end of a line of it.
on() { "$work/find-text" "$1" | grep -iE "$2\$" > /dev/null; }

# open_car <the app's name>: the car's screen, hearing a finger: the app opens from its icon, and is left again. Where the
# Mac lost one as it lifted, no later one is heard until the Simulator starts anew.
open_car() {
  local n
  for n in 1 2 3; do
    find_car "$1" || return 1
    # The first time takes an app long.
    open_app 20 && go_home && return
    say "no finger is heard on the car's screen, try $n"
    osascript -e 'tell application "Simulator" to quit'
    sleep 5
    xcrun simctl shutdown "$udid" 2> /dev/null
    boot
  done
  echo "::error::The car's screen hears no finger"
  return 1
}
# find_car <the app's name>: the car's screen, from the Simulator's I/O menu once it has one, and where it is on the Mac's:
# the same words, found on a picture of each.
find_car() {
  rest
  open -a "$(xcode-select -p)/Applications/Simulator.app" --args -CurrentDeviceUDID "$udid"
  for _ in $(seq 60); do
    case "$(of_simulator 'get name of every menu bar item of menu bar 1')" in *I/O*) break ;; esac
    sleep 3
  done
  osascript -e 'tell application "Simulator" to activate'
  sleep 3
  local displays='menu 1 of menu item "External Displays" of menu 1 of menu bar item "I/O" of menu bar 1'
  for _ in $(seq 10); do
    of_simulator "click (first menu item of $displays whose name contains \"CarPlay\")" > /dev/null
    sleep 3
    case "$(of_simulator 'get name of every window')" in *CarPlay*) break ;; esac
  done
  for _ in $(seq 60); do
    picture "$work/home.png" && on "$work/home.png" " $1" && break
    sleep 3
  done
  if ! on "$work/home.png" " $1"; then
    echo "::error::The car's screen never listed the app"
    screencapture -x "$out/desktop.png"
    return 1
  fi
  sleep 2
  screencapture -x "$work/desktop.png"
  "$work/find-text" "$work/home.png" > "$work/car.txt"
  "$work/find-text" "$work/desktop.png" > "$work/mac.txt"
  aim=$(python3 - "$work/car.txt" "$work/mac.txt" << 'PY'
import collections, sys
def words(path):
    seen = [line.rstrip("\n").split(" ", 2) for line in open(path)]
    once = collections.Counter(w for _, _, w in seen)
    return {w: (int(x), int(y)) for x, y, w in seen if once[w] == 1}
car, mac = words(sys.argv[1]), words(sys.argv[2])
both = [(car[w], mac[w]) for w in car if w in mac]
def line(axis):
    a, b = [p[0][axis] for p in both], [p[1][axis] for p in both]
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    slope = sum((x - ma) * (y - mb) for x, y in zip(a, b)) / sum((x - ma) ** 2 for x in a)
    return slope, mb - slope * ma
print(*line(0), *line(1))
PY
  ) || { echo "::error::The car's screen isn't in sight on the desktop"; cp "$work/desktop.png" "$out/"; return 1; }
  # The app's icon, over its name.
  local x y
  read -r x y _ < <(grep -i " $1$" "$work/car.txt")
  icon="$x $((y - 88))"
  say "the car's screen: $aim"
  rest
}

# press <x> <y> [for how long, in ms]: a finger on the car's screen, at a point of its picture. Short, as a slow Mac makes
# it longer, and one that stays is another gesture there: it picks no row, and calls Siri on the key that goes home.
press() {
  local at
  at=$(python3 -c "sx, ox, sy, oy = map(float, '$aim'.split()); print(f'{ox + sx * $1:.0f},{oy + sy * $2:.0f}')")
  osascript -e 'tell application "Simulator" to activate'
  cliclick "dd:$at" "w:${3:-80}" "du:$at"
}
# On the words, wherever they are now.
press_words() {
  local x y
  picture "$work/now.png"
  read -r x y _ < <("$work/find-text" "$work/now.png" | grep " $1$")
  [ -n "${x:-}" ] && press "$x" "$y"
}
# press_till <words> <others>: on the words, until the others are there. Now and then a Mac loses a finger as it lifts.
press_till() {
  for _ in 1 2 3; do
    press_words "$1" || return 1
    for _ in 1 2 3 4 5 6; do
      sleep 1
      picture "$work/now.png" && on "$work/now.png" "$2" && return 0
    done
  done
  return 1
}
# Back to the car's own icons, by the key at the foot of its side. A finger that a busy Mac holds too long calls Siri, whose
# notice of being nowhere in the Simulator stays until it is dismissed: the Mac rests before the next. Fails where it lost
# every finger.
go_home() {
  local n
  for n in 1 2 3 4 5 6 7 8; do
    picture "$work/now.png" && on "$work/now.png" " $own" && return
    [ "$n" -gt 2 ] && rest 10
    press_words Dismiss || press 53 443
    sleep 3
  done
  return 1
}
# open_app [looks]: the app, from its icon among the car's own. Pressed again only long after: by then a slow Mac may have
# opened it, and where the icon was somebody can be called.
open_app() {
  for _ in 1 2 3; do
    sleep 1
    press $icon
    for _ in $(seq "${1:-8}"); do
      sleep 2
      picture "$work/now.png" || continue
      if on "$work/now.png" Dismiss; then press_words Dismiss; continue; fi
      on "$work/now.png" " $own" || return 0
    done
  done
  # What took the finger may be seen on the Mac's own screen.
  screencapture -x "$out/desktop.png"
  return 1
}
# settled <name> [words]: the picture once nothing moves on it and it has the words, or after fifteen seconds. Whether it
# has them.
settled() {
  picture "$work/now.png"
  for _ in $(seq 15); do
    mv "$work/now.png" "$work/before.png"
    sleep 1
    picture "$work/now.png" && cmp -s "$work/now.png" "$work/before.png" && { [ -z "${2:-}" ] || on "$work/now.png" "$2"; } && break
  done
  cp "$work/now.png" "$out/$1.png" && say "$1"
  [ -z "${2:-}" ] || on "$work/now.png" "$2"
}
# What the car's clock is on a picture: `call` where it stands on green, the system's sign that the phone is on one.
clock() {
  python3 - "$1" << 'PY'
import struct, sys, zlib
data = open(sys.argv[1], "rb").read()
at, packed = 8, b""
while at < len(data):
    size, kind = struct.unpack(">I4s", data[at:at + 8])
    body = data[at + 8:at + 8 + size]
    if kind == b"IHDR": wide, tall, depth, colour = struct.unpack(">IIBB", body[:10])
    if kind == b"IDAT": packed += body
    at += size + 12
step = depth // 8
dot = {2: 3, 6: 4}[colour] * step
line, raw = wide * dot, zlib.decompress(packed)
above, green = bytearray(line), 0
# It is in the corner: an eighth of the picture down, a ninth across.
for y in range(tall // 8):
    start = y * (line + 1)
    how, row = raw[start], bytearray(raw[start + 1:start + 1 + line])
    for i in range(line):
        left, over = row[i - dot] if i >= dot else 0, above[i]
        corner = above[i - dot] if i >= dot else 0
        guess = left + over - corner
        near = min((abs(guess - v), n, v) for n, v in enumerate((left, over, corner)))[2]
        row[i] = (row[i] + (0, left, over, (left + over) // 2, near)[how]) & 255
    above = row
    for x in range(wide // 9):
        red, grass, blue = (row[x * dot + n * step] for n in range(3))
        green += grass > 150 and grass - red > 80 and grass - blue > 60
print("call" if green > 400 else "plain")
PY
}

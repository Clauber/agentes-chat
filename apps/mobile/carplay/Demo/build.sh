#!/bin/bash
# The car's screens as an app of their own for the iOS Simulator: the car's Swift, the phone's calls (modules/system-calls),
# the agents' faces (watch/Shared) and the made-up team (Demo/), with the app's words and icon. Beside it, what stands in
# for the phone's own call screen (Demo/PhoneScreen). No CocoaPods, no React Native, no project: seconds, not the phone
# app's half hour. Usage: build.sh <where the two .app go>
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
mobile=$(cd "$here/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# bundle <the .app or .appex> <id> <entitlements> <Info.plist's own part> <Swift files…>
bundle() {
  local app=$1 id=$2 rights=$3 plist=$4 name kind=APPL link=()
  name=$(basename "${app%.*}")
  shift 4
  if [ "${app##*.}" = appex ]; then
    kind='XPC!'
    link=(-application-extension -Xlinker -e -Xlinker _NSExtensionMain)
  fi
  rm -rf "$app"
  mkdir -p "$app"
  # The team is the one Xcode writes where there is none: CarPlay's screens stay empty for an app whose team hasn't ten
  # characters.
  cat > "$work/$name.entitlements" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>application-identifier</key><string>FAKETEAMID.$id</string>$rights</dict></plist>
PLIST
  # The Simulator reads what an app is entitled to from here. In the signature, a Mac would take it for an app of its own
  # with a right nobody gave it, and never let it start. The iOS is the phone app's oldest: what it lacks is an error here
  # too.
  xcrun -sdk iphonesimulator swiftc -parse-as-library -swift-version 5 -O \
    -target "$(uname -m)-apple-ios16.4-simulator" -module-name "$name" ${link[@]+"${link[@]}"} "$@" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker "$work/$name.entitlements" \
    -o "$app/$name"
  cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>$name</string>
  <key>CFBundleIdentifier</key><string>$id</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundlePackageType</key><string>$kind</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>16.4</string>
  <key>UIDeviceFamily</key><array><integer>1</integer></array>
  $plist
</dict></plist>
PLIST
}
window() {
  echo "<key>UIWindowSceneSessionRoleApplication</key><array><dict>
    <key>UISceneConfigurationName</key><string>Phone</string><key>UISceneDelegateClassName</key><string>$1</string>
  </dict></array>"
}

calls="$mobile/modules/system-calls/ios"
# The folder the app shares with its Siri extension, in the entitlements and in the Info.plist of both.
group=group.chat.agentes.car
shares="<key>com.apple.security.application-groups</key><array><string>$group</string></array>"
car="$1/AgentesCar.app"
bundle "$car" chat.agentes.car "
  <key>com.apple.developer.carplay-communication</key><true/><key>com.apple.developer.siri</key><true/>$shares" "
  <key>AgentesAppGroup</key><string>$group</string>
  <key>UILaunchScreen</key><dict/>
  <key>CFBundleDisplayName</key><string>agentes</string>
  <key>CFBundleIcons</key><dict><key>CFBundlePrimaryIcon</key><dict>
    <key>CFBundleIconFiles</key><array><string>AppIcon60x60</string></array>
    <key>CFBundleIconName</key><string>AppIcon</string>
  </dict></dict>
  <key>NSMicrophoneUsageDescription</key><string>For calls.</string>
  <key>NSSiriUsageDescription</key><string>For calls.</string>
  <key>NSUserActivityTypes</key><array><string>INStartCallIntent</string></array>
  <key>UIBackgroundModes</key><array><string>audio</string><string>voip</string></array>
  <key>UIApplicationSceneManifest</key><dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
    <key>UISceneConfigurations</key><dict>
      $(window AgentesCar.DemoWindow)
      <key>CPTemplateApplicationSceneSessionRoleApplication</key><array><dict>
        <key>UISceneClassName</key><string>CPTemplateApplicationScene</string>
        <key>UISceneConfigurationName</key><string>Car</string>
        <key>UISceneDelegateClassName</key><string>AgentesCar.CarSceneDelegate</string>
      </dict></array>
    </dict>
  </dict>" \
  "$here"/*.swift "$here"/Demo/*.swift "$mobile"/watch/Shared/{AgentFace,Accessories,Look}.swift \
  "$mobile/call-intents/CallIntents.swift" \
  "$calls"/{CallActivity,CallDesk,CallKitSystem,CallNames,CallRingPush,CallTargets}.swift

# Siri's extension: no car lists the app without it.
bundle "$car/PlugIns/CallIntents.appex" chat.agentes.car.CallIntents "$shares" "
  <key>AgentesAppGroup</key><string>$group</string>
  <key>CFBundleDisplayName</key><string>agentes</string>
  <key>NSExtension</key><dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.intents-service</string>
    <key>NSExtensionPrincipalClass</key><string>CallIntents.CallIntents</string>
    <key>NSExtensionAttributes</key><dict>
      <key>IntentsSupported</key><array><string>INStartCallIntent</string></array>
      <key>IntentsRestrictedWhileLocked</key><array/>
    </dict>
  </dict>" "$mobile/call-intents/CallIntents.swift" "$calls"/{CallNames,CallTargets}.swift

cp "$calls/CallMark.png" "$car/"
icon="$mobile/assets/app-icons/peekNight/ios.png"
sips -z 120 120 "$icon" --out "$car/AppIcon60x60@2x.png" > /dev/null
sips -z 180 180 "$icon" --out "$car/AppIcon60x60@3x.png" > /dev/null
# The app's own words, in every language, as `expo prebuild` writes them.
python3 - "$mobile/assets/locales" "$car" <<'PY'
import json, pathlib, sys
for file in pathlib.Path(sys.argv[1]).glob("*.json"):
    words = json.loads(file.read_text())["ios"]["Localizable.strings"]
    folder = pathlib.Path(sys.argv[2]) / f"{file.stem}.lproj"
    folder.mkdir()
    lines = [f"{json.dumps(k, ensure_ascii=False)} = {json.dumps(v, ensure_ascii=False)};" for k, v in words.items()]
    (folder / "Localizable.strings").write_text("\n".join(lines) + "\n")
PY

bundle "$1/PhoneScreen.app" chat.agentes.phonescreen "" "
  <key>UILaunchScreen</key><dict/>
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>calls</string>
    <key>CFBundleURLSchemes</key><array><string>facetime</string><string>facetime-audio</string></array>
  </dict></array>
  <key>UIApplicationSceneManifest</key><dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
    <key>UISceneConfigurations</key><dict>$(window PhoneScreen.PhoneScreenWindow)</dict>
  </dict>" "$here"/Demo/PhoneScreen/PhoneScreen.swift

codesign --force --sign - "$car/PlugIns/CallIntents.appex" "$car" "$1/PhoneScreen.app"

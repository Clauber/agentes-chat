# agentes (phone app)

Expo + React Native app for agentes.chat (ADR 0035).

Code is checked in CI (`.github/workflows/ci.yml`: lint, typecheck,
unit tests of the pure logic in `apps/mobile/test`). Android builds on the **Android build** workflow
(`.github/workflows/android.yml`) and iOS on **iOS build** (`.github/workflows/ios.yml`).
The native projects (`ios/`, `android/`) are made from `app.config.ts` and `plugins/` by `expo prebuild` and never
committed. **Credentials never go in the repo** (it is public): the upload key, Firebase's files and store accounts
live in GitHub's secrets or the stores.

## Versions

Each store has its own version in `versions.json` (`app.config.ts` takes the one of the platform it builds,
`APP_PLATFORM`). The **iOS build** and the **Android build** raise their own on main, as the desktop app's release does:
`release` = fix (0.0.x), feature (0.x.0) or major (x.0.0) commits the new version to main and tags `ios-v<version>` or
`android-v<version>` before building (`.github/actions/mobile-version`, with the `RELEASE_DEPLOY_KEY` deploy key the
desktop release pushes with). `none`, a branch, an iOS build not sent to TestFlight and an Android preview build the
current version. Build numbers keep growing on their own (each workflow's base plus its run number). On TestFlight the
first build of each new version goes through Apple's beta review before the public group gets it.

## Android on GitHub Actions

Run **Android build** (Actions → Run workflow) with `preview` (an arm64 APK to install directly, kept as the run's
artifact) or `production` (an app bundle for arm64 and 32-bit ARM phones; with `PLAY_SERVICE_ACCOUNT_JSON` set it also
goes to the Play Store's internal track as a draft). It runs `expo prebuild --platform android --clean` and Gradle on
GitHub's standard runner (or `CI_RUNNER_XLARGE`), with extra swap and two Gradle workers so it fits in 16 GB;
`plugins/with-android-release-signing.js` signs the release with the upload key from the environment. Nothing goes
through EAS.

One time, in GitHub → Settings: an environment named `release` (Environments) that takes only the refs a release runs
from (`main`, `release/phone-*`, `release/desktop-*` and `v*` tags). The keys below are its secrets, never the
repository's: a `preview` or an emulator run reads none.
1. The upload key: make one once (`keytool -genkeypair -v -storetype PKCS12 -keystore upload.keystore -alias upload
   -keyalg RSA -keysize 2048 -validity 10000`) and keep it and its password somewhere safe; every update on the Play
   Store is signed with it (Play App Signing lets Google reset a lost one). Add `ANDROID_KEYSTORE_BASE64`
   (`base64 -i upload.keystore`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`upload`) and
   `ANDROID_KEY_PASSWORD` (a PKCS12 keystore uses the same password for both). Without them a `production` build
   stops at its first step.
2. Optional: `GOOGLE_SERVICES_JSON_BASE64`, Firebase's `google-services.json` in base64, for push on Android. The
   file must list the package `chat.agentes.app`; otherwise the build is made without push and the run says so. A
   `preview` never gets push. The server sends those pushes to Firebase itself, with a service account of the same
   Firebase project (`FIREBASE_SERVICE_ACCOUNT`); other servers send through its push relay (ADR 0152).
3. The repository's variable `ANDROID_VERSION_CODE_BASE` (Secrets and variables → Actions → Variables), added
   to the run number: the last version code on Play, or `0` before the first upload. A production build stops at once
   without it.
4. Optional: `PLAY_SERVICE_ACCOUNT_JSON` (a Play Console service account allowed to release; Play takes API uploads
   only after the app's first bundle was uploaded by hand).
5. The app asks to show a call over the lock screen (`USE_FULL_SCREEN_INTENT`). Google Play takes such a build only from
   an account that declared it for its app: Play Console → App content → Full-screen intent permission, for receiving
   calls. Until yours has, set the repository's variable `RINGS_FULL_SCREEN` to `0`: a call then rings on a locked phone
   as a notification alone.
6. Android Auto reads the app's messages aloud and takes the answer by voice (ADR 0354). Nothing has to be asked for,
   but Google Play reviews such a release as a car app too: not in internal testing, and before it goes out from open
   testing on. The reviewer signs in, so give them an account in Play Console → App content → App access. Set the
   repository's variable `ANDROID_AUTO` to `0` to leave the car out of a build. To try it with no car, use Google's
   Desktop Head Unit on a computer; for an app that didn't come from the Play Store, also turn on **Unknown sources** in
   Android Auto's developer settings.

Every preview is signed with the same debug key, so one installs over another. Remove a copy of the app signed with
another key first.

### A call's ring without a server

The preview app (never production's, whose build leaves the code out) rings the phone from a link, by the same way in as
Firebase's push. Open it in the phone's browser, or `adb shell am start -a android.intent.action.VIEW -d '<link>'`:

- `agentesring://start?after=8`: a ring in 8 seconds, time to lock the phone or leave the app. Also `name`,
  `workspace`, `kind=agent`, `reason` (why it calls), `seconds` (how long it rings), and `org` and `call` (the ids of a
  call going on, which Answer then joins and Decline refuses; made-up ones otherwise).
- `agentesring://over?after=3`: that ring was answered elsewhere.
- `agentesring://miss?after=3`: that ring was missed.
- `agentesring://push?data=<...>`: any other push, a message's included: what the server sends Firebase for a phone
  (`fcmMessage` in `packages/adapters/src/push-fcm.ts`), as JSON in base64url.

**Android build** with `screens` (an emulator run's number) and `rings` in `tours` walks them on the emulator, the phone
in use and locked, and keeps a picture of each moment (`.github/scripts/android-rings.sh`).

### A call without a server

With `pictures` on as well, that run opens the app on the made-up workspace (`apps/mobile/pictures`), whose calls connect
inside the app: a call's id is its script (`pictures/calls.ts`), and `agenteschat://call/<id>?answer=1` joins one that
rings. `calls` in `tours` walks one with the app away, swiped away, on another workspace and locked, and fails when a
heartbeat or the way back is missing (`.github/scripts/android-calls.sh`). `call-sound` walks where one sounds: at the
ear, with the network gone, through a phone call and once the server stops answering (`.github/scripts/android-call-sound.sh`).

## Taking a build further in its store

A release on main leaves its build with Google Play's internal track (as a draft) or in TestFlight. To take it further:
1. Write its test notes and "What's new", with its version and in every language of the app, in `.github/scripts/store-notes.json`, in a pull request.
2. Run the same workflow on main with `distribution`, `build_run` (the id of the run that made the build) and `version`.
   Only the account that started the build can. iOS: `external` gives it to TestFlight's public group and sends it to
   Beta App Review. Android: `internal` rolls it out to the internal testers; `production` does that, then sends it to
   production; both need the build's files, kept for 14 days. `inspect` only reads, on both.

## iOS on GitHub Actions

Run **iOS build** (Actions → Run workflow): production only, sent to TestFlight (or, with "Send to TestFlight" off,
an `.ipa` kept as the run's artifact). It runs `expo prebuild --platform ios --clean`, `pod install`, then
`xcodebuild archive` and `-exportArchive` on a macOS runner. Signing is automatic: with the App Store Connect API
key, Xcode asks Apple for the certificate and the profiles of the app and its share extension
(`chat.agentes.app.share-extension`, app group `group.chat.agentes.app`); only the development certificate the archive
is signed with is kept, as a secret (step 3). Nothing goes through EAS.

For an internal build, enable both **Send to TestFlight** and **TestFlight Internal Only**. This keeps the current
version and limits the build to internal testing. After the upload, **Internal TestFlight status** checks App Store
Connect for up to ten minutes. `IN_BETA_TESTING` confirms availability to internal testers. If the check times out,
run the workflow with the build number in `status_build` to check again. This skips the build and upload and leaves
tester groups unchanged.

One time:
1. In App Store Connect: the app exists for `chat.agentes.app` (an upload is refused before that), and an API key
   with the **Admin** role (Users and Access → Integrations → App Store Connect API); automatic signing takes no
   lesser role.
2. In GitHub → Settings → Environments → `release` (see Android above), as its secrets: `APPLE_TEAM_ID` (the
   team's id), `ASC_API_KEY_ID` (the key's id), `ASC_API_ISSUER_ID` (the issuer id) and `ASC_API_KEY_P8` (the text of
   the `.p8` file). Without them the workflow stops at its first step.
3. The development certificate the archive is signed with, kept so a run doesn't make a new one (every runner is a
   fresh machine, so each run made a certificate until the account hit Apple's limit): a key and a CSR
   (`openssl req -new -newkey rsa:2048 -nodes -keyout ci.key -out ci.csr -subj "/CN=CI"`), a DEVELOPMENT
   certificate from it (App Store Connect API, or the developer site), then a `.p12` of both with a password
   (`openssl pkcs12 -export -inkey ci.key -in ci.pem -out ci.p12 -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES
   -macalg sha1`, which the runner's keychain imports). Secrets: `IOS_DEV_CERT_P12` (the `.p12` in base64) and
   `IOS_DEV_CERT_PASSWORD`. Without them a run still signs, making a certificate of its own.
4. Optional: the variable `IOS_BUILD_NUMBER_BASE` (added to the run number) above the last build number in App
   Store Connect, if any.

A build made by your own team needs your own bundle id: Apple gives `chat.agentes.app` to one team only.

The iPhone app carries the Apple Watch app (ADR 0279: `watch/`, added by `plugins/with-watch-app.js`), whose two
identifiers (`….watchkitapp` and `….watchkitapp.widgets`) automatic signing registers on the first build. The archive
needs the watchOS platform on the runner; a run downloads it when it's missing. **watch** (instead of a build): the
watch app built for the watchOS Simulator and opened on its sample screens (`-demo <scene>`), the pictures kept as the
run's artifact (`watch-screens-<run>`).

### Calls of the iPhone's own, and CarPlay

Two parts of the iPhone app are in a build only when told, by a repository variable of the same name:

- `SYSTEM_CALLS` set to `1` (ADR 0355): a call rings over the lock screen, is answered from there, from earphones or in a
  car, and stays in the Phone app's list. Siri calls too: "Call Iris on agentes", once the person turns it on in the app
  (**Call with Siri**). To try it before anyone else has it, run the workflow on main or a `release/phone-*` branch with
  `system_calls`, **Send to TestFlight** and **TestFlight Internal Only**, and call from another device. An app with it
  can't be in mainland China's App Store.
- `CARPLAY` set to `1` (ADR 0356): whom to call, on the car's screen. It brings `SYSTEM_CALLS` with it. Apple gives the
  right to one developer account at a time: its owner asks for it at [developer.apple.com/carplay](https://developer.apple.com/carplay/)
  (category **Communication**), then turns on **CarPlay Communication App** for the app's identifier. A build that
  carries it before that can't be signed. To try it in a car before anyone else has it, run the workflow as above with
  `in_car`.

Before the first build with either, register Siri's extension by hand on Apple's developer site: the identifier
`chat.agentes.app.CallIntents`, with **App Groups** on and the app's group, `group.chat.agentes.app`, picked. Automatic
signing registers no identifier that shares a group: the archive stops at "No profiles for
'chat.agentes.app.CallIntents' were found".

The Simulator tries them only in part. It has no phone's call screen and ends every call for lack of one, unless
`carplay/Demo/PhoneScreen` is installed there; it takes no push made for calls, and it has no Siri to talk to. Run with
**carplay** (instead of a build), the workflow opens the car's screens on the Simulator's CarPlay with a made-up team,
calls from there and hangs up, and keeps the pictures (`carplay-screens-<run>`). A real iPhone and a car have the last
word.

To time conversation pushes, run **Phone timing** with **ios_simulator** set to an iOS Simulator run ID.
This rebundles the unsigned Simulator copy with a sample team (`pictures/`) on an iPhone 17.
The logs in `ios-chat-timing` include three `chatPush` entries per theme. Each time is in milliseconds
from requesting navigation, including the stack event received by JavaScript (`transitionStart`) and the placed
list (`shown`). These are timings on that runner, without a physical tap. Compare a first opening with a first
opening and repeat visits with repeat visits.

Simulator binaries with the native sampler also log `chatSlide` for each push. `moving` is the first sample
partway across the window and `landed` is the first sample at the destination, in milliseconds since the
navigation request. `maxGap` measures the longest interval between samples during motion. `gapStepPct`
is how far the screen moved over that interval as a percentage of its width. `maxStepPct` is the largest
step including the distance already covered by the first moving sample. A missing sample
means the sampler missed that part of the transition. Leave it out of the comparison. The timing build
writes the JavaScript results together at the end of the walk. The workflow appends the native samples
in order. Match them by opening number only if both counts agree.

Compare `shown` with `moving` and `landed` for the same opening. A screen can start moving early and still arrive
empty if `shown` comes after `landed`. JavaScript reports `shown` when the list is in position and requests its
reveal. Use the recording to check the first visible text and look for a jump after it appears.

For a visit that opens at the bottom, compare `endMin`, `endMax` and `endLast` in `chatSlide` when
`endSamples` is present. The iOS 26 Simulator follows the distance from the bottom of the scroll view
in points for 900 ms after arrival. A large range with a final distance of zero can expose a brief shift
while earlier rows are being measured. A visit to the unread line can be far from the bottom by design.

For a paired run, also pass **ios_baseline**, the full SHA of an ancestor with the same timing probes.
The same simulator runs both versions with fresh installs in each theme, first the baseline then the new code,
then the reverse. The baseline substitutes only `apps/mobile/app` and `apps/mobile/src`. The sample team, native
binary and dependencies stay fixed. Compare the `before` and `after` logs within that run.
Use **ios_agent** for a recent agent DM with several screens of messages. The default is a short team channel.
With **ios_record**, the artifact also includes clips of the first two openings and returns in light mode.
Each clip runs separately after timing. Use the `clip-*.mp4` files to check the movement and placement visually.
Exclude the `clip-*.log` files from comparisons because recording adds work on the simulator.

## Environment

Set in the build's environment (the Android and iOS workflows):

| Variable | What | Default |
| --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | The default server. **Must be the server's `PUBLIC_URL` host** (see below). | `https://app.agentes.chat` |
| `EAS_PROJECT_ID` | EAS project, for those who build with EAS. | ours (`8514d5b3-…`) |
| `GOOGLE_SERVICES_JSON` | Path to Firebase's `google-services.json` (the Android workflow writes it from a secret): push on Android (FCM). | none |
| `ANDROID_VERSION_CODE` | The build's version code (the Android workflow's run). | from the config |
| `APPLE_TEAM_ID` | The Apple team that signs the iOS app and its share extension (the iOS workflow's secret). | none |
| `IOS_BUILD_NUMBER` | The build's number on iOS (the iOS workflow's run). | from the config |
| `APP_VARIANT` | `development` / `preview` / `production`: name and bundle id suffix, so all three install side by side. | `production` |
| `APP_ID` | Bundle id (iOS) and package (Android), for a build signed under another Apple team or Play account. The share extension, the widget and the app group follow it; the server lists it in `APPLE_APP_BUNDLE_ID`, `ANDROID_APP_PACKAGE` and `APNS_APP_IDS`. Both workflows read it from the repository variable `APP_ID`: the Firebase check, the Play Store upload and the TestFlight status follow it. | `chat.agentes.app` |
| `SYSTEM_CALLS` | `1` builds an iPhone app whose calls are the phone's own, and Siri's to make ("Calls of the iPhone's own, and CarPlay"). | off |
| `CARPLAY` | `1` builds an iPhone app that is on CarPlay, with `SYSTEM_CALLS`. Needs Apple's leave. | off |
| `RINGS_FULL_SCREEN` | `0` builds an Android app that doesn't ask to show a call over the lock screen (step 5 of "Android on GitHub Actions"). The Android workflow reads it from the repository variable of the same name. | asks |
| `ANDROID_AUTO` | `0` builds an Android app that Android Auto ignores (step 6 of "Android on GitHub Actions"). The Android workflow reads it from the repository variable of the same name. | in the car |

Why the API URL must equal the public URL: React Native's WebSocket adds an `Origin` derived from the URL
(`wss://host` → `https://host`). The server accepts a request without `Origin` that carries
`X-Agentes-Client: mobile`, and refuses a foreign `Origin` even with the header. So the app's host must be the
one the server considers its own.

People can point the app at their own server ("Servidor: agentes.chat · Trocar" on sign-in, a QR code from the web
app's "Abrir no celular", or an `agenteschat://connect?server=…` link). The app checks `GET /api/instance` first and,
for the same reason, uses the address the server gives there (its `PUBLIC_URL`); when that address doesn't answer from
the phone, the server is refused with that host in the message. Switching signs out of the previous server. Pushes from
a self-hosted server reach the app from the stores, on Android and on the iPhone, through agentes.chat's push relay
(`PUSH_SENDER`, ADR 0152, ADR 0178).

Push on the iPhone comes straight from Apple (APNs), with no Expo service in between: the app registers the system's
own device token, its bundle id and whether the build gets its pushes from Apple's sandbox, read from the profile
that signs it (`src/lib/push.ts`). The server sends with an APNs auth key of the team that signs the app (`APNS_KEY`,
`APNS_KEY_ID`, `APNS_TEAM_ID`, and the bundle ids in `APNS_APP_IDS`); the bundle id needs the Push Notifications
capability, and a build made by your own team is pushed by your own server's key.

Server side (not in this folder): Better Auth's Expo plugin trusts `agenteschat://`; Sign in with Apple needs
`APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, and the native iOS button sends an ID
token whose audience is the bundle id `chat.agentes.app` (the server's Apple provider must accept it).

## Home Screen widgets

Placed on its own, the widget shows the person's agents: who is at work, on what, and who waits on them. It reads that
from the server by itself, with the app closed, with a key the app gives it that opens nothing else and ends as the
person signs out.

To show a dashboard widget in its place, open one on My Home or a shared dashboard, tap **Add to Home Screen**, then
**Allow this widget**. Anyone looking at the phone's Home Screen can read its data. Read access to the dashboard is
enough.

- **Android** asks the launcher to place the widget. Confirm the request, or open **Widgets** on the Home Screen and
  find **agentes**. Touch and hold a placement to pick its card, or your team. You can resize the widget and add more
  than one.
- **iPhone** users add **agentes** from the widget gallery. On iOS 17 and later, touch and hold a placement and
  choose **Edit Widget** to pick its card, or your team. Left on **Automatic**, it shows the most recently allowed
  widget or, with none, your team, as every placement does on iOS 16.

On Android, the widgets follow the system theme even when the app is closed. These emulator screenshots use
a sample dashboard.

<img src="../../docs/images/home-widgets-android-light.png" width="240" alt="Revenue and orders on a light Android Home Screen"> <img src="../../docs/images/home-widgets-android-dark.png" width="240" alt="The same widgets with light labels and a dark surface">

Tap a widget to open its full view. In the app, **Home Screen widget → Stop showing data** withdraws that
choice from the gallery and clears its data. Remove the placement on the Home Screen itself. Removing a
placement alone leaves the card available in the gallery.

The time on the card belongs to the last reading. The app follows dashboard updates, checks again when opened
and asks for background time while a widget is allowed. The OS may defer background work. These reads never run
an agent or change a refresh schedule. A card stays whichever workspace or account the app has open, until its
account signs out. A placement whose card is gone shows the person's agents, and the card again once its widget is
allowed once more.

Use a native build to test placement. The iOS app and its existing WidgetKit extension must share their app
group. Use a physical iPhone for background refresh. [ADR 0307](../../docs/adr/0307-home-screen-widgets.md)
describes the data and access checks.

## How it fits together

- `app/_layout.tsx`: providers + the session gate (signed out → `app/(auth)`, signed in with an organization →
  `app/(app)`). `app/(auth)`: sign in and sign up (forgot password in place), your server and the QR scanner.
  `app/connect.tsx`: the `agenteschat://connect` confirmation, in either state. The current server: `src/lib/server.ts`.
- `src/providers`: theme, i18n (`@agenteschat/i18n` + `src/i18n/keys.*.ts` under `mobile.*`), React Query, API
  (`useApi()` from `@agenteschat/client`), session (`useSession`), organization (`useOrg`), realtime
  (`useRealtime` → `{ connection, status }`), push (`usePush().ask()`), fonts.
- `src/lib`: auth client (session cookie in SecureStore), API client, WebSocket factory, push registration.
- `src/ui`: the design system for React Native (`import { … } from "@/ui"`).
- `src/features`: the screens and their pure logic (`logic.ts`, tested in `test/features`). Everything comes from the
  API through `@agenteschat/client` hooks, with no workarounds: unread counts and last lines from `GET …/channels` (and
  `useMarkChannelRead` on open), "Trabalhando agora" from `GET …/active-runs` (everyone, not only admins), "Seguir" in a
  thread (`useFollowThread`, live via the `thread.follow` person event), "Fixar" and "Fixadas" (`usePinMessage`,
  `usePins`, live via `message.pinned`/`message.unpinned`), "Lembrar" (`useReminderAction`, time with the device's
  offset and time zone) and "Copiar" (`expo-clipboard`).
- `src/agent`: agents drawn by the single engine (`@agenteschat/ui/agent/engine`) through a recorder + Skia
  replay (`recorder.ts`, `skia-ctx.ts`); one shared ~25 fps clock.
- `src/sky`: sky, fuse, spend bar and plan track as Skia shaders; `math.ts` mirrors the shader and is tested
  against the web's math (`@agenteschat/ui/sky/math`).
- `carplay/`: the car's screens (ADR 0356), Swift compiled into the app by `plugins/with-carplay.js`, which read the
  server by themselves: the phone may be locked and the app closed. The session comes from `modules/car-link`. `Demo/`
  opens them on the Simulator with a made-up team. `call-intents/`: the extension Siri asks whom a name is.
- `watch/`: the Apple Watch app (ADR 0279), SwiftUI: `AgentesWatch` (the app), `AgentesWidgets` (complications),
  `Shared` (the agent face from the same engine's numbers, the snapshot, the server client, the shared keychain). The
  phone hands it the session through `modules/watch-link` (`src/features/watch/link.ts`).

## Fonts

`assets/fonts` holds static instances from Google Fonts (all SIL Open Font License, texts in `OFL-*.txt`):
Funnel Display Light (large titles) and Doto at ROND 100, weight 600 (every count). Body and UI text use the
system font (SF Pro / Roboto) at the platform's sizes and follow the person's text size setting: the scale is
`src/ui/type-scale.ts` (HIG text styles on iOS, Material 3 on Android), used through `Text` variants and
`systemText` in `src/ui/Text.tsx`.
React Native has no variable-font axes, so each is a separate file; the family names are the keys in
`src/ui/theme.tsx` (`fonts`). To refresh them, request the same instances from
`https://fonts.googleapis.com/css2?family=Funnel+Display:wght@300&family=Doto:ROND,wght@100,600`
without a browser user agent (it then serves `.ttf`).

## Images

`assets/images/*.png` are placeholders generated from the agent engine's shape and dither (icon 1024, Android
adaptive foreground 1024, splash 512, notification 96 white silhouette). Replace them with the final art at the
same sizes.

## React versions in the workspace

React Native's renderer needs the exact React it was built with (SDK 58: `react@19.3.0`), while the web may
resolve a newer patch at the root. `metro.config.js` resolves `react` and `react-native` from this folder for
every package, so the app bundle has a single React. Hierarchical lookup stays on (Bun's hoisted layout nests
conflicting versions under the packages that need them).

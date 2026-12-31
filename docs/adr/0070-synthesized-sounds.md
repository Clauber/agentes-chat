# 0070. Sounds synthesized in code, chosen per device

- Status: Proposed
- Date: 2026-10-26
- Code: `packages/ui/src/sfx/synth.ts` (`@agenteschat/ui/sfx`), `packages/client/src/lib/sounds.ts`, `apps/web/src/lib/sounds.ts`, `apps/mobile/src/lib/sounds.ts`

## Context

The apps had no sound. Haptics on the phone and the desktop app's notifications said that something happened, but nothing played when a message went out, an agent answered, an approval was waiting or a run was stopped.

Sounds could be recorded or generated as files, or computed. Generated sound effects were tried (a text-to-sound service) and rejected: they were vague, uneven in level, and every change meant generating, trimming and normalizing a file again. A service called at runtime was ruled out from the start, because the self-hosted server needs nothing but Postgres and a sound must play at once.

## Decision

1. **The sounds are computed.** `renderSound(style, name)` builds each sound sample by sample: band-limited oscillators, additive partials, envelopes, filtered noise and a small Schroeder room. The noise is seeded, so every platform and every render produce the same samples. The melodies use E major pentatonic, so any two notes go together.
2. **Eight sounds, three styles.** The sounds are `send`, `reply`, `done`, `attention`, `approved`, `error`, `stop` and `mention`. Each sound exists in every style. `tactile` (a dry marimba with the mallet's tick) is the default. `sky` is glass with a short room, and `pixel` a soft 8-bit pulse.
3. **The shared client names the sound; each app plays it.** `playSound` goes to the player the app set (`setSoundPlayer`), and without one it is silence. `usePostMessage` plays `send`. `useDecideApproval` plays `approved`, or `error` for a refusal, once the server confirms. Stopping a run plays `stop`. A notification that just arrived plays the sound for its kind (`soundForNotification`), once per group, never for a read or done one. With the app in the background, only what matters plays: something waiting on the person, a mention, or work that finished or failed.
4. **Web and desktop app:** Web Audio, rendered once per sound and kept, at a low volume. Audio starts with the person's first click or key; before that nothing plays, because a late sound is worse than none. With the app open in several tabs, only the tab the person used last plays what arrives while hidden.
5. **Phone app:** the samples become WAV files in the cache, made shortly after start and again only if the system clears them (`VERSION` in the file name changes them when the synth changes). They play through `expo-audio`, mixed with the person's music, and stay silent in silent mode. In the background the push notification speaks instead.
6. **The choice belongs to the device**, like the theme and the language: a style or off, kept in local storage. On the web it is a row in the account menu; on the phone it is Você › Sons. Picking a style plays a sample of it.

## Consequences

- No audio file is in the repository and no service is involved. A sound changes by editing its numbers, and the tests check that every sound is finite, short, below full scale and silent at both ends.
- `expo-audio` is a native module, so the phone app needs a new build before the sounds play there.
- Rendering costs a few milliseconds per sound on the web (once) and more on the phone (once per style, one sound per tick).
- Push notifications on the phone keep the system sound. A custom push sound would need the files bundled into the app, which is left for later.

## Addendum (2026-11-17): `discard`, a voice that goes, and the session given back

- A ninth sound, `discard`: a recording thrown away on the phone (slid off, or the take's trash). It is something the person did, never an error, so it is quieter and shorter than `error`, and it falls where `send` rises. It exists in the three styles.
- A voice message that goes plays `send`, the same sound as a message of words.
- On the phone, a voice that plays or records takes over the audio session: it is heard in silent mode, and the person's music pauses. The session was never given back, so after one voice message every sound of the app rang in silent mode and stopped the music. `apps/mobile/src/lib/audio-mode.ts` now has one owner at a time. `appAudio` sets the app's sounds (mixed with the music, silent in silent mode). `voiceAudio` is for a voice. `releaseVoiceAudio` gives the session back 600 ms after a voice stops, unless another voice takes it first.
- The voice's sounds play only once the recorder has stopped and the session is back. While it records, a sound would be recorded into the take and would ring in silent mode, so starting and locking a take have a haptic but no sound.

## Addendum (2026-11-22): `record`, a take that starts

- A tenth sound, `record`: a voice message starts recording on the phone (the hold on the microphone). It is a short pick-up rising where `discard` falls, quiet, and over in under 0.1 s. It exists in the three styles, and in `sky` it has no room (`DRY`), since a room's tail would be recorded.
- This replaces the last point above for the start of a take. The two reasons it had no sound are met another way. The recorder starts once the sound has rung (ADR 0100), so the take doesn't hold it. On iOS it plays as a system sound (`modules/voice-session`), which keeps to the ringer switch while the voice's session plays in silent mode. Its file carries the player's volume. Android has no ringer switch for the app's sounds and plays it like the others. Locking a take still has a haptic and no sound.

## Addendum (2026-12-14): call sounds, and the person's own choice of each kind and of the volume

- Ten call sounds, in the three styles like the others: `ring` (a call ringing me, a quick trill said twice), `ringBack` (the caller's ring in a DM they started, low and soft, until someone comes), `callStart` and `callEnd` (a rise and its fall), `mute` and `unmute` (the quietest, one short step down or up), and someone coming or going. A person joining or leaving is two warm middle notes; an agent is three quick high ones with a breath of air, so the ear tells them apart.
- `packages/client/src/lib/call-sounds.ts` says which sound a change of the call plays (`callSoundsBetween`): the call's start when this device gets in, never a join for each one already there; its end when it leaves; a join or a leave for everyone else, never for me. The mic's sounds play from the person's own press. Web (`CallProvider`) and phone (`features/calls/session.ts`) feed it their own call state. A ring repeats every 3 s and stops by itself after 60 s.
- The choice is still the device's: besides the style (or off), a volume (quiet, normal, loud: 0.5, 1 and 1.6 times the app's base level) and five kinds, each on or off: messages and alerts (every sound that isn't a call's), ringing, call start and end, someone joins or leaves, mute and unmute. Turning a kind on plays it once. On the web it is the Sounds card in Settings › Appearance; on the phone, the Sons group in Você › Aparência.
- The ring dialog rings: the caller's face on its sky, with rings going out from it and a small shake with each ring, both off with reduced motion. Decline is red, with the phone-down mark, on the left; Answer on the right.

## Addendum (2026-12-18): the desktop app plays without waiting for a click

- Point 4 waits for the first click or key because a browser keeps audio off until then. The desktop app's web view doesn't: wry's autoplay is on by default (WebView2 runs with `--autoplay-policy=no-user-gesture-required`, WKWebView needs no user action for media, WebKitGTK allows it). In the desktop app no click is needed before a sound plays. Audio still goes on for each sound and off `RELEASE_MS` after it, as in a browser.
- This holds while no web view of the app passes `additional_browser_args`: wry then drops its defaults, autoplay included, and WebView2 needs every web view on one data folder to pass the same arguments. On macOS, WebKit still waits for the view to be in a window (`RequirePageConsentForAudioStartRestriction`), not for a gesture; a sound that would start later than `LATE_MS` is dropped.
- Its page reloads by itself while the window sits in the tray or behind other apps: a new version of the server, the server back after a drop, a renderer that crashed. Waiting for a click there left every sound but a ring off until the person clicked inside the window again.

## Addendum (2026-12-26): on Linux the desktop app plays the sounds

- **What was wrong.** The AppImage is built on Ubuntu 22.04, so that it opens there and on Debian 12. That system's WebKitGTK (2.50.4, on GStreamer 1.20) holds the page each time a suspended `AudioContext` resumes, for about 4 s on a person's computer (#3496) and half a second on a sound server with no card, and the app's sounds resume theirs all day. Built on Ubuntu 24.04 it doesn't, and then the app needs glibc 2.39 and opens on neither.
- **What it is now.** The page draws the samples as before and hands them to the app (`this_mac` `sound`, `playDesktopSound`), which plays them with the system's own player: `paplay`, else `pw-play`, else `aplay` (`apps/desktop/src-tauri/src/sound.rs`). PulseAudio's package brings the first and PipeWire's the second on Debian and Ubuntu, so nothing is installed or linked. A sound plays without a click first, so a call rings in a window nobody has touched.
- **What wasn't chosen.** A Rust audio crate: `cpal` and `rodio` link ALSA's library into the app, which then doesn't start without it, and reach PulseAudio or PipeWire only through an ALSA plugin that not every system has. Loading libpulse inside the app: the AppImage's `LD_LIBRARY_PATH` would mix its own copy with the system's. An `<audio>` element: a call's ring would depend on the web view's media plugins.
- The app says so with `sound` in `window.__agentesDesktop`. On a page from an older server, which would use Web Audio, the AppImage offers none, and that page's sounds stay silent as they were.

## Addendum (2026-12-26): the system's sound for what the desktop app's page leaves silent

- In the desktop app, a notification the page plays nothing for shows with the system's own notification sound: a DM while the window is behind other apps (`FOREGROUND_ONLY`), or a kind the page has no sound for. The page asks for it with `sound: true` in `this_mac` `notify`; the app takes only a boolean there and gives the notification the system's sound (`notices.rs`: the default toast sound on Windows, `UNNotificationSound.defaultSound` on macOS, the freedesktop `message-new-instant` on Linux, where the notification server decides whether it plays). It follows the system's notification settings.
- Never two sounds: the page asks only when it played none and the person didn't turn that sound off (the style off, or that sound's kind off: `pageHeard` in `apps/web/src/lib/desktop.ts`). A ringing call never asks: its ring plays.
- An older page sends no `sound` and its toast stays silent, as before; an older app drops the field.

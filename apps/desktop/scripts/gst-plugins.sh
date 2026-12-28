#!/usr/bin/env bash
# The GStreamer plugins the AppImage carries (tauri.linux.conf.json, bundleMediaFramework), copied into a folder for
# linuxdeploy's plugin (GSTREAMER_PLUGINS_DIR), and their packages' notices, the licences those name and where each
# library's source is, put into src-tauri/licenses/gstreamer:
#
#   bash apps/desktop/scripts/gst-plugins.sh <new folder>
#
# Only what WebKitGTK plays and what our pages send: MP4, WebM, Ogg, MP3, WAV and their codecs, and a sound output.
# - GStreamer reads every plugin again at each opening (an AppImage is mounted somewhere new each time) while the page
#   waits: all 240 of them held it for seconds, these for well under one.
# - `nice` and `webrtc` stay out: Ubuntu 22.04's load libsoup 2, and WebKitGTK, on libsoup 3, ends the page's process
#   when it finds both. WebRTC never worked in the AppImage, and the site offers the browser for a call.
set -euo pipefail

out=${1:?usage: gst-plugins.sh <new folder>}
from=/usr/lib/$(uname -m)-linux-gnu/gstreamer-1.0
mkdir -p "$out"
for name in alsa aom app audioconvert audiofx audiomixer audioparsers audiorate audioresample audiotestsrc autodetect \
  coreelements debugutilsbad deinterlace encoding gio id3demux id3tag interleave isomp4 jpeg level libav matroska \
  mpg123 multifile ogg opengl openh264 opus opusparse playback png pulseaudio replaygain subparse theora transcode \
  typefindfunctions videoconvert videofilter videoparsersbad videorate videoscale volume vorbis vpx wavenc wavparse; do
  # -L: a plugin may be a link to its versioned file.
  cp -L "$from/libgst$name.so" "$out/"
done
licenses=$(dirname "${BASH_SOURCE[0]}")/../src-tauri/licenses/gstreamer
for package in plugins-base plugins-good plugins-bad libav alsa pulseaudio gl; do
  cp -L "/usr/share/doc/gstreamer1.0-$package/copyright" "$licenses/gstreamer1.0-$package.txt"
done
# The notices only name these, as Debian's and Ubuntu's systems have them; others don't.
for text in GPL-2 GPL-3 LGPL-2 LGPL-2.1 LGPL-3; do
  cp -L "/usr/share/common-licenses/$text" "$licenses/$text.txt"
done
# shellcheck disable=SC2016
dpkg-query -W -f '${Package} ${source:Package} ${source:Version}\n' >"$licenses/sources.txt"
for so in "$out"/*.so; do
  # Into a variable: `ldd | grep -q` under pipefail can fail on a match.
  needs=$(ldd "$so")
  if [[ $needs == *libsoup-2* ]]; then
    echo "$so loads libsoup 2, which ends a WebKitGTK page" >&2
    exit 1
  fi
done

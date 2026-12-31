# GStreamer

The Linux AppImage carries the GStreamer plugins WebKitGTK plays clips and voice messages with, and the libraries they need, FFmpeg's among them, as Ubuntu 22.04 packages them, unchanged. `apps/desktop/scripts/gst-plugins.sh` names the plugins. The deb carries none: it uses the system's.

- GStreamer and its plugins: LGPL-2.1-or-later for the most part. FFmpeg as Ubuntu builds it: GPL-2.0-or-later.
- `gstreamer1.0-*.txt`: each plugin package's own copyright file, added by the build. The libraries' are in the AppImage's `usr/share/doc`.
- `GPL-*.txt`, `LGPL-*.txt`: the licences those files name.
- Sources: a library's folder in `usr/share/doc` is its package. `sources.txt`, added by the build, has that package's line with its source package and version: `https://launchpad.net/ubuntu/+source/<source>/<version>`.

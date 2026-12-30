#!/bin/sh
# Starts the app where nothing could ask the system for libraries: the AppImage, the archive and the Snap. Without WebKitGTK
# or ALSA the whole program can't start at all, and the one without web pages and sound does.
here=$(dirname "$(readlink -f "$0")")
# WebKitGTK takes any Snap for a confined one and asks the desktop's portal for what it may do itself. Where no portal answers, the first
# page waits 25 seconds, twice. This Snap is classic, so nothing confines it. SNAP stays: the app knows by it how it was installed.
unset SNAP_NAME SNAP_REVISION
if "$here/neuralgtr-desktop" --version >/dev/null 2>&1; then
  exec "$here/neuralgtr-desktop" "$@"
fi
exec "$here/neuralgtr-desktop-plain" "$@"

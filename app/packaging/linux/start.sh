#!/bin/sh
# Starts the app where nothing could ask the system for libraries: the AppImage, the archive and the Snap. Without WebKitGTK
# or ALSA the whole program can't start at all, and the one without web pages and sound does.
here=$(dirname "$(readlink -f "$0")")
if "$here/neuralgtr-native" --version >/dev/null 2>&1; then
  exec "$here/neuralgtr-native" "$@"
fi
exec "$here/neuralgtr-native-plain" "$@"

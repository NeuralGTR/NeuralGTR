#!/bin/bash
# The Snap made as a release makes it, over the one before it.
say() { echo "@ $*"; }
start() { out=$("${@:2}" xvfb-run -a -s "-screen 0 1280x1024x24 -noreset" /snap/bin/neuralgtr-native --check --data "$(mktemp -d)/data" 2> /dev/null)
  say "$1: $(grep -E '^(window|host|page|engine): after|^engine: [a-z]+$|^all closed' <<< "$out" | sed 's/after //' | tr '\n' ' ')"; }
cold() { sync; echo 3 | sudo tee /proc/sys/vm/drop_caches > /dev/null; }
old=$(ls "$PWD"/old/*.snap); new=$(ls "$PWD"/app/packaging/build/packages/*.snap)
for file in "$old" "$new"; do
  sudo snap install --dangerous --classic "$file" || exit 1
  say "$(stat -c %s "$file") bytes, $(sudo unsquashfs -s "$file" | grep -i '^compression'), revision $(readlink /snap/neuralgtr-native/current)"
  cold; start "cold" dbus-run-session --
  cold; start "cold again" dbus-run-session --
  start "warm" dbus-run-session --
done
[ "$(readlink /snap/neuralgtr-native/current)" = x2 ] || exit 1
NGTR_TRY_ENGINE=yes dbus-run-session xvfb-run -a -s "-screen 0 1280x1024x24 -noreset" node app/packaging/try.mjs start /snap/bin/neuralgtr-native

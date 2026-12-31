#!/bin/sh
# Run as root, through the system's own password question, after the user asked for it (crates/ngtr-system/src/locked.rs): gives the browser
# engine of an AppImage, an unpacked archive or a Flatpak a place where only root writes, and where the system wants an AppArmor profile, as
# Ubuntu does, the one for that place (docs/product/desktop-core.md#the-engines-sandbox-in-each-linux-package). A profile for a file in the user's home would hand what it allows to
# whatever puts itself there.
#   engine-root.sh put <the SHA-256 of files.txt> <the profile> < a tar archive of the engine's folder
#   engine-root.sh take
# What comes in is the user's, and anything may have changed it: only files that the app was built with stay.
set -eu
umask 022
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH LC_ALL=C
home=/opt/neuralgtr-desktop-browser
profile=/etc/apparmor.d/neuralgtr-desktop-browser-own
rule=/proc/sys/kernel/apparmor_restrict_unprivileged_userns

# The second is what both were called in 0.7.0.
take() {
  for name in neuralgtr-desktop-browser neuralgtr-native-browser; do
    [ ! -e "/etc/apparmor.d/$name-own" ] || apparmor_parser -R "/etc/apparmor.d/$name-own" || true
    rm -f "/etc/apparmor.d/$name-own"
    rm -rf "/opt/$name"
  done
}

case "$1" in
  take) take ;;
  put)
    ruled=
    if [ -e "$rule" ] && [ "$(cat "$rule")" = 1 ]; then
      ruled=yes
      [ -e /etc/apparmor.d/abi/4.0 ] || { echo "This system has no AppArmor 4." >&2; exit 1; }
    fi
    # As on Fedora Silverblue. What it leads to isn't checked yet.
    [ ! -L /opt ] || { echo "On this system /opt is a link to another folder, and the built-in browser can't be set up there yet." >&2; exit 1; }
    mkdir -p /opt
    # Whoever can write above the engine's folder could put another in its place.
    [ -z "$(find / /opt -maxdepth 0 \( ! -user root -o -perm /022 \))" ] || { echo "Others than root can write to /opt." >&2; exit 1; }
    new=$(mktemp -d "$home.XXXXXXXX")
    trap 'rm -rf "$new"' EXIT
    tar -x -f - -C "$new" --no-same-owner --no-same-permissions
    cd "$new"
    wrong() { echo "The browser engine isn't the one that belongs to this app." >&2; exit 1; }
    [ -f files.txt ] && [ ! -L files.txt ] || wrong
    [ "$(sha256sum < files.txt)" = "$2  -" ] || wrong
    # No link and no device, nothing that the list hasn't, and each file as the list has it: "<SHA-256> <size> <x or -> <path>".
    [ -z "$(find . ! -type f ! -type d | head -c 1)" ] || wrong
    [ "$(find . -type f | wc -l)" -eq "$(($(wc -l < files.txt) + 1))" ] || wrong
    sed -E 's/^([0-9a-f]{64}) [0-9]+ [x-] /\1  /' files.txt | sha256sum -c --status --strict - || wrong
    find . -type d -exec chmod 755 {} +
    find . -type f -exec chmod 644 {} +
    sed -n -E 's/^[0-9a-f]{64} [0-9]+ x //p' files.txt | while IFS= read -r file; do chmod 755 "./$file"; done
    cd /
    take
    mv "$new" "$home"
    [ -n "$ruled" ] || exit 0
    printf '%s\n' "$3" > "$profile"
    if ! apparmor_parser -r -T -W "$profile"; then
      take
      exit 1
    fi
    ;;
  *) exit 2 ;;
esac

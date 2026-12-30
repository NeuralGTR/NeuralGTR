#!/bin/bash
# The handover in Arch's container (.github/workflows/native-handover.yml): makes both packages from their recipes, the native app's .deb and the
# Electron app's zip and recipe (electron/) lying there already, installs them, and tries the handover as a user who isn't root.
set -euxo pipefail
pacman -Syu --noconfirm --needed nodejs git xorg-server-xvfb xorg-xauth vulkan-swrast dbus at-spi2-core python-gobject imagemagick \
  xorg-xwininfo xdotool tesseract tesseract-data-eng ttf-dejavu glib2 procps-ng
useradd -m builder

node app/packaging/linux.mjs aur
mkdir /tmp/electron
cp electron/desktop/packaging/aur/* electron/LICENSE electron/NeuralGTR-linux-x64-*.zip /tmp/electron/
cp -R app/packaging/build/aur /tmp/native
chown -R builder /tmp/electron /tmp/native
for dir in /tmp/native /tmp/electron; do
  # shellcheck disable=SC1091,SC2154
  deps=$(. "$dir/PKGBUILD" && echo "${depends[@]}")
  # shellcheck disable=SC2086
  pacman -S --noconfirm --needed $deps
  (cd "$dir" && su builder -c "makepkg --nodeps --force")
  pacman -U --noconfirm "$dir"/*.pkg.tar.*
done

# The trial leaves a picture of the screen beside it when it fails.
chown builder /work
su builder -c "test -x /opt/neuralgtr/NeuralGTR"
su builder -c "bash app/packaging/press/desktop.sh node app/packaging/try.mjs handover /usr/bin/neuralgtr-native -- /usr/bin/neuralgtr"

#!/bin/sh
# zypak lets Chromium's sandbox work inside the Flatpak's (the Electron base app provides it).
exec zypak-wrapper /app/neuralgtr/NeuralGTR "$@"

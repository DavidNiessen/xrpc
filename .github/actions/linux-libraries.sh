#!/usr/bin/env bash
# What Tauri needs to build on Debian and Ubuntu, and we to try the result.
set -euo pipefail
sudo apt-get update
sudo apt-get install --yes --no-install-recommends \
  build-essential dbus file libayatana-appindicator3-dev libdbus-1-dev librsvg2-dev libssl-dev \
  libwebkit2gtk-4.1-dev libxdo-dev patchelf pkg-config webkit2gtk-driver \
  xdg-utils xvfb

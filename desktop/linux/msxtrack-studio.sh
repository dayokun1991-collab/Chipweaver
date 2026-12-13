#!/bin/sh
# Starts MSXTRACK Studio from an unpacked folder (Steam, a zip, linux-unpacked).
# Chromium's sandbox needs either unprivileged user namespaces or a SUID-root
# chrome-sandbox. A Steam depot can't ship a SUID file, so when neither is
# available, or it is run as root, the program is started with --no-sandbox
# instead of aborting.
here=$(dirname "$(readlink -f "$0")")
bin="$here/msxtrack-studio"
sandbox="$here/chrome-sandbox"
for a in "$@"; do [ "$a" = --no-sandbox ] && exec "$bin" "$@"; done
# (Chromium does not start its sandbox as root)
if [ "$(id -u)" = 0 ]; then
  exec "$bin" --no-sandbox "$@"
fi
if [ -u "$sandbox" ] && [ "$(stat -c %u "$sandbox" 2>/dev/null)" = 0 ]; then
  exec "$bin" "$@"
fi
if command -v unshare >/dev/null 2>&1 && unshare -Ur true 2>/dev/null; then
  exec "$bin" "$@"
fi
echo "msxtrack-studio: user namespaces are not available, starting without the Chromium sandbox" >&2
exec "$bin" --no-sandbox "$@"

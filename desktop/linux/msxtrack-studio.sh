#!/bin/sh
# Starts MSXTRACK Studio from an unpacked folder (Steam, a zip, linux-unpacked).
# Chromium's sandbox needs either unprivileged user namespaces or a SUID-root
# chrome-sandbox. A Steam depot can't ship a SUID file, so when neither is
# available, or it is run as root, the program is started with --no-sandbox
# instead of aborting.
here=$(dirname "$(readlink -f "$0")")
bin="$here/msxtrack-studio"
sandbox="$here/chrome-sandbox"

# A Wayland session whose display can't be reached (su, sudo, ssh -X from a
# Wayland desktop) but an X display that can: Electron would stop at
# "Failed to initialize Wayland platform", so it uses X instead
if [ -n "$DISPLAY" ] && { [ -n "$WAYLAND_DISPLAY" ] || [ "$XDG_SESSION_TYPE" = wayland ]; }; then
  wl="${WAYLAND_DISPLAY:-wayland-0}"
  case "$wl" in /*) ;; *) wl="${XDG_RUNTIME_DIR:-/nonexistent}/$wl" ;; esac
  ozone=
  for a in "$@"; do case "$a" in --ozone-platform=*|--ozone-platform-hint=*) ozone=1 ;; esac; done
  [ -S "$wl" ] || [ -n "$ozone" ] || set -- --ozone-platform=x11 "$@"
fi

for a in "$@"; do [ "$a" = --no-sandbox ] && exec "$bin" "$@"; done
# (Chromium does not start its sandbox as root)
if [ "$(id -u)" = 0 ]; then
  exec "$bin" --no-sandbox "$@"
fi
if command -v unshare >/dev/null 2>&1 && unshare -Ur true 2>/dev/null; then
  exec "$bin" "$@"
fi
# a SUID-root chrome-sandbox only works where set-user-id is honoured: not on
# a nosuid mount (often an external Steam library) or under no_new_privs
suid_ok() {
  [ -u "$sandbox" ] && [ "$(stat -c %u "$sandbox" 2>/dev/null)" = 0 ] || return 1
  grep -qs '^NoNewPrivs:[[:space:]]*1' /proc/self/status && return 1
  if command -v findmnt >/dev/null 2>&1; then
    findmnt -n -o OPTIONS -T "$sandbox" 2>/dev/null | tr ',' '\n' | grep -qx nosuid && return 1
  fi
  return 0
}
if suid_ok; then
  exec "$bin" "$@"
fi
echo "msxtrack-studio: user namespaces are not available, starting without the Chromium sandbox" >&2
exec "$bin" --no-sandbox "$@"

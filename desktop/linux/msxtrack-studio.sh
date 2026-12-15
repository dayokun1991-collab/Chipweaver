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
why="user namespaces are not available"
if command -v unshare >/dev/null 2>&1; then
  unshare -Ur true 2>/dev/null && exec "$bin" "$@"
else
  why="unshare is not installed (user namespaces can't be checked)"
fi
# the mount options of the file system that holds $1 (the longest mount
# point in front of it; \040 and the like are how spaces are written there)
mount_opts() {
  if command -v findmnt >/dev/null 2>&1; then
    findmnt -n -o OPTIONS -T "$1" 2>/dev/null && return
  fi
  awk -v f="$(readlink -f "$1")" '
    function dec(s,   o, i, c) {
      o = ""
      for (i = 1; i <= length(s); i++) {
        c = substr(s, i, 1)
        if (c == "\\" && substr(s, i + 1, 3) ~ /^[0-7][0-7][0-7]$/) {
          o = o sprintf("%c", (substr(s, i + 1, 1) * 64) + (substr(s, i + 2, 1) * 8) + substr(s, i + 3, 1)); i += 3
        } else o = o c
      }
      return o
    }
    { m = dec($2)
      if (m == "/" || f == m || index(f, m "/") == 1) if (length(m) >= best) { best = length(m); opts = $4 } }
    END { if (opts != "") print opts }' /proc/self/mounts 2>/dev/null
}
# a SUID-root chrome-sandbox only works where set-user-id is honoured: not on
# a nosuid mount (often an external Steam library) or under no_new_privs
suid_ok() {
  if ! [ -u "$sandbox" ] || [ "$(stat -c %u "$sandbox" 2>/dev/null)" != 0 ]; then
    why="$why, and chrome-sandbox is not set-user-id root"; return 1
  fi
  if grep -qs '^NoNewPrivs:[[:space:]]*1' /proc/self/status; then
    why="$why, and set-user-id is switched off here (no_new_privs)"; return 1
  fi
  if mount_opts "$sandbox" | tr ',' '\n' | grep -qx nosuid; then
    why="$why, and chrome-sandbox is on a nosuid mount"; return 1
  fi
  return 0
}
if suid_ok; then
  exec "$bin" "$@"
fi
echo "msxtrack-studio: $why; starting without the Chromium sandbox" >&2
exec "$bin" --no-sandbox "$@"

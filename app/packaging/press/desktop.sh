#!/bin/bash
# A desktop on a Linux machine without a screen, for a trial that presses what a user would (trial.mjs): bash desktop.sh <command>
# Without -noreset the screen starts over whenever the last program on it leaves, and may turn away the next one.
# Apps show what they have only while something that reads screens is there. Where openbox is installed, windows can be minimized and closed.
exec xvfb-run -a -s "-screen 0 1600x1200x24 -noreset" dbus-run-session -- bash -c '
  for what in IsEnabled ScreenReaderEnabled; do
    gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.freedesktop.DBus.Properties.Set org.a11y.Status "$what" "<true>"
  done
  if command -v openbox > /dev/null; then
    openbox &
    for _ in $(seq 50); do wmctrl -m > /dev/null 2>&1 && break; sleep 0.2; done
    wmctrl -m
  fi
  "$@"' desktop "$@"

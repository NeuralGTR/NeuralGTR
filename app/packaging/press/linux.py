# Presses a button of a running app, fills a field, or says what its windows show, as a screen reader does (trial.mjs).
#   python3 linux.py read <app>
#   python3 linux.py press <app> <the button's name> [words that stand near it]
#   python3 linux.py fill <app> <words of the field's name>   with NGTR_PRESS_WORDS
#   python3 linux.py minimize <app>, quit <app>, front <app> (fails while no window of it is up)
# The last three need a window manager.
import os
import re
import subprocess
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib  # noqa: E402

what, app = sys.argv[1:3]
# Small letters are read better larger.
ZOOM = 3


def tree(node, parent=None, out=None, depth=0):
    """Every element, with where its parent is in the list."""
    out = [] if out is None else out
    if node is None or depth > 60:
        return out
    try:
        shown = depth < 2 or node.get_state_set().contains(Atspi.StateType.SHOWING)
        out.append((node, parent, (node.get_name() or "").strip(), node.get_role_name(), shown))
        me = len(out) - 1
        for i in range(min(node.get_child_count(), 2000)):
            tree(node.get_child_at_index(i), me, out, depth + 1)
    except GLib.Error:
        pass  # It went away while it was read.
    return out


def said(*command, given=None):
    return subprocess.run(command, input=given, capture_output=True, check=False).stdout


def questions(app):
    """The question boxes that Electron has GTK draw: each one's window, and its words with where they are.

    Screen readers aren't told of them, so they are read from the screen, as a user does.
    """
    if app != "NeuralGTR":
        return
    # By its kind, as a Flatpak's processes have other numbers outside it. The apps' own windows all have a name.
    for w in said("xdotool", "search", "--onlyvisible", "--class", "neuralgtr").decode().split():
        size = dict(re.findall(r"(\w+)=(\d+)", said("xdotool", "getwindowgeometry", "--shell", w).decode()))
        if said("xdotool", "getwindowname", w).strip() or int(size.get("WIDTH", 0)) < 100:
            continue
        said("xdotool", "windowraise", w)
        picture = said("import", "-window", w, "-resize", f"{ZOOM}00%", "png:-")
        rows = [
            r.split("\t")
            for r in said("tesseract", "-", "-", "--psm", "11", "tsv", given=picture).decode().splitlines()
        ]
        yield w, [(r[11], *map(int, r[6:10])) for r in rows[1:] if len(r) > 11 and r[11].strip()]


desktop = Atspi.get_desktop(0)
apps = [desktop.get_child_at_index(i) for i in range(desktop.get_child_count())]
found = [e for a in apps if a and a.get_name().lower() == app.lower() for e in [tree(a)]]
if not found:
    sys.exit(f"No app {app}; there are {[a.get_name() for a in apps if a]}")

if what == "read":
    for all_ in found:
        print(f"== {all_[0][2]}")
        for _, _, name, role, shown in all_:
            if name and shown:
                print(f"{role}: {name}")
        for _, words in questions(app):
            print(f"question: {' '.join(w[0] for w in words)}")
    sys.exit()

if what in ("minimize", "front", "quit"):
    # By its kind, as a Flatpak's processes have other numbers outside it. A minimized one isn't "visible".
    shown = said("xdotool", "search", "--onlyvisible", "--class", app).decode().split()
    if not shown:
        sys.exit("No window of it is up.")
    for w in shown:
        if what == "minimize":
            said("xdotool", "windowminimize", w)
        elif what == "quit":
            # As the window's own close button does it.
            subprocess.run(["wmctrl", "-i", "-c", w], check=True)
    sys.exit()

if what == "fill":
    for all_ in found:
        for node, _, name, _, shown in all_:
            field = node.get_editable_text_iface() if shown and sys.argv[3] in name else None
            if field and field.set_text_contents(os.environ["NGTR_PRESS_WORDS"]):
                sys.exit()
            # A field for a secret gives screen readers nothing to write to, so it is typed into, as a user does.
            if shown and sys.argv[3] in name and node.get_role() == Atspi.Role.PASSWORD_TEXT:
                if node.get_component_iface().grab_focus():
                    time.sleep(1)
                    if node.get_state_set().contains(Atspi.StateType.FOCUSED):
                        said("xdotool", "type", "--delay", "40", os.environ["NGTR_PRESS_WORDS"])
                        sys.exit()
                    sys.exit(f"{name} doesn't take the focus")
    sys.exit(f"No field {sys.argv[3]}")

button = sys.argv[3]
near = sys.argv[4] if len(sys.argv) > 4 else None


def under(all_, i, top):
    while i is not None and i != top:
        i = all_[i][1]
    return i == top


for all_ in found:
    for window, words in questions(app):
        named = [w for w in words if w[0] == button]
        if named and (not near or near in " ".join(w[0] for w in words)):
            # The buttons are below the words.
            _, x, y, width, height = max(named, key=lambda w: w[2])
            at = [str((x + width // 2) // ZOOM), str((y + height // 2) // ZOOM)]
            said("xdotool", "mousemove", "--window", window, *at, "click", "1")
            sys.exit()
    pressed = ("button", "tab", "switch", "list item")
    hits = [i for i, e in enumerate(all_) if e[4] and e[2] == button and any(p in e[3] for p in pressed)]
    top = next((i for i, e in enumerate(all_) if e[4] and near in e[2]), None) if near else 0
    while top is not None:
        for i in hits:
            if under(all_, i, top) and all_[i][0].get_action_iface().do_action(0):
                sys.exit()
        top = all_[top][1]
sys.exit(f"No button {button}")

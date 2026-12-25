# Presses a button of a running app, or says what its windows show, the way a screen reader does (try.mjs handover).
#   python3 linux.py read <app>
#   python3 linux.py press <app> <the button's name> [words that stand near it]
import sys

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib  # noqa: E402

what, app = sys.argv[1:3]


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


desktop = Atspi.get_desktop(0)
apps = [desktop.get_child_at_index(i) for i in range(desktop.get_child_count())]
found = [e for a in apps if a and a.get_name().lower() == app.lower() for e in [tree(a)]]
if not found:
    sys.exit(f"No app {app}; there are {[a.get_name() for a in apps if a]}")

if what == "read":
    for all_ in found:
        print(f"== {all_[0][2]}, process {all_[0][0].get_process_id()}")
        for _, _, name, role, shown in all_:
            if name and shown:
                print(f"{role}: {name}")
    sys.exit()

button = sys.argv[3]
near = sys.argv[4] if len(sys.argv) > 4 else None


def under(all_, i, top):
    while i is not None and i != top:
        i = all_[i][1]
    return i == top


for all_ in found:
    pressed = ("button", "tab")
    hits = [i for i, e in enumerate(all_) if e[4] and e[2] == button and any(p in e[3] for p in pressed)]
    top = next((i for i, e in enumerate(all_) if e[4] and near in e[2]), None) if near else 0
    while top is not None:
        for i in hits:
            if under(all_, i, top) and all_[i][0].get_action_iface().do_action(0):
                sys.exit()
        top = all_[top][1]
sys.exit(f"No button {button}")

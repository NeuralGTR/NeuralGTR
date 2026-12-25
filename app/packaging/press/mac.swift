// Presses a button of a running app, or says what its windows show, the way a screen reader does (try.mjs handover).
//   mac read <app>
//   mac press <app> <the button's name> [words that stand near it]
import AppKit
import ApplicationServices

func stop(_ why: String) -> Never {
    FileHandle.standardError.write((why + "\n").data(using: .utf8)!)
    exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 2 else { stop("Say read or press, and the app.") }
guard AXIsProcessTrusted() else { stop("This computer doesn't let programs read others' windows.") }
let running = NSWorkspace.shared.runningApplications.filter { $0.localizedName == args[1] }
if running.isEmpty { stop("No app \(args[1])") }

func value(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}

struct Seen {
    let element: AXUIElement
    let parent: Int?
    let role: String
    let names: [String]
}

var all: [Seen] = []
func read(_ e: AXUIElement, _ parent: Int?, _ depth: Int) {
    if depth > 60 || all.count > 20000 { return }
    let names = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].compactMap { value(e, $0) as? String }.filter { !$0.isEmpty }
    all.append(Seen(element: e, parent: parent, role: value(e, kAXRoleAttribute) as? String ?? "", names: names))
    let me = all.count - 1
    // The menu bar has a Copy of its own.
    if all[me].role == kAXMenuBarRole as String { return }
    for c in value(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] { read(c, me, depth + 1) }
}

for app in running {
    let e = AXUIElementCreateApplication(app.processIdentifier)
    // Chromium makes its pages readable once it is asked.
    AXUIElementSetAttributeValue(e, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    read(e, nil, 0)
}

if args[0] == "read" {
    for s in all { for n in s.names { print("\(s.role): \(n)") } }
    exit(0)
}
guard args.count >= 3 else { stop("Say which button.") }

func under(_ i: Int, _ top: Int) -> Bool {
    var at: Int? = i
    while let a = at, a != top { at = all[a].parent }
    return at == top
}

let hits = all.indices.filter { i in
    var actions: CFArray?
    AXUIElementCopyActionNames(all[i].element, &actions)
    return all[i].names.contains(args[2]) && (actions as? [String] ?? []).contains(kAXPressAction)
}
var top: Int? = args.count > 3 ? all.firstIndex { $0.names.contains { $0.contains(args[3]) } } : 0
while let t = top {
    for i in hits where under(i, t) {
        if AXUIElementPerformAction(all[i].element, kAXPressAction as CFString) == .success { exit(0) }
    }
    top = all[t].parent
}
stop("No button \(args[2])")

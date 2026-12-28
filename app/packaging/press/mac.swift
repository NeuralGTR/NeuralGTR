// Presses a button of a running app, which is named by its id, fills a field, or says what its windows show, the way a screen reader does (trial.mjs).
//   mac read <app>
//   mac press <app> <the button's name> [words that stand near it]
//   mac fill <app> <words of the field's name>   with NGTR_PRESS_WORDS
//   mac minimize <app>, mac front <app> (fails while no window of it is up), mac quit <app>
import AppKit
import ApplicationServices

func stop(_ why: String) -> Never {
    FileHandle.standardError.write((why + "\n").data(using: .utf8)!)
    exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 2 else { stop("Say read or press, and the app.") }
guard AXIsProcessTrusted() else { stop("This computer doesn't let programs read others' windows.") }
let running = NSWorkspace.shared.runningApplications.filter { $0.bundleIdentifier == args[1] }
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

let asked = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXRoleAttribute, kAXChildrenAttribute]
/// All of it in one question: a window with thousands of chats took a minute with one for each. What an element doesn't have comes back as an error in its place.
func answers(_ e: AXUIElement) -> [AnyObject] {
    var v: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(e, asked as CFArray, [], &v) == .success, let all = v as? [AnyObject], all.count == asked.count else { return [] }
    return all
}

var all: [Seen] = []
func read(_ e: AXUIElement, _ parent: Int?, _ depth: Int) {
    if depth > 60 || all.count > 20000 { return }
    let has = answers(e)
    let names = has.prefix(3).compactMap { $0 as? String }.filter { !$0.isEmpty }
    all.append(Seen(element: e, parent: parent, role: has.count > 3 ? has[3] as? String ?? "" : "", names: names))
    let me = all.count - 1
    // The menu bar has a Copy of its own.
    if all[me].role == kAXMenuBarRole as String { return }
    for c in has.last as? [AXUIElement] ?? [] { read(c, me, depth + 1) }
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
if args[0] == "quit" {
    // As Quit in the Dock does it.
    for app in running where !app.terminate() { stop("It didn't take the question to quit.") }
    exit(0)
}
let windows = all.filter { $0.role == kAXWindowRole as String }
if args[0] == "minimize" {
    if windows.isEmpty { stop("No window") }
    for w in windows where AXUIElementSetAttributeValue(w.element, kAXMinimizedAttribute as CFString, kCFBooleanTrue) != .success { stop("It can't be minimized.") }
    exit(0)
}
if args[0] == "front" {
    let up = windows.contains { value($0.element, kAXMinimizedAttribute) as? Bool == false }
    if up && running.contains(where: { !$0.isHidden }) { exit(0) }
    stop("No window of it is up.")
}
guard args.count >= 3 else { stop("Say which one.") }
if args[0] == "fill" {
    let words = ProcessInfo.processInfo.environment["NGTR_PRESS_WORDS"] ?? ""
    for s in all where [kAXTextAreaRole, kAXTextFieldRole].contains(s.role) && s.names.contains(where: { $0.contains(args[2]) }) {
        if AXUIElementSetAttributeValue(s.element, kAXValueAttribute as CFString, words as CFString) == .success { exit(0) }
    }
    stop("No field \(args[2])")
}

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

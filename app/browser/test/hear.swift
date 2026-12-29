import CoreAudio
import Foundation
func get<T>(_ of: AudioObjectID, _ what: AudioObjectPropertySelector, _ value: T) -> T? {
  var at = AudioObjectPropertyAddress(mSelector: what, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var (v, size) = (value, UInt32(MemoryLayout<T>.size))
  return AudioObjectGetPropertyData(of, &at, 0, nil, &size, &v) == noErr ? v : nil
}
let system = AudioObjectID(kAudioObjectSystemObject)
print("  output device:", get(system, kAudioHardwarePropertyDefaultOutputDevice, AudioObjectID(0)) ?? 0)
var at = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyProcessObjectList, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
var size: UInt32 = 0
AudioObjectGetPropertyDataSize(system, &at, 0, nil, &size)
var all = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
AudioObjectGetPropertyData(system, &at, 0, nil, &size, &all)
for one in all where (get(one, kAudioProcessPropertyIsRunningOutput, UInt32(0)) ?? 0) != 0 {
  let pid = get(one, kAudioProcessPropertyPID, pid_t(0)) ?? 0
  let p = Process(); let out = Pipe()
  p.executableURL = URL(fileURLWithPath: "/bin/ps"); p.arguments = ["-o", "comm=", "-p", "\(pid)"]; p.standardOutput = out
  try! p.run(); p.waitUntilExit()
  print("  plays:", (String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? "").split(separator: "/").last ?? "?")
}

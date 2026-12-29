import CoreAudio
import Foundation

func address(_ what: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: what, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}
/// The numbers that macOS keeps under this name, or none if it doesn't say.
func numbers(_ of: AudioObjectID, _ what: AudioObjectPropertySelector) -> [UInt32]? {
  var at = address(what), size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(of, &at, 0, nil, &size) == noErr else { return nil }
  if size == 0 { return [] }
  let room = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: 8)
  defer { room.deallocate() }
  guard AudioObjectGetPropertyData(of, &at, 0, nil, &size, room) == noErr else { return nil }
  return (0..<Int(size) / 4).map { room.load(fromByteOffset: $0 * 4, as: UInt32.self) }
}
let system = AudioObjectID(kAudioObjectSystemObject)
print("  output device:", numbers(system, kAudioHardwarePropertyDefaultOutputDevice)?.first ?? 0)
guard let all = numbers(system, kAudioHardwarePropertyProcessObjectList) else { print("  macOS doesn't say who plays"); exit(1) }
print("  programs that macOS knows for sound:", all.count)
for one in all where (numbers(one, kAudioProcessPropertyIsRunningOutput)?.first ?? 0) != 0 {
  print("  plays: process", numbers(one, kAudioProcessPropertyPID)?.first ?? 0)
}

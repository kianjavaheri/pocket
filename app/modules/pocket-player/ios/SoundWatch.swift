import AVFoundation

/// Notices when sound was lost on its way to the speaker (a crackle), and says so in the log with what may
/// have caused it: "[Pocket sound] …" in Xcode or Console. It only counts; it changes nothing.
final class SoundWatch {
  /// Written on the audio thread, where nothing may wait or allocate; read on the main one.
  private struct Count {
    var next = -1.0
    var frames: UInt32 = 0
    var gaps: Int32 = 0
    var lost = 0.0
    var sizes: Int32 = 0
  }
  private let count = UnsafeMutablePointer<Count>.allocate(capacity: 1)
  private let unit: AudioUnit
  private var seen = (gaps: Int32(0), lost: 0.0, sizes: Int32(0))

  private static let look: AURenderCallback = { ref, flags, time, _, frames, _ in
    guard flags.pointee.contains(.unitRenderAction_PreRender), time.pointee.mFlags.contains(.sampleTimeValid) else { return noErr }
    let c = ref.assumingMemoryBound(to: Count.self)
    let at = time.pointee.mSampleTime
    // Each piece begins where the last one ended, unless one came too late and was skipped.
    if c.pointee.next >= 0 && at - c.pointee.next > 1 {
      c.pointee.gaps += 1
      c.pointee.lost += at - c.pointee.next
    }
    if c.pointee.frames != 0 && c.pointee.frames != frames { c.pointee.sizes += 1 }
    c.pointee.frames = frames
    c.pointee.next = at + Double(frames)
    return noErr
  }

  init?(_ engine: AVAudioEngine) {
    guard !engine.isInManualRenderingMode, let unit = engine.outputNode.audioUnit else { return nil }
    self.unit = unit
    count.initialize(to: Count())
    guard AudioUnitAddRenderNotify(unit, Self.look, count) == noErr else {
      count.deallocate()
      return nil
    }
  }

  deinit {
    AudioUnitRemoveRenderNotify(unit, Self.look, count)
    count.deallocate()
  }

  /// The speakers slept: the count starts over without that being a gap.
  func woke() { count.pointee.next = -1 }

  /// What was lost since the last time, if anything.
  func news(rate: Double) -> String? {
    let now = count.pointee
    let (gaps, lost, sizes) = (now.gaps - seen.gaps, now.lost - seen.lost, now.sizes - seen.sizes)
    guard gaps > 0 || sizes > 0 else { return nil }
    seen = (now.gaps, now.lost, now.sizes)
    return "gaps: \(gaps), lost: \(Int(lost / max(1, rate) * 1000)) ms, piece: \(now.frames) samples\(sizes > 0 ? " (changed)" : ""), debugger: \(Self.debugged ? "yes" : "no")"
  }

  /// Run from Xcode: it stops the whole app for a moment now and then, for instance to load something new.
  static let debugged: Bool = {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return false }
    return info.kp_proc.p_flag & P_TRACED != 0
  }()
}

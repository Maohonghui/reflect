let audioContext: AudioContext | null = null

function getContext(): AudioContext | null {
  if (audioContext) return audioContext
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    audioContext = new Ctor()
  } catch {
    audioContext = null
  }
  return audioContext
}

function scheduleBellNote(
  ctx: AudioContext,
  frequency: number,
  startAt: number,
  duration: number,
  peak: number
): void {
  const master = ctx.createGain()
  master.gain.setValueAtTime(0.0001, startAt)
  master.gain.exponentialRampToValueAtTime(peak, startAt + 0.015)
  master.gain.exponentialRampToValueAtTime(0.0001, startAt + duration)
  master.connect(ctx.destination)

  const fundamental = ctx.createOscillator()
  fundamental.type = 'sine'
  fundamental.frequency.setValueAtTime(frequency, startAt)
  fundamental.connect(master)
  fundamental.start(startAt)
  fundamental.stop(startAt + duration + 0.05)

  // A quieter, slightly inharmonic overtone gives the soft chime a bell-like shimmer.
  const shimmer = ctx.createGain()
  shimmer.gain.setValueAtTime(0.18, startAt)
  shimmer.gain.exponentialRampToValueAtTime(0.0001, startAt + duration * 0.6)
  shimmer.connect(master)

  const overtone = ctx.createOscillator()
  overtone.type = 'sine'
  overtone.frequency.setValueAtTime(frequency * 2.01, startAt)
  overtone.connect(shimmer)
  overtone.start(startAt)
  overtone.stop(startAt + duration * 0.6 + 0.05)
}

/** Play Reflect's original gentle two-note "ding-dong" chime. */
export async function playChime(): Promise<void> {
  const ctx = getContext()
  if (!ctx) return
  try {
    if (ctx.state === 'suspended') await ctx.resume()
    const start = ctx.currentTime + 0.03
    scheduleBellNote(ctx, 1318.51, start, 0.95, 0.17)
    scheduleBellNote(ctx, 1046.5, start + 0.32, 1.15, 0.15)
  } catch {
    // Audio is a nice-to-have; a blocked audio device must never break the reminder.
  }
}

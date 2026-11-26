const MUTE_STORAGE_KEY = 'pawnalty-muted'

/**
 * Original Web Audio synthesizer for Pawnalty:
 * whistle, kick thud, net swish, crowd cheer & "ohh", barks,
 * laughing taunt bark, and crying whimpers/sniffles.
 */
export class SoundEffects {
  private ctx: AudioContext | null = null
  private muted: boolean

  constructor() {
    this.muted = readSavedMuteState()
  }

  isMuted(): boolean {
    return this.muted
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0')
    } catch {
      // Ignore storage errors in restricted webviews.
    }
  }

  unlock(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume()
    }
  }

  /** Referee whistle at match kickoff. */
  playWhistle(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    const gain = ctx.createGain()

    osc.type = 'sine'
    osc.frequency.setValueAtTime(2650, now)
    osc.frequency.setValueAtTime(2820, now + 0.14)

    // Pea-whistle trill modulation.
    lfo.type = 'sine'
    lfo.frequency.value = 38
    lfoGain.gain.value = 140
    lfo.connect(lfoGain)
    lfoGain.connect(osc.frequency)

    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(0.14, now + 0.03)
    gain.gain.setValueAtTime(0.14, now + 0.24)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    lfo.start(now)
    osc.stop(now + 0.35)
    lfo.stop(now + 0.35)
  }

  /** Punchy leather kick thud. */
  playKick(power: number): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()

    osc.type = 'triangle'
    osc.frequency.setValueAtTime(155 + power * 45, now)
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.13)

    gain.gain.setValueAtTime(0.36, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.15)
  }

  /** Crisp nylon net swish when a goal hits the back mesh. */
  playNetSwish(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, 0.22)

    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(2200, now)
    filter.frequency.exponentialRampToValueAtTime(900, now + 0.2)
    filter.Q.value = 1.6

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.24, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21)

    noise.connect(filter)
    filter.connect(gain)
    gain.connect(ctx.destination)
    noise.start(now)
  }

  /** Stadium crowd roar + bright goal chime. */
  playGoalCheer(isNewBest: boolean): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    this.playNetSwish()

    const now = ctx.currentTime
    const duration = 0.85
    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, duration)

    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(620, now)
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.25)
    filter.Q.value = 0.85

    const crowdGain = ctx.createGain()
    crowdGain.gain.setValueAtTime(0.01, now)
    crowdGain.gain.linearRampToValueAtTime(0.24, now + 0.11)
    crowdGain.gain.exponentialRampToValueAtTime(0.001, now + duration)

    noise.connect(filter)
    filter.connect(crowdGain)
    crowdGain.connect(ctx.destination)
    noise.start(now)

    const notes = isNewBest
      ? [523.25, 659.25, 783.99, 1046.5]
      : [523.25, 659.25]
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const start = now + idx * 0.065
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, start)
      gain.gain.setValueAtTime(0.11, start)
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.24)
    })
  }

  /** Disappointed stadium "ohh" on save or miss. */
  playCrowdOhh(withSaveThud: boolean): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime

    if (withSaveThud) {
      const thud = ctx.createOscillator()
      const thudGain = ctx.createGain()
      thud.type = 'sine'
      thud.frequency.setValueAtTime(190, now)
      thud.frequency.exponentialRampToValueAtTime(52, now + 0.16)
      thudGain.gain.setValueAtTime(0.32, now)
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17)
      thud.connect(thudGain)
      thudGain.connect(ctx.destination)
      thud.start(now)
      thud.stop(now + 0.18)
    }

    const groan = ctx.createOscillator()
    const groanGain = ctx.createGain()
    groan.type = 'sawtooth'
    groan.frequency.setValueAtTime(255, now + 0.04)
    groan.frequency.exponentialRampToValueAtTime(135, now + 0.5)

    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 520

    groanGain.gain.setValueAtTime(0.001, now + 0.04)
    groanGain.gain.linearRampToValueAtTime(0.09, now + 0.14)
    groanGain.gain.exponentialRampToValueAtTime(0.001, now + 0.52)

    groan.connect(lowpass)
    lowpass.connect(groanGain)
    groanGain.connect(ctx.destination)
    groan.start(now + 0.04)
    groan.stop(now + 0.54)
  }

  /** Sharp playful dog bark. */
  playBark(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    triggerSingleBark(ctx, now, 340, 175, 0.13, 0.18)
  }

  /** Rapid multi-yip laughing bark when the keeper taunts after an early save. */
  playLaughBark(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    const pitches = [380, 440, 410, 480]
    pitches.forEach((p, idx) => {
      triggerSingleBark(ctx, now + idx * 0.11, p, p * 0.55, 0.09, 0.16)
    })
  }

  /** Sad whimper & sniffle when keeper is crying (10+) or wailing (25+). */
  playWhimper(isWailing: boolean): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()

    osc.type = 'sine'
    osc.frequency.setValueAtTime(isWailing ? 660 : 520, now)
    osc.frequency.exponentialRampToValueAtTime(
      isWailing ? 370 : 310,
      now + 0.28,
    )

    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(isWailing ? 0.13 : 0.09, now + 0.04)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.32)

    // Soft sniffle burst.
    const sniff = ctx.createBufferSource()
    sniff.buffer = createNoiseBuffer(ctx, 0.09)
    const hp = ctx.createBiquadFilter()
    hp.type = 'bandpass'
    hp.frequency.value = 1800
    const sGain = ctx.createGain()
    sGain.gain.setValueAtTime(0.08, now + 0.24)
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.33)
    sniff.connect(hp)
    hp.connect(sGain)
    sGain.connect(ctx.destination)
    sniff.start(now + 0.24)
  }

  playPostClang(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime
    for (const freq of [430, 885, 1340]) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, now)
      gain.gain.setValueAtTime(0.14, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.4)
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext})
        .webkitAudioContext
    if (!AudioCtx) return null
    try {
      this.ctx = new AudioCtx()
      return this.ctx
    } catch {
      return null
    }
  }
}

function triggerSingleBark(
  ctx: AudioContext,
  start: number,
  freqStart: number,
  freqEnd: number,
  duration: number,
  peakGain: number,
): void {
  const osc = ctx.createOscillator()
  const filter = ctx.createBiquadFilter()
  const gain = ctx.createGain()

  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(freqStart, start)
  osc.frequency.exponentialRampToValueAtTime(freqEnd, start + duration)

  filter.type = 'bandpass'
  filter.frequency.value = 950
  filter.Q.value = 1.4

  gain.gain.setValueAtTime(0.001, start)
  gain.gain.linearRampToValueAtTime(peakGain, start + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.001, start + duration)

  osc.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  osc.start(start)
  osc.stop(start + duration + 0.01)
}

function createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const sampleCount = Math.floor(ctx.sampleRate * seconds)
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < sampleCount; i++) {
    data[i] = Math.random() * 2 - 1
  }
  return buffer
}

function readSavedMuteState(): boolean {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

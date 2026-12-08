import {
  type AudioCoordinator,
  createAudioCoordinator,
} from './audio-coordinator.ts'

export const MUTE_STORAGE_KEY = 'pawnalty-muted'
const OPENING_PENDING_KEY = 'pawnalty-opening-pending'
const OPENING_SOUND_URL = 'opening-sound.mp3'
const CROWD_AMBIENCE_URL = 'crowd-ambience.mp3'
const GOAL_CHEER_URL = 'goal-cheer.mp3'
const GOAL_NOTES_BEST = [523.25, 659.25, 783.99, 1046.5] as const
const GOAL_NOTES_STD = [523.25, 659.25, 783.99] as const
const LAUGH_PITCHES = [380, 440, 410, 480] as const
const POST_CLANG_FREQS = [430, 885, 1340] as const
const PARADE_NOTES = [523.25, 659.25, 783.99, 1046.5] as const
const CATCH_OFFSETS = [0, 0.085, 0.17] as const
const SYMBOL_SEMITONES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21] as const
const SYMBOL_HARMONICS = [
  [1, 0.16, 0.24],
  [2, 0.06, 0.17],
] as const

/**
 * Sound effects & stadium crowd audio controller for Pawnalty:
 * recorded CC0 stadium crowd ambience + goal cheer, opening screen audio,
 * whistle, kick thud, net swish, crowd "ohh", barks, symbol pops, and whimpers.
 */
export class SoundEffects {
  private ctx: AudioContext | null = null
  private muted: boolean
  private openingAudio: HTMLAudioElement | null = null
  private openingPlayed = false
  private ambientWanted = false
  private ambientBuffer: AudioBuffer | null = null
  private goalCheerBuffer: AudioBuffer | null = null
  private netSwishBuffer: AudioBuffer | null = null
  private sniffBuffer: AudioBuffer | null = null
  private crowdAssetsPromise: Promise<void> | null = null
  private ambientNode: AudioBufferSourceNode | null = null
  /** Another Pawnalty post started sound; stay silent until the player taps here. */
  private yielded = false
  /** What was playing when the page was hidden, so only that resumes. */
  private resumeAfterHidden = {opening: false, ambient: false}
  private readonly coordinator: AudioCoordinator

  constructor() {
    this.muted = readSavedMuteState()
    this.coordinator = createAudioCoordinator(() => this.yieldToOtherPost())
  }

  isOpeningPlaying(): boolean {
    return Boolean(this.openingAudio && !this.openingAudio.paused)
  }

  /** Another post took over the sound: pause here and do not resume by itself. */
  private yieldToOtherPost(): void {
    this.yielded = true
    this.resumeAfterHidden = {opening: false, ambient: false}
    if (this.openingAudio) this.openingAudio.pause()
    this.stopAmbientCrowd()
  }

  /** Page hidden: pause where it is, and remember what was playing. */
  pauseForHidden(): void {
    this.resumeAfterHidden = {
      opening: this.isOpeningPlaying(),
      ambient: this.ambientNode !== null,
    }
    this.openingAudio?.pause()
    this.stopAmbientCrowd()
  }

  /**
   * Page visible again: resume only what was playing before it was hidden, from where
   * it stopped. The opening sting is never restarted, and nothing resumes after
   * another post took over the sound.
   */
  resumeAfterVisible(): void {
    const resume = this.resumeAfterHidden
    this.resumeAfterHidden = {opening: false, ambient: false}
    if (this.muted || this.yielded) return
    if (resume.ambient) this.startAmbientCrowd()
    if (resume.opening && this.openingAudio) {
      void this.openingAudio.play().catch(() => {})
    }
  }

  isMuted(): boolean {
    return this.muted
  }

  hasPlayedOpening(): boolean {
    return this.openingPlayed
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (muted) {
      this.stopOpeningScreen()
      this.stopAmbientCrowd()
    }
    writeSavedMuteState(muted)
  }

  /** Re-reads saved mute state from localStorage (e.g. after returning from splash/another view). */
  syncMutedFromStorage(): boolean {
    const saved = readSavedMuteState()
    if (saved !== this.muted) {
      this.muted = saved
      if (saved) {
        this.stopOpeningScreen()
        this.stopAmbientCrowd()
      }
    }
    return this.muted
  }

  /** Called from taps and key presses, so it also takes the sound back from other posts. */
  unlock(): void {
    if (this.muted) return
    this.yielded = false
    const ctx = this.ensureContext()
    if (!ctx) return
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        if (this.ambientWanted && !this.muted) {
          this.startAmbientCrowd()
        }
      })
      return
    }
    if (this.ambientWanted) {
      this.startAmbientCrowd()
    }
  }

  /** Enables a continuous gap-free ambient stadium crowd bed during gameplay/menu. */
  enableConstantCrowd(): void {
    this.ambientWanted = true
    if (!this.muted) {
      this.startAmbientCrowd()
    }
  }

  startAmbientCrowd(): void {
    if (this.muted || this.ambientNode || this.yielded) return
    const ctx = this.ensureContext()
    if (!ctx) return
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        if (this.ambientWanted && !this.muted) {
          this.startAmbientCrowd()
        }
      })
      return
    }

    if (!this.ambientBuffer) {
      void this.preloadCrowdAssets(ctx).then(() => {
        if (this.ambientWanted && !this.muted && !this.ambientNode) {
          this.startAmbientCrowd()
        }
      })
      return
    }

    const source = ctx.createBufferSource()
    source.buffer = this.ambientBuffer
    source.loop = true

    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 1650

    const gain = ctx.createGain()
    const now = ctx.currentTime
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(0.22, now + 0.45)

    source.connect(lp)
    lp.connect(gain)
    gain.connect(ctx.destination)
    source.onended = () => {
      if (this.ambientNode === source) {
        this.ambientNode = null
      }
    }
    source.start(now)
    this.ambientNode = source
    this.coordinator.announceStart()
  }

  stopAmbientCrowd(): void {
    const node = this.ambientNode
    this.ambientNode = null
    if (!node) return
    try {
      node.stop()
      node.disconnect()
    } catch {
      // Ignore already-stopped source nodes.
    }
  }

  /** Plays the reference Pawnalty opening screen audio clip when unmuted. */
  async playOpeningScreen(restart = false, loop = true): Promise<boolean> {
    if (this.muted || typeof Audio === 'undefined') {
      this.stopOpeningScreen()
      return false
    }
    if (
      !restart &&
      this.openingPlayed &&
      this.openingAudio &&
      !this.openingAudio.paused
    ) {
      this.openingAudio.loop = loop
      return true
    }

    try {
      if (!this.openingAudio) {
        this.openingAudio = new Audio(OPENING_SOUND_URL)
        this.openingAudio.preload = 'auto'
      }
      this.openingAudio.loop = loop
      if (restart || this.openingAudio.ended) {
        this.openingAudio.currentTime = 0
      }
      this.yielded = false
      await this.openingAudio.play()
      this.openingPlayed = true
      this.coordinator.announceStart()
      return true
    } catch {
      return false
    }
  }

  /** Stops any currently playing opening screen audio clip. */
  stopOpeningScreen(): void {
    if (!this.openingAudio) return
    this.openingAudio.pause()
    this.openingAudio.currentTime = 0
  }

  setPendingOpeningFlag(pending: boolean): void {
    try {
      if (pending) {
        window.sessionStorage.setItem(OPENING_PENDING_KEY, '1')
      } else {
        window.sessionStorage.removeItem(OPENING_PENDING_KEY)
      }
    } catch {
      // Ignore storage restrictions in embedded webviews.
    }
  }

  consumePendingOpeningFlag(): boolean {
    try {
      const pending = window.sessionStorage.getItem(OPENING_PENDING_KEY) === '1'
      window.sessionStorage.removeItem(OPENING_PENDING_KEY)
      return pending
    } catch {
      return false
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
    if (!this.netSwishBuffer) {
      this.netSwishBuffer = createNoiseBuffer(ctx, 0.22)
    }
    noise.buffer = this.netSwishBuffer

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

  /** Real CC0 stadium crowd cheer + bright goal chime. */
  playGoalCheer(isNewBest: boolean): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()

    this.playNetSwish()

    const now = ctx.currentTime
    if (this.goalCheerBuffer) {
      const cheerSrc = ctx.createBufferSource()
      cheerSrc.buffer = this.goalCheerBuffer
      const cheerGain = ctx.createGain()
      cheerGain.gain.setValueAtTime(0.001, now)
      cheerGain.gain.linearRampToValueAtTime(0.58, now + 0.08)
      cheerGain.gain.exponentialRampToValueAtTime(
        0.001,
        now + this.goalCheerBuffer.duration,
      )
      cheerSrc.connect(cheerGain)
      cheerGain.connect(ctx.destination)
      cheerSrc.start(now)
    } else {
      void this.preloadCrowdAssets(ctx)
    }

    const notes = isNewBest ? GOAL_NOTES_BEST : GOAL_NOTES_STD
    for (let idx = 0; idx < notes.length; idx++) {
      const freq = notes[idx] ?? 523.25
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const start = now + idx * 0.065
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, start)
      gain.gain.setValueAtTime(0.11, start)
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.26)
    }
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
    for (let idx = 0; idx < LAUGH_PITCHES.length; idx++) {
      const p = LAUGH_PITCHES[idx] ?? 380
      triggerSingleBark(ctx, now + idx * 0.11, p, p * 0.55, 0.09, 0.16)
    }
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
    if (!this.sniffBuffer) {
      this.sniffBuffer = createNoiseBuffer(ctx, 0.09)
    }
    sniff.buffer = this.sniffBuffer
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
    for (const freq of POST_CLANG_FREQS) {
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

  /** Joyful brassy parade fanfare when reaching 10, 20, 30, 40... goals. */
  playParadeFanfare(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    for (let idx = 0; idx < PARADE_NOTES.length; idx++) {
      const freq = PARADE_NOTES[idx] ?? 523.25
      const start = now + 0.08 + idx * 0.09
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, start)
      gain.gain.setValueAtTime(0.001, start)
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.3)
    }
  }

  /** Low shudder thud when the keeper hugs and shakes the caught ball. */
  playCatchShake(): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    for (const offset of CATCH_OFFSETS) {
      const t = now + offset
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(145, t)
      osc.frequency.exponentialRampToValueAtTime(68, t + 0.075)
      gain.gain.setValueAtTime(0.16, t)
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t)
      osc.stop(t + 0.085)
    }
  }

  /** Crisp pop + ascending bell chime played for each team symbol appearing on net. */
  playSymbolPop(index: number): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()

    const now = ctx.currentTime
    const step = SYMBOL_SEMITONES[index % SYMBOL_SEMITONES.length] ?? 0
    const chimeFreq = 523.25 * 2 ** (step / 12)

    // Short upward pop burst for the symbol shake onset.
    const popOsc = ctx.createOscillator()
    const popGain = ctx.createGain()
    popOsc.type = 'sine'
    popOsc.frequency.setValueAtTime(260, now)
    popOsc.frequency.exponentialRampToValueAtTime(560, now + 0.045)
    popGain.gain.setValueAtTime(0.18, now)
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06)
    popOsc.connect(popGain)
    popGain.connect(ctx.destination)
    popOsc.start(now)
    popOsc.stop(now + 0.065)

    // Bright chime + soft harmonic shimmer as it converts into the team crest.
    for (const [mult, peak, dur] of SYMBOL_HARMONICS) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = mult === 1 ? 'triangle' : 'sine'
      osc.frequency.setValueAtTime(chimeFreq * mult, now + 0.025)
      gain.gain.setValueAtTime(0.001, now + 0.025)
      gain.gain.linearRampToValueAtTime(peak, now + 0.04)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.025 + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + 0.025)
      osc.stop(now + 0.03 + dur)
    }
  }

  private preloadCrowdAssets(ctx: AudioContext): Promise<void> {
    if (this.crowdAssetsPromise !== null) return this.crowdAssetsPromise
    this.crowdAssetsPromise = (async () => {
      const [ambRaw, cheerRaw] = await Promise.all([
        decodeAudioUrl(ctx, CROWD_AMBIENCE_URL),
        decodeAudioUrl(ctx, GOAL_CHEER_URL),
      ])
      if (ambRaw) {
        this.ambientBuffer = makeCircularLoopBuffer(ctx, ambRaw, 0.75, 0.04)
      }
      if (cheerRaw) {
        this.goalCheerBuffer = cheerRaw
      }
    })()
    return this.crowdAssetsPromise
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
      this.netSwishBuffer = createNoiseBuffer(this.ctx, 0.22)
      this.sniffBuffer = createNoiseBuffer(this.ctx, 0.09)
      void this.preloadCrowdAssets(this.ctx)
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

async function decodeAudioUrl(
  ctx: AudioContext,
  url: string,
): Promise<AudioBuffer | null> {
  if (typeof fetch === 'undefined') return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const buf = await res.arrayBuffer()
    return await ctx.decodeAudioData(buf)
  } catch {
    return null
  }
}

/**
 * Strips MP3 encoder priming padding and crossfades the tail smoothly into the
 * head using an equal-power sin/cos curve so stadium crowd audio loops seamlessly.
 */
function makeCircularLoopBuffer(
  ctx: AudioContext,
  decoded: AudioBuffer,
  overlapSec: number,
  trimPadSec: number,
): AudioBuffer {
  const sr = decoded.sampleRate
  const padSamples = Math.min(
    Math.floor(trimPadSec * sr),
    Math.floor(decoded.length * 0.1),
  )
  const usable = decoded.length - padSamples * 2
  const overlapSamples = Math.min(
    Math.floor(overlapSec * sr),
    Math.floor(usable / 3),
  )
  const loopSamples = Math.max(1, usable - overlapSamples)
  const out = ctx.createBuffer(decoded.numberOfChannels, loopSamples, sr)

  for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
    const src = decoded.getChannelData(ch)
    const dst = out.getChannelData(ch)
    for (let i = 0; i < loopSamples; i++) {
      dst[i] = src[padSamples + i] ?? 0
    }
    for (let i = 0; i < overlapSamples; i++) {
      const t = i / overlapSamples
      const headGain = Math.sin(t * (Math.PI / 2))
      const tailGain = Math.cos(t * (Math.PI / 2))
      const headSample = src[padSamples + i] ?? 0
      const tailSample = src[padSamples + loopSamples + i] ?? 0
      dst[i] = headSample * headGain + tailSample * tailGain
    }
  }
  return out
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function readSavedMuteState(storage?: StorageLike | null): boolean {
  try {
    return resolveStorage(storage)?.getItem(MUTE_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeSavedMuteState(
  muted: boolean,
  storage?: StorageLike | null,
): void {
  try {
    resolveStorage(storage)?.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0')
  } catch {
    // Ignore storage errors in restricted webviews.
  }
}

import {FEATURES} from '../../shared/features.ts'
import {showNumber} from './count.ts'

export type RewardKind = 'star' | 'ring' | 'streak' | 'revive' | 'win'

export type RewardEvent = {
  kind: RewardKind
  /** Star count, streak days or FP won. */
  value?: number
  /** Short caption under the effect. */
  label?: string
  /** Skips the "not during play" gate (revive: the round is already paused). */
  urgent?: boolean
}

const MAX_MS = 1200
let seq = 0

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Short reward moments. DOM and CSS only, reuses the count-up and existing look.
 * Each lasts 1.2s at most, a tap skips it, and nothing starts while `canPlay()` is
 * false (a kick is in progress). Events wait in a short queue until allowed.
 */
export class RewardFx {
  private readonly host: HTMLElement
  private readonly canPlay: () => boolean
  private queue: RewardEvent[] = []
  private current: HTMLElement | null = null
  private timer: number | null = null
  private retry: number | null = null

  constructor(host: HTMLElement, canPlay: () => boolean) {
    this.host = host
    this.canPlay = canPlay
  }

  play(ev: RewardEvent): void {
    if (!FEATURES.rewardFx) return
    if (this.queue.length < 4) this.queue.push(ev)
    this.pump()
  }

  /** Drops everything (for example when a kick starts). */
  cancel(): void {
    this.queue = []
    this.finish()
  }

  private pump(): void {
    if (this.current || this.queue.length === 0) return
    if (!this.queue[0]?.urgent && !this.canPlay()) {
      if (this.retry === null) {
        this.retry = window.setTimeout(() => {
          this.retry = null
          this.pump()
        }, 600)
      }
      return
    }
    const ev = this.queue.shift()
    if (ev) this.show(ev)
  }

  private show(ev: RewardEvent): void {
    const root = document.createElement('div')
    root.className = `reward-fx reward-${ev.kind}`
    root.setAttribute('role', 'status')
    const fx = document.createElement('div')
    fx.className = 'reward-art'
    const num = document.createElement('span')
    num.className = 'reward-num'
    const cap = document.createElement('span')
    cap.className = 'reward-caption'
    cap.textContent = ev.label ?? ''
    const key = `reward|${ev.kind}|${++seq}`
    const value = ev.value ?? 0
    switch (ev.kind) {
      case 'star':
        fx.textContent = '★'
        showNumber(num, key, Math.max(0, value - 1), n => `★ ${n}`)
        showNumber(num, key, value, n => `★ ${n}`)
        break
      case 'win':
        fx.textContent = 'FP'
        showNumber(num, key, 0, n => `+${n} FP`)
        showNumber(num, key, value, n => `+${n} FP`)
        break
      case 'streak':
        fx.textContent = '🔥'
        for (let i = 0; i < 8; i++) {
          const spark = document.createElement('i')
          spark.style.setProperty('--a', `${i * 45}deg`)
          fx.append(spark)
        }
        num.textContent = `${value}-day streak`
        break
      case 'revive':
        fx.textContent = '⏪'
        num.textContent = 'Revived'
        break
      case 'ring':
        num.textContent = ev.label ?? 'Ring upgraded'
        cap.textContent = ''
        break
    }
    root.append(fx, num, cap)
    root.addEventListener('pointerdown', () => this.finish(), {once: true})
    this.host.append(root)
    this.current = root
    const ms = prefersReducedMotion()
      ? 500
      : ev.kind === 'revive'
        ? 600
        : MAX_MS
    this.timer = window.setTimeout(() => this.finish(), ms)
  }

  private finish(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer)
      this.timer = null
    }
    if (this.current) {
      this.current.remove()
      this.current = null
    }
    this.pump()
  }
}

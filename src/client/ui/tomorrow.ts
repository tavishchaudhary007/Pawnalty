import {FEATURES} from '../../shared/features.ts'
import {
  formatChipCountdown,
  formatCountdown,
  reviveText,
  shouldShowTomorrowCard,
  streakText,
  type TomorrowRsp,
} from '../../shared/tomorrow.ts'

const SHOWN_STORAGE_KEY = 'pawnalty-tomorrow-shown'

export type TomorrowEls = {
  chip: HTMLElement
  modal: HTMLElement
  closeBtn: HTMLElement
  doneBtn: HTMLElement
  matchup: HTMLElement
  projectedNote: HTMLElement
  countdown: HTMLElement
  streak: HTMLElement
  freeze: HTMLElement
  revive: HTMLElement
  prediction: HTMLElement
}

export type TomorrowOptions = {
  fetchData: () => Promise<TomorrowRsp>
  /** Tells the server the full card was shown today. */
  markSeen: () => Promise<unknown>
  /** True for a logged-out player, who sees the guest copy. */
  isGuest: () => boolean
}

function utcToday(): string {
  return new Date().toISOString().slice(0, 10)
}

function readLocalShown(): string | null {
  try {
    return localStorage.getItem(SHOWN_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeLocalShown(dayKey: string): void {
  try {
    localStorage.setItem(SHOWN_STORAGE_KEY, dayKey)
  } catch {
    // Storage can be blocked in embedded webviews.
  }
}

/**
 * "Tomorrow" card (full) and menu chip. The full card shows at most once per UTC day,
 * only at an exit point. The one 1-second timer exists only while the card is open.
 */
export class TomorrowCard {
  private readonly els: TomorrowEls
  private readonly opts: TomorrowOptions
  private data: TomorrowRsp | null = null
  private timerId: number | null = null
  private pendingAfterClose: (() => void) | null = null
  private reloadedAtMidnight = false

  constructor(els: TomorrowEls, opts: TomorrowOptions) {
    this.els = els
    this.opts = opts
    // The chip opens the card in both Classic and League.
    els.chip.addEventListener('click', () => this.show(null))
    els.closeBtn.addEventListener('click', ev => this.hide(ev as MouseEvent))
    els.doneBtn.addEventListener('click', ev => this.hide(ev as MouseEvent))
    els.modal.addEventListener('click', ev => {
      // One tap anywhere dismisses it.
      if (
        ev.target === els.modal ||
        ev.target === els.modal.firstElementChild
      ) {
        this.hide(ev as MouseEvent)
      }
    })
  }

  /** Loads fresh data. Never throws; a failed load keeps what is shown. */
  async load(): Promise<void> {
    if (!FEATURES.tomorrowCard) return
    try {
      this.data = await this.opts.fetchData()
      this.reloadedAtMidnight = false
    } catch {
      // Keep the previous data, if any.
    }
    this.updateChip()
    if (!this.els.modal.classList.contains('hidden')) this.render()
  }

  private chipMode: 'classic' | 'league' = 'classic'

  /**
   * Classic: one line with the twist and the countdown. League: the projected
   * matchup line and the player's prediction. Both modes show the chip.
   */
  setChipMode(mode: 'classic' | 'league'): void {
    this.chipMode = mode
    this.updateChip()
  }

  /** Menu chip. Classic: "Tomorrow · 🌬 Wind · 5h 12m". League: matchup and pick. */
  updateChip(): void {
    const d = this.data
    const hide = !FEATURES.tomorrowCard || !d
    this.els.chip.classList.toggle('hidden', hide)
    this.els.chip.classList.toggle('is-league', this.chipMode === 'league')
    if (hide || !d) return
    if (this.chipMode === 'classic') {
      const left = formatChipCountdown(d.nextDayStartMs - Date.now())
      this.els.chip.textContent = `Tomorrow · ${d.twist.emoji} ${d.twist.name} · ${left}`
      return
    }
    const lines: HTMLElement[] = []
    const line1 = document.createElement('span')
    line1.className = 'tomorrow-chip-line'
    line1.textContent = this.matchupLine(d)
    if (d.projected) {
      const tag = document.createElement('span')
      tag.className = 'tomorrow-chip-tag'
      tag.textContent = 'Projected'
      line1.append(' ', tag)
    }
    lines.push(line1)
    if (d.prediction) {
      const line2 = document.createElement('span')
      line2.className = 'tomorrow-chip-line'
      line2.textContent = this.predictionLine(d.prediction)
      lines.push(line2)
    }
    this.els.chip.replaceChildren(...lines)
  }

  /** League line: "Tomorrow: r/A vs r/B", or the twist when no team is picked. */
  private matchupLine(d: TomorrowRsp): string {
    if (!d.projected)
      return `Tomorrow · ${d.twist.emoji} ${d.twist.name} · ${formatChipCountdown(d.nextDayStartMs - Date.now())}`
    const opp = d.projected.opponent ? d.projected.opponent.name : 'Ghost'
    return `Tomorrow: ${d.projected.yourTeam.name} vs ${opp}`
  }

  private predictionLine(p: NonNullable<TomorrowRsp['prediction']>): string {
    const mult = p.payoutMultiple
    return `Your pick: ${p.pickLabel} · Backed with ${p.stake} FP${mult ? ` · Reward ~x${mult.toFixed(1)}` : ''}`
  }

  private shownToday(): boolean {
    const d = this.data
    if (!d) return false
    return (
      d.shownToday ||
      readLocalShown() === d.dayKey ||
      readLocalShown() === utcToday()
    )
  }

  isEligible(runsThisSession: number, runInProgress: boolean): boolean {
    return shouldShowTomorrowCard({
      enabled: FEATURES.tomorrowCard,
      hasData: this.data !== null,
      shownToday: this.shownToday(),
      runsThisSession,
      runInProgress,
    })
  }

  /**
   * Runs `action` right away, or after the card is dismissed when it is due. `ev` is the
   * click that started the exit; the dismiss click replaces it, so actions that need a
   * fresh user gesture (leaving the expanded view) still get one.
   */
  maybeShowThen(
    eligible: boolean,
    ev: MouseEvent | null,
    action: (ev: MouseEvent | null) => void,
  ): void {
    if (!eligible) {
      action(ev)
      return
    }
    this.show(dismissEv => action(dismissEv ?? ev))
  }

  show(after: ((ev: MouseEvent | null) => void) | null): void {
    if (!FEATURES.tomorrowCard || !this.data) {
      after?.(null)
      return
    }
    this.pendingAfterClose = null
    if (after) {
      this.pendingAfterClose = () => after(this.lastDismissEvent)
    }
    this.render()
    this.els.modal.classList.remove('hidden')
    this.startTimer()
    const today = this.data.dayKey
    writeLocalShown(today)
    void this.opts.markSeen().catch(() => {})
  }

  private lastDismissEvent: MouseEvent | null = null

  hide(ev?: MouseEvent): void {
    this.lastDismissEvent = ev ?? null
    this.stopTimer()
    this.els.modal.classList.add('hidden')
    const next = this.pendingAfterClose
    this.pendingAfterClose = null
    next?.()
  }

  private render(): void {
    const d = this.data
    if (!d) return
    const {twist, projected} = d
    const dayLine = `${twist.emoji} ${twist.name} ${twist.dayName}`
    if (projected) {
      const opp = projected.opponent ? projected.opponent.name : 'Ghost'
      this.els.matchup.textContent = `Tomorrow: ${projected.yourTeam.name} vs ${opp} · ${dayLine}`
      this.els.projectedNote.textContent =
        'Projected from today’s standings. The real draw is at 00:00 UTC.'
      this.els.projectedNote.classList.remove('hidden')
    } else {
      this.els.matchup.textContent = `Tomorrow: ${dayLine}`
      this.els.projectedNote.textContent =
        'Log in to see your projected matchup.'
      this.els.projectedNote.classList.remove('hidden')
    }

    if (d.streak) {
      this.els.streak.textContent = streakText(d.streak.count)
      this.els.freeze.textContent = d.streak.freezeLeft ? '❄ 1 freeze left' : ''
      this.els.freeze.classList.toggle('hidden', !d.streak.freezeLeft)
      this.els.streak.classList.remove('hidden')
    } else {
      this.els.streak.textContent = 'Log in to start a streak'
      this.els.streak.classList.remove('hidden')
      this.els.freeze.classList.add('hidden')
    }

    if (d.revive) {
      this.els.revive.textContent = reviveText(d.revive)
    } else {
      this.els.revive.textContent = 'Log in to start a streak'
    }
    this.els.revive.classList.remove('hidden')

    if (d.prediction) {
      const mult = d.prediction.payoutMultiple
      this.els.prediction.textContent = `Your pick: ${d.prediction.pickLabel} · Backed with ${d.prediction.stake} FP${mult ? ` · Reward ~x${mult.toFixed(1)}` : ''}`
      this.els.prediction.classList.remove('hidden')
    } else if (this.opts.isGuest()) {
      this.els.prediction.textContent = 'Log in to predict tomorrow’s match'
      this.els.prediction.classList.remove('hidden')
    } else {
      this.els.prediction.classList.add('hidden')
    }
    this.tick()
  }

  private tick(): void {
    const d = this.data
    if (!d) return
    const left = d.nextDayStartMs - Date.now()
    if (left > 0) {
      this.els.countdown.textContent = formatCountdown(left)
      return
    }
    this.els.countdown.textContent = 'Match day started'
    // Crossing 00:00 UTC: fetch the new day once.
    if (!this.reloadedAtMidnight) {
      this.reloadedAtMidnight = true
      void this.load()
    }
  }

  private startTimer(): void {
    if (this.timerId !== null) return
    this.timerId = window.setInterval(() => this.tick(), 1000)
  }

  private stopTimer(): void {
    if (this.timerId === null) return
    window.clearInterval(this.timerId)
    this.timerId = null
  }
}

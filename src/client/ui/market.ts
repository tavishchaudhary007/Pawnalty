import {FEATURES} from '../../shared/features.ts'
import {
  decimalOdds,
  FP_DISCLAIMER,
  FP_RULES,
  impliedShare,
  isEarlyOdds,
  type MarketLiveUpdate,
  type MarketMatchRsp,
  type MarketMineRsp,
  type MarketOutcome,
  type MarketPools,
  potentialPayout,
  underdogFor,
} from '../../shared/market.ts'
import {formatCountdown} from '../../shared/tomorrow.ts'
import {showNumber} from './count.ts'

export type MarketEls = {
  /** Containers for the one-tap W/D/L row (menu and Game Over). */
  pickRows: HTMLElement[]
  /** Containers for the underdog banner (menu and Game Over). */
  underdogBanners: HTMLElement[]
  modal: HTMLElement
  title: HTMLElement
  lock: HTMLElement
  balance: HTMLElement
  outcomes: HTMLElement
  stakeBtns: HTMLElement
  mine: HTMLElement
  error: HTMLElement
  closeBtn: HTMLElement
  disclaimer: HTMLElement
}

export type MarketOptions = {
  fetchMatch: (id: string) => Promise<MarketMatchRsp>
  fetchMine: () => Promise<MarketMineRsp>
  stake: (
    matchId: string,
    outcome: MarketOutcome,
    amount: number,
  ) => Promise<MarketMatchRsp>
  /** Game Over only: opens the existing share flow with a prepared note. */
  onShareUnderdog: (note: string) => void
  /** Whether the Game Over share button can be used right now. */
  canShare: () => boolean
  /** Called once with the FP won by predictions that settled since last time. */
  onWin?: (fp: number) => void
  /** Called the moment the FP balance changes, so the header chip can repaint. */
  onBalance?: (balance: number | null) => void
}

function pct(share: number): string {
  return `${Math.round(share * 100)}%`
}

function reward(x: number): string {
  return x > 0 ? `x${x.toFixed(1)}` : '—'
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.className = cls
  if (text) e.textContent = text
  return e
}

/**
 * Fan Points Predictions UI: the one-tap row, the underdog banner and the sheet.
 * DOM only. The one 1-second timer exists only while the sheet is open.
 */
export class MarketUI {
  private readonly els: MarketEls
  private readonly opts: MarketOptions
  private mine: MarketMineRsp | null = null
  /** Last known FP balance, kept apart from `mine` so it survives guests and refetches. */
  private balance: number | null = null
  private view: MarketMatchRsp | null = null
  private selected: MarketOutcome | null = null
  private timerId: number | null = null
  private busy = false
  /** First real match of the day, so guests can still open a read-only sheet. */
  private entry: {id: string; label: string} | null = null

  constructor(els: MarketEls, opts: MarketOptions) {
    this.els = els
    this.opts = opts
    els.closeBtn.addEventListener('click', () => this.close())
    els.modal.addEventListener('click', ev => {
      if (ev.target === els.modal) this.close()
    })
    els.disclaimer.textContent = FP_DISCLAIMER
  }

  /** The player's FP balance, or null for guests. */
  getBalance(): number | null {
    return FEATURES.market ? this.balance : null
  }

  /** Stores a fresh balance and repaints the header chip at once. */
  private setBalance(next: number | null): void {
    if (next === this.balance) return
    this.balance = next
    this.opts.onBalance?.(next)
  }

  /** Loads the player's own match and balance. Never throws. */
  async refreshMine(): Promise<void> {
    if (!FEATURES.market) return
    try {
      this.mine = await this.opts.fetchMine()
      this.setBalance(this.mine.balance)
      if (this.mine.unseenWin && this.mine.unseenWin > 0) {
        this.opts.onWin?.(this.mine.unseenWin)
      }
    } catch {
      // Keep what is shown.
    }
    this.renderRows()
  }

  /** Which outcome is "W" for the player's own team. */
  private winOutcome(
    m: MarketMatchRsp,
    teamSlug: string | null,
  ): MarketOutcome {
    return m.teamB.id === teamSlug ? 2 : 0
  }

  /** The player's team slug, from the match when it is theirs. */
  private mySlug(): string | null {
    return this.teamSlug
  }

  private teamSlug: string | null = null
  setTeamSlug(slug: string | null): void {
    if (slug === this.teamSlug) return
    this.teamSlug = slug
    // Another team means another match and another side to predict.
    void this.refreshMine()
  }

  /** A real match guests can open read-only when they have no match of their own. */
  setEntryMatch(matchId: string | null, label: string): void {
    if (matchId === this.entry?.id) return
    this.entry = matchId ? {id: matchId, label} : null
    this.renderRows()
  }

  /** One-tap row: W / D / L from the player's own team. */
  renderRows(): void {
    const m = FEATURES.market ? this.mine?.match : null
    const entry = FEATURES.market ? this.entry : null
    for (const row of this.els.pickRows) {
      row.replaceChildren()
      row.classList.toggle('hidden', !m && !entry)
      if (!m && entry) {
        const open = el(
          'button',
          'market-pick-btn market-entry-btn',
          `Predictions · ${entry.label}`,
        )
        open.type = 'button'
        open.addEventListener('click', () => {
          void this.openSheet(entry.id)
        })
        row.append(open)
      }
    }
    for (const banner of this.els.underdogBanners) {
      banner.replaceChildren()
      banner.classList.add('hidden')
    }
    if (!m) return

    const slug = this.mySlug()
    // Your own match: one tap to back your team. Draw and the other side are closed.
    const win = this.winOutcome(m, slug)
    const myTeam = win === 0 ? m.teamA : m.teamB
    for (const row of this.els.pickRows) {
      row.append(
        el(
          'span',
          'market-pick-title',
          m.locked ? 'Predictions locked' : 'Your prediction',
        ),
      )
      const btns = el('div', 'market-pick-btns')
      const o = m.outcomes[win]
      const b = el('button', 'market-pick-btn')
      b.type = 'button'
      b.textContent = `Back with ${myTeam.name} · Reward ${reward(o.odds)}`
      b.setAttribute('aria-label', `${o.label}, reward ${reward(o.odds)}`)
      b.classList.toggle('is-picked', m.mine?.outcome === win)
      b.addEventListener('click', () => {
        void this.openSheet(m.matchId, win)
      })
      btns.append(b)
      row.append(btns)
      const fp = el('span', 'market-pick-fp')
      row.append(fp)
      if (this.balance != null) {
        showNumber(fp, 'fp|balance', this.balance, n => `${n} FP`)
      }
    }

    const dog = m.underdog
    const mySide: 0 | 2 | null =
      slug === m.teamA.id ? 0 : slug === m.teamB.id ? 2 : null
    if (dog && mySide === dog.side) {
      const against = dog.side === 0 ? m.teamB : m.teamA
      const note = `Underdog: ${pct(dog.shareAgainst)} backing ${against.name} to win. Bring friends and prove them wrong.`
      for (const [i, banner] of this.els.underdogBanners.entries()) {
        banner.classList.remove('hidden')
        banner.append(el('span', 'underdog-text', note))
        // Share goes through the existing share flow, which needs a finished run.
        if (i === 1 && this.opts.canShare()) {
          const share = el('button', 'underdog-share', 'Share')
          share.type = 'button'
          share.addEventListener('click', () => this.opts.onShareUnderdog(note))
          banner.append(share)
        }
      }
    }
  }

  /** Opens the sheet for a match, optionally with an outcome already chosen. */
  async openSheet(matchId: string, preselect?: MarketOutcome): Promise<void> {
    if (!FEATURES.market) return
    this.els.error.classList.add('hidden')
    try {
      this.view = await this.opts.fetchMatch(matchId)
    } catch (err) {
      this.view = null
      this.els.error.textContent =
        err instanceof Error ? err.message : 'Could not load this prediction.'
      this.els.error.classList.remove('hidden')
      return
    }
    this.selected = preselect ?? this.view.mine?.outcome ?? null
    this.setBalance(this.view.balance)
    this.renderSheet()
    this.els.modal.classList.remove('hidden')
    this.startTimer()
  }

  close(): void {
    this.stopTimer()
    this.els.modal.classList.add('hidden')
    this.view = null
    this.selected = null
    void this.refreshMine()
  }

  /** Live pools from the realtime channel (already throttled server-side). */
  applyLive(update: MarketLiveUpdate): void {
    for (const target of [this.view, this.mine?.match ?? null]) {
      if (!target || target.matchId !== update.matchId) continue
      const pools = update.pools as MarketPools
      target.outcomes.forEach((o, i) => {
        const outcome = i as MarketOutcome
        o.pool = update.pools[i] ?? 0
        o.predictors = update.predictors[i] ?? 0
        o.share = impliedShare(pools, outcome)
        o.odds = decimalOdds(pools, outcome)
      })
      target.totalStaked = pools[0] + pools[1] + pools[2]
      target.early = isEarlyOdds(pools)
      target.underdog = underdogFor(pools, update.predictors)
      if (target.mine) {
        target.mine.potentialPayout = potentialPayout(
          target.mine.stake,
          pools,
          target.mine.outcome,
        )
      }
    }
    if (this.view?.matchId === update.matchId) this.renderSheet()
    if (this.mine?.match?.matchId === update.matchId) this.renderRows()
  }

  private renderSheet(): void {
    const v = this.view
    if (!v) return
    this.els.title.textContent = `${v.teamA.name} vs ${v.teamB.name}`
    this.els.balance.textContent =
      v.balance === null ? 'Log in to predict' : `Your FP: ${v.balance}`
    this.tick()

    this.els.outcomes.replaceChildren()
    for (const o of v.outcomes) {
      const b = el('button', 'market-outcome')
      b.type = 'button'
      b.classList.toggle('is-selected', this.selected === o.outcome)
      b.classList.toggle('is-result', v.result === o.outcome)
      b.disabled =
        v.balance === null ||
        v.locked ||
        !v.allowed.includes(o.outcome) ||
        (v.mine !== null && v.mine.outcome !== o.outcome)
      const name = el('span', 'market-outcome-name', o.label)
      const nums = el(
        'span',
        'market-outcome-nums',
        `${pct(o.share)} · Reward ${reward(o.odds)}`,
      )
      const who = el(
        'span',
        'market-outcome-who',
        `${o.predictors} ${o.predictors === 1 ? 'predictor' : 'predictors'} · ${o.pool} FP`,
      )
      b.append(name, nums, who)
      b.addEventListener('click', () => {
        this.selected = o.outcome
        this.renderSheet()
      })
      this.els.outcomes.append(b)
    }
    const notes: string[] = []
    notes.push(v.locked ? 'Rewards are final.' : 'Rewards final at lock.')
    if (v.early) notes.push('Early rewards: they settle as more FP comes in.')
    if (v.ownMatch)
      notes.push('Your match: you can only back your team to win.')
    if (v.balance === null) notes.push('Log in to predict.')
    this.els.outcomes.append(el('span', 'market-note', notes.join(' ')))

    this.els.mine.textContent = v.mine
      ? `Your pick: ${v.outcomes[v.mine.outcome].label} · Backed with ${v.mine.stake} FP · reward ${v.mine.potentialPayout} FP if it wins`
      : ''
    this.els.mine.classList.toggle('hidden', !v.mine)

    this.els.stakeBtns.replaceChildren()
    if (v.balance === null) {
      // Guests see the whole sheet, but can only ask to log in.
      const login = el('button', 'market-stake-btn market-login-btn')
      login.type = 'button'
      login.textContent = 'Log in to predict'
      login.addEventListener('click', () => this.close())
      this.els.stakeBtns.append(login)
      return
    }
    const canStake = !v.locked && this.selected !== null && !this.busy
    const amounts: Array<[string, number]> = [
      ...FP_RULES.stakeSteps.map((n): [string, number] => [`${n}`, n]),
      ['Max', v.maxMoreStake],
    ]
    for (const [label, amount] of amounts) {
      const b = el('button', 'market-stake-btn', label)
      b.type = 'button'
      b.disabled = !canStake || amount <= 0 || amount > v.maxMoreStake
      b.addEventListener('click', () => {
        void this.place(amount)
      })
      this.els.stakeBtns.append(b)
    }
  }

  private async place(amount: number): Promise<void> {
    const v = this.view
    const outcome = this.selected
    if (!v || outcome === null || this.busy || amount <= 0) return
    this.busy = true
    this.els.error.classList.add('hidden')
    try {
      this.view = await this.opts.stake(v.matchId, outcome, amount)
      this.selected = this.view.mine?.outcome ?? outcome
      // The sheet already knows the new balance: show it on the chip right away.
      this.setBalance(this.view.balance)
    } catch (err) {
      this.els.error.textContent =
        err instanceof Error ? err.message : 'Could not save this prediction.'
      this.els.error.classList.remove('hidden')
    } finally {
      this.busy = false
      this.renderSheet()
    }
  }

  private tick(): void {
    const v = this.view
    if (!v) return
    const left = v.lockAtMs - Date.now()
    if (v.settled && v.result !== null) {
      this.els.lock.textContent = `Final: ${v.outcomes[v.result].label}`
    } else if (left > 0 && !v.locked) {
      this.els.lock.textContent = `Predictions lock in ${formatCountdown(left)}`
    } else {
      this.els.lock.textContent = 'Predictions locked'
      if (!v.locked) {
        v.locked = true
        this.renderSheet()
      }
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

/** Top Predictors list for the league screen. Always shown, with an empty state. */
export function renderTopPredictors(
  container: HTMLElement,
  season: number,
  top: ReadonlyArray<{username: string; fp: number}>,
): void {
  container.replaceChildren()
  container.classList.remove('hidden')
  container.append(
    el('h3', 'league-predictors-title', `Top Predictors · Season ${season}`),
  )
  if (top.length === 0) {
    container.append(
      el('p', 'league-predictors-empty', 'Be the first to call a match'),
    )
    return
  }
  top.forEach((row, i) => {
    const line = el('div', 'league-predictors-row')
    line.append(
      el('span', 'league-predictors-rank', `#${i + 1}`),
      el('span', 'league-predictors-name', `u/${row.username}`),
      el('span', 'league-predictors-fp', `+${row.fp} FP`),
    )
    container.append(line)
  })
}

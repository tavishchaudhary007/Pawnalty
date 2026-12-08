import {
  buildTeamVisuals,
  LIVE_MATCHES_COLLAPSED_ROWS,
  LIVE_MATCHES_PAGE_SIZE,
  type LiveMatchRow,
  type LiveMatchScore,
  liveMatchRankScore,
  type MatchesTodayRsp,
  type TeamConfig,
} from '../../shared/api.ts'
import {FEATURES} from '../../shared/features.ts'
import {
  decimalOdds,
  impliedShare,
  type MarketLiveUpdate,
  type MarketOutcome,
  type MarketPools,
} from '../../shared/market.ts'
import {formatCountdown} from '../../shared/tomorrow.ts'
import {createTeamBadgeElement} from '../game/crests.ts'

/** Minimum gap between repaints of live scores (ms). One shared timer, so max 1/s per row. */
export const LIVE_FLUSH_MS = 1000
/** Re-fetch the first page when the Play tab opens and data is older than this. */
const STALE_AFTER_MS = 20_000
const CREST_PX = 20

type Entry = {
  id: string
  teamA: TeamConfig
  teamB: TeamConfig | null
  goalsA: number
  goalsB: number
  el: HTMLButtonElement | null
  numA: HTMLSpanElement | null
  numB: HTMLSpanElement | null
  plus: HTMLSpanElement | null
  /** Fan Points market summary, or null (Ghost match or market off). */
  market: {pools: [number, number, number]; lockAtMs: number} | null
  oddsEl: HTMLSpanElement | null
  visible: boolean
  crests: boolean
  /** Goals currently painted, or null before the first paint. */
  shown: {a: number; b: number} | null
}

export type LiveMatchesOptions = {
  fetchPage: (cursor: number, limit: number) => Promise<MatchesTodayRsp>
  /** Called when a row is tapped. */
  onOpen?: (row: LiveMatchRow) => void
}

function div(cls: string): HTMLDivElement {
  const el = document.createElement('div')
  el.className = cls
  return el
}

function span(cls: string, text = ''): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = cls
  el.textContent = text
  return el
}

/** Returns the `n` closest-then-busiest rows, stable for ties. */
export function pickCollapsedIds(
  rows: ReadonlyArray<{id: string; goalsA: number; goalsB: number}>,
  n: number,
): string[] {
  return rows
    .map((r, idx) => ({
      id: r.id,
      idx,
      score: liveMatchRankScore(r.goalsA, r.goalsB),
    }))
    .sort((x, y) => x.score - y.score || x.idx - y.idx)
    .slice(0, n)
    .map(r => r.id)
}

/**
 * "Also live today": the other matches of the day under the player's own match.
 * DOM only. Repaints only rows that are on screen, in one batch per second.
 */
export class LiveMatchesSection {
  private readonly root: HTMLElement
  private readonly opts: LiveMatchesOptions
  private readonly list = div('al-list')
  private readonly sentinel = div('al-sentinel')
  private readonly emptyEl = div('al-empty')
  private readonly toggleBtn = document.createElement('button')
  private readonly countEl = span('al-count')
  private readonly entries = new Map<string, Entry>()
  /** Server order of the loaded "other" matches (excludes the player's own). */
  private order: string[] = []
  private mineId: string | null = null
  private total = 0
  private nextCursor: number | null = null
  private loaded = false
  private failed = false
  private loading = false
  private expanded = false
  private active = false
  private lastLoadMs = 0
  private lastFlushMs = 0
  private flushTimer: number | null = null
  private lockTimer: number | null = null
  private readonly dirty = new Set<string>()
  private animQueue: Array<[HTMLElement, string]> = []
  private shownCollapsed: string[] = []
  private selectedId: string | null = null
  private rowObserver: IntersectionObserver | null = null
  private pageObserver: IntersectionObserver | null = null

  constructor(root: HTMLElement, opts: LiveMatchesOptions) {
    this.root = root
    this.opts = opts
    this.build()
  }

  /** Called when the Play tab is shown or hidden. Hidden means no repainting. */
  setActive(active: boolean): void {
    this.active = active
    if (this.lockTimer !== null) {
      window.clearInterval(this.lockTimer)
      this.lockTimer = null
    }
    if (!active) return
    // Paint the skeleton at once, before the first request resolves.
    if (!this.loaded) this.layout()
    // Lock countdowns tick once a minute while the list is on screen.
    this.lockTimer = window.setInterval(() => {
      for (const e of this.entries.values()) {
        if (e.visible) this.paintMarket(e)
      }
    }, 60_000)
    if (!this.loaded || Date.now() - this.lastLoadMs > STALE_AFTER_MS) {
      void this.refresh()
    }
    if (this.dirty.size > 0) this.scheduleFlush(true)
  }

  /** Loads the first page and merges it into what is already shown. */
  async refresh(): Promise<void> {
    if (this.loading) return
    this.loading = true
    try {
      const rsp = await this.opts.fetchPage(0, LIVE_MATCHES_PAGE_SIZE)
      this.lastLoadMs = Date.now()
      this.failed = false
      this.loaded = true
      this.total = rsp.total
      this.mineId = rsp.mine?.id ?? null
      if (rsp.mine) this.upsert(rsp.mine)
      const firstTime = this.order.length === 0
      for (const row of rsp.rows) {
        this.upsert(row)
        if (!this.order.includes(row.id)) this.order.push(row.id)
      }
      if (firstTime || this.nextCursor === null) {
        this.nextCursor = rsp.nextCursor
      }
    } catch {
      this.failed = !this.loaded
    } finally {
      this.loading = false
    }
    this.layout()
  }

  /** Applies a live score from the realtime channel. Cheap: no DOM work here. */
  applyLive(score: LiveMatchScore): void {
    if (!this.loaded) return
    let entry = this.entries.get(score.id)
    if (!entry) {
      // Only add unknown matches when every match is already loaded.
      if (this.nextCursor !== null) return
      const teamA = buildTeamVisuals(score.a)
      const teamB = score.b ? buildTeamVisuals(score.b) : null
      const flipped = teamB !== null && score.b !== null && score.b < score.a
      entry = this.makeEntry({
        id: score.id,
        teamA: flipped && teamB ? teamB : teamA,
        teamB: flipped ? teamA : teamB,
        goalsA: flipped ? score.gb : score.ga,
        goalsB: flipped ? score.ga : score.gb,
      })
      this.entries.set(score.id, entry)
      this.order.push(score.id)
      this.total += 1
      this.layout()
      return
    }
    const sameOrder = entry.teamA.id === score.a
    const ga = sameOrder ? score.ga : score.gb
    const gb = sameOrder ? score.gb : score.ga
    if (entry.goalsA === ga && entry.goalsB === gb) return
    entry.goalsA = ga
    entry.goalsB = gb
    this.dirty.add(entry.id)
    this.scheduleFlush(false)
  }

  /** Remove observers and timers. */
  destroy(): void {
    this.rowObserver?.disconnect()
    this.pageObserver?.disconnect()
    if (this.flushTimer !== null) window.clearTimeout(this.flushTimer)
    this.flushTimer = null
    if (this.lockTimer !== null) window.clearInterval(this.lockTimer)
    this.lockTimer = null
  }

  // ---- build ----

  private build(): void {
    this.root.classList.add('also-live')
    this.root.classList.toggle('al-market', FEATURES.market)
    this.root.setAttribute('aria-label', 'Also live today')

    const head = div('al-head')
    const title = document.createElement('h3')
    title.className = 'al-title'
    title.textContent = FEATURES.market ? 'All matches' : 'Also live today'
    head.append(title, this.countEl)

    this.list.setAttribute('role', 'list')
    this.emptyEl.textContent = 'Real matches start when 2+ teams play today.'
    this.sentinel.textContent = ''

    this.toggleBtn.type = 'button'
    this.toggleBtn.className = 'al-toggle'
    this.toggleBtn.addEventListener('click', () => this.toggle())

    this.list.addEventListener('click', ev => {
      const row = (ev.target as HTMLElement).closest<HTMLElement>('.al-row')
      const id = row?.dataset.id
      if (!id) return
      const entry = this.entries.get(id)
      if (!entry) return
      if (entry.teamB === null) return
      this.select(id)
      this.opts.onOpen?.({
        id: entry.id,
        teamA: entry.teamA,
        teamB: entry.teamB,
        goalsA: entry.goalsA,
        goalsB: entry.goalsB,
      })
    })

    this.root.append(head, this.list, this.emptyEl, this.toggleBtn)

    if (typeof IntersectionObserver !== 'undefined') {
      this.rowObserver = new IntersectionObserver(
        records => {
          for (const rec of records) {
            const id = (rec.target as HTMLElement).dataset.id
            const entry = id ? this.entries.get(id) : undefined
            if (!entry) continue
            entry.visible = rec.isIntersecting
            if (entry.visible) {
              this.ensureCrests(entry)
              this.paint(entry, false)
            }
          }
        },
        {rootMargin: '40px'},
      )
      this.pageObserver = new IntersectionObserver(
        records => {
          if (records.some(r => r.isIntersecting)) void this.loadMore()
        },
        {root: this.list, rootMargin: '60px'},
      )
    }
    this.layout()
  }

  private makeEntry(row: LiveMatchRow): Entry {
    return {
      id: row.id,
      teamA: row.teamA,
      teamB: row.teamB,
      goalsA: row.goalsA,
      goalsB: row.goalsB,
      el: null,
      numA: null,
      numB: null,
      plus: null,
      market: row.market ?? null,
      oddsEl: null,
      visible: false,
      crests: false,
      shown: null,
    }
  }

  private upsert(row: LiveMatchRow): void {
    const existing = this.entries.get(row.id)
    if (!existing) {
      this.entries.set(row.id, this.makeEntry(row))
      return
    }
    existing.teamA = row.teamA
    existing.teamB = row.teamB
    existing.goalsA = row.goalsA
    existing.goalsB = row.goalsB
    existing.market = row.market ?? existing.market
    if (existing.visible) this.dirty.add(existing.id)
  }

  private createRow(entry: Entry): HTMLButtonElement {
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'al-row'
    row.dataset.id = entry.id
    row.setAttribute('role', 'listitem')

    const crestA = span('al-crest')
    const nameA = span('al-name is-a', entry.teamA.name)
    const score = span('al-score')
    const numA = span('al-num', '0')
    const dash = span('al-dash', '-')
    const numB = span('al-num', '0')
    score.append(numA, dash, numB)
    const nameB = span('al-name is-b', entry.teamB ? entry.teamB.name : 'Ghost')
    const crestB = span('al-crest')
    const plus = span('al-plus', '')
    plus.setAttribute('aria-hidden', 'true')
    row.append(crestA, nameA, score, nameB, crestB, plus)
    const oddsEl = span('al-odds')
    row.append(oddsEl)
    entry.oddsEl = oddsEl

    row.classList.toggle('is-mine', entry.id === this.mineId)
    row.classList.toggle('is-ghost', entry.teamB === null)
    // A Ghost match has no sheet: the row must not look or act tappable.
    if (entry.teamB === null) {
      row.disabled = true
      row.tabIndex = -1
      row.setAttribute('aria-disabled', 'true')
    }
    entry.el = row
    entry.numA = numA
    entry.numB = numB
    entry.plus = plus
    entry.crests = false
    entry.shown = null

    plus.addEventListener('animationend', () => {
      row.classList.remove('is-flash')
    })
    for (const num of [numA, numB]) {
      num.addEventListener('animationend', () =>
        num.classList.remove('is-bump'),
      )
    }
    this.rowObserver?.observe(row)
    return row
  }

  private rowFor(entry: Entry): HTMLButtonElement {
    return entry.el ?? this.createRow(entry)
  }

  private ensureCrests(entry: Entry): void {
    if (entry.crests || !entry.el) return
    entry.crests = true
    const slots = entry.el.querySelectorAll<HTMLElement>('.al-crest')
    const [slotA, slotB] = [slots[0], slots[1]]
    slotA?.replaceChildren(createTeamBadgeElement(entry.teamA, CREST_PX))
    if (slotB) {
      if (entry.teamB) {
        slotB.replaceChildren(createTeamBadgeElement(entry.teamB, CREST_PX))
      } else {
        slotB.textContent = '👻'
        slotB.classList.add('is-ghost')
      }
    }
  }

  /** Odds line: "62% 1.6x · D 25% 3.1x · 13% 5.2x · Locks in 2h 10m". */
  private paintMarket(entry: Entry): void {
    const el = entry.oddsEl
    if (!el) return
    const m = FEATURES.market ? entry.market : null
    if (!m) {
      el.textContent =
        entry.teamB === null ? 'Ghost match · no predictions' : ''
      return
    }
    const pools = m.pools as MarketPools
    const part = (o: MarketOutcome, tag = ''): string => {
      const x = decimalOdds(pools, o)
      return `${tag}${Math.round(impliedShare(pools, o) * 100)}% ${x > 0 ? `x${x.toFixed(1)}` : '—'}`
    }
    const left = m.lockAtMs - Date.now()
    const lock = left > 0 ? `Locks in ${formatCountdown(left)}` : 'Locked'
    el.textContent = `Rewards ${part(0)} · ${part(1, 'D ')} · ${part(2)} · ${lock}`
  }

  /** Live pools from the realtime channel. */
  applyMarket(update: MarketLiveUpdate): void {
    const entry = this.entries.get(update.matchId)
    if (!entry) return
    entry.market = {
      pools: update.pools,
      lockAtMs: entry.market?.lockAtMs ?? 0,
    }
    if (entry.visible) this.paintMarket(entry)
  }

  /** Writes goals into a row; animates only when a shown value changed. */
  private paint(entry: Entry, animate: boolean): void {
    this.paintMarket(entry)
    if (!entry.el || !entry.numA || !entry.numB) return
    const prev = entry.shown
    if (prev && prev.a === entry.goalsA && prev.b === entry.goalsB) return
    entry.numA.textContent = `${entry.goalsA}`
    entry.numB.textContent = `${entry.goalsB}`
    entry.shown = {a: entry.goalsA, b: entry.goalsB}
    entry.el.setAttribute(
      'aria-label',
      `${entry.teamA.name} ${entry.goalsA}, ${entry.teamB?.name ?? 'Ghost'} ${entry.goalsB}`,
    )
    if (!animate || !prev) return
    const gained =
      Math.max(0, entry.goalsA - prev.a) + Math.max(0, entry.goalsB - prev.b)
    if (gained <= 0) return
    if (entry.plus) entry.plus.textContent = `⚽ +${gained}`
    if (entry.goalsA !== prev.a) this.queueAnim(entry.numA, 'is-bump')
    if (entry.goalsB !== prev.b) this.queueAnim(entry.numB, 'is-bump')
    this.queueAnim(entry.el, 'is-flash')
  }

  /** Animations restart together in flush(): one layout read for the whole batch. */
  private queueAnim(el: HTMLElement, cls: string): void {
    el.classList.remove(cls)
    this.animQueue.push([el, cls])
  }

  private runAnimQueue(): void {
    if (this.animQueue.length === 0) return
    void this.list.offsetWidth
    for (const [el, cls] of this.animQueue) el.classList.add(cls)
    this.animQueue = []
  }

  // ---- layout ----

  /** Live badge counts other matches only, so an empty list shows no badge. */
  private liveCountText(): string {
    const n = this.total - (this.mineId ? 1 : 0)
    return this.loaded && n > 0 ? `${n} live` : ''
  }

  private others(): Entry[] {
    const out: Entry[] = []
    for (const id of this.order) {
      const e = this.entries.get(id)
      if (e && id !== this.mineId) out.push(e)
    }
    return out
  }

  private layout(): void {
    const others = this.others()
    const hasRows = others.length > 0
    const emptyShown = this.loaded && !hasRows
    this.emptyEl.classList.toggle('hidden', !emptyShown)
    this.list.classList.toggle('hidden', emptyShown)
    this.list.classList.toggle('is-expanded', this.expanded)
    this.root.classList.toggle('is-loading', !this.loaded && !this.failed)
    this.root.classList.toggle('is-failed', this.failed)
    this.emptyEl.textContent = this.failed
      ? 'Live matches are unavailable right now.'
      : 'Real matches start when 2+ teams play today.'
    if (this.failed) {
      this.emptyEl.classList.remove('hidden')
      this.list.classList.add('hidden')
    }
    this.countEl.textContent = this.liveCountText()

    if (!this.loaded) {
      this.renderSkeleton()
      this.toggleBtn.classList.add('hidden')
      return
    }

    const showToggle =
      hasRows &&
      this.total > Math.min(LIVE_MATCHES_COLLAPSED_ROWS, others.length)
    this.toggleBtn.classList.toggle('hidden', !showToggle)
    this.toggleBtn.textContent = this.expanded
      ? 'Collapse'
      : `See all matches (${this.total})`
    this.toggleBtn.setAttribute('aria-expanded', `${this.expanded}`)

    if (!hasRows) {
      this.list.replaceChildren()
      this.shownCollapsed = []
      return
    }
    if (this.expanded) this.layoutExpanded(others)
    else this.layoutCollapsed(others)
  }

  private renderSkeleton(): void {
    if (this.list.querySelector('.al-skel')) return
    const rows: HTMLElement[] = []
    for (let i = 0; i < LIVE_MATCHES_COLLAPSED_ROWS; i++) {
      const sk = div('al-row al-skel')
      rows.push(sk)
    }
    this.list.replaceChildren(...rows)
  }

  private layoutCollapsed(others: Entry[]): void {
    const ids = pickCollapsedIds(others, LIVE_MATCHES_COLLAPSED_ROWS)
    const same =
      ids.length === this.shownCollapsed.length &&
      ids.every((id, i) => id === this.shownCollapsed[i]) &&
      this.list.querySelector('.al-skel') === null
    if (same) return
    this.shownCollapsed = ids
    const els: HTMLElement[] = []
    for (const id of ids) {
      const e = this.entries.get(id)
      if (!e) continue
      const el = this.rowFor(e)
      el.classList.toggle('is-selected', id === this.selectedId)
      this.ensureCrests(e)
      this.paint(e, false)
      els.push(el)
    }
    this.pageObserver?.disconnect()
    this.list.replaceChildren(...els)
  }

  private layoutExpanded(others: Entry[]): void {
    const els: HTMLElement[] = []
    const mine = this.mineId ? this.entries.get(this.mineId) : undefined
    if (mine) {
      const el = this.rowFor(mine)
      el.classList.add('is-mine')
      el.classList.toggle('is-selected', mine.id === this.selectedId)
      this.ensureCrests(mine)
      this.paint(mine, false)
      els.push(el)
    }
    for (const e of others) {
      const el = this.rowFor(e)
      el.classList.toggle('is-selected', e.id === this.selectedId)
      this.paint(e, false)
      els.push(el)
    }
    this.sentinel.textContent = this.nextCursor !== null ? 'Loading…' : ''
    const top = this.list.scrollTop
    this.list.replaceChildren(...els, this.sentinel)
    this.list.scrollTop = top
    this.shownCollapsed = []
    if (this.nextCursor !== null && this.pageObserver) {
      this.pageObserver.disconnect()
      this.pageObserver.observe(this.sentinel)
    }
  }

  private toggle(): void {
    this.expanded = !this.expanded
    if (!this.expanded) this.list.scrollTop = 0
    this.shownCollapsed = []
    this.layout()
    this.root.classList.toggle('is-expanded', this.expanded)
  }

  private select(id: string): void {
    this.selectedId = id
    for (const e of this.entries.values()) {
      e.el?.classList.toggle('is-selected', e.id === id)
    }
  }

  private async loadMore(): Promise<void> {
    if (this.loading || this.nextCursor === null || !this.expanded) return
    this.loading = true
    try {
      const rsp = await this.opts.fetchPage(
        this.nextCursor,
        LIVE_MATCHES_PAGE_SIZE,
      )
      this.total = rsp.total
      for (const row of rsp.rows) {
        this.upsert(row)
        if (!this.order.includes(row.id)) this.order.push(row.id)
      }
      this.nextCursor = rsp.nextCursor
    } catch {
      // Keep what is loaded; the sentinel retries when scrolled again.
      this.pageObserver?.disconnect()
      if (this.pageObserver) {
        window.setTimeout(() => this.pageObserver?.observe(this.sentinel), 3000)
      }
    } finally {
      this.loading = false
    }
    this.appendLoaded()
  }

  /** Adds newly loaded rows before the sentinel without rebuilding the list. */
  private appendLoaded(): void {
    if (!this.expanded) return
    for (const id of this.order) {
      const e = this.entries.get(id)
      if (!e || id === this.mineId) continue
      if (e.el?.parentElement === this.list) continue
      const el = this.rowFor(e)
      this.paint(e, false)
      this.list.insertBefore(el, this.sentinel)
    }
    this.sentinel.textContent = this.nextCursor !== null ? 'Loading…' : ''
    this.countEl.textContent = this.liveCountText()
    if (this.nextCursor === null) this.pageObserver?.disconnect()
    else if (this.pageObserver) {
      this.pageObserver.unobserve(this.sentinel)
      this.pageObserver.observe(this.sentinel)
    }
  }

  // ---- batching ----

  private scheduleFlush(now: boolean): void {
    if (this.flushTimer !== null) return
    const wait = now
      ? 0
      : Math.max(0, LIVE_FLUSH_MS - (performance.now() - this.lastFlushMs))
    this.flushTimer = window.setTimeout(() => this.flush(), wait)
  }

  private flush(): void {
    this.flushTimer = null
    if (!this.active) return
    this.lastFlushMs = performance.now()
    const ids = [...this.dirty]
    this.dirty.clear()
    for (const id of ids) {
      const e = this.entries.get(id)
      if (e?.el && e.visible) this.paint(e, true)
    }
    this.runAnimQueue()
    this.countEl.textContent = this.liveCountText()
    if (!this.expanded) this.layoutCollapsed(this.others())
  }
}

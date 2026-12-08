import type {TeamConfig} from './api.ts'
import type {TwistId} from './twists.ts'

/** Emoji shown with each daily twist. */
export const TWIST_EMOJI: Readonly<Record<TwistId, string>> = {
  twin_keepers: '🧤',
  wind: '🌬',
  tiny_net: '🥅',
  turbo: '⚡',
  ghost_keeper: '👻',
  corners_only: '🎯',
  golden_ball: '🌟',
}

/** Response for `GET /api/tomorrow`. */
export type TomorrowRsp = {
  dayKey: string
  tomorrowDayKey: string
  twist: {id: TwistId; name: string; dayName: string; emoji: string}
  /**
   * Tomorrow's opponent is drawn at 00:00 UTC, so this is only a projection from
   * today's standings. Null when there is no projection (guest, or no team yet).
   */
  projected: {
    yourTeam: TeamConfig
    /** Null when the projection is a Ghost match. */
    opponent: TeamConfig | null
  } | null
  streak: {
    count: number
    /** The weekly freeze has not been used yet. */
    freezeLeft: boolean
  } | null
  revive: {
    held: number
    /** True when at least one revive is already saved. */
    ready: boolean
    /** Days of play until the next revive, or null when one is ready. */
    daysToNext: number | null
  } | null
  /** Filled by the prediction market (Phase 2). */
  prediction: {
    pickLabel: string
    stake: number
    payoutMultiple: number | null
  } | null
  /** The full card was already shown to this player today. */
  shownToday: boolean
  /** When tomorrow's match day starts (00:00 UTC), in epoch ms. */
  nextDayStartMs: number
  updatedAtMs: number
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Milliseconds until the next 00:00 UTC. Always > 0, exactly one day at midnight. */
export function msUntilNextUtcDay(nowMs: number): number {
  return MS_PER_DAY - (((nowMs % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY)
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`
}

/** `5h 12m 03s` for the live countdown on the card. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}h ${pad2(m)}m ${pad2(s)}s` : `${m}m ${pad2(s)}s`
}

/** `5h 12m` for the menu chip (minute precision, no timer of its own). */
export function formatChipCountdown(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return h > 0 ? `${h}h ${pad2(m)}m` : `${m}m`
}

/** Plain-words revive line for the card. */
export function reviveText(revive: NonNullable<TomorrowRsp['revive']>): string {
  if (revive.ready) return 'Revive ready'
  const d = revive.daysToNext ?? 0
  return `${d} ${d === 1 ? 'day' : 'days'} to your next Revive`
}

/** Plain-words streak line for the card. */
export function streakText(count: number): string {
  return count > 0
    ? `🔥 ${count} - play tomorrow to keep it`
    : 'Play tomorrow to start a streak'
}

/**
 * The full card shows at most once per UTC day, only at an exit point, never
 * mid-run, and never before the player's first run of the session.
 */
export function shouldShowTomorrowCard(input: {
  enabled: boolean
  hasData: boolean
  shownToday: boolean
  runsThisSession: number
  runInProgress: boolean
}): boolean {
  return (
    input.enabled &&
    input.hasData &&
    !input.shownToday &&
    input.runsThisSession >= 1 &&
    !input.runInProgress
  )
}

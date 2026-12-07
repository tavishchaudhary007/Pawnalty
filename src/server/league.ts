import {
  GHOST_MIN_TARGET,
  LEAGUE_SEASON_DAYS,
  type LeagueTeamRecord,
} from '../shared/api.ts'

const DAY_MS = 24 * 60 * 60 * 1000
// Season 1 anchor: Monday 2026-12-07 00:00:00 UTC.
const SEASON_1_MONDAY_MS = Date.UTC(2026, 11, 7)

export const GHOST_PREFIX = 'GHOST:'

export type LeagueCalendar = {
  dayKey: string
  yesterdayKey: string
  dayOfWeek: number
  season: number
  yesterdaySeason: number
  yesterdayDayOfWeek: number
  remainingFixtures: number
  secondsToFullTime: number
}

export type MatchmakingCandidate = {
  slug: string
  yesterdayGoals: number
  lifetimeGoals: number
  lastOpponent: string | null
}

export type SettledDayMatch = {
  dayKey: string
  home: string
  away: string
  homeGoals: number
  awayGoals: number
  isGhost: boolean
}

export function getUtcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

export function addUtcDays(dayKey: string, deltaDays: number): string {
  const startMs = Date.parse(`${dayKey}T00:00:00.000Z`)
  return getUtcDayKey(startMs + deltaDays * DAY_MS)
}

export function getUtcDayOfWeek(dayKey: string): number {
  const jsDay = new Date(`${dayKey}T00:00:00.000Z`).getUTCDay()
  return jsDay === 0 ? 7 : jsDay
}

export function getLeagueSeasonNumber(dayKey: string): number {
  const startMs = Date.parse(`${dayKey}T00:00:00.000Z`)
  const dow = getUtcDayOfWeek(dayKey)
  const mondayMs = startMs - (dow - 1) * DAY_MS
  return Math.max(
    1,
    Math.floor((mondayMs - SEASON_1_MONDAY_MS) / (7 * DAY_MS)) + 1,
  )
}

export function getLeagueCalendar(effectiveNowMs = Date.now()): LeagueCalendar {
  const dayKey = getUtcDayKey(effectiveNowMs)
  const yesterdayKey = addUtcDays(dayKey, -1)
  const dayOfWeek = getUtcDayOfWeek(dayKey)
  const yesterdayDayOfWeek = getUtcDayOfWeek(yesterdayKey)
  const season = getLeagueSeasonNumber(dayKey)
  const yesterdaySeason = getLeagueSeasonNumber(yesterdayKey)
  const dayEndMs = Date.parse(`${dayKey}T00:00:00.000Z`) + DAY_MS
  const secondsToFullTime = Math.max(
    0,
    Math.floor((dayEndMs - effectiveNowMs) / 1000),
  )
  return {
    dayKey,
    yesterdayKey,
    dayOfWeek,
    season,
    yesterdaySeason,
    yesterdayDayOfWeek,
    remainingFixtures: Math.max(0, LEAGUE_SEASON_DAYS - dayOfWeek),
    secondsToFullTime,
  }
}

export function encodeGhostOpponent(target: number): string {
  return `${GHOST_PREFIX}${Math.max(GHOST_MIN_TARGET, Math.round(target))}`
}

export function parseGhostTarget(raw: string | undefined): number | null {
  if (!raw?.startsWith(GHOST_PREFIX)) return null
  const val = Number(raw.slice(GHOST_PREFIX.length))
  if (!Number.isFinite(val)) return GHOST_MIN_TARGET
  return Math.max(GHOST_MIN_TARGET, Math.round(val))
}

export function createEmptyTeamRecord(): LeagueTeamRecord {
  return {p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0}
}

export function parseTeamRecord(
  raw: string | null | undefined,
): LeagueTeamRecord {
  if (!raw) return createEmptyTeamRecord()
  try {
    const parsed = JSON.parse(raw) as Partial<LeagueTeamRecord>
    return {
      p: Math.max(0, Number(parsed.p) || 0),
      w: Math.max(0, Number(parsed.w) || 0),
      d: Math.max(0, Number(parsed.d) || 0),
      l: Math.max(0, Number(parsed.l) || 0),
      gf: Math.max(0, Number(parsed.gf) || 0),
      ga: Math.max(0, Number(parsed.ga) || 0),
      pts: Math.max(0, Number(parsed.pts) || 0),
    }
  } catch {
    return createEmptyTeamRecord()
  }
}

/**
 * Ranks active teams and pairs neighbors (1v2, 3v4, ...), avoiding yesterday's
 * opponent when swapping with the next team down keeps the pairing close,
 * and assigning any odd team out to its Ghost target (min 10).
 */
export function buildDailyFixtures(
  candidates: readonly MatchmakingCandidate[],
): Record<string, string> {
  if (candidates.length === 0) return {}

  const anyYesterdayGoals = candidates.some(c => c.yesterdayGoals > 0)
  const metric = (c: MatchmakingCandidate): number =>
    anyYesterdayGoals ? c.yesterdayGoals : c.lifetimeGoals

  const ordered = [...candidates].sort((a, b) => {
    const diff = metric(b) - metric(a)
    if (diff !== 0) return diff
    if (b.lifetimeGoals !== a.lifetimeGoals) {
      return b.lifetimeGoals - a.lifetimeGoals
    }
    return a.slug.localeCompare(b.slug)
  })

  const fixtures: Record<string, string> = {}

  for (let i = 0; i + 1 < ordered.length; i += 2) {
    const teamA = ordered[i]
    let teamB = ordered[i + 1]
    const teamC = ordered[i + 2]
    if (!teamA || !teamB) continue

    if (teamA.lastOpponent === teamB.slug && teamC) {
      const scoreB = metric(teamB)
      const scoreC = metric(teamC)
      const gap = Math.abs(scoreB - scoreC)
      const tolerance = Math.max(20, Math.round(scoreB * 0.25))
      if (gap <= tolerance && teamA.lastOpponent !== teamC.slug) {
        ordered[i + 1] = teamC
        ordered[i + 2] = teamB
        teamB = teamC
      }
    }

    fixtures[teamA.slug] = teamB.slug
    fixtures[teamB.slug] = teamA.slug
  }

  if (ordered.length % 2 === 1) {
    const oddTeam = ordered[ordered.length - 1]
    if (oddTeam) {
      fixtures[oddTeam.slug] = encodeGhostOpponent(oddTeam.yesterdayGoals)
    }
  }

  return fixtures
}

function applyMatchOutcome(
  rec: LeagueTeamRecord,
  gf: number,
  ga: number,
): void {
  rec.p += 1
  rec.gf += gf
  rec.ga += ga
  if (gf > ga) {
    rec.w += 1
    rec.pts += 3
  } else if (gf === ga) {
    rec.d += 1
    rec.pts += 1
  } else {
    rec.l += 1
  }
}

/**
 * Settles a day's fixtures into cumulative season records and settled match summaries.
 * Win = 3 pts, Draw = 1 pt, Loss = 0 pts. Ghost matches count toward the team's table.
 */
export function settleDayFixtures(
  dayKey: string,
  fixtures: Readonly<Record<string, string>>,
  dayScores: ReadonlyMap<string, number>,
  existingRecords: ReadonlyMap<string, LeagueTeamRecord>,
): {
  updatedRecords: Map<string, LeagueTeamRecord>
  settledMatches: SettledDayMatch[]
} {
  const updatedRecords = new Map<string, LeagueTeamRecord>()
  for (const [slug, rec] of existingRecords) {
    updatedRecords.set(slug, {...rec})
  }
  const getOrCreate = (slug: string): LeagueTeamRecord => {
    let rec = updatedRecords.get(slug)
    if (!rec) {
      rec = createEmptyTeamRecord()
      updatedRecords.set(slug, rec)
    }
    return rec
  }

  const settledMatches: SettledDayMatch[] = []
  const handled = new Set<string>()
  const slugs = Object.keys(fixtures).sort()

  for (const slug of slugs) {
    if (handled.has(slug)) continue
    const opponent = fixtures[slug]
    if (!opponent) continue

    const ghostTarget = parseGhostTarget(opponent)
    if (ghostTarget !== null) {
      handled.add(slug)
      const gf = Math.max(0, dayScores.get(slug) ?? 0)
      applyMatchOutcome(getOrCreate(slug), gf, ghostTarget)
      settledMatches.push({
        dayKey,
        home: slug,
        away: opponent,
        homeGoals: gf,
        awayGoals: ghostTarget,
        isGhost: true,
      })
      continue
    }

    if (handled.has(opponent)) continue
    handled.add(slug)
    handled.add(opponent)

    const homeGoals = Math.max(0, dayScores.get(slug) ?? 0)
    const awayGoals = Math.max(0, dayScores.get(opponent) ?? 0)
    applyMatchOutcome(getOrCreate(slug), homeGoals, awayGoals)
    applyMatchOutcome(getOrCreate(opponent), awayGoals, homeGoals)
    settledMatches.push({
      dayKey,
      home: slug,
      away: opponent,
      homeGoals,
      awayGoals,
      isGhost: false,
    })
  }

  return {updatedRecords, settledMatches}
}

/** Sorts League standings by Points desc, Goal Difference desc, Goals For desc, then slug asc. */
export function sortLeagueStandings<
  T extends LeagueTeamRecord & {slug: string},
>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (b.pts !== a.pts) return b.pts - a.pts
    const gdA = a.gf - a.ga
    const gdB = b.gf - b.ga
    if (gdB !== gdA) return gdB - gdA
    if (b.gf !== a.gf) return b.gf - a.gf
    if (b.w !== a.w) return b.w - a.w
    return a.slug.localeCompare(b.slug)
  })
}

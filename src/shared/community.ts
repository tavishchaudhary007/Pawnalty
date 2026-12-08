import type {TwistId} from './twists.ts'

/** Minimal settled-match shape needed for rivalry lines. */
export type RivalryMatch = {
  home: string
  away: string
  homeGoals: number
  awayGoals: number
  isGhost?: boolean
}

/** 2-3 daily question templates per twist. `{team}` is the featured team (league leader). */
export const TWIST_QUESTIONS: Record<TwistId, readonly string[]> = {
  twin_keepers: [
    'Twin Keepers today. Middle or corners?',
    'Two keepers, one net. Where do you aim?',
    'Twin Keepers: wait for the gap or shoot first?',
  ],
  wind: [
    'Wind today. Aim into it or let it carry the ball?',
    'Which way is the gust blowing your shot?',
    'Wind day: near post or far post?',
  ],
  tiny_net: [
    'Tiny Net today. Corners or dead centre?',
    'The goal is 30% narrower. Do you slow down?',
    'Tiny Net: who still hits 4 goals?',
  ],
  turbo: [
    'Turbo today. How long can you survive the speed?',
    'Fast keeper. Shoot early or wait for him to tire?',
    'Turbo day: what is your best streak?',
  ],
  ghost_keeper: [
    'Ghost Keeper today. Shoot when he vanishes?',
    'Does the ghost blink, or do you?',
    'Ghost Keeper: trust your eyes or your timing?',
  ],
  corners_only: [
    'Corners Only today. Left or right top corner?',
    'Only the top corners count. Who has the nerve?',
    'Corners Only: do you ever miss on purpose to reset?',
  ],
  golden_ball: [
    'Golden Ball today. Who gets the 3-pointer?',
    'Every 3rd goal is worth 3. Can you reach 8?',
    'Golden Ball: do you save your best shot for the third?',
  ],
}

function dayHash(dayKey: string): number {
  let h = 0
  for (let i = 0; i < dayKey.length; i++) {
    h = (h * 31 + dayKey.charCodeAt(i)) >>> 0
  }
  return h
}

/**
 * Picks the day's question for a twist, deterministic by UTC dayKey.
 * With a featured team, every third day asks "Who stops r/X's run?" instead.
 */
export function pickDailyQuestion(
  twistId: TwistId,
  dayKey: string,
  featuredTeam?: string | null,
): string {
  const h = dayHash(dayKey)
  if (featuredTeam && h % 3 === 0) return `Who stops r/${featuredTeam}'s run?`
  const list = TWIST_QUESTIONS[twistId]
  return list[h % list.length] ?? list[0] ?? ''
}

/**
 * Rivalry lines for the 3 closest settled matches (smallest goal gap, ties by
 * higher total). Skips Ghost opponents and draws. No weekday in the text.
 */
export function buildRivalryLines(
  matches: readonly RivalryMatch[],
  limit = 3,
): string[] {
  return matches
    .filter(m => !m.isGhost && m.homeGoals !== m.awayGoals)
    .map(m => ({
      m,
      gap: Math.abs(m.homeGoals - m.awayGoals),
      total: m.homeGoals + m.awayGoals,
    }))
    .sort((a, b) => a.gap - b.gap || b.total - a.total)
    .slice(0, limit)
    .map(({m}) => {
      const homeWon = m.homeGoals > m.awayGoals
      const [w, l] = homeWon ? [m.home, m.away] : [m.away, m.home]
      const [wg, lg] = homeWon
        ? [m.homeGoals, m.awayGoals]
        : [m.awayGoals, m.homeGoals]
      return `r/${w} beat r/${l} ${wg}-${lg}. Rematch?`
    })
}

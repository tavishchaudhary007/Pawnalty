import type {TeamConfig} from './api.ts'

/**
 * Fan Points (FP) predictions. FP are play points: no purchase, no cash value,
 * not transferable. These rules are shared by the server (which enforces them) and the
 * client (which only displays them).
 */
export const FP_RULES = {
  /** New players start with this many FP. */
  startBalance: 100,
  /** +1 FP per real goal, up to this many FP per UTC day. */
  goalFp: 1,
  goalFpDailyCap: 50,
  /** First open of each UTC day. */
  dailyOpenBonus: 20,
  /**
   * Display-only seed in each outcome, used while the real pool is small. Seeds are
   * never rewarded and never stored.
   */
  seedPerOutcome: 100,
  /** Early rewards (with seeds) show while the real total is under this many FP. */
  earlyOddsBelow: 300,
  /** Max FP one user can put on one match. */
  maxStakePerMatch: 100,
  /** Quick "Back with" buttons; "Max" is the fourth. */
  stakeSteps: [10, 25, 50] as readonly number[],
  /** Picks lock at this hour (UTC) of the match day. */
  lockHourUtc: 12,
  /**
   * A team is the underdog when real FP on the other team's win is at least this share
   * of the two win outcomes (draws excluded), from enough FP and predictors.
   */
  underdogShare: 0.65,
  underdogMinFp: 100,
  underdogMinPredictors: 5,
  /** The daily recap lists this many correct predictors. */
  calledItTop: 10,
} as const

export const FP_DISCLAIMER =
  "Fan Points are free, earned by playing, can't be bought, and have no cash value."

/** 0 = team A wins, 1 = draw, 2 = team B wins. A is the first slug in the match id. */
export type MarketOutcome = 0 | 1 | 2
export const MARKET_OUTCOMES: readonly MarketOutcome[] = [0, 1, 2]

export type MarketPools = readonly [number, number, number]

export function isMarketOutcome(v: unknown): v is MarketOutcome {
  return v === 0 || v === 1 || v === 2
}

/** Outcome of a finished match: same goals is a draw. */
export function outcomeFromGoals(
  goalsA: number,
  goalsB: number,
): MarketOutcome {
  if (goalsA > goalsB) return 0
  if (goalsA < goalsB) return 2
  return 1
}

/** When picks lock for a match day (12:00 UTC). */
export function marketLockAtMs(dayKey: string): number {
  return Date.parse(
    `${dayKey}T${String(FP_RULES.lockHourUtc).padStart(2, '0')}:00:00Z`,
  )
}

/** Real FP staked on the match. */
export function realTotal(pools: MarketPools): number {
  return pools[0] + pools[1] + pools[2]
}

/** Early rewards: the real pool is still small, so display seeds are added. */
export function isEarlyOdds(pools: MarketPools): boolean {
  return realTotal(pools) < FP_RULES.earlyOddsBelow
}

/** Pools used for display only: with seeds while early, real FP after that. */
export function displayPools(pools: MarketPools): [number, number, number] {
  if (!isEarlyOdds(pools)) return [pools[0], pools[1], pools[2]]
  const s = FP_RULES.seedPerOutcome
  return [pools[0] + s, pools[1] + s, pools[2] + s]
}

/** Display share of one outcome (0..1). */
export function impliedShare(
  pools: MarketPools,
  outcome: MarketOutcome,
): number {
  const d = displayPools(pools)
  const total = d[0] + d[1] + d[2]
  return total > 0 ? d[outcome] / total : 0
}

/** Display reward multiplier: total / pool. 0 means nobody backs it yet. */
export function decimalOdds(
  pools: MarketPools,
  outcome: MarketOutcome,
): number {
  const d = displayPools(pools)
  return d[outcome] > 0 ? (d[0] + d[1] + d[2]) / d[outcome] : 0
}

/**
 * Settlement reward for one prediction on the winning outcome, from REAL pools only:
 * floor(amount x real total / real winning pool). The remainder is burned. When nobody
 * backed the winner, every amount is refunded.
 */
export function settlementPayout(
  stake: number,
  pools: MarketPools,
  winner: MarketOutcome,
): number {
  const win = pools[winner]
  if (win <= 0) return stake
  return Math.floor((stake * realTotal(pools)) / win)
}

/** True when the day's result refunds everyone (no real FP on the winner). */
export function isRefundResult(
  pools: MarketPools,
  winner: MarketOutcome,
): boolean {
  return pools[winner] <= 0
}

/** The player's reward if their outcome wins, at the current real pools. */
export function potentialPayout(
  stake: number,
  pools: MarketPools,
  outcome: MarketOutcome,
): number {
  return settlementPayout(stake, pools, outcome)
}

/** Which outcomes a player may back. On your own match: only your team to win. */
export function allowedOutcomes(
  ids: {a: string; b: string},
  mySlug: string | null,
): MarketOutcome[] {
  if (mySlug && mySlug === ids.a) return [0]
  if (mySlug && mySlug === ids.b) return [2]
  return [0, 1, 2]
}

export type UnderdogInfo = {
  /** 0 = team A is the underdog, 2 = team B. */
  side: 0 | 2
  /** Real share of the two win outcomes backing the other team (0..1). */
  shareAgainst: number
}

/**
 * Underdog: real FP only, draws excluded. The other team's win holds at least 65% of
 * (A win + B win), with at least 100 real FP on those two from at least 5 predictors.
 */
export function underdogFor(
  pools: MarketPools,
  predictors: readonly [number, number, number],
): UnderdogInfo | null {
  const wins = pools[0] + pools[2]
  if (wins < FP_RULES.underdogMinFp) return null
  if (predictors[0] + predictors[2] < FP_RULES.underdogMinPredictors)
    return null
  const shareA = pools[0] / wins
  const shareB = pools[2] / wins
  if (shareB >= FP_RULES.underdogShare) return {side: 0, shareAgainst: shareB}
  if (shareA >= FP_RULES.underdogShare) return {side: 2, shareAgainst: shareA}
  return null
}

/** Stable id for a match: `teamA|teamB` with the slugs sorted. */
export function parseMatchId(id: unknown): {a: string; b: string} | null {
  if (typeof id !== 'string') return null
  const parts = id.split('|')
  const [a, b] = parts
  if (parts.length !== 2 || !a || !b || b === 'ghost' || a >= b) return null
  if (!/^[a-z0-9_]{2,21}$/.test(a) || !/^[a-z0-9_]{2,21}$/.test(b)) return null
  return {a, b}
}

export type MarketOutcomeView = {
  outcome: MarketOutcome
  label: string
  /** Display share (0..1). Includes display seeds while rewards are early. */
  share: number
  /** Reward multiplier, for example 2.4. 0 means no reward yet. */
  odds: number
  /** Real players on this outcome (seeds are not players). */
  predictors: number
  /** Real FP on this outcome. */
  pool: number
}

/** Response for `GET /api/market/match` and `POST /api/market/stake`. */
export type MarketMatchRsp = {
  matchId: string
  dayKey: string
  teamA: TeamConfig
  teamB: TeamConfig
  lockAtMs: number
  locked: boolean
  settled: boolean
  /** Final result once settled. */
  result: MarketOutcome | null
  outcomes: [MarketOutcomeView, MarketOutcomeView, MarketOutcomeView]
  /** Early rewards: display seeds are still included (real total under 300 FP). */
  early: boolean
  /** Outcomes the viewer may back (own match: only own team to win). */
  allowed: MarketOutcome[]
  /** The viewer's team plays in this match. */
  ownMatch: boolean
  /** Real FP backed on this match. */
  totalStaked: number
  mine: {outcome: MarketOutcome; stake: number; potentialPayout: number} | null
  /** Null for logged-out viewers. */
  balance: number | null
  /** What the viewer can still add to this match. */
  maxMoreStake: number
  underdog: UnderdogInfo | null
  updatedAtMs: number
}

/** Response for `GET /api/market/mine`: the player's own match and their FP. */
export type MarketMineRsp = {
  /** FP won by settled predictions since the last call. Returned once. */
  unseenWin?: number
  balance: number | null
  match: MarketMatchRsp | null
}

export type MarketStakeReq = {
  matchId: string
  outcome: MarketOutcome
  amount: number
}

/** Realtime update for one market (throttled to one per 2 s per market). */
export type MarketLiveUpdate = {
  matchId: string
  dayKey: string
  pools: [number, number, number]
  predictors: [number, number, number]
}

/** Response for `GET /api/market/top`: this season's best predictors by net profit. */
export type TopPredictorsRsp = {
  season: number
  top: Array<{username: string; fp: number}>
}

/** One line of the "Called it" recap (`fp` is the profit on that match). */
export type CalledItEntry = {username: string; fp: number}
export type CalledItSummary = {total: number; top: CalledItEntry[]}

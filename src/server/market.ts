import {redis} from '@devvit/web/server'
import type {LiveMatchRow, MatchesTodayRsp, TeamConfig} from '../shared/api.ts'
import {FEATURES} from '../shared/features.ts'
import {
  allowedOutcomes,
  type CalledItSummary,
  decimalOdds,
  FP_RULES,
  impliedShare,
  isEarlyOdds,
  isMarketOutcome,
  isRefundResult,
  MARKET_OUTCOMES,
  type MarketLiveUpdate,
  type MarketMatchRsp,
  type MarketMineRsp,
  type MarketOutcome,
  type MarketOutcomeView,
  type MarketPools,
  marketLockAtMs,
  outcomeFromGoals,
  parseMatchId,
  potentialPayout,
  settlementPayout,
  underdogFor,
} from '../shared/market.ts'
import {
  dbGetEffectiveNowMs,
  dbGetUserPickedTeam,
  fixturesKey,
  matchKey,
  resolveTeamConfigs,
  USER_DATA_RETENTION_TTL_SEC,
} from './db.ts'
import {getLeagueCalendar, getUtcDayKey, parseGhostTarget} from './league.ts'

const MARKET_TTL_SEC = 14 * 24 * 60 * 60
const MAX_TX_ATTEMPTS = 3

export class MarketError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------
const walletKey = (userId: string) => `fp:user:${userId}`
const marketKey = (day: string, id: string) => `mkt:${day}:${id}`
const stakesKey = (day: string, id: string) => `mkt:${day}:${id}:stakes`
const paidKey = (day: string, id: string) => `mkt:${day}:${id}:paid`
const indexKey = (day: string) => `mkt:${day}:index`
const winnersKey = (day: string) => `mkt:${day}:winners`
/** Season net profit (payouts minus stakes), by username. */
const seasonKey = (season: number) => `fp:season:${season}`
/** Season correct picks, by username (first tiebreak). */
const seasonCorrectKey = (season: number) => `fp:season:${season}:correct`
/** Time of each username's first stake in the season (second tiebreak). */
const seasonFirstKey = (season: number) => `fp:season:${season}:first`
/** Matches where this user holds a stake that is not settled yet: matchId -> dayKey. */
const openKey = (userId: string) => `mkt:user:${userId}:open`

// ---------------------------------------------------------------------------
// Atomic writes: watch the keys, queue the writes, exec. A conflict retries up to 3
// times. Without a transaction client (tests, local preview) the same plan runs directly.
// ---------------------------------------------------------------------------
export type Ops = {
  hSet(key: string, values: Record<string, string>): Promise<unknown>
  hIncrBy(key: string, field: string, by: number): Promise<unknown>
  hDel(key: string, fields: string[]): Promise<unknown>
  hSetNX(key: string, field: string, value: string): Promise<unknown>
  zIncrBy(key: string, member: string, by: number): Promise<unknown>
  zAdd(key: string, member: string, score: number): Promise<unknown>
  expire(key: string, seconds: number): Promise<unknown>
}

let txEnabled = true
/** Tests and the local preview have no transaction client. */
export function setMarketTxEnabled(on: boolean): void {
  txEnabled = on
}

type TxLike = {
  multi(): Promise<void>
  exec(): Promise<unknown[]>
  hSet(key: string, values: Record<string, string>): Promise<unknown>
  hIncrBy(key: string, field: string, by: number): Promise<unknown>
  hDel(key: string, fields: string[]): Promise<unknown>
  hSetNX(key: string, field: string, value: string): Promise<unknown>
  zIncrBy(key: string, member: string, by: number): Promise<unknown>
  zAdd(
    key: string,
    ...members: Array<{member: string; score: number}>
  ): Promise<unknown>
  expire(key: string, seconds: number): Promise<unknown>
}

const directOps: Ops = {
  hSet: (k, v) => redis.hSet(k, v),
  hIncrBy: (k, f, n) => redis.hIncrBy(k, f, n),
  hDel: (k, f) => redis.hDel(k, f),
  hSetNX: (k, f, v) => redis.hSetNX(k, f, v),
  zIncrBy: (k, m, n) => redis.zIncrBy(k, m, n),
  zAdd: (k, m, s) => redis.zAdd(k, {member: m, score: s}),
  expire: (k, s) => redis.expire(k, s),
}

/**
 * `plan` reads current state and returns the writes to apply plus a result. It runs
 * again from scratch on a watch conflict.
 */
async function atomic<T>(
  keys: string[],
  plan: () => Promise<{write: (ops: Ops) => Promise<void>; result: T}>,
): Promise<T> {
  if (!txEnabled || typeof (redis as {watch?: unknown}).watch !== 'function') {
    const {write, result} = await plan()
    await write(directOps)
    return result
  }
  let lastError: unknown
  for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt++) {
    const txn = (await redis.watch(...keys)) as unknown as TxLike
    try {
      const {write, result} = await plan()
      await txn.multi()
      const queued: Ops = {
        hSet: (k, v) => txn.hSet(k, v),
        hIncrBy: (k, f, n) => txn.hIncrBy(k, f, n),
        hDel: (k, f) => txn.hDel(k, f),
        hSetNX: (k, f, v) => txn.hSetNX(k, f, v),
        zIncrBy: (k, m, n) => txn.zIncrBy(k, m, n),
        zAdd: (k, m, s) => txn.zAdd(k, {member: m, score: s}),
        expire: (k, s) => txn.expire(k, s),
      }
      await write(queued)
      const out = await txn.exec()
      // A watch conflict makes exec fail or return nothing; retry from fresh state.
      if (out === null || out === undefined) throw new Error('watch conflict')
      return result
    } catch (err) {
      if (err instanceof MarketError) throw err
      lastError = err
    }
  }
  throw new MarketError(
    409,
    `Busy right now, try again. (${lastError instanceof Error ? lastError.message : 'conflict'})`,
  )
}

// ---------------------------------------------------------------------------
// Fan Points wallet
// ---------------------------------------------------------------------------
type Wallet = {
  bal: number
  topupDay: string
  playDay: string
  goalDay: string
  goalFp: number
  /** FP won from predictions and not yet shown to the player. */
  won: number
}

function parseWallet(raw: Record<string, string>): Wallet | null {
  if (raw.bal === undefined) return null
  return {
    bal: Math.max(0, Math.floor(Number(raw.bal) || 0)),
    topupDay: raw.topupDay ?? '',
    playDay: raw.playDay ?? '',
    goalDay: raw.goalDay ?? '',
    goalFp: Math.max(0, Math.floor(Number(raw.goalFp) || 0)),
    won: Math.max(0, Math.floor(Number(raw.won) || 0)),
  }
}

function walletFields(w: Wallet): Record<string, string> {
  return {
    bal: `${w.bal}`,
    topupDay: w.topupDay,
    playDay: w.playDay,
    goalDay: w.goalDay,
    goalFp: `${w.goalFp}`,
    won: `${w.won}`,
  }
}

/**
 * New players get 100 FP (this includes the day-one grant). Every later UTC day the
 * first open adds +20 FP, once (`topupDay` marks the day it was given).
 */
function withDayStart(w: Wallet | null, today: string): Wallet {
  const wallet: Wallet = w ?? {
    bal: FP_RULES.startBalance,
    topupDay: today,
    playDay: '',
    goalDay: '',
    goalFp: 0,
    won: 0,
  }
  if (wallet.topupDay !== today) {
    wallet.topupDay = today
    wallet.bal += FP_RULES.dailyOpenBonus
  }
  return wallet
}

async function todayKey(baseNowMs: number): Promise<string> {
  return getUtcDayKey(await dbGetEffectiveNowMs(baseNowMs))
}

/** Applies a change to the wallet atomically and returns the new wallet. */
async function updateWallet(
  userId: string,
  baseNowMs: number,
  change: (w: Wallet, today: string) => void,
): Promise<Wallet> {
  const today = await todayKey(baseNowMs)
  const key = walletKey(userId)
  return atomic([key], async () => {
    const wallet = withDayStart(parseWallet(await redis.hGetAll(key)), today)
    change(wallet, today)
    return {
      result: wallet,
      write: async ops => {
        await ops.hSet(key, walletFields(wallet))
        await ops.expire(key, USER_DATA_RETENTION_TTL_SEC)
      },
    }
  })
}

/** Current balance. Creates the wallet (100 FP) and applies the day-start top-up. */
export async function fpGetBalance(
  userId: string,
  baseNowMs = Date.now(),
): Promise<number> {
  return (await updateWallet(userId, baseNowMs, () => {})).bal
}

/** +1 FP for a real goal, up to 50 FP per UTC day. Call once per counted goal. */
export async function fpCreditGoal(
  userId: string,
  baseNowMs = Date.now(),
): Promise<void> {
  await updateWallet(userId, baseNowMs, (w, today) => {
    if (w.goalDay !== today) {
      w.goalDay = today
      w.goalFp = 0
    }
    if (w.goalFp >= FP_RULES.goalFpDailyCap) return
    w.goalFp += FP_RULES.goalFp
    w.bal += FP_RULES.goalFp
  })
}

// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------
type MarketRaw = {
  pools: [number, number, number]
  counts: [number, number, number]
  settledAt: number | null
  result: MarketOutcome | null
}

function parseMarket(raw: Record<string, string>): MarketRaw {
  const n = (k: string) => Math.max(0, Math.floor(Number(raw[k]) || 0))
  const res = raw.result === undefined ? null : Number(raw.result)
  return {
    pools: [n('pool0'), n('pool1'), n('pool2')],
    counts: [n('n0'), n('n1'), n('n2')],
    settledAt: raw.settledAt ? Number(raw.settledAt) : null,
    result: isMarketOutcome(res) ? res : null,
  }
}

function parseStake(
  raw: string | undefined,
): {outcome: MarketOutcome; stake: number; username: string} | null {
  if (!raw) return null
  const [o, amt, ...rest] = raw.split('|')
  const outcome = Number(o)
  const stake = Math.floor(Number(amt) || 0)
  if (!isMarketOutcome(outcome) || stake <= 0) return null
  return {outcome, stake, username: rest.join('|')}
}

/** Only today's real (non-ghost) fixtures have a market. */
async function requireOpenFixture(
  dayKey: string,
  matchId: string,
): Promise<{a: string; b: string}> {
  const ids = parseMatchId(matchId)
  if (!ids) throw new MarketError(400, 'This match has no predictions.')
  const opp = await redis.hGet(fixturesKey(dayKey), ids.a)
  if (opp !== ids.b || parseGhostTarget(opp) !== null) {
    throw new MarketError(404, 'This match has no predictions today.')
  }
  return ids
}

function outcomeLabel(
  outcome: MarketOutcome,
  a: TeamConfig,
  b: TeamConfig,
): string {
  if (outcome === 0) return `${a.name} win`
  if (outcome === 2) return `${b.name} win`
  return 'Draw'
}

async function buildView(
  dayKey: string,
  matchId: string,
  ids: {a: string; b: string},
  userId: string | undefined,
  nowMs: number,
  balance: number | null,
  mySlug: string | null,
): Promise<MarketMatchRsp> {
  const [raw, myRaw, configs] = await Promise.all([
    redis.hGetAll(marketKey(dayKey, matchId)),
    userId
      ? redis.hGet(stakesKey(dayKey, matchId), userId)
      : Promise.resolve(undefined),
    resolveTeamConfigs([ids.a, ids.b]),
  ])
  const market = parseMarket(raw)
  const pools: MarketPools = market.pools
  const teamA = configs.get(ids.a)
  const teamB = configs.get(ids.b)
  if (!teamA || !teamB) throw new MarketError(404, 'Match not found.')

  const outcomes = MARKET_OUTCOMES.map(
    (o): MarketOutcomeView => ({
      outcome: o,
      label: outcomeLabel(o, teamA, teamB),
      share: impliedShare(pools, o),
      odds: decimalOdds(pools, o),
      predictors: market.counts[o],
      pool: market.pools[o],
    }),
  ) as MarketMatchRsp['outcomes']

  const mineRaw = parseStake(myRaw)
  const mine = mineRaw
    ? {
        outcome: mineRaw.outcome,
        stake: mineRaw.stake,
        potentialPayout: potentialPayout(mineRaw.stake, pools, mineRaw.outcome),
      }
    : null
  const lockAt = marketLockAtMs(dayKey)
  const locked = nowMs >= lockAt
  const staked = mine?.stake ?? 0
  return {
    matchId,
    dayKey,
    teamA,
    teamB,
    lockAtMs: lockAt,
    locked,
    settled: market.settledAt !== null,
    result: market.result,
    outcomes,
    early: isEarlyOdds(pools),
    allowed: allowedOutcomes(ids, mySlug),
    ownMatch: mySlug === ids.a || mySlug === ids.b,
    totalStaked: pools[0] + pools[1] + pools[2],
    mine,
    balance,
    maxMoreStake:
      locked || balance === null
        ? 0
        : Math.max(0, Math.min(balance, FP_RULES.maxStakePerMatch - staked)),
    underdog: underdogFor(pools, market.counts),
    updatedAtMs: Date.now(),
  }
}

/** Odds, shares, predictors and the viewer's own pick for one match. */
export async function getMatchMarket(
  matchId: string,
  userId: string | undefined,
  baseNowMs = Date.now(),
): Promise<MarketMatchRsp> {
  const nowMs = await dbGetEffectiveNowMs(baseNowMs)
  const dayKey = getUtcDayKey(nowMs)
  const ids = await requireOpenFixture(dayKey, matchId)
  const balance = userId ? await fpGetBalance(userId, baseNowMs) : null
  const mySlug = userId
    ? ((await dbGetUserPickedTeam(userId))?.slug ?? null)
    : null
  return buildView(dayKey, matchId, ids, userId, nowMs, balance, mySlug)
}

/** The player's own match (when it is a real match) and their balance. */
export async function getMineMarket(
  userId: string | undefined,
  teamSlug: string | null,
  baseNowMs = Date.now(),
): Promise<MarketMineRsp> {
  const balance = userId ? await fpGetBalance(userId, baseNowMs) : null
  const unseenWin = userId ? await takeUnseenWin(userId) : 0
  if (!teamSlug) return {balance, match: null, unseenWin}
  const nowMs = await dbGetEffectiveNowMs(baseNowMs)
  const dayKey = getUtcDayKey(nowMs)
  const opp = await redis.hGet(fixturesKey(dayKey), teamSlug)
  if (!opp || parseGhostTarget(opp) !== null) {
    return {balance, match: null, unseenWin}
  }
  const [a, b] = teamSlug < opp ? [teamSlug, opp] : [opp, teamSlug]
  const matchId = `${a}|${b}`
  return {
    balance,
    unseenWin,
    match: await buildView(
      dayKey,
      matchId,
      {a, b},
      userId,
      nowMs,
      balance,
      teamSlug,
    ),
  }
}

/** Returns FP won since last asked and zeroes it, atomically (shown once). */
async function takeUnseenWin(userId: string): Promise<number> {
  if (!FEATURES.rewardFx) return 0
  const key = walletKey(userId)
  return atomic([key], async () => {
    const wallet = parseWallet(await redis.hGetAll(key))
    if (!wallet || wallet.won <= 0) return {result: 0, write: async () => {}}
    const won = wallet.won
    wallet.won = 0
    return {
      result: won,
      write: async ops => {
        await ops.hSet(key, walletFields(wallet))
        await ops.expire(key, USER_DATA_RETENTION_TTL_SEC)
      },
    }
  })
}

/**
 * Places or adds to a pick. Validated on the server: balance, lock time, max stake and
 * one side per match. The wallet, the pools and the stake record change together.
 */
export async function placeStake(
  userId: string,
  username: string,
  matchId: string,
  outcome: unknown,
  amount: unknown,
  baseNowMs = Date.now(),
): Promise<MarketMatchRsp> {
  if (!isMarketOutcome(outcome))
    throw new MarketError(400, 'Pick A win, Draw or B win.')
  if (
    typeof amount !== 'number' ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount > FP_RULES.maxStakePerMatch
  ) {
    throw new MarketError(
      400,
      `Back with 1 to ${FP_RULES.maxStakePerMatch} FP.`,
    )
  }
  const nowMs = await dbGetEffectiveNowMs(baseNowMs)
  const dayKey = getUtcDayKey(nowMs)
  if (nowMs >= marketLockAtMs(dayKey)) {
    throw new MarketError(403, 'Predictions are locked for today.')
  }
  const ids = await requireOpenFixture(dayKey, matchId)
  // Own match: only your team to win. Draw and the other side reward holding back.
  const mySlug = (await dbGetUserPickedTeam(userId))?.slug ?? null
  if (!allowedOutcomes(ids, mySlug).includes(outcome)) {
    throw new MarketError(
      403,
      'On your own match you can only back your team to win.',
    )
  }
  const season = seasonForDay(dayKey)
  const wKey = walletKey(userId)
  const mKey = marketKey(dayKey, matchId)
  const sKey = stakesKey(dayKey, matchId)

  const balanceAfter = await atomic([wKey, mKey, sKey], async () => {
    const [walletRaw, marketRaw, stakeRaw] = await Promise.all([
      redis.hGetAll(wKey),
      redis.hGetAll(mKey),
      redis.hGet(sKey, userId),
    ])
    const wallet = withDayStart(parseWallet(walletRaw), dayKey)
    const market = parseMarket(marketRaw)
    const existing = parseStake(stakeRaw)
    if (existing && existing.outcome !== outcome) {
      throw new MarketError(
        409,
        'You can add to your pick, but not switch sides.',
      )
    }
    const already = existing?.stake ?? 0
    if (already + amount > FP_RULES.maxStakePerMatch) {
      throw new MarketError(
        400,
        `Max ${FP_RULES.maxStakePerMatch} FP per match (you have ${already} in).`,
      )
    }
    if (wallet.bal < amount) {
      throw new MarketError(400, 'Not enough Fan Points.')
    }
    wallet.bal -= amount
    const total = already + amount
    return {
      result: wallet.bal,
      write: async ops => {
        await ops.hSet(wKey, walletFields(wallet))
        await ops.expire(wKey, USER_DATA_RETENTION_TTL_SEC)
        await ops.hIncrBy(mKey, `pool${outcome}`, amount)
        if (!existing) await ops.hIncrBy(mKey, `n${outcome}`, 1)
        await ops.hSet(sKey, {[userId]: `${outcome}|${total}|${username}`})
        await ops.hSet(openKey(userId), {[matchId]: dayKey})
        await ops.expire(openKey(userId), MARKET_TTL_SEC)
        await ops.hSetNX(seasonFirstKey(season), username, `${nowMs}`)
        await ops.expire(seasonFirstKey(season), MARKET_TTL_SEC)
        await ops.zAdd(
          indexKey(dayKey),
          matchId,
          market.pools[0] + market.pools[1] + market.pools[2] + amount,
        )
        await ops.expire(mKey, MARKET_TTL_SEC)
        await ops.expire(sKey, MARKET_TTL_SEC)
        await ops.expire(indexKey(dayKey), MARKET_TTL_SEC)
      },
    }
  })
  return buildView(dayKey, matchId, ids, userId, nowMs, balanceAfter, mySlug)
}

/** Live odds payload for the realtime channel. */
export function toLiveUpdate(view: MarketMatchRsp): MarketLiveUpdate {
  return {
    matchId: view.matchId,
    dayKey: view.dayKey,
    pools: [
      view.outcomes[0].pool,
      view.outcomes[1].pool,
      view.outcomes[2].pool,
    ],
    predictors: [
      view.outcomes[0].predictors,
      view.outcomes[1].predictors,
      view.outcomes[2].predictors,
    ],
  }
}

/** True at most once per 2 s per market, so a burst of stakes is one broadcast. */
export async function allowMarketBroadcast(
  dayKey: string,
  matchId: string,
  nowMs = Date.now(),
): Promise<boolean> {
  const key = `mkt:bc:${dayKey}:${matchId}:${Math.floor(nowMs / 2000)}`
  const n = await redis.incrBy(key, 1)
  if (n === 1) await redis.expire(key, 5)
  return n === 1
}

// ---------------------------------------------------------------------------
// Settlement (called from the daily rollover; safe to run again)
// ---------------------------------------------------------------------------
export type SettleResult = {
  markets: number
  alreadySettled: number
  paid: number
  totalPaidFp: number
}

/**
 * Settles one staker exactly once: the paid flag, wallet, season profit and the open
 * list change together. `payout` is 0 for a loss, the stake for a refund. Returns
 * false when this staker was already handled.
 */
async function settleStaker(
  dayKey: string,
  matchId: string,
  userId: string,
  username: string,
  stake: number,
  payout: number,
  refund: boolean,
  season: number,
  baseNowMs: number,
): Promise<boolean> {
  const pKey = paidKey(dayKey, matchId)
  const wKey = walletKey(userId)
  const profit = payout - stake
  return atomic([pKey, wKey], async () => {
    const already = await redis.hGet(pKey, userId)
    if (already !== undefined && already !== null) {
      return {result: false, write: async () => {}}
    }
    const wallet = withDayStart(
      parseWallet(await redis.hGetAll(wKey)),
      await todayKey(baseNowMs),
    )
    wallet.bal += payout
    if (!refund && profit > 0) wallet.won += profit
    return {
      result: true,
      write: async ops => {
        await ops.hSet(pKey, {[userId]: `${payout}`})
        await ops.expire(pKey, MARKET_TTL_SEC)
        await ops.hDel(openKey(userId), [matchId])
        if (payout > 0) {
          await ops.hSet(wKey, walletFields(wallet))
          await ops.expire(wKey, USER_DATA_RETENTION_TTL_SEC)
        }
        if (refund) return
        // Season ranking is by net profit. Losers go below zero.
        await ops.zIncrBy(seasonKey(season), username, profit)
        await ops.expire(seasonKey(season), MARKET_TTL_SEC)
        if (profit > 0) {
          await ops.zIncrBy(seasonCorrectKey(season), username, 1)
          await ops.expire(seasonCorrectKey(season), MARKET_TTL_SEC)
          await ops.zIncrBy(winnersKey(dayKey), username, profit)
          await ops.expire(winnersKey(dayKey), MARKET_TTL_SEC)
        }
      },
    }
  })
}

/**
 * Settles every market of a finished day. Winners are paid once each (a paid flag per
 * user), and `settledAt` is written only after everyone was handled, so a rerun after a
 * crash finishes the rest and a rerun after success does nothing.
 */
export async function settleMarketsForDay(
  dayKey: string,
  season: number,
  baseNowMs = Date.now(),
): Promise<SettleResult> {
  const out: SettleResult = {
    markets: 0,
    alreadySettled: 0,
    paid: 0,
    totalPaidFp: 0,
  }
  const rows = await redis.zRange(indexKey(dayKey), 0, -1, {by: 'rank'})
  for (const row of rows) {
    const matchId = row.member
    const ids = parseMatchId(matchId)
    if (!ids) continue
    const mKey = marketKey(dayKey, matchId)
    const market = parseMarket(await redis.hGetAll(mKey))
    if (market.settledAt !== null) {
      out.alreadySettled += 1
      continue
    }
    out.markets += 1
    const [goalsA, goalsB] = await Promise.all([
      redis.zScore(matchKey(dayKey), ids.a),
      redis.zScore(matchKey(dayKey), ids.b),
    ])
    const result = outcomeFromGoals(
      Math.max(0, Math.round(goalsA ?? 0)),
      Math.max(0, Math.round(goalsB ?? 0)),
    )
    const stakes = await redis.hGetAll(stakesKey(dayKey, matchId))
    // Nobody backed the winner: every stake comes back.
    const refund = isRefundResult(market.pools, result)
    for (const [userId, rawStake] of Object.entries(stakes)) {
      const stake = parseStake(rawStake)
      if (!stake) continue
      const payout = refund
        ? stake.stake
        : stake.outcome === result
          ? settlementPayout(stake.stake, market.pools, result)
          : 0
      const handled = await settleStaker(
        dayKey,
        matchId,
        userId,
        stake.username,
        stake.stake,
        payout,
        refund,
        season,
        baseNowMs,
      )
      if (handled && payout > 0) {
        out.paid += 1
        out.totalPaidFp += payout
      }
    }
    // Everyone handled: now it is final. hSetNX keeps this idempotent.
    await redis.hSet(mKey, {result: `${result}`})
    await redis.hSetNX(mKey, 'settledAt', `${baseNowMs}`)
  }
  return out
}

/** "Called it": the top correct predictors of a day and how many there were. */
export async function getCalledIt(dayKey: string): Promise<CalledItSummary> {
  const [top, total] = await Promise.all([
    redis.zRange(winnersKey(dayKey), 0, FP_RULES.calledItTop - 1, {
      by: 'rank',
      reverse: true,
    }),
    redis.zCard(winnersKey(dayKey)),
  ])
  return {
    total,
    top: top.map(r => ({username: r.member, fp: Math.round(r.score)})),
  }
}

/** Adds each real match's pools and lock time so the list can show odds. */
export async function attachMarketSummaries(
  rsp: MatchesTodayRsp,
): Promise<MatchesTodayRsp> {
  const lockAtMs = marketLockAtMs(rsp.dayKey)
  const withMarket = async (row: LiveMatchRow): Promise<LiveMatchRow> => {
    if (!row.teamB) return row
    const market = parseMarket(
      await redis.hGetAll(marketKey(rsp.dayKey, row.id)),
    )
    return {...row, market: {pools: market.pools, lockAtMs}}
  }
  const [mine, rows] = await Promise.all([
    rsp.mine ? withMarket(rsp.mine) : Promise.resolve(null),
    Promise.all(rsp.rows.map(withMarket)),
  ])
  return {...rsp, mine, rows}
}

/**
 * Top predictors of a season by net profit (payouts minus stakes). Ties go to more
 * correct picks, then the earlier first stake. Only players in profit are listed.
 */
export async function getTopPredictors(
  season: number,
  limit = 5,
): Promise<Array<{username: string; fp: number}>> {
  const rows = await redis.zRange(seasonKey(season), 0, limit + 19, {
    by: 'rank',
    reverse: true,
  })
  const detailed = await Promise.all(
    rows
      .filter(r => r.score > 0)
      .map(async r => ({
        username: r.member,
        fp: Math.round(r.score),
        correct: (await redis.zScore(seasonCorrectKey(season), r.member)) ?? 0,
        first:
          Number(await redis.hGet(seasonFirstKey(season), r.member)) ||
          Number.MAX_SAFE_INTEGER,
      })),
  )
  detailed.sort(
    (a, b) => b.fp - a.fp || b.correct - a.correct || a.first - b.first,
  )
  return detailed.slice(0, limit).map(({username, fp}) => ({username, fp}))
}

/**
 * Blocks joining a team that plays a match where you hold an open stake. The stake
 * stays until it settles, so you cannot hold back goals from the other side.
 */
export async function assertCanJoinTeam(
  userId: string,
  slug: string,
  baseNowMs = Date.now(),
): Promise<void> {
  const open = await redis.hGetAll(openKey(userId))
  const entries = Object.entries(open)
  if (entries.length === 0) return
  const nowMs = await dbGetEffectiveNowMs(baseNowMs)
  const oldest = getUtcDayKey(nowMs - 2 * 24 * 60 * 60 * 1000)
  for (const [matchId, dayKey] of entries) {
    if (dayKey < oldest) continue
    const ids = parseMatchId(matchId)
    if (ids && (ids.a === slug || ids.b === slug)) {
      throw new MarketError(
        409,
        'You have an open prediction on that match. Switch teams after it settles.',
      )
    }
  }
}

/** Season number for a day key (used when settling). */
export function seasonForDay(dayKey: string): number {
  return getLeagueCalendar(Date.parse(`${dayKey}T12:00:00Z`)).season
}

import {redis} from '@devvit/web/server'
import type {JsonObject, T1, T3} from '@devvit/web/shared'
import {
  buildTeamVisuals,
  type ChallengeSummary,
  type CreatorShootoutStats,
  computeMinimumRunDurationMs,
  DAILY_TOP_PLAYERS_LIMIT,
  DEFAULT_TEAMS,
  type GoldenBootLeader,
  type HallOfFameEntry,
  LEAGUE_TABLE_LIMIT,
  type LeaderboardEntry,
  type LeaderboardRsp,
  type LeagueFixture,
  type LeagueSnapshot,
  type LeagueStandingRow,
  type LeagueTeamRecord,
  type LiveMatchRow,
  type LiveMatchScore,
  liveMatchId,
  liveMatchRankScore,
  MAX_STREAK_EXCLUSIVE,
  type MatchesTodayRsp,
  normalizeSubredditInput,
  type PickedTeam,
  type PlayerHonours,
  type PlayMode,
  PRESET_SUGGESTED_SUBREDDITS,
  SHOOTOUT_BROWSE_PAGE_SIZE,
  type ShootoutBrowseItem,
  type ShootoutBrowseRsp,
  type ShootoutBrowseSort,
  type ShootoutLeaderboardEntry,
  type ShootoutPostData,
  type ShootoutSummary,
  type StreakSummary,
  SUBREDDIT_CACHE_TTL_SEC,
  sanitizeSubredditIconUrl,
  TEAM_CHANGE_COOLDOWN_MS,
  type TeamConfig,
  type TeamLookupRsp,
  type TeamStanding,
  type TeamSuggestion,
  TOP_PLAYERS_LIMIT,
} from '../shared/api.ts'
import {
  CLASSIC_RULESET,
  computeShootoutDifficulty,
  encodeRulesetCode,
  hashRuleset,
  type RulesetV1,
  summarizeRuleset,
  validateAndClampRuleset,
} from '../shared/ruleset.ts'
import {
  msUntilNextUtcDay,
  type TomorrowRsp,
  TWIST_EMOJI,
} from '../shared/tomorrow.ts'
import {
  getPresetRulesetForTwist,
  getTwistById,
  getTwistForWeekday,
  STREAK_TUNING,
  TWIST_TUNING,
  type TwistConfig,
  type TwistId,
} from '../shared/twists.ts'
import {
  addUtcDays,
  advanceStreakState,
  buildDailyFixtures,
  encodeGhostOpponent,
  getLeagueCalendar,
  getUtcDayKey,
  getUtcDayOfWeek,
  parseGhostTarget,
  parseTeamRecord,
  type SettledDayMatch,
  type StoredStreakState,
  settleDayFixtures,
  sortLeagueStandings,
} from './league.ts'

function teamsConfigKey(t3: T3): string {
  return `post:${t3}:teams`
}

function postTitleKey(t3: T3): string {
  return `post:${t3}:title`
}

function teamTotalsKey(t3: T3): string {
  return `post:${t3}:team_totals`
}

function userTeamsKey(t3: T3): string {
  return `post:${t3}:user_teams`
}

function userTotalsKey(t3: T3): string {
  return `post:${t3}:user_totals`
}

function playerBestKey(t3: T3): string {
  return `post:${t3}:player_best`
}

function playerTotalGoalsKey(t3: T3): string {
  return `post:${t3}:player_total_goals`
}

function utcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

function dailyBestKey(t3: T3, dayKey = utcDayKey()): string {
  return `post:${t3}:daily_best:${dayKey}`
}

function dailyDatesKey(t3: T3): string {
  return `post:${t3}:daily_dates`
}

function pinnedCommentKey(t3: T3): string {
  return `post:${t3}:pinned_comment`
}

function runTokenKey(t3: T3, token: string): string {
  return `post:${t3}:run:${token}`
}

function runTokensIndexKey(t3: T3): string {
  return `post:${t3}:run_tokens`
}

function userActivityKey(t3: T3): string {
  return `post:${t3}:user_activity`
}

function postPruneAtKey(t3: T3): string {
  return `post:${t3}:prune_at`
}

function rateLimitKey(scope: string, userId: string, bucket: number): string {
  return `rl:${scope}:${userId}:${bucket}`
}

function userSubscribedKey(subredditName: string, userId: string): string {
  return `sub:${subredditName.toLowerCase()}:subscribed:${userId}`
}

const DAILY_BEST_TTL_SEC = 48 * 60 * 60
export const USER_DATA_RETENTION_TTL_SEC = 30 * 24 * 60 * 60
const USER_DATA_RETENTION_MS = USER_DATA_RETENTION_TTL_SEC * 1000
const PRUNE_INTERVAL_MS = 60 * 60 * 1000
const RUN_TOKEN_TTL_SEC = 60 * 60
const CONSUMED_RUN_TTL_SEC = 10 * 60
const RUN_TOKEN_FORMAT_RE = /^[a-zA-Z0-9_-]{8,128}$/
const HGET_BATCH_SIZE = 25
const HSCAN_BATCH_COUNT = 200
const MAX_HSCAN_PAGES = 5

const userPickLocks = new Map<string, Promise<unknown>>()

async function withUserPickLock<T>(
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = userPickLocks.get(userId) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  userPickLocks.set(userId, next)
  try {
    return await next
  } finally {
    if (userPickLocks.get(userId) === next) {
      userPickLocks.delete(userId)
    }
  }
}

/**
 * Fetches specific hash fields using parallel `hGet` calls instead of `hMGet`
 * (which may be allowlist-restricted in Devvit 0.15 installations).
 */
async function readHashFields(
  key: string,
  fields: readonly string[],
): Promise<Array<string | null>> {
  if (fields.length === 0) return []
  const out: Array<string | null> = new Array(fields.length).fill(null)
  for (let start = 0; start < fields.length; start += HGET_BATCH_SIZE) {
    const slice = fields.slice(start, start + HGET_BATCH_SIZE)
    const vals = await Promise.all(slice.map(field => redis.hGet(key, field)))
    for (let i = 0; i < vals.length; i++) {
      out[start + i] = vals[i] ?? null
    }
  }
  return out
}

async function pruneZeroMemberTeams(
  rows: readonly {member: string; score: number}[],
): Promise<void> {
  const staleSlugs = rows.filter(r => r.score <= 0).map(r => r.member)
  if (staleSlugs.length > 0) {
    await redis.zRem(TEAM_MEMBERS_KEY, staleSlugs).catch(() => 0)
  }
}

function userPickedTeamKey(userId: string): string {
  return `user:${userId}:team`
}

function subredditCacheKey(slug: string): string {
  return `sub:cache:${slug}`
}

const TEAM_MEMBERS_KEY = 'teams:members'
const TEAM_META_KEY = 'teams:meta'
const TEAM_MEMBER_ACTIVITY_KEY = 'teams:member_activity'
const TEAM_PRUNE_AT_KEY = 'teams:prune_at'
const TEAM_LIFETIME_GOALS_KEY = 'teams:lifetime_goals'
/** How many teams from all subreddits the overall standings read. */
const GLOBAL_TEAM_RANK_LIMIT = 30
/** Player stats that are identical in every post (Home reads these). */
const GLOBAL_PLAYER_BEST_KEY = 'global:player_best'
const GLOBAL_PLAYER_TOTAL_KEY = 'global:player_total_goals'

/** Records which posts' older post-scoped stats were already folded into the global ones. */
function globalMergedKey(username: string): string {
  return `global:merged:${username.toLowerCase()}`
}
const LEAGUE_ACTIVE_TEAMS_KEY = 'league:active_teams'
const HALL_OF_FAME_KEY = 'halloffame'
const LEAGUE_SETTLE_LOCKS_KEY = 'league:settle_locks'
const LEAGUE_FIXTURE_LOCKS_KEY = 'league:fixture_locks'
const LEAGUE_SEASON_SETTLED_KEY = 'league:season_settled'
const LEAGUE_SIM_OFFSET_KEY = 'league:sim_offset_days'
const LEAGUE_FAKE_DAY_KEY = 'league:fake_day_override'
const TWIST_OVERRIDE_DOW_KEY = 'twist:override_dow'
const LEAGUE_HOF_META_KEY = 'league:hof_meta'
const LEAGUE_RECAP_LOCKS_KEY = 'league:recap_locks'
const APP_PRIMARY_POST_KEY = 'app:primary_post_id'
const REALTIME_GLOBAL_LAST_MS_KEY = 'realtime:global_last_ms'
const GLOBAL_REALTIME_THROTTLE_MS = 2000
const SHORT_RETENTION_TTL_SEC = 14 * 24 * 60 * 60
const SHOOTOUT_DAILY_QUOTA_TTL_SEC = 48 * 60 * 60
const SHOOTOUT_TEST_VERIFY_TTL_SEC = 60 * 60
const MY_SHOOTOUTS_MAX = 20

function shootoutKey(id: string): string {
  return `shootout:${id}`
}

function postShootoutIdKey(t3: T3): string {
  return `post:${t3}:shootout_id`
}

function postShootoutLbKey(t3: T3): string {
  return `post:${t3}:shootout_lb`
}

function userShootoutCreatedDayKey(userId: string, dayKey: string): string {
  return `user:${userId}:shootout_created:${dayKey}`
}

function userShootoutVerifiedKey(userId: string): string {
  return `user:${userId}:shootout_verified`
}

function userMyShootoutsKey(userId: string): string {
  return `user:${userId}:my_shootouts`
}

const SHOOTOUT_INDEX_NEW_KEY = 'shootout:index:new'
const SHOOTOUT_INDEX_BRUTAL_KEY = 'shootout:index:brutal'
const SHOOTOUT_INDEX_MAX = 500
const SHOOTOUT_DAY_PLAYS_TTL_SEC = 14 * 24 * 60 * 60
const PROMOTED_TWIST_TTL_SEC = 72 * 60 * 60

function shootoutDayPlaysKey(dayKey: string): string {
  return `shootout:day:${dayKey}:plays`
}

function promotedTwistKey(dayKey: string): string {
  return `challenge:promoted_twist:${dayKey}`
}

function buildFallbackPostUrl(postId: string): string {
  const clean = postId.replace(/^t3_/, '')
  return `https://www.reddit.com/comments/${clean}/`
}

function hofMvpKey(season: number): string {
  return `league:hof_mvp:${season}`
}

function userStreakKey(userId: string): string {
  return `user:${userId}:streak`
}

function userFlairMetaKey(userId: string): string {
  return `user:${userId}:flair_meta`
}

function userPrefsKey(userId: string): string {
  return `user:${userId}:prefs`
}

export async function dbGetPlayInfoDismissed(
  userId?: string,
): Promise<boolean> {
  if (!userId) return false
  const key = userPrefsKey(userId)
  const raw = await redis.hGet(key, 'play_info_dismissed')
  if (raw !== '1') return false
  await redis.expire(key, USER_DATA_RETENTION_TTL_SEC)
  return true
}

export async function dbSetPlayInfoDismissed(userId: string): Promise<void> {
  const key = userPrefsKey(userId)
  await Promise.all([
    redis.hSet(key, {play_info_dismissed: '1'}),
    redis.expire(key, USER_DATA_RETENTION_TTL_SEC),
  ])
}

function seasonTeamScorersKey(season: number, slug: string): string {
  return `season:${season}:team:${slug}:scorers`
}

function seasonGoldenBootKey(season: number): string {
  return `season:${season}:golden_boot`
}

function seasonScorerTeamsKey(season: number): string {
  return `season:${season}:scorer_teams`
}

function globalDailyScorersKey(dayKey: string): string {
  return `global:daily_scorers:${dayKey}`
}

function challengeBestKey(dayKey: string): string {
  return `challenge:${dayKey}:best`
}

function challengeClearedKey(dayKey: string): string {
  return `challenge:${dayKey}:cleared`
}
const LEAGUE_ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export function fixturesKey(dayKey: string): string {
  return `fixtures:${dayKey}`
}

export function matchKey(dayKey: string): string {
  return `match:${dayKey}`
}

function leagueSeasonKey(season: number): string {
  return `league:${season}`
}

function resultsKey(dayKey: string): string {
  return `results:${dayKey}`
}

/** Stored settled matches for one UTC day. Empty before the day is settled. */
export async function dbGetSettledMatchesForDay(
  dayKey: string,
): Promise<SettledDayMatch[]> {
  const raw = await redis.hGetAll(resultsKey(dayKey))
  const out: SettledDayMatch[] = []
  for (const value of Object.values(raw)) {
    try {
      const match = JSON.parse(value) as SettledDayMatch
      if (match && typeof match.home === 'string') out.push(match)
    } catch {
      // Skip a malformed row; the rest of the recap still works.
    }
  }
  return out
}

type StoredTeamMeta = {
  name: string
  iconUrl: string | null
}

function parseTeamMeta(raw: string | null | undefined): StoredTeamMeta | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredTeamMeta>
    if (typeof parsed.name !== 'string' || !parsed.name) return null
    return {
      name: parsed.name,
      iconUrl: sanitizeSubredditIconUrl(parsed.iconUrl),
    }
  } catch {
    return null
  }
}

/** Fixed-window Redis rate limiter returning whether the request is within `maxPerWindow`. */
export async function dbCheckRateLimit(
  scope: string,
  userId: string,
  maxPerWindow: number,
  windowSec: number,
  nowMs = Date.now(),
): Promise<boolean> {
  const bucket = Math.floor(nowMs / (windowSec * 1000))
  const key = rateLimitKey(scope, userId, bucket)
  const count = await redis.incrBy(key, 1)
  if (count === 1) {
    await redis.expire(key, windowSec + 5)
  }
  return count <= maxPerWindow
}

/** Stores a newly issued single-use server run token in Redis. */
export async function dbIssueRunToken(
  t3: T3,
  userId: string,
  username: string,
  token: string,
  nowMs = Date.now(),
  opts?: {
    mode?: PlayMode
    twistId?: TwistId
    ruleset?: RulesetV1
    /** The shootout being played, when it is not the one tied to this post. */
    shootoutId?: string
  },
): Promise<{
  issuedAtMs: number
  expiresAtMs: number
  mode: PlayMode
  twistId?: TwistId
  ruleset?: RulesetV1
  revivesAvailable: number
}> {
  const mode: PlayMode =
    opts?.mode === 'league'
      ? 'league'
      : opts?.mode === 'challenge'
        ? 'challenge'
        : opts?.mode === 'shootout'
          ? 'shootout'
          : opts?.mode === 'shootout_test'
            ? 'shootout_test'
            : 'classic'
  const twistId = mode === 'challenge' ? opts?.twistId : undefined
  const ruleset = opts?.ruleset
  const key = runTokenKey(t3, token)
  const indexKey = runTokensIndexKey(t3)
  const skipRevives =
    mode === 'challenge' || mode === 'shootout' || mode === 'shootout_test'
  const [streakRaw] = await Promise.all([
    skipRevives
      ? Promise.resolve<Record<string, string>>({})
      : redis.hGetAll(userStreakKey(userId)),
    redis
      .hSet(key, {
        userId,
        username,
        postId: t3,
        mode,
        ...(twistId ? {twistId} : {}),
        ...(ruleset ? {rulesJson: JSON.stringify(ruleset)} : {}),
        ...(mode === 'shootout' && opts?.shootoutId
          ? {shootoutId: opts.shootoutId}
          : {}),
        revived: '0',
        issuedAtMs: `${nowMs}`,
      })
      .then(() => redis.expire(key, RUN_TOKEN_TTL_SEC)),
    redis
      .hSet(indexKey, {[token]: `${nowMs}`})
      .then(() => redis.expire(indexKey, RUN_TOKEN_TTL_SEC)),
  ])
  const revivesAvailable = skipRevives
    ? 0
    : Math.max(
        0,
        Math.min(
          STREAK_TUNING.maxRevivesHeld,
          Math.floor(Number(streakRaw.revives ?? 0) || 0),
        ),
      )
  return {
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + RUN_TOKEN_TTL_SEC * 1000,
    mode,
    ...(twistId ? {twistId} : {}),
    ...(ruleset ? {ruleset} : {}),
    revivesAvailable,
  }
}

export type ConsumeReviveResult =
  | {ok: true; revivesLeft: number}
  | {ok: false; status: 400 | 403 | 409; error: string}

/** Atomically consumes 1 saved revive token inside an active Classic or League run. */
export async function dbConsumeRevive(
  t3: T3,
  userId: string,
  token: string | undefined,
): Promise<ConsumeReviveResult> {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!RUN_TOKEN_FORMAT_RE.test(cleanToken)) {
    return {
      ok: false,
      status: 400,
      error: 'Missing or invalid run session token',
    }
  }
  const key = runTokenKey(t3, cleanToken)
  const [record, streakRaw] = await Promise.all([
    redis.hGetAll(key),
    redis.hGetAll(userStreakKey(userId)),
  ])
  if (!record.userId || !record.issuedAtMs || !record.postId) {
    return {ok: false, status: 400, error: 'Run session expired or invalid.'}
  }
  if (record.userId !== userId || record.postId !== t3) {
    return {
      ok: false,
      status: 403,
      error: 'Run session does not match this player or match post.',
    }
  }
  if (record.consumed === '1') {
    return {ok: false, status: 409, error: 'Run has already ended.'}
  }
  if (record.mode === 'challenge') {
    return {
      ok: false,
      status: 400,
      error: 'Revives are not allowed in Daily Twist runs.',
    }
  }
  const currentRevives = Math.max(
    0,
    Math.floor(Number(streakRaw.revives ?? 0) || 0),
  )
  if (currentRevives < 1) {
    return {ok: false, status: 400, error: 'No revives left.'}
  }
  const reviveLock = await redis.hSetNX(key, 'reviveLock', '1')
  if (reviveLock !== 1 || record.revived === '1') {
    return {ok: false, status: 409, error: 'Max 1 revive per run.'}
  }
  const revivesLeft = Math.max(0, currentRevives - 1)
  await Promise.all([
    redis.hSet(key, {revived: '1'}),
    redis.hSet(userStreakKey(userId), {revives: `${revivesLeft}`}),
    redis.expire(userStreakKey(userId), USER_DATA_RETENTION_TTL_SEC),
  ])
  return {ok: true, revivesLeft}
}

export type ConsumeRunTokenResult =
  | {
      ok: true
      mode: PlayMode
      twistId?: TwistId
      ruleset?: RulesetV1
      /** Goals already credited one by one while the run was in progress. */
      creditedGoals: number
      /** Set when a shootout was played in place from Browse. */
      shootoutId?: string
    }
  | {ok: false; status: 400 | 403 | 409; error: string}

/**
 * Verifies ownership, realistic shootout elapsed duration, and atomically consumes
 * a run token so duplicate or replayed score submissions are rejected.
 */
export async function dbConsumeRunToken(
  t3: T3,
  userId: string,
  token: string | undefined,
  streak: number,
  nowMs = Date.now(),
): Promise<ConsumeRunTokenResult> {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!RUN_TOKEN_FORMAT_RE.test(cleanToken)) {
    return {
      ok: false,
      status: 400,
      error: 'Missing or invalid run session token',
    }
  }

  const key = runTokenKey(t3, cleanToken)
  const record = await redis.hGetAll(key)
  if (!record.userId || !record.issuedAtMs || !record.postId) {
    return {
      ok: false,
      status: 400,
      error: 'Run session expired or invalid. Play again to save your score.',
    }
  }
  if (record.userId !== userId || record.postId !== t3) {
    return {
      ok: false,
      status: 403,
      error: 'Run session does not match this player or match post.',
    }
  }
  if (record.consumed === '1') {
    return {
      ok: false,
      status: 409,
      error: 'Score for this run has already been submitted.',
    }
  }

  let parsedRuleset: RulesetV1 | undefined
  if (record.rulesJson) {
    try {
      const check = validateAndClampRuleset(JSON.parse(record.rulesJson))
      if (check.ok) parsedRuleset = check.ruleset
    } catch {
      parsedRuleset = undefined
    }
  }

  const issuedAtMs = Number(record.issuedAtMs)
  const minDurationMs = computeMinimumRunDurationMs(streak, parsedRuleset)
  if (!Number.isFinite(issuedAtMs) || nowMs - issuedAtMs < minDurationMs) {
    return {
      ok: false,
      status: 400,
      error: 'Run completed too fast to verify. Please play again.',
    }
  }

  const claimed = await redis.hSetNX(key, 'consumed', '1')
  if (claimed !== 1) {
    return {
      ok: false,
      status: 409,
      error: 'Score for this run has already been submitted.',
    }
  }
  await redis.expire(key, CONSUMED_RUN_TTL_SEC)
  // Read after claiming `consumed` so late per-goal writes are never counted twice.
  const creditedGoals = Math.max(
    0,
    Math.floor(Number(await redis.hGet(key, 'credited')) || 0),
  )
  const mode: PlayMode =
    record.mode === 'league'
      ? 'league'
      : record.mode === 'challenge'
        ? 'challenge'
        : record.mode === 'shootout'
          ? 'shootout'
          : record.mode === 'shootout_test'
            ? 'shootout_test'
            : 'classic'
  const twist = getTwistById(record.twistId)
  return {
    ok: true,
    mode,
    creditedGoals,
    ...(mode === 'shootout' && record.shootoutId
      ? {shootoutId: record.shootoutId}
      : {}),
    ...(twist ? {twistId: twist.id} : {}),
    ...(parsedRuleset ? {ruleset: parsedRuleset} : {}),
  }
}

export type RecordGoalResult =
  | {
      ok: true
      counted: boolean
      teamTotal: number
      teamDayGoals: number
      dayKey: string
      match?: LiveMatchScore
    }
  | {ok: false; status: 400 | 403 | 409; error: string}

/**
 * Credits ONE goal the moment it is scored, so goals count for the team even if the
 * player leaves mid-run. Idempotent per run token and shot index (`hSetNX`), so retries
 * and double taps never count twice. Run-level stats still wait for the run to end.
 */
export async function dbRecordGoal(
  t3: T3,
  userId: string,
  username: string,
  teamId: string,
  token: string | undefined,
  shotIndex: unknown,
  nowMs = Date.now(),
): Promise<RecordGoalResult> {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!RUN_TOKEN_FORMAT_RE.test(cleanToken)) {
    return {
      ok: false,
      status: 400,
      error: 'Missing or invalid run session token',
    }
  }
  if (
    typeof shotIndex !== 'number' ||
    !Number.isInteger(shotIndex) ||
    shotIndex < 1 ||
    shotIndex >= MAX_STREAK_EXCLUSIVE
  ) {
    return {ok: false, status: 400, error: 'Invalid shot index'}
  }
  const key = runTokenKey(t3, cleanToken)
  const record = await redis.hGetAll(key)
  if (!record.userId || !record.issuedAtMs || !record.postId) {
    return {ok: false, status: 400, error: 'Run session expired or invalid.'}
  }
  if (record.userId !== userId || record.postId !== t3) {
    return {
      ok: false,
      status: 403,
      error: 'Run session does not match this player.',
    }
  }
  if (record.consumed === '1') {
    return {ok: false, status: 409, error: 'Run has already ended.'}
  }
  if (
    record.mode !== 'classic' &&
    record.mode !== 'league' &&
    record.mode !== 'challenge'
  ) {
    // Custom Shootout runs never count toward team totals.
    return {ok: true, counted: false, teamTotal: 0, teamDayGoals: 0, dayKey: ''}
  }
  const issuedAtMs = Number(record.issuedAtMs)
  const creditedSoFar = Math.max(0, Math.floor(Number(record.credited) || 0))
  if (
    !Number.isFinite(issuedAtMs) ||
    nowMs - issuedAtMs < computeMinimumRunDurationMs(creditedSoFar + 1)
  ) {
    return {ok: false, status: 400, error: 'Goal arrived too fast to verify.'}
  }

  const claimed = await redis.hSetNX(key, `goal:${shotIndex}`, '1')
  const effectiveNowMs = await dbGetEffectiveNowMs(nowMs)
  const calendar = getLeagueCalendar(effectiveNowMs)
  const dayKey = calendar.dayKey
  if (claimed !== 1) {
    const [teamTotalRaw, dayRaw] = await Promise.all([
      redis.hGet(teamTotalsKey(t3), teamId),
      redis.zScore(matchKey(dayKey), teamId),
    ])
    return {
      ok: true,
      counted: false,
      teamTotal: Math.max(0, Number(teamTotalRaw) || 0),
      teamDayGoals: Math.max(0, Math.round(dayRaw ?? 0)),
      dayKey,
    }
  }
  await redis.hIncrBy(key, 'credited', 1)
  if ((await redis.hGet(key, 'consumed')) === '1') {
    // The run finished in the same instant; its final score covers this goal.
    return {ok: true, counted: false, teamTotal: 0, teamDayGoals: 0, dayKey}
  }

  await dbMergeGlobalUserStats(t3, username)
  const dailyGlobalKey = globalDailyScorersKey(dayKey)
  const [teamPostTotal, userTotal, lifetimeTotal, , teamDayGoalsRaw] =
    await Promise.all([
      redis.hIncrBy(teamTotalsKey(t3), teamId, 1),
      redis.hIncrBy(userTotalsKey(t3), username, 1),
      redis.zIncrBy(TEAM_LIFETIME_GOALS_KEY, teamId, 1),
      redis.zAdd(LEAGUE_ACTIVE_TEAMS_KEY, {
        member: teamId,
        score: effectiveNowMs,
      }),
      redis.zIncrBy(matchKey(dayKey), teamId, 1),
      redis.zIncrBy(dailyGlobalKey, username, 1),
      redis.zIncrBy(GLOBAL_PLAYER_TOTAL_KEY, username, 1),
      redis.hSet(userTeamsKey(t3), {[username]: teamId}),
      redis.hSet(userActivityKey(t3), {[username]: `${nowMs}`}),
      redis.hSet(dailyDatesKey(t3), {[utcDayKey(nowMs)]: '1'}),
      redis.hSet(TEAM_MEMBER_ACTIVITY_KEY, {[userId]: `${teamId}|${nowMs}`}),
    ])
  const teamTotal = Math.max(teamPostTotal, Math.round(lifetimeTotal))
  const teamDayGoals = Math.max(0, Math.round(teamDayGoalsRaw))
  await Promise.all([
    redis.zAdd(playerTotalGoalsKey(t3), {member: username, score: userTotal}),
    redis.expire(dailyGlobalKey, SHORT_RETENTION_TTL_SEC),
    redis.expire(dailyDatesKey(t3), DAILY_BEST_TTL_SEC),
    ensureMidDayGhostFixture(dayKey, calendar.yesterdayKey, teamId),
  ])
  const match = await syncMatchRank(dayKey, teamId, teamDayGoals).catch(
    () => null,
  )
  return {
    ok: true,
    counted: true,
    teamTotal,
    teamDayGoals,
    dayKey,
    ...(match ? {match} : {}),
  }
}

/** Reads cached opt-in subreddit subscription status for a user (with 30-day retention). */
export async function dbGetUserSubscribedSubreddit(
  subredditName: string | undefined,
  userId: string | undefined,
): Promise<boolean> {
  if (!subredditName || !userId) return false
  const val = await redis.get(userSubscribedKey(subredditName, userId))
  return val === '1'
}

/** Records that a user manually subscribed to the current subreddit (30-day TTL). */
export async function dbSetUserSubscribedSubreddit(
  subredditName: string,
  userId: string,
): Promise<void> {
  const key = userSubscribedKey(subredditName, userId)
  await redis.set(key, '1')
  await redis.expire(key, USER_DATA_RETENTION_TTL_SEC)
}

/** Gets the single pinned score-sharing prompt comment ID for a post, if any. */
export async function dbGetPinnedCommentId(t3: T3): Promise<T1 | null> {
  const id = await redis.get(pinnedCommentKey(t3))
  const trimmed = id?.trim()
  return trimmed?.startsWith('t1_') ? (trimmed as T1) : null
}

/** Saves the single pinned score-sharing prompt comment ID for a post. */
export async function dbSetPinnedCommentId(
  t3: T3,
  commentId: string,
): Promise<void> {
  await redis.set(pinnedCommentKey(t3), commentId)
}

/** Clears the stored pinned comment ID for a post (e.g. after moderator deletion). */
export async function dbClearPinnedCommentId(t3: T3): Promise<void> {
  await redis.del(pinnedCommentKey(t3))
}

/** Handles Reddit comment deletion trigger by clearing stale pinned-comment references. */
export async function dbHandleCommentDeleted(
  t3: T3,
  commentId: string,
): Promise<void> {
  if (!commentId) return
  const existing = await dbGetPinnedCommentId(t3)
  if (existing && existing === commentId) {
    await dbClearPinnedCommentId(t3)
  }
}

/** Cleans up all post-scoped keys when a Reddit post is deleted. */
export async function dbDeletePostData(t3: T3): Promise<void> {
  const [recordedDates, recordedRunTokens, shootoutId] = await Promise.all([
    redis.hGetAll(dailyDatesKey(t3)),
    redis.hGetAll(runTokensIndexKey(t3)),
    redis.get(postShootoutIdKey(t3)),
  ])
  const dayKeys = new Set<string>([
    utcDayKey(),
    utcDayKey(Date.now() - 86_400_000),
    ...Object.keys(recordedDates),
  ])
  const runKeys = Object.keys(recordedRunTokens).map(tok =>
    runTokenKey(t3, tok),
  )
  const keysToDelete = [
    teamsConfigKey(t3),
    postTitleKey(t3),
    teamTotalsKey(t3),
    userTotalsKey(t3),
    userTeamsKey(t3),
    userActivityKey(t3),
    postPruneAtKey(t3),
    playerBestKey(t3),
    playerTotalGoalsKey(t3),
    pinnedCommentKey(t3),
    dailyDatesKey(t3),
    runTokensIndexKey(t3),
    postShootoutIdKey(t3),
    postShootoutLbKey(t3),
    ...(shootoutId ? [shootoutKey(shootoutId)] : []),
    ...runKeys,
    ...[...dayKeys].map(day => dailyBestKey(t3, day)),
  ]
  const cleanups: Promise<unknown>[] = [redis.del(...keysToDelete)]
  if (shootoutId) {
    cleanups.push(
      redis.zRem(SHOOTOUT_INDEX_NEW_KEY, [shootoutId]),
      redis.zRem(SHOOTOUT_INDEX_BRUTAL_KEY, [shootoutId]),
      ...[...dayKeys].map(day =>
        redis.zRem(shootoutDayPlaysKey(day), [shootoutId]),
      ),
    )
  }
  await Promise.all(cleanups)
}

/**
 * Purges inactive users (> 30 days since that specific user's last activity) from
 * shared post hashes/zsets and global team membership counts, independent of other
 * active users' traffic on the same post.
 */
export async function dbPruneExpiredUsers(
  t3?: T3,
  nowMs = Date.now(),
): Promise<{removedPostUsers: number; removedTeamMembers: number}> {
  let removedPostUsers = 0
  let removedTeamMembers = 0

  if (t3) {
    const expiredUsernames: string[] = []
    let cursor = 0
    for (let page = 0; page < MAX_HSCAN_PAGES; page++) {
      const res = await redis.hScan(
        userActivityKey(t3),
        cursor,
        undefined,
        HSCAN_BATCH_COUNT,
      )
      for (const entry of res.fieldValues) {
        const lastActiveMs = Number(entry.value)
        if (
          Number.isFinite(lastActiveMs) &&
          nowMs - lastActiveMs > USER_DATA_RETENTION_MS
        ) {
          expiredUsernames.push(entry.field)
        }
      }
      cursor = res.cursor
      if (cursor === 0) break
    }

    if (expiredUsernames.length > 0) {
      removedPostUsers = expiredUsernames.length
      await Promise.all([
        redis.hDel(userTeamsKey(t3), expiredUsernames),
        redis.hDel(userTotalsKey(t3), expiredUsernames),
        redis.zRem(playerBestKey(t3), expiredUsernames),
        redis.zRem(playerTotalGoalsKey(t3), expiredUsernames),
        redis.hDel(userActivityKey(t3), expiredUsernames),
        redis.zRem(dailyBestKey(t3, utcDayKey(nowMs)), expiredUsernames),
      ])
    }
  }

  const expiredUserIds: string[] = []
  const decrementsBySlug = new Map<string, number>()
  let teamCursor = 0
  for (let page = 0; page < MAX_HSCAN_PAGES; page++) {
    const res = await redis.hScan(
      TEAM_MEMBER_ACTIVITY_KEY,
      teamCursor,
      undefined,
      HSCAN_BATCH_COUNT,
    )
    for (const entry of res.fieldValues) {
      const sep = entry.value.lastIndexOf('|')
      if (sep <= 0) continue
      const slug = entry.value.slice(0, sep)
      const lastActiveMs = Number(entry.value.slice(sep + 1))
      if (
        Number.isFinite(lastActiveMs) &&
        nowMs - lastActiveMs > USER_DATA_RETENTION_MS
      ) {
        expiredUserIds.push(entry.field)
        decrementsBySlug.set(slug, (decrementsBySlug.get(slug) ?? 0) + 1)
      }
    }
    teamCursor = res.cursor
    if (teamCursor === 0) break
  }

  if (expiredUserIds.length > 0) {
    removedTeamMembers = expiredUserIds.length
    const tasks: Promise<unknown>[] = [
      redis.hDel(TEAM_MEMBER_ACTIVITY_KEY, expiredUserIds),
      redis.del(...expiredUserIds.map(id => userPickedTeamKey(id))),
    ]
    for (const [slug, dec] of decrementsBySlug) {
      tasks.push(
        redis.zIncrBy(TEAM_MEMBERS_KEY, slug, -dec).then(remaining => {
          if (remaining <= 0) {
            return redis.zRem(TEAM_MEMBERS_KEY, [slug])
          }
          return 0
        }),
      )
    }
    await Promise.all(tasks)
  }

  return {removedPostUsers, removedTeamMembers}
}

async function maybePrunePostUsers(t3: T3, nowMs = Date.now()): Promise<void> {
  const lastPrune = Number((await redis.get(postPruneAtKey(t3))) ?? '0')
  if (lastPrune > 0 && nowMs - lastPrune < PRUNE_INTERVAL_MS) return
  await redis.set(postPruneAtKey(t3), `${nowMs}`)
  await redis.expire(postPruneAtKey(t3), USER_DATA_RETENTION_TTL_SEC)
  await dbPruneExpiredUsers(t3, nowMs)
}

async function maybePruneGlobalTeamMembers(nowMs = Date.now()): Promise<void> {
  const lastPrune = Number((await redis.get(TEAM_PRUNE_AT_KEY)) ?? '0')
  if (lastPrune > 0 && nowMs - lastPrune < PRUNE_INTERVAL_MS) return
  await redis.set(TEAM_PRUNE_AT_KEY, `${nowMs}`)
  await dbPruneExpiredUsers(undefined, nowMs)
}

/** Saves post creator metadata (teams & title) in Redis. */
export async function dbSavePostMeta(
  t3: T3,
  teams: readonly TeamConfig[],
  postTitle: string,
): Promise<void> {
  await Promise.all([
    redis.set(teamsConfigKey(t3), JSON.stringify(teams)),
    redis.set(postTitleKey(t3), postTitle),
  ])
}

/** Resolves the post title configured by the creator, or a default title. */
export async function dbGetPostTitle(
  t3: T3,
  postData: JsonObject | undefined,
): Promise<string> {
  if (
    postData &&
    typeof postData.postTitle === 'string' &&
    postData.postTitle.trim()
  ) {
    return postData.postTitle.trim()
  }

  const stored = await redis.get(postTitleKey(t3))
  return stored?.trim() || 'Pawnalty'
}

export type CachedSubredditLookupRecord = TeamLookupRsp & {
  iconFallbackChecked?: boolean
}

/** Reads a cached subreddit lookup result from Redis (if still valid within 24h TTL). */
export async function dbGetCachedSubredditLookup(
  slug: string,
): Promise<CachedSubredditLookupRecord | null> {
  const raw = await redis.get(subredditCacheKey(slug))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as CachedSubredditLookupRecord
    if (parsed.valid) {
      return {
        ...parsed,
        team: {
          ...parsed.team,
          iconUrl: sanitizeSubredditIconUrl(parsed.team.iconUrl),
        },
      }
    }
    return parsed
  } catch {
    return null
  }
}

/** Caches a subreddit lookup result in Redis for 24 hours. */
export async function dbSetCachedSubredditLookup(
  slug: string,
  result: CachedSubredditLookupRecord,
): Promise<void> {
  const key = subredditCacheKey(slug)
  const stored: CachedSubredditLookupRecord = result.valid
    ? {
        ...result,
        team: {
          ...result.team,
          iconUrl: sanitizeSubredditIconUrl(result.team.iconUrl),
        },
      }
    : result
  const tasks: Promise<unknown>[] = [
    redis
      .set(key, JSON.stringify(stored))
      .then(() => redis.expire(key, SUBREDDIT_CACHE_TTL_SEC)),
  ]
  if (stored.valid) {
    const meta: StoredTeamMeta = {
      name: stored.team.name,
      iconUrl: await keepKnownIcon(slug, stored.team.iconUrl),
    }
    tasks.push(redis.hSet(TEAM_META_KEY, {[slug]: JSON.stringify(meta)}))
  }
  await Promise.all(tasks)
}

/** A newer record without an icon must not erase an icon that is already known. */
async function keepKnownIcon(
  slug: string,
  iconUrl: string | null,
): Promise<string | null> {
  if (iconUrl) return iconUrl
  const [raw] = await readHashFields(TEAM_META_KEY, [slug])
  return parseTeamMeta(raw)?.iconUrl ?? null
}

/** True once per 6 hours per team: the right to retry a missing icon lookup. */
export async function dbClaimIconRepair(slug: string): Promise<boolean> {
  const key = `teams:icon_repair:${slug}`
  if (await redis.get(key)) return false
  await redis.set(key, '1')
  await redis.expire(key, 6 * 60 * 60)
  return true
}

/** Backfills a resolved icon URL onto an existing user team record without altering cooldowns. */
export async function dbBackfillUserTeamIcon(
  userId: string,
  slug: string,
  iconUrl: string,
): Promise<void> {
  const cleanUrl = sanitizeSubredditIconUrl(iconUrl)
  if (!cleanUrl) return
  const existing = await dbGetUserPickedTeam(userId)
  if (!existing || existing.slug !== slug || existing.iconUrl) return
  const updated: PickedTeam = {...existing, iconUrl: cleanUrl}
  await redis.set(userPickedTeamKey(userId), JSON.stringify(updated))
  await redis.expire(userPickedTeamKey(userId), USER_DATA_RETENTION_TTL_SEC)
}

/** Reads a user's saved subreddit team keyed by Reddit user ID. */
export async function dbGetUserPickedTeam(
  userId: string,
): Promise<PickedTeam | null> {
  const raw = await redis.get(userPickedTeamKey(userId))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PickedTeam>
    if (
      typeof parsed.slug !== 'string' ||
      typeof parsed.name !== 'string' ||
      typeof parsed.chosenAtMs !== 'number'
    ) {
      return null
    }
    const visuals = buildTeamVisuals(
      parsed.slug,
      parsed.name,
      typeof parsed.iconUrl === 'string' ? parsed.iconUrl : null,
    )
    return {
      slug: parsed.slug,
      name: visuals.name,
      iconUrl: visuals.iconUrl ?? null,
      color: visuals.color,
      accent: visuals.accent,
      crestStyle: visuals.crestStyle,
      chosenAtMs: parsed.chosenAtMs,
    }
  } catch {
    return null
  }
}

/**
 * Saves or updates a user's subreddit team (keyed by userId), enforces the 24h
 * team-change cooldown, and updates team member counts in Redis.
 */
export async function dbSetUserPickedTeam(
  t3: T3,
  userId: string,
  username: string,
  teamData: Omit<PickedTeam, 'chosenAtMs'>,
  nowMs = Date.now(),
): Promise<
  | {ok: true; pickedTeam: PickedTeam; nextChangeAtMs: number}
  | {ok: false; nextChangeAtMs: number}
> {
  return withUserPickLock(userId, async () => {
    const existing = await dbGetUserPickedTeam(userId)

    if (existing && existing.slug !== teamData.slug) {
      const nextChangeAtMs = existing.chosenAtMs + TEAM_CHANGE_COOLDOWN_MS
      if (nowMs < nextChangeAtMs) {
        return {ok: false, nextChangeAtMs}
      }
    }

    const isSameTeam = existing !== null && existing.slug === teamData.slug
    const chosenAtMs = isSameTeam ? existing.chosenAtMs : nowMs
    const pickedTeam: PickedTeam = {
      ...teamData,
      chosenAtMs,
    }

    const meta: StoredTeamMeta = {
      name: pickedTeam.name,
      iconUrl: await keepKnownIcon(pickedTeam.slug, pickedTeam.iconUrl),
    }

    const effectiveNowMs = await dbGetEffectiveNowMs(nowMs)
    const tasks: Promise<unknown>[] = [
      redis
        .set(userPickedTeamKey(userId), JSON.stringify(pickedTeam))
        .then(() =>
          redis.expire(userPickedTeamKey(userId), USER_DATA_RETENTION_TTL_SEC),
        ),
      redis.hSet(TEAM_META_KEY, {[pickedTeam.slug]: JSON.stringify(meta)}),
      redis.hSet(userTeamsKey(t3), {[username]: pickedTeam.slug}),
      redis.hSet(userActivityKey(t3), {[username]: `${nowMs}`}),
      redis.hSet(TEAM_MEMBER_ACTIVITY_KEY, {
        [userId]: `${pickedTeam.slug}|${nowMs}`,
      }),
      redis.zAdd(LEAGUE_ACTIVE_TEAMS_KEY, {
        member: pickedTeam.slug,
        score: effectiveNowMs,
      }),
    ]

    if (existing && existing.slug !== teamData.slug) {
      const oldSlug = existing.slug
      tasks.push(
        redis.zIncrBy(TEAM_MEMBERS_KEY, oldSlug, -1).then(remaining => {
          if (remaining <= 0) {
            return redis.zRem(TEAM_MEMBERS_KEY, [oldSlug])
          }
          return 0
        }),
      )
    }

    if (!isSameTeam) {
      tasks.push(redis.zIncrBy(TEAM_MEMBERS_KEY, pickedTeam.slug, 1))
    }

    await Promise.all(tasks)

    return {
      ok: true,
      pickedTeam,
      nextChangeAtMs: chosenAtMs + TEAM_CHANGE_COOLDOWN_MS,
    }
  })
}

/** Returns popular player-picked teams (descending) merged with safe presets. */
export async function dbGetTeamSuggestions(): Promise<TeamSuggestion[]> {
  await maybePruneGlobalTeamMembers()
  const popularRows = await redis.zRange(TEAM_MEMBERS_KEY, 0, 29, {
    by: 'rank',
    reverse: true,
  })
  await pruneZeroMemberTeams(popularRows)

  const activePopular = popularRows.filter(row => row.score > 0)
  const seen = new Set<string>(activePopular.map(r => r.member))

  const presetItems: Array<{slug: string; defaultName: string}> = []
  for (const rawName of PRESET_SUGGESTED_SUBREDDITS) {
    const slug = normalizeSubredditInput(rawName)
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    presetItems.push({slug, defaultName: `r/${rawName}`})
  }

  const allSlugs = [
    ...activePopular.map(r => r.member),
    ...presetItems.map(p => p.slug),
  ]

  const metaRaw = await readHashFields(TEAM_META_KEY, allSlugs)

  const suggestions: TeamSuggestion[] = []
  let idx = 0

  for (const row of activePopular) {
    const meta = parseTeamMeta(metaRaw[idx])
    idx += 1
    const visuals = buildTeamVisuals(
      row.member,
      meta?.name,
      meta?.iconUrl ?? null,
    )
    suggestions.push({
      slug: row.member,
      name: visuals.name,
      iconUrl: visuals.iconUrl ?? null,
      color: visuals.color,
      accent: visuals.accent,
      crestStyle: visuals.crestStyle,
      members: Math.max(0, Math.round(row.score)),
      isPreset: false,
    })
  }

  for (const preset of presetItems) {
    const meta = parseTeamMeta(metaRaw[idx])
    idx += 1
    const visuals = buildTeamVisuals(
      preset.slug,
      meta?.name ?? preset.defaultName,
      meta?.iconUrl ?? null,
    )
    suggestions.push({
      slug: preset.slug,
      name: visuals.name,
      iconUrl: visuals.iconUrl ?? null,
      color: visuals.color,
      accent: visuals.accent,
      crestStyle: visuals.crestStyle,
      members: 0,
      isPreset: true,
    })
  }

  return suggestions
}

/** Matches a submitted team identifier against a valid subreddit slug. */
export async function dbResolveTeam(
  _t3: T3,
  rawTeam: string,
): Promise<TeamConfig | undefined> {
  const slug = normalizeSubredditInput(rawTeam)
  if (!slug) return undefined
  const rawMeta = await redis.hGet(TEAM_META_KEY, slug)
  const meta = parseTeamMeta(rawMeta)
  return buildTeamVisuals(slug, meta?.name, meta?.iconUrl ?? null)
}

export async function dbGetEffectiveNowMs(
  baseNowMs = Date.now(),
): Promise<number> {
  const [fakeDayRaw, offsetRaw] = await Promise.all([
    redis.get(LEAGUE_FAKE_DAY_KEY),
    redis.get(LEAGUE_SIM_OFFSET_KEY),
  ])
  if (fakeDayRaw && /^\d{4}-\d{2}-\d{2}$/.test(fakeDayRaw.trim())) {
    const startMs = Date.parse(`${fakeDayRaw.trim()}T00:00:00.000Z`)
    if (Number.isFinite(startMs)) {
      const timeOfDayMs = ((baseNowMs % 86_400_000) + 86_400_000) % 86_400_000
      return startMs + timeOfDayMs
    }
  }
  const offsetDays = Math.max(0, Math.floor(Number(offsetRaw) || 0))
  return baseNowMs + offsetDays * 86_400_000
}

/** Resolves today's Daily Twist, honoring any moderator weekday override. */
export async function dbGetEffectiveTwist(
  dayOfWeek: number,
): Promise<TwistConfig> {
  const overrideRaw = await redis.get(TWIST_OVERRIDE_DOW_KEY)
  const overrideDow = Number(overrideRaw)
  if (Number.isInteger(overrideDow) && overrideDow >= 1 && overrideDow <= 7) {
    return getTwistForWeekday(overrideDow)
  }
  return getTwistForWeekday(dayOfWeek)
}

/** Tracks the primary post ID so midnight scheduled posts/recaps always have a fallback target. */
export async function dbSetPrimaryPostId(t3: T3): Promise<void> {
  await redis.set(APP_PRIMARY_POST_KEY, t3)
}

export async function dbEnsurePrimaryPostId(t3: T3): Promise<void> {
  const existing = await redis.get(APP_PRIMARY_POST_KEY)
  if (!existing) {
    await redis.set(APP_PRIMARY_POST_KEY, t3)
  }
}

export async function dbGetPrimaryPostId(): Promise<T3 | null> {
  const id = (await redis.get(APP_PRIMARY_POST_KEY))?.trim()
  return id?.startsWith('t3_') ? (id as T3) : null
}

/** Enforces a 2-second throttle on global Realtime broadcasts across posts. */
export async function dbShouldBroadcastGlobalRealtime(
  nowMs = Date.now(),
): Promise<boolean> {
  const prevRaw = await redis.get(REALTIME_GLOBAL_LAST_MS_KEY)
  const prev = Number(prevRaw ?? '0')
  if (Number.isFinite(prev) && nowMs - prev < GLOBAL_REALTIME_THROTTLE_MS) {
    return false
  }
  await redis.set(REALTIME_GLOBAL_LAST_MS_KEY, `${nowMs}`)
  return true
}

/** Checks and records the 1x/UTC-day user flair update cap. */
export async function dbClaimDailyFlairUpdate(
  userId: string,
  nextText: string,
  baseNowMs = Date.now(),
): Promise<boolean> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const key = userFlairMetaKey(userId)
  const prev = await redis.hGetAll(key)
  if (prev.dayKey === cal.dayKey) {
    return false
  }
  await Promise.all([
    redis.hSet(key, {dayKey: cal.dayKey, text: nextText}),
    redis.expire(key, USER_DATA_RETENTION_TTL_SEC),
  ])
  return true
}

async function ensureMidDayGhostFixture(
  dayKey: string,
  yesterdayKey: string,
  teamId: string,
): Promise<void> {
  const existing = await redis.hGet(fixturesKey(dayKey), teamId)
  if (existing) return
  const yesterdayGoals =
    (await redis.zScore(matchKey(yesterdayKey), teamId)) ?? 0
  await redis.hSetNX(
    fixturesKey(dayKey),
    teamId,
    encodeGhostOpponent(yesterdayGoals),
  )
}

/**
 * Adds a completed shootout streak to the team total and user career total,
 * updates personal/daily leaderboards, and increments today's League match score
 * plus team lifetime goals inside the same Redis write batch.
 */
/**
 * Folds a post's older post-scoped player stats (best, total goals) into the global
 * ones exactly once per post, then returns the global values. Bests take the max;
 * goals are added once, guarded by a per-post "merged" flag, so nothing counts twice.
 * Must run before any new goal is written for that post.
 */
export async function dbMergeGlobalUserStats(
  t3: T3,
  username: string,
): Promise<{best: number; total: number}> {
  const mergedKey = globalMergedKey(username)
  const [gBest, gTotal, merged, postBest, postTotalRaw, postTotalZ] =
    await Promise.all([
      redis.zScore(GLOBAL_PLAYER_BEST_KEY, username),
      redis.zScore(GLOBAL_PLAYER_TOTAL_KEY, username),
      redis.hGet(mergedKey, t3),
      redis.zScore(playerBestKey(t3), username),
      redis.hGet(userTotalsKey(t3), username),
      redis.zScore(playerTotalGoalsKey(t3), username),
    ])
  let best = Math.max(0, Math.round(gBest ?? 0))
  let total = Math.max(0, Math.round(gTotal ?? 0))
  if (merged) return {best, total}

  const claimed = await redis.hSetNX(mergedKey, t3, '1')
  if (claimed !== 1) {
    // Another request is merging this post; read the settled values.
    const [b2, t2] = await Promise.all([
      redis.zScore(GLOBAL_PLAYER_BEST_KEY, username),
      redis.zScore(GLOBAL_PLAYER_TOTAL_KEY, username),
    ])
    return {
      best: Math.max(0, Math.round(b2 ?? 0)),
      total: Math.max(0, Math.round(t2 ?? 0)),
    }
  }
  await redis.expire(mergedKey, USER_DATA_RETENTION_TTL_SEC)
  const postBestN = Math.max(0, Math.round(postBest ?? 0))
  const postTotalN = Math.max(
    0,
    Math.round(Math.max(Number(postTotalRaw ?? 0) || 0, postTotalZ ?? 0)),
  )
  if (postBestN > best) {
    best = postBestN
    await redis.zAdd(GLOBAL_PLAYER_BEST_KEY, {member: username, score: best})
  }
  if (postTotalN > 0) {
    total = Math.round(
      await redis.zIncrBy(GLOBAL_PLAYER_TOTAL_KEY, username, postTotalN),
    )
  }
  return {best, total}
}

export type RecordScoreResult = {
  best: number
  userTotalGoals: number
  isNewBest: boolean
  teamTotal: number
  dayKey: string
  teamDayGoals: number
  challengePoints: number
  challengeClearedNow: boolean
  streakSummary?: StreakSummary
  unlockedRevive: boolean
  streakCelebrationDay: number | null
  isUserTeamMvp: boolean
  /** Live score of the scoring team's match today, when it has a fixture. */
  match?: LiveMatchScore
}

function matchRankKey(dayKey: string): string {
  return `mrank:${dayKey}`
}

function matchGoalsKey(dayKey: string): string {
  return `mgoals:${dayKey}`
}

/**
 * Keeps the sorted "Also live today" index in step with a team's new day goals.
 * One hGet, one zScore, then two writes; never scans.
 */
async function syncMatchRank(
  dayKey: string,
  teamId: string,
  teamDayGoals: number,
): Promise<LiveMatchScore | null> {
  const oppRaw = await redis.hGet(fixturesKey(dayKey), teamId)
  if (!oppRaw) return null
  const ghostTarget = parseGhostTarget(oppRaw)
  let b: string | null = null
  let gb: number
  if (ghostTarget !== null) {
    gb = ghostTarget
  } else {
    b = oppRaw
    gb = Math.max(0, Math.round((await redis.zScore(matchKey(dayKey), b)) ?? 0))
  }
  const id = liveMatchId(teamId, b)
  const rankKey = matchRankKey(dayKey)
  const goalsKey = matchGoalsKey(dayKey)
  // Store goals in sorted-slug order so either side can write the same field.
  const swap = b !== null && b < teamId
  const first = swap ? gb : teamDayGoals
  const second = swap ? teamDayGoals : gb
  await Promise.all([
    redis.zAdd(rankKey, {member: id, score: liveMatchRankScore(first, second)}),
    redis.hSet(goalsKey, {[id]: `${first}|${second}`}),
  ])
  await Promise.all([
    redis.expire(rankKey, SHORT_RETENTION_TTL_SEC),
    redis.expire(goalsKey, SHORT_RETENTION_TTL_SEC),
  ])
  return {id, a: teamId, b, ga: teamDayGoals, gb}
}

export async function dbRecordScore(
  t3: T3,
  username: string,
  teamId: string,
  streak: number,
  userId?: string,
  nowMs = Date.now(),
  opts?: {
    mode?: PlayMode
    twistId?: TwistId
    challengePoints?: number
    /** Goals already credited one by one during the run (`/api/goal`). */
    creditedGoals?: number
  },
): Promise<RecordScoreResult> {
  // Goals credited during the run are not added again; only the remainder is.
  const creditNow = Math.max(0, streak - Math.max(0, opts?.creditedGoals ?? 0))
  await dbMergeGlobalUserStats(t3, username)
  const effectiveNowMs = await dbGetEffectiveNowMs(nowMs)
  const calendar = getLeagueCalendar(effectiveNowMs)
  const dayKey = calendar.dayKey
  const todayKey = dailyBestKey(t3, utcDayKey(nowMs))
  const teamScorersKey = seasonTeamScorersKey(calendar.season, teamId)
  const bootKey = seasonGoldenBootKey(calendar.season)
  const scorerTeamsKey = seasonScorerTeamsKey(calendar.season)
  const dailyGlobalKey = globalDailyScorersKey(dayKey)

  const [
    teamTotal,
    userTotalGoals,
    prevBest,
    prevDailyBest,
    ,
    ,
    ,
    ,
    ,
    teamDayGoalsRaw,
    ,
    ,
    ,
    ,
    prevStreakRaw,
  ] = await Promise.all([
    redis.hIncrBy(teamTotalsKey(t3), teamId, creditNow),
    redis.hIncrBy(userTotalsKey(t3), username, creditNow),
    redis.zScore(playerBestKey(t3), username),
    redis.zScore(todayKey, username),
    redis.hSet(userTeamsKey(t3), {[username]: teamId}),
    redis.hSet(userActivityKey(t3), {[username]: `${nowMs}`}),
    redis.hSet(dailyDatesKey(t3), {[utcDayKey(nowMs)]: '1'}),
    redis.zIncrBy(TEAM_LIFETIME_GOALS_KEY, teamId, creditNow),
    redis.zAdd(LEAGUE_ACTIVE_TEAMS_KEY, {
      member: teamId,
      score: effectiveNowMs,
    }),
    redis.zIncrBy(matchKey(dayKey), teamId, creditNow),
    // Run-end stats: Golden Boot and MVP only count finished runs.
    redis.zIncrBy(teamScorersKey, username, streak),
    redis.zIncrBy(bootKey, username, streak),
    redis.hSet(scorerTeamsKey, {[username]: teamId}),
    redis.zIncrBy(dailyGlobalKey, username, creditNow),
    userId
      ? redis.hGetAll(userStreakKey(userId))
      : Promise.resolve<Record<string, string>>({}),
  ])
  const teamDayGoals = Math.max(0, Math.round(teamDayGoalsRaw))

  const isNewBest = prevBest === undefined || streak > prevBest
  const best = isNewBest ? streak : prevBest
  const isNewDailyBest = prevDailyBest === undefined || streak > prevDailyBest

  const zsetWrites: Promise<unknown>[] = [
    redis.zAdd(playerTotalGoalsKey(t3), {
      member: username,
      score: userTotalGoals,
    }),
    redis.expire(dailyDatesKey(t3), DAILY_BEST_TTL_SEC),
    redis.expire(teamScorersKey, USER_DATA_RETENTION_TTL_SEC),
    redis.expire(bootKey, USER_DATA_RETENTION_TTL_SEC),
    redis.expire(scorerTeamsKey, USER_DATA_RETENTION_TTL_SEC),
    redis.expire(dailyGlobalKey, SHORT_RETENTION_TTL_SEC),
    ensureMidDayGhostFixture(dayKey, calendar.yesterdayKey, teamId),
  ]
  if (userId) {
    zsetWrites.push(
      redis.expire(userPickedTeamKey(userId), USER_DATA_RETENTION_TTL_SEC),
      redis.hSet(TEAM_MEMBER_ACTIVITY_KEY, {[userId]: `${teamId}|${nowMs}`}),
    )
  }
  if (isNewBest) {
    zsetWrites.push(
      redis.zAdd(playerBestKey(t3), {member: username, score: streak}),
    )
  }
  zsetWrites.push(
    redis.zScore(GLOBAL_PLAYER_BEST_KEY, username).then(globalBest =>
      globalBest === undefined || streak > globalBest
        ? redis.zAdd(GLOBAL_PLAYER_BEST_KEY, {
            member: username,
            score: streak,
          })
        : undefined,
    ),
  )
  if (creditNow > 0) {
    zsetWrites.push(redis.zIncrBy(GLOBAL_PLAYER_TOTAL_KEY, username, creditNow))
  }
  if (isNewDailyBest) {
    zsetWrites.push(
      redis
        .zAdd(todayKey, {member: username, score: streak})
        .then(() => redis.expire(todayKey, DAILY_BEST_TTL_SEC)),
    )
  }

  let challengePoints = streak
  let challengeClearedNow = false
  if (opts?.mode === 'challenge' && userId) {
    const challengeSummary = await dbGetChallengeSummary(userId, nowMs)
    const activeTwist = challengeSummary.twist
    const twistId = opts.twistId ?? activeTwist.id
    if (challengeSummary.promotedFrom) {
      const maxPts = Math.max(streak, streak * 12 + 3)
      const supplied =
        typeof opts.challengePoints === 'number' &&
        Number.isInteger(opts.challengePoints)
          ? opts.challengePoints
          : streak
      challengePoints = Math.max(0, Math.min(maxPts, supplied))
    } else if (twistId === 'golden_ball') {
      const goldenCount = Math.floor(streak / TWIST_TUNING.goldenEveryNGoals)
      const maxGoldenPts =
        streak + goldenCount * (TWIST_TUNING.goldenGoalPoints - 1)
      const supplied =
        typeof opts.challengePoints === 'number' &&
        Number.isInteger(opts.challengePoints)
          ? opts.challengePoints
          : maxGoldenPts
      challengePoints = Math.max(streak, Math.min(maxGoldenPts, supplied))
    } else {
      challengePoints = streak
    }

    const bestKey = challengeBestKey(dayKey)
    const clearedKey = challengeClearedKey(dayKey)
    const [prevChalBest, alreadyCleared] = await Promise.all([
      redis.zScore(bestKey, userId),
      redis.hGet(clearedKey, userId),
    ])
    if (prevChalBest === undefined || challengePoints > prevChalBest) {
      zsetWrites.push(
        redis
          .zAdd(bestKey, {member: userId, score: challengePoints})
          .then(() => redis.expire(bestKey, USER_DATA_RETENTION_TTL_SEC)),
      )
    } else {
      zsetWrites.push(redis.expire(bestKey, USER_DATA_RETENTION_TTL_SEC))
    }
    if (challengePoints >= activeTwist.target && alreadyCleared !== '1') {
      challengeClearedNow = true
      zsetWrites.push(
        redis
          .hSet(clearedKey, {[userId]: '1'})
          .then(() => redis.expire(clearedKey, USER_DATA_RETENTION_TTL_SEC)),
      )
    } else if (alreadyCleared === '1') {
      zsetWrites.push(redis.expire(clearedKey, USER_DATA_RETENTION_TTL_SEC))
    }
  }

  let streakSummary: StreakSummary | undefined
  let unlockedRevive = false
  let streakCelebrationDay: number | null = null
  if (userId) {
    const applied = await applyStreakProgression(
      userId,
      dayKey,
      calendar.season,
      prevStreakRaw,
      zsetWrites,
    )
    streakSummary = applied.streakSummary
    unlockedRevive = applied.unlockedRevive
    streakCelebrationDay = applied.streakCelebrationDay
  }

  const [, mvpTop] = await Promise.all([
    Promise.all(zsetWrites),
    redis.zRange(teamScorersKey, 0, 0, {by: 'rank', reverse: true}),
  ])
  const isUserTeamMvp = mvpTop[0]?.member === username
  const [globalTotalRaw, globalBestRaw] = await Promise.all([
    redis.zScore(GLOBAL_PLAYER_TOTAL_KEY, username),
    redis.zScore(GLOBAL_PLAYER_BEST_KEY, username),
  ])
  const globalTotal = Math.max(userTotalGoals, Math.round(globalTotalRaw ?? 0))
  const globalBest = Math.max(best, Math.round(globalBestRaw ?? 0))
  // Runs after zsetWrites so a fixture created mid-day by ensureMidDayGhostFixture is visible.
  const match = await syncMatchRank(dayKey, teamId, teamDayGoals).catch(
    () => null,
  )

  return {
    best: globalBest,
    userTotalGoals: globalTotal,
    isNewBest,
    teamTotal,
    dayKey,
    teamDayGoals,
    challengePoints,
    challengeClearedNow,
    ...(streakSummary ? {streakSummary} : {}),
    unlockedRevive,
    streakCelebrationDay,
    isUserTeamMvp,
    ...(match ? {match} : {}),
  }
}

/**
 * Returns one page of today's matches sorted closest score first, then most goals,
 * plus the player's own match. Reads one sorted-set page and its goal hash fields.
 */
export async function dbGetMatchesToday(
  selectedTeamId: string | null,
  cursor: number,
  limit: number,
  baseNowMs = Date.now(),
): Promise<MatchesTodayRsp> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const dayKey = getUtcDayKey(effectiveNowMs)
  const rankKey = matchRankKey(dayKey)
  const start = Math.max(0, Math.floor(cursor))
  const size = Math.max(1, Math.min(50, Math.floor(limit)))

  const [pageRows, ranked, mineOppRaw] = await Promise.all([
    redis.zRange(rankKey, start, start + size - 1, {by: 'rank'}),
    redis.zCard(rankKey),
    selectedTeamId
      ? redis.hGet(fixturesKey(dayKey), selectedTeamId)
      : Promise.resolve(undefined),
  ])

  let mineId: string | null = null
  let mineB: string | null = null
  let mineGhost: number | null = null
  if (selectedTeamId && mineOppRaw) {
    mineGhost = parseGhostTarget(mineOppRaw)
    mineB = mineGhost === null ? mineOppRaw : null
    mineId = liveMatchId(selectedTeamId, mineB)
  }

  const ids = pageRows.map(r => r.member)
  const [goalsRaw, mineSelfScore, mineOppScore, mineRanked] = await Promise.all(
    [
      readHashFields(matchGoalsKey(dayKey), ids),
      mineId && selectedTeamId
        ? redis.zScore(matchKey(dayKey), selectedTeamId)
        : Promise.resolve(undefined),
      mineB
        ? redis.zScore(matchKey(dayKey), mineB)
        : Promise.resolve(undefined),
      mineId ? redis.zScore(rankKey, mineId) : Promise.resolve(undefined),
    ],
  )

  const slugs = new Set<string>()
  for (const id of ids) {
    const [x, y] = id.split('|')
    if (x) slugs.add(x)
    if (y && y !== 'ghost') slugs.add(y)
  }
  if (selectedTeamId && mineId) slugs.add(selectedTeamId)
  if (mineB) slugs.add(mineB)
  const configs = await resolveTeamConfigs([...slugs])
  const cfg = (slug: string): TeamConfig =>
    configs.get(slug) ?? buildTeamVisuals(slug, undefined, null)

  const rows: LiveMatchRow[] = []
  ids.forEach((id, idx) => {
    if (id === mineId) return
    const [x, y] = id.split('|')
    if (!x || !y) return
    const [g1, g2] = (goalsRaw[idx] ?? '0|0').split('|').map(Number)
    rows.push({
      id,
      teamA: cfg(x),
      teamB: y === 'ghost' ? null : cfg(y),
      goalsA: Math.max(0, g1 ?? 0),
      goalsB: Math.max(0, g2 ?? 0),
    })
  })

  let mine: LiveMatchRow | null = null
  if (selectedTeamId && mineId) {
    mine = {
      id: mineId,
      teamA: cfg(selectedTeamId),
      teamB: mineB ? cfg(mineB) : null,
      goalsA: Math.max(0, Math.round(mineSelfScore ?? 0)),
      goalsB: mineB
        ? Math.max(0, Math.round(mineOppScore ?? 0))
        : (mineGhost ?? 0),
    }
  }

  const consumed = start + pageRows.length
  return {
    dayKey,
    total: ranked + (mineId && mineRanked === undefined ? 1 : 0),
    mine,
    rows,
    nextCursor: consumed < ranked ? consumed : null,
    updatedAtMs: Date.now(),
  }
}

type SortedSliceResult = {
  rows: Array<{member: string; score: number}>
  userRank: number | null
  userScore: number | undefined
}

async function fetchSortedLeaderboardSlice(
  key: string,
  limit: number,
  username: string | undefined,
): Promise<SortedSliceResult> {
  const [rows, totalCount, ascRank, userScore] = await Promise.all([
    redis.zRange(key, 0, limit - 1, {by: 'rank', reverse: true}),
    redis.zCard(key),
    username ? redis.zRank(key, username) : Promise.resolve(undefined),
    username ? redis.zScore(key, username) : Promise.resolve(undefined),
  ])

  const userRank =
    totalCount > 0 && ascRank !== undefined ? totalCount - ascRank : null
  return {rows, userRank, userScore}
}

/**
 * Fetches team standings (only teams that actually exist in the game),
 * top 20 maximum-goals & total-goals leaderboards, today's top 10,
 * and current user summary.
 */
export async function dbGetLeaderboard(
  t3: T3,
  userId: string | undefined,
  username: string | undefined,
  _postData: JsonObject | undefined,
): Promise<LeaderboardRsp> {
  const nowMs = Date.now()
  await maybePrunePostUsers(t3, nowMs)
  const todayKey = dailyBestKey(t3, utcDayKey(nowMs))
  const [
    totals,
    topMemberRows,
    maxSlice,
    totalSliceInitial,
    dailySlice,
    pickedTeam,
    legacySelectedTeamId,
    userTotalStr,
    globalTopRows,
  ] = await Promise.all([
    redis.hGetAll(teamTotalsKey(t3)),
    redis.zRange(TEAM_MEMBERS_KEY, 0, 19, {by: 'rank', reverse: true}),
    fetchSortedLeaderboardSlice(playerBestKey(t3), TOP_PLAYERS_LIMIT, username),
    fetchSortedLeaderboardSlice(
      playerTotalGoalsKey(t3),
      TOP_PLAYERS_LIMIT,
      username,
    ),
    fetchSortedLeaderboardSlice(todayKey, DAILY_TOP_PLAYERS_LIMIT, username),
    userId ? dbGetUserPickedTeam(userId) : Promise.resolve(null),
    username
      ? redis.hGet(userTeamsKey(t3), username)
      : Promise.resolve(undefined),
    username
      ? redis.hGet(userTotalsKey(t3), username)
      : Promise.resolve(undefined),
    // Overall ranking spans every subreddit, not only this post's teams.
    redis.zRange(TEAM_LIFETIME_GOALS_KEY, 0, GLOBAL_TEAM_RANK_LIMIT - 1, {
      by: 'rank',
      reverse: true,
    }),
  ])

  // Backfill total-goals sorted set once if legacy user_totals hash exists.
  let totalSlice = totalSliceInitial
  if (totalSlice.rows.length === 0 && maxSlice.rows.length > 0) {
    const legacyTotals = await redis.hGetAll(userTotalsKey(t3))
    const membersToSeed = Object.entries(legacyTotals)
      .map(([member, val]) => ({member, score: Number(val) || 0}))
      .filter(item => item.score > 0)
    if (membersToSeed.length > 0) {
      await redis.zAdd(playerTotalGoalsKey(t3), ...membersToSeed)
      totalSlice = await fetchSortedLeaderboardSlice(
        playerTotalGoalsKey(t3),
        TOP_PLAYERS_LIMIT,
        username,
      )
    }
  }

  await pruneZeroMemberTeams(topMemberRows)

  const allPlayerNames = [
    ...new Set([
      ...maxSlice.rows.map(r => r.member),
      ...totalSlice.rows.map(r => r.member),
      ...dailySlice.rows.map(r => r.member),
    ]),
  ]
  // Anchor un-timestamped legacy player records once so existing progress is preserved
  // while still qualifying for 30-day inactivity expiration going forward.
  if (allPlayerNames.length > 0) {
    await Promise.all(
      allPlayerNames.map(name =>
        redis.hSetNX(userActivityKey(t3), name, `${nowMs}`),
      ),
    )
  }
  const teamValues = await readHashFields(userTeamsKey(t3), allPlayerNames)
  const teamByPlayerName = new Map<string, string | null>()
  allPlayerNames.forEach((name, idx) => {
    teamByPlayerName.set(name, teamValues[idx] ?? null)
  })

  const memberCountBySlug = new Map<string, number>()
  for (const row of topMemberRows) {
    if (row.score > 0) {
      memberCountBySlug.set(row.member, Math.round(row.score))
    }
  }

  // Only include teams that are actually in the game (scored, picked, or have members).
  const slugSet = new Set<string>()
  for (const slug of Object.keys(totals)) {
    slugSet.add(slug)
  }
  if (pickedTeam) {
    slugSet.add(pickedTeam.slug)
  }
  for (const row of topMemberRows) {
    if (row.score > 0) slugSet.add(row.member)
  }
  for (const row of globalTopRows) {
    if (row.score > 0) slugSet.add(row.member)
  }

  const allSlugs = [...slugSet]
  const [metaRaw, {starsBySlug, lifetimeBySlug}] = await Promise.all([
    readHashFields(TEAM_META_KEY, allSlugs),
    fetchTeamStarsAndLifetime(allSlugs),
  ])

  const teamStandings: TeamStanding[] = allSlugs.map((slug, idx) => {
    const meta = parseTeamMeta(metaRaw[idx])
    const presetDefault = DEFAULT_TEAMS.find(t => t.id === slug)
    const displayName =
      pickedTeam && pickedTeam.slug === slug
        ? pickedTeam.name
        : (meta?.name ?? presetDefault?.name)
    const iconUrl =
      pickedTeam && pickedTeam.slug === slug
        ? (pickedTeam.iconUrl ?? meta?.iconUrl ?? null)
        : (meta?.iconUrl ?? null)
    const visuals = buildTeamVisuals(slug, displayName, iconUrl)
    return {
      ...visuals,
      // Overall goals are all-time across every post; the post total is a floor for legacy data.
      goals: Math.max(
        Number(totals[slug] ?? 0) || 0,
        lifetimeBySlug.get(slug) ?? 0,
        0,
      ),
      members: memberCountBySlug.get(slug) ?? 0,
      stars: starsBySlug.get(slug) ?? 0,
      lifetimeGoals: lifetimeBySlug.get(slug) ?? 0,
    }
  })

  teamStandings.sort((a, b) => {
    if (b.goals !== a.goals) return b.goals - a.goals
    if ((b.members ?? 0) !== (a.members ?? 0)) {
      return (b.members ?? 0) - (a.members ?? 0)
    }
    return a.name.localeCompare(b.name)
  })

  const toEntries = (
    rows: readonly {member: string; score: number}[],
  ): LeaderboardEntry[] =>
    rows.map(row => ({
      username: row.member,
      best: row.score,
      teamId: teamByPlayerName.get(row.member) ?? null,
    }))

  const globalStats = username
    ? await dbMergeGlobalUserStats(t3, username)
    : null
  const selectedTeamId = pickedTeam?.slug ?? legacySelectedTeamId ?? null
  const nextChangeAtMs = pickedTeam
    ? pickedTeam.chosenAtMs + TEAM_CHANGE_COOLDOWN_MS
    : null

  return {
    teams: teamStandings,
    players: toEntries(maxSlice.rows),
    totalGoalsPlayers: toEntries(totalSlice.rows),
    dailyPlayers: toEntries(dailySlice.rows),
    user: {
      username: username ?? null,
      selectedTeamId,
      pickedTeam,
      nextChangeAtMs,
      // Home stats are the same in every post: global values, with this post's as a floor.
      best: Math.max(maxSlice.userScore ?? 0, globalStats?.best ?? 0),
      totalGoals: Math.max(
        0,
        Number(userTotalStr ?? 0) || 0,
        globalStats?.total ?? 0,
      ),
      rank: maxSlice.userRank,
      totalGoalsRank: totalSlice.userRank,
      dailyBest: dailySlice.userScore ?? 0,
      dailyRank: dailySlice.userRank,
    },
    updatedAtMs: Date.now(),
  }
}

async function fetchTeamStarsAndLifetime(slugs: readonly string[]): Promise<{
  starsBySlug: Map<string, number>
  lifetimeBySlug: Map<string, number>
}> {
  const unique = [...new Set(slugs.filter(Boolean))]
  const [hofRows, ...lifetimeScores] = await Promise.all([
    redis.zRange(HALL_OF_FAME_KEY, 0, -1, {by: 'rank', reverse: true}),
    ...unique.map(slug => redis.zScore(TEAM_LIFETIME_GOALS_KEY, slug)),
  ])
  const starsBySlug = new Map<string, number>()
  for (const r of hofRows) {
    if (r.score > 0) starsBySlug.set(r.member, Math.round(r.score))
  }
  const lifetimeBySlug = new Map<string, number>()
  for (let i = 0; i < unique.length; i++) {
    const slug = unique[i]
    const val = lifetimeScores[i]
    if (slug && typeof val === 'number' && val > 0) {
      lifetimeBySlug.set(slug, Math.round(val))
    }
  }
  return {starsBySlug, lifetimeBySlug}
}

export async function resolveTeamConfigs(
  slugs: readonly string[],
  pickedTeam?: PickedTeam | null,
): Promise<Map<string, TeamConfig>> {
  const uniqueSlugs = [...new Set(slugs.filter(Boolean))]
  const [metaRaw, {starsBySlug, lifetimeBySlug}] = await Promise.all([
    readHashFields(TEAM_META_KEY, uniqueSlugs),
    fetchTeamStarsAndLifetime(uniqueSlugs),
  ])
  const out = new Map<string, TeamConfig>()
  for (let i = 0; i < uniqueSlugs.length; i++) {
    const slug = uniqueSlugs[i]
    if (!slug) continue
    const meta = parseTeamMeta(metaRaw[i])
    const presetDefault = DEFAULT_TEAMS.find(t => t.id === slug)
    const displayName =
      pickedTeam && pickedTeam.slug === slug
        ? pickedTeam.name
        : (meta?.name ?? presetDefault?.name)
    const iconUrl =
      pickedTeam && pickedTeam.slug === slug
        ? (pickedTeam.iconUrl ?? meta?.iconUrl ?? null)
        : (meta?.iconUrl ?? null)
    const visuals = buildTeamVisuals(slug, displayName, iconUrl)
    out.set(slug, {
      ...visuals,
      stars: starsBySlug.get(slug) ?? 0,
      lifetimeGoals: lifetimeBySlug.get(slug) ?? 0,
    })
  }
  return out
}

async function settleSeasonChampion(season: number): Promise<{
  champion: string | null
  mvpUsername: string | null
  goldenBoot: {username: string; goals: number} | null
}> {
  const seasonClaim = await redis.hSetNX(
    LEAGUE_SEASON_SETTLED_KEY,
    `${season}`,
    'pending',
  )
  if (seasonClaim !== 1) {
    return {champion: null, mvpUsername: null, goldenBoot: null}
  }

  const [finalTableRaw, bootRows] = await Promise.all([
    redis.hGetAll(leagueSeasonKey(season)),
    redis.zRange(seasonGoldenBootKey(season), 0, 0, {
      by: 'rank',
      reverse: true,
    }),
  ])
  const ranked = sortLeagueStandings(
    Object.entries(finalTableRaw).map(([slug, raw]) => ({
      slug,
      ...parseTeamRecord(raw),
    })),
  )
  const champion = ranked[0]?.slug ?? null
  const goldenBootRow = bootRows[0]
  const goldenBoot =
    goldenBootRow && goldenBootRow.score > 0
      ? {
          username: goldenBootRow.member,
          goals: Math.round(goldenBootRow.score),
        }
      : null

  if (!champion) {
    await redis.hSet(LEAGUE_SEASON_SETTLED_KEY, {[`${season}`]: ''})
    return {champion: null, mvpUsername: null, goldenBoot}
  }

  const mvpRows = await redis.zRange(
    seasonTeamScorersKey(season, champion),
    0,
    0,
    {
      by: 'rank',
      reverse: true,
    },
  )
  const mvpUsername = mvpRows[0]?.score ? mvpRows[0].member : null

  const writes: Promise<unknown>[] = [
    redis.zIncrBy(HALL_OF_FAME_KEY, champion, 1),
    redis.hSet(LEAGUE_SEASON_SETTLED_KEY, {[`${season}`]: champion}),
    redis.hSet(LEAGUE_HOF_META_KEY, {[champion]: `${season}`}),
  ]
  if (mvpUsername) {
    writes.push(
      redis
        .set(hofMvpKey(season), JSON.stringify({mvpUsername, champion, season}))
        .then(() =>
          redis.expire(hofMvpKey(season), USER_DATA_RETENTION_TTL_SEC),
        ),
    )
  }
  await Promise.all(writes)
  return {champion, mvpUsername, goldenBoot}
}

async function settleDayIdempotently(
  dayKey: string,
  season: number,
  dayOfWeek: number,
): Promise<{
  settledCount: number
  settledMatches: SettledDayMatch[]
  seasonChampion: string | null
  championMvp: string | null
  goldenBoot: {username: string; goals: number} | null
}> {
  const [fixtures, locked] = await Promise.all([
    redis.hGetAll(fixturesKey(dayKey)),
    redis.hSetNX(LEAGUE_SETTLE_LOCKS_KEY, dayKey, '1'),
  ])
  if (locked !== 1) {
    return {
      settledCount: 0,
      settledMatches: [],
      seasonChampion: null,
      championMvp: null,
      goldenBoot: null,
    }
  }

  const fixtureEntries = Object.keys(fixtures)
  let settledCount = 0
  let settledMatches: SettledDayMatch[] = []
  let seasonChampion: string | null = null
  let championMvp: string | null = null
  let goldenBoot: {username: string; goals: number} | null = null
  const tableKey = leagueSeasonKey(season)

  if (fixtureEntries.length > 0) {
    const [dayScoreRows, existingTableRaw] = await Promise.all([
      redis.zRange(matchKey(dayKey), 0, -1, {by: 'rank'}),
      redis.hGetAll(tableKey),
    ])

    const dayScores = new Map<string, number>(
      dayScoreRows.map(r => [r.member, Math.max(0, Math.round(r.score))]),
    )
    const existingRecords = new Map<string, LeagueTeamRecord>(
      Object.entries(existingTableRaw).map(([slug, raw]) => [
        slug,
        parseTeamRecord(raw),
      ]),
    )

    const settled = settleDayFixtures(
      dayKey,
      fixtures,
      dayScores,
      existingRecords,
    )
    settledMatches = settled.settledMatches
    settledCount = settledMatches.length

    const tableHashWrite: Record<string, string> = {}
    for (const [slug, rec] of settled.updatedRecords) {
      tableHashWrite[slug] = JSON.stringify(rec)
    }

    const resultHashWrite: Record<string, string> = {}
    for (let i = 0; i < settledMatches.length; i++) {
      const m = settledMatches[i]
      if (!m) continue
      resultHashWrite[`${m.home}_vs_${m.away}`] = JSON.stringify(m)
    }

    const writes: Promise<unknown>[] = []
    if (Object.keys(tableHashWrite).length > 0) {
      writes.push(redis.hSet(tableKey, tableHashWrite))
    }
    if (Object.keys(resultHashWrite).length > 0) {
      writes.push(redis.hSet(resultsKey(dayKey), resultHashWrite))
    }
    await Promise.all(writes)
  }

  if (dayOfWeek === 7) {
    const res = await settleSeasonChampion(season)
    seasonChampion = res.champion
    championMvp = res.mvpUsername
    goldenBoot = res.goldenBoot
  }

  return {
    settledCount,
    settledMatches,
    seasonChampion,
    championMvp,
    goldenBoot,
  }
}

/** Teams that qualify for a day's matchmaking, with what the pairing needs to know about them. */
async function buildFixtureCandidates(
  yesterdayKey: string,
  effectiveNowMs: number,
  t3?: T3,
): Promise<
  Array<{
    slug: string
    yesterdayGoals: number
    lifetimeGoals: number
    lastOpponent: string | null
  }>
> {
  const cutoffMs = effectiveNowMs - LEAGUE_ACTIVE_WINDOW_MS
  const [
    activeRows,
    memberRows,
    yesterdayScoreRows,
    yesterdayFixtures,
    lifetimeRows,
    postTotalsRaw,
  ] = await Promise.all([
    redis.zRange(LEAGUE_ACTIVE_TEAMS_KEY, 0, -1, {by: 'rank', reverse: true}),
    redis.zRange(TEAM_MEMBERS_KEY, 0, -1, {by: 'rank', reverse: true}),
    redis.zRange(matchKey(yesterdayKey), 0, -1, {by: 'rank'}),
    redis.hGetAll(fixturesKey(yesterdayKey)),
    redis.zRange(TEAM_LIFETIME_GOALS_KEY, 0, -1, {by: 'rank', reverse: true}),
    t3
      ? redis.hGetAll(teamTotalsKey(t3))
      : Promise.resolve<Record<string, string>>({}),
  ])

  const activeSet = new Set<string>()
  for (const row of activeRows) {
    if (row.score >= cutoffMs) activeSet.add(row.member)
  }
  for (const row of memberRows) {
    if (row.score > 0) activeSet.add(row.member)
  }
  for (const row of yesterdayScoreRows) {
    if (row.score > 0) activeSet.add(row.member)
  }
  for (const slug of Object.keys(postTotalsRaw)) {
    if ((Number(postTotalsRaw[slug] ?? 0) || 0) > 0) activeSet.add(slug)
  }

  const yesterdayMap = new Map(
    yesterdayScoreRows.map(r => [r.member, Math.max(0, Math.round(r.score))]),
  )
  const lifetimeMap = new Map(
    lifetimeRows.map(r => [r.member, Math.max(0, Math.round(r.score))]),
  )

  const candidates = [...activeSet].map(slug => {
    const postFallback = Math.max(0, Number(postTotalsRaw[slug] ?? 0) || 0)
    const rawLastOpp = yesterdayFixtures[slug]
    const lastOpponent =
      rawLastOpp && parseGhostTarget(rawLastOpp) === null ? rawLastOpp : null
    return {
      slug,
      yesterdayGoals: yesterdayMap.get(slug) ?? 0,
      lifetimeGoals: Math.max(lifetimeMap.get(slug) ?? 0, postFallback),
      lastOpponent,
    }
  })
  return candidates
}

async function generateFixturesIdempotently(
  dayKey: string,
  yesterdayKey: string,
  effectiveNowMs: number,
  t3?: T3,
): Promise<number> {
  const locked = await redis.hSetNX(LEAGUE_FIXTURE_LOCKS_KEY, dayKey, '1')
  if (locked !== 1) {
    return Object.keys(await redis.hGetAll(fixturesKey(dayKey))).length
  }

  const candidates = await buildFixtureCandidates(
    yesterdayKey,
    effectiveNowMs,
    t3,
  )

  const fixtures = buildDailyFixtures(candidates)
  const count = Object.keys(fixtures).length
  if (count > 0) {
    await redis.hSet(fixturesKey(dayKey), fixtures)
  }
  return count
}

export type RunMatchmakingResult = {
  settledDayKey: string
  settledCount: number
  settledMatches: SettledDayMatch[]
  seasonChampion: string | null
  championMvp: string | null
  goldenBoot: {username: string; goals: number} | null
  fixturesDayKey: string
  fixtureTeamsCount: number
  season: number
  dayOfWeek: number
}

/**
 * Runs League daily settlement for yesterday and generates today's fixtures.
 * Manual mode advances a simulated day counter whenever today already has fixtures
 * so moderators can verify consecutive matchdays & draws cleanly in testing.
 */
export async function dbRunLeagueMatchmaking(
  mode: 'cron' | 'manual',
  baseNowMs = Date.now(),
  t3?: T3,
): Promise<RunMatchmakingResult> {
  if (mode === 'manual') {
    const currentEffectiveMs = await dbGetEffectiveNowMs(baseNowMs)
    const currentDayKey = getUtcDayKey(currentEffectiveMs)
    const existingFixtures = await redis.hGetAll(fixturesKey(currentDayKey))
    if (Object.keys(existingFixtures).length > 0) {
      const nextFakeDay = addUtcDays(currentDayKey, 1)
      const hasFake = await redis.get(LEAGUE_FAKE_DAY_KEY)
      if (hasFake) {
        await redis.set(LEAGUE_FAKE_DAY_KEY, nextFakeDay)
      } else {
        await redis.incrBy(LEAGUE_SIM_OFFSET_KEY, 1)
      }
    }
  }

  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)

  const settled = await settleDayIdempotently(
    cal.yesterdayKey,
    cal.yesterdaySeason,
    cal.yesterdayDayOfWeek,
  )
  const fixtureTeamsCount = await generateFixturesIdempotently(
    cal.dayKey,
    cal.yesterdayKey,
    effectiveNowMs,
    t3,
  )

  return {
    settledDayKey: cal.yesterdayKey,
    settledCount: settled.settledCount,
    settledMatches: settled.settledMatches,
    seasonChampion: settled.seasonChampion,
    championMvp: settled.championMvp,
    goldenBoot: settled.goldenBoot,
    fixturesDayKey: cal.dayKey,
    fixtureTeamsCount,
    season: cal.season,
    dayOfWeek: cal.dayOfWeek,
  }
}

/** Claims idempotency lock before posting the daily recap comment for `dayKey`. */
export async function dbClaimRecapLock(dayKey: string): Promise<boolean> {
  const claimed = await redis.hSetNX(LEAGUE_RECAP_LOCKS_KEY, dayKey, 'pending')
  return claimed === 1
}

export async function dbMarkRecapPosted(
  dayKey: string,
  commentId: string,
): Promise<void> {
  await redis.hSet(LEAGUE_RECAP_LOCKS_KEY, {[dayKey]: commentId})
}

/** Reads today's Player of the Day, season Golden Boot, and selected team's MVP. */
export async function dbGetPlayerHonours(
  selectedTeamId: string | null,
  username: string | null | undefined,
  baseNowMs = Date.now(),
  pickedTeam?: PickedTeam | null,
): Promise<PlayerHonours> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)

  const [potdRows, bootRows, mvpRows] = await Promise.all([
    redis.zRange(globalDailyScorersKey(cal.yesterdayKey), 0, 0, {
      by: 'rank',
      reverse: true,
    }),
    redis.zRange(seasonGoldenBootKey(cal.season), 0, 0, {
      by: 'rank',
      reverse: true,
    }),
    selectedTeamId
      ? redis.zRange(seasonTeamScorersKey(cal.season, selectedTeamId), 0, 0, {
          by: 'rank',
          reverse: true,
        })
      : Promise.resolve<Array<{member: string; score: number}>>([]),
  ])

  const potd = potdRows[0]
  const playerOfTheDay = potd && potd.score > 0 ? potd.member : null

  const boot = bootRows[0]
  let goldenBoot: GoldenBootLeader | null = null
  if (boot && boot.score > 0) {
    const teamId =
      (await redis.hGet(seasonScorerTeamsKey(cal.season), boot.member)) ?? null
    const cfg = teamId
      ? ((await resolveTeamConfigs([teamId], pickedTeam)).get(teamId) ?? null)
      : null
    goldenBoot = {
      username: boot.member,
      teamId,
      teamName: cfg?.name ?? (teamId ? `r/${teamId}` : null),
      team: cfg,
      goals: Math.round(boot.score),
    }
  }

  const mvpRow = mvpRows[0]
  const teamMvpUsername = mvpRow && mvpRow.score > 0 ? mvpRow.member : null
  const teamMvpGoals = mvpRow && mvpRow.score > 0 ? Math.round(mvpRow.score) : 0
  const isUserTeamMvp = Boolean(
    username && teamMvpUsername && teamMvpUsername === username,
  )

  return {
    playerOfTheDay,
    goldenBoot,
    teamMvpUsername,
    teamMvpGoals,
    isUserTeamMvp,
  }
}

/** Reads a user's current streak, automatic weekly freeze status, and available revives. */
export async function dbGetStreakSummary(
  userId: string | undefined,
  baseNowMs = Date.now(),
): Promise<StreakSummary> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  if (!userId) {
    return {
      count: 0,
      freezeUsedThisWeek: false,
      freezeJustUsed: false,
      freezeProtected: false,
      revives: 0,
      lastPlayDay: null,
    }
  }

  const raw = await redis.hGetAll(userStreakKey(userId))
  const count = Math.max(0, Math.floor(Number(raw.count ?? 0) || 0))
  const lastPlayDay = raw.lastPlayDay || null
  const freezeWeekKey = raw.freezeWeekKey || null
  const freezeUsedDay = raw.freezeUsedDay || null
  const revives = Math.max(
    0,
    Math.min(
      STREAK_TUNING.maxRevivesHeld,
      Math.floor(Number(raw.revives ?? 0) || 0),
    ),
  )

  const weekKey = `S${cal.season}`
  const yesterdayKey = addUtcDays(cal.dayKey, -1)
  const twoDaysAgoKey = addUtcDays(cal.dayKey, -2)

  let displayCount = 0
  let freezeProtected = false
  if (lastPlayDay === cal.dayKey || lastPlayDay === yesterdayKey) {
    displayCount = count
  } else if (
    lastPlayDay === twoDaysAgoKey &&
    count > 0 &&
    freezeWeekKey !== weekKey
  ) {
    displayCount = count
    freezeProtected = true
  }

  const freezeJustUsed = Boolean(
    freezeUsedDay &&
      (freezeUsedDay === yesterdayKey || freezeUsedDay === cal.dayKey),
  )

  return {
    count: displayCount,
    freezeUsedThisWeek: freezeWeekKey === weekKey,
    freezeJustUsed,
    freezeProtected,
    revives,
    lastPlayDay,
  }
}

/** Reads today's Daily Twist Challenge details (including any mod-promoted Shootout) and player progress. */
export async function dbGetChallengeSummary(
  userId: string | undefined,
  baseNowMs = Date.now(),
): Promise<ChallengeSummary> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const [overrideRaw, promotedRaw] = await Promise.all([
    redis.get(TWIST_OVERRIDE_DOW_KEY),
    redis.get(promotedTwistKey(cal.dayKey)),
  ])
  const overrideDow = Number(overrideRaw)
  const hasForcedDow =
    Number.isInteger(overrideDow) && overrideDow >= 1 && overrideDow <= 7

  const baseTwist = getTwistForWeekday(
    hasForcedDow ? overrideDow : cal.dayOfWeek,
  )
  let twist: TwistConfig = baseTwist
  let ruleset = getPresetRulesetForTwist(baseTwist.id, cal.dayKey)
  let promotedFrom: ChallengeSummary['promotedFrom'] = null

  if (!hasForcedDow && promotedRaw) {
    try {
      const parsed = JSON.parse(promotedRaw) as {
        shootoutId?: string
        postId?: string
        title?: string
        creatorUsername?: string
        ruleset?: unknown
      }
      const checked = validateAndClampRuleset(parsed.ruleset)
      if (
        checked.ok &&
        parsed.shootoutId &&
        parsed.postId &&
        parsed.title &&
        parsed.creatorUsername
      ) {
        ruleset = checked.ruleset
        twist = {
          id: baseTwist.id,
          weekday: baseTwist.weekday,
          dayName: baseTwist.dayName,
          name: parsed.title,
          shortRule: `Featured Shootout by u/${parsed.creatorUsername} — ${summarizeRuleset(ruleset)}`,
          target: ruleset.rules.target,
          unit: 'pts',
        }
        promotedFrom = {
          shootoutId: parsed.shootoutId,
          title: parsed.title,
          creatorUsername: parsed.creatorUsername,
          postId: parsed.postId,
        }
      }
    } catch {
      // Ignore corrupt promoted twist JSON and fall back cleanly to weekday twist.
    }
  }

  if (!userId) {
    return {
      dayKey: cal.dayKey,
      twist,
      ruleset,
      bestScore: 0,
      cleared: false,
      ...(promotedFrom ? {promotedFrom} : {}),
    }
  }
  const [bestRaw, clearedRaw] = await Promise.all([
    redis.zScore(challengeBestKey(cal.dayKey), userId),
    redis.hGet(challengeClearedKey(cal.dayKey), userId),
  ])
  return {
    dayKey: cal.dayKey,
    twist,
    ruleset,
    bestScore:
      typeof bestRaw === 'number' && bestRaw > 0 ? Math.round(bestRaw) : 0,
    cleared: clearedRaw === '1',
    ...(promotedFrom ? {promotedFrom} : {}),
  }
}

/** Mod test tool: sets a fake UTC date (`YYYY-MM-DD`) or integer day offset (empty resets to real time). */
export async function dbModSetFakeDate(opts: {
  fakeDate?: string
  dayOffset?: number
}): Promise<{effectiveDayKey: string; season: number; dayOfWeek: number}> {
  const cleanDate = opts.fakeDate?.trim() ?? ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    await Promise.all([
      redis.set(LEAGUE_FAKE_DAY_KEY, cleanDate),
      redis.del(LEAGUE_SIM_OFFSET_KEY),
    ])
  } else if (
    typeof opts.dayOffset === 'number' &&
    Number.isFinite(opts.dayOffset) &&
    opts.dayOffset >= 0
  ) {
    const offset = Math.floor(opts.dayOffset)
    await Promise.all([
      redis.del(LEAGUE_FAKE_DAY_KEY),
      offset === 0
        ? redis.del(LEAGUE_SIM_OFFSET_KEY)
        : redis.set(LEAGUE_SIM_OFFSET_KEY, `${offset}`),
    ])
  } else {
    await Promise.all([
      redis.del(LEAGUE_FAKE_DAY_KEY),
      redis.del(LEAGUE_SIM_OFFSET_KEY),
    ])
  }
  const effectiveNowMs = await dbGetEffectiveNowMs()
  const cal = getLeagueCalendar(effectiveNowMs)
  return {
    effectiveDayKey: cal.dayKey,
    season: cal.season,
    dayOfWeek: cal.dayOfWeek,
  }
}

/** Mod test tool: overrides today's Daily Twist (`1..7`, or `0`/unset to follow real UTC weekday). */
export async function dbModSetTwistOverride(
  weekday: number,
): Promise<TwistConfig> {
  if (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7) {
    await redis.set(TWIST_OVERRIDE_DOW_KEY, `${weekday}`)
    return getTwistForWeekday(weekday)
  }
  await redis.del(TWIST_OVERRIDE_DOW_KEY)
  const effectiveNowMs = await dbGetEffectiveNowMs()
  const cal = getLeagueCalendar(effectiveNowMs)
  return getTwistForWeekday(cal.dayOfWeek)
}

/** Mod test tool: grants streak days and revives directly to a player for testing. */
export async function dbModGrantStreakRevives(
  userId: string,
  streakCount: number,
  revives: number,
  baseNowMs = Date.now(),
): Promise<StreakSummary> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const cleanStreak = Math.max(0, Math.floor(streakCount))
  const cleanRevives = Math.max(
    0,
    Math.min(STREAK_TUNING.maxRevivesHeld, Math.floor(revives)),
  )
  const skey = userStreakKey(userId)
  await Promise.all([
    redis.hSet(skey, {
      count: `${cleanStreak}`,
      lastPlayDay: cleanStreak > 0 ? cal.dayKey : '',
      freezeWeekKey: '',
      freezeUsedDay: '',
      revives: `${cleanRevives}`,
    }),
    redis.expire(skey, USER_DATA_RETENTION_TTL_SEC),
  ])
  return dbGetStreakSummary(userId, baseNowMs)
}

/**
 * Mod test tool: settles today's in-progress matches, crowns the current season
 * champion (+1 ★, Team MVP, Golden Boot), and advances to Season + 1 Monday.
 */
export async function dbModEndSeasonNow(
  baseNowMs = Date.now(),
  t3?: T3,
): Promise<RunMatchmakingResult> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)

  // Settle any current day fixtures into this season before closing the season.
  const settledToday = await settleDayIdempotently(
    cal.dayKey,
    cal.season,
    cal.dayOfWeek,
  )
  const closed =
    cal.dayOfWeek === 7
      ? {
          champion: settledToday.seasonChampion,
          mvpUsername: settledToday.championMvp,
          goldenBoot: settledToday.goldenBoot,
        }
      : await settleSeasonChampion(cal.season)

  // Jump simulated date forward to Day 1 (Monday) of Season + 1.
  const daysToNextMonday = 8 - cal.dayOfWeek
  const nextMondayKey = addUtcDays(cal.dayKey, daysToNextMonday)
  await Promise.all([
    redis.set(LEAGUE_FAKE_DAY_KEY, nextMondayKey),
    redis.del(LEAGUE_SIM_OFFSET_KEY),
  ])

  const nextMs = await dbGetEffectiveNowMs(baseNowMs)
  const nextCal = getLeagueCalendar(nextMs)
  const fixtureTeamsCount = await generateFixturesIdempotently(
    nextCal.dayKey,
    cal.dayKey,
    nextMs,
    t3,
  )

  return {
    settledDayKey: cal.dayKey,
    settledCount: settledToday.settledCount,
    settledMatches: settledToday.settledMatches,
    seasonChampion: closed.champion,
    championMvp: closed.mvpUsername,
    goldenBoot: closed.goldenBoot,
    fixturesDayKey: nextCal.dayKey,
    fixtureTeamsCount,
    season: nextCal.season,
    dayOfWeek: nextCal.dayOfWeek,
  }
}

/**
 * Returns the live League snapshot: season clock, user team's today fixture,
 * top-10 season table (+ user's row if outside top 10), and Hall of Fame.
 */
export async function dbGetLeagueSnapshot(
  selectedTeamId: string | null,
  baseNowMs = Date.now(),
  pickedTeam?: PickedTeam | null,
  t3?: T3,
  username?: string | null,
): Promise<LeagueSnapshot> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)

  let [fixturesRaw, dayScoreRows, tableRaw, hofRows, hofMetaRaw] =
    await Promise.all([
      redis.hGetAll(fixturesKey(cal.dayKey)),
      redis.zRange(matchKey(cal.dayKey), 0, -1, {by: 'rank'}),
      redis.hGetAll(leagueSeasonKey(cal.season)),
      redis.zRange(HALL_OF_FAME_KEY, 0, 19, {by: 'rank', reverse: true}),
      redis.hGetAll(LEAGUE_HOF_META_KEY),
    ])

  if (Object.keys(fixturesRaw).length === 0) {
    await generateFixturesIdempotently(
      cal.dayKey,
      cal.yesterdayKey,
      effectiveNowMs,
      t3,
    )
    fixturesRaw = await redis.hGetAll(fixturesKey(cal.dayKey))
  }

  if (selectedTeamId && !fixturesRaw[selectedTeamId]) {
    await ensureMidDayGhostFixture(cal.dayKey, cal.yesterdayKey, selectedTeamId)
    fixturesRaw = await redis.hGetAll(fixturesKey(cal.dayKey))
  }

  const dayScores = new Map(
    dayScoreRows.map(r => [r.member, Math.max(0, Math.round(r.score))]),
  )

  const rankedRaw = sortLeagueStandings(
    Object.entries(tableRaw).map(([slug, raw]) => ({
      slug,
      ...parseTeamRecord(raw),
    })),
  )

  const opponentSlugRaw = selectedTeamId
    ? fixturesRaw[selectedTeamId]
    : undefined
  const ghostTarget = parseGhostTarget(opponentSlugRaw)
  const opponentSlug =
    opponentSlugRaw && ghostTarget === null ? opponentSlugRaw : null

  const slugsNeeded: string[] = []
  if (selectedTeamId) slugsNeeded.push(selectedTeamId)
  if (opponentSlug) slugsNeeded.push(opponentSlug)
  for (let i = 0; i < Math.min(LEAGUE_TABLE_LIMIT, rankedRaw.length); i++) {
    const r = rankedRaw[i]
    if (r) slugsNeeded.push(r.slug)
  }
  for (const h of hofRows) {
    if (h.score > 0) slugsNeeded.push(h.member)
  }

  const teamConfigs = await resolveTeamConfigs(slugsNeeded, pickedTeam)

  const topStandings: LeagueStandingRow[] = []
  let userTeamRow: LeagueStandingRow | null = null

  rankedRaw.forEach((row, idx) => {
    const team =
      teamConfigs.get(row.slug) ?? buildTeamVisuals(row.slug, undefined, null)
    const standingRow: LeagueStandingRow = {
      rank: idx + 1,
      p: row.p,
      w: row.w,
      d: row.d,
      l: row.l,
      gf: row.gf,
      ga: row.ga,
      gd: row.gf - row.ga,
      pts: row.pts,
      team,
    }
    if (idx < LEAGUE_TABLE_LIMIT) {
      topStandings.push(standingRow)
    }
    if (selectedTeamId && row.slug === selectedTeamId) {
      userTeamRow = standingRow
    }
  })

  let fixture: LeagueFixture | null = null
  if (selectedTeamId && opponentSlugRaw) {
    const yourTeam =
      teamConfigs.get(selectedTeamId) ??
      buildTeamVisuals(selectedTeamId, pickedTeam?.name, pickedTeam?.iconUrl)
    const yourGoals = dayScores.get(selectedTeamId) ?? 0
    if (ghostTarget !== null) {
      fixture = {
        dayKey: cal.dayKey,
        isGhost: true,
        yourTeam,
        yourGoals,
        opponentTeam: null,
        opponentGoals: ghostTarget,
        ghostTarget,
      }
    } else if (opponentSlug) {
      const opponentTeam =
        teamConfigs.get(opponentSlug) ??
        buildTeamVisuals(opponentSlug, undefined, null)
      fixture = {
        dayKey: cal.dayKey,
        isGhost: false,
        yourTeam,
        yourGoals,
        opponentTeam,
        opponentGoals: dayScores.get(opponentSlug) ?? 0,
        ghostTarget: null,
      }
    }
  }

  const hofSeasonsNeeded = [
    ...new Set(
      hofRows
        .map(row => Number(hofMetaRaw[row.member] ?? 0))
        .filter(s => Number.isInteger(s) && s > 0),
    ),
  ]
  const [mvpStrings, honours] = await Promise.all([
    Promise.all(hofSeasonsNeeded.map(s => redis.get(hofMvpKey(s)))),
    dbGetPlayerHonours(selectedTeamId, username, baseNowMs, pickedTeam),
  ])
  const mvpBySeason = new Map<number, string | null>()
  for (let i = 0; i < hofSeasonsNeeded.length; i++) {
    const s = hofSeasonsNeeded[i]
    const rawMvp = mvpStrings[i]
    if (!s || !rawMvp) continue
    try {
      const parsed = JSON.parse(rawMvp) as {mvpUsername?: string | null}
      mvpBySeason.set(s, parsed.mvpUsername ?? null)
    } catch {
      mvpBySeason.set(s, null)
    }
  }

  const hallOfFame: HallOfFameEntry[] = []
  hofRows.forEach(row => {
    const titles = Math.round(row.score)
    if (titles <= 0) return
    const latestSeason = Number(hofMetaRaw[row.member] ?? 0)
    const mvpUsername =
      latestSeason > 0 ? (mvpBySeason.get(latestSeason) ?? null) : null
    hallOfFame.push({
      rank: hallOfFame.length + 1,
      team:
        teamConfigs.get(row.member) ??
        buildTeamVisuals(row.member, undefined, null),
      titles,
      mvpUsername,
    })
  })

  return {
    season: cal.season,
    dayOfWeek: cal.dayOfWeek,
    dayKey: cal.dayKey,
    secondsToFullTime: cal.secondsToFullTime,
    remainingFixtures: cal.remainingFixtures,
    fixture,
    standings: topStandings,
    userTeamRow,
    hallOfFame,
    honours,
  }
}

async function applyStreakProgression(
  userId: string,
  dayKey: string,
  season: number,
  prevStreakRaw: Record<string, string>,
  writes: Promise<unknown>[],
): Promise<{
  streakSummary: StreakSummary
  unlockedRevive: boolean
  streakCelebrationDay: number | null
}> {
  const parsedPrev: StoredStreakState = {
    count: Math.max(0, Math.floor(Number(prevStreakRaw.count ?? 0) || 0)),
    lastPlayDay: prevStreakRaw.lastPlayDay || null,
    freezeWeekKey: prevStreakRaw.freezeWeekKey || null,
    freezeUsedDay: prevStreakRaw.freezeUsedDay || null,
    revives: Math.max(
      0,
      Math.min(
        STREAK_TUNING.maxRevivesHeld,
        Math.floor(Number(prevStreakRaw.revives ?? 0) || 0),
      ),
    ),
  }
  const adv = advanceStreakState(parsedPrev, dayKey, season)
  const skey = userStreakKey(userId)
  writes.push(
    redis
      .hSet(skey, {
        count: `${adv.next.count}`,
        lastPlayDay: adv.next.lastPlayDay ?? '',
        freezeWeekKey: adv.next.freezeWeekKey ?? '',
        freezeUsedDay: adv.next.freezeUsedDay ?? '',
        revives: `${adv.next.revives}`,
      })
      .then(() => redis.expire(skey, USER_DATA_RETENTION_TTL_SEC)),
  )
  return {
    streakSummary: {
      count: adv.next.count,
      freezeUsedThisWeek: adv.next.freezeWeekKey === `S${season}`,
      freezeJustUsed: adv.freezeJustUsed,
      freezeProtected: false,
      revives: adv.next.revives,
      lastPlayDay: adv.next.lastPlayDay,
    },
    unlockedRevive: adv.unlockedRevive,
    streakCelebrationDay: adv.celebrationDay,
  }
}

/** Records a verified creator test clear for the given ruleset hash (1h TTL). */
export async function dbMarkCreatorTestCleared(
  userId: string,
  ruleset: RulesetV1,
  bestScore: number,
): Promise<void> {
  const key = userShootoutVerifiedKey(userId)
  const rulesHash = hashRuleset(ruleset)
  await Promise.all([
    redis.hSet(key, {
      rulesHash,
      bestScore: `${Math.max(1, Math.round(bestScore))}`,
    }),
    redis.expire(key, SHOOTOUT_TEST_VERIFY_TTL_SEC),
  ])
}

/** Returns creator's verified test clear score if they already cleared this exact ruleset. */
export async function dbGetCreatorVerifiedClear(
  userId: string,
  rulesHash: string,
): Promise<{bestScore: number} | null> {
  const raw = await redis.hGetAll(userShootoutVerifiedKey(userId))
  if (raw.rulesHash !== rulesHash) return null
  const bestScore = Math.floor(Number(raw.bestScore ?? 0) || 0)
  return bestScore > 0 ? {bestScore} : null
}

/** Checks if the user already created a Shootout on this UTC day (`1/day` cap). */
export async function dbHasCreatedShootoutToday(
  userId: string,
  baseNowMs = Date.now(),
): Promise<boolean> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const val = await redis.get(userShootoutCreatedDayKey(userId, cal.dayKey))
  return val === '1'
}

/** Marks the user's daily Shootout creation quota as used (48h TTL). */
export async function dbMarkShootoutCreatedToday(
  userId: string,
  baseNowMs = Date.now(),
): Promise<void> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const key = userShootoutCreatedDayKey(userId, cal.dayKey)
  await Promise.all([
    redis.set(key, '1'),
    redis.expire(key, SHOOTOUT_DAILY_QUOTA_TTL_SEC),
  ])
}

/** Looks up parent Shootout metadata when creating a Remix. */
export async function dbGetShootoutParentPreview(
  parentId: string | undefined,
): Promise<{
  id: string
  postId: string
  title: string
  creatorUsername: string
} | null> {
  const cleanId = parentId?.trim()
  if (!cleanId?.startsWith('so_')) return null
  const raw = await redis.hGetAll(shootoutKey(cleanId))
  if (!raw.id || !raw.postId || !raw.creatorUsername) return null
  return {
    id: raw.id,
    postId: raw.postId,
    title: raw.title || 'Custom Shootout',
    creatorUsername: raw.creatorUsername,
  }
}

/** Persists a newly published custom Shootout Reddit post and updates creator & browse indexes. */
export async function dbCreateShootoutRecord(opts: {
  shootoutId: string
  postId: T3
  postUrl?: string
  creatorUserId: string
  creatorUsername: string
  title: string
  ruleset: RulesetV1
  creatorBest: number
  nowMs?: number
  parentId?: string | null
}): Promise<ShootoutSummary> {
  const nowMs = opts.nowMs ?? Date.now()
  const skey = shootoutKey(opts.shootoutId)
  const myKey = userMyShootoutsKey(opts.creatorUserId)
  const parent = opts.parentId
    ? await dbGetShootoutParentPreview(opts.parentId)
    : null
  const cleanPostUrl = opts.postUrl || buildFallbackPostUrl(opts.postId)

  const writes: Promise<unknown>[] = [
    redis.hSet(skey, {
      id: opts.shootoutId,
      postId: opts.postId,
      postUrl: cleanPostUrl,
      creatorUserId: opts.creatorUserId,
      creatorUsername: opts.creatorUsername,
      title: opts.title,
      rulesJson: JSON.stringify(opts.ruleset),
      target: `${opts.ruleset.rules.target}`,
      creatorBest: `${opts.creatorBest}`,
      attempts: '0',
      clears: '0',
      parentId: parent?.id ?? '',
      parentTitle: parent?.title ?? '',
      parentCreator: parent?.creatorUsername ?? '',
      parentPostId: parent?.postId ?? '',
      remixCount: '0',
      createdAtMs: `${nowMs}`,
    }),
    redis.set(postShootoutIdKey(opts.postId), opts.shootoutId),
    redis.del(userShootoutVerifiedKey(opts.creatorUserId)),
    redis
      .zAdd(myKey, {member: opts.shootoutId, score: nowMs})
      .then(async () => {
        const card = await redis.zCard(myKey)
        if (card > MY_SHOOTOUTS_MAX) {
          await redis.zRemRangeByRank(myKey, 0, card - MY_SHOOTOUTS_MAX - 1)
        }
        await redis.expire(myKey, USER_DATA_RETENTION_TTL_SEC)
      }),
    redis
      .zAdd(SHOOTOUT_INDEX_NEW_KEY, {member: opts.shootoutId, score: nowMs})
      .then(async () => {
        const card = await redis.zCard(SHOOTOUT_INDEX_NEW_KEY)
        if (card > SHOOTOUT_INDEX_MAX) {
          await redis.zRemRangeByRank(
            SHOOTOUT_INDEX_NEW_KEY,
            0,
            card - SHOOTOUT_INDEX_MAX - 1,
          )
        }
      }),
  ]
  if (parent) {
    writes.push(redis.hIncrBy(shootoutKey(parent.id), 'remixCount', 1))
  }
  await Promise.all(writes)

  return {
    id: opts.shootoutId,
    postId: opts.postId,
    creatorUsername: opts.creatorUsername,
    title: opts.title,
    ruleset: opts.ruleset,
    shareCode: encodeRulesetCode(opts.ruleset),
    difficulty: 'new',
    creatorBest: opts.creatorBest,
    attempts: 0,
    clears: 0,
    clearRatePct: 0,
    parentId: parent?.id ?? null,
    parentTitle: parent?.title ?? null,
    parentCreator: parent?.creatorUsername ?? null,
    parentPostUrl: parent ? buildFallbackPostUrl(parent.postId) : null,
    remixCount: 0,
    createdAtMs: nowMs,
    top10: [],
  }
}

/** Loads Shootout metadata, clear rate, difficulty, share code, and Top-10 leaderboard for a Reddit post (`t3`). */
export async function dbGetShootoutByPost(
  t3: T3,
  postData?: JsonObject,
  username?: string,
): Promise<ShootoutSummary | null> {
  const pd = postData as Partial<ShootoutPostData> | undefined
  let shootoutId = await redis.get(postShootoutIdKey(t3))
  if (
    !shootoutId &&
    pd?.kind === 'shootout' &&
    typeof pd.shootoutId === 'string'
  ) {
    shootoutId = pd.shootoutId
  }
  if (!shootoutId) return null

  const [raw, lbRows, userScore] = await Promise.all([
    redis.hGetAll(shootoutKey(shootoutId)),
    redis.zRange(postShootoutLbKey(t3), 0, 9, {by: 'rank', reverse: true}),
    username
      ? redis.zScore(postShootoutLbKey(t3), username)
      : Promise.resolve(undefined),
  ])

  if (raw.deleted === '1') {
    return {
      id: shootoutId,
      postId: t3,
      postUrl: raw.postUrl || buildFallbackPostUrl(t3),
      creatorUsername: raw.creatorUsername || 'player',
      title: raw.title || 'Custom Shootout',
      ruleset: CLASSIC_RULESET,
      deleted: true,
      difficulty: 'new',
      creatorBest: 0,
      attempts: 0,
      clears: 0,
      clearRatePct: 0,
      parentId: null,
      parentTitle: null,
      parentCreator: null,
      parentPostUrl: null,
      remixCount: 0,
      createdAtMs: Math.max(0, Math.round(Number(raw.createdAtMs ?? 0) || 0)),
      top10: [],
    }
  }

  let ruleset: RulesetV1 | undefined
  if (raw.rulesJson) {
    try {
      const check = validateAndClampRuleset(JSON.parse(raw.rulesJson))
      if (check.ok) ruleset = check.ruleset
    } catch {
      ruleset = undefined
    }
  }
  if (!ruleset && pd?.kind === 'shootout' && pd.ruleset) {
    const check = validateAndClampRuleset(pd.ruleset)
    if (check.ok) ruleset = check.ruleset
  }
  if (!ruleset) return null

  const target = ruleset.rules.target
  const attempts = Math.max(0, Math.round(Number(raw.attempts ?? 0) || 0))
  const clears = Math.max(0, Math.round(Number(raw.clears ?? 0) || 0))
  const clearRatePct = attempts > 0 ? Math.round((clears / attempts) * 100) : 0
  const difficulty = computeShootoutDifficulty(attempts, clearRatePct)

  const top10: ShootoutLeaderboardEntry[] = lbRows.map((row, idx) => {
    const sc = Math.round(row.score)
    return {
      rank: idx + 1,
      username: row.member,
      score: sc,
      cleared: sc >= target,
    }
  })

  return {
    id: shootoutId,
    postId: t3,
    postUrl: raw.postUrl || buildFallbackPostUrl(t3),
    creatorUsername: raw.creatorUsername || 'player',
    title: raw.title || pd?.postTitle || 'Custom Shootout',
    ruleset,
    shareCode: encodeRulesetCode(ruleset),
    difficulty,
    creatorBest: Math.max(
      target,
      Math.round(Number(raw.creatorBest ?? target) || target),
    ),
    attempts,
    clears,
    clearRatePct,
    parentId: raw.parentId || null,
    parentTitle: raw.parentTitle || null,
    parentCreator: raw.parentCreator || null,
    parentPostUrl: raw.parentPostId
      ? buildFallbackPostUrl(raw.parentPostId)
      : null,
    remixCount: Math.max(0, Math.round(Number(raw.remixCount ?? 0) || 0)),
    createdAtMs: Math.max(0, Math.round(Number(raw.createdAtMs ?? 0) || 0)),
    ...(raw.updatedVersionId
      ? {
          updatedVersion: {
            id: raw.updatedVersionId,
            postUrl: raw.updatedPostUrl || '',
          },
        }
      : {}),
    ...(typeof userScore === 'number'
      ? {
          userBest: Math.round(userScore),
          userCleared: Math.round(userScore) >= target,
        }
      : {}),
    top10,
  }
}

/** Who is asking. `isMod` is resolved by the caller (cached Reddit lookup). */
export type ShootoutViewer = {
  userId?: string | undefined
  username?: string | undefined
  isMod?: boolean
}

const SHOOTOUT_TOMBSTONE_TTL_SEC = 90 * 24 * 60 * 60
const MOD_CACHE_TTL_SEC = 10 * 60

function modCacheKey(subreddit: string, userId: string): string {
  return `modcache:${subreddit.toLowerCase()}:${userId}`
}

/** Cached "is this user a mod of this subreddit" (`null` when not cached yet). */
export async function dbGetModCache(
  subreddit: string,
  userId: string,
): Promise<boolean | null> {
  const v = await redis.get(modCacheKey(subreddit, userId))
  return v === '1' ? true : v === '0' ? false : null
}

export async function dbSetModCache(
  subreddit: string,
  userId: string,
  isMod: boolean,
): Promise<void> {
  const key = modCacheKey(subreddit, userId)
  await redis.set(key, isMod ? '1' : '0')
  await redis.expire(key, MOD_CACHE_TTL_SEC)
}

/**
 * Only the creator (by stored user id; by name for older records) and mods of the
 * subreddit may edit or delete. Checked on the server; the client flag is display only.
 */
export function canManageShootout(
  viewer: ShootoutViewer,
  raw: {creatorUserId?: string; creatorUsername?: string},
): boolean {
  if (viewer.isMod) return true
  if (raw.creatorUserId) {
    return Boolean(viewer.userId) && viewer.userId === raw.creatorUserId
  }
  return (
    Boolean(viewer.username) &&
    Boolean(raw.creatorUsername) &&
    viewer.username?.toLowerCase() === raw.creatorUsername?.toLowerCase()
  )
}

export type ShootoutOwnerRecord = {
  id: string
  postId: T3
  postUrl: string
  creatorUserId?: string
  creatorUsername: string
  title: string
  deleted: boolean
  creatorBest: number
  rulesetHash: string | null
}

/** Reads the fields needed to decide who may manage a shootout. */
export async function dbGetShootoutOwner(
  shootoutId: string,
): Promise<ShootoutOwnerRecord | null> {
  const cleanId = typeof shootoutId === 'string' ? shootoutId.trim() : ''
  if (!/^so_[a-zA-Z0-9]{4,40}$/.test(cleanId)) return null
  const raw = await redis.hGetAll(shootoutKey(cleanId))
  if (!raw.id || !raw.postId?.startsWith('t3_')) return null
  let rulesetHash: string | null = null
  if (raw.rulesJson) {
    try {
      const check = validateAndClampRuleset(JSON.parse(raw.rulesJson))
      if (check.ok) rulesetHash = hashRuleset(check.ruleset)
    } catch {
      rulesetHash = null
    }
  }
  return {
    id: raw.id,
    postId: raw.postId as T3,
    postUrl: raw.postUrl || buildFallbackPostUrl(raw.postId),
    ...(raw.creatorUserId ? {creatorUserId: raw.creatorUserId} : {}),
    creatorUsername: raw.creatorUsername || 'player',
    title: raw.title || 'Custom Shootout',
    deleted: raw.deleted === '1',
    creatorBest: Math.max(1, Math.round(Number(raw.creatorBest ?? 1) || 1)),
    rulesetHash,
  }
}

/**
 * Deletes a shootout: scores, plays and browse entries go away, and only a small
 * tombstone stays so an old link can say "This shootout was deleted".
 */
export async function dbDeleteShootout(
  shootoutId: string,
  nowMs = Date.now(),
): Promise<{postId: T3} | null> {
  const owner = await dbGetShootoutOwner(shootoutId)
  if (!owner) return null
  const skey = shootoutKey(owner.id)
  const raw = await redis.hGetAll(skey)
  const effectiveNowMs = await dbGetEffectiveNowMs(nowMs)
  const today = getUtcDayKey(effectiveNowMs)
  const recentDays = Array.from({length: 14}, (_, i) => addUtcDays(today, -i))
  await Promise.all([
    redis.del(postShootoutLbKey(owner.postId)),
    redis.zRem(SHOOTOUT_INDEX_NEW_KEY, [owner.id]),
    redis.zRem(SHOOTOUT_INDEX_BRUTAL_KEY, [owner.id]),
    ...recentDays.map(day => redis.zRem(shootoutDayPlaysKey(day), [owner.id])),
    ...(owner.creatorUserId
      ? [redis.zRem(userMyShootoutsKey(owner.creatorUserId), [owner.id])]
      : []),
  ])
  await redis.del(skey)
  await redis.hSet(skey, {
    id: owner.id,
    postId: owner.postId,
    postUrl: owner.postUrl,
    creatorUsername: owner.creatorUsername,
    ...(owner.creatorUserId ? {creatorUserId: owner.creatorUserId} : {}),
    title: owner.title,
    createdAtMs: raw.createdAtMs ?? '0',
    deleted: '1',
    deletedAtMs: `${nowMs}`,
  })
  await Promise.all([
    redis.expire(skey, SHOOTOUT_TOMBSTONE_TTL_SEC),
    redis.expire(postShootoutIdKey(owner.postId), SHOOTOUT_TOMBSTONE_TTL_SEC),
  ])
  return {postId: owner.postId}
}

/** How many players other than the creator have a score on this shootout. */
export async function dbCountOutsidePlayers(
  postId: T3,
  creatorUsername: string,
): Promise<number> {
  const lbKey = postShootoutLbKey(postId)
  const [total, own] = await Promise.all([
    redis.zCard(lbKey),
    redis.zScore(lbKey, creatorUsername),
  ])
  return Math.max(0, total - (own === undefined ? 0 : 1))
}

/** Saves new rules over a shootout nobody else has played: same post, fresh scores. */
export async function dbOverwriteShootout(
  shootoutId: string,
  opts: {title: string; ruleset: RulesetV1; creatorBest: number},
  nowMs = Date.now(),
): Promise<void> {
  const owner = await dbGetShootoutOwner(shootoutId)
  if (!owner || owner.deleted) return
  await Promise.all([
    redis.hSet(shootoutKey(owner.id), {
      title: opts.title,
      rulesJson: JSON.stringify(opts.ruleset),
      target: `${opts.ruleset.rules.target}`,
      creatorBest: `${opts.creatorBest}`,
      attempts: '0',
      clears: '0',
      editedAtMs: `${nowMs}`,
    }),
    redis.del(postShootoutLbKey(owner.postId)),
    redis.zRem(SHOOTOUT_INDEX_BRUTAL_KEY, [owner.id]),
  ])
}

/** Marks an old version so it can show "Updated version available". */
export async function dbLinkUpdatedVersion(
  oldShootoutId: string,
  newShootoutId: string,
  newPostUrl: string,
): Promise<void> {
  await redis.hSet(shootoutKey(oldShootoutId), {
    updatedVersionId: newShootoutId,
    updatedPostUrl: newPostUrl,
  })
}

/** Loads a shootout by its id (used to play it in place from Browse). */
export async function dbGetShootoutById(
  shootoutId: string,
  username?: string,
): Promise<ShootoutSummary | null> {
  const cleanId = typeof shootoutId === 'string' ? shootoutId.trim() : ''
  if (!/^so_[a-zA-Z0-9]{4,40}$/.test(cleanId)) return null
  const postId = await redis.hGet(shootoutKey(cleanId), 'postId')
  if (!postId?.startsWith('t3_')) return null
  return dbGetShootoutByPost(postId as T3, undefined, username)
}

/**
 * Records a completed custom Shootout post run.
 * Never mutates League or team totals; updates per-post stats, browse indexes, Top-10 LB, and Play Streak.
 */
export async function dbRecordShootoutAttempt(
  t3: T3,
  username: string,
  userId: string,
  score: number,
  shootoutId: string,
  target: number,
  nowMs = Date.now(),
): Promise<{
  streakSummary: StreakSummary
  unlockedRevive: boolean
  streakCelebrationDay: number | null
  cleared: boolean
}> {
  const effectiveNowMs = await dbGetEffectiveNowMs(nowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const skey = shootoutKey(shootoutId)
  const lbKey = postShootoutLbKey(t3)
  const dayPlaysKey = shootoutDayPlaysKey(cal.dayKey)
  const cleanScore = Math.max(0, Math.round(score))
  const cleared = cleanScore >= target

  const [prevStreakRaw, prevUserBest, attemptsAfter, clearsAfter] =
    await Promise.all([
      redis.hGetAll(userStreakKey(userId)),
      redis.zScore(lbKey, username),
      redis.hIncrBy(skey, 'attempts', 1),
      cleared
        ? redis.hIncrBy(skey, 'clears', 1)
        : redis.hGet(skey, 'clears').then(v => Number(v ?? 0) || 0),
    ])

  const safeAttempts = Math.max(1, Math.round(attemptsAfter))
  const safeClears = Math.max(0, Math.round(clearsAfter))
  const clearRatePct = Math.round((safeClears / safeAttempts) * 100)

  const writes: Promise<unknown>[] = [
    redis
      .zIncrBy(dayPlaysKey, shootoutId, 1)
      .then(() => redis.expire(dayPlaysKey, SHOOTOUT_DAY_PLAYS_TTL_SEC)),
    safeAttempts >= 10 && clearRatePct < 10
      ? redis.zAdd(SHOOTOUT_INDEX_BRUTAL_KEY, {
          member: shootoutId,
          score: (100 - clearRatePct) * 10_000 + Math.min(9999, safeAttempts),
        })
      : redis.zRem(SHOOTOUT_INDEX_BRUTAL_KEY, [shootoutId]),
  ]

  if (prevUserBest === undefined || cleanScore > prevUserBest) {
    writes.push(
      redis
        .zAdd(lbKey, {member: username, score: cleanScore})
        .then(() => redis.expire(lbKey, USER_DATA_RETENTION_TTL_SEC)),
    )
  } else {
    writes.push(redis.expire(lbKey, USER_DATA_RETENTION_TTL_SEC))
  }

  const applied = await applyStreakProgression(
    userId,
    cal.dayKey,
    cal.season,
    prevStreakRaw,
    writes,
  )
  await Promise.all(writes)

  return {
    streakSummary: applied.streakSummary,
    unlockedRevive: applied.unlockedRevive,
    streakCelebrationDay: applied.streakCelebrationDay,
    cleared,
  }
}

/** Paginated Shootout discovery for Browse tab (`hot`, `new`, `brutal`, max 20 per page). */
export async function dbBrowseShootouts(
  sort: ShootoutBrowseSort,
  page = 1,
  baseNowMs = Date.now(),
  viewer?: ShootoutViewer,
): Promise<ShootoutBrowseRsp> {
  const safePage = Math.max(1, Math.floor(page))
  const pageSize = SHOOTOUT_BROWSE_PAGE_SIZE
  const offset = (safePage - 1) * pageSize
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)

  const indexKey =
    sort === 'hot'
      ? shootoutDayPlaysKey(cal.dayKey)
      : sort === 'brutal'
        ? SHOOTOUT_INDEX_BRUTAL_KEY
        : SHOOTOUT_INDEX_NEW_KEY

  const rows = await redis.zRange(indexKey, offset, offset + pageSize, {
    by: 'rank',
    reverse: true,
  })
  const hasMore = rows.length > pageSize
  const slice = rows.slice(0, pageSize)

  const hashes = await Promise.all(
    slice.map(r => redis.hGetAll(shootoutKey(r.member))),
  )

  const items: ShootoutBrowseItem[] = []
  for (const raw of hashes) {
    if (!raw.id || !raw.postId || !raw.rulesJson || raw.deleted === '1') {
      continue
    }
    let ruleset: RulesetV1 | undefined
    try {
      const checked = validateAndClampRuleset(JSON.parse(raw.rulesJson))
      if (checked.ok) ruleset = checked.ruleset
    } catch {
      ruleset = undefined
    }
    if (!ruleset) continue

    const attempts = Math.max(0, Math.round(Number(raw.attempts ?? 0) || 0))
    const clears = Math.max(0, Math.round(Number(raw.clears ?? 0) || 0))
    const clearRatePct =
      attempts > 0 ? Math.round((clears / attempts) * 100) : 0
    items.push({
      id: raw.id,
      ...(viewer ? {canManage: canManageShootout(viewer, raw)} : {}),
      postId: raw.postId,
      postUrl: raw.postUrl || buildFallbackPostUrl(raw.postId),
      title: raw.title || 'Custom Shootout',
      creatorUsername: raw.creatorUsername || 'player',
      target: ruleset.rules.target,
      attempts,
      clears,
      clearRatePct,
      difficulty: computeShootoutDifficulty(attempts, clearRatePct),
      remixCount: Math.max(0, Math.round(Number(raw.remixCount ?? 0) || 0)),
      parentId: raw.parentId || null,
      parentCreator: raw.parentCreator || null,
      rulesSummary: summarizeRuleset(ruleset),
      shareCode: encodeRulesetCode(ruleset),
      createdAtMs: Math.max(0, Math.round(Number(raw.createdAtMs ?? 0) || 0)),
    })
  }

  return {sort, page: safePage, pageSize, hasMore, items}
}

/** Returns yesterday's most-played custom Shootout for the daily recap comment. */
export async function dbGetMostPlayedShootoutForDay(dayKey: string): Promise<{
  title: string
  creatorUsername: string
  attempts: number
  clearRatePct: number
  postId: string
} | null> {
  const topRows = await redis.zRange(shootoutDayPlaysKey(dayKey), 0, 2, {
    by: 'rank',
    reverse: true,
  })
  for (const row of topRows) {
    const raw = await redis.hGetAll(shootoutKey(row.member))
    if (!raw.id || !raw.postId || !raw.title || raw.deleted === '1') continue
    const dayAttempts = Math.max(1, Math.round(row.score))
    const totalAttempts = Math.max(
      dayAttempts,
      Math.round(Number(raw.attempts ?? 0) || 0),
    )
    const clears = Math.max(0, Math.round(Number(raw.clears ?? 0) || 0))
    return {
      title: raw.title,
      creatorUsername: raw.creatorUsername || 'player',
      attempts: dayAttempts,
      clearRatePct:
        totalAttempts > 0 ? Math.round((clears / totalAttempts) * 100) : 0,
      postId: raw.postId,
    }
  }
  return null
}

/** Mod action: promotes the current Shootout post to be tomorrow's UTC Daily Twist. */
export async function dbModPromoteShootoutForTomorrow(
  t3: T3,
  postData?: JsonObject,
  baseNowMs = Date.now(),
): Promise<
  | {ok: true; targetDayKey: string; title: string; creatorUsername: string}
  | {ok: false; error: string}
> {
  const so = await dbGetShootoutByPost(t3, postData)
  if (!so) {
    return {
      ok: false,
      error: 'Open a custom Shootout post before promoting it!',
    }
  }
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const cal = getLeagueCalendar(effectiveNowMs)
  const tomorrowDayKey = addUtcDays(cal.dayKey, 1)
  const key = promotedTwistKey(tomorrowDayKey)
  await Promise.all([
    redis.set(
      key,
      JSON.stringify({
        shootoutId: so.id,
        postId: t3,
        title: so.title,
        creatorUsername: so.creatorUsername,
        ruleset: so.ruleset,
      }),
    ),
    redis.expire(key, PROMOTED_TWIST_TTL_SEC),
  ])
  return {
    ok: true,
    targetDayKey: tomorrowDayKey,
    title: so.title,
    creatorUsername: so.creatorUsername,
  }
}

/** Returns creator feedback totals across all Shootouts published by `userId`. */
export async function dbGetCreatorShootoutStats(
  userId: string | undefined,
): Promise<CreatorShootoutStats | null> {
  if (!userId) return null
  const myKey = userMyShootoutsKey(userId)
  const rows = await redis.zRange(myKey, 0, MY_SHOOTOUTS_MAX - 1, {
    by: 'rank',
    reverse: true,
  })
  if (rows.length === 0) return null
  await redis.expire(myKey, USER_DATA_RETENTION_TTL_SEC)

  const hashes = await Promise.all(
    rows.map(r => redis.hGetAll(shootoutKey(r.member))),
  )
  let count = 0
  let totalAttempts = 0
  let totalClears = 0
  let latestTitle: string | null = null
  for (const h of hashes) {
    if (!h.id) continue
    count += 1
    if (!latestTitle && h.title) latestTitle = h.title
    totalAttempts += Math.max(0, Math.round(Number(h.attempts ?? 0) || 0))
    totalClears += Math.max(0, Math.round(Number(h.clears ?? 0) || 0))
  }
  if (count === 0) return null
  return {count, totalAttempts, totalClears, latestTitle}
}

// ---------------------------------------------------------------------------
// Tomorrow card
// ---------------------------------------------------------------------------
const TOMORROW_PROJECTION_TTL_SEC = 300

function tomorrowShownKey(userId: string): string {
  return `user:${userId}:tomorrow_shown`
}

function tomorrowProjectionKey(dayKey: string): string {
  return `tomorrow:proj:${dayKey}`
}

/**
 * Tomorrow's pairings, projected from today's standings with the same matchmaking
 * rules the midnight job uses. Cached for 5 minutes so the card is cheap to open.
 */
async function projectTomorrowFixtures(
  dayKey: string,
  effectiveNowMs: number,
): Promise<Record<string, string>> {
  const key = tomorrowProjectionKey(dayKey)
  const cached = await redis.get(key)
  if (cached) {
    try {
      return JSON.parse(cached) as Record<string, string>
    } catch {
      // Fall through and rebuild.
    }
  }
  // For tomorrow's pairing, "yesterday" is today.
  const candidates = await buildFixtureCandidates(dayKey, effectiveNowMs)
  const fixtures = buildDailyFixtures(candidates)
  await redis.set(key, JSON.stringify(fixtures))
  await redis.expire(key, TOMORROW_PROJECTION_TTL_SEC)
  return fixtures
}

/** Everything the Tomorrow card shows. Works for guests (twist and countdown only). */
export async function dbGetTomorrow(
  userId: string | undefined,
  pickedTeam: PickedTeam | null,
  baseNowMs = Date.now(),
): Promise<TomorrowRsp> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const dayKey = getUtcDayKey(effectiveNowMs)
  const tomorrowDayKey = addUtcDays(dayKey, 1)
  const twist = getTwistForWeekday(getUtcDayOfWeek(tomorrowDayKey))

  const [streak, shown] = await Promise.all([
    userId ? dbGetStreakSummary(userId, baseNowMs) : Promise.resolve(null),
    userId ? redis.get(tomorrowShownKey(userId)) : Promise.resolve(undefined),
  ])

  let projected: TomorrowRsp['projected'] = null
  if (pickedTeam) {
    const fixtures = await projectTomorrowFixtures(dayKey, effectiveNowMs)
    const rawOpp = fixtures[pickedTeam.slug]
    if (rawOpp) {
      const isGhost = parseGhostTarget(rawOpp) !== null
      const configs = await resolveTeamConfigs(
        isGhost ? [pickedTeam.slug] : [pickedTeam.slug, rawOpp],
        pickedTeam,
      )
      const yourTeam =
        configs.get(pickedTeam.slug) ??
        buildTeamVisuals(pickedTeam.slug, pickedTeam.name, pickedTeam.iconUrl)
      projected = {
        yourTeam,
        opponent: isGhost
          ? null
          : (configs.get(rawOpp) ?? buildTeamVisuals(rawOpp, undefined, null)),
      }
    }
  }

  const revive = streak
    ? (() => {
        const ready = streak.revives > 0
        return {
          held: streak.revives,
          ready,
          daysToNext: ready
            ? null
            : STREAK_TUNING.reviveEveryDays -
              (streak.count % STREAK_TUNING.reviveEveryDays),
        }
      })()
    : null

  return {
    dayKey,
    tomorrowDayKey,
    twist: {
      id: twist.id,
      name: twist.name,
      dayName: twist.dayName,
      emoji: TWIST_EMOJI[twist.id],
    },
    projected,
    streak: streak
      ? {count: streak.count, freezeLeft: !streak.freezeUsedThisWeek}
      : null,
    revive,
    prediction: null,
    shownToday: shown === dayKey,
    nextDayStartMs: effectiveNowMs + msUntilNextUtcDay(effectiveNowMs),
    updatedAtMs: Date.now(),
  }
}

/** Remembers that the full card was shown today (idempotent, 30-day TTL). */
export async function dbMarkTomorrowShown(
  userId: string,
  baseNowMs = Date.now(),
): Promise<void> {
  const effectiveNowMs = await dbGetEffectiveNowMs(baseNowMs)
  const key = tomorrowShownKey(userId)
  await redis.set(key, getUtcDayKey(effectiveNowMs))
  await redis.expire(key, USER_DATA_RETENTION_TTL_SEC)
}

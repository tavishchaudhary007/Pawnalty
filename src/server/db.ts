import {redis} from '@devvit/web/server'
import type {JsonObject, T1, T3} from '@devvit/web/shared'
import {
  buildTeamVisuals,
  computeMinimumRunDurationMs,
  DAILY_TOP_PLAYERS_LIMIT,
  DEFAULT_TEAMS,
  type LeaderboardEntry,
  type LeaderboardRsp,
  normalizeSubredditInput,
  type PickedTeam,
  PRESET_SUGGESTED_SUBREDDITS,
  SUBREDDIT_CACHE_TTL_SEC,
  sanitizeSubredditIconUrl,
  TEAM_CHANGE_COOLDOWN_MS,
  type TeamConfig,
  type TeamLookupRsp,
  type TeamStanding,
  type TeamSuggestion,
  TOP_PLAYERS_LIMIT,
} from '../shared/api.ts'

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
const USER_DATA_RETENTION_TTL_SEC = 30 * 24 * 60 * 60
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
): Promise<{issuedAtMs: number; expiresAtMs: number}> {
  const key = runTokenKey(t3, token)
  const indexKey = runTokensIndexKey(t3)
  await Promise.all([
    redis
      .hSet(key, {
        userId,
        username,
        postId: t3,
        issuedAtMs: `${nowMs}`,
      })
      .then(() => redis.expire(key, RUN_TOKEN_TTL_SEC)),
    redis
      .hSet(indexKey, {[token]: `${nowMs}`})
      .then(() => redis.expire(indexKey, RUN_TOKEN_TTL_SEC)),
  ])
  return {
    issuedAtMs: nowMs,
    expiresAtMs: nowMs + RUN_TOKEN_TTL_SEC * 1000,
  }
}

export type ConsumeRunTokenResult =
  | {ok: true}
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

  const issuedAtMs = Number(record.issuedAtMs)
  const minDurationMs = computeMinimumRunDurationMs(streak)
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
  return {ok: true}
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
  const [recordedDates, recordedRunTokens] = await Promise.all([
    redis.hGetAll(dailyDatesKey(t3)),
    redis.hGetAll(runTokensIndexKey(t3)),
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
    ...runKeys,
    ...[...dayKeys].map(day => dailyBestKey(t3, day)),
  ]
  await redis.del(...keysToDelete)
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
      iconUrl: stored.team.iconUrl,
    }
    tasks.push(redis.hSet(TEAM_META_KEY, {[slug]: JSON.stringify(meta)}))
  }
  await Promise.all(tasks)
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
      iconUrl: pickedTeam.iconUrl,
    }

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

/**
 * Adds a completed shootout streak to the team total and user career total,
 * and updates personal best, total goals, and daily best sorted sets.
 */
export async function dbRecordScore(
  t3: T3,
  username: string,
  teamId: string,
  streak: number,
  userId?: string,
  nowMs = Date.now(),
): Promise<{
  best: number
  userTotalGoals: number
  isNewBest: boolean
  teamTotal: number
}> {
  const dayKey = utcDayKey(nowMs)
  const todayKey = dailyBestKey(t3, dayKey)
  const [teamTotal, userTotalGoals, prevBest, prevDailyBest] =
    await Promise.all([
      redis.hIncrBy(teamTotalsKey(t3), teamId, streak),
      redis.hIncrBy(userTotalsKey(t3), username, streak),
      redis.zScore(playerBestKey(t3), username),
      redis.zScore(todayKey, username),
      redis.hSet(userTeamsKey(t3), {[username]: teamId}),
      redis.hSet(userActivityKey(t3), {[username]: `${nowMs}`}),
      redis.hSet(dailyDatesKey(t3), {[dayKey]: '1'}),
    ])

  const isNewBest = prevBest === undefined || streak > prevBest
  const best = isNewBest ? streak : prevBest
  const isNewDailyBest = prevDailyBest === undefined || streak > prevDailyBest

  const zsetWrites: Promise<unknown>[] = [
    redis.zAdd(playerTotalGoalsKey(t3), {
      member: username,
      score: userTotalGoals,
    }),
    redis.expire(dailyDatesKey(t3), DAILY_BEST_TTL_SEC),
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
  if (isNewDailyBest) {
    zsetWrites.push(
      redis
        .zAdd(todayKey, {member: username, score: streak})
        .then(() => redis.expire(todayKey, DAILY_BEST_TTL_SEC)),
    )
  }
  await Promise.all(zsetWrites)

  return {best, userTotalGoals, isNewBest, teamTotal}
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

  const allSlugs = [...slugSet]
  const metaRaw = await readHashFields(TEAM_META_KEY, allSlugs)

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
      goals: Math.max(0, Number(totals[slug] ?? 0) || 0),
      members: memberCountBySlug.get(slug) ?? 0,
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
      best: maxSlice.userScore ?? 0,
      totalGoals: Math.max(0, Number(userTotalStr ?? 0) || 0),
      rank: maxSlice.userRank,
      totalGoalsRank: totalSlice.userRank,
      dailyBest: dailySlice.userScore ?? 0,
      dailyRank: dailySlice.userRank,
    },
    updatedAtMs: Date.now(),
  }
}

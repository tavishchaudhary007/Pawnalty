import {redis} from '@devvit/web/server'
import type {JsonObject, T3} from '@devvit/web/shared'
import {
  buildTeamVisuals,
  DAILY_TOP_PLAYERS_LIMIT,
  DEFAULT_TEAMS,
  type LeaderboardEntry,
  type LeaderboardRsp,
  normalizeSubredditInput,
  normalizeTeamConfig,
  type PickedTeam,
  PRESET_SUGGESTED_SUBREDDITS,
  SUBREDDIT_CACHE_TTL_SEC,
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

const DAILY_BEST_TTL_SEC = 48 * 60 * 60

function userPickedTeamKey(userId: string): string {
  return `user:${userId}:team`
}

function subredditCacheKey(slug: string): string {
  return `sub:cache:${slug}`
}

const TEAM_MEMBERS_KEY = 'teams:members'
const TEAM_META_KEY = 'teams:meta'

type StoredTeamMeta = {
  name: string
  iconUrl: string | null
}

function parseTeamArray(value: unknown): TeamConfig[] | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const valid = value.every(
    item =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as TeamConfig).id === 'string' &&
      typeof (item as TeamConfig).name === 'string',
  )
  if (!valid) return null
  return value.map((item, idx) =>
    normalizeTeamConfig(item as Partial<TeamConfig>, idx),
  )
}

function parseTeamMeta(raw: string | null | undefined): StoredTeamMeta | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredTeamMeta>
    if (typeof parsed.name !== 'string' || !parsed.name) return null
    return {
      name: parsed.name,
      iconUrl: typeof parsed.iconUrl === 'string' ? parsed.iconUrl : null,
    }
  } catch {
    return null
  }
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

/** Resolves any legacy post-level teams (or defaults). */
export async function dbGetPostTeams(
  t3: T3,
  postData: JsonObject | undefined,
): Promise<TeamConfig[]> {
  if (postData) {
    const fromPostData = parseTeamArray(postData.teams)
    if (fromPostData) return fromPostData
  }

  const raw = await redis.get(teamsConfigKey(t3))
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw)
      const fromRedis = parseTeamArray(parsed)
      if (fromRedis) return fromRedis
    } catch {
      // Ignore malformed stored JSON and fall back to defaults.
    }
  }

  return [...DEFAULT_TEAMS]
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

/** Reads a cached subreddit lookup result from Redis (if still valid within 24h TTL). */
export async function dbGetCachedSubredditLookup(
  slug: string,
): Promise<TeamLookupRsp | null> {
  const raw = await redis.get(subredditCacheKey(slug))
  if (!raw) return null
  try {
    return JSON.parse(raw) as TeamLookupRsp
  } catch {
    return null
  }
}

/** Caches a subreddit lookup result in Redis for 24 hours. */
export async function dbSetCachedSubredditLookup(
  slug: string,
  result: TeamLookupRsp,
): Promise<void> {
  const key = subredditCacheKey(slug)
  const tasks: Promise<unknown>[] = [
    redis
      .set(key, JSON.stringify(result))
      .then(() => redis.expire(key, SUBREDDIT_CACHE_TTL_SEC)),
  ]
  if (result.valid) {
    const meta: StoredTeamMeta = {
      name: result.team.name,
      iconUrl: result.team.iconUrl,
    }
    tasks.push(redis.hSet(TEAM_META_KEY, {[slug]: JSON.stringify(meta)}))
  }
  await Promise.all(tasks)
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
    redis.set(userPickedTeamKey(userId), JSON.stringify(pickedTeam)),
    redis.hSet(TEAM_META_KEY, {[pickedTeam.slug]: JSON.stringify(meta)}),
    redis.hSet(userTeamsKey(t3), {[username]: pickedTeam.slug}),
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
}

/** Returns popular player-picked teams (descending) merged with safe presets. */
export async function dbGetTeamSuggestions(): Promise<TeamSuggestion[]> {
  const popularRows = await redis.zRange(TEAM_MEMBERS_KEY, 0, 29, {
    by: 'rank',
    reverse: true,
  })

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

  const metaRaw =
    allSlugs.length > 0 ? await redis.hMGet(TEAM_META_KEY, allSlugs) : []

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

/** Persists the user's selected team in Redis for this post. */
export async function dbSetUserTeam(
  t3: T3,
  username: string,
  teamId: string,
): Promise<void> {
  await redis.hSet(userTeamsKey(t3), {[username]: teamId})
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
): Promise<{
  best: number
  userTotalGoals: number
  isNewBest: boolean
  teamTotal: number
}> {
  const todayKey = dailyBestKey(t3)
  const [teamTotal, userTotalGoals, prevBest, prevDailyBest] =
    await Promise.all([
      redis.hIncrBy(teamTotalsKey(t3), teamId, streak),
      redis.hIncrBy(userTotalsKey(t3), username, streak),
      redis.zScore(playerBestKey(t3), username),
      redis.zScore(todayKey, username),
      redis.hSet(userTeamsKey(t3), {[username]: teamId}),
    ])

  const isNewBest = prevBest === undefined || streak > prevBest
  const best = isNewBest ? streak : prevBest
  const isNewDailyBest = prevDailyBest === undefined || streak > prevDailyBest

  const zsetWrites: Promise<unknown>[] = [
    redis.zAdd(playerTotalGoalsKey(t3), {
      member: username,
      score: userTotalGoals,
    }),
  ]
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
  const todayKey = dailyBestKey(t3)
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

  const allPlayerNames = [
    ...new Set([
      ...maxSlice.rows.map(r => r.member),
      ...totalSlice.rows.map(r => r.member),
      ...dailySlice.rows.map(r => r.member),
    ]),
  ]
  const teamValues =
    allPlayerNames.length > 0
      ? await redis.hMGet(userTeamsKey(t3), allPlayerNames)
      : []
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
  const metaRaw =
    allSlugs.length > 0 ? await redis.hMGet(TEAM_META_KEY, allSlugs) : []

  const teamStandings: TeamStanding[] = allSlugs.map((slug, idx) => {
    const meta = parseTeamMeta(metaRaw[idx])
    const presetDefault = DEFAULT_TEAMS.find(t => t.id === slug)
    const displayName =
      pickedTeam && pickedTeam.slug === slug
        ? pickedTeam.name
        : (meta?.name ?? presetDefault?.name)
    const iconUrl =
      pickedTeam && pickedTeam.slug === slug
        ? pickedTeam.iconUrl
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

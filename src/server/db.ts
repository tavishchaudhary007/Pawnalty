import {redis} from '@devvit/web/server'
import type {JsonObject, T3} from '@devvit/web/shared'
import {
  DEFAULT_TEAMS,
  type LeaderboardEntry,
  type LeaderboardRsp,
  normalizeTeamConfig,
  type TeamConfig,
  type TeamStanding,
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

/** Saves the post creator's 4 chosen teams and post title in Redis. */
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

/** Resolves the 4 teams configured for this post (postData -> Redis -> defaults). */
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

/** Matches a submitted team identifier against the post's 4 teams (by ID or name). */
export async function dbResolveTeam(
  t3: T3,
  rawTeam: string,
  postData: JsonObject | undefined,
): Promise<TeamConfig | undefined> {
  const needle = rawTeam.trim().toLowerCase()
  if (!needle) return undefined

  const teams = await dbGetPostTeams(t3, postData)
  return teams.find(
    team =>
      team.id.toLowerCase() === needle || team.name.toLowerCase() === needle,
  )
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
 * and updates the user's personal best if beaten.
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
  const [teamTotal, userTotalGoals, prevBest] = await Promise.all([
    redis.hIncrBy(teamTotalsKey(t3), teamId, streak),
    redis.hIncrBy(userTotalsKey(t3), username, streak),
    redis.zScore(playerBestKey(t3), username),
    redis.hSet(userTeamsKey(t3), {[username]: teamId}),
  ])

  const isNewBest = prevBest === undefined || streak > prevBest
  const best = isNewBest ? streak : prevBest

  if (isNewBest) {
    await redis.zAdd(playerBestKey(t3), {member: username, score: streak})
  }

  return {best, userTotalGoals, isNewBest, teamTotal}
}

/** Fetches team standings, top 10 personal leaderboard, and current user summary. */
export async function dbGetLeaderboard(
  t3: T3,
  username: string | undefined,
  postData: JsonObject | undefined,
): Promise<LeaderboardRsp> {
  const [teams, totals, topRows, selectedTeamId, userBest, userTotalStr] =
    await Promise.all([
      dbGetPostTeams(t3, postData),
      redis.hGetAll(teamTotalsKey(t3)),
      redis.zRange(playerBestKey(t3), 0, 9, {by: 'rank', reverse: true}),
      username
        ? redis.hGet(userTeamsKey(t3), username)
        : Promise.resolve(undefined),
      username
        ? redis.zScore(playerBestKey(t3), username)
        : Promise.resolve(undefined),
      username
        ? redis.hGet(userTotalsKey(t3), username)
        : Promise.resolve(undefined),
    ])

  const teamByPlayer =
    topRows.length > 0
      ? await redis.hMGet(
          userTeamsKey(t3),
          topRows.map(row => row.member),
        )
      : []

  const teamStandings: TeamStanding[] = teams.map(team => ({
    ...team,
    goals: Math.max(0, Number(totals[team.id] ?? 0) || 0),
  }))

  const players: LeaderboardEntry[] = topRows.map((row, idx) => ({
    username: row.member,
    best: row.score,
    teamId: teamByPlayer[idx] ?? null,
  }))

  return {
    teams: teamStandings,
    players,
    user: {
      username: username ?? null,
      selectedTeamId: selectedTeamId ?? null,
      best: userBest ?? 0,
      totalGoals: Math.max(0, Number(userTotalStr ?? 0) || 0),
    },
    updatedAtMs: Date.now(),
  }
}

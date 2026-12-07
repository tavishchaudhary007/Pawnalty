/** Maximum allowed streak (exclusive), enforced by server validation. */
export const MAX_STREAK_EXCLUSIVE = 500

/** Number of players shown on the Results leaderboard. */
export const TOP_PLAYERS_LIMIT = 20

/** Number of players shown on Today's Top Players side panel. */
export const DAILY_TOP_PLAYERS_LIMIT = 10

/** Maximum allowed optional commentary length on shared score comments. */
export const MAX_SHARE_COMMENT_LEN = 180

/** 24-hour cooldown between team changes (in milliseconds). */
export const TEAM_CHANGE_COOLDOWN_MS = 24 * 60 * 60 * 1000

/** 24-hour TTL for cached subreddit lookups in Redis (in seconds). */
export const SUBREDDIT_CACHE_TTL_SEC = 24 * 60 * 60

/** Safe preset subreddit suggestions shown alongside popular player-picked teams. */
export const PRESET_SUGGESTED_SUBREDDITS: readonly string[] = [
  'memes',
  'gaming',
  'aww',
  'AskReddit',
  'cricket',
  'soccer',
  'pics',
  'todayilearned',
]

/** All 6 original dog goalkeeper breeds. */
export type DogBreed =
  | 'hound'
  | 'bulldog'
  | 'dachshund'
  | 'husky'
  | 'pug'
  | 'corgi'

/** Original round crest motifs (no country flags). */
export type CrestStyle = 'flame' | 'star' | 'crown' | 'diamond'

/** Minimum goal target for Ghost League fixtures. */
export const GHOST_MIN_TARGET = 10

/** Number of days in a weekly Monday–Sunday League season. */
export const LEAGUE_SEASON_DAYS = 7

/** Number of top teams shown in the League table before appending your team row. */
export const LEAGUE_TABLE_LIMIT = 10

export type PlayMode = 'classic' | 'league'

export type LeagueTeamRecord = {
  p: number
  w: number
  d: number
  l: number
  gf: number
  ga: number
  pts: number
}

export type LeagueStandingRow = LeagueTeamRecord & {
  rank: number
  gd: number
  team: TeamConfig
}

export type LeagueFixture = {
  dayKey: string
  isGhost: boolean
  yourTeam: TeamConfig
  yourGoals: number
  opponentTeam: TeamConfig | null
  opponentGoals: number
  ghostTarget: number | null
}

export type HallOfFameEntry = {
  rank: number
  team: TeamConfig
  titles: number
}

export type LeagueSnapshot = {
  season: number
  dayOfWeek: number
  dayKey: string
  secondsToFullTime: number
  remainingFixtures: number
  fixture: LeagueFixture | null
  standings: LeagueStandingRow[]
  userTeamRow: LeagueStandingRow | null
  hallOfFame: HallOfFameEntry[]
}

/** Team visual & identity config. */
export type TeamConfig = {
  id: string
  name: string
  color: string
  accent: string
  breed: DogBreed
  crestStyle: CrestStyle
  iconUrl?: string | null
}

/** Live team score standing for the team leaderboard. */
export type TeamStanding = TeamConfig & {
  goals: number
  members?: number
}

/** A user's saved subreddit team. */
export type PickedTeam = {
  slug: string
  name: string
  iconUrl: string | null
  color: string
  accent: string
  crestStyle: CrestStyle
  chosenAtMs: number
}

/** Subreddit suggestion shown under the team picker search field. */
export type TeamSuggestion = {
  slug: string
  name: string
  iconUrl: string | null
  color: string
  accent: string
  crestStyle: CrestStyle
  members: number
  isPreset: boolean
}

/** Single row in the Top 10 personal streak leaderboard. */
export type LeaderboardEntry = {
  username: string
  best: number
  teamId: string | null
}

/** Authenticated (or guest) player snapshot returned to the client. */
export type UserSummary = {
  username: string | null
  selectedTeamId: string | null
  pickedTeam: PickedTeam | null
  nextChangeAtMs: number | null
  best: number
  totalGoals: number
  rank: number | null
  totalGoalsRank: number | null
  dailyBest: number
  dailyRank: number | null
}

/** Generic error payload returned by all endpoints. */
export type ErrorRsp = {
  error: string
  status: number
  nextChangeAtMs?: number
}

/** Initial payload loaded by Launch Banner, Game Menu, and Play Screen. */
export type GameInitRsp = {
  teams: TeamStanding[]
  players: LeaderboardEntry[]
  totalGoalsPlayers: LeaderboardEntry[]
  dailyPlayers: LeaderboardEntry[]
  user: UserSummary
  postTitle: string
  subredditName?: string | null
  subscribedSubreddit?: boolean
  league?: LeagueSnapshot
  updatedAtMs: number
}

/** Response for `GET /api/team/lookup?name=...`. */
export type TeamLookupRsp =
  | {
      valid: true
      team: Omit<PickedTeam, 'chosenAtMs'>
    }
  | {
      valid: false
      slug: string
      reason: string
    }

/** Response for `GET /api/team/suggestions`. */
export type TeamSuggestionsRsp = {
  suggestions: TeamSuggestion[]
}

/** Request/response for `POST /api/team/pick`. */
export type PickTeamReq = {
  subreddit: string
}
export type PickTeamRsp = {
  pickedTeam: PickedTeam
  nextChangeAtMs: number
  teams: TeamStanding[]
  league?: LeagueSnapshot
}

/** Response for `POST /api/run/start` issuing a single-use server run session token. */
export type StartRunRsp = {
  runToken: string
  issuedAtMs: number
  expiresAtMs: number
}

/** Request/response for `POST /api/score` after a shootout ends. */
export type SubmitScoreReq = {
  team: string
  streak: number
  runToken: string
}
export type SubmitScoreRsp = {
  streak: number
  best: number
  userTotalGoals: number
  userRank: number | null
  userTotalGoalsRank: number | null
  userDailyBest: number
  userDailyRank: number | null
  isNewBest: boolean
  teamTotal: number
  teams: TeamStanding[]
  players: LeaderboardEntry[]
  totalGoalsPlayers: LeaderboardEntry[]
  dailyPlayers: LeaderboardEntry[]
  league?: LeagueSnapshot
  updatedAtMs: number
}

/** Response for `GET /api/league`. */
export type LeagueRsp = LeagueSnapshot

/** Response for `GET /api/leaderboard`. */
export type LeaderboardRsp = {
  teams: TeamStanding[]
  players: LeaderboardEntry[]
  totalGoalsPlayers: LeaderboardEntry[]
  dailyPlayers: LeaderboardEntry[]
  user: UserSummary
  league?: LeagueSnapshot
  updatedAtMs: number
}

/** Request/response to post a share comment on the Reddit post. */
export type ShareScoreReq = {
  team: string
  streak: number
  comment?: string
}
export type ShareScoreRsp = {
  commentId: string
  text: string
  replyTarget: 'pinned' | 'post'
}

/** Response for `POST /api/subreddit/subscribe`. */
export type SubscribeSubredditRsp = {
  subscribed: boolean
  subredditName: string
}

/** Form values submitted by a moderator/creator when making a new match post. */
export type CreateMatchFormValues = {
  title?: string
  team1?: string
  team2?: string
  team3?: string
  team4?: string
}

const ALL_BREEDS: readonly DogBreed[] = [
  'hound',
  'bulldog',
  'dachshund',
  'husky',
  'pug',
  'corgi',
]

const ALL_CRESTS: readonly CrestStyle[] = ['flame', 'star', 'crown', 'diamond']

const SUBREDDIT_PALETTE: readonly {color: string; accent: string}[] = [
  {color: '#f4402c', accent: '#ff9689'},
  {color: '#19b5a5', accent: '#7feae0'},
  {color: '#ffc83d', accent: '#ffe89a'},
  {color: '#5b4bff', accent: '#b4adff'},
  {color: '#22c55e', accent: '#86efac'},
  {color: '#ec4899', accent: '#f9a8d4'},
  {color: '#f97316', accent: '#fdba74'},
  {color: '#0ea5e9', accent: '#7dd3fc'},
]

/** Default 4 rival subreddits if the post creator does not override them. */
export const DEFAULT_TEAMS: readonly TeamConfig[] = [
  {
    id: 'memes',
    name: 'r/memes',
    color: '#f4402c',
    accent: '#ff9689',
    breed: 'hound',
    crestStyle: 'flame',
  },
  {
    id: 'gaming',
    name: 'r/gaming',
    color: '#19b5a5',
    accent: '#7feae0',
    breed: 'bulldog',
    crestStyle: 'star',
  },
  {
    id: 'aww',
    name: 'r/aww',
    color: '#ffc83d',
    accent: '#ffe89a',
    breed: 'husky',
    crestStyle: 'crown',
  },
  {
    id: 'askreddit',
    name: 'r/AskReddit',
    color: '#5b4bff',
    accent: '#b4adff',
    breed: 'corgi',
    crestStyle: 'diamond',
  },
]

function hashString(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * Normalizes user-entered subreddit text ("cricket", "r/cricket", "/r/cricket")
 * into a lowercase bare subreddit slug, or returns null if syntax is invalid.
 */
export function normalizeSubredditInput(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^\/+/, '')
    .replace(/^r\//i, '')
    .replace(/\/+$/, '')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_]{1,20}$/.test(cleaned)) {
    return null
  }
  return cleaned.toLowerCase()
}

/** Normalizes and validates a Reddit subreddit icon URL (`&amp;` unescape, protocol upgrade). */
export function sanitizeSubredditIconUrl(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') return null
  let url = raw.trim().replaceAll('&amp;', '&')
  if (!url) return null
  if (url.startsWith('//')) {
    url = `https:${url}`
  }
  return /^https?:\/\//i.test(url) ? url : null
}

/** Formats a bare subreddit name into `r/Name` display form. */
export function formatSubredditDisplay(nameWithoutPrefix: string): string {
  const clean = nameWithoutPrefix
    .trim()
    .replace(/^\/+/, '')
    .replace(/^r\//i, '')
  return `r/${clean}`
}

/** Builds deterministic colors, crest, and keeper breed for any subreddit slug. */
export function buildTeamVisuals(
  slug: string,
  displayName?: string,
  iconUrl: string | null = null,
): TeamConfig {
  const preset = DEFAULT_TEAMS.find(t => t.id === slug)
  const h = hashString(slug)
  const pal = preset ??
    SUBREDDIT_PALETTE[h % SUBREDDIT_PALETTE.length] ?? {
      color: '#f4402c',
      accent: '#ff9689',
    }
  const crestStyle =
    preset?.crestStyle ?? ALL_CRESTS[(h >>> 3) % ALL_CRESTS.length] ?? 'star'
  const breed =
    preset?.breed ?? ALL_BREEDS[(h >>> 6) % ALL_BREEDS.length] ?? 'hound'

  return {
    id: slug,
    name: displayName || preset?.name || `r/${slug}`,
    color: pal.color,
    accent: pal.accent,
    breed,
    crestStyle,
    iconUrl: sanitizeSubredditIconUrl(iconUrl),
  }
}

/** Formats a goal total in short form for the in-play HUD (e.g. `7.44M`, `12.4K`, `420`). */
export function formatShortGoals(total: number): string {
  const n = Math.max(0, Math.floor(total))
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
  }
  if (n >= 10_000) {
    return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(2).replace(/\.?0+$/, '')}K`
  }
  return `${n}`
}

/** Formats a goal total with full thousands separators (`7,439,576`). */
export function formatFullGoals(total: number): string {
  return Math.max(0, Math.floor(total)).toLocaleString('en-US')
}

/** Formats the League summary line shown on the Game Over overlay in League mode. */
export function formatLeagueGameOverLine(
  streak: number,
  fixture: LeagueFixture | null,
  fallbackTeamName = 'your team',
): string {
  const runGoals = Math.max(0, Math.floor(streak))
  if (!fixture) {
    return runGoals > 0 ? `+${runGoals} for ${fallbackTeamName}` : ''
  }

  const prefix =
    runGoals > 0
      ? `+${runGoals} for ${fixture.yourTeam.name}. `
      : `${fixture.yourTeam.name}: `
  const diff = fixture.yourGoals - fixture.opponentGoals
  if (diff > 0) {
    return `${prefix}You're ${formatFullGoals(diff)} ahead${fixture.isGhost ? ' of Ghost' : ''}`
  }
  if (diff < 0) {
    return `${prefix}You're ${formatFullGoals(Math.abs(diff))} behind${fixture.isGhost ? ' Ghost' : ''}`
  }
  return `${prefix}All square (${formatFullGoals(fixture.yourGoals)}–${formatFullGoals(fixture.opponentGoals)})`
}

/** Validates that a streak is a positive integer strictly under 500. */
export function isValidStreak(streak: unknown): streak is number {
  return (
    typeof streak === 'number' &&
    Number.isInteger(streak) &&
    streak > 0 &&
    streak < MAX_STREAK_EXCLUSIVE
  )
}

/**
 * Computes minimum plausible shootout run duration in milliseconds for `streak` goals,
 * derived from minimum ball flight time (0.38s/goal) with async run-start grace.
 */
export function computeMinimumRunDurationMs(streak: number): number {
  if (!Number.isFinite(streak) || streak <= 0) return 0
  return Math.max(250, streak * 320 - 400)
}

/** Sanitizes optional player commentary attached to a shared score comment. */
export function sanitizeShareNote(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let cleaned = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) {
      cleaned += ' '
    } else {
      cleaned += raw[i]
    }
  }
  const collapsed = cleaned.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= MAX_SHARE_COMMENT_LEN) return collapsed
  return collapsed.slice(0, MAX_SHARE_COMMENT_LEN).trimEnd()
}

/** Formats the Reddit comment posted when sharing a streak score. */
export function formatShareComment(
  streak: number,
  teamName: string,
  note?: string,
): string {
  const cleanNote = sanitizeShareNote(note)
  if (cleanNote) {
    return `⚽ ${streak} in a row for ${teamName}!\n\n${cleanNote}`
  }
  return `⚽ ${streak} in a row for ${teamName}! Can you beat me?`
}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  Init: 'api/init',
  LookupTeam: 'api/team/lookup',
  TeamSuggestions: 'api/team/suggestions',
  PickTeam: 'api/team/pick',
  StartRun: 'api/run/start',
  Score: 'api/score',
  Leaderboard: 'api/leaderboard',
  League: 'api/league',
  Share: 'api/share',
  Subscribe: 'api/subreddit/subscribe',
  OnAppInstall: 'internal/on/app/install',
  OnPostDelete: 'internal/on/post/delete',
  OnCommentDelete: 'internal/on/comment/delete',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnMenuLeagueMatchmaking: 'internal/on/menu/league-matchmaking',
  OnSchedulerLeagueDaily: 'internal/scheduler/league-daily',
  OnFormCreateMatch: 'internal/on/form/create-match',
} as const

export const EndpointMethod = {
  [Endpoint.Init]: 'GET',
  [Endpoint.LookupTeam]: 'GET',
  [Endpoint.TeamSuggestions]: 'GET',
  [Endpoint.PickTeam]: 'POST',
  [Endpoint.StartRun]: 'POST',
  [Endpoint.Score]: 'POST',
  [Endpoint.Leaderboard]: 'GET',
  [Endpoint.League]: 'GET',
  [Endpoint.Share]: 'POST',
  [Endpoint.Subscribe]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnPostDelete]: 'POST',
  [Endpoint.OnCommentDelete]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnMenuLeagueMatchmaking]: 'POST',
  [Endpoint.OnSchedulerLeagueDaily]: 'POST',
  [Endpoint.OnFormCreateMatch]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}

import type {MarketLiveUpdate} from './market.ts'
import {
  computeRulesetMinimumRunDurationMs,
  type RulesetV1,
  type ShootoutDifficulty,
} from './ruleset.ts'
import type {TwistConfig, TwistId} from './twists.ts'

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

export type PlayMode =
  | 'classic'
  | 'league'
  | 'challenge'
  | 'shootout'
  | 'shootout_test'

export type MilestoneRingTier =
  | 'none'
  | 'bronze'
  | 'silver'
  | 'gold'
  | 'diamond'
  | 'ruby'
  | 'emerald'
  | 'cosmic'

export type MilestoneRingInfo = {
  tier: MilestoneRingTier
  /** Label of current achieved milestone (e.g. `1K`, `1B`, `10B`, `100B`). */
  label: string | null
  /** Number plate shown alongside cosmic ring when lifetime goals >= 10B. */
  plate: string | null
}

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
  mvpUsername?: string | null
}

export type GoldenBootLeader = {
  username: string
  teamId: string | null
  teamName: string | null
  team: TeamConfig | null
  goals: number
}

export type PlayerHonours = {
  playerOfTheDay: string | null
  goldenBoot: GoldenBootLeader | null
  teamMvpUsername: string | null
  teamMvpGoals: number
  isUserTeamMvp: boolean
}

export type StreakSummary = {
  count: number
  freezeUsedThisWeek: boolean
  freezeJustUsed: boolean
  freezeProtected: boolean
  revives: number
  lastPlayDay: string | null
}

export type ChallengeSummary = {
  dayKey: string
  twist: TwistConfig
  ruleset?: RulesetV1
  bestScore: number
  cleared: boolean
  promotedFrom?: {
    shootoutId: string
    title: string
    creatorUsername: string
    postId: string
  } | null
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
  honours?: PlayerHonours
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
  /** Weekly league championship titles (`★N`). */
  stars?: number
  /** Global lifetime goals (used for milestone ring). */
  lifetimeGoals?: number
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
  streak?: StreakSummary
  challenge?: ChallengeSummary
  shootoutPost?: ShootoutSummary | null
  creatorStats?: CreatorShootoutStats | null
  playInfoDismissed?: boolean
  /** The player's Reddit avatar (snoovatar), when they have one. */
  avatarUrl?: string | null
  updatedAtMs: number
}

export type ShootoutLeaderboardEntry = {
  rank: number
  username: string
  score: number
  cleared: boolean
}

export type ShootoutPostData = {
  kind: 'shootout'
  shootoutId: string
  postTitle: string
  ruleset: RulesetV1
}

export type ShootoutSummary = {
  id: string
  postId: string
  /** Link to the shootout's own Reddit post (comments and sharing). */
  postUrl?: string
  /** True once the creator or a mod deleted it. Only a tombstone is left. */
  deleted?: boolean
  /** Computed on the server for the viewer: may edit or delete this shootout. */
  canManage?: boolean
  /** Set on an old version when its creator published an updated one. */
  updatedVersion?: {id: string; postUrl: string} | null
  creatorUsername: string
  title: string
  ruleset: RulesetV1
  shareCode?: string
  difficulty?: ShootoutDifficulty
  creatorBest: number
  attempts: number
  clears: number
  clearRatePct: number
  parentId?: string | null
  parentTitle?: string | null
  parentCreator?: string | null
  parentPostUrl?: string | null
  remixCount: number
  createdAtMs: number
  userBest?: number
  userCleared?: boolean
  top10: ShootoutLeaderboardEntry[]
}

export type ShootoutBrowseSort = 'hot' | 'new' | 'brutal'

export type ShootoutBrowseItem = {
  id: string
  /** Computed on the server for the viewer. */
  canManage?: boolean
  postId: string
  postUrl: string
  title: string
  creatorUsername: string
  target: number
  attempts: number
  clears: number
  clearRatePct: number
  difficulty: ShootoutDifficulty
  remixCount: number
  parentId: string | null
  parentCreator: string | null
  rulesSummary: string
  shareCode: string
  createdAtMs: number
}

export type ShootoutBrowseRsp = {
  sort: ShootoutBrowseSort
  page: number
  pageSize: number
  hasMore: boolean
  items: ShootoutBrowseItem[]
}

export const SHOOTOUT_BROWSE_PAGE_SIZE = 20

export type CreatorShootoutStats = {
  count: number
  totalAttempts: number
  totalClears: number
  latestTitle: string | null
}

export type CreateShootoutReq = {
  name: string
  ruleset: RulesetV1
  parentId?: string
}

export type CreateShootoutRsp = {
  shootout: ShootoutSummary
  postUrl: string
}

export type DismissPlayInfoRsp = {
  dismissed: true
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

/** Request/response for `POST /api/run/start` issuing a single-use server run session token. */
export type StartRunReq = {
  mode?: PlayMode
  /** Play this shootout in place (Browse), instead of the one tied to this post. */
  shootoutId?: string
  twistId?: TwistId
  ruleset?: RulesetV1
}
export type StartRunRsp = {
  runToken: string
  mode: PlayMode
  twistId?: TwistId
  ruleset?: RulesetV1
  revivesAvailable: number
  issuedAtMs: number
  expiresAtMs: number
}

/** Request/response for `POST /api/revive/consume`. */
export type ConsumeReviveReq = {
  runToken: string
}
export type ConsumeReviveRsp = {
  ok: true
  revivesLeft: number
}

/** Request/response for `POST /api/score` after a shootout ends. */
export type SubmitScoreReq = {
  team: string
  streak: number
  runToken: string
  /** Optional Challenge points (differs from `streak` only on Golden Ball Sunday). */
  challengePoints?: number
}
export type SubmitScoreRsp = {
  streak: number
  challengePoints?: number
  challengeClearedNow?: boolean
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
  streakSummary?: StreakSummary
  challenge?: ChallengeSummary
  shootoutPost?: ShootoutSummary | null
  shootoutVerifiedForBuilder?: boolean
  unlockedRevive?: boolean
  streakCelebrationDay?: number | null
  eventId?: string
  updatedAtMs: number
}

export const GLOBAL_REALTIME_CHANNEL = 'pawnalty_scores_global'

/**
 * Opaque, non-reversible tag of a run token (FNV-1a). Sent on per-goal live updates so a
 * client can recognise its own goals without the token itself ever leaving the server.
 */
export function runTag(token: string): string {
  let hash = 2166136261
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

/** Rows requested per "Also live today" page. */
export const LIVE_MATCHES_PAGE_SIZE = 20
/** Collapsed "Also live today" row count. */
export const LIVE_MATCHES_COLLAPSED_ROWS = 3

/** Compact live score for one match, sent over realtime (ids and goals only). */
export type LiveMatchScore = {
  /** Stable id: `teamA|teamB` (slugs sorted) or `team|ghost`. */
  id: string
  a: string
  /** Opponent slug, or null for a Ghost opponent. */
  b: string | null
  ga: number
  gb: number
}

/** One row of the "Also live today" list. */
export type LiveMatchRow = {
  id: string
  teamA: TeamConfig
  /** Null when the opponent is a Ghost. */
  teamB: TeamConfig | null
  goalsA: number
  goalsB: number
  /** Fan Points market summary. Absent for Ghost matches or when the market is off. */
  market?: {
    /** Real FP per outcome: A win, draw, B win. */
    pools: [number, number, number]
    lockAtMs: number
  }
}

/** Ranking value: closest score first, then most total goals. Lower sorts first. */
export function liveMatchRankScore(ga: number, gb: number): number {
  const total = Math.min(999_999, Math.max(0, ga + gb))
  return Math.abs(ga - gb) * 1_000_000 + (999_999 - total)
}

/** Builds the stable id for a match. */
export function liveMatchId(a: string, b: string | null): string {
  if (b === null) return `${a}|ghost`
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

/** Response for `GET /api/matches/today`. */
export type MatchesTodayRsp = {
  dayKey: string
  /** All of today's matches, including the player's own. */
  total: number
  /** The player's own match, or null when logged out or no fixture. */
  mine: LiveMatchRow | null
  rows: LiveMatchRow[]
  /** Offset for the next page, or null when finished. */
  nextCursor: number | null
  updatedAtMs: number
}

/** Realtime broadcast pushed to connected clients whenever a player scores, picks a team, or cron advances. */
export type LiveScoreRealtimeMsg =
  | {
      type: 'score_update'
      eventId: string
      postId?: string
      teamId: string
      teamTotal: number
      teams: TeamStanding[]
      players?: LeaderboardEntry[]
      totalGoalsPlayers?: LeaderboardEntry[]
      dailyPlayers?: LeaderboardEntry[]
      dayKey?: string
      teamDayGoals?: number
      honours?: PlayerHonours
      /** Live score of the scoring team's match today (feeds "Also live today"). */
      match?: LiveMatchScore
      /**
       * Set on a per-goal update: an opaque tag of the run that scored it, so that run's
       * own client can tell its own goal from a teammate's. Not the run token itself.
       */
      runTag?: string
      updatedAtMs: number
    }
  | {
      type: 'team_pick'
      eventId: string
      teams: TeamStanding[]
      updatedAtMs: number
    }
  | {
      type: 'market_update'
      eventId: string
      update: MarketLiveUpdate
      updatedAtMs: number
    }
  | {
      type: 'league_sync'
      eventId: string
      updatedAtMs: number
    }

/** Builds a Devvit-compliant realtime channel name (letters, digits, underscores only). */
export function getPostRealtimeChannel(postId: string): string {
  const safe = postId.replace(/[^a-zA-Z0-9_]/g, '_')
  return `pawnalty_scores_${safe || 'default'}`
}

/** Request for `POST /api/shootout/delete`. */
export type DeleteShootoutReq = {shootoutId: string}
export type DeleteShootoutRsp = {deleted: true}

/** Request for `POST /api/shootout/edit`. */
export type EditShootoutReq = {
  shootoutId: string
  name?: string
  ruleset: RulesetV1
}
/** overwritten: saved over the same post. 
ew_version: someone else had played, so v2 got a new post. */
export type EditShootoutRsp = {
  mode: 'overwritten' | 'new_version'
  shootout: ShootoutSummary
  postUrl: string
}

/** Request for `POST /api/goal`: one goal, credited the moment it is scored. */
export type GoalReq = {
  runToken: string
  /** 1-based index of the goal in this run. With `runToken` it makes retries idempotent. */
  shotIndex: number
}

/** Response for `POST /api/goal`. */
export type GoalRsp = {
  /** False for retries, double taps and runs that do not count toward the team. */
  counted: boolean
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
  streak?: StreakSummary
  challenge?: ChallengeSummary
  updatedAtMs: number
}

/** Request/response to post a share comment on the Reddit post. */
export type ShareScoreReq = {
  team: string
  streak: number
  comment?: string
  shootoutResult?: {
    score: number
    target: number
    cleared: boolean
  }
  /** Shootout that produced this result; its share goes to that post's thread. */
  shootoutId?: string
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
 * scaled cleanly when custom `shotSpeed` (`slow` / `rocket`) is configured.
 */
export function computeMinimumRunDurationMs(
  streak: number,
  ruleset?: RulesetV1 | null,
): number {
  if (!Number.isFinite(streak) || streak <= 0) return 0
  if (ruleset) {
    return computeRulesetMinimumRunDurationMs(streak, ruleset)
  }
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

const LARGE_NUMBER_SUFFIXES = [
  '',
  'K',
  'M',
  'B',
  'T',
  'Qa',
  'Qi',
  'Sx',
  'Sp',
  'Oc',
  'No',
  'Dc',
] as const

/**
 * Computes infinite Milestone Ring tier and plate from global lifetime team goals:
 * 1K bronze -> 10K silver -> 100K gold -> 1M diamond -> 10M ruby -> 100M emerald -> 1B cosmic,
 * and above 1B: cosmic ring + short power-of-10 plate (`10B`, `100B`, `1T`, ...) with no upper cap.
 */
export function getMilestoneRing(lifetimeGoals: number): MilestoneRingInfo {
  const g = Math.max(0, Math.floor(lifetimeGoals))
  if (g < 1_000) return {tier: 'none', label: null, plate: null}
  if (g < 10_000) return {tier: 'bronze', label: '1K', plate: null}
  if (g < 100_000) return {tier: 'silver', label: '10K', plate: null}
  if (g < 1_000_000) return {tier: 'gold', label: '100K', plate: null}
  if (g < 10_000_000) return {tier: 'diamond', label: '1M', plate: null}
  if (g < 100_000_000) return {tier: 'ruby', label: '10M', plate: null}
  if (g < 1_000_000_000) return {tier: 'emerald', label: '100M', plate: null}
  if (g < 10_000_000_000) return {tier: 'cosmic', label: '1B', plate: null}

  const exp = Math.floor(Math.log10(g))
  const group = Math.floor(exp / 3)
  const mult = 10 ** (exp - group * 3)
  const suffix = LARGE_NUMBER_SUFFIXES[group]
  const plate = suffix ? `${mult}${suffix}` : `10^${exp}`
  return {tier: 'cosmic', label: plate, plate}
}

export type ShareCommentMeta = {
  streakCount?: number
  dailyCleared?: boolean
  isTeamMvp?: boolean
}

/** Formats the Reddit comment posted when sharing a streak score. */
export function formatShareComment(
  streak: number,
  teamName: string,
  note?: string,
  meta?: ShareCommentMeta,
): string {
  const cleanNote = sanitizeShareNote(note)
  const hasRichMeta = Boolean(
    meta &&
      ((meta.streakCount ?? 0) > 0 || meta.dailyCleared || meta.isTeamMvp),
  )
  let headline: string
  if (hasRichMeta && meta) {
    const parts: string[] = []
    if ((meta.streakCount ?? 0) > 0) parts.push(`🔥${meta.streakCount}`)
    if (meta.dailyCleared) parts.push('✓ Daily')
    parts.push(`${streak} ${streak === 1 ? 'goal' : 'goals'} for ${teamName}`)
    headline = `${meta.isTeamMvp ? '👑 ' : ''}${parts.join(' · ')}`
  } else {
    headline = `⚽ ${streak} in a row for ${teamName}!${cleanNote ? '' : ' Can you beat me?'}`
  }

  if (cleanNote) {
    return `${headline}\n\n${cleanNote}`
  }
  return headline
}

/** Formats the Reddit comment posted when sharing a custom Shootout run result. */
export function formatShootoutShareComment(
  score: number,
  target: number,
  cleared: boolean,
  note?: string,
): string {
  const cleanNote = sanitizeShareNote(note)
  const headline = cleared
    ? `Beat it with ${score} 🔥`
    : `Scored ${score} (${target} to beat) ⚽`
  return cleanNote ? `${headline}\n\n${cleanNote}` : headline
}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  Init: 'api/init',
  LookupTeam: 'api/team/lookup',
  TeamSuggestions: 'api/team/suggestions',
  PickTeam: 'api/team/pick',
  StartRun: 'api/run/start',
  ConsumeRevive: 'api/revive/consume',
  Score: 'api/score',
  Leaderboard: 'api/leaderboard',
  Goal: 'api/goal',
  League: 'api/league',
  MatchesToday: 'api/matches/today',
  MarketMatch: 'api/market/match',
  MarketStake: 'api/market/stake',
  MarketMine: 'api/market/mine',
  MarketTop: 'api/market/top',
  Tomorrow: 'api/tomorrow',
  TomorrowSeen: 'api/tomorrow/seen',
  Share: 'api/share',
  Subscribe: 'api/subreddit/subscribe',
  DismissPlayInfo: 'api/prefs/dismiss-play-info',
  ShootoutPost: 'api/shootout/post',
  ShootoutSummary: 'api/shootout/summary',
  ShootoutEdit: 'api/shootout/edit',
  ShootoutDelete: 'api/shootout/delete',
  ShootoutCreate: 'api/shootout/create',
  ShootoutBrowse: 'api/shootout/browse',
  OnAppInstall: 'internal/on/app/install',
  OnPostDelete: 'internal/on/post/delete',
  OnCommentDelete: 'internal/on/comment/delete',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnMenuLeagueMatchmaking: 'internal/on/menu/league-matchmaking',
  OnMenuModDate: 'internal/on/menu/mod-date',
  OnMenuModTwist: 'internal/on/menu/mod-twist',
  OnMenuModGrant: 'internal/on/menu/mod-grant',
  OnMenuModEndSeason: 'internal/on/menu/mod-end-season',
  OnMenuModPromoteShootout: 'internal/on/menu/mod-promote-shootout',
  OnMenuBackfillRecap: 'internal/on/menu/backfill-recap',
  OnSchedulerLeagueDaily: 'internal/scheduler/league-daily',
  OnFormCreateMatch: 'internal/on/form/create-match',
  OnFormModDate: 'internal/on/form/mod-date',
  OnFormModTwist: 'internal/on/form/mod-twist',
  OnFormModGrant: 'internal/on/form/mod-grant',
} as const

export const EndpointMethod = {
  [Endpoint.Init]: 'GET',
  [Endpoint.LookupTeam]: 'GET',
  [Endpoint.TeamSuggestions]: 'GET',
  [Endpoint.PickTeam]: 'POST',
  [Endpoint.StartRun]: 'POST',
  [Endpoint.ConsumeRevive]: 'POST',
  [Endpoint.Score]: 'POST',
  [Endpoint.Leaderboard]: 'GET',
  [Endpoint.Goal]: 'POST',
  [Endpoint.League]: 'GET',
  [Endpoint.MatchesToday]: 'GET',
  [Endpoint.MarketMatch]: 'GET',
  [Endpoint.MarketStake]: 'POST',
  [Endpoint.MarketMine]: 'GET',
  [Endpoint.MarketTop]: 'GET',
  [Endpoint.Tomorrow]: 'GET',
  [Endpoint.TomorrowSeen]: 'POST',
  [Endpoint.Share]: 'POST',
  [Endpoint.Subscribe]: 'POST',
  [Endpoint.DismissPlayInfo]: 'POST',
  [Endpoint.ShootoutPost]: 'GET',
  [Endpoint.ShootoutSummary]: 'GET',
  [Endpoint.ShootoutEdit]: 'POST',
  [Endpoint.ShootoutDelete]: 'POST',
  [Endpoint.ShootoutCreate]: 'POST',
  [Endpoint.ShootoutBrowse]: 'GET',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnPostDelete]: 'POST',
  [Endpoint.OnCommentDelete]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnMenuLeagueMatchmaking]: 'POST',
  [Endpoint.OnMenuModDate]: 'POST',
  [Endpoint.OnMenuModTwist]: 'POST',
  [Endpoint.OnMenuModGrant]: 'POST',
  [Endpoint.OnMenuModEndSeason]: 'POST',
  [Endpoint.OnMenuModPromoteShootout]: 'POST',
  [Endpoint.OnMenuBackfillRecap]: 'POST',
  [Endpoint.OnSchedulerLeagueDaily]: 'POST',
  [Endpoint.OnFormCreateMatch]: 'POST',
  [Endpoint.OnFormModDate]: 'POST',
  [Endpoint.OnFormModTwist]: 'POST',
  [Endpoint.OnFormModGrant]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}

/** Maximum allowed streak (exclusive), enforced by server validation. */
export const MAX_STREAK_EXCLUSIVE = 500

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

/** Team metadata configured per post (by creator or defaults). */
export type TeamConfig = {
  id: string
  name: string
  color: string
  accent: string
  breed: DogBreed
  crestStyle: CrestStyle
}

/** Live team score standing for the team leaderboard. */
export type TeamStanding = TeamConfig & {
  goals: number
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
  best: number
  totalGoals: number
}

/** Generic error payload returned by all endpoints. */
export type ErrorRsp = {
  error: string
  status: number
}

/** Initial payload loaded by Launch Banner, Game Menu, and Play Screen. */
export type GameInitRsp = {
  teams: TeamStanding[]
  players: LeaderboardEntry[]
  user: UserSummary
  postTitle: string
  updatedAtMs: number
}

/** Request/response to store the player's selected team in Redis. */
export type SelectTeamReq = {
  team: string
}
export type SelectTeamRsp = {
  selectedTeamId: string
  teams: TeamStanding[]
}

/** Request/response for `POST /api/score` after a shootout ends. */
export type SubmitScoreReq = {
  team: string
  streak: number
}
export type SubmitScoreRsp = {
  streak: number
  best: number
  userTotalGoals: number
  isNewBest: boolean
  teamTotal: number
  teams: TeamStanding[]
  players: LeaderboardEntry[]
  updatedAtMs: number
}

/** Response for `GET /api/leaderboard`. */
export type LeaderboardRsp = {
  teams: TeamStanding[]
  players: LeaderboardEntry[]
  user: UserSummary
  updatedAtMs: number
}

/** Request/response to post a share comment on the Reddit post. */
export type ShareScoreReq = {
  team: string
  streak: number
}
export type ShareScoreRsp = {
  commentId: string
  text: string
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

/** Default 4 rival subreddits if the post creator does not override them. */
export const DEFAULT_TEAMS: readonly TeamConfig[] = [
  {
    id: 'red',
    name: 'r/memes',
    color: '#f4402c',
    accent: '#ff9689',
    breed: 'hound',
    crestStyle: 'flame',
  },
  {
    id: 'teal',
    name: 'r/gaming',
    color: '#19b5a5',
    accent: '#7feae0',
    breed: 'bulldog',
    crestStyle: 'star',
  },
  {
    id: 'yellow',
    name: 'r/aww',
    color: '#ffc83d',
    accent: '#ffe89a',
    breed: 'husky',
    crestStyle: 'crown',
  },
  {
    id: 'indigo',
    name: 'r/AskReddit',
    color: '#5b4bff',
    accent: '#b4adff',
    breed: 'corgi',
    crestStyle: 'diamond',
  },
]

const TEAM_PALETTE: readonly Pick<
  TeamConfig,
  'id' | 'color' | 'accent' | 'crestStyle'
>[] = [
  {id: 'red', color: '#f4402c', accent: '#ff9689', crestStyle: 'flame'},
  {id: 'teal', color: '#19b5a5', accent: '#7feae0', crestStyle: 'star'},
  {id: 'yellow', color: '#ffc83d', accent: '#ffe89a', crestStyle: 'crown'},
  {id: 'indigo', color: '#5b4bff', accent: '#b4adff', crestStyle: 'diamond'},
]

/** Picks a deterministic breed for a team, keeping Team 1 default as `hound`. */
export function pickBreedForTeam(name: string, index: number): DogBreed {
  if (index === 0) return 'hound'
  let hash = index * 31
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 33 + name.charCodeAt(i)) >>> 0
  }
  // Cycle through the remaining 5 distinct breeds for rival teams.
  const altBreeds: readonly DogBreed[] = [
    'bulldog',
    'dachshund',
    'husky',
    'pug',
    'corgi',
  ]
  return altBreeds[(hash + index) % altBreeds.length] ?? 'bulldog'
}

/** Ensures legacy or partial team configs always include a valid breed and crest. */
export function normalizeTeamConfig(
  raw: Partial<TeamConfig>,
  index: number,
): TeamConfig {
  const fallback = DEFAULT_TEAMS[index] ?? DEFAULT_TEAMS[0]
  const name = raw.name?.trim() || fallback?.name || `Team ${index + 1}`
  const breed =
    raw.breed && ALL_BREEDS.includes(raw.breed)
      ? raw.breed
      : pickBreedForTeam(name, index)

  return {
    id: raw.id?.trim() || fallback?.id || `team-${index + 1}`,
    name,
    color: raw.color || fallback?.color || '#f4402c',
    accent: raw.accent || fallback?.accent || '#ff9689',
    breed,
    crestStyle: raw.crestStyle ?? fallback?.crestStyle ?? 'star',
  }
}

/** Formats creator-entered subreddit input into canonical `r/Name` form. */
export function formatSubredditName(
  rawInput: string | undefined,
  fallback: string,
): string {
  const cleaned = (rawInput ?? '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/\s+/g, '')
  if (!cleaned) return fallback
  const withPrefix = /^r\//i.test(cleaned)
    ? `r/${cleaned.slice(2)}`
    : `r/${cleaned}`
  const body = withPrefix.slice(2)
  if (!body) return fallback
  return withPrefix.slice(0, 28)
}

/** Builds 4 validated subreddit team configs from creator-supplied names. */
export function buildTeamsFromNames(
  names: readonly (string | undefined)[],
): TeamConfig[] {
  return TEAM_PALETTE.map((palette, idx) => {
    const fallback = DEFAULT_TEAMS[idx]?.name ?? `r/team${idx + 1}`
    const name = formatSubredditName(names[idx], fallback)
    return {
      id: palette.id,
      name,
      color: palette.color,
      accent: palette.accent,
      breed: pickBreedForTeam(name, idx),
      crestStyle: palette.crestStyle,
    }
  })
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

/** Validates that a streak is a positive integer strictly under 500. */
export function isValidStreak(streak: unknown): streak is number {
  return (
    typeof streak === 'number' &&
    Number.isInteger(streak) &&
    streak > 0 &&
    streak < MAX_STREAK_EXCLUSIVE
  )
}

/** Formats the Reddit comment posted when clicking Share on Game Over. */
export function formatShareComment(streak: number, teamName: string): string {
  return `⚽ ${streak} in a row for ${teamName}! Can you beat me?`
}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  Init: 'api/init',
  SelectTeam: 'api/team',
  Score: 'api/score',
  Leaderboard: 'api/leaderboard',
  Share: 'api/share',
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnFormCreateMatch: 'internal/on/form/create-match',
} as const

export const EndpointMethod = {
  [Endpoint.Init]: 'GET',
  [Endpoint.SelectTeam]: 'POST',
  [Endpoint.Score]: 'POST',
  [Endpoint.Leaderboard]: 'GET',
  [Endpoint.Share]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnFormCreateMatch]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}

import {
  type ConsumeReviveReq,
  type ConsumeReviveRsp,
  type CreateShootoutReq,
  type CreateShootoutRsp,
  type DeleteShootoutReq,
  type DeleteShootoutRsp,
  type EditShootoutReq,
  type EditShootoutRsp,
  Endpoint,
  type ErrorRsp,
  type GameInitRsp,
  type GoalReq,
  type GoalRsp,
  type LeaderboardRsp,
  type LeagueRsp,
  LIVE_MATCHES_PAGE_SIZE,
  type MatchesTodayRsp,
  type PickTeamReq,
  type PickTeamRsp,
  type PlayMode,
  type ShareScoreReq,
  type ShareScoreRsp,
  type ShootoutBrowseRsp,
  type ShootoutBrowseSort,
  type ShootoutSummary,
  type StartRunReq,
  type StartRunRsp,
  type SubmitScoreReq,
  type SubmitScoreRsp,
  type SubscribeSubredditRsp,
  type TeamLookupRsp,
  type TeamSuggestionsRsp,
} from '../shared/api.ts'
import type {
  MarketMatchRsp,
  MarketMineRsp,
  MarketOutcome,
  MarketStakeReq,
  TopPredictorsRsp,
} from '../shared/market.ts'
import type {RulesetV1} from '../shared/ruleset.ts'
import type {TomorrowRsp} from '../shared/tomorrow.ts'
import type {TwistId} from '../shared/twists.ts'

export const DEFAULT_REQUEST_TIMEOUT_MS = 12_000

export class ApiError extends Error {
  readonly status: number
  readonly nextChangeAtMs?: number

  constructor(status: number, message: string, nextChangeAtMs?: number) {
    super(message)
    this.status = status
    if (nextChangeAtMs !== undefined) {
      this.nextChangeAtMs = nextChangeAtMs
    }
  }

  /** Returns true when retrying the same request after a transient failure is safe. */
  isRetryable(): boolean {
    return (
      this.status === 0 ||
      this.status === 408 ||
      this.status === 429 ||
      this.status >= 500
    )
  }
}

async function requestJson<T>(
  url: string,
  init?: RequestInit & {timeoutMs?: number},
): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const controller = new AbortController()
  const externalSignal = init?.signal
  let timedOut = false

  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason)
  }

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason)
  }
  externalSignal?.addEventListener('abort', onExternalAbort, {once: true})

  const timerId =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutMs)
      : null

  let rsp: Response
  try {
    rsp = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? {'Content-Type': 'application/json'} : {}),
        ...init?.headers,
      },
    })
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err
    }
    if (timedOut) {
      throw new ApiError(
        408,
        'Request timed out — check your connection and try again.',
      )
    }
    throw new ApiError(
      0,
      'Network connection interrupted — check your connection and try again.',
    )
  } finally {
    if (timerId !== null) clearTimeout(timerId)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }

  if (!rsp.ok) {
    let message = `Request failed (${rsp.status})`
    let nextChangeAtMs: number | undefined
    try {
      const errBody = (await rsp.json()) as Partial<ErrorRsp>
      if (typeof errBody.error === 'string' && errBody.error) {
        message = errBody.error
      }
      if (typeof errBody.nextChangeAtMs === 'number') {
        nextChangeAtMs = errBody.nextChangeAtMs
      }
    } catch {
      // Fall back to status message if response body is not JSON.
    }
    throw new ApiError(rsp.status, message, nextChangeAtMs)
  }

  return (await rsp.json()) as T
}

export function fetchInit(): Promise<GameInitRsp> {
  return requestJson<GameInitRsp>(`/${Endpoint.Init}`)
}

export function fetchLookupTeam(
  name: string,
  signal?: AbortSignal,
): Promise<TeamLookupRsp> {
  const q = encodeURIComponent(name)
  return requestJson<TeamLookupRsp>(`/${Endpoint.LookupTeam}?name=${q}`, {
    ...(signal ? {signal} : {}),
  })
}

export function fetchTeamSuggestions(): Promise<TeamSuggestionsRsp> {
  return requestJson<TeamSuggestionsRsp>(`/${Endpoint.TeamSuggestions}`)
}

export function fetchPickTeam(subreddit: string): Promise<PickTeamRsp> {
  const req: PickTeamReq = {subreddit}
  return requestJson<PickTeamRsp>(`/${Endpoint.PickTeam}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchStartRun(
  mode: PlayMode = 'classic',
  twistId?: TwistId,
  ruleset?: RulesetV1,
  shootoutId?: string,
): Promise<StartRunRsp> {
  const req: StartRunReq = {
    mode,
    ...(twistId ? {twistId} : {}),
    ...(ruleset ? {ruleset} : {}),
    ...(shootoutId ? {shootoutId} : {}),
  }
  return requestJson<StartRunRsp>(`/${Endpoint.StartRun}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchConsumeRevive(
  runToken: string,
): Promise<ConsumeReviveRsp> {
  const req: ConsumeReviveReq = {runToken}
  return requestJson<ConsumeReviveRsp>(`/${Endpoint.ConsumeRevive}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchSubmitScore(
  team: string,
  streak: number,
  runToken: string,
  challengePoints?: number,
): Promise<SubmitScoreRsp> {
  const req: SubmitScoreReq =
    typeof challengePoints === 'number'
      ? {team, streak, runToken, challengePoints}
      : {team, streak, runToken}
  return requestJson<SubmitScoreRsp>(`/${Endpoint.Score}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchGoal(
  runToken: string,
  shotIndex: number,
): Promise<GoalRsp> {
  const req: GoalReq = {runToken, shotIndex}
  return requestJson<GoalRsp>(`/${Endpoint.Goal}`, {
    method: 'POST',
    body: JSON.stringify(req),
    keepalive: true,
  })
}

export function fetchMarketMatch(id: string): Promise<MarketMatchRsp> {
  return requestJson<MarketMatchRsp>(
    `/${Endpoint.MarketMatch}?id=${encodeURIComponent(id)}`,
  )
}

export function fetchMarketTop(): Promise<TopPredictorsRsp> {
  return requestJson<TopPredictorsRsp>(`/${Endpoint.MarketTop}`)
}

export function fetchMarketMine(): Promise<MarketMineRsp> {
  return requestJson<MarketMineRsp>(`/${Endpoint.MarketMine}`)
}

export function fetchMarketStake(
  matchId: string,
  outcome: MarketOutcome,
  amount: number,
): Promise<MarketMatchRsp> {
  const req: MarketStakeReq = {matchId, outcome, amount}
  return requestJson<MarketMatchRsp>(`/${Endpoint.MarketStake}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchTomorrow(): Promise<TomorrowRsp> {
  return requestJson<TomorrowRsp>(`/${Endpoint.Tomorrow}`)
}

export function markTomorrowSeen(): Promise<{seen: true}> {
  return requestJson<{seen: true}>(`/${Endpoint.TomorrowSeen}`, {
    method: 'POST',
  })
}

export function fetchLeaderboard(): Promise<LeaderboardRsp> {
  return requestJson<LeaderboardRsp>(`/${Endpoint.Leaderboard}`)
}

export function fetchLeague(): Promise<LeagueRsp> {
  return requestJson<LeagueRsp>(`/${Endpoint.League}`)
}

export function fetchMatchesToday(
  cursor = 0,
  limit = LIVE_MATCHES_PAGE_SIZE,
  signal?: AbortSignal,
): Promise<MatchesTodayRsp> {
  const qs = new URLSearchParams({cursor: `${cursor}`, limit: `${limit}`})
  return requestJson<MatchesTodayRsp>(
    `/${Endpoint.MatchesToday}?${qs.toString()}`,
    {...(signal ? {signal} : {})},
  )
}

export function fetchShareScore(
  team: string,
  streak: number,
  comment?: string,
  shootoutResult?: ShareScoreReq['shootoutResult'],
  shootoutId?: string,
): Promise<ShareScoreRsp> {
  const req: ShareScoreReq = {
    team,
    streak,
    ...(comment ? {comment} : {}),
    ...(shootoutResult ? {shootoutResult} : {}),
    ...(shootoutId ? {shootoutId} : {}),
  }
  return requestJson<ShareScoreRsp>(`/${Endpoint.Share}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchShootoutPost(): Promise<ShootoutSummary> {
  return requestJson<ShootoutSummary>(`/${Endpoint.ShootoutPost}`)
}

export function fetchShootoutSummary(id: string): Promise<ShootoutSummary> {
  return requestJson<ShootoutSummary>(
    `/${Endpoint.ShootoutSummary}?id=${encodeURIComponent(id)}`,
  )
}

export function fetchEditShootout(
  req: EditShootoutReq,
): Promise<EditShootoutRsp> {
  return requestJson<EditShootoutRsp>(`/${Endpoint.ShootoutEdit}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchDeleteShootout(
  shootoutId: string,
): Promise<DeleteShootoutRsp> {
  const req: DeleteShootoutReq = {shootoutId}
  return requestJson<DeleteShootoutRsp>(`/${Endpoint.ShootoutDelete}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchCreateShootout(
  req: CreateShootoutReq,
): Promise<CreateShootoutRsp> {
  return requestJson<CreateShootoutRsp>(`/${Endpoint.ShootoutCreate}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchBrowseShootouts(
  sort: ShootoutBrowseSort,
  page = 1,
): Promise<ShootoutBrowseRsp> {
  const qs = new URLSearchParams({sort, page: `${page}`})
  return requestJson<ShootoutBrowseRsp>(
    `/${Endpoint.ShootoutBrowse}?${qs.toString()}`,
    {method: 'GET'},
  )
}

export function fetchSubscribeSubreddit(): Promise<SubscribeSubredditRsp> {
  return requestJson<SubscribeSubredditRsp>(`/${Endpoint.Subscribe}`, {
    method: 'POST',
  })
}

export function fetchDismissPlayInfo(): Promise<{dismissed: true}> {
  return requestJson<{dismissed: true}>(`/${Endpoint.DismissPlayInfo}`, {
    method: 'POST',
  })
}

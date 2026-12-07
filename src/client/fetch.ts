import {
  Endpoint,
  type ErrorRsp,
  type GameInitRsp,
  type LeaderboardRsp,
  type LeagueRsp,
  type PickTeamReq,
  type PickTeamRsp,
  type ShareScoreReq,
  type ShareScoreRsp,
  type StartRunRsp,
  type SubmitScoreReq,
  type SubmitScoreRsp,
  type SubscribeSubredditRsp,
  type TeamLookupRsp,
  type TeamSuggestionsRsp,
} from '../shared/api.ts'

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

export function fetchStartRun(): Promise<StartRunRsp> {
  return requestJson<StartRunRsp>(`/${Endpoint.StartRun}`, {
    method: 'POST',
  })
}

export function fetchSubmitScore(
  team: string,
  streak: number,
  runToken: string,
): Promise<SubmitScoreRsp> {
  const req: SubmitScoreReq = {team, streak, runToken}
  return requestJson<SubmitScoreRsp>(`/${Endpoint.Score}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchLeaderboard(): Promise<LeaderboardRsp> {
  return requestJson<LeaderboardRsp>(`/${Endpoint.Leaderboard}`)
}

export function fetchLeague(): Promise<LeagueRsp> {
  return requestJson<LeagueRsp>(`/${Endpoint.League}`)
}

export function fetchShareScore(
  team: string,
  streak: number,
  comment?: string,
): Promise<ShareScoreRsp> {
  const req: ShareScoreReq = comment ? {team, streak, comment} : {team, streak}
  return requestJson<ShareScoreRsp>(`/${Endpoint.Share}`, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchSubscribeSubreddit(): Promise<SubscribeSubredditRsp> {
  return requestJson<SubscribeSubredditRsp>(`/${Endpoint.Subscribe}`, {
    method: 'POST',
  })
}

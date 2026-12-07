import {
  Endpoint,
  type ErrorRsp,
  type GameInitRsp,
  type LeaderboardRsp,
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
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const rsp = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? {'Content-Type': 'application/json'} : {}),
      ...init?.headers,
    },
  })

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

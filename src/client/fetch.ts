import {
  Endpoint,
  type ErrorRsp,
  type GameInitRsp,
  type LeaderboardRsp,
  type SelectTeamReq,
  type SelectTeamRsp,
  type ShareScoreReq,
  type ShareScoreRsp,
  type SubmitScoreReq,
  type SubmitScoreRsp,
} from '../shared/api.ts'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function requestJson<T>(
  endpoint: Endpoint,
  init?: RequestInit,
): Promise<T> {
  const rsp = await fetch(`/${endpoint}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? {'Content-Type': 'application/json'} : {}),
      ...init?.headers,
    },
  })

  if (!rsp.ok) {
    let message = `Request failed (${rsp.status})`
    try {
      const errBody = (await rsp.json()) as Partial<ErrorRsp>
      if (typeof errBody.error === 'string' && errBody.error) {
        message = errBody.error
      }
    } catch {
      // Fall back to status message if response body is not JSON.
    }
    throw new ApiError(rsp.status, message)
  }

  return (await rsp.json()) as T
}

export function fetchInit(): Promise<GameInitRsp> {
  return requestJson<GameInitRsp>(Endpoint.Init)
}

export function fetchSelectTeam(team: string): Promise<SelectTeamRsp> {
  const req: SelectTeamReq = {team}
  return requestJson<SelectTeamRsp>(Endpoint.SelectTeam, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchSubmitScore(
  team: string,
  streak: number,
): Promise<SubmitScoreRsp> {
  const req: SubmitScoreReq = {team, streak}
  return requestJson<SubmitScoreRsp>(Endpoint.Score, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function fetchLeaderboard(): Promise<LeaderboardRsp> {
  return requestJson<LeaderboardRsp>(Endpoint.Leaderboard)
}

export function fetchShareScore(
  team: string,
  streak: number,
): Promise<ShareScoreRsp> {
  const req: ShareScoreReq = {team, streak}
  return requestJson<ShareScoreRsp>(Endpoint.Share, {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

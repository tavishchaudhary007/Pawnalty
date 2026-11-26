import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  buildTeamsFromNames,
  type CreateMatchFormValues,
  DEFAULT_TEAMS,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  formatShareComment,
  type GameInitRsp,
  isValidStreak,
  type LeaderboardRsp,
  MAX_STREAK_EXCLUSIVE,
  type SelectTeamReq,
  type SelectTeamRsp,
  type ShareScoreReq,
  type ShareScoreRsp,
  type SubmitScoreReq,
  type SubmitScoreRsp,
} from '../shared/api.ts'
import {
  dbGetLeaderboard,
  dbGetPostTitle,
  dbRecordScore,
  dbResolveTeam,
  dbSavePostMeta,
  dbSetUserTeam,
} from './db.ts'

type AnyRsp =
  | GameInitRsp
  | SelectTeamRsp
  | SubmitScoreRsp
  | LeaderboardRsp
  | ShareScoreRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Main HTTP request handler registered with Devvit's `createServer`. */
export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    if (err instanceof HttpError) {
      writeJson<ErrorRsp>(
        err.status,
        {error: err.message, status: err.status},
        rspMsg,
      )
      return
    }
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(
      500,
      {error: 'internal server error', status: 500},
      rspMsg,
    )
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const pathname = new URL(reqMsg.url ?? '/', 'http://localhost').pathname
  const endpoint = pathname.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.Init:
        rsp = await routeInit()
        break
      case Endpoint.SelectTeam:
        rsp = await routeSelectTeam(reqMsg)
        break
      case Endpoint.Score:
        rsp = await routeScore(reqMsg)
        break
      case Endpoint.Leaderboard:
        rsp = await routeLeaderboard()
        break
      case Endpoint.Share:
        rsp = await routeShare(reqMsg)
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      case Endpoint.OnMenuNewPost:
        rsp = routeMenuNewPost()
        break
      case Endpoint.OnFormCreateMatch:
        rsp = await routeFormCreateMatch(reqMsg)
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }

  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

function requirePostId() {
  const t3 = context.postId
  if (!t3) throw new HttpError(400, 'Missing post context')
  return t3
}

/**
 * Always resolve the Reddit username from Devvit's verified context;
 * never trust any username supplied in a client payload.
 */
function requireUsername(): string {
  const username = context.username?.trim()
  if (!username) {
    throw new HttpError(401, 'Sign in to Reddit to save your progress')
  }
  return username
}

async function routeInit(): Promise<GameInitRsp> {
  const t3 = requirePostId()
  const [leaderboard, postTitle] = await Promise.all([
    dbGetLeaderboard(t3, context.username, context.postData),
    dbGetPostTitle(t3, context.postData),
  ])
  return {...leaderboard, postTitle}
}

async function routeSelectTeam(
  reqMsg: IncomingMessage,
): Promise<SelectTeamRsp> {
  const t3 = requirePostId()
  const username = requireUsername()
  const body = await readJson<Partial<SelectTeamReq>>(reqMsg)

  if (typeof body.team !== 'string') {
    throw new HttpError(400, 'team is required')
  }

  const team = await dbResolveTeam(t3, body.team, context.postData)
  if (!team) {
    throw new HttpError(400, 'Unknown team for this match')
  }

  await dbSetUserTeam(t3, username, team.id)
  const leaderboard = await dbGetLeaderboard(t3, username, context.postData)
  return {selectedTeamId: team.id, teams: leaderboard.teams}
}

async function routeScore(reqMsg: IncomingMessage): Promise<SubmitScoreRsp> {
  const t3 = requirePostId()
  const username = requireUsername()
  const body = await readJson<Partial<SubmitScoreReq>>(reqMsg)

  if (!isValidStreak(body.streak)) {
    throw new HttpError(
      400,
      `streak must be a positive integer under ${MAX_STREAK_EXCLUSIVE}`,
    )
  }

  if (typeof body.team !== 'string') {
    throw new HttpError(400, 'team is required')
  }

  const team = await dbResolveTeam(t3, body.team, context.postData)
  if (!team) {
    throw new HttpError(400, 'Unknown team for this match')
  }

  const {best, userTotalGoals, isNewBest, teamTotal} = await dbRecordScore(
    t3,
    username,
    team.id,
    body.streak,
  )
  const leaderboard = await dbGetLeaderboard(t3, username, context.postData)

  return {
    streak: body.streak,
    best,
    userTotalGoals,
    isNewBest,
    teamTotal,
    teams: leaderboard.teams,
    players: leaderboard.players,
    updatedAtMs: leaderboard.updatedAtMs,
  }
}

async function routeLeaderboard(): Promise<LeaderboardRsp> {
  const t3 = requirePostId()
  return dbGetLeaderboard(t3, context.username, context.postData)
}

async function routeShare(reqMsg: IncomingMessage): Promise<ShareScoreRsp> {
  const t3 = requirePostId()
  requireUsername()
  const body = await readJson<Partial<ShareScoreReq>>(reqMsg)

  if (!isValidStreak(body.streak)) {
    throw new HttpError(
      400,
      `streak must be a positive integer under ${MAX_STREAK_EXCLUSIVE}`,
    )
  }

  if (typeof body.team !== 'string') {
    throw new HttpError(400, 'team is required')
  }

  const team = await dbResolveTeam(t3, body.team, context.postData)
  if (!team) {
    throw new HttpError(400, 'Unknown team for this match')
  }

  const text = formatShareComment(body.streak, team.name)
  const comment = await reddit.submitComment({
    id: t3,
    text,
    runAs: 'USER',
  })

  return {commentId: comment.id, text}
}

async function routeAppInstall(): Promise<TriggerResponse> {
  const postTitle = '⚽ Pawnalty — Rep Your Subreddit & Shoot!'
  const teams = [...DEFAULT_TEAMS]
  const post = await reddit.submitCustomPost({
    title: postTitle,
    postData: {teams, postTitle: 'Pawnalty'},
  })
  await dbSavePostMeta(post.id, teams, 'Pawnalty')
  return {}
}

function routeMenuNewPost(): UiResponse {
  return {
    showForm: {
      name: 'createMatchForm',
      form: {
        title: 'Create Pawnalty Match',
        description:
          'Pick 4 subreddits for players to represent in a shootout (e.g. r/memes, r/gaming, r/aww, r/AskReddit).',
        acceptLabel: 'Launch Match Post',
        fields: [
          {
            type: 'string',
            name: 'title',
            label: 'Post Title',
            defaultValue: '⚽ Pawnalty — Rep Your Subreddit & Shoot!',
            required: true,
          },
          {
            type: 'string',
            name: 'team1',
            label: 'Subreddit 1 (Red)',
            defaultValue: DEFAULT_TEAMS[0]?.name ?? 'r/memes',
            required: true,
          },
          {
            type: 'string',
            name: 'team2',
            label: 'Subreddit 2 (Teal)',
            defaultValue: DEFAULT_TEAMS[1]?.name ?? 'r/gaming',
            required: true,
          },
          {
            type: 'string',
            name: 'team3',
            label: 'Subreddit 3 (Gold)',
            defaultValue: DEFAULT_TEAMS[2]?.name ?? 'r/aww',
            required: true,
          },
          {
            type: 'string',
            name: 'team4',
            label: 'Subreddit 4 (Royal)',
            defaultValue: DEFAULT_TEAMS[3]?.name ?? 'r/AskReddit',
            required: true,
          },
        ],
      },
    },
  }
}

async function routeFormCreateMatch(
  reqMsg: IncomingMessage,
): Promise<UiResponse> {
  const values = await readJson<CreateMatchFormValues>(reqMsg)
  const teams = buildTeamsFromNames([
    values.team1,
    values.team2,
    values.team3,
    values.team4,
  ])
  const title =
    values.title?.trim() || '⚽ Pawnalty — Rep Your Subreddit & Shoot!'

  const post = await reddit.submitCustomPost({
    title,
    postData: {teams, postTitle: title},
  })
  await dbSavePostMeta(post.id, teams, title)

  return {
    showToast: {text: 'Pawnalty match post created!', appearance: 'success'},
    navigateTo: post.url,
  }
}

async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {} as T
  try {
    return JSON.parse(raw) as T
  } catch {
    throw new HttpError(400, 'Invalid JSON body')
  }
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}

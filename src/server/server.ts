import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit} from '@devvit/web/server'
import type {
  OnCommentDeleteRequest,
  OnPostDeleteRequest,
  PartialJsonValue,
  T1,
  T3,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  buildTeamVisuals,
  type CreateMatchFormValues,
  DEFAULT_TEAMS,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  formatShareComment,
  formatSubredditDisplay,
  type GameInitRsp,
  isValidStreak,
  type LeaderboardRsp,
  type LeagueRsp,
  MAX_STREAK_EXCLUSIVE,
  normalizeSubredditInput,
  type PickTeamReq,
  type PickTeamRsp,
  type ShareScoreReq,
  type ShareScoreRsp,
  type StartRunRsp,
  type SubmitScoreReq,
  type SubmitScoreRsp,
  type SubscribeSubredditRsp,
  sanitizeShareNote,
  sanitizeSubredditIconUrl,
  type TeamLookupRsp,
  type TeamSuggestionsRsp,
} from '../shared/api.ts'
import {
  dbBackfillUserTeamIcon,
  dbCheckRateLimit,
  dbClearPinnedCommentId,
  dbConsumeRunToken,
  dbDeletePostData,
  dbGetCachedSubredditLookup,
  dbGetLeaderboard,
  dbGetLeagueSnapshot,
  dbGetPinnedCommentId,
  dbGetPostTitle,
  dbGetTeamSuggestions,
  dbGetUserPickedTeam,
  dbGetUserSubscribedSubreddit,
  dbHandleCommentDeleted,
  dbIssueRunToken,
  dbRecordScore,
  dbResolveTeam,
  dbRunLeagueMatchmaking,
  dbSavePostMeta,
  dbSetCachedSubredditLookup,
  dbSetPinnedCommentId,
  dbSetUserPickedTeam,
  dbSetUserSubscribedSubreddit,
} from './db.ts'

const RATE_LIMIT_WINDOW_SEC = 60
const MAX_RUN_STARTS_PER_WINDOW = 60
const MAX_SCORE_SUBMISSIONS_PER_WINDOW = 30

type AnyRsp =
  | GameInitRsp
  | TeamLookupRsp
  | TeamSuggestionsRsp
  | PickTeamRsp
  | StartRunRsp
  | SubmitScoreRsp
  | LeaderboardRsp
  | LeagueRsp
  | ShareScoreRsp
  | SubscribeSubredditRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

class HttpError extends Error {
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

const INELIGIBLE_SUBREDDIT_RE =
  /not found|404|403|forbidden|private|banned|quarantined|invalid subreddit|does not exist|suspended|no subreddit|permission|not_found|permission_denied|invalid_argument/i
const PINNED_MISSING_RE = /not found|deleted|removed|404|does not exist/i
const PERMISSION_DENIED_RE =
  /permission not granted|permission_denied|unauthenticated|unauthorized|not_granted/i
const PINNED_SCORE_THREAD_PROMPT =
  '⚽ Played Pawnalty? Drop your streak score in the replies below!'
const pinnedCommentInflight = new Map<T3, Promise<T1>>()

function isValidPostId(value: unknown): value is T3 {
  return typeof value === 'string' && value.startsWith('t3_')
}

async function ensurePinnedScoreComment(t3: T3): Promise<T1> {
  const existing = await dbGetPinnedCommentId(t3)
  if (existing) return existing

  const inflight = pinnedCommentInflight.get(t3)
  if (inflight !== undefined) return inflight

  const task = (async () => {
    const doubleChecked = await dbGetPinnedCommentId(t3)
    if (doubleChecked) return doubleChecked

    const promptComment = await reddit.submitComment({
      id: t3,
      text: PINNED_SCORE_THREAD_PROMPT,
      runAs: 'APP',
    })
    if (typeof promptComment.distinguish === 'function') {
      try {
        await promptComment.distinguish(true)
      } catch {
        // Non-mod preview/test installs may not support distinguishing comments.
      }
    }
    await dbSetPinnedCommentId(t3, promptComment.id)
    return promptComment.id
  })()

  pinnedCommentInflight.set(t3, task)
  try {
    return await task
  } finally {
    pinnedCommentInflight.delete(t3)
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
      const payload: ErrorRsp = {
        error: err.message,
        status: err.status,
        ...(err.nextChangeAtMs !== undefined
          ? {nextChangeAtMs: err.nextChangeAtMs}
          : {}),
      }
      writeJson<ErrorRsp>(err.status, payload, rspMsg)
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
  const url = new URL(reqMsg.url ?? '/', 'http://localhost')
  const endpoint = url.pathname.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.Init:
        rsp = await routeInit()
        break
      case Endpoint.LookupTeam:
        rsp = await routeLookupTeam(url)
        break
      case Endpoint.TeamSuggestions:
        rsp = await routeTeamSuggestions()
        break
      case Endpoint.PickTeam:
        rsp = await routePickTeam(reqMsg)
        break
      case Endpoint.StartRun:
        rsp = await routeStartRun()
        break
      case Endpoint.Score:
        rsp = await routeScore(reqMsg)
        break
      case Endpoint.Leaderboard:
        rsp = await routeLeaderboard()
        break
      case Endpoint.League:
        rsp = await routeLeague()
        break
      case Endpoint.Share:
        rsp = await routeShare(reqMsg)
        break
      case Endpoint.Subscribe:
        rsp = await routeSubscribe()
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      case Endpoint.OnPostDelete:
        rsp = await routePostDelete(reqMsg)
        break
      case Endpoint.OnCommentDelete:
        rsp = await routeCommentDelete(reqMsg)
        break
      case Endpoint.OnMenuNewPost:
        rsp = routeMenuNewPost()
        break
      case Endpoint.OnMenuLeagueMatchmaking:
        rsp = await routeMenuLeagueMatchmaking()
        break
      case Endpoint.OnSchedulerLeagueDaily:
        rsp = await routeSchedulerLeagueDaily()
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

function requireUserId(): string {
  const userId = context.userId?.trim()
  if (!userId) {
    throw new HttpError(401, 'Sign in to Reddit to pick your team')
  }
  return userId
}

function formatCooldownMessage(nextChangeAtMs: number): string {
  const remainingMs = Math.max(0, nextChangeAtMs - Date.now())
  const totalMins = Math.ceil(remainingMs / 60_000)
  const hours = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  if (hours > 0) {
    return `You can change your team again in ${hours}h ${mins}m`
  }
  return `You can change your team again in ${Math.max(1, mins)}m`
}

async function lookupAndCacheSubreddit(
  rawName: string,
): Promise<TeamLookupRsp> {
  const slug = normalizeSubredditInput(rawName)
  if (!slug) {
    return {
      valid: false,
      slug: rawName.trim(),
      reason: "Can't use that one",
    }
  }

  const cached = await dbGetCachedSubredditLookup(slug)
  if (cached) {
    if (
      !cached.valid ||
      cached.team.iconUrl !== null ||
      cached.iconFallbackChecked
    ) {
      return cached.valid ? {valid: true, team: cached.team} : cached
    }
  }

  let info: Awaited<ReturnType<typeof reddit.getSubredditInfoByName>>
  try {
    info = await reddit.getSubredditInfoByName(slug)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (INELIGIBLE_SUBREDDIT_RE.test(msg)) {
      const ineligible: TeamLookupRsp = {
        valid: false,
        slug,
        reason: "Can't use that one",
      }
      await dbSetCachedSubredditLookup(slug, ineligible)
      return ineligible
    }
    throw new HttpError(
      503,
      'Could not check that subreddit right now. Please try again.',
    )
  }

  const blockedType =
    info.type === 'private' ||
    info.type === 'employees_only' ||
    info.type === 'gold_only' ||
    info.type === 'gold_restricted' ||
    info.type === 'user'

  if (
    !info.id ||
    !info.name ||
    info.isNsfw ||
    info.isQuarantined ||
    blockedType
  ) {
    const ineligible: TeamLookupRsp = {
      valid: false,
      slug,
      reason: "Can't use that one",
    }
    await dbSetCachedSubredditLookup(slug, ineligible)
    return ineligible
  }

  let iconUrl: string | null = null
  try {
    const styles = await reddit.getSubredditStyles(info.id)
    iconUrl = sanitizeSubredditIconUrl(styles.icon)
  } catch {
    iconUrl = null
  }
  if (!iconUrl && typeof reddit.getSubredditByName === 'function') {
    try {
      const sub = await reddit.getSubredditByName(slug)
      iconUrl = sanitizeSubredditIconUrl(sub?.settings?.communityIcon)
    } catch {
      // Subreddit may not define custom styles; fall back to default crest.
      iconUrl = null
    }
  }

  const displayName = formatSubredditDisplay(info.name)
  const visuals = buildTeamVisuals(slug, displayName, iconUrl)
  const result: TeamLookupRsp = {
    valid: true,
    team: {
      slug,
      name: visuals.name,
      iconUrl: visuals.iconUrl ?? null,
      color: visuals.color,
      accent: visuals.accent,
      crestStyle: visuals.crestStyle,
    },
  }
  await dbSetCachedSubredditLookup(slug, {
    ...result,
    iconFallbackChecked: true,
  })
  return result
}

async function routeInit(): Promise<GameInitRsp> {
  const t3 = requirePostId()
  const [leaderboard, postTitle, subscribedSubreddit] = await Promise.all([
    dbGetLeaderboard(t3, context.userId, context.username, context.postData),
    dbGetPostTitle(t3, context.postData),
    dbGetUserSubscribedSubreddit(context.subredditName, context.userId),
  ])
  const picked = leaderboard.user.pickedTeam
  if (context.userId && picked && !picked.iconUrl) {
    try {
      const refreshed = await lookupAndCacheSubreddit(picked.slug)
      if (refreshed.valid && refreshed.team.iconUrl) {
        picked.iconUrl = refreshed.team.iconUrl
        for (const team of leaderboard.teams) {
          if (team.id === picked.slug) {
            team.iconUrl = refreshed.team.iconUrl
          }
        }
        await dbBackfillUserTeamIcon(
          context.userId,
          picked.slug,
          refreshed.team.iconUrl,
        )
      }
    } catch {
      // Keep init non-blocking if Reddit icon refresh is unavailable.
    }
  }
  const league = await dbGetLeagueSnapshot(
    leaderboard.user.selectedTeamId,
    Date.now(),
    picked,
    t3,
  )
  return {
    ...leaderboard,
    postTitle,
    subredditName: context.subredditName ?? null,
    subscribedSubreddit,
    league,
  }
}

async function routeLookupTeam(url: URL): Promise<TeamLookupRsp> {
  requirePostId()
  const rawName = url.searchParams.get('name') ?? ''
  if (!rawName.trim()) {
    throw new HttpError(400, 'Enter a subreddit name')
  }
  return lookupAndCacheSubreddit(rawName)
}

async function routeTeamSuggestions(): Promise<TeamSuggestionsRsp> {
  requirePostId()
  const suggestions = await dbGetTeamSuggestions()
  return {suggestions}
}

async function routePickTeam(reqMsg: IncomingMessage): Promise<PickTeamRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<PickTeamReq>>(reqMsg)

  if (typeof body.subreddit !== 'string' || !body.subreddit.trim()) {
    throw new HttpError(400, 'subreddit is required')
  }

  const lookup = await lookupAndCacheSubreddit(body.subreddit)
  if (!lookup.valid) {
    throw new HttpError(400, lookup.reason)
  }

  const saved = await dbSetUserPickedTeam(t3, userId, username, lookup.team)
  if (!saved.ok) {
    throw new HttpError(
      429,
      formatCooldownMessage(saved.nextChangeAtMs),
      saved.nextChangeAtMs,
    )
  }

  // Optional best-effort flair sync; run concurrently with leaderboard read and ignore errors silently.
  const flairPromise = context.subredditName
    ? reddit
        .setUserFlair({
          subredditName: context.subredditName,
          username,
          text: saved.pickedTeam.name,
        })
        .catch(() => {
          // Ignore flair failures silently; the game must still work.
        })
    : Promise.resolve()

  const [leaderboard, league] = await Promise.all([
    dbGetLeaderboard(t3, userId, username, context.postData),
    dbGetLeagueSnapshot(
      saved.pickedTeam.slug,
      Date.now(),
      saved.pickedTeam,
      t3,
    ),
    flairPromise,
  ])
  return {
    pickedTeam: saved.pickedTeam,
    nextChangeAtMs: saved.nextChangeAtMs,
    teams: leaderboard.teams,
    league,
  }
}

async function routeStartRun(): Promise<StartRunRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  const username = requireUsername()

  const withinLimit = await dbCheckRateLimit(
    'run_start',
    userId,
    MAX_RUN_STARTS_PER_WINDOW,
    RATE_LIMIT_WINDOW_SEC,
  )
  if (!withinLimit) {
    throw new HttpError(
      429,
      'Too many rounds started in a short time. Wait a moment and try again.',
    )
  }

  const runToken = randomUUID()
  const {issuedAtMs, expiresAtMs} = await dbIssueRunToken(
    t3,
    userId,
    username,
    runToken,
  )
  return {runToken, issuedAtMs, expiresAtMs}
}

async function routeScore(reqMsg: IncomingMessage): Promise<SubmitScoreRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<SubmitScoreReq>>(reqMsg)

  if (!isValidStreak(body.streak)) {
    throw new HttpError(
      400,
      `streak must be a positive integer under ${MAX_STREAK_EXCLUSIVE}`,
    )
  }

  const withinLimit = await dbCheckRateLimit(
    'score_submit',
    userId,
    MAX_SCORE_SUBMISSIONS_PER_WINDOW,
    RATE_LIMIT_WINDOW_SEC,
  )
  if (!withinLimit) {
    throw new HttpError(
      429,
      'Score submissions are temporarily rate-limited. Wait a moment and retry.',
    )
  }

  const pickedTeam = await dbGetUserPickedTeam(userId)

  let targetTeamId: string | undefined
  if (pickedTeam) {
    targetTeamId = pickedTeam.slug
  } else if (typeof body.team === 'string') {
    const resolved = await dbResolveTeam(t3, body.team)
    targetTeamId = resolved?.id
  }

  if (!targetTeamId) {
    throw new HttpError(400, 'Pick your subreddit team before scoring')
  }

  const claim = await dbConsumeRunToken(t3, userId, body.runToken, body.streak)
  if (!claim.ok) {
    throw new HttpError(claim.status, claim.error)
  }

  const {best, userTotalGoals, isNewBest, teamTotal} = await dbRecordScore(
    t3,
    username,
    targetTeamId,
    body.streak,
    userId,
  )
  const [leaderboard, league] = await Promise.all([
    dbGetLeaderboard(t3, userId, username, context.postData),
    dbGetLeagueSnapshot(targetTeamId, Date.now(), pickedTeam, t3),
  ])

  return {
    streak: body.streak,
    best,
    userTotalGoals,
    userRank: leaderboard.user.rank,
    userTotalGoalsRank: leaderboard.user.totalGoalsRank,
    userDailyBest: leaderboard.user.dailyBest,
    userDailyRank: leaderboard.user.dailyRank,
    isNewBest,
    teamTotal,
    teams: leaderboard.teams,
    players: leaderboard.players,
    totalGoalsPlayers: leaderboard.totalGoalsPlayers,
    dailyPlayers: leaderboard.dailyPlayers,
    league,
    updatedAtMs: leaderboard.updatedAtMs,
  }
}

async function routeLeaderboard(): Promise<LeaderboardRsp> {
  const t3 = requirePostId()
  const leaderboard = await dbGetLeaderboard(
    t3,
    context.userId,
    context.username,
    context.postData,
  )
  const league = await dbGetLeagueSnapshot(
    leaderboard.user.selectedTeamId,
    Date.now(),
    leaderboard.user.pickedTeam,
    t3,
  )
  return {...leaderboard, league}
}

async function routeLeague(): Promise<LeagueRsp> {
  const t3 = requirePostId()
  const picked = context.userId
    ? await dbGetUserPickedTeam(context.userId)
    : null
  return dbGetLeagueSnapshot(picked?.slug ?? null, Date.now(), picked, t3)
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

  const pickedTeam = context.userId
    ? await dbGetUserPickedTeam(context.userId)
    : null
  let teamName = pickedTeam?.name
  if (!teamName && typeof body.team === 'string') {
    teamName = (await dbResolveTeam(t3, body.team))?.name
  }
  if (!teamName) {
    throw new HttpError(400, 'Pick your subreddit team before sharing')
  }

  const note = sanitizeShareNote(body.comment)
  const text = formatShareComment(body.streak, teamName, note)

  // Per Reddit Developer Rules: custom commentary may be posted top-level on t3,
  // whereas generic score-only comments must reply to a single pinned comment.
  if (note) {
    try {
      const comment = await reddit.submitComment({
        id: t3,
        text,
        runAs: 'USER',
      })
      return {commentId: comment.id, text, replyTarget: 'post'}
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (PERMISSION_DENIED_RE.test(msg)) {
        throw new HttpError(
          403,
          'Allow comment permission or reload the post to share your score.',
        )
      }
      throw err
    }
  }

  let pinnedCommentId = await ensurePinnedScoreComment(t3)
  try {
    const comment = await reddit.submitComment({
      id: pinnedCommentId,
      text,
      runAs: 'USER',
    })
    return {commentId: comment.id, text, replyTarget: 'pinned'}
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (PERMISSION_DENIED_RE.test(msg)) {
      throw new HttpError(
        403,
        'Allow comment permission or reload the post to share your score.',
      )
    }
    if (!PINNED_MISSING_RE.test(msg)) {
      throw err
    }
    await dbClearPinnedCommentId(t3)
    pinnedCommentId = await ensurePinnedScoreComment(t3)
    const comment = await reddit.submitComment({
      id: pinnedCommentId,
      text,
      runAs: 'USER',
    })
    return {commentId: comment.id, text, replyTarget: 'pinned'}
  }
}

async function routeSubscribe(): Promise<SubscribeSubredditRsp> {
  requirePostId()
  const userId = requireUserId()
  requireUsername()
  const subredditName = context.subredditName?.trim()
  if (!subredditName) {
    throw new HttpError(400, 'Missing subreddit context')
  }

  try {
    await reddit.subscribeToCurrentSubreddit()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (PERMISSION_DENIED_RE.test(msg)) {
      console.warn(`subscribe permission not granted: ${msg}`)
      throw new HttpError(
        403,
        'Allow subscribe permission or reload the post to subscribe.',
      )
    }
    console.warn(`subscribe failed: ${msg}`)
    throw new HttpError(502, 'Could not subscribe right now. Please try again.')
  }
  await dbSetUserSubscribedSubreddit(subredditName, userId)
  return {subscribed: true, subredditName}
}

async function routeAppInstall(): Promise<TriggerResponse> {
  const postTitle = '⚽ Pawnalty — Rep Your Subreddit & Shoot!'
  const teams = [...DEFAULT_TEAMS]
  const post = await reddit.submitCustomPost({
    title: postTitle,
    postData: {postTitle: 'Pawnalty'},
  })
  await dbSavePostMeta(post.id, teams, 'Pawnalty')
  await ensurePinnedScoreComment(post.id).catch(() => null)
  return {}
}

async function routePostDelete(
  reqMsg: IncomingMessage,
): Promise<TriggerResponse> {
  const payload = await readJson<Partial<OnPostDeleteRequest>>(reqMsg)
  if (isValidPostId(payload.postId)) {
    await dbDeletePostData(payload.postId)
  }
  return {}
}

async function routeCommentDelete(
  reqMsg: IncomingMessage,
): Promise<TriggerResponse> {
  const payload = await readJson<Partial<OnCommentDeleteRequest>>(reqMsg)
  if (
    isValidPostId(payload.postId) &&
    typeof payload.commentId === 'string' &&
    payload.commentId
  ) {
    await dbHandleCommentDeleted(payload.postId, payload.commentId)
  }
  return {}
}

async function routeSchedulerLeagueDaily(): Promise<TriggerResponse> {
  await dbRunLeagueMatchmaking('cron', Date.now(), context.postId)
  return {}
}

async function routeMenuLeagueMatchmaking(): Promise<UiResponse> {
  const res = await dbRunLeagueMatchmaking('manual', Date.now(), context.postId)
  const champNote = res.seasonChampion
    ? ` Champion: r/${res.seasonChampion}!`
    : ''
  return {
    showToast: {
      text: `Season ${res.season} Day ${res.dayOfWeek}/7 (${res.fixturesDayKey}): ${res.fixtureTeamsCount} teams paired.${champNote}`,
      appearance: 'success',
    },
  }
}

function routeMenuNewPost(): UiResponse {
  return {
    showForm: {
      name: 'createMatchForm',
      form: {
        title: 'Create Pawnalty Match',
        description:
          'Launch a Pawnalty shootout post where every player picks their subreddit team.',
        acceptLabel: 'Launch Match Post',
        fields: [
          {
            type: 'string',
            name: 'title',
            label: 'Post Title',
            defaultValue: '⚽ Pawnalty — Rep Your Subreddit & Shoot!',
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
  const title =
    values.title?.trim() || '⚽ Pawnalty — Rep Your Subreddit & Shoot!'

  const post = await reddit.submitCustomPost({
    title,
    postData: {postTitle: title},
  })
  await dbSavePostMeta(post.id, [...DEFAULT_TEAMS], title)
  await ensurePinnedScoreComment(post.id).catch(() => null)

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

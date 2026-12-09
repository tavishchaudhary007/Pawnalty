import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, realtime, reddit} from '@devvit/web/server'
import type {
  JsonObject,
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
  type ConsumeReviveReq,
  type ConsumeReviveRsp,
  type CreateMatchFormValues,
  type CreateShootoutReq,
  type CreateShootoutRsp,
  DEFAULT_TEAMS,
  type DeleteShootoutReq,
  type DeleteShootoutRsp,
  type EditShootoutReq,
  type EditShootoutRsp,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  formatShareComment,
  formatShootoutShareComment,
  formatSubredditDisplay,
  type GameInitRsp,
  GLOBAL_REALTIME_CHANNEL,
  type GoalReq,
  type GoalRsp,
  getPostRealtimeChannel,
  isValidStreak,
  type LeaderboardRsp,
  type LeagueRsp,
  LIVE_MATCHES_PAGE_SIZE,
  type LiveScoreRealtimeMsg,
  MAX_STREAK_EXCLUSIVE,
  type MatchesTodayRsp,
  normalizeSubredditInput,
  type PickTeamReq,
  type PickTeamRsp,
  type PlayMode,
  runTag,
  type ShareScoreReq,
  type ShareScoreRsp,
  type ShootoutBrowseRsp,
  type ShootoutBrowseSort,
  type ShootoutPostData,
  type ShootoutSummary,
  type StartRunReq,
  type StartRunRsp,
  type SubmitScoreReq,
  type SubmitScoreRsp,
  type SubscribeSubredditRsp,
  sanitizeShareNote,
  sanitizeSubredditIconUrl,
  type TeamLookupRsp,
  type TeamSuggestionsRsp,
} from '../shared/api.ts'
import {FEATURES} from '../shared/features.ts'
import type {
  MarketMatchRsp,
  MarketMineRsp,
  MarketStakeReq,
  TopPredictorsRsp,
} from '../shared/market.ts'
import {
  hashRuleset,
  type RulesetV1,
  summarizeRuleset,
  validateAndClampRuleset,
  validateShootoutTitle,
} from '../shared/ruleset.ts'
import type {TomorrowRsp} from '../shared/tomorrow.ts'
import {
  DAILY_TWISTS,
  getPresetRulesetForTwist,
  getTwistById,
} from '../shared/twists.ts'
import {
  canManageShootout,
  dbBackfillUserTeamIcon,
  dbBrowseShootouts,
  dbCheckRateLimit,
  dbClaimDailyFlairUpdate,
  dbClaimIconRepair,
  dbClaimRecapLock,
  dbClearPinnedCommentId,
  dbConsumeRevive,
  dbConsumeRunToken,
  dbCountOutsidePlayers,
  dbCreateShootoutRecord,
  dbDeletePostData,
  dbDeleteShootout,
  dbEnsurePrimaryPostId,
  dbGetCachedSubredditLookup,
  dbGetChallengeSummary,
  dbGetCreatorShootoutStats,
  dbGetCreatorVerifiedClear,
  dbGetEffectiveNowMs,
  dbGetLeaderboard,
  dbGetLeagueSnapshot,
  dbGetMatchesToday,
  dbGetModCache,
  dbGetMostPlayedShootoutForDay,
  dbGetPinnedCommentId,
  dbGetPlayerHonours,
  dbGetPlayInfoDismissed,
  dbGetPostTitle,
  dbGetPrimaryPostId,
  dbGetSettledMatchesForDay,
  dbGetShootoutById,
  dbGetShootoutByPost,
  dbGetShootoutOwner,
  dbGetShootoutParentPreview,
  dbGetStreakSummary,
  dbGetTeamSuggestions,
  dbGetTomorrow,
  dbGetUserPickedTeam,
  dbGetUserSubscribedSubreddit,
  dbHandleCommentDeleted,
  dbHasCreatedShootoutToday,
  dbIssueRunToken,
  dbLinkUpdatedVersion,
  dbMarkCreatorTestCleared,
  dbMarkRecapPosted,
  dbMarkShootoutCreatedToday,
  dbMarkTomorrowShown,
  dbModEndSeasonNow,
  dbModGrantStreakRevives,
  dbModPromoteShootoutForTomorrow,
  dbModSetFakeDate,
  dbModSetTwistOverride,
  dbOverwriteShootout,
  dbRecordGoal,
  dbRecordScore,
  dbRecordShootoutAttempt,
  dbResolveTeam,
  dbRunLeagueMatchmaking,
  dbSavePostMeta,
  dbSetCachedSubredditLookup,
  dbSetModCache,
  dbSetPinnedCommentId,
  dbSetPlayInfoDismissed,
  dbSetPrimaryPostId,
  dbSetUserPickedTeam,
  dbSetUserSubscribedSubreddit,
  dbShouldBroadcastGlobalRealtime,
  type RunMatchmakingResult,
  type ShootoutViewer,
} from './db.ts'
import {
  buildDailyRecapMarkdown,
  formatDailyPostTitle,
  getLeagueCalendar,
} from './league.ts'
import {
  allowMarketBroadcast,
  assertCanJoinTeam,
  attachMarketSummaries,
  fpCreditGoal,
  getCalledIt,
  getMatchMarket,
  getMineMarket,
  getTopPredictors,
  MarketError,
  placeStake,
  seasonForDay,
  settleMarketsForDay,
  toLiveUpdate,
} from './market.ts'

const RATE_LIMIT_WINDOW_SEC = 60
const MAX_RUN_STARTS_PER_WINDOW = 60
const MAX_SCORE_SUBMISSIONS_PER_WINDOW = 30
const MAX_GOAL_SUBMISSIONS_PER_WINDOW = 120

type AnyRsp =
  | MarketMatchRsp
  | MarketMineRsp
  | TopPredictorsRsp
  | TomorrowRsp
  | {seen: true}
  | DeleteShootoutRsp
  | EditShootoutRsp
  | GoalRsp
  | MatchesTodayRsp
  | GameInitRsp
  | TeamLookupRsp
  | TeamSuggestionsRsp
  | PickTeamRsp
  | StartRunRsp
  | ConsumeReviveRsp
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
  '⚽ Share your goals — drop your streak score in the replies below!'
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
        rsp = await routeStartRun(reqMsg)
        break
      case Endpoint.ConsumeRevive:
        rsp = await routeConsumeRevive(reqMsg)
        break
      case Endpoint.Score:
        rsp = await routeScore(reqMsg)
        break
      case Endpoint.Leaderboard:
        rsp = await routeLeaderboard()
        break
      case Endpoint.Goal:
        rsp = await routeGoal(reqMsg)
        break
      case Endpoint.League:
        rsp = await routeLeague()
        break
      case Endpoint.Tomorrow:
        rsp = await routeTomorrow()
        break
      case Endpoint.TomorrowSeen:
        rsp = await routeTomorrowSeen()
        break
      case Endpoint.MarketMatch:
        rsp = await routeMarketMatch(url)
        break
      case Endpoint.MarketStake:
        rsp = await routeMarketStake(reqMsg)
        break
      case Endpoint.MarketMine:
        rsp = await routeMarketMine()
        break
      case Endpoint.MarketTop:
        rsp = await routeMarketTop()
        break
      case Endpoint.MatchesToday:
        rsp = await routeMatchesToday(url)
        break
      case Endpoint.Share:
        rsp = await routeShare(reqMsg)
        break
      case Endpoint.Subscribe:
        rsp = await routeSubscribe()
        break
      case Endpoint.DismissPlayInfo:
        rsp = await routeDismissPlayInfo()
        break
      case Endpoint.ShootoutPost:
        rsp = await routeShootoutPost()
        break
      case Endpoint.ShootoutEdit:
        rsp = await routeEditShootout(reqMsg)
        break
      case Endpoint.ShootoutDelete:
        rsp = await routeDeleteShootout(reqMsg)
        break
      case Endpoint.ShootoutSummary:
        rsp = await routeShootoutSummary(url)
        break
      case Endpoint.ShootoutCreate:
        rsp = await routeCreateShootout(reqMsg)
        break
      case Endpoint.ShootoutBrowse:
        rsp = await routeShootoutBrowse(url)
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
      case Endpoint.OnMenuModDate:
        rsp = await routeMenuModDate()
        break
      case Endpoint.OnMenuModTwist:
        rsp = await routeMenuModTwist()
        break
      case Endpoint.OnMenuModGrant:
        rsp = routeMenuModGrant()
        break
      case Endpoint.OnMenuModEndSeason:
        rsp = await routeMenuModEndSeason()
        break
      case Endpoint.OnMenuModPromoteShootout:
        rsp = await routeMenuModPromoteShootout()
        break
      case Endpoint.OnMenuBackfillRecap:
        rsp = await routeMenuBackfillRecap()
        break
      case Endpoint.OnSchedulerLeagueDaily:
        rsp = await routeSchedulerLeagueDaily()
        break
      case Endpoint.OnFormCreateMatch:
        rsp = await routeFormCreateMatch(reqMsg)
        break
      case Endpoint.OnFormModDate:
        rsp = await routeFormModDate(reqMsg)
        break
      case Endpoint.OnFormModTwist:
        rsp = await routeFormModTwist(reqMsg)
        break
      case Endpoint.OnFormModGrant:
        rsp = await routeFormModGrant(reqMsg)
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

/**
 * Looks up teams in the standings that have no icon and fills them in, so a logo that
 * was missing at pick time shows up for everyone. At most 3 teams per call, each team
 * is retried at most every 6 hours, and the wait is capped so init stays fast.
 */
async function repairMissingTeamIcons(
  teams: Array<{id: string; iconUrl?: string | null}>,
): Promise<void> {
  const claimed: Array<{id: string; iconUrl?: string | null}> = []
  for (const team of teams.filter(t => !t.iconUrl).slice(0, 12)) {
    if (claimed.length >= 3) break
    if (await dbClaimIconRepair(team.id).catch(() => false)) claimed.push(team)
  }
  if (claimed.length === 0) return
  const work = Promise.all(
    claimed.map(async team => {
      try {
        const rsp = await lookupAndCacheSubreddit(team.id, true)
        if (rsp.valid && rsp.team.iconUrl) team.iconUrl = rsp.team.iconUrl
      } catch {
        // Keep the vector crest when Reddit has no icon or is unavailable.
      }
    }),
  )
  await Promise.race([work, new Promise(r => setTimeout(r, 2500))])
}

async function lookupAndCacheSubreddit(
  rawName: string,
  force = false,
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
      (cached.iconFallbackChecked && !force)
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

/** Best-effort Reddit avatar; never blocks or fails init. */
async function getUserAvatarUrl(
  username: string | undefined,
): Promise<string | null> {
  if (!username) return null
  try {
    return sanitizeSubredditIconUrl(await reddit.getSnoovatarUrl(username))
  } catch {
    return null
  }
}

async function routeInit(): Promise<GameInitRsp> {
  const t3 = requirePostId()
  const isShootoutPost =
    (context.postData as Partial<ShootoutPostData> | undefined)?.kind ===
    'shootout'
  const [
    leaderboard,
    postTitle,
    subscribedSubreddit,
    streak,
    challenge,
    playInfoDismissed,
    shootoutPost,
    creatorStats,
  ] = await Promise.all([
    dbGetLeaderboard(t3, context.userId, context.username, context.postData),
    dbGetPostTitle(t3, context.postData),
    dbGetUserSubscribedSubreddit(context.subredditName, context.userId),
    dbGetStreakSummary(context.userId),
    dbGetChallengeSummary(context.userId),
    dbGetPlayInfoDismissed(context.userId),
    dbGetShootoutByPost(t3, context.postData, context.username),
    dbGetCreatorShootoutStats(context.userId),
    isShootoutPost ? Promise.resolve() : dbEnsurePrimaryPostId(t3),
  ])
  await repairMissingTeamIcons(leaderboard.teams)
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
    context.username,
  )
  const avatarUrl = await getUserAvatarUrl(context.username)
  return {
    ...leaderboard,
    avatarUrl,
    postTitle,
    subredditName: context.subredditName ?? null,
    subscribedSubreddit,
    league,
    streak,
    challenge,
    shootoutPost: await attachManage(shootoutPost),
    creatorStats,
    playInfoDismissed,
  }
}

async function routeDismissPlayInfo(): Promise<{dismissed: true}> {
  const userId = requireUserId()
  await dbSetPlayInfoDismissed(userId)
  return {dismissed: true}
}

async function routeShootoutPost(): Promise<ShootoutSummary> {
  const t3 = requirePostId()
  const so = await dbGetShootoutByPost(t3, context.postData, context.username)
  if (!so) {
    throw new HttpError(404, 'Shootout not found on this post')
  }
  return attachManage(so)
}

/** Whether the caller is a moderator of the current subreddit (cached 10 minutes). */
async function resolveIsMod(): Promise<boolean> {
  const sub = context.subredditName
  const userId = context.userId
  if (!sub || !userId) return false
  const cached = await dbGetModCache(sub, userId).catch(() => null)
  if (cached !== null) return cached
  let isMod = false
  try {
    const user = await reddit.getCurrentUser()
    const perms = user ? await user.getModPermissionsForSubreddit(sub) : []
    isMod = perms.length > 0
  } catch {
    isMod = false
  }
  await dbSetModCache(sub, userId, isMod).catch(() => {})
  return isMod
}

async function getShootoutViewer(): Promise<ShootoutViewer> {
  return {
    userId: context.userId,
    username: context.username,
    isMod: await resolveIsMod(),
  }
}

/** Adds the server-computed canManage flag. The endpoints check again on their own. */
async function attachManage(so: ShootoutSummary): Promise<ShootoutSummary>
async function attachManage(
  so: ShootoutSummary | null | undefined,
): Promise<ShootoutSummary | null>
async function attachManage(
  so: ShootoutSummary | null | undefined,
): Promise<ShootoutSummary | null> {
  if (!so) return null
  const owner = await dbGetShootoutOwner(so.id)
  if (!owner) return so
  const viewer = await getShootoutViewer()
  return {...so, canManage: canManageShootout(viewer, owner)}
}

/** Loads any shootout by id, so Browse can play it in place. */
async function routeShootoutSummary(url: URL): Promise<ShootoutSummary> {
  requirePostId()
  const so = await dbGetShootoutById(
    url.searchParams.get('id') ?? '',
    context.username,
  )
  if (!so) {
    throw new HttpError(404, 'Shootout not found')
  }
  return attachManage(so)
}

async function routeShootoutBrowse(url: URL): Promise<ShootoutBrowseRsp> {
  const rawSort = url.searchParams.get('sort')
  const sort: ShootoutBrowseSort =
    rawSort === 'hot' || rawSort === 'brutal' ? rawSort : 'new'
  const rawPage = Number(url.searchParams.get('page') ?? '1')
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1
  return dbBrowseShootouts(sort, page, Date.now(), await getShootoutViewer())
}

/** Deletes a shootout. Only its creator or a mod of the subreddit may do this. */
async function routeDeleteShootout(
  reqMsg: IncomingMessage,
): Promise<DeleteShootoutRsp> {
  requireUserId()
  const body = await readJson<Partial<DeleteShootoutReq>>(reqMsg)
  const owner = await dbGetShootoutOwner(
    typeof body.shootoutId === 'string' ? body.shootoutId : '',
  )
  if (!owner) throw new HttpError(404, 'Shootout not found')
  if (!canManageShootout(await getShootoutViewer(), owner)) {
    throw new HttpError(
      403,
      'Only the creator or a mod can delete this shootout.',
    )
  }
  if (!owner.deleted) {
    await dbDeleteShootout(owner.id)
    // Best effort: only works when this app is allowed to delete that post.
    try {
      const post = await reddit.getPostById(owner.postId)
      await post.delete()
    } catch {
      // The post stays; the shootout screen already says it was deleted.
    }
  }
  return {deleted: true}
}

/**
 * Edits a shootout. Nobody else has played it: the same post is overwritten.
 * Others have played it: a new version gets a new post, and the old one links to it.
 */
async function routeEditShootout(
  reqMsg: IncomingMessage,
): Promise<EditShootoutRsp> {
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<EditShootoutReq>>(reqMsg)
  const owner = await dbGetShootoutOwner(
    typeof body.shootoutId === 'string' ? body.shootoutId : '',
  )
  if (!owner) throw new HttpError(404, 'Shootout not found')
  if (!canManageShootout(await getShootoutViewer(), owner)) {
    throw new HttpError(
      403,
      'Only the creator or a mod can edit this shootout.',
    )
  }
  if (owner.deleted) throw new HttpError(410, 'This shootout was deleted.')

  const rulesCheck = validateAndClampRuleset(body.ruleset)
  if (!rulesCheck.ok) throw new HttpError(400, rulesCheck.error)
  const ruleset = rulesCheck.ruleset
  const nameCheck = validateShootoutTitle(body.name ?? owner.title, ruleset)
  if (!nameCheck.ok) throw new HttpError(400, nameCheck.error)
  const cleanTitle = nameCheck.title

  // New rules must be cleared once in Test, same as when posting.
  let creatorBest = owner.creatorBest
  if (hashRuleset(ruleset) !== owner.rulesetHash) {
    const verified = await dbGetCreatorVerifiedClear(
      userId,
      hashRuleset(ruleset),
    )
    if (!verified) {
      throw new HttpError(
        400,
        'Clear your own Shootout once using Test before saving!',
      )
    }
    creatorBest = verified.bestScore
  }

  const outsidePlayers = await dbCountOutsidePlayers(
    owner.postId,
    owner.creatorUsername,
  )
  if (outsidePlayers === 0) {
    await dbOverwriteShootout(owner.id, {
      title: cleanTitle,
      ruleset,
      creatorBest,
    })
    const saved = await dbGetShootoutById(owner.id, username)
    if (!saved) throw new HttpError(404, 'Shootout not found')
    return {
      mode: 'overwritten',
      shootout: await attachManage(saved),
      postUrl: owner.postUrl,
    }
  }

  // Someone else has played: scores stay on v1 and v2 gets its own post.
  if (!canManageShootout({userId, username}, owner)) {
    throw new HttpError(
      403,
      'Only the creator can publish an updated version once others have played.',
    )
  }
  const subName = context.subredditName?.trim()
  if (!subName) {
    throw new HttpError(400, 'Missing subreddit context for creating a post')
  }
  const published = await publishShootoutPost({
    userId,
    username,
    subName,
    cleanTitle,
    ruleset,
    creatorBest,
    parentPreview: null,
  })
  await dbLinkUpdatedVersion(owner.id, published.shootout.id, published.postUrl)
  return {
    mode: 'new_version',
    shootout: await attachManage(published.shootout),
    postUrl: published.postUrl,
  }
}

/** Publishes a shootout as a Reddit post as the user and stores its record. */
async function publishShootoutPost(opts: {
  userId: string
  username: string
  subName: string
  cleanTitle: string
  ruleset: RulesetV1
  creatorBest: number
  parentPreview: Awaited<ReturnType<typeof dbGetShootoutParentPreview>> | null
}): Promise<CreateShootoutRsp> {
  const {userId, username, subName, cleanTitle, ruleset, parentPreview} = opts
  const shootoutId = `so_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const fullPostTitle = parentPreview
    ? `Remix of u/${parentPreview.creatorUsername}: ${cleanTitle} · score ${ruleset.rules.target} to clear`
    : `u/${username}'s Shootout: ${cleanTitle} · score ${ruleset.rules.target} to clear`
  const summaryText = summarizeRuleset(ruleset)
  const postData: ShootoutPostData = {
    kind: 'shootout',
    shootoutId,
    postTitle: cleanTitle,
    ruleset,
  }

  let post: {id: T3; url: string}
  try {
    post = await reddit.submitCustomPost({
      title: fullPostTitle,
      runAs: 'USER',
      subredditName: subName,
      userGeneratedContent: {
        text: `${cleanTitle} — ${summaryText}`,
      },
      textFallback: {
        text: `${fullPostTitle}\n${summaryText}`,
      },
      postData: postData as unknown as JsonObject,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (PERMISSION_DENIED_RE.test(msg)) {
      throw new HttpError(
        403,
        'Allow permission to post from your Reddit account.',
      )
    }
    throw err
  }

  const shootout = await dbCreateShootoutRecord({
    shootoutId,
    postId: post.id,
    postUrl: post.url,
    creatorUserId: userId,
    creatorUsername: username,
    title: cleanTitle,
    ruleset,
    creatorBest: opts.creatorBest,
    parentId: parentPreview?.id ?? null,
  })
  await ensurePinnedScoreComment(post.id).catch(() => null)

  return {shootout, postUrl: post.url}
}

async function routeCreateShootout(
  reqMsg: IncomingMessage,
): Promise<CreateShootoutRsp> {
  const userId = requireUserId()
  const username = requireUsername()
  const subName = context.subredditName?.trim()
  if (!subName) {
    throw new HttpError(400, 'Missing subreddit context for creating a post')
  }

  const body = await readJson<Partial<CreateShootoutReq>>(reqMsg)
  const rulesCheck = validateAndClampRuleset(body.ruleset)
  if (!rulesCheck.ok) {
    throw new HttpError(400, rulesCheck.error)
  }
  const ruleset = rulesCheck.ruleset

  const nameCheck = validateShootoutTitle(body.name, ruleset)
  if (!nameCheck.ok) {
    throw new HttpError(400, nameCheck.error)
  }
  const cleanTitle = nameCheck.title

  const [createdToday, verifiedClear, parentPreview] = await Promise.all([
    dbHasCreatedShootoutToday(userId),
    dbGetCreatorVerifiedClear(userId, hashRuleset(ruleset)),
    typeof body.parentId === 'string'
      ? dbGetShootoutParentPreview(body.parentId)
      : Promise.resolve(null),
  ])
  if (createdToday) {
    throw new HttpError(
      429,
      'Limit 1 custom Shootout per user per UTC day. Try again tomorrow!',
    )
  }
  if (!verifiedClear) {
    throw new HttpError(
      400,
      'Clear your own Shootout once using Test before posting!',
    )
  }

  const published = await publishShootoutPost({
    userId,
    username,
    subName,
    cleanTitle,
    ruleset,
    creatorBest: verifiedClear.bestScore,
    parentPreview,
  })
  await dbMarkShootoutCreatedToday(userId)
  return published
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

  if (FEATURES.market) {
    try {
      await assertCanJoinTeam(userId, lookup.team.slug)
    } catch (err) {
      if (err instanceof MarketError) {
        throw new HttpError(err.status, err.message)
      }
      throw err
    }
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
      username,
    ),
    flairPromise,
  ])

  const teamPickMsg: LiveScoreRealtimeMsg = {
    type: 'team_pick',
    eventId: randomUUID(),
    teams: leaderboard.teams.slice(0, 30),
    updatedAtMs: leaderboard.updatedAtMs,
  }
  await broadcastRealtime(teamPickMsg, t3)

  return {
    pickedTeam: saved.pickedTeam,
    nextChangeAtMs: saved.nextChangeAtMs,
    teams: leaderboard.teams,
    league,
  }
}

async function broadcastRealtime(
  msg: LiveScoreRealtimeMsg,
  t3?: T3 | null,
): Promise<void> {
  const sends: Promise<unknown>[] = []
  if (t3) {
    sends.push(realtime.send(getPostRealtimeChannel(t3), msg))
  }
  const allowGlobal = await dbShouldBroadcastGlobalRealtime().catch(() => false)
  if (allowGlobal) {
    sends.push(realtime.send(GLOBAL_REALTIME_CHANNEL, msg))
  }
  if (sends.length > 0) {
    await Promise.allSettled(sends)
  }
}

async function routeStartRun(reqMsg: IncomingMessage): Promise<StartRunRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<StartRunReq>>(reqMsg)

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

  const mode: PlayMode =
    body.mode === 'league'
      ? 'league'
      : body.mode === 'challenge'
        ? 'challenge'
        : body.mode === 'shootout'
          ? 'shootout'
          : body.mode === 'shootout_test'
            ? 'shootout_test'
            : 'classic'
  let twistId = getTwistById(body.twistId)?.id
  let ruleset: RulesetV1 | undefined
  let playedShootoutId: string | undefined
  if (mode === 'shootout') {
    const so =
      typeof body.shootoutId === 'string' && body.shootoutId
        ? await dbGetShootoutById(body.shootoutId, username)
        : await dbGetShootoutByPost(t3, context.postData, username)
    if (!so) {
      throw new HttpError(404, 'Shootout not found')
    }
    if (so.deleted) {
      throw new HttpError(410, 'This shootout was deleted.')
    }
    ruleset = so.ruleset
    playedShootoutId = so.id
  } else if (body.ruleset !== undefined) {
    const check = validateAndClampRuleset(body.ruleset)
    if (!check.ok) {
      throw new HttpError(400, check.error)
    }
    ruleset = check.ruleset
  } else if (mode === 'shootout_test') {
    throw new HttpError(400, 'ruleset is required to test a custom Shootout')
  } else if (mode === 'challenge') {
    const cal = getLeagueCalendar(await dbGetEffectiveNowMs())
    const chal = await dbGetChallengeSummary(userId)
    if (!twistId) {
      twistId = chal.twist.id ?? DAILY_TWISTS[cal.dayOfWeek - 1]?.id
    }
    if (chal.promotedFrom && chal.ruleset) {
      ruleset = chal.ruleset
    } else if (twistId) {
      ruleset = getPresetRulesetForTwist(twistId, cal.dayKey)
    }
  }

  const runToken = randomUUID()
  const issued = await dbIssueRunToken(
    t3,
    userId,
    username,
    runToken,
    Date.now(),
    {
      mode,
      ...(twistId ? {twistId} : {}),
      ...(ruleset ? {ruleset} : {}),
      ...(playedShootoutId ? {shootoutId: playedShootoutId} : {}),
    },
  )
  return {
    runToken,
    issuedAtMs: issued.issuedAtMs,
    expiresAtMs: issued.expiresAtMs,
    mode: issued.mode,
    ...(issued.twistId ? {twistId: issued.twistId} : {}),
    ...(issued.ruleset ? {ruleset: issued.ruleset} : {}),
    revivesAvailable: issued.revivesAvailable,
  }
}

async function routeConsumeRevive(
  reqMsg: IncomingMessage,
): Promise<ConsumeReviveRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  requireUsername()
  const body = await readJson<Partial<ConsumeReviveReq>>(reqMsg)
  const res = await dbConsumeRevive(t3, userId, body.runToken)
  if (!res.ok) {
    throw new HttpError(res.status, res.error)
  }
  return {ok: true, revivesLeft: res.revivesLeft}
}

/** Credits one goal immediately so it counts even if the player leaves mid-run. */
async function routeGoal(reqMsg: IncomingMessage): Promise<GoalRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<GoalReq>>(reqMsg)

  const withinLimit = await dbCheckRateLimit(
    'goal_submit',
    userId,
    MAX_GOAL_SUBMISSIONS_PER_WINDOW,
    RATE_LIMIT_WINDOW_SEC,
  )
  if (!withinLimit) {
    throw new HttpError(429, 'Too many goals in a short time.')
  }
  const pickedTeam = await dbGetUserPickedTeam(userId)
  if (!pickedTeam) return {counted: false}

  const res = await dbRecordGoal(
    t3,
    userId,
    username,
    pickedTeam.slug,
    body.runToken,
    body.shotIndex,
  )
  if (!res.ok) throw new HttpError(res.status, res.error)
  if (res.counted && FEATURES.market) {
    await fpCreditGoal(userId).catch(() => {})
  }
  if (res.counted) {
    const msg: LiveScoreRealtimeMsg = {
      type: 'score_update',
      eventId: randomUUID(),
      postId: t3,
      teamId: pickedTeam.slug,
      teamTotal: res.teamTotal,
      teams: [],
      dayKey: res.dayKey,
      teamDayGoals: res.teamDayGoals,
      ...(typeof body.runToken === 'string'
        ? {runTag: runTag(body.runToken.trim())}
        : {}),
      ...(res.match ? {match: res.match} : {}),
      updatedAtMs: Date.now(),
    }
    await broadcastRealtime(msg, t3)
  }
  return {counted: res.counted}
}

async function routeScore(reqMsg: IncomingMessage): Promise<SubmitScoreRsp> {
  const t3 = requirePostId()
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<SubmitScoreReq>>(reqMsg)

  const rawStreak = body.streak
  const isNonNegInt =
    typeof rawStreak === 'number' &&
    Number.isInteger(rawStreak) &&
    rawStreak >= 0 &&
    rawStreak < MAX_STREAK_EXCLUSIVE
  if (!isNonNegInt || (rawStreak === 0 && typeof body.runToken !== 'string')) {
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

  const claim = await dbConsumeRunToken(t3, userId, body.runToken, rawStreak)
  if (!claim.ok) {
    throw new HttpError(claim.status, claim.error)
  }
  // Goals already credited one by one during the run are not added again.
  const creditedGoals = claim.creditedGoals

  if (
    rawStreak === 0 &&
    claim.mode !== 'shootout' &&
    claim.mode !== 'shootout_test'
  ) {
    throw new HttpError(
      400,
      `streak must be a positive integer under ${MAX_STREAK_EXCLUSIVE}`,
    )
  }

  if (claim.mode === 'shootout_test' || claim.mode === 'shootout') {
    const maxPts = Math.max(rawStreak, rawStreak * 12 + 3)
    const suppliedPts =
      typeof body.challengePoints === 'number' &&
      Number.isInteger(body.challengePoints)
        ? body.challengePoints
        : rawStreak
    const points = Math.max(0, Math.min(maxPts, suppliedPts))

    if (claim.mode === 'shootout_test') {
      const target = claim.ruleset?.rules.target ?? 1
      const verified = Boolean(claim.ruleset && points >= target)
      if (verified && claim.ruleset) {
        await dbMarkCreatorTestCleared(userId, claim.ruleset, points)
      }
      const [leaderboard, league, challenge, streakSummary] = await Promise.all(
        [
          dbGetLeaderboard(t3, userId, username, context.postData),
          dbGetLeagueSnapshot(
            targetTeamId ?? null,
            Date.now(),
            pickedTeam,
            t3,
            username,
          ),
          dbGetChallengeSummary(userId),
          dbGetStreakSummary(userId),
        ],
      )
      return {
        streak: rawStreak,
        challengePoints: points,
        challengeClearedNow: verified,
        shootoutVerifiedForBuilder: verified,
        best: leaderboard.user.best,
        userTotalGoals: leaderboard.user.totalGoals,
        userRank: leaderboard.user.rank,
        userTotalGoalsRank: leaderboard.user.totalGoalsRank,
        userDailyBest: leaderboard.user.dailyBest,
        userDailyRank: leaderboard.user.dailyRank,
        isNewBest: false,
        teamTotal: leaderboard.teams[0]?.goals ?? 0,
        teams: leaderboard.teams,
        players: leaderboard.players,
        totalGoalsPlayers: leaderboard.totalGoalsPlayers,
        dailyPlayers: leaderboard.dailyPlayers,
        league,
        streakSummary,
        challenge,
        updatedAtMs: leaderboard.updatedAtMs,
      }
    }

    // Shootout post run: counts toward play streak + Shootout post LB, NOT League or team totals.
    // A shootout played in place from Browse writes to its own post's leaderboard.
    const existingSo = claim.shootoutId
      ? await dbGetShootoutById(claim.shootoutId, username)
      : await dbGetShootoutByPost(t3, context.postData, username)
    if (!existingSo) {
      throw new HttpError(404, 'Shootout not found')
    }
    if (existingSo.deleted) {
      throw new HttpError(410, 'This shootout was deleted.')
    }
    const soRec = await dbRecordShootoutAttempt(
      existingSo.postId as T3,
      username,
      userId,
      points,
      existingSo.id,
      existingSo.ruleset.rules.target,
      Date.now(),
    )
    const [leaderboard, league, challenge, updatedSo] = await Promise.all([
      dbGetLeaderboard(t3, userId, username, context.postData),
      dbGetLeagueSnapshot(
        targetTeamId ?? null,
        Date.now(),
        pickedTeam,
        t3,
        username,
      ),
      dbGetChallengeSummary(userId),
      dbGetShootoutById(existingSo.id, username),
    ])
    return {
      streak: rawStreak,
      challengePoints: points,
      challengeClearedNow: soRec.cleared,
      shootoutPost: await attachManage(updatedSo),
      best: leaderboard.user.best,
      userTotalGoals: leaderboard.user.totalGoals,
      userRank: leaderboard.user.rank,
      userTotalGoalsRank: leaderboard.user.totalGoalsRank,
      userDailyBest: leaderboard.user.dailyBest,
      userDailyRank: leaderboard.user.dailyRank,
      isNewBest: false,
      teamTotal: leaderboard.teams[0]?.goals ?? 0,
      teams: leaderboard.teams,
      players: leaderboard.players,
      totalGoalsPlayers: leaderboard.totalGoalsPlayers,
      dailyPlayers: leaderboard.dailyPlayers,
      league,
      streakSummary: soRec.streakSummary,
      challenge,
      unlockedRevive: soRec.unlockedRevive,
      streakCelebrationDay: soRec.streakCelebrationDay,
      updatedAtMs: leaderboard.updatedAtMs,
    }
  }

  if (!targetTeamId) {
    throw new HttpError(400, 'Pick your subreddit team before scoring')
  }

  const rec = await dbRecordScore(
    t3,
    username,
    targetTeamId,
    rawStreak,
    userId,
    Date.now(),
    {
      mode: claim.mode,
      creditedGoals,
      ...(claim.twistId ? {twistId: claim.twistId} : {}),
      ...(typeof body.challengePoints === 'number'
        ? {challengePoints: body.challengePoints}
        : {}),
    },
  )
  const [leaderboard, league, challenge] = await Promise.all([
    dbGetLeaderboard(t3, userId, username, context.postData),
    dbGetLeagueSnapshot(targetTeamId, Date.now(), pickedTeam, t3, username),
    dbGetChallengeSummary(userId),
  ])

  if (context.subredditName && pickedTeam) {
    const streakCount = rec.streakSummary?.count ?? 0
    const streakPart = streakCount > 0 ? ` · 🔥${streakCount}` : ''
    const flairText = rec.isUserTeamMvp
      ? `👑 ${pickedTeam.name} MVP${streakPart}`
      : `⚽ ${pickedTeam.name}${streakPart}`
    void dbClaimDailyFlairUpdate(userId, flairText)
      .then(allowed => {
        if (!allowed || !context.subredditName) return
        return reddit.setUserFlair({
          subredditName: context.subredditName,
          username,
          text: flairText,
        })
      })
      .catch(() => {})
  }

  const eventId = randomUUID()
  const realtimeMsg: LiveScoreRealtimeMsg = {
    type: 'score_update',
    eventId,
    postId: t3,
    teamId: targetTeamId,
    teamTotal: rec.teamTotal,
    teams: leaderboard.teams.slice(0, 30),
    players: leaderboard.players,
    totalGoalsPlayers: leaderboard.totalGoalsPlayers,
    dailyPlayers: leaderboard.dailyPlayers,
    dayKey: rec.dayKey,
    teamDayGoals: rec.teamDayGoals,
    ...(league.honours ? {honours: league.honours} : {}),
    ...(rec.match ? {match: rec.match} : {}),
    updatedAtMs: leaderboard.updatedAtMs,
  }
  await broadcastRealtime(realtimeMsg, t3)

  return {
    streak: rawStreak,
    ...(claim.mode === 'challenge'
      ? {
          challengePoints: rec.challengePoints,
          challengeClearedNow: rec.challengeClearedNow,
        }
      : {}),
    best: rec.best,
    userTotalGoals: rec.userTotalGoals,
    userRank: leaderboard.user.rank,
    userTotalGoalsRank: leaderboard.user.totalGoalsRank,
    userDailyBest: leaderboard.user.dailyBest,
    userDailyRank: leaderboard.user.dailyRank,
    isNewBest: rec.isNewBest,
    teamTotal: rec.teamTotal,
    teams: leaderboard.teams,
    players: leaderboard.players,
    totalGoalsPlayers: leaderboard.totalGoalsPlayers,
    dailyPlayers: leaderboard.dailyPlayers,
    league,
    ...(rec.streakSummary ? {streakSummary: rec.streakSummary} : {}),
    challenge,
    unlockedRevive: rec.unlockedRevive,
    streakCelebrationDay: rec.streakCelebrationDay,
    eventId,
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
  const [league, streak, challenge] = await Promise.all([
    dbGetLeagueSnapshot(
      leaderboard.user.selectedTeamId,
      Date.now(),
      leaderboard.user.pickedTeam,
      t3,
      context.username,
    ),
    dbGetStreakSummary(context.userId),
    dbGetChallengeSummary(context.userId),
  ])
  return {...leaderboard, league, streak, challenge}
}

async function routeLeague(): Promise<LeagueRsp> {
  const t3 = requirePostId()
  const picked = context.userId
    ? await dbGetUserPickedTeam(context.userId)
    : null
  return dbGetLeagueSnapshot(
    picked?.slug ?? null,
    Date.now(),
    picked,
    t3,
    context.username,
  )
}

/** Runs a market call and maps its errors to HTTP errors. */
async function marketCall<T>(fn: () => Promise<T>): Promise<T> {
  if (!FEATURES.market) throw new HttpError(404, 'not found')
  try {
    return await fn()
  } catch (err) {
    if (err instanceof MarketError) throw new HttpError(err.status, err.message)
    throw err
  }
}

async function routeMarketMatch(url: URL): Promise<MarketMatchRsp> {
  requirePostId()
  return marketCall(() =>
    getMatchMarket(url.searchParams.get('id') ?? '', context.userId),
  )
}

async function routeMarketTop(): Promise<TopPredictorsRsp> {
  requirePostId()
  return marketCall(async () => {
    const cal = getLeagueCalendar(await dbGetEffectiveNowMs())
    return {season: cal.season, top: await getTopPredictors(cal.season)}
  })
}

async function routeMarketMine(): Promise<MarketMineRsp> {
  requirePostId()
  return marketCall(async () => {
    const picked = context.userId
      ? await dbGetUserPickedTeam(context.userId)
      : null
    return getMineMarket(context.userId, picked?.slug ?? null)
  })
}

/** Place or add to a pick. Live odds go out on the global channel (max 1 per 2 s per market). */
async function routeMarketStake(
  reqMsg: IncomingMessage,
): Promise<MarketMatchRsp> {
  requirePostId()
  const userId = requireUserId()
  const username = requireUsername()
  const body = await readJson<Partial<MarketStakeReq>>(reqMsg)
  const view = await marketCall(() =>
    placeStake(userId, username, body.matchId ?? '', body.outcome, body.amount),
  )
  if (
    await allowMarketBroadcast(view.dayKey, view.matchId).catch(() => false)
  ) {
    const msg: LiveScoreRealtimeMsg = {
      type: 'market_update',
      eventId: randomUUID(),
      update: toLiveUpdate(view),
      updatedAtMs: Date.now(),
    }
    await realtime.send(GLOBAL_REALTIME_CHANNEL, msg).catch(() => {})
  }
  return view
}

/** Settles yesterday's markets after the daily rollover. Safe to run again. */
async function settleMarketsAfterRollover(
  mm: RunMatchmakingResult,
): Promise<void> {
  if (!FEATURES.market) return
  try {
    await settleMarketsForDay(mm.settledDayKey, seasonForDay(mm.settledDayKey))
  } catch (err) {
    console.error(
      `market settle failed: ${err instanceof Error ? err.message : err}`,
    )
  }
}

/** Tomorrow card data. Works for guests too (twist and countdown only). */
async function routeTomorrow(): Promise<TomorrowRsp> {
  if (!FEATURES.tomorrowCard) throw new HttpError(404, 'not found')
  requirePostId()
  const picked = context.userId
    ? await dbGetUserPickedTeam(context.userId)
    : null
  const data = await dbGetTomorrow(context.userId, picked)
  if (!FEATURES.market || !context.userId || !picked) return data
  // Today's pick on the player's own match, until it settles at midnight.
  try {
    const {match} = await getMineMarket(context.userId, picked.slug)
    const mine = match?.mine
    if (mine && match) {
      return {
        ...data,
        prediction: {
          pickLabel: match.outcomes[mine.outcome].label,
          stake: mine.stake,
          payoutMultiple:
            mine.stake > 0 ? mine.potentialPayout / mine.stake : null,
        },
      }
    }
  } catch {
    // The card works without it.
  }
  return data
}

async function routeTomorrowSeen(): Promise<{seen: true}> {
  if (!FEATURES.tomorrowCard) throw new HttpError(404, 'not found')
  requirePostId()
  if (context.userId) await dbMarkTomorrowShown(context.userId)
  return {seen: true}
}

/** Read-only: works for logged-out viewers (no team means no pinned match). */
async function routeMatchesToday(url: URL): Promise<MatchesTodayRsp> {
  requirePostId()
  const picked = context.userId
    ? await dbGetUserPickedTeam(context.userId)
    : null
  const cursor = Number(url.searchParams.get('cursor') ?? 0)
  const limit = Number(url.searchParams.get('limit') ?? LIVE_MATCHES_PAGE_SIZE)
  const rsp = await dbGetMatchesToday(
    picked?.slug ?? null,
    Number.isFinite(cursor) ? cursor : 0,
    Number.isFinite(limit) ? limit : LIVE_MATCHES_PAGE_SIZE,
  )
  // Odds and lock time per match, for logged-out viewers too.
  if (!FEATURES.market) return rsp
  return attachMarketSummaries(rsp).catch(() => rsp)
}

/**
 * Picks the post whose thread gets a Shootout share comment. A Shootout played
 * from Browse lives on its own post, so the reply must not go to the open post.
 */
async function resolveShootoutThread(
  shootoutId: unknown,
  fallback: T3,
): Promise<T3> {
  if (typeof shootoutId !== 'string' || !shootoutId) return fallback
  const so = await dbGetShootoutById(shootoutId, context.username).catch(
    () => null,
  )
  return (so?.postId as T3 | undefined) ?? fallback
}

async function submitUserCommentWithPinnedFallback(
  t3: T3,
  text: string,
  hasNote: boolean,
): Promise<ShareScoreRsp> {
  // Per Reddit Developer Rules: custom commentary may be posted top-level on t3,
  // whereas generic score-only comments must reply to a single pinned comment.
  if (hasNote) {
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

async function routeShare(reqMsg: IncomingMessage): Promise<ShareScoreRsp> {
  const t3 = requirePostId()
  const username = requireUsername()
  const body = await readJson<Partial<ShareScoreReq>>(reqMsg)

  if (body.shootoutResult) {
    const soScore = body.shootoutResult.score
    const soTarget = body.shootoutResult.target
    if (
      typeof soScore !== 'number' ||
      !Number.isInteger(soScore) ||
      soScore < 0 ||
      soScore >= MAX_STREAK_EXCLUSIVE ||
      typeof soTarget !== 'number' ||
      !Number.isInteger(soTarget) ||
      soTarget < 1
    ) {
      throw new HttpError(400, 'Invalid Shootout share result')
    }
    const note = sanitizeShareNote(body.comment)
    const text = formatShootoutShareComment(
      soScore,
      soTarget,
      Boolean(body.shootoutResult.cleared),
      note,
    )
    // Post the comment in the shootout's own thread, not in the post that is open
    // when the shootout is played from Browse.
    const threadT3 = await resolveShootoutThread(body.shootoutId, t3)
    return submitUserCommentWithPinnedFallback(threadT3, text, Boolean(note))
  }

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
  let teamSlug = pickedTeam?.slug
  if (!teamName && typeof body.team === 'string') {
    const resolved = await dbResolveTeam(t3, body.team)
    teamName = resolved?.name
    teamSlug = resolved?.id
  }
  if (!teamName) {
    throw new HttpError(400, 'Pick your subreddit team before sharing')
  }

  const [streakInfo, challengeInfo, honoursInfo] = await Promise.all([
    dbGetStreakSummary(context.userId),
    dbGetChallengeSummary(context.userId),
    dbGetPlayerHonours(teamSlug ?? null, username),
  ])

  const note = sanitizeShareNote(body.comment)
  const text = formatShareComment(body.streak, teamName, note, {
    streakCount: streakInfo.count,
    dailyCleared: challengeInfo.cleared,
    isTeamMvp: honoursInfo.isUserTeamMvp,
  })
  return submitUserCommentWithPinnedFallback(t3, text, Boolean(note))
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
  await dbSetPrimaryPostId(post.id)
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

async function postDailyGameAndRecap(
  mm: RunMatchmakingResult,
  fallbackPostHint?: T3 | null,
): Promise<void> {
  const claimed = await dbClaimRecapLock(mm.fixturesDayKey)
  if (!claimed) return

  const prevPrimary = (await dbGetPrimaryPostId()) ?? fallbackPostHint ?? null
  const cal = getLeagueCalendar(await dbGetEffectiveNowMs())
  const [challenge, league, mostPlayedShootout] = await Promise.all([
    dbGetChallengeSummary(undefined),
    dbGetLeagueSnapshot(null, Date.now(), null, prevPrimary ?? undefined),
    dbGetMostPlayedShootoutForDay(mm.settledDayKey),
  ])

  const recapText = buildDailyRecapMarkdown({
    season: mm.season,
    dayOfWeek: mm.dayOfWeek,
    yesterdayKey: mm.settledDayKey,
    twist: challenge.twist,
    settledMatches: mm.settledMatches,
    topStandings: league.standings,
    playerOfTheDay: league.honours?.playerOfTheDay ?? null,
    seasonChampion: mm.seasonChampion,
    championMvp: mm.championMvp,
    goldenBoot: mm.goldenBoot,
    mostPlayedShootout,
    todayKey: cal.dayKey,
    calledIt: FEATURES.market ? await getCalledIt(mm.settledDayKey) : null,
  })

  const postTitle = formatDailyPostTitle(cal, challenge.twist)
  let targetPostId: T3 | null = prevPrimary
  try {
    const newPost = await reddit.submitCustomPost({
      title: postTitle,
      postData: {postTitle},
    })
    await Promise.all([
      dbSavePostMeta(newPost.id, [...DEFAULT_TEAMS], postTitle),
      dbSetPrimaryPostId(newPost.id),
    ])
    targetPostId = newPost.id
  } catch {
    targetPostId = prevPrimary
  }

  if (!targetPostId) return
  try {
    const recapComment = await reddit.submitComment({
      id: targetPostId,
      text: recapText,
      runAs: 'APP',
    })
    if (typeof recapComment.distinguish === 'function') {
      await recapComment.distinguish(true).catch(() => {})
    }
    await Promise.all([
      dbSetPinnedCommentId(targetPostId, recapComment.id),
      dbMarkRecapPosted(mm.fixturesDayKey, recapComment.id),
    ])
  } catch {
    // Non-blocking if subreddit permissions prevent commenting during automated cron.
  }
}

async function emitGlobalLeagueSync(t3?: T3 | null): Promise<void> {
  const msg: LiveScoreRealtimeMsg = {
    type: 'league_sync',
    eventId: randomUUID(),
    updatedAtMs: Date.now(),
  }
  await broadcastRealtime(msg, t3)
}

async function routeSchedulerLeagueDaily(): Promise<TriggerResponse> {
  const primaryHint = context.postId ?? (await dbGetPrimaryPostId())
  const mm = await dbRunLeagueMatchmaking(
    'cron',
    Date.now(),
    primaryHint ?? undefined,
  )
  await settleMarketsAfterRollover(mm)
  await postDailyGameAndRecap(mm, primaryHint)
  await emitGlobalLeagueSync(primaryHint)
  return {}
}

async function routeMenuLeagueMatchmaking(): Promise<UiResponse> {
  const res = await dbRunLeagueMatchmaking('manual', Date.now(), context.postId)
  await settleMarketsAfterRollover(res)
  await emitGlobalLeagueSync(context.postId)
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

async function routeMenuModDate(): Promise<UiResponse> {
  const cal = getLeagueCalendar(await dbGetEffectiveNowMs())
  return {
    showForm: {
      name: 'modDateForm',
      form: {
        title: 'Set Fake UTC Date or Offset',
        description: `Current effective UTC date: ${cal.dayKey} (Season ${cal.season}, Day ${cal.dayOfWeek}/7). Clear both to reset to real time.`,
        acceptLabel: 'Apply Date',
        fields: [
          {
            type: 'string',
            name: 'fakeDate',
            label: 'Fake UTC Date (YYYY-MM-DD)',
            defaultValue: cal.dayKey,
          },
          {
            type: 'number',
            name: 'dayOffset',
            label: 'Or Day Offset (>= 0, ignored if date set)',
          },
        ],
      },
    },
  }
}

async function routeFormModDate(reqMsg: IncomingMessage): Promise<UiResponse> {
  const body = await readJson<{fakeDate?: string; dayOffset?: number}>(reqMsg)
  const res = await dbModSetFakeDate(body)
  await emitGlobalLeagueSync(context.postId)
  return {
    showToast: {
      text: `Effective UTC: ${res.effectiveDayKey} (Season ${res.season}, Day ${res.dayOfWeek}/7)`,
      appearance: 'success',
    },
  }
}

async function routeMenuModTwist(): Promise<UiResponse> {
  const challenge = await dbGetChallengeSummary(undefined)
  return {
    showForm: {
      name: 'modTwistForm',
      form: {
        title: "Force Today's Daily Twist",
        description: `Current active twist: ${challenge.twist.name}`,
        acceptLabel: 'Set Twist',
        fields: [
          {
            type: 'select',
            name: 'weekday',
            label: 'Twist Override',
            options: [
              {label: 'Auto (real/effective UTC weekday)', value: '0'},
              ...DAILY_TWISTS.map(t => ({
                label: `${t.dayName}: ${t.name} (Target ${t.target} ${t.unit})`,
                value: `${t.weekday}`,
              })),
            ],
            defaultValue: [`${challenge.twist.weekday}`],
          },
        ],
      },
    },
  }
}

async function routeFormModTwist(reqMsg: IncomingMessage): Promise<UiResponse> {
  const body = await readJson<{weekday?: string | string[]}>(reqMsg)
  const raw = Array.isArray(body.weekday) ? body.weekday[0] : body.weekday
  const twist = await dbModSetTwistOverride(Number(raw ?? '0'))
  await emitGlobalLeagueSync(context.postId)
  return {
    showToast: {
      text: `Active Daily Twist set to: ${twist.name} (Target ${twist.target} ${twist.unit})`,
      appearance: 'success',
    },
  }
}

function routeMenuModGrant(): UiResponse {
  return {
    showForm: {
      name: 'modGrantForm',
      form: {
        title: 'Grant Streak Days & Revives',
        description:
          'Sets play streak days and revives (0-2) on your account for testing.',
        acceptLabel: 'Grant',
        fields: [
          {
            type: 'number',
            name: 'streak',
            label: 'Streak Days',
            defaultValue: 7,
            required: true,
          },
          {
            type: 'number',
            name: 'revives',
            label: 'Revives (0-2)',
            defaultValue: 2,
            required: true,
          },
        ],
      },
    },
  }
}

async function routeFormModGrant(reqMsg: IncomingMessage): Promise<UiResponse> {
  const userId = requireUserId()
  const body = await readJson<{streak?: number; revives?: number}>(reqMsg)
  const summary = await dbModGrantStreakRevives(
    userId,
    Number(body.streak ?? 0),
    Number(body.revives ?? 0),
  )
  await emitGlobalLeagueSync(context.postId)
  return {
    showToast: {
      text: `Granted streak 🔥${summary.count} & ${summary.revives} revive(s).`,
      appearance: 'success',
    },
  }
}

async function routeMenuModEndSeason(): Promise<UiResponse> {
  const primaryHint = context.postId ?? (await dbGetPrimaryPostId())
  const res = await dbModEndSeasonNow(Date.now(), primaryHint ?? undefined)
  await postDailyGameAndRecap(res, primaryHint)
  await emitGlobalLeagueSync(primaryHint)
  const champNote = res.seasonChampion
    ? `Champion: r/${res.seasonChampion} (+1 ★)`
    : 'No season champion yet'
  return {
    showToast: {
      text: `Season ended! ${champNote}. Now Season ${res.season} Day ${res.dayOfWeek}/7 (${res.fixturesDayKey}).`,
      appearance: 'success',
    },
  }
}

async function routeMenuBackfillRecap(): Promise<UiResponse> {
  const t3 = requirePostId()
  const now = await dbGetEffectiveNowMs()
  const cal = getLeagueCalendar(now)
  const claimed = await dbClaimRecapLock(`backfill:${cal.dayKey}`)
  if (!claimed) {
    return {showToast: {text: 'Today\u2019s recap is already posted.'}}
  }
  const [challenge, league, mostPlayed, settled, calledIt] = await Promise.all([
    dbGetChallengeSummary(undefined),
    dbGetLeagueSnapshot(null, now, null, t3),
    dbGetMostPlayedShootoutForDay(cal.yesterdayKey),
    dbGetSettledMatchesForDay(cal.yesterdayKey),
    FEATURES.market ? getCalledIt(cal.yesterdayKey) : Promise.resolve(null),
  ])
  const recapText = buildDailyRecapMarkdown({
    season: cal.season,
    dayOfWeek: cal.dayOfWeek,
    yesterdayKey: cal.yesterdayKey,
    twist: challenge.twist,
    settledMatches: settled,
    topStandings: league.standings,
    playerOfTheDay: league.honours?.playerOfTheDay ?? null,
    mostPlayedShootout: mostPlayed,
    todayKey: cal.dayKey,
    calledIt,
  })
  try {
    // Replies under the one sticky comment, so the post keeps a single pin.
    const sticky = await ensurePinnedScoreComment(t3)
    await reddit.submitComment({id: sticky, text: recapText, runAs: 'APP'})
  } catch (err) {
    console.warn(
      `recap backfill failed: ${err instanceof Error ? err.message : err}`,
    )
    return {showToast: {text: 'Could not post the recap right now.'}}
  }
  return {
    showToast: {
      text: 'Daily recap posted under the sticky comment.',
      appearance: 'success',
    },
  }
}

async function routeMenuModPromoteShootout(): Promise<UiResponse> {
  const t3 = requirePostId()
  const promoted = await dbModPromoteShootoutForTomorrow(t3, context.postData)
  if (!promoted.ok) {
    return {
      showToast: promoted.error,
    }
  }
  await emitGlobalLeagueSync(t3)
  return {
    showToast: {
      text: `Promoted "${promoted.title}" by u/${promoted.creatorUsername} as tomorrow's Twist (${promoted.targetDayKey})!`,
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
  await dbSetPrimaryPostId(post.id)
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

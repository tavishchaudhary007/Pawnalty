import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, before, beforeEach, test} from 'node:test'
import {
  type Context,
  realtime,
  reddit,
  redis,
  runWithContext,
} from '@devvit/web/server'
import {
  type ConsumeReviveRsp,
  type CreateShootoutRsp,
  type EditShootoutRsp,
  Endpoint,
  type ErrorRsp,
  type GameInitRsp,
  GLOBAL_REALTIME_CHANNEL,
  type GoalRsp,
  getPostRealtimeChannel,
  type LeaderboardRsp,
  type LeagueRsp,
  type LiveScoreRealtimeMsg,
  liveMatchId,
  liveMatchRankScore,
  type MatchesTodayRsp,
  normalizeSubredditInput,
  type PickTeamRsp,
  SHOOTOUT_BROWSE_PAGE_SIZE,
  type ShareScoreRsp,
  type ShootoutBrowseRsp,
  type ShootoutPostData,
  type ShootoutSummary,
  type StartRunRsp,
  type SubmitScoreRsp,
  type SubscribeSubredditRsp,
  TEAM_CHANGE_COOLDOWN_MS,
  type TeamLookupRsp,
  type TeamSuggestionsRsp,
} from '../shared/api.ts'
import {buildPresetRuleset} from '../shared/ruleset.ts'
import type {TomorrowRsp} from '../shared/tomorrow.ts'
import {getTwistForWeekday} from '../shared/twists.ts'
import {
  dbCreateShootoutRecord,
  dbModSetFakeDate,
  dbPruneExpiredUsers,
  dbRecordScore,
  dbRunLeagueMatchmaking,
  dbSetUserPickedTeam,
  fixturesKey,
  matchKey,
} from './db.ts'
import {
  assertCanJoinTeam,
  fpCreditGoal,
  fpGetBalance,
  getCalledIt,
  getMatchMarket,
  getTopPredictors,
  placeStake,
  setMarketTxEnabled,
  settleMarketsForDay,
} from './market.ts'
import {onReq} from './server.ts'

let server: Server
let serverURL: string
let activeContext: Partial<Context> = {}

// In-memory Redis mock state for strings, TTLs, hashes, and sorted sets.
const kvStore = new Map<string, string>()
const ttlStore = new Map<string, number>()
const hashStore = new Map<string, Map<string, string>>()
const zsetStore = new Map<string, Map<string, number>>()
const submittedComments: Array<{
  createdId: string
  id: string
  text?: string
  runAs?: string
  distinguishedSticky?: boolean
}> = []
let commentSeq = 0
const submittedPosts: Array<{
  id: string
  title: string
  runAs?: string
  postData?: Record<string, unknown>
}> = []

type MockSubredditRecord = {
  id: `t5_${string}`
  name: string
  type: 'public' | 'private' | 'restricted' | 'user'
  isNsfw?: boolean
  isQuarantined?: boolean
  icon?: string
  communityIcon?: string
}

const mockSubreddits = new Map<string, MockSubredditRecord>()
let subredditLookupCalls = 0
let flairError: Error | null = null
const flairCalls: Array<{
  subredditName: string
  username: string
  text?: string
}> = []
let subscribeCalls = 0
const realtimeBroadcasts: Array<{
  channel: string
  msg: LiveScoreRealtimeMsg
}> = []

const origRealtimeSend = realtime.send.bind(realtime)

const origRedis = {
  del: redis.del.bind(redis),
  hDel: redis.hDel.bind(redis),
  hScan: redis.hScan.bind(redis),
  get: redis.get.bind(redis),
  set: redis.set.bind(redis),
  expire: redis.expire.bind(redis),
  incrBy: redis.incrBy.bind(redis),
  hGet: redis.hGet.bind(redis),
  hMGet: redis.hMGet.bind(redis),
  hSet: redis.hSet.bind(redis),
  hSetNX: redis.hSetNX.bind(redis),
  hGetAll: redis.hGetAll.bind(redis),
  hIncrBy: redis.hIncrBy.bind(redis),
  zAdd: redis.zAdd.bind(redis),
  zCard: redis.zCard.bind(redis),
  zIncrBy: redis.zIncrBy.bind(redis),
  zRank: redis.zRank.bind(redis),
  zRem: redis.zRem.bind(redis),
  zScore: redis.zScore.bind(redis),
  zRange: redis.zRange.bind(redis),
}
const origSubmitComment = reddit.submitComment.bind(reddit)
const origSubmitCustomPost = reddit.submitCustomPost.bind(reddit)
const origGetSubredditInfoByName = reddit.getSubredditInfoByName.bind(reddit)
const origGetSubredditByName = reddit.getSubredditByName.bind(reddit)
const origGetSubredditStyles = reddit.getSubredditStyles.bind(reddit)
const origSetUserFlair = reddit.setUserFlair.bind(reddit)
const origSubscribeToCurrentSubreddit =
  reddit.subscribeToCurrentSubreddit.bind(reddit)

function getOrCreateHash(key: string): Map<string, string> {
  let map = hashStore.get(key)
  if (!map) {
    map = new Map()
    hashStore.set(key, map)
  }
  return map
}

function getOrCreateZset(key: string): Map<string, number> {
  let map = zsetStore.get(key)
  if (!map) {
    map = new Map()
    zsetStore.set(key, map)
  }
  return map
}

before(async () => {
  redis.del = async (...keys) => {
    for (const key of keys) {
      kvStore.delete(key)
      ttlStore.delete(key)
      hashStore.delete(key)
      zsetStore.delete(key)
    }
  }
  redis.hDel = async (key, fields) => {
    const map = hashStore.get(key)
    if (!map) return 0
    let removed = 0
    for (const f of fields) {
      if (map.delete(f)) removed += 1
    }
    return removed
  }
  redis.hScan = async (key, cursor, _pattern, count) => {
    const entries = [...(hashStore.get(key)?.entries() ?? [])]
    const pageSize = count ?? 200
    const slice = entries
      .slice(cursor, cursor + pageSize)
      .map(([field, value]) => ({field, value}))
    const nextCursor =
      cursor + pageSize < entries.length ? cursor + pageSize : 0
    return {cursor: nextCursor, fieldValues: slice}
  }
  redis.get = async key => kvStore.get(key)
  redis.set = async (key, value) => {
    kvStore.set(key, value)
    return 'OK'
  }
  redis.expire = async (key, seconds) => {
    ttlStore.set(key, seconds)
  }
  redis.incrBy = async (key, value) => {
    const next = Number(kvStore.get(key) ?? 0) + value
    kvStore.set(key, `${next}`)
    return next
  }
  redis.hGet = async (key, field) => hashStore.get(key)?.get(field)
  redis.hMGet = async () => {
    throw new Error('hMGet should not be called in Devvit 0.15')
  }
  redis.hSet = async (key, fieldValues) => {
    const map = getOrCreateHash(key)
    let added = 0
    for (const [k, v] of Object.entries(fieldValues)) {
      if (!map.has(k)) added += 1
      map.set(k, v)
    }
    return added
  }
  redis.hSetNX = async (key, field, value) => {
    const map = getOrCreateHash(key)
    if (map.has(field)) return 0
    map.set(field, value)
    return 1
  }
  redis.hGetAll = async key => {
    const map = hashStore.get(key)
    return map ? Object.fromEntries(map.entries()) : {}
  }
  redis.hIncrBy = async (key, field, value) => {
    const map = getOrCreateHash(key)
    const next = Number(map.get(field) ?? 0) + value
    map.set(field, `${next}`)
    return next
  }
  redis.zAdd = async (key, ...members) => {
    const map = getOrCreateZset(key)
    let added = 0
    for (const item of members) {
      if (!map.has(item.member)) added += 1
      map.set(item.member, item.score)
    }
    return added
  }
  redis.zIncrBy = async (key, member, value) => {
    const map = getOrCreateZset(key)
    const next = (map.get(member) ?? 0) + value
    map.set(member, next)
    return next
  }
  redis.zRem = async (key, members) => {
    const map = zsetStore.get(key)
    if (!map) return 0
    let removed = 0
    for (const m of members) {
      if (map.delete(m)) removed += 1
    }
    return removed
  }
  redis.zRemRangeByRank = async (key, start, stop) => {
    const map = zsetStore.get(key)
    if (!map) return 0
    const entries = [...map.entries()]
      .map(([member, score]) => ({member, score}))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member))
    const rawS = start < 0 ? Math.max(0, entries.length + start) : start
    const rawE = stop < 0 ? entries.length + stop : stop
    if (rawE < rawS || entries.length === 0) return 0
    let removed = 0
    for (const e of entries.slice(rawS, rawE + 1)) {
      if (map.delete(e.member)) removed += 1
    }
    return removed
  }
  redis.zScore = async (key, member) => zsetStore.get(key)?.get(member)
  redis.zCard = async key => zsetStore.get(key)?.size ?? 0
  redis.zRank = async (key, member) => {
    const entries = [...(zsetStore.get(key)?.entries() ?? [])].map(
      ([m, score]) => ({member: m, score}),
    )
    entries.sort(
      (a, b) => a.score - b.score || a.member.localeCompare(b.member),
    )
    const idx = entries.findIndex(e => e.member === member)
    return idx === -1 ? undefined : idx
  }
  redis.zRange = async (key, start, stop, opts) => {
    const entries = [...(zsetStore.get(key)?.entries() ?? [])].map(
      ([member, score]) => ({member, score}),
    )
    entries.sort((a, b) =>
      opts?.reverse
        ? b.score - a.score || b.member.localeCompare(a.member)
        : a.score - b.score || a.member.localeCompare(b.member),
    )
    const rawS = typeof start === 'number' ? start : 0
    const rawE = typeof stop === 'number' ? stop : entries.length - 1
    const s = rawS < 0 ? Math.max(0, entries.length + rawS) : rawS
    const e = rawE < 0 ? entries.length + rawE : rawE
    return e < s ? [] : entries.slice(s, e + 1)
  }

  reddit.submitComment = (async opts => {
    commentSeq += 1
    const createdId = `t1_mock_${commentSeq}`
    const record: (typeof submittedComments)[number] = {
      createdId,
      id: opts.id,
      text: 'text' in opts ? opts.text : undefined,
      runAs: opts.runAs,
    }
    submittedComments.push(record)
    return {
      id: createdId,
      distinguish: async (makeSticky?: boolean) => {
        record.distinguishedSticky = Boolean(makeSticky)
      },
    } as unknown as Awaited<ReturnType<typeof reddit.submitComment>>
  }) as typeof reddit.submitComment

  reddit.submitCustomPost = (async opts => {
    const nextId = `t3_custom${98 + submittedPosts.length}`
    submittedPosts.push({
      id: nextId,
      title: opts.title,
      runAs: opts.runAs,
      postData: opts.postData as Record<string, unknown> | undefined,
    })
    return {
      id: nextId,
      url: `https://www.reddit.com/r/test/comments/${nextId.replace('t3_', '')}/`,
    } as unknown as Awaited<ReturnType<typeof reddit.submitCustomPost>>
  }) as typeof reddit.submitCustomPost

  reddit.getSubredditInfoByName = (async (name: string) => {
    subredditLookupCalls += 1
    const rec = mockSubreddits.get(name.toLowerCase())
    if (!rec) {
      throw new Error('subreddit info not found')
    }
    return {
      id: rec.id,
      name: rec.name,
      type: rec.type,
      isNsfw: rec.isNsfw ?? false,
      isQuarantined: rec.isQuarantined ?? false,
    }
  }) as typeof reddit.getSubredditInfoByName

  reddit.getSubredditStyles = (async id => {
    const rec = [...mockSubreddits.values()].find(s => s.id === id)
    if (!rec?.icon) {
      throw new Error('subreddit styles not found')
    }
    return {icon: rec.icon}
  }) as typeof reddit.getSubredditStyles

  reddit.getSubredditByName = (async (name: string) => {
    const rec = mockSubreddits.get(name.toLowerCase())
    return {
      settings: {
        communityIcon: rec?.communityIcon,
      },
    } as unknown as Awaited<ReturnType<typeof reddit.getSubredditByName>>
  }) as typeof reddit.getSubredditByName

  reddit.setUserFlair = (async opts => {
    if (flairError) throw flairError
    flairCalls.push({
      subredditName: opts.subredditName,
      username: opts.username,
      ...(opts.text !== undefined ? {text: opts.text} : {}),
    })
  }) as typeof reddit.setUserFlair

  reddit.subscribeToCurrentSubreddit = (async () => {
    subscribeCalls += 1
  }) as typeof reddit.subscribeToCurrentSubreddit

  realtime.send = (async (channel, msg) => {
    realtimeBroadcasts.push({
      channel,
      msg: msg as LiveScoreRealtimeMsg,
    })
  }) as typeof realtime.send

  server = createServer(async (req, rsp) => {
    await runWithContext(activeContext as Context, () => onReq(req, rsp))
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const info = server.address() as AddressInfo
  serverURL = `http://127.0.0.1:${info.port}`
})

after(async () => {
  Object.assign(redis, origRedis)
  reddit.submitComment = origSubmitComment
  reddit.submitCustomPost = origSubmitCustomPost
  reddit.getSubredditInfoByName = origGetSubredditInfoByName
  reddit.getSubredditByName = origGetSubredditByName
  reddit.getSubredditStyles = origGetSubredditStyles
  reddit.setUserFlair = origSetUserFlair
  reddit.subscribeToCurrentSubreddit = origSubscribeToCurrentSubreddit
  realtime.send = origRealtimeSend
  if (!server.listening) return
  await new Promise<void>((resolve, reject) => {
    server.close(err => (err ? reject(err) : resolve()))
  })
})

beforeEach(() => {
  kvStore.clear()
  ttlStore.clear()
  hashStore.clear()
  zsetStore.clear()
  submittedComments.length = 0
  submittedPosts.length = 0
  flairCalls.length = 0
  flairError = null
  subscribeCalls = 0
  realtimeBroadcasts.length = 0
  subredditLookupCalls = 0
  mockSubreddits.clear()

  mockSubreddits.set('cricket', {
    id: 't5_cricket',
    name: 'Cricket',
    type: 'public',
    icon: 'https://styles.redditmedia.com/cricket.png',
  })
  mockSubreddits.set('soccer', {
    id: 't5_soccer',
    name: 'soccer',
    type: 'public',
    icon: 'https://styles.redditmedia.com/soccer.png',
  })
  mockSubreddits.set('memes', {
    id: 't5_memes',
    name: 'memes',
    type: 'public',
  })
  mockSubreddits.set('gaming', {
    id: 't5_gaming',
    name: 'gaming',
    type: 'public',
  })
  mockSubreddits.set('nsfwsub', {
    id: 't5_nsfw',
    name: 'nsfwsub',
    type: 'public',
    isNsfw: true,
  })
  mockSubreddits.set('privatesub', {
    id: 't5_priv',
    name: 'privatesub',
    type: 'private',
  })
  mockSubreddits.set('quarantinedsub', {
    id: 't5_quar',
    name: 'quarantinedsub',
    type: 'public',
    isQuarantined: true,
  })

  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_alice',
    username: 'alice',
  }
})

async function startAgedRunToken(streak: number): Promise<string> {
  const rsp = await fetch(`${serverURL}/${Endpoint.StartRun}`, {method: 'POST'})
  assert.equal(rsp.status, 200)
  const {runToken} = (await rsp.json()) as StartRunRsp
  const postId = activeContext.postId ?? 't3_match1'
  const record = hashStore.get(`post:${postId}:run:${runToken}`)
  assert.ok(record)
  record.set('issuedAtMs', `${Date.now() - (streak * 400 + 1000)}`)
  return runToken
}

test('normalizeSubredditInput accepts cricket, r/cricket, and /r/cricket', () => {
  assert.equal(normalizeSubredditInput('cricket'), 'cricket')
  assert.equal(normalizeSubredditInput('r/Cricket'), 'cricket')
  assert.equal(normalizeSubredditInput('/r/Cricket/'), 'cricket')
  assert.equal(normalizeSubredditInput('  /R/AskReddit  '), 'askreddit')
  assert.equal(normalizeSubredditInput('bad sub!'), null)
  assert.equal(normalizeSubredditInput('a'), null)
})

test('init returns null pickedTeam and only existing teams in empty standings', async () => {
  const rsp = await fetch(`${serverURL}/${Endpoint.Init}`)
  assert.equal(rsp.status, 200)
  const body = (await rsp.json()) as GameInitRsp
  assert.deepEqual(body.teams, [])
  assert.deepEqual(body.players, [])
  assert.deepEqual(body.totalGoalsPlayers, [])
  assert.deepEqual(body.dailyPlayers, [])
  assert.deepEqual(body.user, {
    username: 'alice',
    selectedTeamId: null,
    pickedTeam: null,
    nextChangeAtMs: null,
    best: 0,
    totalGoals: 0,
    rank: null,
    totalGoalsRank: null,
    dailyBest: 0,
    dailyRank: null,
  })
})

test('subreddit lookup normalizes input, caches for 24h, and rejects ineligible subs', async () => {
  const ok1 = await fetch(
    `${serverURL}/${Endpoint.LookupTeam}?name=${encodeURIComponent('/r/cricket')}`,
  )
  assert.equal(ok1.status, 200)
  const ok1Body = (await ok1.json()) as TeamLookupRsp
  assert.equal(ok1Body.valid, true)
  if (ok1Body.valid) {
    assert.equal(ok1Body.team.slug, 'cricket')
    assert.equal(ok1Body.team.name, 'r/Cricket')
    assert.equal(
      ok1Body.team.iconUrl,
      'https://styles.redditmedia.com/cricket.png',
    )
  }
  assert.equal(subredditLookupCalls, 1)
  assert.equal(ttlStore.get('sub:cache:cricket'), 86400)

  // Second lookup for "r/cricket" hits Redis cache instead of Reddit API.
  const ok2 = await fetch(
    `${serverURL}/${Endpoint.LookupTeam}?name=${encodeURIComponent('r/cricket')}`,
  )
  assert.equal(ok2.status, 200)
  const ok2Body = (await ok2.json()) as TeamLookupRsp
  assert.equal(ok2Body.valid, true)
  assert.equal(subredditLookupCalls, 1)

  // Missing, NSFW, private, and quarantined subreddits are rejected cleanly.
  for (const badName of [
    'doesnotexist',
    'nsfwsub',
    'privatesub',
    'quarantinedsub',
  ]) {
    const bad = await fetch(
      `${serverURL}/${Endpoint.LookupTeam}?name=${encodeURIComponent(badName)}`,
    )
    assert.equal(bad.status, 200)
    const badBody = (await bad.json()) as TeamLookupRsp
    assert.equal(badBody.valid, false)
    if (!badBody.valid) {
      assert.equal(badBody.reason, "Can't use that one")
    }
  }

  // Fallback to communityIcon and unescape &amp; signed query strings when styles.icon is missing.
  mockSubreddits.set('marvelstudios', {
    id: 't5_2uii8',
    name: 'marvelstudios',
    type: 'public',
    communityIcon:
      'https://styles.redditmedia.com/t5_2uii8/styles/communityIcon_test.png?width=256&amp;s=abc123',
  })
  const fallbackRsp = await fetch(
    `${serverURL}/${Endpoint.LookupTeam}?name=marvelstudios`,
  )
  assert.equal(fallbackRsp.status, 200)
  const fallbackBody = (await fallbackRsp.json()) as TeamLookupRsp
  assert.equal(fallbackBody.valid, true)
  if (fallbackBody.valid) {
    assert.equal(
      fallbackBody.team.iconUrl,
      'https://styles.redditmedia.com/t5_2uii8/styles/communityIcon_test.png?width=256&s=abc123',
    )
  }
})

test('picking a team saves by userId, increments member count, sets flair silently, and ranks suggestions', async () => {
  // Simulate a flair permission error; team pick must still succeed!
  flairError = new Error('Forbidden: missing flair permissions')

  const pickRsp = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: '/r/cricket'}),
  })
  assert.equal(pickRsp.status, 200)
  const pickBody = (await pickRsp.json()) as PickTeamRsp
  assert.equal(pickBody.pickedTeam.slug, 'cricket')
  assert.equal(pickBody.pickedTeam.name, 'r/Cricket')
  assert.ok(kvStore.has('user:t2_alice:team'))

  // Second user also picks r/cricket, third user picks r/soccer.
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_bob',
    username: 'bob',
  }
  flairError = null
  const bobPick = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'cricket'}),
  })
  assert.equal(bobPick.status, 200)
  assert.equal(flairCalls.length, 1)
  assert.equal(flairCalls[0]?.text, 'r/Cricket')

  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_carol',
    username: 'carol',
  }
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/soccer'}),
  })

  const sugRsp = await fetch(`${serverURL}/${Endpoint.TeamSuggestions}`)
  assert.equal(sugRsp.status, 200)
  const sugBody = (await sugRsp.json()) as TeamSuggestionsRsp
  assert.equal(sugBody.suggestions[0]?.slug, 'cricket')
  assert.equal(sugBody.suggestions[0]?.members, 2)
  assert.equal(sugBody.suggestions[1]?.slug, 'soccer')
  assert.equal(sugBody.suggestions[1]?.members, 1)
  // Preset teams still follow popular picked teams.
  assert.ok(sugBody.suggestions.some(s => s.slug === 'memes' && s.isPreset))
})

test('team change enforces 24h cooldown and keeps previously scored goals on the old team', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'cricket'}),
  })

  // Score 12 goals for r/cricket.
  const score1 = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'cricket',
      streak: 12,
      runToken: await startAgedRunToken(12),
    }),
  })
  assert.equal(score1.status, 200)

  // Immediate change within 24h is blocked with 429 + nextChangeAtMs.
  const tooSoon = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'soccer'}),
  })
  assert.equal(tooSoon.status, 429)
  const errBody = (await tooSoon.json()) as ErrorRsp
  assert.equal(typeof errBody.nextChangeAtMs, 'number')

  // Simulate >24h elapsed by winding back chosenAtMs in Redis.
  const storedRaw = kvStore.get('user:t2_alice:team')
  assert.ok(storedRaw)
  const stored = JSON.parse(storedRaw) as {chosenAtMs: number}
  stored.chosenAtMs -= TEAM_CHANGE_COOLDOWN_MS + 1000
  kvStore.set('user:t2_alice:team', JSON.stringify(stored))

  const changed = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'soccer'}),
  })
  assert.equal(changed.status, 200)

  // Score 7 goals for r/soccer; r/cricket must keep its 12 goals.
  const score2 = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'soccer',
      streak: 7,
      runToken: await startAgedRunToken(7),
    }),
  })
  assert.equal(score2.status, 200)
  const score2Body = (await score2.json()) as SubmitScoreRsp
  const cricketStanding = score2Body.teams.find(t => t.id === 'cricket')
  const soccerStanding = score2Body.teams.find(t => t.id === 'soccer')
  assert.equal(cricketStanding?.goals, 12)
  assert.equal(soccerStanding?.goals, 7)

  // Old team member count decremented when Alice switched.
  const sugRsp = await fetch(`${serverURL}/${Endpoint.TeamSuggestions}`)
  const sugBody = (await sugRsp.json()) as TeamSuggestionsRsp
  assert.equal(sugBody.suggestions.find(s => s.slug === 'soccer')?.members, 1)
  assert.equal(
    sugBody.suggestions.find(s => s.slug === 'cricket')?.members ?? 0,
    0,
  )
})

test('POST /api/score validates positive integer streak under 500', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'memes'}),
  })

  for (const invalidStreak of [0, -1, 500, 501, 3.5, '14', null]) {
    const rsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({team: 'memes', streak: invalidStreak}),
    })
    assert.equal(rsp.status, 400)
    const body = (await rsp.json()) as ErrorRsp
    assert.match(body.error, /under 500/)
  }
})

test('POST /api/score ignores client username, accumulates team goals, and keeps best', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'memes'}),
  })

  const first = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'memes',
      streak: 14,
      runToken: await startAgedRunToken(14),
      username: 'spoofed_user',
    }),
  })
  assert.equal(first.status, 200)
  const firstRsp = (await first.json()) as SubmitScoreRsp
  assert.equal(firstRsp.best, 14)
  assert.equal(firstRsp.isNewBest, true)
  assert.equal(firstRsp.teamTotal, 14)
  assert.equal(firstRsp.players[0]?.username, 'alice')

  const second = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'memes',
      streak: 8,
      runToken: await startAgedRunToken(8),
    }),
  })
  assert.equal(second.status, 200)
  const secondRsp = (await second.json()) as SubmitScoreRsp
  assert.equal(secondRsp.best, 14)
  assert.equal(secondRsp.userTotalGoals, 22)
  assert.equal(secondRsp.isNewBest, false)
  assert.equal(secondRsp.teamTotal, 22)
})

test('logged-out users skip picker on init and get 401 on pick or score', async () => {
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
  }

  const initRsp = await fetch(`${serverURL}/${Endpoint.Init}`)
  assert.equal(initRsp.status, 200)
  const initBody = (await initRsp.json()) as GameInitRsp
  assert.equal(initBody.user.username, null)
  assert.equal(initBody.user.pickedTeam, null)

  const pickRsp = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'cricket'}),
  })
  assert.equal(pickRsp.status, 401)

  const scoreRsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'memes', streak: 5}),
  })
  assert.equal(scoreRsp.status, 401)
})

test('GET /api/leaderboard returns only active teams, 2-part results (max & total), and today top 10 with rank', async () => {
  for (let i = 1; i <= 23; i++) {
    activeContext = {
      appName: 'pawnalty',
      postId: 't3_match1',
      subredditName: 'pawnalty_test',
      userId: `t2_p${i}`,
      username: `player${i}`,
    }
    const team = i % 2 === 0 ? 'cricket' : 'soccer'
    await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({subreddit: team}),
    })
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team,
        streak: i * 2,
        runToken: await startAgedRunToken(i * 2),
      }),
    })
  }

  // Player 1 plays 3 more matches of 20 goals so their totalGoals (62) exceeds player23 (46),
  // while player23 remains #1 on Maximum goals (46 vs 20).
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_p1',
    username: 'player1',
  }
  for (let r = 0; r < 3; r++) {
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'soccer',
        streak: 20,
        runToken: await startAgedRunToken(20),
      }),
    })
  }

  // Request leaderboard as player2 (ranked #23 out of 23).
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_p2',
    username: 'player2',
  }

  const rsp = await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
  assert.equal(rsp.status, 200)
  const board = (await rsp.json()) as LeaderboardRsp

  // Only picked/scored teams appear in standings (no unpicked presets).
  assert.deepEqual(board.teams.map(t => t.id).sort(), ['cricket', 'soccer'])

  // Maximum goals: top 20, player23 still #1 with 46.
  assert.equal(board.players.length, 20)
  assert.equal(board.players[0]?.username, 'player23')
  assert.equal(board.players[0]?.best, 46)
  assert.equal(board.user.rank, 23)

  // Total goals: top 20, player1 is #1 with 62 (2 + 20*3).
  assert.equal(board.totalGoalsPlayers.length, 20)
  assert.equal(board.totalGoalsPlayers[0]?.username, 'player1')
  assert.equal(board.totalGoalsPlayers[0]?.best, 62)
  assert.equal(board.user.totalGoalsRank, 23)

  // Today's top players: capped at top 10, player2's dailyRank is still returned (#23).
  assert.equal(board.dailyPlayers.length, 10)
  assert.equal(board.dailyPlayers[0]?.username, 'player23')
  assert.equal(board.dailyPlayers[0]?.best, 46)
  assert.equal(board.user.dailyBest, 4)
  assert.equal(board.user.dailyRank, 23)

  const cricket = board.teams.find(t => t.id === 'cricket')
  const soccer = board.teams.find(t => t.id === 'soccer')
  assert.equal(cricket?.goals, 132 * 2)
  assert.equal(soccer?.goals, 144 * 2 + 60)
})

test('POST /api/share replies to one sticky pinned comment for score-only shares and top-level for custom comments', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'cricket'}),
  })

  // First score-only share creates one pinned prompt comment and replies to it.
  const rsp = await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 14}),
  })
  assert.equal(rsp.status, 200)
  const body = (await rsp.json()) as ShareScoreRsp
  assert.equal(body.replyTarget, 'pinned')
  assert.equal(body.text, '⚽ 14 in a row for r/Cricket! Can you beat me?')
  assert.equal(submittedComments.length, 2)
  assert.equal(submittedComments[0]?.id, 't3_match1')
  assert.equal(submittedComments[0]?.runAs, 'APP')
  assert.equal(submittedComments[0]?.distinguishedSticky, true)
  const pinnedId = submittedComments[0]?.createdId
  assert.ok(pinnedId)
  assert.equal(submittedComments[1]?.id, pinnedId)
  assert.equal(submittedComments[1]?.runAs, 'USER')
  assert.equal(submittedComments[1]?.text, body.text)

  // Second score-only share reuses the same pinned comment ID without creating another prompt.
  const second = await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 19}),
  })
  assert.equal(second.status, 200)
  assert.equal(submittedComments.length, 3)
  assert.equal(submittedComments[2]?.id, pinnedId)
  assert.equal(submittedComments[2]?.runAs, 'USER')

  // Custom user commentary posts as a top-level comment on t3 as USER.
  const custom = await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'cricket',
      streak: 22,
      comment: 'Unbelievable comeback shot!',
    }),
  })
  assert.equal(custom.status, 200)
  const customBody = (await custom.json()) as ShareScoreRsp
  assert.equal(customBody.replyTarget, 'post')
  assert.equal(
    customBody.text,
    '⚽ 22 in a row for r/Cricket!\n\nUnbelievable comeback shot!',
  )
  assert.equal(submittedComments[3]?.id, 't3_match1')
  assert.equal(submittedComments[3]?.runAs, 'USER')
})

test('deletion triggers clean up stale pinned comments and deleted post data safely', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'cricket'}),
  })
  await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'cricket',
      streak: 7,
      runToken: await startAgedRunToken(7),
    }),
  })
  await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 7}),
  })
  const firstPinnedId = submittedComments[0]?.createdId
  assert.ok(firstPinnedId)

  // Deleting the pinned comment resets cached reference so the next share creates a new pinned comment.
  const commentDelRsp = await fetch(
    `${serverURL}/${Endpoint.OnCommentDelete}`,
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        type: 'CommentDelete',
        postId: 't3_match1',
        parentId: 't3_match1',
        commentId: firstPinnedId,
      }),
    },
  )
  assert.equal(commentDelRsp.status, 200)

  await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 9}),
  })
  const secondPinnedId = submittedComments[2]?.createdId
  assert.ok(secondPinnedId && secondPinnedId !== firstPinnedId)
  assert.equal(submittedComments[3]?.id, secondPinnedId)

  // Deleting the post purges post-scoped scores/metadata while keeping global teams intact.
  const postDelRsp = await fetch(`${serverURL}/${Endpoint.OnPostDelete}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({type: 'PostDelete', postId: 't3_match1'}),
  })
  assert.equal(postDelRsp.status, 200)
  assert.equal(zsetStore.get('post:t3_match1:player_best'), undefined)
  assert.equal(hashStore.get('post:t3_match1:team_totals'), undefined)
  assert.equal(kvStore.get('post:t3_match1:pinned_comment'), undefined)
  assert.ok(kvStore.get('user:t2_alice:team'))
  assert.equal(ttlStore.get('user:t2_alice:team'), 30 * 24 * 60 * 60)
})

test('run tokens block missing, replayed, cross-user, unrealistically fast, and rate-limited score submits', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'memes'}),
  })

  // Missing token rejected (400).
  const missingToken = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'memes', streak: 5}),
  })
  assert.equal(missingToken.status, 400)

  // Real token submitted unrealistically fast for 25 goals rejected (400).
  const startRsp = await fetch(`${serverURL}/${Endpoint.StartRun}`, {
    method: 'POST',
  })
  assert.equal(startRsp.status, 200)
  const {runToken} = (await startRsp.json()) as StartRunRsp

  const tooFast = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'memes', streak: 25, runToken}),
  })
  assert.equal(tooFast.status, 400)

  // Cross-user token ownership rejected (403).
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_bob',
    username: 'bob',
  }
  const stolen = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'memes', streak: 5, runToken}),
  })
  assert.equal(stolen.status, 403)

  // Switch back to alice, age token realistically, submit once -> 200; replay -> 409 with zero extra goals.
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_alice',
    username: 'alice',
  }
  const record = hashStore.get(`post:t3_match1:run:${runToken}`)
  assert.ok(record)
  record.set('issuedAtMs', `${Date.now() - 10_000}`)

  const first = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'memes', streak: 10, runToken}),
  })
  assert.equal(first.status, 200)
  const firstBody = (await first.json()) as SubmitScoreRsp
  assert.equal(firstBody.teamTotal, 10)
  assert.equal(firstBody.userTotalGoals, 10)

  const replay = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'memes', streak: 10, runToken}),
  })
  assert.equal(replay.status, 409)

  // Rate limiting triggers 429 on excessive score burst while keeping totals clean at 10.
  let got429 = false
  for (let i = 0; i < 32; i++) {
    const token = await startAgedRunToken(1)
    const burst = await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({team: 'memes', streak: 1, runToken: token}),
    })
    if (burst.status === 429) {
      got429 = true
      break
    }
  }
  assert.equal(got429, true)

  const lb = (await (
    await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
  ).json()) as LeaderboardRsp
  assert.equal(lb.user.best, 10)
})

test('concurrent PickTeam requests do not double-count team members and preserve legacy player totals', async () => {
  const [p1, p2] = await Promise.all([
    fetch(`${serverURL}/${Endpoint.PickTeam}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({subreddit: 'cricket'}),
    }),
    fetch(`${serverURL}/${Endpoint.PickTeam}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({subreddit: 'cricket'}),
    }),
  ])
  assert.equal(p1.status, 200)
  assert.equal(p2.status, 200)

  const sugRsp = await fetch(`${serverURL}/${Endpoint.TeamSuggestions}`)
  assert.equal(sugRsp.status, 200)
  const sugBody = (await sugRsp.json()) as TeamSuggestionsRsp
  assert.equal(sugBody.suggestions.find(s => s.slug === 'cricket')?.members, 1)

  // Verify legacy user_totals hash backfills cleanly without losing existing player data.
  getOrCreateZset('post:t3_match1:player_best').set('veteran', 18)
  getOrCreateHash('post:t3_match1:user_totals').set('veteran', '42')
  getOrCreateHash('post:t3_match1:user_teams').set('veteran', 'soccer')
  getOrCreateHash('post:t3_match1:team_totals').set('soccer', '42')

  const lbRsp = await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
  assert.equal(lbRsp.status, 200)
  const lb = (await lbRsp.json()) as LeaderboardRsp
  assert.equal(lb.players[0]?.username, 'veteran')
  assert.equal(lb.totalGoalsPlayers[0]?.username, 'veteran')
  assert.equal(lb.totalGoalsPlayers[0]?.best, 42)
})

test('POST /api/subreddit/subscribe calls reddit subscribeToCurrentSubreddit and persists opt-in state', async () => {
  const beforeInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(beforeInit.subredditName, 'pawnalty_test')
  assert.equal(beforeInit.subscribedSubreddit, false)

  const subRsp = await fetch(`${serverURL}/${Endpoint.Subscribe}`, {
    method: 'POST',
  })
  assert.equal(subRsp.status, 200)
  const subBody = (await subRsp.json()) as SubscribeSubredditRsp
  assert.equal(subBody.subscribed, true)
  assert.equal(subBody.subredditName, 'pawnalty_test')
  assert.equal(subscribeCalls, 1)

  const afterInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(afterInit.subscribedSubreddit, true)

  // Logged-out users receive 401 on subscribe.
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
  }
  const guestSub = await fetch(`${serverURL}/${Endpoint.Subscribe}`, {
    method: 'POST',
  })
  assert.equal(guestSub.status, 401)
})

test('POST /api/subreddit/subscribe maps missing permission to 403 instead of 500 without saving opt-in state', async () => {
  const prevSubscribe = reddit.subscribeToCurrentSubreddit
  reddit.subscribeToCurrentSubreddit = async () => {
    throw new Error(
      '2 UNKNOWN: permission not granted for [SUBSCRIBE_TO_SUBREDDIT]',
    )
  }

  try {
    const rsp = await fetch(`${serverURL}/${Endpoint.Subscribe}`, {
      method: 'POST',
    })
    assert.equal(rsp.status, 403)
    const err = (await rsp.json()) as ErrorRsp
    assert.match(err.error, /permission/i)

    const init = (await (
      await fetch(`${serverURL}/${Endpoint.Init}`)
    ).json()) as GameInitRsp
    assert.equal(init.subscribedSubreddit, false)
  } finally {
    reddit.subscribeToCurrentSubreddit = prevSubscribe
  }
})

test('30-day per-user retention prunes inactive user identifiers from shared hashes, zsets, and team memberships even while other players stay active', async () => {
  const day0 = 1_700_000_000_000
  const day29 = day0 + 29 * 86_400_000
  const day31 = day0 + 31 * 86_400_000

  // Player A (alice) picks cricket and scores 15 on day 0.
  await dbSetUserPickedTeam(
    't3_match1',
    't2_alice',
    'alice',
    {
      slug: 'cricket',
      name: 'r/Cricket',
      iconUrl: null,
      color: '#f4402c',
      accent: '#ff9689',
      crestStyle: 'flame',
    },
    day0,
  )
  await dbRecordScore('t3_match1', 'alice', 'cricket', 15, 't2_alice', day0)

  // Player B (bob) plays actively on day 29 on the same post & team.
  await dbSetUserPickedTeam(
    't3_match1',
    't2_bob',
    'bob',
    {
      slug: 'cricket',
      name: 'r/Cricket',
      iconUrl: null,
      color: '#f4402c',
      accent: '#ff9689',
      crestStyle: 'flame',
    },
    day29,
  )
  await dbRecordScore('t3_match1', 'bob', 'cricket', 9, 't2_bob', day29)

  // Shared leaderboard keys must NOT have a whole-key TTL that retains alice past 30 days.
  assert.equal(ttlStore.get('post:t3_match1:user_teams'), undefined)
  assert.equal(ttlStore.get('post:t3_match1:user_totals'), undefined)
  assert.equal(ttlStore.get('post:t3_match1:player_best'), undefined)
  assert.equal(ttlStore.get('post:t3_match1:player_total_goals'), undefined)
  assert.equal(ttlStore.get('user:t2_alice:team'), 30 * 24 * 60 * 60)

  // On day 31, alice (>30d inactive) is pruned from every shared structure & membership count,
  // while active player bob and aggregate community goals stay preserved.
  const pruned = await dbPruneExpiredUsers('t3_match1', day31)
  assert.equal(pruned.removedPostUsers, 1)
  assert.equal(pruned.removedTeamMembers, 1)

  assert.equal(hashStore.get('post:t3_match1:user_teams')?.has('alice'), false)
  assert.equal(hashStore.get('post:t3_match1:user_totals')?.has('alice'), false)
  assert.equal(zsetStore.get('post:t3_match1:player_best')?.has('alice'), false)
  assert.equal(
    zsetStore.get('post:t3_match1:player_total_goals')?.has('alice'),
    false,
  )
  assert.equal(kvStore.get('user:t2_alice:team'), undefined)

  assert.equal(
    hashStore.get('post:t3_match1:user_teams')?.get('bob'),
    'cricket',
  )
  assert.equal(zsetStore.get('post:t3_match1:player_best')?.get('bob'), 9)
  assert.equal(zsetStore.get('teams:members')?.get('cricket'), 1)
  assert.equal(
    hashStore.get('post:t3_match1:team_totals')?.get('cricket'),
    '24',
  )
})

test('League endpoints expose snapshots on init, pick, score, leaderboard, and GET /api/league', async () => {
  const initRsp = await fetch(`${serverURL}/${Endpoint.Init}`)
  assert.equal(initRsp.status, 200)
  const init = (await initRsp.json()) as GameInitRsp
  assert.ok(init.league)
  assert.equal(init.league.season, 1)
  assert.equal(init.league.fixture, null)

  const pickRsp = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  assert.equal(pickRsp.status, 200)
  const picked = (await pickRsp.json()) as PickTeamRsp
  assert.ok(picked.league?.fixture)
  assert.equal(picked.league.fixture.yourTeam.id, 'cricket')
  assert.equal(picked.league.fixture.isGhost, true)
  assert.equal(picked.league.fixture.ghostTarget, 10)
  assert.equal(picked.league.fixture.opponentGoals, 10)

  const runToken = await startAgedRunToken(7)
  const scoreRsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 7, runToken}),
  })
  assert.equal(scoreRsp.status, 200)
  const scored = (await scoreRsp.json()) as SubmitScoreRsp
  assert.equal(scored.league?.fixture?.yourGoals, 7)

  const [lbRsp, leagueRsp] = await Promise.all([
    fetch(`${serverURL}/${Endpoint.Leaderboard}`),
    fetch(`${serverURL}/${Endpoint.League}`),
  ])
  assert.equal(lbRsp.status, 200)
  assert.equal(leagueRsp.status, 200)
  const lb = (await lbRsp.json()) as LeaderboardRsp
  const league = (await leagueRsp.json()) as LeagueRsp
  assert.equal(lb.league?.fixture?.yourGoals, 7)
  assert.equal(league.fixture?.yourGoals, 7)
  assert.equal(league.dayKey, init.league.dayKey)
})

test('GET /api/matches/today pins your match, sorts closest then busiest, paginates, and works logged out', async () => {
  const pickRsp = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  assert.equal(pickRsp.status, 200)

  const empty = (await (
    await fetch(`${serverURL}/${Endpoint.MatchesToday}`)
  ).json()) as MatchesTodayRsp
  assert.equal(empty.rows.length, 0)
  assert.equal(empty.mine?.teamA.id, 'cricket')
  assert.equal(empty.mine?.teamB, null)

  const runToken = await startAgedRunToken(5)
  const scoreRsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 5, runToken}),
  })
  assert.equal(scoreRsp.status, 200)

  const rsp = await fetch(
    `${serverURL}/${Endpoint.MatchesToday}?cursor=0&limit=2`,
  )
  assert.equal(rsp.status, 200)
  const page = (await rsp.json()) as MatchesTodayRsp
  assert.equal(page.mine?.goalsA, 5)
  assert.equal(page.total, 1)
  assert.equal(page.nextCursor, null)
  assert.equal(liveMatchRankScore(5, 5) < liveMatchRankScore(6, 5), true)
  assert.equal(liveMatchRankScore(9, 9) < liveMatchRankScore(2, 2), true)
  assert.equal(liveMatchId('b', 'a'), 'a|b')
  assert.equal(liveMatchId('a', null), 'a|ghost')
})

test('POST /api/goal credits goals at once, ignores repeats, and the run end adds only the remainder', async () => {
  const headers = {'Content-Type': 'application/json'}
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  const token = await startAgedRunToken(6)
  const sendGoal = async (shotIndex: number): Promise<GoalRsp> => {
    const rsp = await fetch(`${serverURL}/${Endpoint.Goal}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({runToken: token, shotIndex}),
    })
    assert.equal(rsp.status, 200)
    return (await rsp.json()) as GoalRsp
  }
  assert.equal((await sendGoal(1)).counted, true)
  assert.equal((await sendGoal(1)).counted, false)
  assert.equal((await sendGoal(2)).counted, true)

  // Quit after 2 goals: team and total +2, but PB, leaderboard and streak untouched.
  const lb = (await (
    await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
  ).json()) as LeaderboardRsp
  assert.equal(lb.teams.find(t => t.id === 'cricket')?.goals, 2)
  assert.equal(lb.user.totalGoals, 2)
  assert.equal(lb.user.best, 0)
  assert.equal(lb.players.length, 0)
  const init = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(init.streak?.count ?? 0, 0)

  // The run ends with 3 goals: only the 1 missing goal is added.
  const scoreRsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({team: 'cricket', streak: 3, runToken: token}),
  })
  assert.equal(scoreRsp.status, 200)
  const scored = (await scoreRsp.json()) as SubmitScoreRsp
  assert.equal(scored.teams.find(t => t.id === 'cricket')?.goals, 3)
  assert.equal(scored.userTotalGoals, 3)
  assert.equal(scored.best, 3)
  assert.equal(scored.streakSummary?.count, 1)

  // A late repeat after the run ended is rejected and never counted.
  const late = await fetch(`${serverURL}/${Endpoint.Goal}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({runToken: token, shotIndex: 3}),
  })
  assert.equal(late.status, 409)
})

test('Home stats are identical in every post (daily post, shootout post, old post)', async () => {
  const headers = {'Content-Type': 'application/json'}
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  const scoreIn = async (streak: number) => {
    const runToken = await startAgedRunToken(streak)
    const rsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({team: 'cricket', streak, runToken}),
    })
    assert.equal(rsp.status, 200)
  }
  const stats = async () =>
    (await (
      await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
    ).json()) as LeaderboardRsp

  await scoreIn(5)
  activeContext = {...activeContext, postId: 't3_shootoutpost'}
  let lb = await stats()
  assert.equal(lb.user.best, 5)
  assert.equal(lb.user.totalGoals, 5)
  assert.equal(lb.teams.find(t => t.id === 'cricket')?.goals, 5)

  await scoreIn(3)
  activeContext = {...activeContext, postId: 't3_match1'}
  lb = await stats()
  assert.equal(lb.user.best, 5)
  assert.equal(lb.user.totalGoals, 8)

  // An older post with only post-scoped stats is folded in once, never twice.
  getOrCreateZset('post:t3_legacy:player_best').set('alice', 9)
  getOrCreateHash('post:t3_legacy:user_totals').set('alice', '20')
  activeContext = {...activeContext, postId: 't3_legacy'}
  lb = await stats()
  assert.equal(lb.user.best, 9)
  assert.equal(lb.user.totalGoals, 28)
  lb = await stats()
  assert.equal(lb.user.totalGoals, 28)
})

test('League 3-day simulation with odd teams, draws, mid-day Ghost, cron idempotency, and season-end Hall of Fame', async () => {
  mockSubreddits.set('formula1', {
    id: 't5_formula1',
    name: 'formula1',
    type: 'public',
  })
  mockSubreddits.set('movies', {
    id: 't5_movies',
    name: 'movies',
    type: 'public',
  })

  // Seed 5 distinct active teams (odd count -> 2 pairs + 1 Ghost).
  const dayTeams = [
    {user: 'u1', slug: 'cricket', name: 'r/Cricket', goals: 20},
    {user: 'u2', slug: 'soccer', name: 'r/soccer', goals: 15},
    {user: 'u3', slug: 'gaming', name: 'r/gaming', goals: 10},
    {user: 'u4', slug: 'memes', name: 'r/memes', goals: 10},
    {user: 'u5', slug: 'formula1', name: 'r/formula1', goals: 12},
  ]
  for (const entry of dayTeams) {
    activeContext = {
      appName: 'pawnalty',
      postId: 't3_match1',
      subredditName: 'pawnalty_test',
      userId: `t2_${entry.user}`,
      username: entry.user,
    }
    const pick = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({subreddit: entry.slug}),
    })
    assert.equal(pick.status, 200)
    const token = await startAgedRunToken(entry.goals)
    const sc = await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: entry.slug,
        streak: entry.goals,
        runToken: token,
      }),
    })
    assert.equal(sc.status, 200)
  }

  // Trigger simulated Day 1 matchmaking manually (creates fixtures sorted by lifetime goals:
  // cricket vs soccer, formula1 vs gaming, memes vs GHOST:10 — Wait: let's clear day 0 fixture first via fresh state or inspect what gets paired!).
  // Actually, first score call generated a Day 0 Ghost for each newly scoring team; overwrite Day 1 cleanly via mod menu:
  const mm1 = await fetch(`${serverURL}/${Endpoint.OnMenuLeagueMatchmaking}`, {
    method: 'POST',
  })
  assert.equal(mm1.status, 200)
  const mm1Json = (await mm1.json()) as {showToast?: {text: string}}
  assert.match(mm1Json.showToast?.text ?? '', /teams paired/i)

  // Calling scheduler cron again on the same simulated day must be idempotent and NOT double-count points.
  const cronRepeat = await fetch(
    `${serverURL}/${Endpoint.OnSchedulerLeagueDaily}`,
    {method: 'POST'},
  )
  assert.equal(cronRepeat.status, 200)

  // Inspect League after settling Day 0 -> Day 1.
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_u1',
    username: 'u1',
  }
  const d1League = (await (
    await fetch(`${serverURL}/${Endpoint.League}`)
  ).json()) as LeagueRsp
  assert.equal(d1League.standings.length, 5)
  assert.ok(d1League.fixture)

  // Score an explicit win and explicit draw on Simulated Day 1 for the paired teams.
  const day1Fix = hashStore.get(`fixtures:${d1League.dayKey}`)
  assert.ok(day1Fix)
  const seenPairs = new Set<string>()
  let hasGhost = false
  let drewMatch = false
  for (const [teamA, rawOpp] of day1Fix.entries()) {
    if (rawOpp.startsWith('GHOST:')) {
      hasGhost = true
      await dbRecordScore(
        't3_match1',
        `ghost_${teamA}`,
        teamA,
        14,
        `t2_${teamA}`,
      )
      continue
    }
    const pairKey = [teamA, rawOpp].sort().join('|')
    if (seenPairs.has(pairKey)) continue
    seenPairs.add(pairKey)
    if (!drewMatch) {
      // Create an explicit draw: 8 vs 8.
      drewMatch = true
      await dbRecordScore('t3_match1', `d1_${teamA}`, teamA, 8, `t2_${teamA}`)
      await dbRecordScore(
        't3_match1',
        `d1_${rawOpp}`,
        rawOpp,
        8,
        `t2_${rawOpp}`,
      )
    } else {
      // Create an explicit win/loss: 9 vs 4.
      await dbRecordScore('t3_match1', `d1_${teamA}`, teamA, 9, `t2_${teamA}`)
      await dbRecordScore(
        't3_match1',
        `d1_${rawOpp}`,
        rawOpp,
        4,
        `t2_${rawOpp}`,
      )
    }
  }
  assert.equal(hasGhost, true)
  assert.equal(drewMatch, true)

  // Simulated Day 2: settles Day 1 draw (1 Pt each) & wins (3 Pts) and generates Day 2 fixtures.
  const mm2 = await fetch(`${serverURL}/${Endpoint.OnMenuLeagueMatchmaking}`, {
    method: 'POST',
  })
  assert.equal(mm2.status, 200)

  // Mid-day newcomer picks r/movies on Day 2 -> gets immediate Ghost fixture (target min 10).
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_new',
    username: 'newcomer',
  }
  const pickNewRsp = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/movies'}),
  })
  assert.equal(pickNewRsp.status, 200)
  const pickNew = (await pickNewRsp.json()) as PickTeamRsp
  assert.equal(pickNew.league?.fixture?.isGhost, true)
  assert.equal(pickNew.league?.fixture?.opponentGoals, 10)
  const newToken = await startAgedRunToken(11)
  await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'movies', streak: 11, runToken: newToken}),
  })

  // Simulated Day 3: settles Day 2 cleanly.
  const mm3 = await fetch(`${serverURL}/${Endpoint.OnMenuLeagueMatchmaking}`, {
    method: 'POST',
  })
  assert.equal(mm3.status, 200)
  const d3League = (await (
    await fetch(`${serverURL}/${Endpoint.League}`)
  ).json()) as LeagueRsp
  assert.equal(d3League.season, 1)
  // Verify at least one team recorded a draw (`d >= 1`) from Day 1's 8-8 fixture!
  assert.ok(d3League.standings.some(row => row.d >= 1))
  // Verify lifetime team totals kept both Classic/post goals and League goals unified.
  const cricketLifetime =
    zsetStore.get('teams:lifetime_goals')?.get('cricket') ?? 0
  assert.ok(cricketLifetime >= 20)

  // Advance cleanly past Sunday Day 7 boundary -> next Monday rolls over to Season 2 and awards Hall of Fame title.
  const season1 = d3League.season
  const week2MondayMs = Date.UTC(2026, 11, 14, 0, 5)
  kvStore.delete('league:sim_offset_days')
  const rollover = await dbRunLeagueMatchmaking(
    'cron',
    week2MondayMs,
    't3_match1',
  )
  assert.equal(rollover.season, season1 + 1)
  assert.ok(rollover.seasonChampion)
  const hofScore =
    zsetStore.get('halloffame')?.get(rollover.seasonChampion) ?? 0
  assert.equal(hofScore, 1)
})

test('POST /api/score broadcasts live score_update over Devvit Realtime for active shootouts', async () => {
  const pickRsp = await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  assert.equal(pickRsp.status, 200)
  realtimeBroadcasts.length = 0
  kvStore.delete('realtime:global_last_ms')

  const runToken = await startAgedRunToken(9)
  const scoreRsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 9, runToken}),
  })
  assert.equal(scoreRsp.status, 200)
  const scored = (await scoreRsp.json()) as SubmitScoreRsp
  assert.ok(scored.eventId)

  const postBroadcast = realtimeBroadcasts.find(
    b => b.channel === getPostRealtimeChannel('t3_match1'),
  )
  const globalBroadcast = realtimeBroadcasts.find(
    b => b.channel === GLOBAL_REALTIME_CHANNEL,
  )
  assert.ok(postBroadcast)
  assert.ok(globalBroadcast)
  assert.equal(postBroadcast.msg.type, 'score_update')
  assert.equal(postBroadcast.msg.eventId, scored.eventId)
  assert.equal(postBroadcast.msg.teamId, 'cricket')
  assert.equal(postBroadcast.msg.teamTotal, 9)
  assert.equal(postBroadcast.msg.teamDayGoals, 9)
  assert.equal(postBroadcast.msg.teams.find(t => t.id === 'cricket')?.goals, 9)
  assert.equal(
    postBroadcast.msg.teams.find(t => t.id === 'cricket')?.lifetimeGoals,
    9,
  )

  // A second immediate broadcast (< 2s) sends to post channel but is throttled on global channel.
  const tok2 = await startAgedRunToken(3)
  await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 3, runToken: tok2}),
  })
  const globalCount = realtimeBroadcasts.filter(
    b => b.channel === GLOBAL_REALTIME_CHANNEL,
  ).length
  const postCount = realtimeBroadcasts.filter(
    b => b.channel === getPostRealtimeChannel('t3_match1'),
  ).length
  assert.equal(postCount, 2)
  assert.equal(globalCount, 1)
})

test('Revives work max 1x in Classic/League and are blocked in Daily Twist challenges', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })

  // Grant 7-day streak & 2 revives via mod form.
  const grantRsp = await fetch(`${serverURL}/${Endpoint.OnFormModGrant}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({streak: 7, revives: 2}),
  })
  assert.equal(grantRsp.status, 200)

  // Daily Twist run must have revivesAvailable === 0 and reject consume-revive.
  const chalStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'challenge', twistId: 'twin_keepers'}),
    })
  ).json()) as StartRunRsp
  assert.equal(chalStart.revivesAvailable, 0)
  const blockedRevive = await fetch(`${serverURL}/${Endpoint.ConsumeRevive}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({runToken: chalStart.runToken}),
  })
  assert.equal(blockedRevive.status, 400)

  // Classic run allows consuming 1 revive max per run.
  const classicStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'classic'}),
    })
  ).json()) as StartRunRsp
  assert.equal(classicStart.revivesAvailable, 2)

  const okRevive = await fetch(`${serverURL}/${Endpoint.ConsumeRevive}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({runToken: classicStart.runToken}),
  })
  assert.equal(okRevive.status, 200)
  const okBody = (await okRevive.json()) as ConsumeReviveRsp
  assert.equal(okBody.revivesLeft, 1)

  const dupRevive = await fetch(`${serverURL}/${Endpoint.ConsumeRevive}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({runToken: classicStart.runToken}),
  })
  assert.equal(dupRevive.status, 409)
})

test('Golden Ball awards 3-pt bonus to challenge progress while crediting real kicks only to team total', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })

  // Force Sunday (weekday 7 -> Golden Ball, Target 8 pts).
  await fetch(`${serverURL}/${Endpoint.OnFormModTwist}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({weekday: '7'}),
  })

  const startRsp = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'challenge', twistId: 'golden_ball'}),
    })
  ).json()) as StartRunRsp
  const rec = hashStore.get(`post:t3_match1:run:${startRsp.runToken}`)
  assert.ok(rec)
  rec.set('issuedAtMs', `${Date.now() - 10_000}`)

  // 4 real kicks (goals 1,2,4 = +1 each; goal 3 = +3) => 6 pts? Wait: 6 real kicks => goals 3 & 6 = +3 -> 10 pts >= Target 8!
  const scoreRsp = (await (
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'cricket',
        streak: 6,
        challengePoints: 10,
        runToken: startRsp.runToken,
      }),
    })
  ).json()) as SubmitScoreRsp

  assert.equal(scoreRsp.teamTotal, 6)
  assert.equal(scoreRsp.challengePoints, 10)
  assert.equal(scoreRsp.challengeClearedNow, true)
  assert.equal(scoreRsp.challenge?.bestScore, 10)
  assert.equal(scoreRsp.challenge?.cleared, true)
})

test('Daily cron creates one new daily post with distinguished recap comment, or falls back on error', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  const tok = await startAgedRunToken(12)
  await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'cricket', streak: 12, runToken: tok}),
  })

  // Mod End Season advances to Season 2 Monday + creates new daily post & distinguished recap comment.
  const endRes = await fetch(`${serverURL}/${Endpoint.OnMenuModEndSeason}`, {
    method: 'POST',
  })
  assert.equal(endRes.status, 200)
  assert.equal(submittedPosts.length, 1)
  assert.match(
    submittedPosts[0]?.title ?? '',
    /Pawnalty Day 1 · Twin Keepers Monday/,
  )
  assert.ok(
    submittedComments.some(
      c => c.distinguishedSticky && (c.text ?? '').includes('Season Champion'),
    ),
  )
  assert.equal(ttlStore.get('league:hof_mvp:1'), 30 * 24 * 60 * 60)

  // Verify 30-day MVP expiration fallback: remove league:hof_mvp:1 -> HallOfFame keeps team ★1 and returns mvpUsername: null!
  kvStore.delete('league:hof_mvp:1')
  const leagueAfterMvpExpiry = (await (
    await fetch(`${serverURL}/${Endpoint.League}`)
  ).json()) as LeagueRsp
  assert.equal(leagueAfterMvpExpiry.hallOfFame[0]?.titles, 1)
  assert.equal(leagueAfterMvpExpiry.hallOfFame[0]?.mvpUsername, null)
  assert.equal(leagueAfterMvpExpiry.hallOfFame[0]?.team.stars, 1)
})

test('POST /api/prefs/dismiss-play-info persists dismissal across /api/init reloads with 30-day TTL', async () => {
  const beforeInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(beforeInit.playInfoDismissed, false)

  const dismissRes = await fetch(`${serverURL}/${Endpoint.DismissPlayInfo}`, {
    method: 'POST',
  })
  assert.equal(dismissRes.status, 200)
  assert.equal(ttlStore.get('user:t2_alice:prefs'), 30 * 24 * 60 * 60)

  const afterInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(afterInit.playInfoDismissed, true)
})

test('POST /api/run/start rejects unknown ruleset keys and validates seeded ruleset tokens', async () => {
  const badRes = await fetch(`${serverURL}/${Endpoint.StartRun}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      mode: 'classic',
      ruleset: {v: 1, keeper: {count: 2, cheatKey: true}},
    }),
  })
  assert.equal(badRes.status, 400)

  const goodRes = await fetch(`${serverURL}/${Endpoint.StartRun}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      mode: 'classic',
      ruleset: {
        v: 1,
        seed: 12345,
        keeper: {count: 9, startSpeed: 3, pattern: 'mirror'},
        ball: {shotSpeed: 'rocket'},
        rules: {format: 'shots_5', target: 4},
      },
    }),
  })
  assert.equal(goodRes.status, 200)
  const started = (await goodRes.json()) as StartRunRsp
  assert.equal(started.ruleset?.keeper.count, 3)
  assert.equal(started.ruleset?.keeper.pattern, 'mirror')
  assert.equal(started.ruleset?.ball.shotSpeed, 'rocket')
  assert.equal(started.ruleset?.rules.target, 4)
})

test('Phase B Shootout builder gates posting on creator clear, enforces profanity & 1/day quota, and isolates goals from League', async () => {
  await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({subreddit: 'r/Cricket'}),
  })
  const ruleset = buildPresetRuleset({
    seed: 555,
    keeper: {count: 2},
    ball: {wind: 'per_shot'},
    rules: {format: 'shots_5', target: 4},
  })

  // 1. Un-cleared Shootout cannot be created (400).
  const unverifiedRes = await fetch(`${serverURL}/${Endpoint.ShootoutCreate}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name: 'Wind Trap', ruleset}),
  })
  assert.equal(unverifiedRes.status, 400)

  // 2. Creator test run must verify score >= target before Post unlocks.
  const testStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'shootout_test', ruleset}),
    })
  ).json()) as StartRunRsp
  const testTokenRec = hashStore.get(`post:t3_match1:run:${testStart.runToken}`)
  assert.ok(testTokenRec)
  testTokenRec.set('issuedAtMs', `${Date.now() - 10_000}`)

  const testScore = (await (
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'cricket',
        streak: 4,
        challengePoints: 4,
        runToken: testStart.runToken,
      }),
    })
  ).json()) as SubmitScoreRsp
  assert.equal(testScore.shootoutVerifiedForBuilder, true)
  // Test run does NOT mutate team totals.
  assert.equal(testScore.teams.find(t => t.id === 'cricket')?.goals ?? 0, 0)

  // 3. Profanity in Shootout title returns 400.
  const badTitleRes = await fetch(`${serverURL}/${Endpoint.ShootoutCreate}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name: 'shit bad title', ruleset}),
  })
  assert.equal(badTitleRes.status, 400)

  // 4. Valid publish calls submitCustomPost as USER with <2KB postData and title format.
  const createRes = await fetch(`${serverURL}/${Endpoint.ShootoutCreate}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name: 'Wind Trap', ruleset}),
  })
  assert.equal(createRes.status, 200)
  const created = (await createRes.json()) as CreateShootoutRsp
  assert.equal(created.shootout.creatorUsername, 'alice')
  assert.equal(created.shootout.creatorBest, 4)
  assert.equal(submittedPosts.length, 1)
  assert.equal(submittedPosts[0]?.runAs, 'USER')
  assert.equal(
    submittedPosts[0]?.title,
    "u/alice's Shootout: Wind Trap · score 4 to clear",
  )
  assert.ok(
    Buffer.byteLength(JSON.stringify(submittedPosts[0]?.postData ?? {})) < 2048,
  )

  // 5. Same user creating a second Shootout on the same UTC day gets 429.
  const secondRes = await fetch(`${serverURL}/${Endpoint.ShootoutCreate}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name: 'Second One', ruleset}),
  })
  assert.equal(secondRes.status, 429)

  // 6. Switching context to the new Shootout post loads ShootoutSummary, accepts 0-pt and 7-pt runs,
  // advances Play Streak WITHOUT mutating team goals, and formats "Beat it with 7 🔥" share comment.
  activeContext = {
    postId: created.shootout.postId as `t3_${string}`,
    userId: 't2_bob',
    username: 'bob',
    subredditName: 'test',
    postData: submittedPosts[0]?.postData as ShootoutPostData,
  }
  const soInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(soInit.shootoutPost?.id, created.shootout.id)

  // First try by u/bob scores 0 (allowed in Shootout mode!)
  const zeroStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'shootout'}),
    })
  ).json()) as StartRunRsp
  assert.equal(zeroStart.revivesAvailable, 0)
  const zeroScore = (await (
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'cricket',
        streak: 0,
        challengePoints: 0,
        runToken: zeroStart.runToken,
      }),
    })
  ).json()) as SubmitScoreRsp
  assert.equal(zeroScore.shootoutPost?.attempts, 1)
  assert.equal(zeroScore.shootoutPost?.clears, 0)
  assert.equal(zeroScore.streakSummary?.count, 1)

  // Second try by u/bob beats it with 7 pts!
  const winStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'shootout'}),
    })
  ).json()) as StartRunRsp
  const winTokRec = hashStore.get(
    `post:${created.shootout.postId}:run:${winStart.runToken}`,
  )
  assert.ok(winTokRec)
  winTokRec.set('issuedAtMs', `${Date.now() - 10_000}`)
  const winScore = (await (
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'cricket',
        streak: 5,
        challengePoints: 7,
        runToken: winStart.runToken,
      }),
    })
  ).json()) as SubmitScoreRsp
  assert.equal(winScore.shootoutPost?.attempts, 2)
  assert.equal(winScore.shootoutPost?.clears, 1)
  assert.equal(winScore.shootoutPost?.clearRatePct, 50)
  assert.equal(winScore.shootoutPost?.top10[0]?.username, 'bob')
  assert.equal(winScore.shootoutPost?.top10[0]?.score, 7)
  // League & team goals must remain 0.
  assert.equal(winScore.teams.find(t => t.id === 'cricket')?.goals ?? 0, 0)

  // Share result on Shootout post posts "Beat it with 7 🔥" to pinned comment.
  const shareRes = await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'cricket',
      streak: 5,
      shootoutResult: {score: 7, target: 4, cleared: true},
    }),
  })
  assert.equal(shareRes.status, 200)
  const shareBody = (await shareRes.json()) as ShareScoreRsp
  assert.equal(shareBody.text, 'Beat it with 7 🔥')
  assert.equal(shareBody.replyTarget, 'pinned')

  // Browse plays a shootout in place from ANOTHER post: summary by id, run and score
  // go to the shootout's own leaderboard, not the post that is open.
  activeContext = {
    postId: 't3_match1',
    userId: 't2_bob',
    username: 'bob',
    subredditName: 'test',
  }
  const byId = (await (
    await fetch(
      `${serverURL}/${Endpoint.ShootoutSummary}?id=${created.shootout.id}`,
    )
  ).json()) as ShootoutSummary
  assert.equal(byId.postId, created.shootout.postId)
  assert.equal(byId.attempts, 2)
  assert.equal(
    (await fetch(`${serverURL}/${Endpoint.ShootoutSummary}?id=so_missing99`))
      .status,
    404,
  )
  const inPlaceStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'shootout', shootoutId: created.shootout.id}),
    })
  ).json()) as StartRunRsp
  const inPlaceRec = hashStore.get(
    `post:t3_match1:run:${inPlaceStart.runToken}`,
  )
  assert.ok(inPlaceRec)
  inPlaceRec.set('issuedAtMs', `${Date.now() - 10_000}`)
  const inPlaceScore = (await (
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'cricket',
        streak: 3,
        challengePoints: 9,
        runToken: inPlaceStart.runToken,
      }),
    })
  ).json()) as SubmitScoreRsp
  assert.equal(inPlaceScore.shootoutPost?.id, created.shootout.id)
  assert.equal(inPlaceScore.shootoutPost?.attempts, 3)
  assert.equal(inPlaceScore.shootoutPost?.top10[0]?.score, 9)
  assert.equal(zsetStore.has('post:t3_match1:shootout_lb'), false)

  // Alice sees creator feedback on main post init.
  activeContext = {
    postId: 't3_match1',
    userId: 't2_alice',
    username: 'alice',
    subredditName: 'test',
  }
  const aliceInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(aliceInit.creatorStats?.count, 1)
  // 2 posted-play attempts + 1 in-place Browse attempt.
  assert.equal(aliceInit.creatorStats?.totalAttempts, 3)
  assert.equal(aliceInit.creatorStats?.totalClears, 2)

  // onPostDelete cleans up deleted Shootout post keys cleanly.
  const delRes = await fetch(`${serverURL}/${Endpoint.OnPostDelete}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({postId: created.shootout.postId}),
  })
  assert.equal(delRes.status, 200)
  assert.equal(kvStore.has(`shootout:${created.shootout.id}`), false)
  assert.equal(
    kvStore.has(`post:${created.shootout.postId}:shootout_id`),
    false,
  )
  assert.equal(
    zsetStore.has(`post:${created.shootout.postId}:shootout_lb`),
    false,
  )
})

test('GET /api/tomorrow gives tomorrow twist, a projected opponent, streak info, and remembers the card was shown', async () => {
  const headers = {'Content-Type': 'application/json'}
  const pickAs = async (userId: string, username: string, sub: string) => {
    activeContext = {
      postId: 't3_match1',
      userId: userId as `t2_${string}`,
      username,
      subredditName: 'pawnalty_test',
    }
    await fetch(`${serverURL}/${Endpoint.PickTeam}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({subreddit: sub}),
    })
  }
  await pickAs('t2_bob', 'bob', 'r/soccer')
  await pickAs('t2_alice', 'alice', 'r/Cricket')

  const first = (await (
    await fetch(`${serverURL}/${Endpoint.Tomorrow}`)
  ).json()) as TomorrowRsp
  const tomorrowWeekday =
    new Date(`${first.tomorrowDayKey}T00:00:00Z`).getUTCDay() || 7
  assert.equal(first.twist.id, getTwistForWeekday(tomorrowWeekday).id)
  assert.equal(first.projected?.yourTeam.id, 'cricket')
  assert.equal(first.projected?.opponent?.id, 'soccer')
  assert.equal(first.streak?.count, 0)
  assert.equal(first.streak?.freezeLeft, true)
  assert.equal(first.revive?.daysToNext, 7)
  assert.equal(first.shownToday, false)
  assert.ok(first.nextDayStartMs > Date.now() - 1000)
  assert.equal(first.prediction, null)

  // Showing the full card is remembered for the rest of the UTC day.
  const seen = await fetch(`${serverURL}/${Endpoint.TomorrowSeen}`, {
    method: 'POST',
  })
  assert.equal(seen.status, 200)
  const again = (await (
    await fetch(`${serverURL}/${Endpoint.Tomorrow}`)
  ).json()) as TomorrowRsp
  assert.equal(again.shownToday, true)

  // Another player has not seen it yet.
  activeContext = {
    ...activeContext,
    userId: 't2_bob' as `t2_${string}`,
    username: 'bob',
  }
  const bobView = (await (
    await fetch(`${serverURL}/${Endpoint.Tomorrow}`)
  ).json()) as TomorrowRsp
  assert.equal(bobView.shownToday, false)
})

test('Fan Points market v2: wallet, early odds, own-match rule, settlement, refund, ranking and reruns', async () => {
  setMarketTxEnabled(false)
  const day = '2026-12-08'
  const morning = Date.parse(`${day}T09:00:00Z`)
  const lockTime = Date.parse(`${day}T12:00:00Z`)
  const matchId = 'cricket|soccer'
  await redis.hSet(fixturesKey(day), {
    cricket: 'soccer',
    soccer: 'cricket',
    nba: 'nfl',
    nfl: 'nba',
    memes: 'GHOST:10',
  })
  const picked = async (userId: string, slug: string) =>
    redis.set(
      `user:${userId}:team`,
      JSON.stringify({slug, name: slug, iconUrl: null, chosenAtMs: 1}),
    )

  // Wallet: 100 FP to start (day one included), +1 per goal up to 50 per day.
  assert.equal(await fpGetBalance('t2_a', morning), 100)
  for (let i = 0; i < 60; i++) await fpCreditGoal('t2_a', morning)
  assert.equal(await fpGetBalance('t2_a', morning), 150) // +50 cap, not +60
  // No 20 FP floor: a low balance stays low. The next UTC day adds +20, once.
  await redis.hSet('fp:user:t2_low', {
    bal: '5',
    topupDay: '2026-12-07',
    playDay: '',
    goalDay: '',
    goalFp: '0',
  })
  assert.equal(await fpGetBalance('t2_low', morning), 25)
  assert.equal(await fpGetBalance('t2_low', morning), 25)

  // Fresh market: early odds from display seeds, three outcomes at 3.0x.
  const fresh = await getMatchMarket(matchId, 't2_a', morning)
  assert.equal(fresh.outcomes[0].odds, 3)
  assert.equal(fresh.outcomes[1].share, 1 / 3)
  assert.equal(fresh.early, true)
  assert.deepEqual(fresh.allowed, [0, 1, 2])
  assert.equal(fresh.locked, false)
  // Logged-out viewers can see odds; they have no balance.
  const guest = await getMatchMarket(matchId, undefined, morning)
  assert.equal(guest.balance, null)
  assert.equal(guest.maxMoreStake, 0)

  // Own match: only your team to win. Draw and the other side are refused.
  await picked('t2_f', 'nba')
  const own = await getMatchMarket('nba|nfl', 't2_f', morning)
  assert.deepEqual(own.allowed, [0])
  assert.equal(own.ownMatch, true)
  await assert.rejects(
    placeStake('t2_f', 'f', 'nba|nfl', 1, 10, morning),
    /your team to win/,
  )
  await assert.rejects(
    placeStake('t2_f', 'f', 'nba|nfl', 2, 10, morning),
    /your team to win/,
  )

  // Three players on different outcomes: odds and shares move live.
  await placeStake('t2_a', 'a', matchId, 0, 50, morning)
  await placeStake('t2_b', 'b', matchId, 1, 25, morning)
  const afterC = await placeStake('t2_c', 'c', matchId, 2, 100, morning)
  assert.deepEqual(
    afterC.outcomes.map(o => o.pool),
    [50, 25, 100],
  )
  assert.deepEqual(
    afterC.outcomes.map(o => o.predictors),
    [1, 1, 1],
  )
  assert.equal(afterC.early, true)
  assert.equal(afterC.outcomes[2].odds, 475 / 200)
  assert.equal(afterC.balance, 0) // 100 - 100, never negative

  // Add to the same side; not switch; not past the 100 FP cap; not without balance.
  const added = await placeStake('t2_a', 'a', matchId, 0, 50, morning)
  assert.equal(added.mine?.stake, 100)
  assert.equal(added.outcomes[0].predictors, 1) // still one predictor
  await assert.rejects(
    placeStake('t2_a', 'a', matchId, 2, 10, morning),
    /switch sides/,
  )
  await assert.rejects(
    placeStake('t2_a', 'a', matchId, 0, 1, morning),
    /Max 100/,
  )
  await assert.rejects(
    placeStake('t2_c', 'c', matchId, 2, 1, morning),
    /Max 100/,
  )
  await redis.hSet('fp:user:t2_e', {
    bal: '5',
    topupDay: day,
    playDay: '',
    goalDay: '',
    goalFp: '0',
  })
  await assert.rejects(
    placeStake('t2_e', 'e', matchId, 1, 10, morning),
    /Not enough/,
  )
  assert.equal(await fpGetBalance('t2_e', morning), 5)
  assert.equal(await fpGetBalance('t2_c', morning), 0)

  // An open stake blocks joining either team of that match until it settles.
  await assert.rejects(assertCanJoinTeam('t2_a', 'soccer'), /open prediction/)
  await assert.rejects(assertCanJoinTeam('t2_a', 'cricket'), /open prediction/)
  await assertCanJoinTeam('t2_a', 'nba')

  // Ghost matches and unknown matches have no market.
  await assert.rejects(placeStake('t2_a', 'a', 'memes|ghost', 0, 10, morning))
  await assert.rejects(
    placeStake('t2_a', 'a', 'cricket|memes', 0, 10, morning),
    /no predictions/,
  )

  // 12:00 UTC locks new stakes.
  await assert.rejects(
    placeStake('t2_b', 'b', matchId, 1, 10, lockTime),
    /locked/,
  )
  const locked = await getMatchMarket(matchId, 't2_b', lockTime)
  assert.equal(locked.locked, true)

  // d puts 100 on Draw: draw pool becomes 125 real. Real total 325: odds are real now.
  const afterD = await placeStake('t2_d', 'd', matchId, 1, 100, morning)
  assert.equal(afterD.early, false)
  assert.equal(afterD.outcomes[0].odds, 3.25)

  // Final score 5-3: team A wins. Real pools A 100, Draw 125, B 100.
  await redis.zAdd(matchKey(day), {member: 'cricket', score: 5})
  await redis.zAdd(matchKey(day), {member: 'soccer', score: 3})
  const next = Date.parse('2026-12-09T00:00:05Z')
  const first = await settleMarketsForDay(day, 1, next)
  assert.equal(first.markets, 1)
  assert.equal(first.paid, 1)
  // floor(100 x 325 real / 100 real winning pool) = 325. Seeds never pay.
  assert.equal(first.totalPaidFp, 325)
  // a: 150 - 100 staked + 325 + the day's +20 on first open.
  assert.equal(await fpGetBalance('t2_a', next), 150 - 100 + 325 + 20)
  // Losers get nothing back (+20 day grant, no floor).
  assert.equal(await fpGetBalance('t2_b', next), 100 - 25 + 20)
  assert.equal(await fpGetBalance('t2_c', next), 20)
  // Open stakes are cleared, so teams can be joined again.
  await assertCanJoinTeam('t2_a', 'soccer')

  // A rerun never pays twice.
  const again = await settleMarketsForDay(day, 1, next)
  assert.equal(again.paid, 0)
  assert.equal(again.alreadySettled, 1)
  assert.equal(await fpGetBalance('t2_a', next), 150 - 100 + 325 + 20)

  // "Called it" is profit on the match; Top Predictors is season net profit.
  const called = await getCalledIt(day)
  assert.equal(called.total, 1)
  assert.deepEqual(called.top, [{username: 'a', fp: 225}])
  assert.deepEqual(await getTopPredictors(1), [{username: 'a', fp: 225}])

  // Nobody backed the winner: every stake is refunded and the season is untouched.
  const day2 = '2026-12-10'
  const morning2 = Date.parse(`${day2}T09:00:00Z`)
  await redis.hSet(fixturesKey(day2), {nba: 'nfl', nfl: 'nba'})
  await placeStake('t2_g', 'g', 'nba|nfl', 1, 30, morning2)
  await placeStake('t2_h', 'h', 'nba|nfl', 0, 20, morning2)
  await redis.zAdd(matchKey(day2), {member: 'nba', score: 1})
  await redis.zAdd(matchKey(day2), {member: 'nfl', score: 3})
  const after2 = Date.parse('2026-12-11T00:00:05Z')
  const refunds = await settleMarketsForDay(day2, 1, after2)
  assert.equal(refunds.paid, 2)
  assert.equal(refunds.totalPaidFp, 50)
  assert.equal(await fpGetBalance('t2_g', after2), 100 - 30 + 30 + 20)
  assert.equal(await fpGetBalance('t2_h', after2), 100 - 20 + 20 + 20)
  assert.deepEqual(await getTopPredictors(1), [{username: 'a', fp: 225}])

  // Ranking: ties on profit go to more correct picks, then the earlier first stake.
  const day3 = '2026-12-12'
  const early3 = Date.parse(`${day3}T09:00:00Z`)
  const late3 = Date.parse(`${day3}T09:30:00Z`)
  await redis.hSet(fixturesKey(day3), {nba: 'nfl', nfl: 'nba'})
  await placeStake('t2_x', 'x', 'nba|nfl', 0, 50, early3)
  await placeStake('t2_y', 'y', 'nba|nfl', 0, 50, late3)
  await placeStake('t2_z', 'z', 'nba|nfl', 2, 100, late3)
  await redis.zAdd(matchKey(day3), {member: 'nba', score: 4})
  await redis.zAdd(matchKey(day3), {member: 'nfl', score: 1})
  await settleMarketsForDay(day3, 1, Date.parse('2026-12-13T00:00:05Z'))
  // x and y each made +50 with one correct pick; x staked first. z lost and is hidden.
  assert.deepEqual(await getTopPredictors(1), [
    {username: 'a', fp: 225},
    {username: 'x', fp: 50},
    {username: 'y', fp: 50},
  ])
})

test('Edit and delete a shootout: creator or mod only, overwrite before outside play, v2 after, tombstone on delete', async () => {
  const headers = {'Content-Type': 'application/json'}
  const post = async (endpoint: string, body: unknown) =>
    fetch(`${serverURL}/${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  const as = (userId: string, username: string, postId = 't3_match1') => {
    activeContext = {
      postId: postId as `t3_${string}`,
      userId: userId as `t2_${string}`,
      username,
      subredditName: 'test',
    }
  }
  /** Clears a ruleset once in Test so it may be posted or saved. */
  const clearOnce = async (rs: ReturnType<typeof buildPresetRuleset>) => {
    const start = (await (
      await post(Endpoint.StartRun, {mode: 'shootout_test', ruleset: rs})
    ).json()) as StartRunRsp
    const rec = hashStore.get(
      `post:${activeContext.postId}:run:${start.runToken}`,
    )
    assert.ok(rec)
    rec.set('issuedAtMs', `${Date.now() - 10_000}`)
    const rsp = await post(Endpoint.Score, {
      team: 'cricket',
      streak: rs.rules.target,
      challengePoints: rs.rules.target,
      runToken: start.runToken,
    })
    assert.equal(rsp.status, 200)
  }
  const summary = async (id: string) =>
    (await (
      await fetch(`${serverURL}/${Endpoint.ShootoutSummary}?id=${id}`)
    ).json()) as ShootoutSummary

  as('t2_alice', 'alice')
  await post(Endpoint.PickTeam, {subreddit: 'r/Cricket'})
  const rules1 = buildPresetRuleset({
    seed: 901,
    rules: {format: 'shots_5', target: 2},
  })
  await clearOnce(rules1)
  const created = (await (
    await post(Endpoint.ShootoutCreate, {name: 'Edit Me', ruleset: rules1})
  ).json()) as CreateShootoutRsp
  const id1 = created.shootout.id
  assert.equal(created.shootout.postId.startsWith('t3_'), true)

  // Non-creator is rejected on the server.
  as('t2_bob', 'bob')
  assert.equal(
    (await post(Endpoint.ShootoutEdit, {shootoutId: id1, ruleset: rules1}))
      .status,
    403,
  )
  assert.equal(
    (await post(Endpoint.ShootoutDelete, {shootoutId: id1})).status,
    403,
  )
  assert.equal((await summary(id1)).canManage, false)

  // Before any outside play: saving overwrites the same post.
  as('t2_alice', 'alice')
  assert.equal((await summary(id1)).canManage, true)
  const renamed = (await (
    await post(Endpoint.ShootoutEdit, {
      shootoutId: id1,
      name: 'Edited Name',
      ruleset: rules1,
    })
  ).json()) as EditShootoutRsp
  assert.equal(renamed.mode, 'overwritten')
  assert.equal(renamed.shootout.id, id1)
  assert.equal(renamed.shootout.postId, created.shootout.postId)
  assert.equal(renamed.shootout.title, 'Edited Name')

  // Changed rules need a Test clear first.
  const rules2 = buildPresetRuleset({
    seed: 902,
    rules: {format: 'shots_5', target: 3},
  })
  assert.equal(
    (await post(Endpoint.ShootoutEdit, {shootoutId: id1, ruleset: rules2}))
      .status,
    400,
  )
  await clearOnce(rules2)
  const overwritten = (await (
    await post(Endpoint.ShootoutEdit, {shootoutId: id1, ruleset: rules2})
  ).json()) as EditShootoutRsp
  assert.equal(overwritten.mode, 'overwritten')
  assert.equal(overwritten.shootout.postId, created.shootout.postId)
  assert.equal(overwritten.shootout.ruleset.rules.target, 3)

  // Bob plays it (an outside player now), from another post, in place.
  as('t2_bob', 'bob')
  const start = (await (
    await post(Endpoint.StartRun, {mode: 'shootout', shootoutId: id1})
  ).json()) as StartRunRsp
  hashStore
    .get(`post:t3_match1:run:${start.runToken}`)
    ?.set('issuedAtMs', `${Date.now() - 10_000}`)
  await post(Endpoint.Score, {
    team: 'cricket',
    streak: 3,
    challengePoints: 3,
    runToken: start.runToken,
  })

  // After an outside play: saving creates v2 with its own post; v1 keeps its scores.
  as('t2_alice', 'alice')
  const rules3 = buildPresetRuleset({
    seed: 903,
    rules: {format: 'shots_5', target: 4},
  })
  await clearOnce(rules3)
  const v2 = (await (
    await post(Endpoint.ShootoutEdit, {shootoutId: id1, ruleset: rules3})
  ).json()) as EditShootoutRsp
  assert.equal(v2.mode, 'new_version')
  assert.notEqual(v2.shootout.id, id1)
  assert.notEqual(v2.shootout.postId, created.shootout.postId)
  const v1After = await summary(id1)
  assert.equal(v1After.top10[0]?.username, 'bob')
  assert.equal(v1After.updatedVersion?.id, v2.shootout.id)

  // A mod may delete someone else's shootout.
  kvStore.set('modcache:test:t2_carol', '1')
  as('t2_carol', 'carol')
  assert.equal(
    (await post(Endpoint.ShootoutDelete, {shootoutId: v2.shootout.id})).status,
    200,
  )
  const gone = await summary(v2.shootout.id)
  assert.equal(gone.deleted, true)
  assert.equal(gone.top10.length, 0)
  const browse = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutBrowse}?sort=new`)
  ).json()) as ShootoutBrowseRsp
  assert.equal(
    browse.items.some(i => i.id === v2.shootout.id),
    false,
  )
  assert.equal(
    browse.items.some(i => i.id === id1),
    true,
  )
  assert.equal(
    (
      await post(Endpoint.StartRun, {
        mode: 'shootout',
        shootoutId: v2.shootout.id,
      })
    ).status,
    410,
  )
  // Opening the deleted shootout's own post (an old link) shows the deleted state.
  as('t2_bob', 'bob', v2.shootout.postId)
  const oldLink = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(oldLink.shootoutPost?.deleted, true)
})

test('Phase C Remix, Brutal auto-difficulty, Browse pagination (<=20), Daily Recap most-played, and Mod Promote Tomorrow Twist', async () => {
  await dbModSetFakeDate({fakeDate: '2026-12-08'})

  const baseRules = buildPresetRuleset({
    seed: 321,
    keeper: {count: 2, startSpeed: 4},
    rules: {format: 'shots_5', target: 4},
  })

  // 1. Alice creates parent Shootout
  const aliceTest = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'shootout_test', ruleset: baseRules}),
    })
  ).json()) as StartRunRsp
  hashStore
    .get(`post:t3_match1:run:${aliceTest.runToken}`)
    ?.set('issuedAtMs', `${Date.now() - 10_000}`)
  await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'memes',
      streak: 4,
      challengePoints: 4,
      runToken: aliceTest.runToken,
    }),
  })
  const parentRsp = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutCreate}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name: 'Double Trouble', ruleset: baseRules}),
    })
  ).json()) as CreateShootoutRsp
  assert.equal(parentRsp.shootout.difficulty, 'new')
  assert.match(parentRsp.shootout.shareCode ?? '', /^PWN-/)

  // 2. Bob remixes Alice's Shootout
  activeContext = {
    postId: parentRsp.shootout.postId as `t3_${string}`,
    userId: 't2_bob',
    username: 'bob',
    subredditName: 'test',
    postData: submittedPosts[0]?.postData as ShootoutPostData,
  }
  const remixRules = buildPresetRuleset({
    ...baseRules,
    rules: {...baseRules.rules, target: 5},
  })
  const bobTest = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'shootout_test', ruleset: remixRules}),
    })
  ).json()) as StartRunRsp
  hashStore
    .get(`post:${parentRsp.shootout.postId}:run:${bobTest.runToken}`)
    ?.set('issuedAtMs', `${Date.now() - 10_000}`)
  await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      team: 'memes',
      streak: 5,
      challengePoints: 5,
      runToken: bobTest.runToken,
    }),
  })
  const remixRsp = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutCreate}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        name: 'Double Trouble II',
        ruleset: remixRules,
        parentId: parentRsp.shootout.id,
      }),
    })
  ).json()) as CreateShootoutRsp
  assert.equal(
    submittedPosts[1]?.title,
    'Remix of u/alice: Double Trouble II · score 5 to clear',
  )
  assert.equal(remixRsp.shootout.parentId, parentRsp.shootout.id)
  assert.equal(remixRsp.shootout.parentCreator, 'alice')
  assert.equal(remixRsp.shootout.parentTitle, 'Double Trouble')

  // Verify parent shows remixCount === 1
  const parentInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(parentInit.shootoutPost?.remixCount, 1)

  // 3. Record 11 failed attempts on Remix so difficulty becomes 'brutal' (0% after 11 tries)
  activeContext = {
    postId: remixRsp.shootout.postId as `t3_${string}`,
    userId: 't2_carol',
    username: 'carol',
    subredditName: 'test',
    postData: submittedPosts[1]?.postData as ShootoutPostData,
  }
  for (let i = 0; i < 11; i++) {
    const startR = (await (
      await fetch(`${serverURL}/${Endpoint.StartRun}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({mode: 'shootout'}),
      })
    ).json()) as StartRunRsp
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        team: 'memes',
        streak: 0,
        challengePoints: 0,
        runToken: startR.runToken,
      }),
    })
  }

  // 4. Seed 20 extra Shootouts to verify max-20 pagination across page 1 & page 2,
  // plus Hot today & Brutal tabs.
  for (let idx = 1; idx <= 20; idx++) {
    await runWithContext(activeContext as Context, () =>
      dbCreateShootoutRecord({
        shootoutId: `so_extra_${idx}`,
        postId: `t3_extra_${idx}` as `t3_${string}`,
        creatorUserId: `t2_u${idx}`,
        creatorUsername: `user${idx}`,
        title: `Extra ${idx}`,
        ruleset: baseRules,
        creatorBest: 4,
        nowMs: Date.now() - idx * 1000,
      }),
    )
  }

  const page1 = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutBrowse}?sort=new&page=1`)
  ).json()) as ShootoutBrowseRsp
  assert.equal(page1.items.length, SHOOTOUT_BROWSE_PAGE_SIZE)
  assert.equal(page1.hasMore, true)

  const page2 = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutBrowse}?sort=new&page=2`)
  ).json()) as ShootoutBrowseRsp
  assert.equal(page2.items.length, 2)
  assert.equal(page2.hasMore, false)

  const brutalRsp = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutBrowse}?sort=brutal&page=1`)
  ).json()) as ShootoutBrowseRsp
  assert.equal(brutalRsp.items[0]?.id, remixRsp.shootout.id)
  assert.equal(brutalRsp.items[0]?.difficulty, 'brutal')

  const hotRsp = (await (
    await fetch(`${serverURL}/${Endpoint.ShootoutBrowse}?sort=hot&page=1`)
  ).json()) as ShootoutBrowseRsp
  assert.equal(hotRsp.items[0]?.id, remixRsp.shootout.id)

  // 5. Mod promotes the Brutal remix Shootout to be tomorrow's Daily Twist (2026-12-09)
  const promoRes = await fetch(
    `${serverURL}/${Endpoint.OnMenuModPromoteShootout}`,
    {method: 'POST'},
  )
  assert.equal(promoRes.status, 200)

  // Advance clock to tomorrow (2026-12-09) & run daily cron -> recap names Most-Played Shootout!
  await dbModSetFakeDate({fakeDate: '2026-12-09'})
  const cronRes = await fetch(
    `${serverURL}/${Endpoint.OnSchedulerLeagueDaily}`,
    {method: 'POST'},
  )
  assert.equal(cronRes.status, 200)
  const recapComment = submittedComments.find(
    c =>
      c.distinguishedSticky &&
      (c.text ?? '').includes('Most-Played Shootout (2026-12-08)'),
  )
  assert.ok(recapComment)
  assert.match(recapComment?.text ?? '', /Double Trouble II.*u\/bob.*11 tries/)

  // Tomorrow's Challenge init & StartRun serve the promoted Shootout!
  const tomorrowInit = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(tomorrowInit.challenge?.twist.name, 'Double Trouble II')
  assert.equal(tomorrowInit.challenge?.twist.target, 5)
  assert.equal(tomorrowInit.challenge?.promotedFrom?.creatorUsername, 'bob')

  const tomorrowChalStart = (await (
    await fetch(`${serverURL}/${Endpoint.StartRun}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mode: 'challenge'}),
    })
  ).json()) as StartRunRsp
  assert.equal(tomorrowChalStart.ruleset?.keeper.count, 2)
  assert.equal(tomorrowChalStart.ruleset?.rules.target, 5)
})

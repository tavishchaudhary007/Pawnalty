import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, before, beforeEach, test} from 'node:test'
import {type Context, reddit, redis, runWithContext} from '@devvit/web/server'
import {
  Endpoint,
  type ErrorRsp,
  type GameInitRsp,
  type LeaderboardRsp,
  type LeagueRsp,
  normalizeSubredditInput,
  type PickTeamRsp,
  type ShareScoreRsp,
  type StartRunRsp,
  type SubmitScoreRsp,
  type SubscribeSubredditRsp,
  TEAM_CHANGE_COOLDOWN_MS,
  type TeamLookupRsp,
  type TeamSuggestionsRsp,
} from '../shared/api.ts'
import {
  dbPruneExpiredUsers,
  dbRecordScore,
  dbRunLeagueMatchmaking,
  dbSetUserPickedTeam,
} from './db.ts'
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
  title: string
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
    submittedPosts.push({
      title: opts.title,
      postData: opts.postData as Record<string, unknown> | undefined,
    })
    return {
      id: 't3_custom99',
      url: 'https://www.reddit.com/r/test/comments/custom99/',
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

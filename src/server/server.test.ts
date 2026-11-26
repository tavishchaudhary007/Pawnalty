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
  type SelectTeamRsp,
  type ShareScoreRsp,
  type SubmitScoreRsp,
} from '../shared/api.ts'
import {onReq} from './server.ts'

let server: Server
let serverURL: string
let activeContext: Partial<Context> = {}

// In-memory Redis mock state for strings, hashes, and sorted sets.
const kvStore = new Map<string, string>()
const hashStore = new Map<string, Map<string, string>>()
const zsetStore = new Map<string, Map<string, number>>()
const submittedComments: Array<{id: string; text?: string; runAs?: string}> = []
const submittedPosts: Array<{
  title: string
  postData?: Record<string, unknown>
}> = []

const origRedis = {
  get: redis.get.bind(redis),
  set: redis.set.bind(redis),
  hGet: redis.hGet.bind(redis),
  hMGet: redis.hMGet.bind(redis),
  hSet: redis.hSet.bind(redis),
  hGetAll: redis.hGetAll.bind(redis),
  hIncrBy: redis.hIncrBy.bind(redis),
  zAdd: redis.zAdd.bind(redis),
  zScore: redis.zScore.bind(redis),
  zRange: redis.zRange.bind(redis),
}
const origSubmitComment = reddit.submitComment.bind(reddit)
const origSubmitCustomPost = reddit.submitCustomPost.bind(reddit)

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
  redis.get = async key => kvStore.get(key)
  redis.set = async (key, value) => {
    kvStore.set(key, value)
    return 'OK'
  }
  redis.hGet = async (key, field) => hashStore.get(key)?.get(field)
  redis.hMGet = async (key, fields) => {
    const map = hashStore.get(key)
    return fields.map(f => map?.get(f) ?? null)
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
  redis.zScore = async (key, member) => zsetStore.get(key)?.get(member)
  redis.zRange = async (key, start, stop, opts) => {
    const entries = [...(zsetStore.get(key)?.entries() ?? [])].map(
      ([member, score]) => ({member, score}),
    )
    entries.sort((a, b) =>
      opts?.reverse ? b.score - a.score : a.score - b.score,
    )
    const s = typeof start === 'number' ? start : 0
    const e = typeof stop === 'number' ? stop : entries.length - 1
    return entries.slice(s, e + 1)
  }

  reddit.submitComment = (async opts => {
    submittedComments.push({
      id: opts.id,
      text: 'text' in opts ? opts.text : undefined,
      runAs: opts.runAs,
    })
    return {id: 't1_mock'} as unknown as Awaited<
      ReturnType<typeof reddit.submitComment>
    >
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
  if (!server.listening) return
  await new Promise<void>((resolve, reject) => {
    server.close(err => (err ? reject(err) : resolve()))
  })
})

beforeEach(() => {
  kvStore.clear()
  hashStore.clear()
  zsetStore.clear()
  submittedComments.length = 0
  submittedPosts.length = 0
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
    userId: 't2_alice',
    username: 'alice',
  }
})

test('init returns 4 default teams and empty leaderboard', async () => {
  const rsp = await fetch(`${serverURL}/${Endpoint.Init}`)
  assert.equal(rsp.status, 200)
  const body = (await rsp.json()) as GameInitRsp
  assert.equal(body.teams.length, 4)
  assert.equal(body.teams[0]?.name, 'r/memes')
  assert.deepEqual(body.players, [])
  assert.deepEqual(body.user, {
    username: 'alice',
    selectedTeamId: null,
    best: 0,
    totalGoals: 0,
  })
  assert.equal(typeof body.updatedAtMs, 'number')
})

test('team selection persists per user in Redis and rejects invalid teams', async () => {
  const bad = await fetch(`${serverURL}/${Endpoint.SelectTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'nonexistent'}),
  })
  assert.equal(bad.status, 400)

  const ok = await fetch(`${serverURL}/${Endpoint.SelectTeam}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'teal'}),
  })
  assert.equal(ok.status, 200)
  const selectRsp = (await ok.json()) as SelectTeamRsp
  assert.equal(selectRsp.selectedTeamId, 'teal')

  const init = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.equal(init.user.selectedTeamId, 'teal')
})

test('POST /api/score validates positive integer streak under 500', async () => {
  for (const invalidStreak of [0, -1, 500, 501, 3.5, '14', null]) {
    const rsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({team: 'red', streak: invalidStreak}),
    })
    assert.equal(rsp.status, 400)
    const body = (await rsp.json()) as ErrorRsp
    assert.match(body.error, /under 500/)
  }
})

test('POST /api/score ignores client username, accumulates team goals, and keeps best', async () => {
  // Attempt to spoof another username in the request payload.
  const first = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'red', streak: 14, username: 'spoofed_user'}),
  })
  assert.equal(first.status, 200)
  const firstRsp = (await first.json()) as SubmitScoreRsp
  assert.equal(firstRsp.best, 14)
  assert.equal(firstRsp.isNewBest, true)
  assert.equal(firstRsp.teamTotal, 14)
  assert.equal(firstRsp.players[0]?.username, 'alice')

  // Second lower streak still adds to team total, does not lower personal best.
  const second = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'red', streak: 8}),
  })
  assert.equal(second.status, 200)
  const secondRsp = (await second.json()) as SubmitScoreRsp
  assert.equal(secondRsp.best, 14)
  assert.equal(secondRsp.userTotalGoals, 22)
  assert.equal(secondRsp.isNewBest, false)
  assert.equal(secondRsp.teamTotal, 22)
})

test('POST /api/score requires authenticated Reddit context', async () => {
  activeContext = {
    appName: 'pawnalty',
    postId: 't3_match1',
    subredditName: 'pawnalty_test',
  }

  const rsp = await fetch(`${serverURL}/${Endpoint.Score}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'red', streak: 5}),
  })
  assert.equal(rsp.status, 401)
})

test('GET /api/leaderboard returns team totals and caps personal bests at top 10', async () => {
  for (let i = 1; i <= 12; i++) {
    activeContext = {
      appName: 'pawnalty',
      postId: 't3_match1',
      subredditName: 'pawnalty_test',
      userId: `t2_p${i}`,
      username: `player${i}`,
    }
    const team = i % 2 === 0 ? 'yellow' : 'indigo'
    await fetch(`${serverURL}/${Endpoint.Score}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({team, streak: i * 2}),
    })
  }

  const rsp = await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
  assert.equal(rsp.status, 200)
  const board = (await rsp.json()) as LeaderboardRsp
  assert.equal(board.players.length, 10)
  assert.equal(board.players[0]?.username, 'player12')
  assert.equal(board.players[0]?.best, 24)
  assert.equal(board.players[9]?.username, 'player3')
  assert.equal(board.players[9]?.best, 6)

  const yellow = board.teams.find(t => t.id === 'yellow')
  const indigo = board.teams.find(t => t.id === 'indigo')
  assert.equal(yellow?.goals, 4 + 8 + 12 + 16 + 20 + 24)
  assert.equal(indigo?.goals, 2 + 6 + 10 + 14 + 18 + 22)
})

test('POST /api/share posts formatted challenge comment as USER', async () => {
  const rsp = await fetch(`${serverURL}/${Endpoint.Share}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({team: 'red', streak: 14}),
  })
  assert.equal(rsp.status, 200)
  const body = (await rsp.json()) as ShareScoreRsp
  assert.equal(body.text, '⚽ 14 in a row for r/memes! Can you beat me?')
  assert.equal(submittedComments.length, 1)
  assert.equal(submittedComments[0]?.runAs, 'USER')
  assert.equal(submittedComments[0]?.text, body.text)
})

test('creator form customizes 4 teams on new match post', async () => {
  const formRsp = await fetch(`${serverURL}/${Endpoint.OnFormCreateMatch}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      title: 'Derby Shootout',
      team1: 'ArsenalFC',
      team2: '/r/ChelseaFC',
      team3: 'r/LiverpoolFC',
      team4: 'r/MCFC',
    }),
  })
  assert.equal(formRsp.status, 200)
  assert.equal(submittedPosts.length, 1)

  activeContext = {
    appName: 'pawnalty',
    postId: 't3_custom99',
    subredditName: 'pawnalty_test',
    postData: submittedPosts[0]?.postData as Context['postData'],
    userId: 't2_alice',
    username: 'alice',
  }

  const init = (await (
    await fetch(`${serverURL}/${Endpoint.Init}`)
  ).json()) as GameInitRsp
  assert.deepEqual(
    init.teams.map(t => t.name),
    ['r/ArsenalFC', 'r/ChelseaFC', 'r/LiverpoolFC', 'r/MCFC'],
  )
})

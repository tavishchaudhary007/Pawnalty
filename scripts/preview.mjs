import {readFile, stat} from 'node:fs/promises'
import {createServer} from 'node:http'
import path from 'node:path'
import {realtime, reddit, redis, runWithContext} from '@devvit/web/server'
import * as esbuild from 'esbuild'
import {dbModSetTwistOverride} from '../src/server/db.ts'
import {onReq} from '../src/server/server.ts'
import {DEFAULT_TEAMS} from '../src/shared/api.ts'

const HOST = process.env.HOST || '127.0.0.1'
const PORT = Number(process.env.PORT || 4176)
const PUBLIC_DIR = path.resolve('public')
const POST_ID = 't3_local_preview'

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

// In-memory Redis & Reddit shims so full gameplay, teams, scores, and share work locally.
const kvStore = new Map()
const hashStore = new Map()
const zsetStore = new Map()
const previewPostData = new Map()

function getOrCreateHash(key) {
  let map = hashStore.get(key)
  if (!map) {
    map = new Map()
    hashStore.set(key, map)
  }
  return map
}

function getOrCreateZset(key) {
  let map = zsetStore.get(key)
  if (!map) {
    map = new Map()
    zsetStore.set(key, map)
  }
  return map
}

function installLocalMocks() {
  redis.get = async key => kvStore.get(key)
  redis.set = async (key, value) => {
    kvStore.set(key, value)
    return 'OK'
  }
  redis.del = async (...keys) => {
    for (const key of keys) {
      kvStore.delete(key)
      hashStore.delete(key)
      zsetStore.delete(key)
    }
  }
  redis.expire = async () => {}
  // No transactions in the shim; market helpers then take the direct-write path.
  redis.watch = undefined
  redis.incrBy = async (key, value) => {
    const next = Number(kvStore.get(key) ?? 0) + value
    kvStore.set(key, `${next}`)
    return next
  }
  redis.hGet = async (key, field) => hashStore.get(key)?.get(field)
  redis.hMGet = async (key, fields) => {
    const map = hashStore.get(key)
    return fields.map(field => map?.get(field) ?? null)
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
  redis.hDel = async (key, fields) => {
    const map = hashStore.get(key)
    if (!map) return 0
    let removed = 0
    for (const f of fields) {
      if (map.delete(f)) removed += 1
    }
    return removed
  }
  redis.hScan = async (key, cursor, _pattern, _count) => {
    const map = hashStore.get(key)
    if (!map || cursor > 0) return {cursor: 0, fieldValues: []}
    return {
      cursor: 0,
      fieldValues: [...map.entries()].map(([field, value]) => ({field, value})),
    }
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
    const rawS = typeof start === 'number' ? start : 0
    const rawE = typeof stop === 'number' ? stop : entries.length - 1
    const s = rawS < 0 ? Math.max(0, entries.length + rawS) : rawS
    const e = rawE < 0 ? entries.length + rawE : rawE
    return e < s ? [] : entries.slice(s, e + 1)
  }
  redis.zCard = async key => zsetStore.get(key)?.size ?? 0
  redis.zIncrBy = async (key, member, value) => {
    const map = getOrCreateZset(key)
    const next = (map.get(member) ?? 0) + value
    map.set(member, next)
    return next
  }
  redis.zRank = async (key, member) => {
    const entries = [...(zsetStore.get(key)?.entries() ?? [])].sort(
      (a, b) => a[1] - b[1],
    )
    const idx = entries.findIndex(([m]) => m === member)
    return idx === -1 ? undefined : idx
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
    const entries = [...map.entries()].sort((a, b) => a[1] - b[1])
    const s = start < 0 ? Math.max(0, entries.length + start) : start
    const e = stop < 0 ? entries.length + stop : stop
    let removed = 0
    for (let i = s; i <= e && i < entries.length; i++) {
      const entry = entries[i]
      if (entry && map.delete(entry[0])) removed += 1
    }
    return removed
  }

  reddit.getSubredditInfoByName = async name => {
    const clean = name.trim().replace(/^\/?r\//i, '')
    return {
      id: `t5_${clean.toLowerCase()}`,
      name: clean,
      type: 'public',
      isNsfw: false,
      isQuarantined: false,
    }
  }
  reddit.getSubredditStyles = async () => ({icon: ''})
  reddit.getSubredditByName = async name => ({
    id: `t5_${name.toLowerCase()}`,
    name,
    settings: {},
  })
  reddit.submitComment = async opts => ({
    id: `t1_local_${Date.now()}`,
    text: 'text' in opts ? opts.text : '',
    distinguish: async () => {},
  })
  reddit.submitCustomPost = async opts => {
    const id = `t3_local_${Date.now()}`
    if (opts.postData) {
      previewPostData.set(id, opts.postData)
    }
    return {
      id,
      title: opts.title,
      url: `http://${HOST}:${PORT}/game.html?postId=${id}`,
    }
  }
  reddit.setUserFlair = async () => {}
  reddit.subscribeToCurrentSubreddit = async () => {}
  realtime.send = async () => {}

  // Seed realistic starter subreddit goals & top streaks for local preview.
  const teamTotals = getOrCreateHash(`post:${POST_ID}:team_totals`)
  teamTotals.set(DEFAULT_TEAMS[0].id, '48')
  teamTotals.set(DEFAULT_TEAMS[1].id, '41')
  teamTotals.set(DEFAULT_TEAMS[2].id, '33')
  teamTotals.set(DEFAULT_TEAMS[3].id, '27')

  const playerBest = getOrCreateZset(`post:${POST_ID}:player_best`)
  playerBest.set('pixel_striker', 14)
  playerBest.set('bark_keeper', 9)
  playerBest.set('memes_ultra', 7)
}

function clampDim(raw, fallback) {
  const num = Number(raw)
  if (!Number.isFinite(num)) return fallback
  return Math.max(280, Math.min(1280, Math.round(num)))
}

function renderPreviewShell(width, height) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Pawnalty Preview (${width}x${height})</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 12px;
        background: #0f172a;
        color: #e2e8f0;
        font-family: system-ui, -apple-system, sans-serif;
      }
      .bar {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
        font-size: 13px;
      }
      .bar a, .bar button {
        color: #e2e8f0;
        background: #1e293b;
        border: 1px solid #334155;
        border-radius: 999px;
        padding: 5px 12px;
        text-decoration: none;
        cursor: pointer;
        font-size: 12px;
      }
      .bar a.active {
        background: #2a3fbf;
        border-color: #60a5fa;
        color: #ffffff;
        font-weight: 700;
      }
      .frame-wrap {
        width: ${width}px;
        height: ${height}px;
        border-radius: 16px;
        overflow: hidden;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: #000000;
      }
      iframe {
        width: 100%;
        height: 100%;
        border: 0;
        display: block;
      }
    </style>
  </head>
  <body>
    <div class="bar">
      <span>Pawnalty Local Preview (${width}×${height})</span>
      <a href="/?w=397&h=459" class="${width === 397 && height === 459 ? 'active' : ''}">Desktop (397×459)</a>
      <a href="/?w=512&h=460" class="${width === 512 && height === 460 ? 'active' : ''}">Wide (512×460)</a>
      <a href="/?w=390&h=660" class="${width === 390 && height === 660 ? 'active' : ''}">Phone (390×660)</a>
      <a href="/splash.html">Fullscreen</a>
    </div>
    <div class="frame-wrap">
      <iframe src="/splash.html" title="Pawnalty" allow="autoplay"></iframe>
    </div>
  </body>
</html>`
}

async function serveStaticFile(pathname, res) {
  const relPath = pathname.replace(/^\/+/, '')
  const filePath = path.resolve(PUBLIC_DIR, relPath)
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403, {'Content-Type': 'text/plain; charset=utf-8'})
    res.end('Forbidden')
    return
  }

  try {
    const info = await stat(filePath)
    if (!info.isFile()) {
      res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'})
      res.end('Not found')
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    const data = await readFile(filePath)
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    })
    res.end(data)
  } catch {
    res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'})
    res.end('Not found')
  }
}

async function handleRequest(req, res) {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`)
  const pathname = url.pathname

  if (pathname.startsWith('/api/') || pathname.startsWith('/internal/')) {
    let activePostId = url.searchParams.get('postId') || ''
    let guest =
      url.searchParams.get('guest') === '1' ||
      /(?:^|;\s*)preview_guest=1/.test(req.headers.cookie ?? '')
    if ((!activePostId || !guest) && req.headers.referer) {
      try {
        const ref = new URL(req.headers.referer)
        activePostId = activePostId || ref.searchParams.get('postId') || ''
        guest = guest || ref.searchParams.get('guest') === '1'
      } catch {
        // Keep the values from the request URL.
      }
    }
    const postId = activePostId || POST_ID
    const postData = previewPostData.get(postId)
    await runWithContext(
      {
        postId,
        ...(postData ? {postData} : {}),
        ...(guest
          ? {}
          : {userId: 't2_local_kicker', username: 'local_kicker'}),
        subredditName: 'pawnalty_dev',
      },
      () => onReq(req, res),
    )
    return
  }

  if (pathname === '/' || pathname === '/index.html') {
    const w = clampDim(url.searchParams.get('w'), 397)
    const h = clampDim(url.searchParams.get('h'), 459)
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(renderPreviewShell(w, h))
    return
  }

  if (pathname === '/game.html' && url.searchParams.has('twist')) {
    const w = Number(url.searchParams.get('twist') ?? '0')
    await runWithContext(
      {
        postId: POST_ID,
        userId: 't2_local_kicker',
        username: 'local_kicker',
        subredditName: 'pawnalty_dev',
      },
      () => dbModSetTwistOverride(w),
    )
  }

  if (pathname === '/game.html' && url.searchParams.get('guest') === '1') {
    res.setHeader('Set-Cookie', 'preview_guest=1; Path=/; SameSite=Lax')
  } else if (pathname === '/game.html') {
    res.setHeader('Set-Cookie', 'preview_guest=; Path=/; Max-Age=0')
  }
  await serveStaticFile(pathname, res)
}

installLocalMocks()

const clientCtx = await esbuild.context({
  bundle: true,
  entryPoints: ['src/client/splash.ts', 'src/client/game.ts'],
  format: 'esm',
  logLevel: 'warning',
  outdir: 'public',
  platform: 'browser',
  sourcemap: 'linked',
  target: 'es2023',
})
await clientCtx.rebuild()
await clientCtx.watch()

const server = createServer((req, res) => {
  void handleRequest(req, res).catch(err => {
    console.error(err)
    if (!res.headersSent) {
      res.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'})
    }
    res.end('Internal server error')
  })
})

server.listen(PORT, HOST, () => {
  console.log(
    `Pawnalty preview listening at http://${HOST}:${PORT}/?w=397&h=459`,
  )
})

async function shutdown() {
  server.close()
  await clientCtx.dispose()
  process.exit(0)
}

process.on('SIGINT', () => {
  void shutdown()
})
process.on('SIGTERM', () => {
  void shutdown()
})

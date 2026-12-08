import {
  getMilestoneRing,
  sanitizeSubredditIconUrl,
  type TeamConfig,
} from '../../shared/api.ts'

export const OUTLINE_NAVY = '#1a2a6b'

type CrestInput = Pick<
  TeamConfig,
  'color' | 'accent' | 'crestStyle' | 'name'
> & {
  iconUrl?: string | null
  stars?: number
  lifetimeGoals?: number
}

type CachedLogoEntry =
  | {status: 'loading'; img: HTMLImageElement}
  | {status: 'ready'; img: HTMLImageElement}
  | {status: 'error'}

const logoImageCache = new Map<string, CachedLogoEntry>()

/**
 * Preloads a subreddit icon URL into an in-memory image cache so canvas
 * rendering on the goal net can draw the exact team logo synchronously.
 */
export function preloadTeamLogo(iconUrl: string | null | undefined): void {
  const url = sanitizeSubredditIconUrl(iconUrl)
  if (!url) return
  if (typeof Image === 'undefined') return
  if (logoImageCache.has(url)) return

  const img = new Image()
  img.decoding = 'async'
  img.referrerPolicy = 'no-referrer'
  const entry: CachedLogoEntry = {status: 'loading', img}
  logoImageCache.set(url, entry)

  img.addEventListener(
    'load',
    () => {
      if (img.naturalWidth > 0) {
        logoImageCache.set(url, {status: 'ready', img})
      } else {
        logoImageCache.set(url, {status: 'error'})
      }
    },
    {once: true},
  )
  img.addEventListener(
    'error',
    () => {
      logoImageCache.set(url, {status: 'error'})
    },
    {once: true},
  )
  img.src = url
}

function getReadyLogoImage(
  iconUrl: string | null | undefined,
): HTMLImageElement | null {
  const url = sanitizeSubredditIconUrl(iconUrl)
  if (!url) return null
  preloadTeamLogo(url)
  const cached = logoImageCache.get(url)
  if (cached?.status === 'ready' && cached.img.naturalWidth > 0) {
    return cached.img
  }
  return null
}

function getTeamMonogram(name: string): string {
  const clean = name.trim().replace(/^\/+/, '').replace(/^r\//i, '')
  const ch = clean.charAt(0).toUpperCase()
  return ch ? `r/${ch}` : 'r/'
}

/**
 * Draws a flat 2D round team badge on Canvas with a thick `#1a2a6b` outline.
 * Uses the subreddit's icon image when available, falling back to the team's
 * `r/<initial>` monogram on its team color. Optional `whiteMix` (`0..1`)
 * morphs from a crisp white silhouette into the full-color logo.
 */
export function drawRoundCrest(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  team: CrestInput,
  whiteMix = 0,
): void {
  const lineW = Math.max(1.8, radius * 0.14)
  const mix = Math.max(0, Math.min(1, whiteMix))

  if (mix < 0.98) {
    ctx.save()
    if (mix > 0) {
      ctx.globalAlpha *= 1 - mix * 0.85
    }
    ctx.translate(cx, cy)

    // Outer white badge border + thick navy outline.
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lineW
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    const innerR = radius * 0.8
    const logoImg = getReadyLogoImage(team.iconUrl)

    if (logoImg) {
      ctx.save()
      ctx.beginPath()
      ctx.arc(0, 0, innerR, 0, Math.PI * 2)
      ctx.clip()
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(-innerR, -innerR, innerR * 2, innerR * 2)
      ctx.drawImage(logoImg, -innerR, -innerR, innerR * 2, innerR * 2)
      ctx.restore()
    } else {
      ctx.fillStyle = team.color
      ctx.beginPath()
      ctx.arc(0, 0, innerR, 0, Math.PI * 2)
      ctx.fill()

      ctx.save()
      ctx.beginPath()
      ctx.arc(0, 0, innerR, 0, Math.PI * 2)
      ctx.clip()
      drawTeamMonogram(ctx, innerR, team.name, team.accent)
      ctx.restore()
    }

    // Crisp inner navy ring.
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(1.4, radius * 0.09)
    ctx.beginPath()
    ctx.arc(0, 0, innerR, 0, Math.PI * 2)
    ctx.stroke()

    ctx.restore()
  }

  // White-symbol overlay during catch conversion shake before morphing into color.
  if (mix > 0.01) {
    ctx.save()
    ctx.globalAlpha *= mix
    ctx.translate(cx, cy)

    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(0, 0, radius + lineW * 0.52 * mix, 0, Math.PI * 2)
    ctx.fill()

    const innerR = radius * 0.78
    ctx.fillStyle = '#eef4ff'
    ctx.beginPath()
    ctx.arc(0, 0, innerR, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = '#dbeafe'
    ctx.lineWidth = Math.max(1.2, radius * 0.08)
    ctx.beginPath()
    ctx.arc(0, 0, innerR, 0, Math.PI * 2)
    ctx.stroke()

    ctx.restore()
  }
}

function drawTeamMonogram(
  ctx: CanvasRenderingContext2D,
  r: number,
  teamName: string,
  accent: string,
): void {
  // Subtle accent ring inside the colored disc.
  ctx.strokeStyle = accent
  ctx.lineWidth = Math.max(1.2, r * 0.14)
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2)
  ctx.stroke()

  const label = getTeamMonogram(teamName)
  const fontSize = Math.max(7, Math.round(r * 0.76))
  ctx.font = `800 ${fontSize}px "Fredoka", "Nunito", ui-rounded, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = Math.max(1.4, r * 0.14)
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.strokeText(label, 0, 1)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, 0, 1)
}

/** Draws a 5-point (or N-point) star path centered at `(cx, cy)`. */
export function traceStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  points: number,
  outerR: number,
  innerR: number,
): void {
  ctx.beginPath()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR
    const a = (i * Math.PI) / points - Math.PI / 2
    const x = cx + Math.cos(a) * r
    const y = cy + Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

/** Draws a 4-point cartoon sparkle star at `(cx, cy)`. */
export function drawFourPointSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(0, -size)
  ctx.quadraticCurveTo(size * 0.18, -size * 0.18, size, 0)
  ctx.quadraticCurveTo(size * 0.18, size * 0.18, 0, size)
  ctx.quadraticCurveTo(-size * 0.18, size * 0.18, -size, 0)
  ctx.quadraticCurveTo(-size * 0.18, -size * 0.18, 0, -size)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/**
 * Renders an inline canvas-backed round crest inside a DOM element
 * so DOM cards, match bars, and standings rows share identical crisp artwork.
 */
export function createCrestElement(
  team: CrestInput,
  sizePx = 42,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(sizePx * dpr)
  canvas.height = Math.round(sizePx * dpr)
  canvas.style.width = `${sizePx}px`
  canvas.style.height = `${sizePx}px`
  canvas.setAttribute('aria-label', `${team.name} crest`)

  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.scale(dpr, dpr)
    drawRoundCrest(ctx, sizePx / 2, sizePx / 2, sizePx * 0.44, team)
  }
  return canvas
}

/**
 * Renders a subreddit icon `<img>` when a valid URL is available,
 * falling back cleanly to the vector/canvas crest if absent or broken,
 * plus optional DOM-only weekly title stars (`★N`) and infinite lifetime Milestone Ring.
 */
export function createTeamBadgeElement(
  team: CrestInput,
  sizePx = 42,
): HTMLElement {
  const url = sanitizeSubredditIconUrl(team.iconUrl)
  let baseEl: HTMLElement
  if (url) {
    const wrap = document.createElement('span')
    wrap.className = 'team-icon-wrap'
    wrap.style.width = `${sizePx}px`
    wrap.style.height = `${sizePx}px`

    const img = document.createElement('img')
    img.src = url
    img.alt = `${team.name} icon`
    img.className = 'team-icon-img'
    img.width = sizePx
    img.height = sizePx
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.addEventListener(
      'error',
      () => {
        wrap.replaceWith(createCrestElement(team, sizePx))
      },
      {once: true},
    )

    wrap.append(img)
    baseEl = wrap
  } else {
    baseEl = createCrestElement(team, sizePx)
  }

  const stars = Math.max(0, Math.floor(team.stars ?? 0))
  const ring = getMilestoneRing(team.lifetimeGoals ?? 0)
  if (stars === 0 && ring.tier === 'none') {
    return baseEl
  }

  const outer = document.createElement('span')
  outer.className = `team-badge-outer${ring.tier !== 'none' ? ` ring-${ring.tier}` : ''}`
  outer.style.width = `${sizePx}px`
  outer.style.height = `${sizePx}px`
  if (ring.label) {
    outer.title = `${team.name} · ${ring.label} lifetime milestone`
  }
  outer.append(baseEl)

  if (stars > 0) {
    const starEl = document.createElement('span')
    starEl.className = 'team-stars-pill'
    starEl.textContent = `★${stars}`
    outer.append(starEl)
  }
  if (ring.plate) {
    const plateEl = document.createElement('span')
    plateEl.className = 'team-ring-plate'
    plateEl.textContent = ring.plate
    outer.append(plateEl)
  }

  return outer
}

import type {CrestStyle, TeamConfig} from '../../shared/api.ts'

export const OUTLINE_NAVY = '#1a2a6b'

type CrestInput = Pick<TeamConfig, 'color' | 'accent' | 'crestStyle' | 'name'>

/**
 * Draws a flat 2D cartoon round team crest on Canvas with a thick `#1a2a6b`
 * outline (no country flags, no gradients).
 */
export function drawRoundCrest(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  team: CrestInput,
): void {
  const lineW = Math.max(1.8, radius * 0.14)

  ctx.save()
  ctx.translate(cx, cy)

  // Outer white badge border + thick navy outline.
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lineW
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  // Inner flat colored crest disc.
  const innerR = radius * 0.8
  ctx.fillStyle = team.color
  ctx.beginPath()
  ctx.arc(0, 0, innerR, 0, Math.PI * 2)
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.arc(0, 0, innerR, 0, Math.PI * 2)
  ctx.clip()

  drawCrestMotif(ctx, innerR, team.crestStyle, team.accent, team.color)
  ctx.restore()

  // Crisp inner navy ring.
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = Math.max(1.4, radius * 0.09)
  ctx.beginPath()
  ctx.arc(0, 0, innerR, 0, Math.PI * 2)
  ctx.stroke()

  ctx.restore()
}

function drawCrestMotif(
  ctx: CanvasRenderingContext2D,
  r: number,
  style: CrestStyle,
  accent: string,
  baseColor: string,
): void {
  if (style === 'flame') {
    // Diagonal club sash + bold lightning bolt.
    ctx.fillStyle = accent
    ctx.beginPath()
    ctx.moveTo(-r * 1.1, r * 0.45)
    ctx.lineTo(r * 0.45, -r * 1.1)
    ctx.lineTo(r * 1.1, -r * 0.45)
    ctx.lineTo(-r * 0.45, r * 1.1)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(1.2, r * 0.11)
    ctx.beginPath()
    ctx.moveTo(r * 0.12, -r * 0.62)
    ctx.lineTo(-r * 0.34, r * 0.04)
    ctx.lineTo(0, r * 0.04)
    ctx.lineTo(-r * 0.14, r * 0.62)
    ctx.lineTo(r * 0.36, -r * 0.06)
    ctx.lineTo(0.02 * r, -r * 0.06)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    return
  }

  if (style === 'star') {
    // Horizontal twin bands + crisp 5-point center star.
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(-r, -r * 0.28, r * 2, r * 0.56)
    ctx.fillStyle = accent
    ctx.fillRect(-r, -r * 0.14, r * 2, r * 0.28)

    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(1.2, r * 0.11)
    traceStar(ctx, 0, 0, 5, r * 0.54, r * 0.24)
    ctx.fill()
    ctx.stroke()
    return
  }

  if (style === 'crown') {
    // Lower half-band + bold tournament crown.
    ctx.fillStyle = OUTLINE_NAVY
    ctx.fillRect(-r, r * 0.24, r * 2, r * 0.85)

    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(1.2, r * 0.11)
    ctx.beginPath()
    ctx.moveTo(-r * 0.52, r * 0.28)
    ctx.lineTo(-r * 0.58, -r * 0.32)
    ctx.lineTo(-r * 0.22, -r * 0.05)
    ctx.lineTo(0, -r * 0.48)
    ctx.lineTo(r * 0.22, -r * 0.05)
    ctx.lineTo(r * 0.58, -r * 0.32)
    ctx.lineTo(r * 0.52, r * 0.28)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = baseColor
    ctx.beginPath()
    ctx.arc(0, r * 0.06, r * 0.11, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  // 'diamond' motif: quartered shield halves + center diamond.
  ctx.fillStyle = accent
  ctx.fillRect(-r, -r, r, r)
  ctx.fillRect(0, 0, r, r)

  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = Math.max(1.2, r * 0.11)
  ctx.beginPath()
  ctx.moveTo(0, -r * 0.56)
  ctx.lineTo(r * 0.48, 0)
  ctx.lineTo(0, r * 0.56)
  ctx.lineTo(-r * 0.48, 0)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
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

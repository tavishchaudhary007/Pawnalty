import {OUTLINE_NAVY} from './game/crests.ts'

export type BokehCircle = {
  nx: number
  ny: number
  r: number
  color: string
}

export const BANNER_BOKEH_CIRCLES: readonly BokehCircle[] = [
  {nx: 0.08, ny: 0.34, r: 22, color: 'rgba(255, 248, 225, 0.45)'},
  {nx: 0.21, ny: 0.62, r: 28, color: 'rgba(251, 191, 36, 0.32)'},
  {nx: 0.35, ny: 0.22, r: 18, color: 'rgba(254, 215, 170, 0.4)'},
  {nx: 0.49, ny: 0.66, r: 24, color: 'rgba(253, 186, 116, 0.34)'},
  {nx: 0.64, ny: 0.26, r: 26, color: 'rgba(255, 243, 205, 0.42)'},
  {nx: 0.79, ny: 0.65, r: 30, color: 'rgba(251, 146, 60, 0.28)'},
  {nx: 0.9, ny: 0.24, r: 22, color: 'rgba(255, 237, 213, 0.44)'},
]

export type BokehSprite = {
  canvas: HTMLCanvasElement
  logicalSize: number
  halfCss: number
}

export type BannerStaticCache = {
  key: string
  skyCanvas: HTMLCanvasElement
  standsTurfCanvas: HTMLCanvasElement
  bokehSprites: BokehSprite[]
}

const BLUR_PADDING_CSS = 20

function createOffscreenCanvas(
  pixelW: number,
  pixelH: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = pixelW
  c.height = pixelH
  return c
}

/** Draws the vertical mint-to-warm-yellow stadium sky gradient onto `ctx`. */
export function drawBannerSky(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  const bg = ctx.createLinearGradient(0, 0, 0, h)
  bg.addColorStop(0, '#96f0b9')
  bg.addColorStop(0.58, '#c8ea83')
  bg.addColorStop(1, '#ffe36e')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
}

/** Draws the static stadium stands curve, 170 spectator seats, pitch barrier, and turf. */
export function drawBannerStandsAndTurf(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  // Stadium stands curve & flat pitch band at bottom.
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(0, h * 0.48)
  ctx.quadraticCurveTo(w * 0.52, h * 0.62, w, h * 0.52)
  ctx.lineTo(w, h * 0.79)
  ctx.lineTo(0, h * 0.79)
  ctx.closePath()
  ctx.fillStyle = '#e7c63a'
  ctx.fill()
  ctx.clip()

  // Subtle orange left-corner stand wedge.
  ctx.fillStyle = '#df8040'
  ctx.beginPath()
  ctx.moveTo(0, h * 0.47)
  ctx.lineTo(w * 0.13, h * 0.79)
  ctx.lineTo(0, h * 0.79)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = 'rgba(255, 248, 224, 0.55)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(0, h * 0.47)
  ctx.lineTo(w * 0.13, h * 0.79)
  ctx.stroke()

  // Faint dotted spectator/seat rows curving gently across the golden stands.
  ctx.fillStyle = 'rgba(202, 148, 22, 0.42)'
  for (let row = 0; row < 5; row++) {
    const baseY = h * (0.58 + row * 0.04)
    const count = 34
    for (let c = 0; c < count; c++) {
      const t = c / (count - 1)
      const sx = t * w
      const sag = Math.sin(t * Math.PI) * h * 0.03
      ctx.beginPath()
      ctx.arc(sx, baseY + sag, 2.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Thin pale pitchside barrier line near bottom of stands.
  ctx.strokeStyle = 'rgba(255, 250, 226, 0.5)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(0, h * 0.755)
  ctx.lineTo(w, h * 0.755)
  ctx.stroke()
  ctx.restore()

  ctx.fillStyle = '#739c11'
  ctx.fillRect(0, h * 0.78, w, h * 0.22)

  // Crisp angled dark-green corner turf shadow on bottom-left.
  ctx.fillStyle = '#487607'
  ctx.beginPath()
  ctx.moveTo(0, h * 0.78)
  ctx.lineTo(w * 0.1, h * 0.78)
  ctx.lineTo(w * 0.22, h)
  ctx.lineTo(0, h)
  ctx.closePath()
  ctx.fill()
}

function buildBokehSprite(
  radiusCss: number,
  color: string,
  dpr: number,
): BokehSprite | null {
  const halfCss = Math.ceil(radiusCss + BLUR_PADDING_CSS)
  const logicalSize = halfCss * 2
  const pixelSize = Math.max(1, Math.round(logicalSize * dpr))
  const canvas = createOffscreenCanvas(pixelSize, pixelSize)
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return null

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.filter = 'blur(7px)'
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(halfCss, halfCss, radiusCss, 0, Math.PI * 2)
  ctx.fill()
  return {canvas, logicalSize, halfCss}
}

/**
 * Builds or reuses static offscreen layers (sky gradient, blurred bokeh sprites,
 * and stands/turf overlay) so 60fps banner rendering executes zero `ctx.filter`
 * passes and zero static spectator arc draw calls per frame.
 */
export function getOrBuildBannerStaticCache(
  prev: BannerStaticCache | null,
  pixelW: number,
  pixelH: number,
  w: number,
  h: number,
  dpr: number,
): BannerStaticCache | null {
  const key = `${pixelW}x${pixelH}@${dpr}`
  if (prev && prev.key === key) return prev

  const skyCanvas = prev?.skyCanvas ?? createOffscreenCanvas(pixelW, pixelH)
  const standsTurfCanvas =
    prev?.standsTurfCanvas ?? createOffscreenCanvas(pixelW, pixelH)
  if (!skyCanvas || !standsTurfCanvas) return null

  skyCanvas.width = pixelW
  skyCanvas.height = pixelH
  const skyCtx = skyCanvas.getContext('2d')
  if (!skyCtx) return null
  skyCtx.save()
  skyCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawBannerSky(skyCtx, w, h)
  skyCtx.restore()

  standsTurfCanvas.width = pixelW
  standsTurfCanvas.height = pixelH
  const standsCtx = standsTurfCanvas.getContext('2d')
  if (!standsCtx) return null
  standsCtx.save()
  standsCtx.setTransform(1, 0, 0, 1, 0, 0)
  standsCtx.clearRect(0, 0, pixelW, pixelH)
  standsCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawBannerStandsAndTurf(standsCtx, w, h)
  standsCtx.restore()

  const bokehSprites: BokehSprite[] = []
  for (const circle of BANNER_BOKEH_CIRCLES) {
    const sprite = buildBokehSprite(circle.r * (h / 300), circle.color, dpr)
    if (!sprite) return null
    bokehSprites.push(sprite)
  }

  return {
    key,
    skyCanvas,
    standsTurfCanvas,
    bokehSprites,
  }
}

export {OUTLINE_NAVY}

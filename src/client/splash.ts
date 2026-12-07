import {context, getWebViewMode, requestExpandedMode} from '@devvit/web/client'
import {MUTE_STORAGE_KEY, SoundEffects} from './game/audio.ts'
import {drawFourPointSparkle, OUTLINE_NAVY, traceStar} from './game/crests.ts'
import {drawBannerHorizontalDiveDog} from './game/dogs.ts'

const bannerShell = document.getElementById('banner-shell') as HTMLElement
const bannerCard = document.getElementById('banner-card') as HTMLButtonElement
const canvas = document.getElementById('banner-canvas') as HTMLCanvasElement
const muteBtn = document.getElementById('banner-mute-btn') as HTMLButtonElement
const closeBtn = document.getElementById(
  'banner-close-btn',
) as HTMLButtonElement
const minimizedEl = document.getElementById('banner-minimized') as HTMLElement
const reopenBtn = document.getElementById(
  'banner-reopen-btn',
) as HTMLButtonElement

const ctx = canvas.getContext('2d')
const audio = new SoundEffects()

const LOGO_WORD = 'PAWNALTY'
const BOKEH_CIRCLES = [
  {nx: 0.08, ny: 0.34, r: 22, color: 'rgba(255, 248, 225, 0.45)'},
  {nx: 0.21, ny: 0.62, r: 28, color: 'rgba(251, 191, 36, 0.32)'},
  {nx: 0.35, ny: 0.22, r: 18, color: 'rgba(254, 215, 170, 0.4)'},
  {nx: 0.49, ny: 0.66, r: 24, color: 'rgba(253, 186, 116, 0.34)'},
  {nx: 0.64, ny: 0.26, r: 26, color: 'rgba(255, 243, 205, 0.42)'},
  {nx: 0.79, ny: 0.65, r: 30, color: 'rgba(251, 146, 60, 0.28)'},
  {nx: 0.9, ny: 0.24, r: 22, color: 'rgba(255, 237, 213, 0.44)'},
]

type DiagonalStar = {
  kind: 'star5' | 'sparkle4' | 'dot'
  startX: number
  startY: number
  size: number
  color: string
  phase: number
  speed: number
  spin: number
}

// 28 seeded particles drifting diagonally from top-right down-left matching the reference splash video.
const DIAGONAL_STARS: readonly DiagonalStar[] = Array.from(
  {length: 28},
  (_, i) => {
    const colors = ['#ffffff', '#fffbe0', '#19b5a5', '#fff8db', '#ffe066']
    const kinds: readonly DiagonalStar['kind'][] = [
      'star5',
      'sparkle4',
      'dot',
      'star5',
      'dot',
      'sparkle4',
      'dot',
    ]
    const kind = kinds[i % kinds.length] ?? 'dot'
    const color =
      kind === 'dot'
        ? i % 2 === 0
          ? '#ffffff'
          : '#fef08a'
        : (colors[i % colors.length] ?? '#ffffff')
    return {
      kind,
      startX: 0.38 + ((i * 19) % 82) / 100,
      startY: -0.14 + ((i * 11) % 34) / 100,
      size:
        kind === 'dot'
          ? 1.8 + (i % 3) * 0.7
          : kind === 'star5'
            ? 5.2 + (i % 4) * 1.4
            : 5.8 + (i % 4) * 1.5,
      color,
      phase: i / 28,
      speed: 0.24 + (i % 5) * 0.032,
      spin: (i % 2 === 0 ? 1 : -1) * (1.2 + (i % 4) * 0.45),
    }
  },
)

const AMBIENT_SPARKLES = [
  {nx: 0.11, ny: 0.45, size: 6.5, color: '#19b5a5', phase: 0.3},
  {nx: 0.65, ny: 0.14, size: 7.5, color: '#ffffff', phase: 1.5},
  {nx: 0.87, ny: 0.72, size: 6.5, color: '#ffffff', phase: 3.1},
]

const startTime = performance.now()
let rafId: number | null = null
let resizeDebounceId: number | null = null
let hiddenStartedMs = 0
let totalHiddenMs = 0

function updateMuteIcon(): void {
  const muted = audio.isMuted()
  muteBtn.setAttribute('aria-pressed', String(muted))
  muteBtn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound')
  muteBtn.innerHTML = muted
    ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#452c00" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><title>Unmute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#452c00"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
    : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#452c00" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><title>Mute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#452c00"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
}

function setCloseIcon(): void {
  closeBtn.innerHTML = `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#452c00" stroke-width="2.8" stroke-linecap="round"><title>Close</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
}

function shouldUseExpandedMode(): boolean {
  try {
    if (getWebViewMode() === 'expanded') return false
  } catch {
    // Ignore when running outside Devvit host.
  }

  const clientName = context?.client?.name
  if (clientName === 'ANDROID' || clientName === 'IOS') {
    return true
  }

  // Detect phone/tablet touch devices while keeping laptops with touchscreens inline.
  const hasMatchMedia =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  const isTouchOnly =
    hasMatchMedia &&
    window.matchMedia('(pointer: coarse)').matches &&
    !window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches
  if (isTouchOnly && window.innerWidth < 900) {
    return true
  }

  return window.innerWidth < 360 || window.innerHeight < 380
}

function openMenu(ev: MouseEvent): void {
  if (shouldUseExpandedMode()) {
    // Stop inline banner loop before opening the expanded game view on mobile.
    audio.stopOpeningScreen()
    try {
      requestExpandedMode(ev, 'game')
      return
    } catch {
      // Fall back to inline navigation below.
    }
  }
  // If browser autoplay blocked the opening sound before clicking through on desktop,
  // hand it off cleanly so the first unlocked screen plays it.
  if (!audio.isMuted() && !audio.hasPlayedOpening()) {
    audio.setPendingOpeningFlag(true)
  }
  window.location.href = `game.html${window.location.hash}`
}

function init(): void {
  updateMuteIcon()
  setCloseIcon()

  void audio.playOpeningScreen(false, true).then(started => {
    if (started || audio.isMuted()) return
    const cleanup = () => {
      window.removeEventListener('pointerdown', playOnFirstGesture, true)
      window.removeEventListener('keydown', playOnFirstGesture, true)
    }
    const playOnFirstGesture = (ev: Event) => {
      if (muteBtn.contains(ev.target as Node | null)) return
      if (closeBtn.contains(ev.target as Node | null)) return
      cleanup()
      audio.unlock()
      void audio.playOpeningScreen(false, true)
    }
    window.addEventListener('pointerdown', playOnFirstGesture, true)
    window.addEventListener('keydown', playOnFirstGesture, true)
  })

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (hiddenStartedMs === 0) hiddenStartedMs = performance.now()
      audio.stopOpeningScreen()
      stopRenderLoop()
      return
    }
    if (hiddenStartedMs > 0) {
      totalHiddenMs += performance.now() - hiddenStartedMs
      hiddenStartedMs = 0
    }
    if (!bannerShell.classList.contains('hidden')) {
      audio.syncMutedFromStorage()
      updateMuteIcon()
      startRenderLoop()
      if (!audio.isMuted()) {
        void audio.playOpeningScreen(false, true)
      }
    }
  })

  window.addEventListener('storage', ev => {
    if (ev.key !== MUTE_STORAGE_KEY) return
    audio.syncMutedFromStorage()
    updateMuteIcon()
  })

  muteBtn.addEventListener('click', ev => {
    ev.stopPropagation()
    const nextMuted = !audio.isMuted()
    audio.setMuted(nextMuted)
    updateMuteIcon()
    if (!nextMuted) {
      audio.unlock()
      void audio.playOpeningScreen(true, true)
    }
  })

  closeBtn.addEventListener('click', ev => {
    ev.stopPropagation()
    audio.stopOpeningScreen()
    bannerShell.classList.add('hidden')
    minimizedEl.classList.remove('hidden')
  })

  reopenBtn.addEventListener('click', ev => {
    openMenu(ev)
  })

  bannerCard.addEventListener('click', ev => {
    openMenu(ev)
  })

  window.addEventListener('resize', () => {
    if (resizeDebounceId !== null) {
      window.clearTimeout(resizeDebounceId)
    }
    resizeDebounceId = window.setTimeout(() => {
      resizeDebounceId = null
      resizeCanvas()
    }, 80)
  })
  resizeCanvas()
  startRenderLoop()
}

function resizeCanvas(): void {
  const rect = bannerShell.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetW = Math.round(rect.width * dpr)
  const targetH = Math.round(rect.height * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
  }
}

function startRenderLoop(): void {
  if (rafId !== null || document.hidden) return
  const render = (now: number) => {
    drawBanner((now - startTime - totalHiddenMs) / 1000)
    rafId = requestAnimationFrame(render)
  }
  rafId = requestAnimationFrame(render)
}

function stopRenderLoop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

function drawBanner(elapsedSec: number): void {
  if (!ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = canvas.width / dpr
  const h = canvas.height / dpr
  if (w <= 0 || h <= 0) return

  ctx.save()
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  // 1. Vertical mint-to-warm-yellow gradient background.
  const bg = ctx.createLinearGradient(0, 0, 0, h)
  bg.addColorStop(0, '#96f0b9')
  bg.addColorStop(0.58, '#c8ea83')
  bg.addColorStop(1, '#ffe36e')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  // 2. Blurred bokeh crowd (cream, tan, orange) & warm lower stadium stands band.
  ctx.save()
  ctx.filter = 'blur(7px)'
  for (const b of BOKEH_CIRCLES) {
    const floatY = Math.sin(elapsedSec * 1.4 + b.nx * 9) * 3.5
    ctx.fillStyle = b.color
    ctx.beginPath()
    ctx.arc(b.nx * w, b.ny * h + floatY, b.r * (h / 300), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  // Stadium stands curve & flat pitch band at bottom (matching reference #2).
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

  // Subtle orange left-corner stand wedge (reference #2).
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

  // 3. Soft diagonal golden light rays gliding top-right -> bottom-left behind the diving keeper.
  ctx.save()
  const rayPhase = (elapsedSec * 0.28) % 1
  for (let i = 0; i < 4; i++) {
    const p = (rayPhase + i * 0.25) % 1
    const topX = (1.06 - p * 0.72) * w
    const topY = (-0.08 + p * 0.55) * h
    const botX = topX - h * 0.52
    const botY = topY + h * 0.62
    const rayAlpha = Math.sin(p * Math.PI) * 0.56
    const grad = ctx.createLinearGradient(topX, topY, botX, botY)
    grad.addColorStop(0, 'rgba(255, 248, 184, 0)')
    grad.addColorStop(0.5, `rgba(255, 248, 184, ${rayAlpha})`)
    grad.addColorStop(1, 'rgba(255, 248, 184, 0)')
    ctx.strokeStyle = grad
    ctx.lineWidth = i % 2 === 0 ? 5.5 : 3
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(topX, topY)
    ctx.lineTo(botX, botY)
    ctx.stroke()
  }
  ctx.restore()

  // 4. Diagonal shooting & twinkling stars drifting top-right -> bottom-left across sky & turf.
  const unitScale = h / 280
  for (const st of DIAGONAL_STARS) {
    const p = (st.phase + elapsedSec * st.speed) % 1
    const fadeIn = Math.min(1, p / 0.14)
    const fadeOut = Math.min(1, (1 - p) / 0.2)
    const twinkle = 0.68 + 0.32 * Math.sin(elapsedSec * 7.5 + st.phase * 18)
    const alpha = fadeIn * fadeOut * twinkle
    if (alpha <= 0.03) continue

    const sx = (st.startX - p * 0.66) * w
    const sy = (st.startY + p * 1.12) * h
    const sz = st.size * unitScale

    ctx.save()
    ctx.globalAlpha = alpha
    if (st.kind === 'dot') {
      ctx.fillStyle = st.color
      ctx.beginPath()
      ctx.arc(sx, sy, sz, 0, Math.PI * 2)
      ctx.fill()
    } else if (st.kind === 'star5') {
      ctx.translate(sx, sy)
      ctx.rotate(st.phase * 6 + elapsedSec * st.spin)
      ctx.fillStyle = st.color
      traceStar(ctx, 0, 0, 5, sz, sz * 0.45)
      ctx.fill()
    } else {
      drawFourPointSparkle(
        ctx,
        sx,
        sy,
        sz * (0.8 + 0.25 * Math.sin(elapsedSec * 6 + st.phase * 12)),
        st.color,
      )
    }
    ctx.restore()
  }

  for (const sp of AMBIENT_SPARKLES) {
    const pulse = 0.45 + 0.55 * Math.sin(elapsedSec * 4.2 + sp.phase)
    drawFourPointSparkle(
      ctx,
      sp.nx * w,
      sp.ny * h,
      sp.size * pulse * unitScale,
      sp.color,
    )
  }

  // 5. Gold trophy on yellow disc on the right.
  const trophyScale = Math.max(0.75, Math.min(w / 460, h / 260))
  drawBannerTrophy(ctx, w * 0.78, h * 0.45, trophyScale, elapsedSec)

  // 6. Stretched horizontal dive dog keeper reaching across toward the trophy!
  const diveBob = Math.sin(elapsedSec * 3.1) * 4
  const keeperScale = Math.max(0.72, Math.min(w / 440, h / 250))
  drawBannerHorizontalDiveDog(
    ctx,
    w * 0.44,
    h * 0.67 + diveBob,
    keeperScale,
    elapsedSec,
  )

  // 7. Tilted "Pawnalty" logo with green script word, teal 5-point star & popping white caps.
  drawBannerLogo(ctx, w, h, elapsedSec)

  ctx.restore()
}

function drawBannerTrophy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  elapsedSec: number,
): void {
  const pulse = 1 + Math.sin(elapsedSec * 3) * 0.03
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale * pulse, scale * pulse)

  // Soft yellow disc behind trophy.
  ctx.fillStyle = '#f6ea7a'
  ctx.beginPath()
  ctx.arc(0, 0, 38, 0, Math.PI * 2)
  ctx.fill()

  // Trophy handles.
  ctx.strokeStyle = '#d97706'
  ctx.lineWidth = 3.2
  ctx.beginPath()
  ctx.arc(-14, -6, 8, Math.PI * 0.5, Math.PI * 1.5)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(14, -6, 8, -Math.PI * 0.5, Math.PI * 0.5)
  ctx.stroke()

  // Cup bowl.
  ctx.fillStyle = '#f59e0b'
  ctx.beginPath()
  ctx.moveTo(-14, -17)
  ctx.lineTo(14, -17)
  ctx.quadraticCurveTo(13, 6, 0, 9)
  ctx.quadraticCurveTo(-13, 6, -14, -17)
  ctx.closePath()
  ctx.fill()

  // Stem & base.
  ctx.fillRect(-4, 8, 8, 10)
  ctx.fillStyle = '#b45309'
  ctx.beginPath()
  ctx.roundRect(-12, 17, 24, 6, 2)
  ctx.fill()

  // Tiny cheerful trophy face matching doodle reference!
  ctx.fillStyle = OUTLINE_NAVY
  ctx.beginPath()
  ctx.arc(-4.5, -8, 1.8, 0, Math.PI * 2)
  ctx.arc(4.5, -8, 1.8, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.arc(0, -4, 3, 0.1, Math.PI - 0.1)
  ctx.stroke()

  ctx.restore()
}

function drawBannerLogo(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  elapsedSec: number,
): void {
  const fontSize = Math.round(Math.max(24, Math.min(w * 0.082, h * 0.155, 42)))

  ctx.save()
  ctx.translate(w * 0.34, h * 0.25)
  ctx.rotate(-0.14)

  // Small green script word above-left + teal 5-point star beside it.
  ctx.save()
  ctx.font = `700 italic ${Math.round(fontSize * 0.56)}px "Fredoka", "Nunito", ui-rounded, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.fillStyle = '#209f74'
  ctx.fillText('reddit', -fontSize * 0.64, -fontSize * 0.36)

  ctx.fillStyle = '#19b5a5'
  traceStar(
    ctx,
    fontSize * 0.55,
    -fontSize * 0.7,
    5,
    fontSize * 0.36,
    fontSize * 0.17,
  )
  ctx.fill()
  ctx.restore()

  // Chunky white rounded-caps word ("PAWNALTY"), letters popping in one by one!
  ctx.font = `800 ${fontSize}px "Fredoka", "Nunito", ui-rounded, sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  const totalW = ctx.measureText(LOGO_WORD).width
  let cursorX = -totalW / 2
  const letterDelay = 0.045

  for (let i = 0; i < LOGO_WORD.length; i++) {
    const ch = LOGO_WORD[i] ?? ''
    const charW = ctx.measureText(ch).width
    const localT = Math.max(0, (elapsedSec - i * letterDelay) / 0.28)
    const scale = localT >= 1 ? 1 : easeOutBack(localT)

    if (scale > 0.01) {
      const charCx = cursorX + charW / 2
      ctx.save()
      ctx.translate(charCx, fontSize * 0.26)
      ctx.scale(scale, scale)
      ctx.fillStyle = 'rgba(26, 42, 107, 0.14)'
      ctx.fillText(ch, -charW / 2, 3)
      ctx.fillStyle = '#ffffff'
      ctx.fillText(ch, -charW / 2, 0)
      ctx.restore()
    }
    cursorX += charW
  }

  ctx.restore()
}

function easeOutBack(t: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2
}

window.addEventListener('beforeunload', () => {
  audio.stopOpeningScreen()
  if (rafId !== null) cancelAnimationFrame(rafId)
})

init()

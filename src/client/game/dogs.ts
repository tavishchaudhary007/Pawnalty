import type {DogBreed} from '../../shared/api.ts'
import type {BallSkin, KeeperCostume} from '../../shared/ruleset.ts'
import {OUTLINE_NAVY} from './crests.ts'

export type BreedTraits = {
  swaySpeed: number
  diveReach: number
  furMain: string
  furShade: string
  muzzle: string
  hasCap: boolean
}

export const BREED_TRAITS: Record<DogBreed, BreedTraits> = {
  hound: {
    swaySpeed: 1.0,
    diveReach: 1.0,
    furMain: '#7db1f7',
    furShade: '#2677f0',
    muzzle: '#a6ccfb',
    hasCap: false,
  },
  bulldog: {
    swaySpeed: 0.88,
    diveReach: 0.94,
    furMain: '#d69c6c',
    furShade: '#b47849',
    muzzle: '#f9efe1',
    hasCap: true,
  },
  dachshund: {
    swaySpeed: 1.08,
    diveReach: 0.97,
    furMain: '#8f4d32',
    furShade: '#69341e',
    muzzle: '#e8ae5e',
    hasCap: false,
  },
  husky: {
    swaySpeed: 1.12,
    diveReach: 1.05,
    furMain: '#6a7a92',
    furShade: '#4a5970',
    muzzle: '#ffffff',
    hasCap: false,
  },
  pug: {
    swaySpeed: 1.04,
    diveReach: 0.93,
    furMain: '#e5c188',
    furShade: '#c69d62',
    muzzle: '#36415c',
    hasCap: true,
  },
  corgi: {
    swaySpeed: 1.16,
    diveReach: 1.01,
    furMain: '#f59a38',
    furShade: '#d3761c',
    muzzle: '#ffffff',
    hasCap: false,
  },
}

/** Escalating emotional state of the keeper based on goals conceded. */
export type KeeperMood =
  | 'ready'
  | 'shocked' // goals 1-3: open O mouth + pink tongue, brows up
  | 'gritted' // goals 4-5: barred white teeth + blue sweat drop & dashes
  | 'angry' // goals 6-7: flushed shout + pink tongue + angled brows
  | 'frown' // goals 8-9: wavy downturned frown + sweat drop & dashes
  | 'crying' // goals 10-24: tilted brows, welling eyes, streaming tears, slump
  | 'wailing' // goals 25+: > < wedge eyes, wide open wail, fountaining tears

export type KeeperPose =
  | 'idle'
  | 'diving'
  | 'block'
  | 'taunt'
  | 'ending_strut'
  | 'ending_smug'
  | 'ending_tears'

export type DogDrawOptions = {
  breed: DogBreed
  kitColor: string
  pose: KeeperPose
  mood: KeeperMood
  lean: number
  squashX: number
  squashY: number
  timeSec: number
  tauntElapsed?: number
  diveDir: number
  showBall?: boolean
  fadeProgress?: number
  goalReact?: number
  tintIndigo?: boolean
  costume?: KeeperCostume
}

/** Returns the escalating keeper mood for `goalsScored` in the current run. */
export function getMoodForGoals(goalsScored: number): KeeperMood {
  if (goalsScored >= 25) return 'wailing'
  if (goalsScored >= 10) return 'crying'
  if (goalsScored >= 8) return 'frown'
  if (goalsScored >= 6) return 'angry'
  if (goalsScored >= 4) return 'gritted'
  if (goalsScored >= 1) return 'shocked'
  return 'ready'
}

/**
 * Draws the reference flat 2D soccer ball: solid `#1a2a6b` navy sphere with
 * 6 crisp white petals around a `#1a2a6b` center pentagon.
 */
export function drawFlatSoccerBall(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rotAngle: number,
  squashX = 1,
  squashY = 1,
  petalColor = '#ffffff',
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(squashX, squashY)

  ctx.fillStyle = OUTLINE_NAVY
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.arc(0, 0, radius * 0.94, 0, Math.PI * 2)
  ctx.clip()

  ctx.rotate(rotAngle)

  ctx.fillStyle = petalColor
  ctx.beginPath()
  ctx.arc(0, 0, radius * 0.89, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = OUTLINE_NAVY
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6 - Math.PI / 2
    ctx.save()
    ctx.rotate(a)
    ctx.beginPath()
    ctx.moveTo(-radius * 0.21, -radius * 0.63)
    ctx.lineTo(radius * 0.21, -radius * 0.63)
    ctx.lineTo(radius * 0.32, -radius * 0.96)
    ctx.lineTo(-radius * 0.32, -radius * 0.96)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  ctx.fillStyle = OUTLINE_NAVY
  tracePolygon(ctx, 0, 0, 5, radius * 0.35, -Math.PI / 2)
  ctx.fill()

  ctx.restore()

  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = Math.max(2, radius * 0.09)
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.stroke()

  ctx.restore()
}

/**
 * Draws a code-rendered ball matching the selected `BallSkin` while keeping
 * `'classic'` delegated untouched to `drawFlatSoccerBall`.
 */
export function drawBallWithSkin(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rotAngle: number,
  squashX = 1,
  squashY = 1,
  skin: BallSkin = 'classic',
  isGoldenBonus = false,
): void {
  if (skin === 'classic') {
    drawFlatSoccerBall(
      ctx,
      cx,
      cy,
      radius,
      rotAngle,
      squashX,
      squashY,
      isGoldenBonus ? '#fbbf24' : '#ffffff',
    )
    return
  }
  if (skin === 'golden') {
    drawFlatSoccerBall(
      ctx,
      cx,
      cy,
      radius,
      rotAngle,
      squashX,
      squashY,
      '#fbbf24',
    )
    return
  }

  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(squashX, squashY)

  if (skin === 'snowball') {
    ctx.fillStyle = '#e0f2fe'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(2, radius * 0.11)
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    ctx.save()
    ctx.rotate(rotAngle * 0.5)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(-radius * 0.28, -radius * 0.25, radius * 0.34, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#7dd3fc'
    ctx.beginPath()
    ctx.arc(radius * 0.32, radius * 0.22, radius * 0.17, 0, Math.PI * 2)
    ctx.arc(-radius * 0.14, radius * 0.42, radius * 0.12, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    ctx.restore()
    return
  }

  if (skin === 'beach') {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.fill()

    ctx.save()
    ctx.beginPath()
    ctx.arc(0, 0, radius * 0.94, 0, Math.PI * 2)
    ctx.clip()
    ctx.rotate(rotAngle)
    const sliceColors = [
      '#ef4444',
      '#ffffff',
      '#fde047',
      '#ffffff',
      '#38bdf8',
      '#4ade80',
    ]
    for (let i = 0; i < 6; i++) {
      const a0 = (i * Math.PI * 2) / 6
      const a1 = ((i + 1) * Math.PI * 2) / 6
      ctx.fillStyle = sliceColors[i] ?? '#ffffff'
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.arc(0, 0, radius, a0, a1)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = Math.max(1.4, radius * 0.06)
      ctx.stroke()
    }
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(1.6, radius * 0.08)
    ctx.beginPath()
    ctx.arc(0, 0, radius * 0.26, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()

    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = Math.max(2, radius * 0.1)
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
    return
  }

  // 'striped': bold racing stripe soccer ball with thick navy outline.
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.arc(0, 0, radius * 0.94, 0, Math.PI * 2)
  ctx.clip()
  ctx.rotate(rotAngle)
  ctx.fillStyle = '#ef4444'
  ctx.fillRect(-radius, -radius * 0.28, radius * 2, radius * 0.56)
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = Math.max(1.8, radius * 0.08)
  ctx.beginPath()
  ctx.moveTo(-radius, -radius * 0.28)
  ctx.lineTo(radius, -radius * 0.28)
  ctx.moveTo(-radius, radius * 0.28)
  ctx.lineTo(radius, radius * 0.28)
  ctx.stroke()
  ctx.fillStyle = OUTLINE_NAVY
  ctx.beginPath()
  ctx.arc(0, 0, radius * 0.24, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = Math.max(2, radius * 0.1)
  ctx.beginPath()
  ctx.arc(0, 0, radius, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()
}

/** Draws a chunky cartoon defender wall cutout in Pawnalty's thick-navy outline style. */
export function drawDefenderDummy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  groundY: number,
  scale: number,
  timeSec: number,
  jerseyNum = 2,
): void {
  ctx.save()
  ctx.translate(cx, groundY)
  ctx.scale(scale, scale)
  const lw = 2.6
  const sway = Math.sin(timeSec * 3.5 + jerseyNum) * 0.03
  ctx.rotate(sway)

  ctx.fillStyle = 'rgba(26, 42, 107, 0.22)'
  ctx.beginPath()
  ctx.ellipse(0, 0, 20, 5.5, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#1e338c'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-12, -22, 9, 20, 4)
  ctx.roundRect(3, -22, 9, 20, 4)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ef4444'
  ctx.beginPath()
  ctx.roundRect(-17, -56, 34, 36, 9)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.font = '800 13px "Fredoka", "Nunito", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(`${jerseyNum}`, 0, -37)

  ctx.fillStyle = '#fde047'
  ctx.beginPath()
  ctx.roundRect(-13, -30, 26, 9, 4)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#e5c188'
  ctx.beginPath()
  ctx.arc(0, -68, 13, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = OUTLINE_NAVY
  ctx.beginPath()
  ctx.arc(-4.5, -67, 2.1, 0, Math.PI * 2)
  ctx.arc(4.5, -67, 2.1, 0, Math.PI * 2)
  ctx.fill()
  ctx.lineWidth = 2.1
  ctx.beginPath()
  ctx.moveTo(-8, -72)
  ctx.lineTo(-2, -70)
  ctx.moveTo(8, -72)
  ctx.lineTo(2, -70)
  ctx.stroke()

  ctx.restore()
}

/** Draws a chunky bright-orange training cone with thick navy outline. */
export function drawTrainingCone(
  ctx: CanvasRenderingContext2D,
  cx: number,
  groundY: number,
  scale: number,
): void {
  ctx.save()
  ctx.translate(cx, groundY)
  ctx.scale(scale, scale)
  const lw = 2.5

  ctx.fillStyle = 'rgba(26, 42, 107, 0.2)'
  ctx.beginPath()
  ctx.ellipse(0, 0, 18, 5, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#fb923c'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-16, -6, 32, 7, 3)
  ctx.fill()
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(-12, -5)
  ctx.lineTo(-3.5, -34)
  ctx.lineTo(3.5, -34)
  ctx.lineTo(12, -5)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(-8.5, -16)
  ctx.lineTo(-6, -24)
  ctx.lineTo(6, -24)
  ctx.lineTo(8.5, -16)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  ctx.restore()
}

/**
 * Draws the full dog goalkeeper centered at `(cx, groundY)` matching the chunky
 * reference proportions, thick `#1a2a6b` navy outlines, and striped kit.
 */
export function drawDogKeeper(
  ctx: CanvasRenderingContext2D,
  cx: number,
  groundY: number,
  scale: number,
  opts: DogDrawOptions,
): void {
  const traits = BREED_TRAITS[opts.breed]
  const goalReact = opts.goalReact ?? 0
  const isReacting = opts.pose === 'idle' && goalReact > 0
  const isGoalBurst = isReacting
  const isReadyCrouch = opts.pose === 'idle' && !isGoalBurst

  const baseKit = opts.tintIndigo
    ? '#4868c7'
    : isGoalBurst
      ? '#f44b2b'
      : opts.kitColor
  const sockStripeColor = isGoalBurst ? '#c83118' : baseKit
  const gloveFill = opts.tintIndigo
    ? '#5b7de0'
    : isGoalBurst
      ? '#f44b2b'
      : baseKit.toLowerCase() === '#f4402c'
        ? '#ffc83d'
        : '#f4402c'
  const lw = 2.8

  // Multi-beat entrance phase for ending_smug (v5) & ending_strut (v2_2):
  // [0..0.18] anticipation crouch -> [0.18..0.38] arms fling up hop -> [0.38..1] landed pose.
  const fade = Math.max(0, Math.min(1, opts.fadeProgress ?? 1))
  let posePhase: 'crouch' | 'hop' | 'landed' = 'landed'
  let endSquashX = opts.squashX
  let endSquashY = opts.squashY
  let endDropY = 0
  if (opts.pose === 'ending_smug' || opts.pose === 'ending_strut') {
    if (fade < 0.18) {
      posePhase = 'crouch'
      endSquashX = 1.15
      endSquashY = 0.85
      endDropY = 4
    } else if (fade < 0.38) {
      posePhase = 'hop'
      const h = Math.sin(((fade - 0.18) / 0.2) * Math.PI)
      endSquashX = 0.92
      endSquashY = 1.1
      endDropY = -12 * h
    }
  }

  ctx.save()
  ctx.translate(cx, groundY)
  ctx.scale(scale, scale)

  // Light oval shadow under feet.
  ctx.fillStyle = opts.tintIndigo
    ? 'rgba(18, 30, 88, 0.35)'
    : 'rgba(26, 42, 107, 0.2)'
  ctx.beginPath()
  ctx.ellipse(0, 0, 30 * endSquashX, 7.5, 0, 0, Math.PI * 2)
  ctx.fill()

  const tauntWiggle =
    opts.pose === 'taunt' && (opts.tauntElapsed ?? 0) >= 0.45
      ? Math.sin(opts.timeSec * 22) * 0.14
      : 0

  const sobBob =
    opts.pose === 'ending_tears' ? Math.sin(opts.timeSec * 6.5) * 0.9 : 0
  const goalDipY = isGoalBurst
    ? Math.sin(Math.min(1, goalReact) * Math.PI) * 2.5
    : 0

  ctx.translate(0, -34 + endDropY + sobBob * 0.35 + goalDipY)
  ctx.rotate(opts.lean + tauntWiggle)
  ctx.scale(endSquashX, endSquashY)

  if (opts.costume === 'cape') {
    const wave = Math.sin(opts.timeSec * 8.5) * 4
    ctx.save()
    ctx.fillStyle = opts.tintIndigo ? '#4338ca' : '#e11d48'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.moveTo(-14, -18)
    ctx.quadraticCurveTo(-28 + wave, 8, -22 + wave, 24)
    ctx.quadraticCurveTo(0, 29, 22 - wave * 0.5, 24)
    ctx.quadraticCurveTo(28 - wave * 0.5, 8, 14, -18)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // Wagging tail behind body (hidden when sitting/kneeling in crying tears).
  if (opts.pose !== 'ending_tears') {
    const tailWag = Math.sin(opts.timeSec * 12) * 0.35
    ctx.save()
    ctx.translate(opts.diveDir >= 0 ? -15 : 15, 6)
    ctx.rotate((opts.diveDir >= 0 ? -0.9 : 0.9) + tailWag)
    ctx.fillStyle = opts.tintIndigo
      ? '#5678db'
      : isGoalBurst
        ? '#f44b2b'
        : traits.furMain
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.ellipse(0, -8, 4.5, 11, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // Legs, striped socks, and boots (wide athletic goalie crouch when idle/reacting).
  const isBlock = opts.pose === 'block'
  const isTears = opts.pose === 'ending_tears'
  const isStrutLanded = opts.pose === 'ending_strut' && posePhase === 'landed'
  const isSmugLanded = opts.pose === 'ending_smug' && posePhase === 'landed'

  const legSpread = isBlock
    ? 23
    : isReadyCrouch || isGoalBurst
      ? 15.5
      : isTears
        ? 15
        : isStrutLanded
          ? 9
          : isSmugLanded
            ? 7.5
            : 12
  const legLift = isBlock
    ? -6
    : isTears
      ? 2
      : isReadyCrouch || isGoalBurst
        ? -2
        : 0
  const walkStride = isStrutLanded ? Math.sin(opts.timeSec * 7.5) : 0
  const idleStep =
    isReadyCrouch || isGoalBurst ? Math.sin(opts.timeSec * 11) : 0

  for (const side of [-1, 1] as const) {
    const lx =
      side * legSpread +
      (isStrutLanded
        ? side * walkStride * 5
        : isSmugLanded && side === 1
          ? -2
          : 0)
    const stepLift = isStrutLanded
      ? Math.max(0, -side * walkStride * 4)
      : isReadyCrouch || isGoalBurst
        ? Math.max(0, side * idleStep * 2.4)
        : 0
    ctx.fillStyle = opts.tintIndigo
      ? '#8ea8ee'
      : isGoalBurst
        ? '#f44b2b'
        : '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.save()
    ctx.translate(lx, 10 + legLift - stepLift)
    ctx.rotate(isReadyCrouch || isGoalBurst ? -side * 0.14 : 0)
    ctx.beginPath()
    ctx.roundRect(-6, 0, 12, isTears ? 14 : 17, 4)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = sockStripeColor
    ctx.fillRect(-4.5, 4, 9, 4)
    ctx.fillRect(-4.5, 10, 9, 3.5)

    ctx.fillStyle = opts.tintIndigo
      ? '#839ee6'
      : isGoalBurst
        ? '#f44b2b'
        : '#eef2ff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.ellipse(
      isBlock ? side * 4.5 : isSmugLanded ? 3.5 : side * 3.2,
      isTears ? 15 : 18,
      9.8,
      5.5,
      isBlock ? side * 0.2 : isReadyCrouch || isGoalBurst ? side * 0.16 : 0,
      0,
      Math.PI * 2,
    )
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // Shorts.
  ctx.fillStyle = opts.tintIndigo
    ? '#8ea8ee'
    : isGoalBurst
      ? '#d8381c'
      : '#ffffff'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(
    -18,
    4 + (isTears ? 4 : isReadyCrouch || isGoalBurst ? 1 : 0),
    36,
    13,
    5,
  )
  ctx.fill()
  ctx.stroke()

  // Chunky jersey torso (low kneel on tears, sunk on block, athletic ready crouch on idle/goal burst).
  const slumpY =
    (opts.mood === 'crying' && opts.pose === 'idle') || isTears
      ? 9
      : isBlock
        ? 9
        : isReadyCrouch
          ? 3
          : isGoalBurst
            ? 4.5
            : 0

  ctx.fillStyle = baseKit
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-17, -18 + slumpY, 34, 26, 9)
  ctx.fill()
  ctx.stroke()

  // Collar stripe.
  ctx.fillStyle = opts.tintIndigo
    ? '#98b2f3'
    : isGoalBurst
      ? '#c83118'
      : '#ffffff'
  ctx.fillRect(-6, -17 + slumpY, 12, 3.5)

  drawKeeperArms(
    ctx,
    opts,
    slumpY,
    baseKit,
    gloveFill,
    posePhase,
    isGoalBurst,
    lw,
  )

  if (opts.showBall && isBlock) {
    drawFlatSoccerBall(ctx, 0, 2, 15.5, opts.timeSec * 1.5)
  } else if (opts.showBall && isStrutLanded) {
    // Golden-striped victory match ball tucked under left arm (Reference Video #2!).
    drawFlatSoccerBall(ctx, 18, 2, 13.5, 0.4, 1, 1, '#fbbf24')
  }

  const headY = isBlock
    ? -13
    : -37 +
      slumpY +
      (opts.pose === 'taunt' ? Math.sin(opts.timeSec * 16) * 2.5 : 0) +
      sobBob * 0.8

  if (opts.costume === 'scarf') {
    const tailFlutter = Math.sin(opts.timeSec * 9) * 3
    ctx.save()
    ctx.fillStyle = '#f97316'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.roundRect(-18, headY + 14, 10, 20 + tailFlutter * 0.3, 4)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#fde047'
    ctx.fillRect(-16, headY + 26, 6, 4)
    ctx.fillStyle = '#f97316'
    ctx.beginPath()
    ctx.roundRect(-19, headY + 12, 38, 10, 5)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  drawDogHead(
    ctx,
    0,
    headY,
    opts.breed,
    baseKit,
    opts.mood,
    opts.pose,
    opts.timeSec,
    opts.tauntElapsed ?? 0,
    posePhase,
    isReacting,
    isGoalBurst,
    Boolean(opts.tintIndigo),
    lw,
    opts.costume,
  )

  ctx.restore()
}

function drawKeeperArms(
  ctx: CanvasRenderingContext2D,
  opts: DogDrawOptions,
  slumpY: number,
  baseKit: string,
  gloveFill: string,
  posePhase: 'crouch' | 'hop' | 'landed',
  isGoalBurst: boolean,
  lw: number,
): void {
  const {pose, mood, timeSec} = opts

  if (pose === 'ending_smug' && posePhase === 'landed') {
    // Side-on leaning stance with arms folded tightly across chest (Video #5)!
    ctx.fillStyle = baseKit
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.roundRect(-18, -11, 38, 12, 6)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = opts.tintIndigo ? '#98b2f3' : '#ffffff'
    ctx.fillRect(-11, -9, 4, 8)
    ctx.fillRect(10, -9, 4, 8)
    ctx.fillStyle = gloveFill
    ctx.beginPath()
    ctx.arc(-14, -5, 7, 0, Math.PI * 2)
    ctx.arc(17, -5, 7, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    return
  }

  let leftArmAngle = -0.35
  let rightArmAngle = 0.35
  let armLength = 24

  if (pose === 'ending_smug' || pose === 'ending_strut') {
    if (posePhase === 'crouch') {
      leftArmAngle = 0.7
      rightArmAngle = -0.7
      armLength = 21
    } else if (posePhase === 'hop') {
      // Arms flung high overhead on entrance hop (Videos #2 & #5!).
      leftArmAngle = -2.4
      rightArmAngle = 2.4
      armLength = 27
    } else if (pose === 'ending_strut') {
      leftArmAngle = 0.65 + Math.sin(timeSec * 7.5) * 0.35
      rightArmAngle = 0.45
      armLength = 23
    }
  } else if (isGoalBurst) {
    // Firm clenched-fist goalie arms swinging smoothly with the patrol stride.
    const pump = Math.sin(timeSec * 10) * 0.08
    leftArmAngle = -0.2 + pump
    rightArmAngle = 0.2 - pump
    armLength = 22
  } else if (pose === 'idle') {
    const wave = Math.sin(timeSec * 8) * 0.11
    if (mood === 'wailing') {
      leftArmAngle = 0.45 + Math.sin(timeSec * 7) * 0.1
      rightArmAngle = -0.45 - Math.sin(timeSec * 7) * 0.1
    } else if (mood === 'crying') {
      leftArmAngle = -0.85
      rightArmAngle = 0.85
    } else {
      // Ready moving goalie stance: wide outstretched arms with forward catch palms.
      leftArmAngle = -0.16 + wave
      rightArmAngle = 0.16 - wave
      armLength = 22
    }
  } else if (pose === 'diving') {
    leftArmAngle = -1.25
    rightArmAngle = -0.85
    armLength = 28
  } else if (pose === 'block') {
    leftArmAngle = 0.95
    rightArmAngle = -0.95
    armLength = 15
  } else if (pose === 'taunt') {
    const bounce = Math.sin(timeSec * 18) * 0.16
    leftArmAngle = -2.65 + bounce
    rightArmAngle = 2.65 - bounce
    armLength = 27
  } else if (pose === 'ending_tears') {
    // Short helpless outstretched trembling arms while sobbing on knees.
    const tremble = Math.sin(timeSec * 7.5) * 0.08
    leftArmAngle = -1.75 + tremble
    rightArmAngle = 1.75 - tremble
    armLength = 21
  }

  for (const side of [-1, 1] as const) {
    const angle = side === -1 ? leftArmAngle : rightArmAngle
    const sx = side * 15
    const sy = -12 + slumpY

    ctx.save()
    ctx.translate(sx, sy)
    ctx.rotate(angle)

    ctx.fillStyle = baseKit
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.roundRect(side === -1 ? -armLength : 0, -5.5, armLength, 11, 5)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = opts.tintIndigo
      ? '#98b2f3'
      : isGoalBurst
        ? '#c83118'
        : '#ffffff'
    ctx.fillRect(side === -1 ? -armLength * 0.68 : armLength * 0.38, -3.5, 5, 7)

    const gx = side === -1 ? -armLength - 4 : armLength + 4
    ctx.save()
    ctx.translate(gx, 0)
    if (pose === 'idle' && !isGoalBurst) {
      ctx.rotate(-side * 0.55)
    }

    ctx.fillStyle = gloveFill
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    if (isGoalBurst) {
      // Clenched angry shaking fist on goal conceded.
      ctx.beginPath()
      ctx.arc(0, 0, 8.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.beginPath()
      ctx.ellipse(-side * 3.8, -3.2, 4.2, 3.2, side * 0.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(side * 1.2, -4.5)
      ctx.lineTo(side * 4.2, -2)
      ctx.moveTo(side * 1.4, 0)
      ctx.lineTo(side * 4.6, 1.5)
      ctx.moveTo(side * 1.2, 4.2)
      ctx.lineTo(side * 4, 5)
      ctx.stroke()
    } else {
      // Wide open forward-facing goalie mitt with upright thumb & finger creases.
      ctx.beginPath()
      ctx.ellipse(0, 0, 10.2, 8.6, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(-side * 3.4, -7.2, 4.1, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(side * 2, -4.2)
      ctx.lineTo(side * 7.2, -4.2)
      ctx.moveTo(side * 2, 0)
      ctx.lineTo(side * 7.8, 0)
      ctx.moveTo(side * 2, 4.2)
      ctx.lineTo(side * 7.2, 4.2)
      ctx.stroke()
    }
    ctx.restore()

    ctx.restore()
  }
}

function drawDogHead(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  breed: DogBreed,
  kitColor: string,
  mood: KeeperMood,
  pose: KeeperPose,
  timeSec: number,
  tauntElapsed: number,
  posePhase: 'crouch' | 'hop' | 'landed',
  isReacting: boolean,
  isAngryBurst: boolean,
  tintIndigo: boolean,
  lw: number,
  costume?: KeeperCostume,
): void {
  const traits = BREED_TRAITS[breed]
  const earBounce = pose === 'idle' ? Math.sin(timeSec * 8) * 0.12 : 0
  const headFur = tintIndigo
    ? '#5b7de0'
    : isAngryBurst
      ? '#ff5c3d'
      : traits.furMain
  const earFur = tintIndigo
    ? '#4261c4'
    : isAngryBurst
      ? '#df3b1e'
      : traits.furShade

  ctx.save()
  ctx.translate(cx, cy)
  if (pose === 'ending_tears') {
    ctx.rotate(-0.08)
  }

  drawBreedEars(ctx, breed, traits, earFur, earBounce, pose === 'block', lw)

  // Head shape (rounded-square dog snout matching References #3, #4, #5!).
  ctx.fillStyle = headFur
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-21, -22, 42, 43, 18)
  ctx.fill()
  ctx.stroke()

  if (breed === 'husky' || breed === 'corgi') {
    ctx.fillStyle = tintIndigo
      ? '#98b2f3'
      : isAngryBurst
        ? '#ff8e75'
        : '#ffffff'
    ctx.beginPath()
    ctx.ellipse(0, 6, 15, 11, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.ellipse(0, -6, 4.5, 8, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  if (traits.hasCap) {
    ctx.fillStyle = kitColor
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.arc(0, -14, 15, Math.PI, Math.PI * 2)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.beginPath()
    ctx.ellipse(7, -14, 12, 3.5, -0.1, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  // Muzzle patch on non-hound breeds.
  if (breed !== 'hound') {
    ctx.fillStyle = tintIndigo
      ? '#8ea8ee'
      : isAngryBurst
        ? '#ff8266'
        : traits.muzzle
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.ellipse(0, 8, 12.5, 9, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  drawDogEyesAndBrows(
    ctx,
    headFur,
    mood,
    pose,
    posePhase,
    isAngryBurst,
    timeSec,
    lw,
  )

  // Big dark-navy rounded-triangle nose (signature look of References #3-#5!).
  ctx.fillStyle = OUTLINE_NAVY
  ctx.beginPath()
  ctx.ellipse(0, 1.5, 9.2, 6.8, 0, 0, Math.PI * 2)
  ctx.fill()

  drawDogMouth(
    ctx,
    breed,
    mood,
    pose,
    posePhase,
    isReacting,
    timeSec,
    tauntElapsed,
  )
  drawSweatAndTears(ctx, mood, pose, timeSec)

  if (costume === 'beanie') {
    ctx.save()
    ctx.fillStyle = '#f43f5e'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.arc(0, -17, 18, Math.PI, Math.PI * 2)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#fde047'
    ctx.beginPath()
    ctx.roundRect(-20, -21, 40, 8, 4)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(0, -36, 5.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  if (costume === 'sunglasses') {
    ctx.save()
    ctx.fillStyle = '#0f172a'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.roundRect(-17, -14, 14.5, 10, 3)
    ctx.roundRect(2.5, -14, 14.5, 10, 3)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-2.5, -10)
    ctx.lineTo(2.5, -10)
    ctx.stroke()
    ctx.strokeStyle = '#8be4ff'
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.moveTo(-13.5, -7)
    ctx.lineTo(-9, -12)
    ctx.moveTo(6, -7)
    ctx.lineTo(10.5, -12)
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
}

function drawBreedEars(
  ctx: CanvasRenderingContext2D,
  breed: DogBreed,
  traits: BreedTraits,
  earColor: string,
  bounce: number,
  isBlock: boolean,
  lw: number,
): void {
  ctx.fillStyle = earColor
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw

  if (breed === 'husky' || breed === 'corgi') {
    for (const side of [-1, 1] as const) {
      ctx.save()
      ctx.translate(side * 14, -15)
      ctx.rotate(side * ((isBlock ? 0.6 : 0.28) + bounce * 0.5))
      ctx.beginPath()
      if (breed === 'corgi') {
        ctx.ellipse(0, -8, 7.5, 12, 0, 0, Math.PI * 2)
      } else {
        ctx.moveTo(-7, 4)
        ctx.lineTo(0, -17)
        ctx.lineTo(7, 4)
        ctx.closePath()
      }
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
    return
  }

  // Floppy hound / dachshund / bulldog / pug ears (flare outward into M-shape on block!).
  const earLen = breed === 'dachshund' ? 17 : breed === 'hound' ? 15 : 9
  const earW = traits.hasCap ? 7 : 7.5
  for (const side of [-1, 1] as const) {
    ctx.save()
    ctx.translate(side * 22, -13)
    ctx.rotate(side * (isBlock ? -1.1 : -0.18 - bounce))
    ctx.beginPath()
    ctx.roundRect(-earW, 0, earW * 2, earLen * 1.9, earW)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
}

function drawDogEyesAndBrows(
  ctx: CanvasRenderingContext2D,
  lidColor: string,
  mood: KeeperMood,
  pose: KeeperPose,
  posePhase: 'crouch' | 'hop' | 'landed',
  isAngryBurst: boolean,
  timeSec: number,
  lw: number,
): void {
  const isHappyHopArch =
    posePhase === 'hop' || (pose === 'ending_tears' && mood !== 'wailing')
  const isWedgeShut =
    pose === 'block' || pose === 'taunt' || mood === 'wailing' || isAngryBurst
  const isHalfLidSmug =
    (pose === 'ending_smug' || pose === 'ending_strut') &&
    posePhase === 'landed'

  for (const side of [-1, 1] as const) {
    const ex = side * 6.8
    const ey = -8.5

    if (isHappyHopArch) {
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 2.8
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(ex, ey + 1, 5, Math.PI + 0.35, -0.35)
      ctx.stroke()
    } else if (isWedgeShut) {
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 2.8
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(ex - side * 4.5, ey - 3.5)
      ctx.lineTo(ex + side * 3.5, ey)
      ctx.lineTo(ex - side * 4.5, ey + 3.5)
      ctx.stroke()
    } else if (isHalfLidSmug) {
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = lw * 0.8
      ctx.beginPath()
      ctx.ellipse(ex, ey, 5.4, 5.8, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = OUTLINE_NAVY
      ctx.beginPath()
      ctx.arc(ex + 1, ey + 1.5, 2.2, 0, Math.PI * 2)
      ctx.fill()

      // Flat cool heavy upper eyelid slicing across the top half (Videos #2 & #5!).
      ctx.fillStyle = lidColor
      ctx.beginPath()
      ctx.rect(ex - 6, ey - 7, 12, 6.2)
      ctx.fill()

      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(ex - 5.5, ey - 0.8)
      ctx.lineTo(ex + 5.5, ey - 0.8)
      ctx.stroke()
    } else {
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = lw * 0.8
      ctx.beginPath()
      ctx.ellipse(ex, ey, 5.4, 6.4, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      if (mood === 'crying') {
        ctx.fillStyle = '#7dd3fc'
        ctx.beginPath()
        ctx.arc(ex, ey + 3.5, 4.2, 0, Math.PI)
        ctx.fill()
      }

      const lookX = Math.sin(timeSec * 3) * 0.7
      ctx.fillStyle = OUTLINE_NAVY
      ctx.beginPath()
      ctx.arc(ex + lookX, ey + 0.5, 2.4, 0, Math.PI * 2)
      ctx.fill()
    }

    // Thick navy eyebrows (`isAngryBurst` takes priority so goals 1-3 also flare V-brows).
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 3.2
    ctx.lineCap = 'round'
    ctx.beginPath()
    if (isAngryBurst) {
      ctx.moveTo(ex + side * 5.2, ey - 11.5)
      ctx.lineTo(ex - side * 4.5, ey - 5.8)
    } else if (mood === 'shocked') {
      ctx.moveTo(ex - 4.5, ey - 10.5)
      ctx.quadraticCurveTo(ex, ey - 14, ex + 4.5, ey - 10.5)
    } else if (
      mood === 'angry' ||
      mood === 'gritted' ||
      pose === 'ending_smug' ||
      pose === 'ending_strut' ||
      pose === 'block' ||
      mood === 'ready'
    ) {
      ctx.moveTo(ex + side * 5, ey - 10.8)
      ctx.lineTo(ex - side * 4.5, ey - 6.8)
    } else if (
      mood === 'crying' ||
      mood === 'wailing' ||
      pose === 'ending_tears'
    ) {
      ctx.moveTo(ex - side * 4.5, ey - 11.5)
      ctx.lineTo(ex + side * 4.8, ey - 7)
    } else {
      ctx.moveTo(ex - 4.5, ey - 8.5)
      ctx.lineTo(ex + 4.5, ey - 8.5)
    }
    ctx.stroke()
  }
}

function drawDogMouth(
  ctx: CanvasRenderingContext2D,
  breed: DogBreed,
  mood: KeeperMood,
  pose: KeeperPose,
  posePhase: 'crouch' | 'hop' | 'landed',
  isReacting: boolean,
  timeSec: number,
  tauntElapsed: number,
): void {
  const my = 12
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.2
  ctx.lineCap = 'round'

  if (pose === 'taunt') {
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.arc(0, my - 1, 7, 0, Math.PI)
    ctx.fill()

    if (tauntElapsed >= 0.45) {
      ctx.fillStyle = '#fb7185'
      ctx.beginPath()
      ctx.ellipse(
        Math.sin(timeSec * 22) * 2.2,
        my + 4,
        4.2,
        5.4,
        0,
        0,
        Math.PI * 2,
      )
      ctx.fill()
      ctx.stroke()
    } else {
      ctx.fillStyle = '#fb7185'
      ctx.beginPath()
      ctx.ellipse(0, my + 2.5, 4, 2.5, 0, 0, Math.PI * 2)
      ctx.fill()
    }
    return
  }

  if (
    (pose === 'ending_smug' || pose === 'ending_strut') &&
    posePhase === 'landed'
  ) {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.ellipse(1, my - 0.5, 11.5, 7, 0, 0, Math.PI)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-4, my - 0.5)
    ctx.lineTo(-4, my + 5)
    ctx.moveTo(1, my - 0.5)
    ctx.lineTo(1, my + 6.2)
    ctx.moveTo(6, my - 0.5)
    ctx.lineTo(6, my + 5)
    ctx.stroke()
    return
  }

  if (isReacting) {
    // Wide arched screaming bell mouth with dark throat and smooth pulsing pink tongue.
    const pulse = 1 + Math.sin(timeSec * 10) * 0.04
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.moveTo(0, my - 5)
    ctx.bezierCurveTo(6.5, my - 5, 10.5, my + 2.5, 9.5 * pulse, my + 8)
    ctx.quadraticCurveTo(0, my + 10.2 * pulse, -9.5 * pulse, my + 8)
    ctx.bezierCurveTo(-10.5, my + 2.5, -6.5, my - 5, 0, my - 5)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#fb7185'
    ctx.beginPath()
    ctx.ellipse(0, my + 5.2, 6.2 * pulse, 3.4 * pulse, 0, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  if (pose === 'ending_tears') {
    const wailPulse = 1 + Math.sin(timeSec * 6.5) * 0.09
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.ellipse(0, my + 1, 8.5, 7.2 * wailPulse, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fb7185'
    ctx.beginPath()
    ctx.ellipse(0, my + 3.8, 5.8, 3.6 * wailPulse, 0, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  if (mood === 'shocked') {
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.ellipse(0, my + 1.5, 4.8, 5.8, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fb7185'
    ctx.beginPath()
    ctx.ellipse(0, my + 4.4, 3.2, 2.2, 0, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  if (mood === 'gritted') {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.roundRect(-9.5, my - 3, 19, 7, 3.5)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-5, my - 3)
    ctx.lineTo(-5, my + 4)
    ctx.moveTo(0, my - 3)
    ctx.lineTo(0, my + 4)
    ctx.moveTo(5, my - 3)
    ctx.lineTo(5, my + 4)
    ctx.stroke()
    return
  }

  if (mood === 'angry' || mood === 'wailing') {
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.ellipse(0, my + 1.5, 8.5, 6.4, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fb7185'
    ctx.beginPath()
    ctx.ellipse(0, my + 4.4, 5.2, 3, 0, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  if (mood === 'frown' || mood === 'crying' || pose === 'block') {
    ctx.beginPath()
    ctx.moveTo(-8, my + 2.5)
    ctx.quadraticCurveTo(-4, my - 1.5, 0, my + 1.2)
    ctx.quadraticCurveTo(4, my - 1.5, 8, my + 2.5)
    ctx.stroke()
    return
  }

  ctx.beginPath()
  ctx.moveTo(-8.5, my - 1)
  ctx.quadraticCurveTo(0, my + 5, 8.5, my - 1)
  ctx.stroke()

  if (breed === 'bulldog') {
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.moveTo(3.5, my + 0.5)
    ctx.lineTo(5.5, my - 3.5)
    ctx.lineTo(7, my + 0.2)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}

function drawSweatAndTears(
  ctx: CanvasRenderingContext2D,
  mood: KeeperMood,
  pose: KeeperPose,
  timeSec: number,
): void {
  if (mood === 'gritted' || mood === 'angry' || mood === 'frown') {
    const bob = Math.sin(timeSec * 14) * 1.5
    const sx = 20
    const sy = -11 + bob
    ctx.fillStyle = '#38bdf8'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(sx, sy - 5.5)
    ctx.quadraticCurveTo(sx + 4.5, sy + 2, sx, sy + 5)
    ctx.quadraticCurveTo(sx - 4.5, sy + 2, sx, sy - 5.5)
    ctx.fill()
    ctx.stroke()

    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.moveTo(sx + 6, sy - 5)
    ctx.lineTo(sx + 9.5, sy - 7)
    ctx.moveTo(sx + 7, sy)
    ctx.lineTo(sx + 11, sy)
    ctx.moveTo(sx + 6, sy + 5)
    ctx.lineTo(sx + 9.5, sy + 7)
    ctx.stroke()
  }

  if (mood === 'crying' || mood === 'wailing' || pose === 'ending_tears') {
    const isBiggerWail = mood === 'wailing' || pose === 'ending_tears'
    const stream = (timeSec * (isBiggerWail ? 42 : 32)) % 16
    ctx.fillStyle = '#7dd3fc'
    const count = isBiggerWail ? 4 : 2
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < count; i++) {
        const p = ((stream + i * 4) % 16) / 16
        const tx = side * (12 + p * (isBiggerWail ? 26 : 16))
        const ty =
          -5 + (isBiggerWail ? -Math.sin(p * Math.PI) * 14 + p * 18 : p * 12)
        ctx.beginPath()
        ctx.arc(tx, ty, isBiggerWail ? 3.5 : 2.6, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
}

/**
 * Draws the current matchup's dog keeper peeking up angrily from the bottom
 * edge of the Game Menu header (head only, angry glare).
 */
export function drawKeeperHeadPeek(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  scale: number,
  breed: DogBreed,
  kitColor: string,
  timeSec: number,
): void {
  const bob = Math.sin(timeSec * 3.5) * 1.4
  ctx.save()
  ctx.translate(cx, bottomY - 9 * scale + bob)
  ctx.scale(scale, scale)
  drawDogHead(
    ctx,
    0,
    0,
    breed,
    kitColor,
    'frown',
    'idle',
    timeSec,
    0,
    'landed',
    false,
    false,
    false,
    2.8,
  )
  ctx.restore()
}

/**
 * Draws the Launch Banner's cartoon blue-grey floppy-eared hound keeper in a
 * stretched horizontal dive (matching Reference #2: legs kicked back left,
 * red cleats & gloves, teal-and-white kit, ball hugged at waist).
 */
export function drawBannerHorizontalDiveDog(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  timeSec: number,
): void {
  const traits = BREED_TRAITS.hound
  const lw = 2.6
  const kitTeal = '#19b5a5'
  const redGlove = '#f4402c'

  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)

  // Flat dark green turf shadow line directly below the diving dog (Reference #2).
  ctx.fillStyle = '#3f6f05'
  ctx.beginPath()
  ctx.roundRect(-92, 42, 132, 6, 3)
  ctx.fill()

  ctx.rotate(-0.3)

  // Trailing legs kicked straight back to the left with striped socks & red cleats.
  for (const offsetY of [-7, 7]) {
    ctx.save()
    ctx.translate(-34, offsetY)
    ctx.rotate(offsetY < 0 ? 0.14 : -0.08)

    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.roundRect(-28, -5, 28, 10, 4)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = kitTeal
    ctx.fillRect(-20, -3.5, 5, 7)
    ctx.fillRect(-11, -3.5, 5, 7)

    ctx.fillStyle = redGlove
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = lw
    ctx.beginPath()
    ctx.ellipse(-31, 2, 9.5, 6, 0.25, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  // Shorts.
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-36, -13, 18, 26, 6)
  ctx.fill()
  ctx.stroke()

  // Stretched teal-and-white striped kit torso.
  ctx.fillStyle = kitTeal
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-22, -14, 38, 28, 10)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(-10, -12.5, 8, 25)
  ctx.fillRect(4, -12.5, 8, 25)

  // Ball hugged right at its waist.
  drawFlatSoccerBall(ctx, -10, 14, 15, timeSec * 3.5)

  // Lower arm + red glove cradling the ball at waist.
  ctx.fillStyle = kitTeal
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-6, 4, 14, 16, 6)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = redGlove
  ctx.beginPath()
  ctx.arc(-1, 20, 8.8, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  // Front outstretched arm + red glove reaching toward the trophy.
  ctx.fillStyle = kitTeal
  ctx.beginPath()
  ctx.roundRect(14, -16, 36, 11, 5)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(28, -14.5, 6, 8)

  ctx.fillStyle = redGlove
  ctx.beginPath()
  ctx.arc(54, -11, 10.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(49, -18, 4.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  // Blue-grey floppy-eared hound head with warm rosy cheek!
  ctx.save()
  ctx.translate(18, -14)
  ctx.rotate(0.28)
  drawBreedEars(
    ctx,
    'hound',
    traits,
    traits.furShade,
    Math.sin(timeSec * 10) * 0.1,
    false,
    lw,
  )

  ctx.fillStyle = traits.furMain
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.roundRect(-19, -20, 38, 39, 16)
  ctx.fill()
  ctx.stroke()

  // Rosy cheek accent (Reference #2).
  ctx.fillStyle = redGlove
  ctx.beginPath()
  ctx.arc(-6, 8, 5.5, 0, Math.PI * 2)
  ctx.fill()

  drawDogEyesAndBrows(
    ctx,
    traits.furMain,
    'ready',
    'idle',
    'landed',
    false,
    timeSec,
    lw,
  )

  ctx.fillStyle = OUTLINE_NAVY
  ctx.beginPath()
  ctx.ellipse(3, 1.5, 7.5, 5.5, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.moveTo(-4, 11)
  ctx.quadraticCurveTo(2, 8.5, 8, 11)
  ctx.stroke()
  ctx.restore()

  ctx.restore()
}

function tracePolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  sides: number,
  radius: number,
  offsetAngle: number,
): void {
  ctx.beginPath()
  for (let i = 0; i < sides; i++) {
    const a = offsetAngle + (i * Math.PI * 2) / sides
    const x = cx + Math.cos(a) * radius
    const y = cy + Math.sin(a) * radius
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

import {OUTLINE_NAVY} from './crests.ts'

export type MilestoneParade = {
  milestone: number
  elapsed: number
  duration: number
  spanWidth: number
}

type BandAnimalKind =
  | 'cat'
  | 'mouse'
  | 'croc'
  | 'hippo'
  | 'fox'
  | 'duck'
  | 'owl'

type BandInstrument =
  | 'baton'
  | 'bass_drum'
  | 'trumpet'
  | 'tuba'
  | 'cymbals'
  | 'snare'
  | 'trombone'

type BandMemberSpec = {
  kind: BandAnimalKind
  fur: string
  shade: string
  instrument: BandInstrument
}

const EXTRA_BAND_MEMBERS: readonly BandMemberSpec[] = [
  {kind: 'fox', fur: '#fb923c', shade: '#ea580c', instrument: 'cymbals'},
  {kind: 'duck', fur: '#fde047', shade: '#eab308', instrument: 'snare'},
  {kind: 'owl', fur: '#c4b5fd', shade: '#8b5cf6', instrument: 'trombone'},
  {kind: 'croc', fur: '#5eead4', shade: '#0d9488', instrument: 'trumpet'},
  {kind: 'hippo', fur: '#93c5fd', shade: '#3b82f6', instrument: 'tuba'},
]

const CORE_BAND_FOUR: readonly BandMemberSpec[] = [
  {kind: 'cat', fur: '#a5b4fc', shade: '#6366f1', instrument: 'baton'},
  {kind: 'mouse', fur: '#f9a8d4', shade: '#ec4899', instrument: 'bass_drum'},
  {kind: 'croc', fur: '#5eead4', shade: '#14b8a6', instrument: 'trumpet'},
  {kind: 'hippo', fur: '#7dd3fc', shade: '#0284c7', instrument: 'tuba'},
]

/** Returns how many animals march in the behind-the-net parade (`10->1, 20->2, 40->4, 50->5...`). */
export function getMilestoneAnimalCount(milestone: number): number {
  return Math.max(1, Math.floor(milestone / 10))
}

/** Creates a behind-the-net milestone parade state advancing smoothly left-to-right. */
export function createMilestoneParade(
  milestone: number,
  stageW = 390,
): MilestoneParade {
  const count = getMilestoneAnimalCount(milestone)
  const spanWidth =
    milestone < 20
      ? 124
      : milestone < 30
        ? 148
        : milestone < 40
          ? 188
          : count * 52 + 28
  const totalDist = stageW + spanWidth + 460
  const speedPxPerSec = 108
  return {
    milestone,
    elapsed: 0,
    duration: totalDist / speedPxPerSec,
    spanWidth,
  }
}

/** Draws one milestone animal parade on the pitch behind the goal mesh moving left-to-right. */
export function drawMilestoneParade(
  ctx: CanvasRenderingContext2D,
  parade: MilestoneParade,
  groundY: number,
  stageW: number,
  scale: number,
  elapsedSec: number,
): void {
  const p = Math.max(0, Math.min(1, parade.elapsed / parade.duration))
  const startX = -230 - (parade.spanWidth * scale) / 2
  const endX = stageW + 230 + (parade.spanWidth * scale) / 2
  const cx = startX + (endX - startX) * p

  ctx.save()
  ctx.translate(cx, groundY)
  ctx.scale(scale, scale)

  // Soft ground shadow strip under the whole parade.
  ctx.fillStyle = 'rgba(26, 42, 107, 0.16)'
  ctx.beginPath()
  ctx.ellipse(0, 1, parade.spanWidth * 0.48, 5.5, 0, 0, Math.PI * 2)
  ctx.fill()

  if (parade.milestone < 20) {
    drawTenWagonParade(ctx, parade.milestone, parade.elapsed, elapsedSec)
  } else if (parade.milestone < 40) {
    drawTandemBikeParade(ctx, parade.milestone, parade.elapsed, elapsedSec)
  } else {
    drawMarchingBandParade(ctx, parade.milestone, parade.elapsed, elapsedSec)
  }

  ctx.restore()
}

function drawTenWagonParade(
  ctx: CanvasRenderingContext2D,
  milestone: number,
  paradeTime: number,
  elapsedSec: number,
): void {
  const wheelAngle = paradeTime * 5.2
  const stepPhase = paradeTime * 8.5

  // 1. Towed black-and-navy wagon with red & white milestone badge on the left.
  const cartX = -30
  const cartBob = Math.abs(Math.sin(stepPhase)) * 1.1

  ctx.save()
  ctx.translate(cartX, -cartBob)

  // Tow bar linking wagon to the walking frog/croc ahead.
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(22, -13)
  ctx.lineTo(44, -15)
  ctx.stroke()

  // Oversized red-and-white circular milestone disc riding inside the wagon.
  drawNumberDiscBadge(ctx, 0, -34, 21, `${milestone}`, '#ef4444')

  // Dark slate trapezoidal cart bucket.
  ctx.fillStyle = '#334155'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.moveTo(-25, -24)
  ctx.lineTo(25, -24)
  ctx.lineTo(20, -9)
  ctx.lineTo(-20, -9)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Subtle rim highlight along top of wagon.
  ctx.fillStyle = '#64748b'
  ctx.fillRect(-23, -23.5, 46, 3)

  for (const wx of [-14, 14]) {
    drawWheel(ctx, wx, -8, 7.5, wheelAngle)
  }
  ctx.restore()

  // 2. Cheerful teal frog/critter walking ahead towing wagon + holding pennant flag + butterfly.
  const walkX = 33
  const step = Math.sin(stepPhase)
  const bob = Math.abs(Math.sin(stepPhase)) * 2.5

  ctx.save()
  ctx.translate(walkX, -bob)

  // Fluttering purple bird/butterfly bobbing happily above head.
  drawFlutteringBird(ctx, -18, -56 + Math.sin(elapsedSec * 7) * 3.5, elapsedSec)

  drawMarchingLegs(ctx, step)
  drawStripedBandTorso(ctx, 0, -21)

  // Trailing arm holding wagon tow handle.
  drawAnimalArm(ctx, -11, -24, -19, -15, '#5eead4')

  // Front arm raised holding a fluttering red triangular pennant flag.
  drawAnimalArm(ctx, 11, -24, 21, -30, '#5eead4')
  ctx.save()
  ctx.translate(21, -30)
  ctx.rotate(0.14 + Math.sin(elapsedSec * 6) * 0.04)
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(0, 8)
  ctx.lineTo(0, -24)
  ctx.stroke()

  const flap = Math.sin(elapsedSec * 11) * 2.2
  ctx.fillStyle = '#ef4444'
  ctx.beginPath()
  ctx.moveTo(0, -24)
  ctx.quadraticCurveTo(-13, -22 + flap, -24, -18 - flap * 0.6)
  ctx.quadraticCurveTo(-12, -14 + flap * 0.4, 0, -14)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()

  drawParadeHead(ctx, 2, -41, 'croc', '#5eead4', '#14b8a6', false, true)
  ctx.restore()
}

function drawTandemBikeParade(
  ctx: CanvasRenderingContext2D,
  milestone: number,
  paradeTime: number,
  elapsedSec: number,
): void {
  const riderCount = milestone < 30 ? 2 : 3
  const spacing = 36
  const startSeatX = -((riderCount - 1) * spacing) / 2
  const rearWheelX = startSeatX - 18
  const frontWheelX = startSeatX + (riderCount - 1) * spacing + 20
  const wheelY = -12
  const wheelAngle = paradeTime * 6.2
  const crankAngle = paradeTime * 7.5

  // Rear and front spinning spoke wheels.
  drawBikeWheel(ctx, rearWheelX, wheelY, 12, wheelAngle)
  drawBikeWheel(ctx, frontWheelX, wheelY, 12, wheelAngle)

  // Tandem steel frame tubes connecting seats to both hubs & handlebars.
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(rearWheelX, wheelY)
  ctx.lineTo(startSeatX, -24)
  ctx.lineTo(frontWheelX - 8, -24)
  ctx.lineTo(frontWheelX, wheelY)
  ctx.moveTo(rearWheelX, wheelY)
  ctx.lineTo(frontWheelX - 10, wheelY + 2)
  // Handlebar upright stem at front rider.
  ctx.moveTo(frontWheelX - 6, -24)
  ctx.lineTo(frontWheelX - 2, -33)
  ctx.lineTo(frontWheelX + 4, -33)
  ctx.stroke()

  // Seat posts & spinning cranks underneath each rider.
  for (let i = 0; i < riderCount; i++) {
    const sx = startSeatX + i * spacing
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.moveTo(sx, -24)
    ctx.lineTo(sx - 1, -29)
    ctx.moveTo(sx - 5, -29)
    ctx.lineTo(sx + 4, -29)
    ctx.stroke()
  }

  // Riders arranged rear-to-front so rear holds milestone flag & front steers!
  const riderSpecs: readonly {
    kind: BandAnimalKind
    fur: string
    shade: string
  }[] =
    riderCount === 2
      ? [
          {kind: 'duck', fur: '#fbbf24', shade: '#d97706'},
          {kind: 'owl', fur: '#86efac', shade: '#4d7c0f'},
        ]
      : [
          {kind: 'duck', fur: '#fbbf24', shade: '#d97706'},
          {kind: 'mouse', fur: '#f472b6', shade: '#db2777'},
          {kind: 'owl', fur: '#86efac', shade: '#4d7c0f'},
        ]

  for (let i = 0; i < riderCount; i++) {
    const sx = startSeatX + i * spacing
    const spec = riderSpecs[i]
    if (!spec) continue
    const isRearFlag = i === 0
    const isFrontSteer = i === riderCount - 1
    const bob = Math.sin(crankAngle + i * 0.9) * 1.4

    ctx.save()
    ctx.translate(sx, bob)

    // Pedaling legs & red sneakers rotating on cranks.
    const px = Math.cos(crankAngle + i * 1.4) * 5
    const py = Math.sin(crankAngle + i * 1.4) * 4.5
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.moveTo(-2, -16)
    ctx.lineTo(px, wheelY + 2 + py)
    ctx.stroke()
    ctx.fillStyle = '#ef4444'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.ellipse(px + 2, wheelY + 3 + py, 5.5, 3.2, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // Turtle green rounded shell for the front green turtle rider!
    if (isFrontSteer) {
      ctx.fillStyle = '#4d7c0f'
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.arc(-8, -24, 9.5, Math.PI * 0.4, Math.PI * 1.65)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }

    drawStripedBandTorso(ctx, 0, -23)

    if (isFrontSteer) {
      drawAnimalArm(ctx, 6, -27, frontWheelX - sx + 3, -33 - bob, spec.fur)
    } else if (isRearFlag) {
      drawAnimalArm(ctx, -6, -27, -14, -36, spec.fur)
      drawMilestoneFlag(
        ctx,
        -14,
        -35,
        `${milestone}`,
        -0.25 + Math.sin(elapsedSec * 5) * 0.04,
        elapsedSec,
      )
    } else {
      drawAnimalArm(ctx, 6, -27, 16, -27, spec.fur)
    }

    drawParadeHead(
      ctx,
      1,
      -42,
      isFrontSteer ? 'turtle' : spec.kind,
      spec.fur,
      spec.shade,
      true,
      false,
    )
    ctx.restore()
  }
}

function drawMarchingBandParade(
  ctx: CanvasRenderingContext2D,
  milestone: number,
  paradeTime: number,
  elapsedSec: number,
): void {
  const count = getMilestoneAnimalCount(milestone)
  const stepPhase = paradeTime * 8.2
  const spacing = 50
  const roster = getBandRoster(count)
  // Place index 0 leading at the far right and `count - 1` trailing on the left.
  const leadX = ((count - 1) * spacing) / 2

  for (let i = count - 1; i >= 0; i--) {
    const member = roster[i]
    if (!member) continue
    const mx = leadX - i * spacing
    const stride = Math.sin(stepPhase + i * 1.15)
    const marchBob = Math.abs(Math.sin(stepPhase + i * 1.15)) * 2.5

    ctx.save()
    ctx.translate(mx, -marchBob)

    // Bushy striped raccoon/cat tail behind leader (or thin pink mouse tail behind drummer).
    if (member.kind === 'cat') {
      ctx.save()
      ctx.translate(-12, -16)
      ctx.rotate(-0.4 + Math.sin(elapsedSec * 8) * 0.14)
      ctx.fillStyle = member.fur
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.ellipse(-6, -4, 9, 4.5, -0.3, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    } else if (member.kind === 'mouse') {
      ctx.strokeStyle = OUTLINE_NAVY
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(-10, -15)
      ctx.quadraticCurveTo(-20, -12, -23, -18)
      ctx.stroke()
    }

    drawMarchingLegs(ctx, stride)
    drawStripedBandTorso(ctx, 0, -21)

    drawParadeHead(
      ctx,
      1,
      -40,
      member.kind,
      member.fur,
      member.shade,
      true,
      false,
    )

    drawBandInstrument(
      ctx,
      member.instrument,
      member.fur,
      milestone,
      elapsedSec + i * 0.4,
    )

    ctx.restore()
  }
}

function getBandRoster(count: number): BandMemberSpec[] {
  const result: BandMemberSpec[] = [...CORE_BAND_FOUR]
  while (result.length < count) {
    const extra =
      EXTRA_BAND_MEMBERS[
        (result.length - CORE_BAND_FOUR.length) % EXTRA_BAND_MEMBERS.length
      ]
    if (extra) result.push(extra)
  }
  return result.slice(0, count)
}

function drawBandInstrument(
  ctx: CanvasRenderingContext2D,
  instrument: BandInstrument,
  fur: string,
  milestone: number,
  timeSec: number,
): void {
  if (instrument === 'baton') {
    const twirl = Math.sin(timeSec * 8) * 0.18
    drawAnimalArm(ctx, 10, -24, 19, -31 + Math.sin(timeSec * 8) * 3, fur)
    ctx.save()
    ctx.translate(19, -31 + Math.sin(timeSec * 8) * 3)
    ctx.rotate(-0.35 + twirl)
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(0, 10)
    ctx.lineTo(0, -17)
    ctx.stroke()
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.arc(0, -18, 3.4, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }

  if (instrument === 'bass_drum') {
    const beat = Math.sin(timeSec * 11) * 4
    // Large bright red-rimmed white bass drum with bold milestone numeral!
    drawNumberDiscBadge(ctx, 12, -26, 19.5, `${milestone}`, '#ef4444')
    drawAnimalArm(ctx, -10, -25, -18, -32 + beat, fur)
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(-18, -32 + beat)
    ctx.lineTo(-9, -39 + beat)
    ctx.stroke()
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.arc(-8, -40 + beat, 3, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  if (instrument === 'trumpet' || instrument === 'trombone') {
    drawAnimalArm(ctx, 10, -25, 19, -33, fur)
    ctx.save()
    ctx.translate(12, -37)
    ctx.rotate(-0.3)
    ctx.fillStyle = '#fbbf24'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(16, -3)
    ctx.lineTo(24, -8)
    ctx.lineTo(24, 5)
    ctx.lineTo(16, 0)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()
    return
  }

  if (instrument === 'tuba') {
    drawAnimalArm(ctx, 9, -24, 16, -30, fur)
    // Large golden coiled tuba curving up behind shoulder with flared bell above head!
    ctx.save()
    ctx.strokeStyle = '#eab308'
    ctx.lineWidth = 5.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.ellipse(2, -26, 11, 13, 0.2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.ellipse(2, -26, 13.5, 15.5, 0.2, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = '#fbbf24'
    ctx.beginPath()
    ctx.ellipse(-4, -52, 8.5, 4.5, -0.3, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.restore()
    return
  }

  if (instrument === 'cymbals') {
    const clap = Math.abs(Math.sin(timeSec * 10)) * 3.5
    drawAnimalArm(ctx, 9, -24, 16, -29 - clap, fur)
    ctx.fillStyle = '#fbbf24'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.ellipse(17, -27 - clap, 3.2, 10, 0.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse(21, -26 + clap, 3.2, 10, -0.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    return
  }

  // 'snare': waist snare drum + tapping drumsticks.
  drawAnimalArm(ctx, 9, -25, 15, -27, fur)
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.roundRect(-2, -26, 20, 11, 3)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = '#ef4444'
  ctx.fillRect(-1, -25, 18, 4)
}

function drawParadeHead(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  kind: BandAnimalKind | 'turtle',
  fur: string,
  shade: string,
  hasTopHat: boolean,
  openSmile: boolean,
): void {
  ctx.save()
  ctx.translate(cx, cy)

  // Ears/tuft per species.
  ctx.fillStyle = shade
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.4
  if (kind === 'mouse') {
    for (const ex of [-10, 8]) {
      ctx.beginPath()
      ctx.arc(ex, -11, 6.2, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  } else if (kind === 'cat' || kind === 'fox') {
    for (const side of [-1, 1] as const) {
      ctx.beginPath()
      ctx.moveTo(side * 4, -10)
      ctx.lineTo(side * 12, -19)
      ctx.lineTo(side * 13, -7)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
  } else if (kind === 'duck') {
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(-2, -13)
    ctx.lineTo(-4, -20)
    ctx.moveTo(1, -13)
    ctx.lineTo(2, -21)
    ctx.stroke()
  }

  // Head circle / snouted oval.
  ctx.fillStyle = fur
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.5
  ctx.beginPath()
  if (kind === 'croc' || kind === 'hippo') {
    ctx.roundRect(-14, -14, 30, 25, 12)
  } else {
    ctx.arc(0, -1, 13.5, 0, Math.PI * 2)
  }
  ctx.fill()
  ctx.stroke()

  // Cute big single cartoon eye for the yellow duck matching Images 2 & 3!
  if (kind === 'duck') {
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.ellipse(2, -2, 6, 7, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.arc(4, -2, 2.5, 0, Math.PI * 2)
    ctx.fill()
  } else {
    // Happy curved eyes / closed peaceful parade blink matching Images 1-4.
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2.1
    ctx.lineCap = 'round'
    for (const ex of [-2, 6]) {
      ctx.beginPath()
      ctx.arc(ex, -4, 2.8, Math.PI + 0.2, -0.2)
      ctx.stroke()
    }
  }

  if (kind === 'mouse' || kind === 'cat') {
    ctx.fillStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.arc(7, 1, 2.6, 0, Math.PI * 2)
    ctx.fill()
  }

  // Happy wide smile!
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.1
  ctx.beginPath()
  if (openSmile) {
    ctx.arc(4, 2, 7.2, 0.15, Math.PI - 0.1)
  } else {
    ctx.arc(3, 2, 5.5, 0.15, Math.PI - 0.25)
  }
  ctx.stroke()

  // Tiny black top hat with red stripe (Images 2, 3, 4!).
  if (hasTopHat) {
    ctx.save()
    ctx.translate(0, -14)
    ctx.rotate(-0.12)
    ctx.fillStyle = '#1e293b'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.roundRect(-6.5, -10, 13, 10, 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#ef4444'
    ctx.fillRect(-5.5, -3.5, 11, 2.5)
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.beginPath()
    ctx.moveTo(-9, 0)
    ctx.lineTo(9, 0)
    ctx.stroke()
    ctx.restore()
  }

  ctx.restore()
}

function drawStripedBandTorso(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
): void {
  ctx.fillStyle = '#1e293b'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.roundRect(cx - 10, cy - 10, 20, 20, 6)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#ef4444'
  ctx.fillRect(cx - 9, cy - 2, 18, 4)
}

function drawMarchingLegs(ctx: CanvasRenderingContext2D, stride: number): void {
  for (const side of [-1, 1] as const) {
    const stepX = side * 4.5 + side * stride * 5.5
    const liftY = Math.max(0, -side * stride * 3.5)
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.moveTo(side * 4, -12)
    ctx.lineTo(stepX, -2 - liftY)
    ctx.stroke()

    ctx.fillStyle = '#ef4444'
    ctx.strokeStyle = OUTLINE_NAVY
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.ellipse(stepX + 2.5, -1.5 - liftY, 5.5, 3, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
}

function drawAnimalArm(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  fur: string,
): void {
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 3.5
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(sx, sy)
  ctx.lineTo(ex, ey)
  ctx.stroke()

  ctx.fillStyle = fur
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(ex, ey, 3.8, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

function drawWheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  angle: number,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.fillStyle = '#38bdf8'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.rotate(angle)
  ctx.lineWidth = 1.6
  for (let k = 0; k < 2; k++) {
    ctx.rotate(Math.PI / 2)
    ctx.beginPath()
    ctx.moveTo(-r + 1.5, 0)
    ctx.lineTo(r - 1.5, 0)
    ctx.stroke()
  }
  ctx.restore()
}

function drawBikeWheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  angle: number,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.8
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.stroke()

  ctx.rotate(angle)
  ctx.lineWidth = 1.4
  for (let k = 0; k < 3; k++) {
    ctx.rotate(Math.PI / 3)
    ctx.beginPath()
    ctx.moveTo(-r + 1.5, 0)
    ctx.lineTo(r - 1.5, 0)
    ctx.stroke()
  }
  ctx.restore()
}

function drawNumberDiscBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  label: string,
  color: string,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.fillStyle = color
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.6
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.font = '800 18px "Fredoka", "Nunito", ui-rounded, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 4
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.strokeText(label, 0, 1)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, 0, 1)
  ctx.restore()
}

function drawMilestoneFlag(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  label: string,
  tilt: number,
  elapsedSec: number,
): void {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(tilt)
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 2.5
  ctx.beginPath()
  ctx.moveTo(0, 4)
  ctx.lineTo(0, -40)
  ctx.stroke()

  const wave = Math.sin(elapsedSec * 9) * 2
  ctx.fillStyle = '#ef4444'
  ctx.beginPath()
  ctx.moveTo(0, -40)
  ctx.quadraticCurveTo(-20, -42 + wave, -40, -39 - wave * 0.5)
  ctx.lineTo(-40, -16 - wave * 0.5)
  ctx.quadraticCurveTo(-20, -19 + wave, 0, -17)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  ctx.font = '800 17px "Fredoka", "Nunito", ui-rounded, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3.8
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.strokeText(label, -20, -28 + wave * 0.4)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(label, -20, -28 + wave * 0.4)
  ctx.restore()
}

function drawFlutteringBird(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  elapsedSec: number,
): void {
  const flap = Math.sin(elapsedSec * 18) * 3.5
  ctx.save()
  ctx.translate(cx, cy)
  ctx.fillStyle = '#c084fc'
  ctx.strokeStyle = OUTLINE_NAVY
  ctx.lineWidth = 1.8
  ctx.beginPath()
  ctx.ellipse(0, 0, 6.5, 4.5, -0.2, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = '#a855f7'
  ctx.beginPath()
  ctx.ellipse(-2, -3 - flap * 0.4, 4.5, 3, -0.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

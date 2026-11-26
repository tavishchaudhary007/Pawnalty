import type {TeamStanding} from '../../shared/api.ts'
import type {SoundEffects} from './audio.ts'
import {drawFourPointSparkle, drawRoundCrest} from './crests.ts'
import {
  analyzeSwipe,
  clamp,
  getKeeperDifficulty,
  type KeeperDifficulty,
  OVER_BAR_POWER,
  type SwipePoint,
} from './difficulty.ts'
import {
  BREED_TRAITS,
  drawDogKeeper,
  drawFlatSoccerBall,
  getMoodForGoals,
  type KeeperMood,
  type KeeperPose,
} from './dogs.ts'

export const STAGE_W = 390
export const STAGE_H = 660

const MIN_STAGE_H = 420
const DESKTOP_REF_H = 450

const GOAL_HALF_WIDTH = 1.0
const CROSSBAR_Z = 1.0
const BALL_RADIUS_W = 0.084
const POST_THICKNESS_W = 0.055
const GLOVE_REACH_OFFSET = 0.23
const FOREGROUND_BALL_R = 46

// Straight-on level camera framed tightly on the goalpost at mid-goal height.
const CAMERA_HEIGHT_Z = 0.52
const GOAL_HALF_WIDTH_PX = 188

export type CameraView = {
  stageH: number
  compact: number
  goalTopY: number
  goalLineY: number
  goalHeightPx: number
  horizonY: number
  depthScale: number
  backNetWy: number
  goalSettleWy: number
  pitchEndWy: number
  hoardingHeightPx: number
  ballRadius: number
  keeperScale: number
}

const DEFAULT_CAMERA_VIEW = getCameraView(STAGE_H)

type GamePhase = 'ready' | 'flight' | 'post_shot' | 'game_over'

export type RoundEndReason =
  | 'Saved by the keeper!'
  | 'Blasted over the bar!'
  | 'Off the woodwork!'
  | 'Wide of the post!'

export type EngineCallbacks = {
  onGoalScored: (streak: number) => void
  onShotStart: () => void
  onRoundEnd: (result: {streak: number; reason: RoundEndReason}) => void
}

type BallState = {
  wx: number
  wy: number
  wz: number
  vx0: number
  bendAccel: number
  vz0: number
  gravity: number
  flightTime: number
  flightDuration: number
  targetZ: number
  power: number
  bend: number
  rotAngle: number
  spinRate: number
  resolvedOutcome: 'pending' | 'goal' | 'saved' | 'miss'
  deflectVx: number
  deflectVy: number
  deflectVz: number
  spawnPop: number
}

type KeeperState = {
  wx: number
  wz: number
  hopOffset: number
  diveTargetX: number
  diveTargetZ: number
  diveDir: number
  lean: number
  squashX: number
  squashY: number
  reactionElapsed: number
  reactionDelay: number
  diveSpeed: number
  pose: KeeperPose
  mood: KeeperMood
  tauntElapsed: number
  goalReactTimer: number
  endingPose: 'ending_strut' | 'ending_smug' | 'ending_tears'
}

type BurstItem = {
  kind: 'dot' | 'crest'
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  rot: number
  vRot: number
  floatMode?: boolean
}

type NetBallDot = {
  wx: number
  wz: number
  pendingUntil?: number
  crestDelay?: number
}

type NetNode = {
  dx: number
  dy: number
  vx: number
  vy: number
}

const CROWD_BOKEH = [
  {nx: -0.3, ny: 0.14, r: 9.5, color: '#fde68a'},
  {nx: -0.16, ny: 0.26, r: 8.5, color: '#fb923c'},
  {nx: -0.04, ny: 0.12, r: 10, color: '#fff3cd'},
  {nx: 0.08, ny: 0.34, r: 9, color: '#f6ad55'},
  {nx: 0.19, ny: 0.16, r: 10.5, color: '#fde68a'},
  {nx: 0.31, ny: 0.28, r: 8.5, color: '#f59e0b'},
  {nx: 0.44, ny: 0.13, r: 11, color: '#ffedd5'},
  {nx: 0.56, ny: 0.32, r: 9.5, color: '#fb923c'},
  {nx: 0.68, ny: 0.15, r: 10, color: '#fef3c7'},
  {nx: 0.8, ny: 0.29, r: 9, color: '#f6ad55'},
  {nx: 0.92, ny: 0.14, r: 10.5, color: '#fff3cd'},
  {nx: 1.05, ny: 0.31, r: 8.5, color: '#fde68a'},
  {nx: 1.18, ny: 0.16, r: 9.5, color: '#fb923c'},
  {nx: 1.3, ny: 0.27, r: 8.5, color: '#ffedd5'},
  {nx: -0.22, ny: 0.58, r: 8, color: '#f6ad55'},
  {nx: -0.05, ny: 0.72, r: 8.5, color: '#fde68a'},
  {nx: 0.12, ny: 0.54, r: 8, color: '#fff3cd'},
  {nx: 0.28, ny: 0.78, r: 8.5, color: '#fb923c'},
  {nx: 0.45, ny: 0.6, r: 9, color: '#fde68a'},
  {nx: 0.62, ny: 0.76, r: 8.5, color: '#f59e0b'},
  {nx: 0.78, ny: 0.55, r: 8, color: '#ffedd5'},
  {nx: 0.95, ny: 0.74, r: 8.5, color: '#f6ad55'},
  {nx: 1.12, ny: 0.58, r: 8, color: '#fff3cd'},
  {nx: 1.26, ny: 0.75, r: 8, color: '#fde68a'},
]

/**
 * 60fps HTML5 Canvas Pawnalty engine matching the reference layouts & animations:
 * - Warm bokeh crowd + lighter beige hoarding band + perspective net
 * - Flat pitch green #3a9d3f with diagonal mowing stripes
 * - Huge forced-perspective foreground ball with team-color ring & tapered drag streak
 * - 6 dog keeper breeds, escalating reactions, save taunt wiggle & #2b3a9e Game Over
 */
export class PenaltyGameEngine {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly audio: SoundEffects
  private readonly callbacks: EngineCallbacks

  private rafId: number | null = null
  private lastTs = 0

  private yourTeam!: TeamStanding
  private rivalTeam!: TeamStanding
  private previousBest = 0

  private phase: GamePhase = 'game_over'
  private streak = 0
  private phaseTimer = 0
  private shakeTimer = 0
  private shakeStrength = 0
  private postVibration = 0
  private saveFlashAlpha = 0
  private saveFlashBurstFired = false
  private starburstTimer = 0
  private starburstPt = {x: STAGE_W / 2, y: 220}
  private goalBadgePop = 0
  private goalBadgeShrink = 0
  private goalBadgeWx = 0.42
  private goalBadgeWz = 0.65
  private crowdCheerTimer = 0
  private catchShakeTimer = 0
  private crestConvertElapsed = -1
  private netBulgeTimer = 0
  private netBulgeCenter = {wx: 0, wz: 0.5}
  private gameOverFade = 0
  private endReason: RoundEndReason = 'Saved by the keeper!'

  private difficulty: KeeperDifficulty = getKeeperDifficulty(0)
  private ball: BallState = createIdleBall()
  private keeper: KeeperState = createIdleKeeper()

  private activePointerId: number | null = null
  private pressStartTs = 0
  private chargeProgress = 0
  private swipePoints: SwipePoint[] = []

  private readonly netCols = 33
  private netRows = 22
  private readonly netDepthCols = 5
  private netNodes: NetNode[]
  private readonly netDots: NetBallDot[] = []
  private readonly bursts: BurstItem[] = []

  constructor(
    canvas: HTMLCanvasElement,
    audio: SoundEffects,
    callbacks: EngineCallbacks,
  ) {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context unavailable')
    this.canvas = canvas
    this.ctx = ctx
    this.audio = audio
    this.callbacks = callbacks
    this.netNodes = Array.from({length: this.netCols * this.netRows}, () => ({
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
    }))
    this.bindPointerEvents()
  }

  /** Starts a fresh sudden-death shootout facing the rival team's dog keeper. */
  startNewRun(opts: {
    yourTeam: TeamStanding
    rivalTeam: TeamStanding
    previousBest: number
  }): void {
    this.yourTeam = opts.yourTeam
    this.rivalTeam = opts.rivalTeam
    this.previousBest = opts.previousBest

    this.streak = 0
    this.saveFlashAlpha = 0
    this.saveFlashBurstFired = false
    this.starburstTimer = 0
    this.goalBadgePop = 0
    this.goalBadgeShrink = 0
    this.goalBadgeWx = 0.42
    this.goalBadgeWz = 0.65
    this.crowdCheerTimer = 0
    this.catchShakeTimer = 0
    this.crestConvertElapsed = -1
    this.netBulgeTimer = 0
    this.gameOverFade = 0
    this.netDots.length = 0
    this.bursts.length = 0
    this.resetNet()
    this.resetForNextKick()

    this.audio.playWhistle()
    this.resize()
    this.ensureNetGrid(this.getCameraView())
    this.startLoop()
    this.render(performance.now() / 1000)
  }

  private getCameraView(): CameraView {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      return getCameraView(getStageLayout(rect.width, rect.height).stageH)
    }
    if (this.canvas.width > 0 && this.canvas.height > 0) {
      return getCameraView(
        getStageLayout(this.canvas.width, this.canvas.height).stageH,
      )
    }
    return DEFAULT_CAMERA_VIEW
  }

  private ensureNetGrid(view: CameraView): void {
    const desiredRows = Math.max(
      12,
      Math.round(
        1 + (this.netCols - 1) * (view.goalHeightPx / (GOAL_HALF_WIDTH_PX * 2)),
      ),
    )
    if (desiredRows === this.netRows) return
    this.netRows = desiredRows
    this.netNodes = Array.from({length: this.netCols * this.netRows}, () => ({
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
    }))
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.activePointerId = null
    this.swipePoints = []
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    const targetW = Math.round(rect.width * dpr)
    const targetH = Math.round(rect.height * dpr)
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW
      this.canvas.height = targetH
    }
  }

  private startLoop(): void {
    if (this.rafId !== null) return
    this.lastTs = performance.now()
    const tick = (now: number) => {
      const dt = Math.min((now - this.lastTs) / 1000, 0.05)
      this.lastTs = now
      this.update(dt, now / 1000)
      this.render(now / 1000)
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  private resetForNextKick(): void {
    this.phase = 'ready'
    this.phaseTimer = 0
    this.difficulty = getKeeperDifficulty(this.streak)
    this.ball = createIdleBall()
    // Start pop animation at 0.2 so the football is visible immediately from frame 1.
    this.ball.spawnPop = 0.2
    this.keeper = {
      ...createIdleKeeper(),
      mood: getMoodForGoals(this.streak),
    }
    this.activePointerId = null
    this.chargeProgress = 0
    this.swipePoints = []
  }

  private resetNet(): void {
    for (const node of this.netNodes) {
      node.dx = 0
      node.dy = 0
      node.vx = 0
      node.vy = 0
    }
  }

  private bindPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', ev => {
      if (this.phase !== 'ready' || this.activePointerId !== null) return
      if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return
      const pt = this.toStageCoords(ev.clientX, ev.clientY)
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return
      const view = this.getCameraView()
      const ballScreen = project(this.ball.wx, this.ball.wy, this.ball.wz, view)

      // Large touch-friendly hit target around the big foreground ball for thumb swipes.
      const dist = Math.hypot(
        pt.x - ballScreen.x,
        pt.y - (ballScreen.y - view.ballRadius * 0.45),
      )
      if (dist > 115) return

      this.audio.unlock()
      this.activePointerId = ev.pointerId
      this.pressStartTs = performance.now()
      this.chargeProgress = 0
      this.swipePoints = [{x: pt.x, y: pt.y, t: this.pressStartTs}]
      try {
        this.canvas.setPointerCapture(ev.pointerId)
      } catch {
        // Ignore on synthetic events.
      }
    })

    this.canvas.addEventListener('pointermove', ev => {
      if (this.activePointerId !== ev.pointerId || this.phase !== 'ready')
        return
      const pt = this.toStageCoords(ev.clientX, ev.clientY)
      this.swipePoints.push({x: pt.x, y: pt.y, t: performance.now()})
      if (this.swipePoints.length > 48) {
        this.swipePoints.shift()
      }
    })

    const finishSwipe = (ev: PointerEvent, canceled: boolean) => {
      if (this.activePointerId !== ev.pointerId) return
      this.activePointerId = null
      this.chargeProgress = 0
      try {
        if (this.canvas.hasPointerCapture(ev.pointerId)) {
          this.canvas.releasePointerCapture(ev.pointerId)
        }
      } catch {
        // Ignore on synthetic events.
      }

      if (canceled || this.phase !== 'ready') {
        this.swipePoints = []
        return
      }

      const pt = this.toStageCoords(ev.clientX, ev.clientY)
      this.swipePoints.push({x: pt.x, y: pt.y, t: performance.now()})
      const shot = analyzeSwipe(this.swipePoints)
      this.swipePoints = []

      if (shot.valid) {
        this.launchShot(shot.aimX, shot.power, shot.bend)
      }
    }

    this.canvas.addEventListener('pointerup', ev => finishSwipe(ev, false))
    this.canvas.addEventListener('pointercancel', ev => finishSwipe(ev, true))
  }

  private toStageCoords(
    clientX: number,
    clientY: number,
  ): {x: number; y: number} {
    const rect = this.canvas.getBoundingClientRect()
    const layout = getStageLayout(rect.width, rect.height)
    if (layout.scale <= 0) return {x: STAGE_W / 2, y: layout.stageH / 2}
    const offsetX = rect.left + layout.offsetX
    const offsetY = rect.top + layout.offsetY
    return {
      x: (clientX - offsetX) / layout.scale,
      y: (clientY - offsetY) / layout.scale,
    }
  }

  private launchShot(aimX: number, power: number, bend: number): void {
    this.callbacks.onShotStart()
    this.phase = 'flight'
    this.phaseTimer = 0
    this.keeper.goalReactTimer = 0
    if (this.streak > 0) {
      this.goalBadgeShrink = 0.01
    }
    this.audio.playKick(power)

    const duration = clamp(0.68 - 0.24 * clamp(power, 0.35, 1.3), 0.38, 0.59)
    const vx0 = aimX / duration
    const bendAccel = (bend * 0.72) / (duration * duration)

    let targetZ: number
    if (power <= OVER_BAR_POWER) {
      const pNorm = clamp((power - 0.38) / (OVER_BAR_POWER - 0.38), 0, 1)
      targetZ = 0.14 + pNorm ** 1.25 * 0.74
    } else {
      targetZ = CROSSBAR_Z + 0.14 + (power - OVER_BAR_POWER) * 1.15
    }

    const gravity = 1.85
    const vz0 = (targetZ + 0.5 * gravity * duration * duration) / duration

    this.ball = {
      wx: 0,
      wy: 0,
      wz: 0,
      vx0,
      bendAccel,
      vz0,
      gravity,
      flightTime: 0,
      flightDuration: duration,
      targetZ,
      power,
      bend,
      rotAngle: 0,
      spinRate: (bend * 12 + aimX * 4) * 1.6,
      resolvedOutcome: 'pending',
      deflectVx: 0,
      deflectVy: 0,
      deflectVz: 0,
      spawnPop: 1,
    }

    this.planKeeperDive(vx0, bendAccel, targetZ, duration)
  }

  private planKeeperDive(
    vx0: number,
    bendAccel: number,
    targetZ: number,
    duration: number,
  ): void {
    const diff = this.difficulty
    const breedTraits = BREED_TRAITS[this.rivalTeam?.breed ?? 'hound']
    const perceivedX = vx0 * duration + 0.28 * bendAccel * duration * duration
    const readsCorrectSide = Math.random() < diff.readAccuracy

    const effectiveReach = clamp(
      diff.maxGloveReach * breedTraits.diveReach,
      0.55,
      0.98,
    )
    const maxBodyX = Math.max(0, effectiveReach - GLOVE_REACH_OFFSET)
    let targetX: number

    if (readsCorrectSide) {
      targetX = clamp(perceivedX, -maxBodyX, maxBodyX)
    } else {
      const wrongDir = perceivedX >= 0 ? -1 : 1
      targetX = wrongDir * maxBodyX * (0.55 + Math.random() * 0.4)
    }

    const diveDir =
      Math.abs(targetX - this.keeper.wx) < 0.08
        ? Math.sign(targetX || 1)
        : Math.sign(targetX - this.keeper.wx)

    const maxZ = diff.maxVerticalReach * CROSSBAR_Z
    const diveTargetZ = clamp(
      readsCorrectSide ? targetZ : 0.28 + Math.random() * 0.35,
      0.16,
      Math.max(0.2, maxZ - 0.14),
    )

    this.keeper = {
      ...this.keeper,
      diveTargetX: targetX,
      diveTargetZ,
      diveDir,
      reactionElapsed: 0,
      reactionDelay: diff.reactionDelaySec,
      diveSpeed: diff.diveSpeed * (0.9 + breedTraits.swaySpeed * 0.1),
      pose: 'idle',
      tauntElapsed: 0,
    }
  }

  private update(dt: number, elapsedSec: number): void {
    this.phaseTimer += dt
    if (this.shakeTimer > 0) this.shakeTimer = Math.max(0, this.shakeTimer - dt)
    if (this.postVibration > 0) {
      this.postVibration = Math.max(0, this.postVibration - dt * 2.5)
    }
    if (this.starburstTimer > 0) {
      this.starburstTimer = Math.max(0, this.starburstTimer - dt)
    }
    if (this.goalBadgePop > 0 && this.goalBadgePop < 1) {
      this.goalBadgePop = Math.min(1, this.goalBadgePop + dt * 5.2)
    }
    if (this.goalBadgeShrink > 0 && this.goalBadgeShrink < 1) {
      this.goalBadgeShrink = Math.min(1, this.goalBadgeShrink + dt * 7.5)
    }
    if (this.keeper.goalReactTimer > 0) {
      this.keeper.goalReactTimer = Math.max(0, this.keeper.goalReactTimer - dt)
    }
    if (this.netBulgeTimer > 0) {
      this.netBulgeTimer = Math.max(0, this.netBulgeTimer - dt)
    }
    if (this.crowdCheerTimer > 0) {
      this.crowdCheerTimer = Math.max(0, this.crowdCheerTimer - dt)
    }
    if (this.catchShakeTimer > 0) {
      this.catchShakeTimer = Math.max(0, this.catchShakeTimer - dt)
    }
    if (this.crestConvertElapsed >= 0) {
      this.crestConvertElapsed += dt
    }

    this.updateNet(dt)
    this.updateBursts(dt)

    if (this.phase === 'ready') {
      if (this.ball.spawnPop < 1) {
        this.ball.spawnPop = Math.min(1, this.ball.spawnPop + dt * 4.5)
      }
      if (this.activePointerId !== null) {
        this.chargeProgress = clamp(
          (performance.now() - this.pressStartTs) / 360,
          0,
          1,
        )
      }

      const breedTraits = BREED_TRAITS[this.rivalTeam?.breed ?? 'hound']
      const tierMult =
        this.difficulty.tier === 'legend'
          ? 2.35
          : this.difficulty.tier === 'pro'
            ? 1.5
            : 1.0
      const swayFreq = 1.9 * breedTraits.swaySpeed * tierMult
      this.keeper.wx = Math.sin(elapsedSec * swayFreq) * 0.56
      const hopPhase = Math.abs(Math.sin(elapsedSec * swayFreq * 3))
      this.keeper.hopOffset = hopPhase * 0.055
      this.keeper.wz = this.keeper.hopOffset
      this.keeper.lean = Math.cos(elapsedSec * swayFreq) * 0.09
      this.keeper.squashX = 1 + (1 - hopPhase) * 0.06
      this.keeper.squashY = 1 - (1 - hopPhase) * 0.06
      return
    }

    if (this.phase === 'flight') {
      this.updateKeeperInFlight(dt)
      this.updateBallInFlight(dt)
      return
    }

    if (this.phase === 'post_shot') {
      this.updatePostShot(dt)
      return
    }

    if (this.phase === 'game_over') {
      this.gameOverFade = Math.min(1, this.gameOverFade + dt * 1.45)
    }
  }

  private updateKeeperInFlight(dt: number): void {
    const k = this.keeper
    k.reactionElapsed += dt
    if (k.reactionElapsed < k.reactionDelay) {
      k.squashX = 1.12
      k.squashY = 0.88
      return
    }

    k.pose = 'diving'
    const dx = k.diveTargetX - k.wx
    const step = k.diveSpeed * dt
    if (Math.abs(dx) <= step) {
      k.wx = k.diveTargetX
    } else {
      k.wx += Math.sign(dx) * step
    }

    const progress = clamp((k.reactionElapsed - k.reactionDelay) / 0.26, 0, 1)
    k.wz = k.diveTargetZ * Math.sin(progress * Math.PI * 0.5) * 0.65
    const desiredLean =
      k.diveDir * clamp(Math.abs(k.diveTargetX) * 1.45, 0.25, 1.12)
    k.lean += (desiredLean - k.lean) * Math.min(1, dt * 14)
    k.squashX = 1.14
    k.squashY = 0.88
  }

  private updateBallInFlight(dt: number): void {
    const b = this.ball
    const prevWy = b.wy
    b.flightTime += dt
    const t = b.flightTime
    const T = b.flightDuration

    b.wy = t / T
    b.wx = b.vx0 * t + 0.5 * b.bendAccel * t * t
    b.wz = Math.max(0, b.vz0 * t - 0.5 * b.gravity * t * t)
    b.rotAngle += b.spinRate * dt

    if (prevWy < 0.95 && b.wy >= 0.95 && b.resolvedOutcome === 'pending') {
      if (this.checkKeeperSave(b.wx, b.wz)) {
        this.handleSave()
        return
      }
    }

    if (prevWy < 1.0 && b.wy >= 1.0 && b.resolvedOutcome === 'pending') {
      this.resolveGoalLineCrossing()
    }
  }

  private checkKeeperSave(ballX: number, ballZ: number): boolean {
    if (ballZ > CROSSBAR_Z - 0.01) return false

    const k = this.keeper
    const gloveSpan =
      GLOVE_REACH_OFFSET * (0.45 + 0.55 * Math.min(1, Math.abs(k.lean) / 0.9))
    const leadGloveX = k.wx + k.diveDir * gloveSpan
    const leadGloveZ = k.wz + 0.22 + Math.abs(k.lean) * 0.14
    const bodyZ = k.wz + 0.24

    const hitCircles = [
      {x: k.wx, z: bodyZ, r: 0.14},
      {x: leadGloveX, z: leadGloveZ, r: 0.14},
      {x: k.wx - k.diveDir * 0.13, z: bodyZ * 0.78, r: 0.12},
    ]

    const reachPadding = BALL_RADIUS_W * 0.65
    return hitCircles.some(
      c => Math.hypot(ballX - c.x, ballZ - c.z) <= c.r + reachPadding,
    )
  }

  private resolveGoalLineCrossing(): void {
    const b = this.ball
    const absX = Math.abs(b.wx)

    if (b.wz > CROSSBAR_Z + POST_THICKNESS_W * 0.65) {
      this.handleMiss('Blasted over the bar!', false)
      return
    }

    if (
      absX <= GOAL_HALF_WIDTH + POST_THICKNESS_W &&
      Math.abs(b.wz - CROSSBAR_Z) <= POST_THICKNESS_W + BALL_RADIUS_W * 0.45
    ) {
      if (b.wz < CROSSBAR_Z - 0.01) {
        this.scoreGoal(true)
      } else {
        this.handleMiss('Off the woodwork!', true)
      }
      return
    }

    if (
      b.wz <= CROSSBAR_Z + POST_THICKNESS_W &&
      Math.abs(absX - GOAL_HALF_WIDTH) <=
        POST_THICKNESS_W + BALL_RADIUS_W * 0.45
    ) {
      if (absX < GOAL_HALF_WIDTH - 0.01) {
        this.scoreGoal(true)
      } else {
        this.handleMiss('Off the woodwork!', true)
      }
      return
    }

    if (absX >= GOAL_HALF_WIDTH) {
      this.handleMiss('Wide of the post!', false)
      return
    }

    this.scoreGoal(false)
  }

  private scoreGoal(offWoodwork: boolean): void {
    const b = this.ball
    b.resolvedOutcome = 'goal'
    this.phase = 'post_shot'
    this.phaseTimer = 0

    this.streak += 1
    const beatBest = this.previousBest > 0 && this.streak > this.previousBest

    this.keeper.mood = getMoodForGoals(this.streak)
    this.keeper.pose = 'idle'
    this.keeper.lean = 0
    this.keeper.goalReactTimer =
      this.keeper.mood === 'angry' ||
      this.keeper.mood === 'wailing' ||
      this.streak % 5 === 0
        ? 0.78
        : 0.52

    // Shake card (6-8px for 0.25s), bulge net white, pop streak badge & dot at exact hit point!
    const hitWx = clamp(b.wx, -0.89, 0.89)
    const hitWz = clamp(b.wz, 0.08, 0.91)
    b.wx = hitWx
    b.wz = hitWz

    this.shakeTimer = 0.25
    this.shakeStrength = 7
    this.goalBadgeWx = clamp(hitWx, -0.78, 0.78)
    this.goalBadgeWz = clamp(hitWz, 0.22, 0.86)
    this.goalBadgePop = 0.05
    this.goalBadgeShrink = 0
    this.crowdCheerTimer = 1.2
    this.netBulgeTimer = 0.35
    this.netBulgeCenter = {wx: hitWx, wz: hitWz}
    this.impactNet(hitWx, hitWz, b.power)

    this.netDots.push({
      wx: hitWx,
      wz: hitWz,
      pendingUntil: 0.46,
    })

    this.audio.playGoalCheer(beatBest)
    if (offWoodwork) {
      this.audio.playPostClang()
      this.postVibration = 1.0
    }
    if (this.streak >= 10) {
      this.audio.playWhimper(this.streak >= 25)
    } else if (this.streak % 3 === 0) {
      this.audio.playBark()
    }

    this.callbacks.onGoalScored(this.streak)
  }

  private handleSave(): void {
    const b = this.ball
    b.resolvedOutcome = 'saved'
    this.phase = 'post_shot'
    this.phaseTimer = 0
    this.endReason = 'Saved by the keeper!'

    this.keeper.pose = 'block'
    this.keeper.tauntElapsed = 0
    this.keeper.lean = 0
    this.keeper.squashX = 1.24
    this.keeper.squashY = 0.78

    // Start on clean green pitch during initial block impact (0..0.34s),
    // then wash into #2b3a9e save-flash + starburst + crest confetti (Video #2!).
    this.saveFlashAlpha = 0
    this.saveFlashBurstFired = false
    const view = this.getCameraView()
    const hitPt = project(this.keeper.wx, 0.95, this.keeper.wz + 0.24, view)
    this.starburstPt = {x: hitPt.x, y: hitPt.y}

    this.shakeTimer = 0.28
    this.shakeStrength = 7.5
    this.audio.playCrowdOhh(true)
    this.audio.playBark()
  }

  private handleMiss(reason: RoundEndReason, hitWoodwork: boolean): void {
    const b = this.ball
    b.resolvedOutcome = 'miss'
    this.phase = 'post_shot'
    this.phaseTimer = 0
    this.endReason = reason

    this.saveFlashAlpha = 0.15
    this.saveFlashBurstFired = false
    const view = this.getCameraView()
    const goalCenter = project(0, 0.98, 0.5, view)
    this.starburstPt = {x: goalCenter.x, y: goalCenter.y}

    if (hitWoodwork) {
      this.audio.playPostClang()
      this.postVibration = 1.0
      this.shakeTimer = 0.26
      this.shakeStrength = 7
      b.deflectVx = Math.sign(b.wx || 1) * 1.1
      b.deflectVy = -0.85
      b.deflectVz = 0.7
    } else {
      this.audio.playCrowdOhh(false)
      b.deflectVx = b.vx0 * 0.6
      b.deflectVy = 0.75
      b.deflectVz = Math.max(-0.2, (b.vz0 - b.gravity * b.flightDuration) * 0.4)
    }

    if (this.streak < 10) {
      this.keeper.pose = 'taunt'
      this.keeper.tauntElapsed = 0
      this.audio.playLaughBark()
    }
  }

  private updatePostShot(dt: number): void {
    const b = this.ball
    if (b.resolvedOutcome === 'goal') {
      // Punch slightly into the back mesh and hold right at the impact point so
      // the ball morphs into its white dot at the exact pixel where it struck.
      const view = this.getCameraView()
      b.wy = Math.min(view.goalSettleWy, b.wy + dt * 0.85)
      b.rotAngle += b.spinRate * dt * 0.2

      if (this.phaseTimer >= 0.46) {
        const newestDot = this.netDots[this.netDots.length - 1]
        if (newestDot?.pendingUntil !== undefined) {
          delete newestDot.pendingUntil
        }
      }

      // Calm walk back toward center after initial goal reaction.
      if (this.phaseTimer > 0.35) {
        this.keeper.wx += (0 - this.keeper.wx) * Math.min(1, dt * 2.5)
      }

      if (this.phaseTimer >= 0.88) {
        for (const dot of this.netDots) {
          delete dot.pendingUntil
        }
        this.resetForNextKick()
      }
      return
    }

    if (b.resolvedOutcome === 'saved') {
      // Ease squash rebound back upright during block.
      this.keeper.squashX += (1 - this.keeper.squashX) * Math.min(1, dt * 8)
      this.keeper.squashY += (1 - this.keeper.squashY) * Math.min(1, dt * 8)

      // Smoothly ramp deep #2b3a9e navy wash after 0.34s sunlit block hold.
      if (this.phaseTimer >= 0.32) {
        const tintP = clamp((this.phaseTimer - 0.32) / 0.28, 0, 1)
        this.saveFlashAlpha = tintP * 0.8
        if (!this.saveFlashBurstFired && this.phaseTimer >= 0.56) {
          this.saveFlashBurstFired = true
          this.startCatchShakeAndCrestConversion()
        }
      }

      const crestSeqEnd = this.getCrestConversionEndDelay()
      const celebrationStart = 0.56 + crestSeqEnd + 0.14

      // After all net dots finish popping into team crests during the catch shake,
      // give a quick overhead glove celebration when <10 goals before Game Over.
      if (
        this.phaseTimer >= celebrationStart &&
        this.streak > 0 &&
        this.streak < 10
      ) {
        if (this.keeper.pose !== 'taunt') {
          this.keeper.pose = 'taunt'
          this.keeper.tauntElapsed = 0
          this.keeper.squashX = 1.15
          this.keeper.squashY = 0.88
          this.audio.playLaughBark()
        } else {
          this.keeper.tauntElapsed += dt
        }
        b.wz = Math.max(0.04, b.wz - dt * 1.9)
        b.wy = Math.max(0.74, b.wy - dt * 0.35)
        b.rotAngle -= dt * 6
      }

      const endDelay =
        celebrationStart + (this.streak > 0 && this.streak < 10 ? 0.42 : 0.08)
      if (this.phaseTimer >= endDelay) {
        this.enterGameOver()
      }
      return
    }

    const tintP = clamp((this.phaseTimer - 0.14) / 0.36, 0, 1)
    this.saveFlashAlpha = Math.max(this.saveFlashAlpha, tintP * 0.8)
    if (!this.saveFlashBurstFired && this.phaseTimer >= 0.2) {
      this.saveFlashBurstFired = true
      this.starburstTimer = 0.46
      this.spawnSaveConfetti(this.starburstPt.x, this.starburstPt.y)
      if (this.netDots.length > 0) {
        this.crestConvertElapsed = 0
        const step =
          this.netDots.length <= 1
            ? 0
            : Math.min(0.16, 0.72 / Math.max(1, this.netDots.length - 1))
        this.netDots.forEach((dot, idx) => {
          dot.crestDelay = idx * step
        })
      }
    }

    b.wx += b.deflectVx * dt
    b.wy += b.deflectVy * dt
    b.wz = Math.max(0, b.wz + b.deflectVz * dt)
    b.deflectVz -= 2.6 * dt
    if (b.wz <= 0 && b.deflectVz < 0) b.deflectVz = -b.deflectVz * 0.45
    b.rotAngle += dt * 12

    if (this.keeper.pose === 'taunt') {
      this.keeper.tauntElapsed += dt
    }

    const missEndDelay = Math.max(
      this.streak > 0 && this.streak < 10 ? 1.35 : 0.92,
      0.24 + this.getCrestConversionEndDelay(),
    )
    if (this.phaseTimer >= missEndDelay) {
      this.enterGameOver()
    }
  }

  private getCrestConversionEndDelay(): number {
    if (this.netDots.length === 0) return 0.42
    const lastDelay = this.netDots[this.netDots.length - 1]?.crestDelay ?? 0
    return lastDelay + 0.42
  }

  private startCatchShakeAndCrestConversion(): void {
    this.catchShakeTimer = 0.72
    this.crestConvertElapsed = 0
    this.shakeTimer = 0.26
    this.shakeStrength = 4.5
    this.audio.playBark()

    // Schedule each previously scored net dot to pop sequentially into the team crest!
    const step =
      this.netDots.length <= 1
        ? 0
        : Math.min(0.16, 0.72 / Math.max(1, this.netDots.length - 1))
    this.netDots.forEach((dot, idx) => {
      dot.crestDelay = 0.08 + idx * step
    })

    // Small starburst dot ring radiating right off the caught ball in the keeper's chest.
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * 2 * i) / 10 + 0.15
      const speed = 62 + Math.random() * 48
      this.bursts.push({
        kind: 'dot',
        x: this.starburstPt.x,
        y: this.starburstPt.y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: 2.8 + Math.random() * 1.4,
        life: 0,
        maxLife: 0.48 + Math.random() * 0.14,
        rot: 0,
        vRot: 0,
      })
    }
  }

  private enterGameOver(): void {
    this.phase = 'game_over'
    this.gameOverFade = 0
    this.saveFlashAlpha = 0.82
    this.catchShakeTimer = 0

    if (this.streak >= 10) {
      this.keeper.endingPose = 'ending_tears'
      this.audio.playWhimper(this.streak >= 25)
    } else if (this.streak === 0) {
      this.keeper.endingPose = 'ending_smug'
    } else {
      this.keeper.endingPose =
        Math.random() < 0.7 ? 'ending_strut' : 'ending_smug'
    }

    this.callbacks.onRoundEnd({streak: this.streak, reason: this.endReason})
  }

  private spawnSaveConfetti(cx: number, cy: number, longFloat = false): void {
    const count = longFloat ? 10 : 8
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35
      const speed = longFloat
        ? 55 + Math.random() * 65
        : 95 + Math.random() * 90
      this.bursts.push({
        kind: 'crest',
        x: cx,
        y: cy,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - (longFloat ? 25 : 55),
        size: longFloat ? 14 + Math.random() * 3 : 13 + Math.random() * 4,
        life: 0,
        maxLife: longFloat ? 4.2 : 0.95 + Math.random() * 0.3,
        rot: 0,
        vRot: (Math.random() - 0.5) * (longFloat ? 1.5 : 4),
        floatMode: longFloat,
      })
    }
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2
      const speed = 70 + Math.random() * 140
      this.bursts.push({
        kind: 'dot',
        x: cx,
        y: cy,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 45,
        size: 3 + Math.random() * 3.5,
        life: 0,
        maxLife: 0.78 + Math.random() * 0.35,
        rot: 0,
        vRot: 0,
      })
    }
  }

  private impactNet(wx: number, wz: number, power: number): void {
    const gridScaleX = (this.netCols - 1) / 16
    const gridScaleY = (this.netRows - 1) / 7
    const uCenter =
      ((wx + GOAL_HALF_WIDTH) / (2 * GOAL_HALF_WIDTH)) * (this.netCols - 1)
    const vCenter = (1 - clamp(wz / CROSSBAR_Z, 0, 1)) * (this.netRows - 1)
    const strength = 100 + power * 95

    for (let r = 0; r < this.netRows; r++) {
      for (let c = 0; c < this.netCols; c++) {
        if (c === 0 || c === this.netCols - 1 || r === 0) continue
        const dx = (c - uCenter) / gridScaleX
        const dy = (r - vCenter) / gridScaleY
        const normDist = Math.hypot(dx, dy)
        if (normDist > 5.5) continue
        const falloff = Math.exp(-normDist * 0.45)
        const node = this.netNodes[r * this.netCols + c]
        if (!node) continue
        node.vy -= strength * falloff * 0.75
        node.vx += dx * strength * falloff * 0.22
      }
    }
  }

  private updateNet(dt: number): void {
    const stiffness = 145
    const damping = 7.6
    for (let r = 0; r < this.netRows; r++) {
      for (let c = 0; c < this.netCols; c++) {
        const node = this.netNodes[r * this.netCols + c]
        if (!node) continue
        if (c === 0 || c === this.netCols - 1 || r === 0) {
          node.dx = 0
          node.dy = 0
          continue
        }
        const ax = -stiffness * node.dx - damping * node.vx
        const ay = -stiffness * node.dy - damping * node.vy
        node.vx += ax * dt
        node.vy += ay * dt
        node.dx += node.vx * dt
        node.dy += node.vy * dt
      }
    }
  }

  private updateBursts(dt: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]
      if (!b) continue
      b.life += dt
      if (b.life >= b.maxLife) {
        this.bursts.splice(i, 1)
        continue
      }
      b.x += b.vx * dt
      b.y += b.vy * dt
      if (b.floatMode) {
        const damp = Math.exp(-3.4 * dt)
        b.vx *= damp
        b.vy = b.vy * damp + Math.sin(b.life * 4.5 + b.x) * 8 * dt
      } else {
        b.vy += 240 * dt
      }
      b.rot += b.vRot * dt
    }
  }

  // ---------------------------------------------------------------------------
  // Rendering (Reference Layout Alignment)
  // ---------------------------------------------------------------------------

  /** Renders the live shooting pitch blurred behind a dark dusk scrim for team selection. */
  renderBlurredShootingBackdrop(
    targetCanvas: HTMLCanvasElement,
    elapsedSec: number,
  ): void {
    const tCtx = targetCanvas.getContext('2d')
    const cw = targetCanvas.width
    const ch = targetCanvas.height
    if (!tCtx || cw <= 0 || ch <= 0) return

    const layout = getStageLayout(cw, ch)
    const view = getCameraView(layout.stageH)
    this.ensureNetGrid(view)

    tCtx.save()
    tCtx.setTransform(1, 0, 0, 1, 0, 0)
    tCtx.fillStyle = '#122c24'
    tCtx.fillRect(0, 0, cw, ch)

    const bleedX = 320

    tCtx.save()
    tCtx.filter = 'blur(5px)'
    tCtx.translate(layout.offsetX, layout.offsetY)
    tCtx.scale(layout.scale, layout.scale)
    tCtx.beginPath()
    tCtx.rect(-bleedX, -20, STAGE_W + bleedX * 2, layout.stageH + 40)
    tCtx.clip()

    this.drawTopCrowdAndHoarding(bleedX, elapsedSec, view, tCtx)
    this.drawPitch(bleedX, view, tCtx)
    this.drawPerspectiveNetAndGoal(view, tCtx)
    tCtx.restore()

    // Subtle dark stadium dusk veil matching the Join screen reference frames.
    const scrim = tCtx.createLinearGradient(0, 0, 0, ch)
    scrim.addColorStop(0, 'rgba(13, 24, 52, 0.62)')
    scrim.addColorStop(0.55, 'rgba(14, 42, 28, 0.56)')
    scrim.addColorStop(1, 'rgba(10, 36, 20, 0.68)')
    tCtx.fillStyle = scrim
    tCtx.fillRect(0, 0, cw, ch)
    tCtx.restore()
  }

  private render(elapsedSec: number): void {
    this.resize()
    const {ctx} = this
    const cw = this.canvas.width
    const ch = this.canvas.height
    if (cw <= 0 || ch <= 0) return

    const layout = getStageLayout(cw, ch)
    const view = getCameraView(layout.stageH)
    this.ensureNetGrid(view)

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = this.saveFlashAlpha > 0 ? '#2b3a9e' : '#3a9d3f'
    ctx.fillRect(0, 0, cw, ch)

    let shakeX = 0
    let shakeY = 0
    if (this.shakeTimer > 0) {
      const mag = this.shakeStrength * (this.shakeTimer / 0.28)
      shakeX = (Math.random() - 0.5) * 2 * mag
      shakeY = (Math.random() - 0.5) * 2 * mag
    }

    ctx.translate(
      layout.offsetX + shakeX * layout.scale,
      layout.offsetY + shakeY * layout.scale,
    )
    ctx.scale(layout.scale, layout.scale)

    // Allow horizontal bleed across wider inline containers without hard crop seams.
    const bleedX = 320
    ctx.beginPath()
    ctx.rect(-bleedX, 0, STAGE_W + bleedX * 2, layout.stageH)
    ctx.clip()

    this.drawTopCrowdAndHoarding(bleedX, elapsedSec, view)
    this.drawPitch(bleedX, view)
    this.drawPerspectiveNetAndGoal(view)
    if (this.crestConvertElapsed < 0) {
      this.drawNetScoredDots(elapsedSec, view)
    }

    if (this.phase !== 'game_over' && this.catchShakeTimer <= 0) {
      this.drawGoalStreakBadge(view)
      this.drawInPlayKeeper(elapsedSec, view)
      this.drawSwipeStreakAndRing(view)
      if (this.keeper.pose !== 'block') {
        this.drawPerspectiveBall(view)
      }
    }

    // Save flash deep navy #2b3a9e tint with faint crowd & goal silhouette visible behind.
    if (this.saveFlashAlpha > 0) {
      ctx.fillStyle = `rgba(43, 58, 158, ${this.saveFlashAlpha})`
      ctx.fillRect(-bleedX, 0, STAGE_W + bleedX * 2, layout.stageH)

      ctx.save()
      ctx.globalAlpha = 0.14
      this.drawCrowdCirclesOnly(elapsedSec, view)
      ctx.restore()

      // Faint goal silhouette in pale navy so the pitch structure reads through the tint!
      ctx.save()
      ctx.globalAlpha = 0.18
      this.drawGoalSilhouetteOnly(view)
      ctx.restore()
    }

    // During post-catch navy wash, draw the shaking keeper hugging the ball AND
    // each net dot popping into the team's symbol right on top of the indigo backdrop.
    if (this.phase !== 'game_over' && this.catchShakeTimer > 0) {
      this.drawCatchShakeKeeper(elapsedSec, view)
    }
    if (this.crestConvertElapsed >= 0) {
      this.drawNetScoredDots(elapsedSec, view)
    }

    this.drawStarburstAndConfetti()

    if (this.phase === 'game_over') {
      this.drawGameOverStage(elapsedSec, view)
    }

    ctx.restore()
  }

  private drawCrowdCirclesOnly(
    elapsedSec: number,
    view: CameraView,
    ctx: CanvasRenderingContext2D = this.ctx,
  ): void {
    const pitchTopY = project(0, view.pitchEndWy, 0, view).y
    const hoardingTopY = pitchTopY - view.hoardingHeightPx
    const cheer = clamp(this.crowdCheerTimer / 0.85, 0, 1)
    ctx.save()
    ctx.beginPath()
    ctx.rect(-360, 0, STAGE_W + 720, hoardingTopY)
    ctx.clip()
    ctx.filter = 'blur(5px)'
    for (let i = 0; i < CROWD_BOKEH.length; i++) {
      const b = CROWD_BOKEH[i]
      if (!b) continue
      const idleSwayY = Math.sin(elapsedSec * 1.4 + i * 0.9) * 0.9
      const goalJumpY =
        cheer > 0
          ? -Math.abs(Math.sin(elapsedSec * 16 + i * 1.25)) * 6.5 * cheer
          : 0
      const goalSwayX =
        cheer > 0 ? Math.cos(elapsedSec * 10 + i * 1.55) * 2.4 * cheer : 0
      const radiusBoost =
        cheer > 0
          ? 1 + Math.abs(Math.sin(elapsedSec * 14 + i)) * 0.14 * cheer
          : 1
      const depthFade = 1 - b.ny * 0.25

      ctx.globalAlpha = 0.78 * depthFade
      ctx.fillStyle = b.color
      ctx.beginPath()
      ctx.arc(
        b.nx * STAGE_W + goalSwayX,
        b.ny * hoardingTopY + idleSwayY + goalJumpY,
        b.r * radiusBoost,
        0,
        Math.PI * 2,
      )
      ctx.fill()
    }
    ctx.restore()
  }

  private drawTopCrowdAndHoarding(
    bleedX: number,
    elapsedSec: number,
    view: CameraView,
    ctx: CanvasRenderingContext2D = this.ctx,
  ): void {
    const pitchTopY = project(0, view.pitchEndWy, 0, view).y
    const hoardingTopY = pitchTopY - view.hoardingHeightPx

    // Distant warm golden bokeh stadium stands well behind the far goal apron.
    const crowdGrad = ctx.createLinearGradient(0, 0, 0, hoardingTopY)
    crowdGrad.addColorStop(0, '#c8a876')
    crowdGrad.addColorStop(0.55, '#b89764')
    crowdGrad.addColorStop(1, '#ab8b5a')
    ctx.fillStyle = crowdGrad
    ctx.fillRect(-bleedX, 0, STAGE_W + bleedX * 2, hoardingTopY)

    // Fine distant seating tiers so the stands read far away behind the goalnet.
    ctx.fillStyle = 'rgba(110, 79, 38, 0.09)'
    for (let y = 12; y < hoardingTopY - 4; y += 11) {
      ctx.fillRect(-bleedX, y, STAGE_W + bleedX * 2, 4)
    }
    this.drawCrowdCirclesOnly(elapsedSec, view, ctx)

    // Warm atmospheric distance haze separating the far stadium stands from the field.
    const hazeTop = Math.max(0, hoardingTopY - 82)
    const hazeGrad = ctx.createLinearGradient(0, hazeTop, 0, hoardingTopY)
    hazeGrad.addColorStop(0, 'rgba(241, 224, 185, 0)')
    hazeGrad.addColorStop(1, 'rgba(241, 224, 185, 0.34)')
    ctx.fillStyle = hazeGrad
    ctx.fillRect(-bleedX, hazeTop, STAGE_W + bleedX * 2, hoardingTopY - hazeTop)

    // Distant stadium celebration camera flashes when a goal lands.
    if (ctx === this.ctx && this.crowdCheerTimer > 0) {
      const cheerAlpha = clamp(this.crowdCheerTimer / 0.9, 0, 1) * 0.55
      const flashBand = Math.max(24, Math.round(hoardingTopY - 36))
      ctx.save()
      ctx.globalAlpha = cheerAlpha
      ctx.fillStyle = '#fff9db'
      for (let i = 0; i < 6; i++) {
        const twinkle = Math.sin(elapsedSec * 18 + i * 2.3)
        if (twinkle <= 0.1) continue
        const sx = (-0.08 + i * 0.23) * STAGE_W
        const sy = 18 + ((i * 29) % flashBand)
        ctx.beginPath()
        ctx.arc(sx, sy, 2.2 + twinkle * 1.6, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
    }

    // Small, far perimeter hoarding along the distant boundary of the stadium turf.
    ctx.fillStyle = '#e4d5b6'
    ctx.fillRect(
      -bleedX,
      hoardingTopY,
      STAGE_W + bleedX * 2,
      view.hoardingHeightPx,
    )
    ctx.fillStyle = '#f2e7d0'
    ctx.fillRect(-bleedX, hoardingTopY, STAGE_W + bleedX * 2, 1.5)
    ctx.fillStyle = 'rgba(156, 128, 88, 0.28)'
    for (let x = -bleedX; x <= STAGE_W + bleedX; x += 42) {
      ctx.fillRect(x, hoardingTopY + 1.5, 1, view.hoardingHeightPx - 1.5)
    }
    ctx.fillStyle = 'rgba(26, 42, 107, 0.1)'
    ctx.fillRect(-bleedX, pitchTopY - 1.5, STAGE_W + bleedX * 2, 1.5)
  }

  private drawPitch(
    bleedX: number,
    view: CameraView,
    ctx: CanvasRenderingContext2D = this.ctx,
  ): void {
    const pitchTopY = project(0, view.pitchEndWy, 0, view).y

    // Bright chartreuse-lime turf with perspective diagonal mowing stripes.
    ctx.fillStyle = '#73aa09'
    ctx.fillRect(
      -bleedX,
      pitchTopY,
      STAGE_W + bleedX * 2,
      view.stageH - pitchTopY,
    )

    ctx.save()
    ctx.beginPath()
    ctx.rect(-bleedX, pitchTopY, STAGE_W + bleedX * 2, view.stageH - pitchTopY)
    ctx.clip()

    ctx.fillStyle = '#84be13'
    const stripeStepW = 0.36
    const stripeW = 0.18
    const diagSkew = -0.78
    const targetBottomY = view.stageH + 24
    const denom = Math.max(1, targetBottomY - view.horizonY)
    const factor =
      (view.goalHeightPx * CAMERA_HEIGHT_Z * (1 + view.depthScale)) / denom
    const nearWy = Math.max(-0.38, (factor - 1) / view.depthScale)

    for (let wx = -11.5; wx <= 11.5; wx += stripeStepW) {
      const fL = project(wx, view.pitchEndWy, 0, view)
      const fR = project(wx + stripeW, view.pitchEndWy, 0, view)
      const nR = project(wx + stripeW + diagSkew, nearWy, 0, view)
      const nL = project(wx + diagSkew, nearWy, 0, view)
      ctx.beginPath()
      ctx.moveTo(fL.x, fL.y)
      ctx.lineTo(fR.x, fR.y)
      ctx.lineTo(nR.x, nR.y)
      ctx.lineTo(nL.x, nL.y)
      ctx.closePath()
      ctx.fill()
    }

    // Subtle sunlit distance haze across the far turf apron in front of the hoarding.
    const farTurfHaze = ctx.createLinearGradient(
      0,
      pitchTopY,
      0,
      pitchTopY + 34,
    )
    farTurfHaze.addColorStop(0, 'rgba(232, 244, 188, 0.24)')
    farTurfHaze.addColorStop(1, 'rgba(232, 244, 188, 0)')
    ctx.fillStyle = farTurfHaze
    ctx.fillRect(-bleedX, pitchTopY, STAGE_W + bleedX * 2, 34)
    ctx.restore()

    // Bright sunlit grass inside the goal footprint + lighter goal-line band.
    const fBL = project(-GOAL_HALF_WIDTH, 1.0, 0, view)
    const fBR = project(GOAL_HALF_WIDTH, 1.0, 0, view)
    const bBL = project(-GOAL_HALF_WIDTH, view.backNetWy, 0, view)
    const bBR = project(GOAL_HALF_WIDTH, view.backNetWy, 0, view)
    ctx.fillStyle = '#9cd11b'
    ctx.beginPath()
    ctx.moveTo(fBL.x, fBL.y)
    ctx.lineTo(bBL.x, bBL.y)
    ctx.lineTo(bBR.x, bBR.y)
    ctx.lineTo(fBR.x, fBR.y)
    ctx.closePath()
    ctx.fill()

    const gl = project(0, 1.0, 0, view)
    ctx.fillStyle = '#8ac715'
    ctx.fillRect(-bleedX, gl.y - 3, STAGE_W + bleedX * 2, 8)

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.moveTo(-bleedX, gl.y)
    ctx.lineTo(STAGE_W + bleedX, gl.y)
    ctx.stroke()

    const spot = project(0, 0, 0, view)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)'
    ctx.beginPath()
    ctx.ellipse(spot.x, spot.y + 5, 11, 4, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  private drawPerspectiveNetAndGoal(
    view: CameraView,
    ctx: CanvasRenderingContext2D = this.ctx,
  ): void {
    const vibX =
      ctx === this.ctx && this.postVibration > 0
        ? Math.sin(performance.now() * 0.08) * 3 * this.postVibration
        : 0

    const fBL = project(-GOAL_HALF_WIDTH, 1.0, 0, view)
    const fTL = project(-GOAL_HALF_WIDTH, 1.0, CROSSBAR_Z, view)
    const fBR = project(GOAL_HALF_WIDTH, 1.0, 0, view)
    const fTR = project(GOAL_HALF_WIDTH, 1.0, CROSSBAR_Z, view)

    const bBL = project(-GOAL_HALF_WIDTH, view.backNetWy, 0, view)
    const bTL = project(-GOAL_HALF_WIDTH, view.backNetWy, CROSSBAR_Z, view)
    const bBR = project(GOAL_HALF_WIDTH, view.backNetWy, 0, view)
    const bTR = project(GOAL_HALF_WIDTH, view.backNetWy, CROSSBAR_Z, view)

    // Subtle shadowed goal mouth & back-wall depth shading for crisp net contrast.
    ctx.fillStyle = 'rgba(26, 42, 107, 0.16)'
    ctx.beginPath()
    ctx.moveTo(fTL.x, fTL.y)
    ctx.lineTo(fTR.x, fTR.y)
    ctx.lineTo(fBR.x, fBR.y)
    ctx.lineTo(fBL.x, fBL.y)
    ctx.closePath()
    ctx.fill()

    ctx.fillStyle = 'rgba(26, 42, 107, 0.08)'
    ctx.beginPath()
    ctx.moveTo(bTL.x, bTL.y)
    ctx.lineTo(bTR.x, bTR.y)
    ctx.lineTo(bBR.x, bBR.y)
    ctx.lineTo(bBL.x, bBL.y)
    ctx.closePath()
    ctx.fill()

    // White net bulge highlight where the ball lands!
    if (this.netBulgeTimer > 0) {
      const alpha = (this.netBulgeTimer / 0.35) * 0.82
      const bp = project(
        this.netBulgeCenter.wx,
        view.backNetWy - 0.01,
        this.netBulgeCenter.wz,
        view,
      )
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`
      ctx.beginPath()
      ctx.arc(bp.x, bp.y, 38, 0, Math.PI * 2)
      ctx.fill()
    }

    // Fine orthogonal square mesh across back net, side nets, and roof net.
    const nodePt = (r: number, c: number) => {
      const u = c / (this.netCols - 1)
      const v = r / (this.netRows - 1)
      const wx = -GOAL_HALF_WIDTH + u * 2 * GOAL_HALF_WIDTH
      const wz = (1 - v) * CROSSBAR_Z
      const base = project(wx, view.backNetWy, wz, view)
      const node = this.netNodes[r * this.netCols + c]
      return {x: base.x + (node?.dx ?? 0), y: base.y + (node?.dy ?? 0)}
    }

    ctx.strokeStyle = 'rgba(255, 252, 224, 0.62)'
    ctx.lineWidth = 0.9
    ctx.beginPath()

    // Side-net horizontal cords connecting front posts to back-net corners.
    for (let r = 0; r < this.netRows; r++) {
      const t = r / (this.netRows - 1)
      const leftBack = nodePt(r, 0)
      ctx.moveTo(lerp(fTL.x, fBL.x, t), lerp(fTL.y, fBL.y, t))
      ctx.lineTo(leftBack.x, leftBack.y)

      const rightBack = nodePt(r, this.netCols - 1)
      ctx.moveTo(lerp(fTR.x, fBR.x, t), lerp(fTR.y, fBR.y, t))
      ctx.lineTo(rightBack.x, rightBack.y)
    }

    // Side-net vertical depth lines & matching roof cross-lines in true 3D depth.
    for (let j = 1; j < this.netDepthCols; j++) {
      const wy = lerp(1.0, view.backNetWy, j / this.netDepthCols)
      const lTop = project(-GOAL_HALF_WIDTH, wy, CROSSBAR_Z, view)
      const lBot = project(-GOAL_HALF_WIDTH, wy, 0, view)
      const rTop = project(GOAL_HALF_WIDTH, wy, CROSSBAR_Z, view)
      const rBot = project(GOAL_HALF_WIDTH, wy, 0, view)

      ctx.moveTo(lTop.x, lTop.y)
      ctx.lineTo(lBot.x, lBot.y)
      ctx.moveTo(rTop.x, rTop.y)
      ctx.lineTo(rBot.x, rBot.y)
      ctx.moveTo(lTop.x, lTop.y)
      ctx.lineTo(rTop.x, rTop.y)
    }

    // Back-net orthogonal square grid.
    for (let r = 0; r < this.netRows; r++) {
      for (let c = 0; c < this.netCols; c++) {
        const p = nodePt(r, c)
        if (c < this.netCols - 1) {
          const right = nodePt(r, c + 1)
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(right.x, right.y)
        }
        if (r < this.netRows - 1) {
          const down = nodePt(r + 1, c)
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(down.x, down.y)
        }
      }
    }

    // Roof mesh lines from crossbar to top edge of back net.
    for (let c = 0; c < this.netCols; c++) {
      const u = c / (this.netCols - 1)
      const front = project(
        -GOAL_HALF_WIDTH + u * 2 * GOAL_HALF_WIDTH,
        1.0,
        CROSSBAR_Z,
        view,
      )
      const back = nodePt(0, c)
      ctx.moveTo(front.x, front.y)
      ctx.lineTo(back.x, back.y)
    }
    ctx.stroke()

    // Crisp outer boundary cords framing the 3D net box.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(bTL.x, bTL.y)
    ctx.lineTo(bTR.x, bTR.y)
    ctx.lineTo(bBR.x, bBR.y)
    ctx.lineTo(bBL.x, bBL.y)
    ctx.closePath()
    ctx.moveTo(fTL.x, fTL.y)
    ctx.lineTo(bTL.x, bTL.y)
    ctx.moveTo(fTR.x, fTR.y)
    ctx.lineTo(bTR.x, bTR.y)
    ctx.moveTo(fBL.x, fBL.y)
    ctx.lineTo(bBL.x, bBL.y)
    ctx.moveTo(fBR.x, fBR.y)
    ctx.lineTo(bBR.x, bBR.y)
    ctx.stroke()

    // Thick white rounded goalposts & crossbar (matching Reference #3-#5!).
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = 'rgba(26, 42, 107, 0.14)'
    ctx.lineWidth = 11.5
    ctx.beginPath()
    ctx.moveTo(fBL.x + vibX, fBL.y)
    ctx.lineTo(fTL.x + vibX, fTL.y)
    ctx.lineTo(fTR.x + vibX, fTR.y)
    ctx.lineTo(fBR.x + vibX, fBR.y)
    ctx.stroke()

    ctx.strokeStyle = '#f5f4ee'
    ctx.lineWidth = 9.5
    ctx.beginPath()
    ctx.moveTo(fBL.x + vibX, fBL.y)
    ctx.lineTo(fTL.x + vibX, fTL.y)
    ctx.lineTo(fTR.x + vibX, fTR.y)
    ctx.lineTo(fBR.x + vibX, fBR.y)
    ctx.stroke()
  }

  private drawGoalSilhouetteOnly(view: CameraView): void {
    const {ctx} = this
    const fBL = project(-GOAL_HALF_WIDTH, 1.0, 0, view)
    const fTL = project(-GOAL_HALF_WIDTH, 1.0, CROSSBAR_Z, view)
    const fBR = project(GOAL_HALF_WIDTH, 1.0, 0, view)
    const fTR = project(GOAL_HALF_WIDTH, 1.0, CROSSBAR_Z, view)

    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 8
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(fBL.x, fBL.y)
    ctx.lineTo(fTL.x, fTL.y)
    ctx.lineTo(fTR.x, fTR.y)
    ctx.lineTo(fBR.x, fBR.y)
    ctx.stroke()
  }

  private drawCatchShakeKeeper(elapsedSec: number, view: CameraView): void {
    const k = this.keeper
    const pt = project(k.wx, 0.95, k.wz, view)
    const env = clamp(this.catchShakeTimer / 0.72, 0, 1)
    const shakeX = Math.sin(elapsedSec * 58) * 5.2 * env
    const shakeY = Math.cos(elapsedSec * 44) * 1.4 * env
    const opts = {
      breed: this.rivalTeam?.breed ?? 'hound',
      kitColor: this.rivalTeam?.color ?? '#19b5a5',
      pose: k.pose,
      mood: k.mood,
      lean: k.lean,
      squashX: 1 + Math.sin(elapsedSec * 40) * 0.04 * env,
      squashY: 1 - Math.sin(elapsedSec * 40) * 0.04 * env,
      timeSec: elapsedSec,
      tauntElapsed: k.tauntElapsed,
      goalReact: k.goalReactTimer,
      diveDir: k.diveDir,
      tintIndigo: true,
      showBall: true,
    }

    // Translucent motion-blur echo ghost during catch shudder (Video #6 Row 1 col 2-3!).
    if (Math.abs(shakeX) > 1.1) {
      this.ctx.save()
      this.ctx.globalAlpha = 0.34 * env
      drawDogKeeper(
        this.ctx,
        pt.x - shakeX * 1.35,
        pt.y - shakeY,
        view.keeperScale,
        opts,
      )
      this.ctx.restore()
    }

    drawDogKeeper(
      this.ctx,
      pt.x + shakeX,
      pt.y + shakeY,
      view.keeperScale,
      opts,
    )

    // Brief white sheen flash pulse right as the caught ball shudders.
    const pulseWave = Math.max(
      0,
      Math.sin(this.crestConvertElapsed * Math.PI * 5),
    )
    if (this.crestConvertElapsed >= 0 && this.crestConvertElapsed < 0.38) {
      this.ctx.save()
      this.ctx.globalAlpha = 0.28 * pulseWave * env
      this.ctx.fillStyle = '#ffffff'
      this.ctx.beginPath()
      this.ctx.ellipse(pt.x + shakeX, pt.y - 34, 34, 42, 0, 0, Math.PI * 2)
      this.ctx.fill()
      this.ctx.restore()
    }
  }

  private drawNetScoredDots(elapsedSec: number, view: CameraView): void {
    const {ctx} = this
    const converting = this.crestConvertElapsed >= 0

    for (const dot of this.netDots) {
      if (
        dot.pendingUntil !== undefined &&
        !(
          this.phase === 'post_shot' &&
          this.ball.resolvedOutcome === 'goal' &&
          this.phaseTimer >= dot.pendingUntil
        )
      ) {
        continue
      }

      const dotPos = getBallStagePos(dot.wx, view.goalSettleWy, dot.wz, view)

      if (!converting || !this.yourTeam) {
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(dotPos.x, dotPos.y, 4.6, 0, Math.PI * 2)
        ctx.fill()
        continue
      }

      const localT = this.crestConvertElapsed - (dot.crestDelay ?? 0)
      if (localT < 0) {
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(dotPos.x, dotPos.y, 4.6, 0, Math.PI * 2)
        ctx.fill()
        continue
      }

      // 1. Bright cream/white flash disc expanding cleanly at the exact goal spot!
      if (localT < 0.24) {
        const flashP = localT / 0.24
        const flashR =
          5 + Math.sin(Math.min(1, flashP * 1.4) * (Math.PI / 2)) * 10
        ctx.save()
        ctx.globalAlpha = 1 - flashP
        ctx.fillStyle = '#fff9d6'
        ctx.beginPath()
        ctx.arc(dotPos.x, dotPos.y, flashR, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // 2. Ring of 8 crisp white sparkle dots bursting radially outward (Video #6 Rows 2-4!).
      if (localT < 0.42) {
        const sparkP = localT / 0.42
        const ringR = 13 + easeOutBack(Math.min(1, sparkP)) * 14
        ctx.save()
        ctx.globalAlpha = clamp(1 - sparkP ** 1.3, 0, 1)
        ctx.fillStyle = '#ffffff'
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI * 2) / 8 + 0.2
          ctx.beginPath()
          ctx.arc(
            dotPos.x + Math.cos(a) * ringR,
            dotPos.y + Math.sin(a) * ringR,
            2.1,
            0,
            Math.PI * 2,
          )
          ctx.fill()
        }
        ctx.restore()
      }

      // 3. Team's round crest popping right where the goal hit!
      if (localT >= 0.04) {
        const popT = clamp((localT - 0.04) / 0.22, 0, 1)
        const crestR = 13.5 * clamp(easeOutBack(popT), 0.15, 1.18)
        drawRoundCrest(ctx, dotPos.x, dotPos.y, crestR, this.yourTeam)
        if (this.streak >= 10 && popT >= 1 && dot === this.netDots[0]) {
          const pulse = 0.75 + Math.sin(elapsedSec * 7) * 0.25
          drawFourPointSparkle(
            ctx,
            dotPos.x - 16,
            dotPos.y - 14,
            7 * pulse,
            '#ffc83d',
          )
        }
      }
    }
  }

  private drawGoalStreakBadge(view: CameraView): void {
    if (this.streak <= 0) return
    const {ctx} = this
    const popScale = this.goalBadgePop < 1 ? easeOutBack(this.goalBadgePop) : 1
    const shrinkScale =
      this.goalBadgeShrink > 0 ? Math.max(0, 1 - this.goalBadgeShrink) : 1
    const badgeScale = popScale * shrinkScale
    if (badgeScale <= 0.04) return

    const pt = getBallStagePos(
      this.goalBadgeWx,
      view.goalSettleWy,
      this.goalBadgeWz,
      view,
    )

    ctx.save()
    ctx.translate(pt.x, pt.y)
    ctx.scale(badgeScale, badgeScale)

    // Flat circular badge in team color with bold white number right at scoring spot (Video #3)!
    ctx.fillStyle = this.yourTeam?.color ?? '#f4402c'
    ctx.beginPath()
    ctx.arc(0, 0, 21, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#ffffff'
    ctx.font = '800 20px "Fredoka", "Nunito", ui-rounded, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`${this.streak}`, 0, 1)

    ctx.restore()
  }

  private drawInPlayKeeper(elapsedSec: number, view: CameraView): void {
    const k = this.keeper
    const pt = project(k.wx, 0.95, k.wz, view)
    drawDogKeeper(this.ctx, pt.x, pt.y, view.keeperScale, {
      breed: this.rivalTeam?.breed ?? 'hound',
      kitColor: this.rivalTeam?.color ?? '#19b5a5',
      pose: k.pose,
      mood: k.mood,
      lean: k.lean,
      squashX: k.squashX,
      squashY: k.squashY,
      timeSec: elapsedSec,
      tauntElapsed: k.tauntElapsed,
      goalReact: k.goalReactTimer,
      diveDir: k.diveDir,
      showBall: k.pose === 'block',
    })

    // Crisp impact sparks around the chest-pinned block (Video #2 Row 2 col 5).
    if (
      k.pose === 'block' &&
      this.phase === 'post_shot' &&
      this.phaseTimer < 0.25
    ) {
      const {ctx} = this
      const progress = this.phaseTimer / 0.25
      ctx.save()
      ctx.translate(pt.x, pt.y - 33 * view.keeperScale)
      ctx.globalAlpha = 1 - progress
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 2.6
      ctx.lineCap = 'round'
      for (const angle of [-2.4, -0.7, 0.4, 2.7]) {
        const r1 = 22 + progress * 10
        const r2 = r1 + 8
        ctx.beginPath()
        ctx.moveTo(Math.cos(angle) * r1, Math.sin(angle) * r1)
        ctx.lineTo(Math.cos(angle) * r2, Math.sin(angle) * r2)
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  private drawSwipeStreakAndRing(view: CameraView): void {
    if (this.phase !== 'ready') return
    const {ctx} = this
    const spot = project(0, 0, 0, view)
    const ballCy = spot.y - view.ballRadius * 0.45
    const teamColor = this.yourTeam?.color ?? '#f4402c'
    const ringRadius = view.ballRadius + 8.5 - this.chargeProgress * 5
    const ringWidth = 6.5 + this.chargeProgress * 3.5

    // Thick ring in your team color around the ball (Video #1!).
    const pulse =
      this.activePointerId === null
        ? Math.sin(performance.now() * 0.006) * 2.2
        : 0
    ctx.save()
    ctx.strokeStyle = teamColor
    ctx.lineWidth = ringWidth
    ctx.beginPath()
    ctx.arc(spot.x, ballCy, ringRadius + pulse, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    // Uniform-width semi-transparent drag ribbon + crisp circular tip dot (Video #1!).
    if (this.swipePoints.length >= 2) {
      const end = this.swipePoints[this.swipePoints.length - 1]
      if (end) {
        const dx = end.x - spot.x
        const dy = end.y - ballCy
        const dist = Math.hypot(dx, dy)
        const angle = Math.atan2(dy, dx)
        const len = Math.min(dist, 195)
        ctx.save()
        ctx.translate(spot.x, ballCy)
        ctx.rotate(angle)

        if (len > 8) {
          ctx.globalAlpha = 0.48
          ctx.strokeStyle = teamColor
          ctx.lineWidth = 20
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(0, 0)
          ctx.lineTo(len, 0)
          ctx.stroke()
        }

        ctx.globalAlpha = 0.94
        ctx.fillStyle = teamColor
        ctx.beginPath()
        ctx.arc(len, 0, 10, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    }
  }

  private drawPerspectiveBall(view: CameraView): void {
    const b = this.ball
    if (
      this.phase === 'post_shot' &&
      b.resolvedOutcome === 'goal' &&
      this.phaseTimer >= 0.46
    ) {
      return
    }

    const pos = getBallStagePos(b.wx, b.wy, b.wz, view)
    const shadowPt = project(b.wx, b.wy, 0, view)
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return

    // Forced-perspective huge foreground ball shrinking fast with depth (46px -> 14px)!
    const popScale =
      this.phase === 'ready' ? 0.5 + 0.5 * easeOutBack(b.spawnPop) : 1
    const goalShrink =
      this.phase === 'post_shot' &&
      b.resolvedOutcome === 'goal' &&
      this.phaseTimer >= 0.34
        ? clamp(1 - (this.phaseTimer - 0.34) / 0.12, 0.32, 1)
        : 1
    const r = Math.max(3, pos.r * popScale * goalShrink)

    const heightScale = clamp(1 - b.wz * 0.3, 0.45, 1)
    this.ctx.fillStyle = 'rgba(26, 42, 107, 0.25)'
    this.ctx.beginPath()
    this.ctx.ellipse(
      shadowPt.x,
      shadowPt.y + 6,
      r * 0.9 * heightScale,
      r * 0.3 * heightScale,
      0,
      0,
      Math.PI * 2,
    )
    this.ctx.fill()

    let squashX = 1
    let squashY = 1
    let tiltRot = b.rotAngle
    if (this.phase === 'ready' && this.swipePoints.length >= 2) {
      const end = this.swipePoints[this.swipePoints.length - 1]
      if (end) {
        const dx = end.x - pos.x
        const dy = end.y - pos.y
        const pull = clamp(Math.hypot(dx, dy) / 160, 0, 1)
        squashX = 1 + pull * 0.05
        squashY = 1 - pull * 0.04
        tiltRot = Math.atan2(dy, dx) + Math.PI / 2
      }
    }

    drawFlatSoccerBall(this.ctx, pos.x, pos.y, r, tiltRot, squashX, squashY)
  }

  private drawStarburstAndConfetti(): void {
    const {ctx} = this

    if (this.starburstTimer > 0) {
      const p = 1 - this.starburstTimer / 0.52
      const r = 26 + p * 48
      ctx.save()
      ctx.translate(this.starburstPt.x, this.starburstPt.y)
      ctx.globalAlpha = 1 - p
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      const spikes = 10
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? r : r * 0.45
        const a = (i * Math.PI) / spikes
        const x = Math.cos(a) * rad
        const y = Math.sin(a) * rad
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }

    for (const item of this.bursts) {
      const lifeRatio = item.life / item.maxLife
      const alpha = item.floatMode
        ? lifeRatio < 0.75
          ? 1
          : (1 - lifeRatio) / 0.25
        : 1 - lifeRatio
      ctx.save()
      ctx.globalAlpha = clamp(alpha, 0, 1)
      if (item.kind === 'dot') {
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(item.x, item.y, item.size, 0, Math.PI * 2)
        ctx.fill()
      } else if (this.rivalTeam) {
        const badgeTeam =
          item.floatMode && this.yourTeam ? this.yourTeam : this.rivalTeam
        ctx.translate(item.x, item.y)
        ctx.rotate(item.rot)
        drawRoundCrest(ctx, 0, 0, item.size, badgeTeam)
      }
      ctx.restore()
    }
  }

  private drawGameOverStage(elapsedSec: number, view: CameraView): void {
    const {ctx} = this
    const fade = this.gameOverFade
    const isSmugZero = this.keeper.endingPose === 'ending_smug'

    // Keeper ending pose with indigo atmosphere glaze (Videos #2, #4, #5!):
    // On streak === 0 (ending_smug), keeper stands on LEFT facing center "0" (Video #5);
    // otherwise sits/struts on RIGHT opposite stacked crests + score (Videos #2 & #4).
    const keeperX = isSmugZero
      ? 96
      : this.keeper.endingPose === 'ending_strut'
        ? 294 + Math.min(18, Math.max(0, fade - 0.35) * 28)
        : 292
    const baseKeeperY = lerp(278, 226, view.compact)
    const keeperY =
      this.keeper.endingPose === 'ending_tears' ? baseKeeperY + 6 : baseKeeperY
    const endKeeperScale = lerp(1.12, 0.96, view.compact)

    drawDogKeeper(ctx, keeperX, keeperY, endKeeperScale, {
      breed: this.rivalTeam?.breed ?? 'hound',
      kitColor: this.rivalTeam?.color ?? '#19b5a5',
      pose: this.keeper.endingPose,
      mood: this.streak >= 10 ? 'crying' : 'ready',
      lean: 0,
      squashX: 1,
      squashY: 1,
      timeSec: elapsedSec,
      diveDir: isSmugZero ? -1 : 1,
      fadeProgress: fade,
      tintIndigo: true,
      showBall: this.keeper.endingPose === 'ending_strut',
    })

    // Pure white streak numeral scales/fades in cleanly while goal-hit crests remain on net.
    const scoreReveal = clamp((fade - 0.34) / 0.38, 0, 1)
    if (scoreReveal <= 0) return

    const bounce = easeOutBack(scoreReveal)
    const scoreCx = this.streak >= 10 ? 180 : isSmugZero ? STAGE_W / 2 : 188
    const scoreY = lerp(202, 160, view.compact)

    ctx.save()
    ctx.globalAlpha = scoreReveal
    ctx.translate(scoreCx, scoreY)
    ctx.scale(bounce, bounce)
    ctx.font = '800 92px "Fredoka", "Nunito", ui-rounded, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(`${this.streak}`, 0, 0)
    ctx.restore()
  }
}

/** Computes responsive logical stage height and uniform scale so desktop inline containers keep posts edge-to-edge. */
export function getStageLayout(
  width: number,
  height: number,
): {scale: number; stageH: number; offsetX: number; offsetY: number} {
  if (width <= 0 || height <= 0) {
    return {scale: 1, stageH: STAGE_H, offsetX: 0, offsetY: 0}
  }
  const naturalH = STAGE_W * (height / width)
  const stageH = clamp(naturalH, MIN_STAGE_H, STAGE_H)
  const scale = Math.min(width / STAGE_W, height / stageH)
  const offsetX = (width - STAGE_W * scale) / 2
  const offsetY = (height - stageH * scale) / 2
  return {scale, stageH, offsetX, offsetY}
}

/** Builds camera projection parameters for a given logical stage height (`420..660`). */
export function getCameraView(stageH = STAGE_H): CameraView {
  const compact = clamp((STAGE_H - stageH) / (STAGE_H - DESKTOP_REF_H), 0, 1.15)
  const goalTopY = lerp(52, 49, compact)
  const goalHeightPx = lerp(244, 199, compact)
  const goalLineY = goalTopY + goalHeightPx
  const spotY = lerp(534.5, 362, compact)
  const depthScale = (spotY - goalLineY) / (goalHeightPx * CAMERA_HEIGHT_Z)
  // Keep back-net (~0.81) and far stadium hoarding (~0.25) contraction uniform across aspect ratios.
  const backNetWy = ((1 + depthScale) / 0.81 - 1) / depthScale
  const pitchEndWy = ((1 + depthScale) / 0.25 - 1) / depthScale
  return {
    stageH,
    compact,
    goalTopY,
    goalLineY,
    goalHeightPx,
    horizonY: goalLineY - CAMERA_HEIGHT_Z * goalHeightPx,
    depthScale,
    backNetWy,
    goalSettleWy: backNetWy - 0.05,
    pitchEndWy,
    hoardingHeightPx: lerp(13, 11, compact),
    ballRadius: lerp(FOREGROUND_BALL_R, 36, compact),
    keeperScale: 1.32 * (goalHeightPx / 244),
  }
}

/** Projects 3D pitch coordinates `(wx, wy, wz)` onto the stage from a straight front camera. */
export function project(
  wx: number,
  wy: number,
  wz: number,
  view: CameraView = DEFAULT_CAMERA_VIEW,
): {x: number; y: number; scale: number} {
  const safeWy = Math.max(-0.42, wy)
  const relScale = (1 + view.depthScale) / (1 + view.depthScale * safeWy)

  // Straight-on level camera framed tightly on the goal at CAMERA_HEIGHT_Z:
  // goal spans x = 7..383 horizontally with edge-to-edge posts.
  const x = STAGE_W / 2 + wx * GOAL_HALF_WIDTH_PX * relScale
  const y =
    view.horizonY - (wz - CAMERA_HEIGHT_Z) * view.goalHeightPx * relScale
  return {x, y, scale: relScale / (1 + view.depthScale)}
}

function getBallStagePos(
  wx: number,
  wy: number,
  wz: number,
  view: CameraView = DEFAULT_CAMERA_VIEW,
): {x: number; y: number; r: number} {
  const pt = project(wx, wy, wz, view)
  const r = view.ballRadius / (1 + view.depthScale * Math.max(0, wy))
  return {x: pt.x, y: pt.y - r * 0.45, r}
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function easeOutBack(t: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2
}

function createIdleBall(): BallState {
  return {
    wx: 0,
    wy: 0,
    wz: 0,
    vx0: 0,
    bendAccel: 0,
    vz0: 0,
    gravity: 1.85,
    flightTime: 0,
    flightDuration: 0.5,
    targetZ: 0.4,
    power: 0.7,
    bend: 0,
    rotAngle: 0,
    spinRate: 0,
    resolvedOutcome: 'pending',
    deflectVx: 0,
    deflectVy: 0,
    deflectVz: 0,
    spawnPop: 1,
  }
}

function createIdleKeeper(): KeeperState {
  return {
    wx: 0,
    wz: 0,
    hopOffset: 0,
    diveTargetX: 0,
    diveTargetZ: 0.25,
    diveDir: 1,
    lean: 0,
    squashX: 1,
    squashY: 1,
    reactionElapsed: 0,
    reactionDelay: 0.25,
    diveSpeed: 1.5,
    pose: 'idle',
    mood: 'ready',
    tauntElapsed: 0,
    goalReactTimer: 0,
    endingPose: 'ending_smug',
  }
}

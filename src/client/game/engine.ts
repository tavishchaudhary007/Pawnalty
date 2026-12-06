import type {TeamStanding} from '../../shared/api.ts'
import type {SoundEffects} from './audio.ts'
import {
  drawFourPointSparkle,
  drawRoundCrest,
  preloadTeamLogo,
} from './crests.ts'
import {
  analyzeSwipe,
  clamp,
  computeKeeperPatrolX,
  getKeeperSweepFrequency,
  OVER_BAR_POWER,
  type SwipePoint,
} from './difficulty.ts'
import {
  drawDogKeeper,
  drawFlatSoccerBall,
  getMoodForGoals,
  type KeeperMood,
  type KeeperPose,
} from './dogs.ts'
import {
  createMilestoneParade,
  drawMilestoneParade,
  type MilestoneParade,
} from './parade.ts'

export const STAGE_W = 390
export const STAGE_H = 660

const MIN_STAGE_H = 420
const DESKTOP_REF_H = 450

const GOAL_HALF_WIDTH = 1.0
const GOAL_LEFT = -GOAL_HALF_WIDTH
const GOAL_WIDTH = GOAL_HALF_WIDTH * 2
const CROSSBAR_Z = 1.0
const BALL_RADIUS_W = 0.084
const POST_THICKNESS_W = 0.055
const FOREGROUND_BALL_R = 46

// Straight-on level camera framed tightly on the goalpost at mid-goal height.
const CAMERA_HEIGHT_Z = 0.52
const GOAL_HALF_WIDTH_PX = 188
const KEEPER_HEIGHT_SCALE = 1.85
const MAX_FLIGHT_SUBSTEP_SEC = 1 / 240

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

const TILE_SHIFTS_WIDE = [-1.55, 0, 1.55] as const
const TILE_SHIFTS_SINGLE = [0] as const

const KEEPER_HIT_PARTS = [
  // Head + ears/cap.
  {cx: 0, cy: -75, rx: 22, rz: 26},
  // Torso & shoulders.
  {cx: 0, cy: -38, rx: 19, rz: 16},
  // Legs, shorts & boots.
  {cx: 0, cy: -14, rx: 21, rz: 15},
  // Left & right outstretched catch gloves.
  {cx: -38, cy: -42, rx: 10, rz: 10},
  {cx: 38, cy: -42, rx: 10, rz: 10},
] as const

type ProjectedPoint = {x: number; y: number; scale: number}
type BallStagePos = {x: number; y: number; r: number}

const POST_BLOCK_SPARK_ANGLES = [-2.4, -0.7, 0.4, 2.7] as const

const SCRATCH_PT_A: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_PT_B: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_PT_C: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_PT_D: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_BALL_POS_A: BallStagePos = {x: 0, y: 0, r: 0}
const SCRATCH_GOAL_FBL: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_FTL: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_FBR: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_FTR: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_BBL: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_BTL: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_BBR: ProjectedPoint = {x: 0, y: 0, scale: 0}
const SCRATCH_GOAL_BTR: ProjectedPoint = {x: 0, y: 0, scale: 0}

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
  soundPlayed?: boolean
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
  private readonly crowdCanvas: HTMLCanvasElement | null
  private readonly crowdCtx: CanvasRenderingContext2D | null
  private readonly crowdPadCss = 16
  private cachedDpr = 1
  private lastCrowdBlurCss = ''
  private lastPlaySkyBgKey = ''
  private readonly audio: SoundEffects
  private readonly callbacks: EngineCallbacks

  private rafId: number | null = null
  private lastTs = 0
  private loopWanted = false
  private loopPaused = false
  private pauseStartedMs = 0
  private totalPausedMs = 0

  private hasLayoutCache = false
  private cachedRectLeft = 0
  private cachedRectTop = 0
  private cachedPointerLayout = getStageLayout(0, 0)
  private cachedCanvasLayout = getStageLayout(0, 0)
  private cachedCameraView: CameraView = DEFAULT_CAMERA_VIEW

  private yourTeam!: TeamStanding
  private rivalTeam!: TeamStanding
  private previousBest = 0

  private phase: GamePhase = 'game_over'
  private streak = 0
  private phaseTimer = 0
  private shakeTimer = 0
  private shakeDuration = 0.28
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
  private catchShakeDuration = 0.86
  private crestConvertElapsed = -1
  private newHighScoreAchieved = false
  private newHighScoreScrollElapsed = 0
  private netBulgeTimer = 0
  private netBulgeCenter = {wx: 0, wz: 0.5}
  private gameOverFade = 0
  private endReason: RoundEndReason = 'Saved by the keeper!'

  private ball: BallState = createIdleBall()
  private keeper: KeeperState = createIdleKeeper()
  private keeperPatrolPhase = 0

  private activePointerId: number | null = null
  private pressStartTs = 0
  private chargeProgress = 0
  private swipePoints: SwipePoint[] = []

  private readonly netCols = 33
  private netRows = 22
  private readonly netDepthCols = 5
  private netNodes: NetNode[]
  private netBaseX = new Float64Array(0)
  private netBaseY = new Float64Array(0)
  private netBaseStageH = -1
  private cachedCrowdGrad: CanvasGradient | null = null
  private cachedCrowdTopBleed = Number.NaN
  private cachedCrowdHoardingTopY = Number.NaN
  private cachedHazeGrad: CanvasGradient | null = null
  private cachedHazeTop = Number.NaN
  private cachedHazeHoardingTopY = Number.NaN
  private cachedSurgeGrad: CanvasGradient | null = null
  private cachedSurgeHoardingTopY = Number.NaN
  private cachedFarTurfGrad: CanvasGradient | null = null
  private cachedFarTurfPitchTopY = Number.NaN
  private pitchCacheCanvas: HTMLCanvasElement | null = null
  private pitchCacheKey = ''
  private netCacheCanvas: HTMLCanvasElement | null = null
  private netCacheKey = ''
  private saveBokehCacheCanvas: HTMLCanvasElement | null = null
  private saveBokehCacheKey = ''
  private netSpringDirty = false
  private readonly netDots: NetBallDot[] = []
  private readonly netDotPool: NetBallDot[] = []
  private readonly bursts: BurstItem[] = []
  private readonly burstPool: BurstItem[] = []
  private readonly milestoneParades: MilestoneParade[] = []

  constructor(
    canvas: HTMLCanvasElement,
    audio: SoundEffects,
    callbacks: EngineCallbacks,
    crowdCanvas: HTMLCanvasElement | null = null,
  ) {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D context unavailable')
    this.canvas = canvas
    this.ctx = ctx
    this.crowdCanvas = crowdCanvas
    this.crowdCtx = crowdCanvas ? crowdCanvas.getContext('2d') : null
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
    preloadTeamLogo(opts.yourTeam.iconUrl)
    preloadTeamLogo(opts.rivalTeam.iconUrl)

    this.streak = 0
    this.shakeTimer = 0
    this.shakeDuration = 0.28
    this.shakeStrength = 0
    this.saveFlashAlpha = 0
    this.saveFlashBurstFired = false
    this.starburstTimer = 0
    this.goalBadgePop = 0
    this.goalBadgeShrink = 0
    this.goalBadgeWx = 0.42
    this.goalBadgeWz = 0.65
    this.crowdCheerTimer = 0
    this.catchShakeTimer = 0
    this.catchShakeDuration = 0.86
    this.crestConvertElapsed = -1
    this.newHighScoreAchieved = false
    this.newHighScoreScrollElapsed = 0
    this.netBulgeTimer = 0
    this.gameOverFade = 0
    this.keeperPatrolPhase = 0
    for (let i = 0; i < this.netDots.length; i++) {
      const dot = this.netDots[i]
      if (!dot) continue
      delete dot.pendingUntil
      delete dot.crestDelay
      delete dot.soundPlayed
      this.netDotPool.push(dot)
    }
    this.netDots.length = 0
    for (let i = 0; i < this.bursts.length; i++) {
      const burst = this.bursts[i]
      if (burst) this.burstPool.push(burst)
    }
    this.bursts.length = 0
    this.milestoneParades.length = 0
    this.resetNet()
    this.resetForNextKick()

    this.audio.playWhistle()
    this.resize()
    this.ensureNetGrid(this.getCameraView())
    this.loopWanted = true
    this.loopPaused = typeof document !== 'undefined' && document.hidden
    this.totalPausedMs = 0
    this.pauseStartedMs = this.loopPaused ? performance.now() : 0
    if (!this.loopPaused) {
      this.startLoop()
    }
    this.render(performance.now() / 1000)
  }

  private getCameraView(): CameraView {
    if (!this.hasLayoutCache) {
      this.resize()
    }
    return this.canvas.width > 0 && this.canvas.height > 0
      ? this.cachedCameraView
      : DEFAULT_CAMERA_VIEW
  }

  private ensureNetGrid(view: CameraView): void {
    const desiredRows = Math.max(
      12,
      Math.round(
        1 + (this.netCols - 1) * (view.goalHeightPx / (GOAL_HALF_WIDTH_PX * 2)),
      ),
    )
    if (desiredRows !== this.netRows) {
      this.netRows = desiredRows
      this.netNodes = Array.from({length: this.netCols * this.netRows}, () => ({
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0,
      }))
      this.netBaseStageH = -1
    }
    const neededLen = this.netCols * this.netRows
    if (this.netBaseX.length !== neededLen) {
      this.netBaseX = new Float64Array(neededLen)
      this.netBaseY = new Float64Array(neededLen)
      this.netBaseStageH = -1
    }
    if (this.netBaseStageH !== view.stageH) {
      this.netBaseStageH = view.stageH
      for (let r = 0; r < this.netRows; r++) {
        const v = r / (this.netRows - 1)
        const wz = (1 - v) * CROSSBAR_Z
        for (let c = 0; c < this.netCols; c++) {
          const u = c / (this.netCols - 1)
          const wx = -GOAL_HALF_WIDTH + u * 2 * GOAL_HALF_WIDTH
          projectInto(wx, view.backNetWy, wz, view, SCRATCH_PT_A)
          const idx = r * this.netCols + c
          this.netBaseX[idx] = SCRATCH_PT_A.x
          this.netBaseY[idx] = SCRATCH_PT_A.y
        }
      }
    }
  }

  stop(): void {
    this.loopWanted = false
    this.loopPaused = false
    this.pauseStartedMs = 0
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.activePointerId = null
    this.swipePoints = []
  }

  /** Pauses or resumes the animation loop cleanly when tab visibility changes. */
  setPaused(paused: boolean): void {
    if (paused === this.loopPaused) return
    this.loopPaused = paused
    if (paused) {
      this.pauseStartedMs = performance.now()
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId)
        this.rafId = null
      }
      this.activePointerId = null
      this.swipePoints = []
      this.chargeProgress = 0
      return
    }
    if (this.pauseStartedMs > 0) {
      this.totalPausedMs += performance.now() - this.pauseStartedMs
      this.pauseStartedMs = 0
    }
    if (this.loopWanted) {
      this.lastTs = performance.now()
      this.startLoop()
    }
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    this.cachedRectLeft = rect.left
    this.cachedRectTop = rect.top
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    this.cachedDpr = dpr
    const targetW = Math.round(rect.width * dpr)
    const targetH = Math.round(rect.height * dpr)
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW
      this.canvas.height = targetH
    }
    if (this.crowdCanvas) {
      const crowdW = Math.round((rect.width + this.crowdPadCss * 2) * dpr)
      const crowdH = Math.round((rect.height + this.crowdPadCss * 2) * dpr)
      if (
        this.crowdCanvas.width !== crowdW ||
        this.crowdCanvas.height !== crowdH
      ) {
        this.crowdCanvas.width = crowdW
        this.crowdCanvas.height = crowdH
      }
    }
    this.cachedPointerLayout = getStageLayout(rect.width, rect.height)
    this.cachedCanvasLayout = getStageLayout(
      this.canvas.width,
      this.canvas.height,
    )
    this.cachedCameraView = getCameraView(this.cachedCanvasLayout.stageH)
    this.syncPlaySkyBackground(this.cachedPointerLayout)
    this.cachedCrowdGrad = null
    this.cachedHazeGrad = null
    this.cachedFarTurfGrad = null
    this.pitchCacheKey = ''
    this.netCacheKey = ''
    this.saveBokehCacheKey = ''
    this.netBaseStageH = -1
    this.hasLayoutCache = true
  }

  private syncPlaySkyBackground(ptrLayout: {
    scale: number
    offsetX: number
    offsetY: number
    stageH: number
  }): void {
    if (!this.crowdCtx || typeof document === 'undefined') return
    const playEl = this.canvas.parentElement
    if (!playEl) return
    const view = getCameraView(ptrLayout.stageH)
    projectInto(0, view.pitchEndWy, 0, view, SCRATCH_PT_A)
    const hoardingTopY = SCRATCH_PT_A.y - view.hoardingHeightPx
    const skyTopPx = ptrLayout.offsetY
    const skyMidPx = ptrLayout.offsetY + hoardingTopY * 0.55 * ptrLayout.scale
    const skyEndPx = ptrLayout.offsetY + hoardingTopY * ptrLayout.scale
    const tierTopPx = ptrLayout.offsetY + 12 * ptrLayout.scale
    const tierBarPx = 4 * ptrLayout.scale
    const tierStepPx = 11 * ptrLayout.scale
    const key = `${skyTopPx.toFixed(1)}|${skyEndPx.toFixed(1)}|${tierBarPx.toFixed(2)}`
    if (this.lastPlaySkyBgKey === key) return
    this.lastPlaySkyBgKey = key
    playEl.style.background =
      `repeating-linear-gradient(to bottom, rgba(110, 79, 38, 0.09) 0 ${tierBarPx.toFixed(2)}px, transparent ${tierBarPx.toFixed(2)}px ${tierStepPx.toFixed(2)}px) 0 ${tierTopPx.toFixed(1)}px / 100% ${Math.max(0, skyEndPx - tierTopPx).toFixed(1)}px no-repeat, ` +
      `linear-gradient(to bottom, #c8a876 ${skyTopPx.toFixed(1)}px, #b89764 ${skyMidPx.toFixed(1)}px, #ab8b5a ${skyEndPx.toFixed(1)}px, #ab8b5a 100%)`
  }

  private startLoop(): void {
    if (this.rafId !== null || this.loopPaused) return
    this.lastTs = performance.now()
    const tick = (now: number) => {
      const dt = Math.min((now - this.lastTs) / 1000, 0.1)
      this.lastTs = now
      this.update(dt)
      this.render((now - this.totalPausedMs) / 1000)
      this.rafId = requestAnimationFrame(tick)
    }
    this.rafId = requestAnimationFrame(tick)
  }

  private resetForNextKick(preserveGoalReaction = false): void {
    this.phase = 'ready'
    this.phaseTimer = 0
    resetBallInPlace(this.ball)
    // Start pop animation at 0.2 so the football is visible immediately from frame 1.
    this.ball.spawnPop = 0.2
    const goalReactTimer = preserveGoalReaction ? this.keeper.goalReactTimer : 0
    resetKeeperInPlace(this.keeper)
    this.keeper.mood = getMoodForGoals(this.streak)
    this.keeper.goalReactTimer = goalReactTimer
    this.updateKeeperPatrol(0)
    this.activePointerId = null
    this.chargeProgress = 0
    this.swipePoints.length = 0
  }

  private resetNet(): void {
    this.netSpringDirty = false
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
      if (!this.hasLayoutCache) {
        this.resize()
      } else {
        const rect = this.canvas.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) {
          this.cachedRectLeft = rect.left
          this.cachedRectTop = rect.top
        }
      }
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
    if (!this.hasLayoutCache) {
      this.resize()
    }
    const layout = this.cachedPointerLayout
    if (layout.scale <= 0) return {x: STAGE_W / 2, y: layout.stageH / 2}
    const offsetX = this.cachedRectLeft + layout.offsetX
    const offsetY = this.cachedRectTop + layout.offsetY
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

    const b = this.ball
    b.wx = 0
    b.wy = 0
    b.wz = 0
    b.vx0 = vx0
    b.bendAccel = bendAccel
    b.vz0 = vz0
    b.gravity = gravity
    b.flightTime = 0
    b.flightDuration = duration
    b.targetZ = targetZ
    b.power = power
    b.bend = bend
    b.rotAngle = 0
    b.spinRate = (bend * 12 + aimX * 4) * 1.6
    b.resolvedOutcome = 'pending'
    b.deflectVx = 0
    b.deflectVy = 0
    b.deflectVz = 0
    b.spawnPop = 1

    // Keeper freezes at its current position once the ball is kicked.
    const k = this.keeper
    k.wz = 0
    k.hopOffset = 0
    k.lean = 0
    k.squashX = 1
    k.squashY = 1
    k.pose = 'idle'
    k.tauntElapsed = 0
  }

  private update(dt: number): void {
    this.phaseTimer += dt
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt)
      if (this.shakeTimer === 0) this.shakeStrength = 0
    }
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
    if (this.newHighScoreAchieved) {
      this.newHighScoreScrollElapsed += dt
    }

    this.updateNet(dt)
    this.updateBursts(dt)
    if (this.phase !== 'game_over') {
      for (let i = this.milestoneParades.length - 1; i >= 0; i--) {
        const parade = this.milestoneParades[i]
        if (!parade) continue
        parade.elapsed += dt
        if (parade.elapsed >= parade.duration) {
          this.milestoneParades.splice(i, 1)
        }
      }
    }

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

      this.updateKeeperPatrol(dt)
      return
    }

    if (this.phase === 'flight') {
      let remaining = dt
      while (remaining > 1e-7 && this.phase === 'flight') {
        const subDt = Math.min(remaining, MAX_FLIGHT_SUBSTEP_SEC)
        remaining -= subDt
        const prevPhase = this.keeperPatrolPhase
        this.updateKeeperPatrol(subDt)
        this.updateBallInFlight(subDt, prevPhase)
      }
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

  private updateKeeperPatrol(dt: number): void {
    const frequency = getKeeperSweepFrequency(this.streak)
    this.keeperPatrolPhase += Math.PI * frequency * dt
    this.keeper.wx = computeKeeperPatrolX(
      this.keeperPatrolPhase,
      GOAL_LEFT,
      GOAL_WIDTH,
    )
    const hopPhase = Math.abs(Math.sin(this.keeperPatrolPhase * 3))
    this.keeper.hopOffset = hopPhase * 0.032
    this.keeper.wz = this.keeper.hopOffset
    this.keeper.lean = Math.sin(this.keeperPatrolPhase) * 0.065
    this.keeper.squashX = 1 + (1 - hopPhase) * 0.065
    this.keeper.squashY = 1 - (1 - hopPhase) * 0.065
  }

  private updateBallInFlight(dt: number, prevKeeperPhase: number): void {
    const b = this.ball
    const prevWy = b.wy
    const prevFlightTime = b.flightTime
    b.flightTime += dt
    const t = b.flightTime
    const T = b.flightDuration

    b.wy = t / T
    b.wx = b.vx0 * t + 0.5 * b.bendAccel * t * t
    b.wz = Math.max(0, b.vz0 * t - 0.5 * b.gravity * t * t)
    b.rotAngle += b.spinRate * dt

    if (prevWy < 0.95 && b.wy >= 0.95 && b.resolvedOutcome === 'pending') {
      const denom = Math.max(1e-9, b.wy - prevWy)
      const u = clamp((0.95 - prevWy) / denom, 0, 1)
      const tCross = prevFlightTime + dt * u
      const crossWx = b.vx0 * tCross + 0.5 * b.bendAccel * tCross * tCross
      const crossWz = Math.max(
        0,
        b.vz0 * tCross - 0.5 * b.gravity * tCross * tCross,
      )
      const crossPhase =
        prevKeeperPhase + (this.keeperPatrolPhase - prevKeeperPhase) * u
      const crossKeeperWx = computeKeeperPatrolX(
        crossPhase,
        GOAL_LEFT,
        GOAL_WIDTH,
      )
      const view = this.getCameraView()
      if (isShotCaughtByKeeper(crossWx, crossWz, crossKeeperWx, view)) {
        this.keeperPatrolPhase = crossPhase
        this.keeper.wx = crossKeeperWx
        this.handleSave()
        return
      }
    }

    if (prevWy < 1.0 && b.wy >= 1.0 && b.resolvedOutcome === 'pending') {
      this.resolveGoalLineCrossing()
    }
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

    this.streak += 1
    const beatBest = this.previousBest > 0 && this.streak > this.previousBest
    if (beatBest && !this.newHighScoreAchieved) {
      this.newHighScoreAchieved = true
      this.newHighScoreScrollElapsed = 0
    }

    this.keeper.mood = getMoodForGoals(this.streak)
    this.keeper.pose = 'idle'
    this.keeper.goalReactTimer = 0.82

    // Shake card (6-8px for 0.25s), bulge net white, pop streak badge & dot at exact hit point!
    const hitWx = clamp(b.wx, -0.89, 0.89)
    const hitWz = clamp(b.wz, 0.08, 0.91)
    b.wx = hitWx
    b.wz = hitWz

    this.triggerShake(0.25, 7)
    this.goalBadgeWx = clamp(hitWx, -0.78, 0.78)
    this.goalBadgeWz = clamp(hitWz, 0.22, 0.86)
    this.goalBadgePop = 0.05
    this.goalBadgeShrink = 0
    this.crowdCheerTimer = 1.55
    this.netBulgeTimer = 0.35
    this.netBulgeCenter.wx = hitWx
    this.netBulgeCenter.wz = hitWz
    this.impactNet(hitWx, hitWz, b.power)

    const dot = this.netDotPool.pop() ?? {wx: hitWx, wz: hitWz}
    dot.wx = hitWx
    dot.wz = hitWz
    delete dot.pendingUntil
    delete dot.crestDelay
    delete dot.soundPlayed
    this.netDots.push(dot)

    this.audio.playGoalCheer(beatBest)
    if (offWoodwork) {
      this.audio.playPostClang()
      this.postVibration = 1.0
    }
    if (this.streak > 0 && this.streak % 10 === 0) {
      this.milestoneParades.push(createMilestoneParade(this.streak, STAGE_W))
      this.audio.playParadeFanfare()
    }
    if (this.streak >= 10) {
      this.audio.playWhimper(this.streak >= 25)
    } else if (this.streak % 3 === 0) {
      this.audio.playBark()
    }

    this.callbacks.onGoalScored(this.streak)
    // Spawn the next ball on the penalty spot immediately upon goal impact.
    this.resetForNextKick(true)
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

    // Start on clean green pitch during initial block impact (0..0.32s),
    // then wash into #2b3a9e save-flash + catch shake + sequential symbol conversion.
    this.saveFlashAlpha = 0
    this.saveFlashBurstFired = false
    this.crowdCheerTimer = 0
    const view = this.getCameraView()
    const hitPt = projectInto(
      this.keeper.wx,
      0.95,
      clamp(this.ball.wz, 0.24, 0.75),
      view,
      SCRATCH_PT_A,
    )
    this.starburstPt.x = hitPt.x
    this.starburstPt.y = hitPt.y

    this.triggerShake(0.28, 7.5)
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
    this.crowdCheerTimer = 0
    const view = this.getCameraView()
    const goalCenter = projectInto(0, 0.98, 0.5, view, SCRATCH_PT_A)
    this.starburstPt.x = goalCenter.x
    this.starburstPt.y = goalCenter.y

    if (hitWoodwork) {
      this.audio.playPostClang()
      this.postVibration = 1.0
      this.triggerShake(0.26, 7)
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

    // Play a per-symbol pop + stage shake right as each scored net dot begins
    // shaking as a white symbol and converting into the team's symbol.
    if (this.crestConvertElapsed >= 0) {
      for (let i = 0; i < this.netDots.length; i++) {
        const dot = this.netDots[i]
        if (!dot || dot.soundPlayed) continue
        if (this.crestConvertElapsed >= (dot.crestDelay ?? 0)) {
          dot.soundPlayed = true
          this.audio.playSymbolPop(i)
          this.triggerShake(0.1, 1.1)
        }
      }
    }

    if (b.resolvedOutcome === 'saved') {
      // Ease squash rebound back upright during block.
      this.keeper.squashX += (1 - this.keeper.squashX) * Math.min(1, dt * 8)
      this.keeper.squashY += (1 - this.keeper.squashY) * Math.min(1, dt * 8)

      // Smoothly ramp deep #2b3a9e navy wash after initial sunlit block hold.
      if (this.phaseTimer >= 0.32) {
        const tintP = clamp((this.phaseTimer - 0.32) / 0.24, 0, 1)
        this.saveFlashAlpha = tintP * 0.8
        if (!this.saveFlashBurstFired && this.phaseTimer >= 0.52) {
          this.saveFlashBurstFired = true
          this.startCatchShakeAndCrestConversion()
        }
      }

      const crestSeqEnd = this.getCrestConversionEndDelay()
      const celebrationStart = 0.52 + crestSeqEnd + 0.14

      // Only after all symbols have finished transitioning into team symbols,
      // play brief celebration before Game Over & stats reveal.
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
        celebrationStart + (this.streak > 0 && this.streak < 10 ? 0.38 : 0.08)
      if (this.phaseTimer >= endDelay) {
        this.enterGameOver()
      }
      return
    }

    const tintP = clamp((this.phaseTimer - 0.14) / 0.34, 0, 1)
    this.saveFlashAlpha = Math.max(this.saveFlashAlpha, tintP * 0.8)
    if (!this.saveFlashBurstFired && this.phaseTimer >= 0.22) {
      this.saveFlashBurstFired = true
      this.starburstTimer = 0.46
      this.spawnSaveConfetti(this.starburstPt.x, this.starburstPt.y)
      if (this.netDots.length > 0) {
        this.crestConvertElapsed = 0
        this.scheduleNetDotConversion(0.08)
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
      0.22 + this.getCrestConversionEndDelay() + 0.14,
    )
    if (this.phaseTimer >= missEndDelay) {
      this.enterGameOver()
    }
  }

  private triggerShake(duration: number, strength: number): void {
    if (this.shakeTimer <= 0 || strength >= this.shakeStrength) {
      this.shakeStrength = strength
      this.shakeDuration = duration
    }
    this.shakeTimer = Math.max(this.shakeTimer, duration)
  }

  private scheduleNetDotConversion(startDelay: number): void {
    const count = this.netDots.length
    const step =
      count <= 1 ? 0 : clamp(1.32 / Math.max(1, count - 1), 0.08, 0.24)
    for (let idx = 0; idx < count; idx++) {
      const dot = this.netDots[idx]
      if (!dot) continue
      delete dot.pendingUntil
      dot.crestDelay = startDelay + idx * step
      dot.soundPlayed = false
    }
  }

  private getCrestConversionEndDelay(): number {
    if (this.netDots.length === 0) return 0.72
    const lastDelay = this.netDots[this.netDots.length - 1]?.crestDelay ?? 0
    return lastDelay + 0.62
  }

  private pushBurst(
    kind: 'dot' | 'crest',
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    maxLife: number,
    vRot: number,
    floatMode = false,
  ): void {
    const b = this.burstPool.pop()
    if (b) {
      b.kind = kind
      b.x = x
      b.y = y
      b.vx = vx
      b.vy = vy
      b.size = size
      b.life = 0
      b.maxLife = maxLife
      b.rot = 0
      b.vRot = vRot
      b.floatMode = floatMode
      this.bursts.push(b)
      return
    }
    this.bursts.push({
      kind,
      x,
      y,
      vx,
      vy,
      size,
      life: 0,
      maxLife,
      rot: 0,
      vRot,
      floatMode,
    })
  }

  private startCatchShakeAndCrestConversion(): void {
    this.scheduleNetDotConversion(0.08)
    this.catchShakeDuration = 0.65
    this.catchShakeTimer = this.catchShakeDuration
    this.crestConvertElapsed = 0
    this.triggerShake(0.28, 3.6)
    this.audio.playCatchShake()

    // Small starburst dot ring radiating right off the caught ball in the keeper's chest.
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * 2 * i) / 10 + 0.15
      const speed = 62 + Math.random() * 48
      this.pushBurst(
        'dot',
        this.starburstPt.x,
        this.starburstPt.y,
        Math.cos(a) * speed,
        Math.sin(a) * speed,
        2.8 + Math.random() * 1.4,
        0.48 + Math.random() * 0.14,
        0,
        false,
      )
    }
  }

  private enterGameOver(): void {
    this.phase = 'game_over'
    this.gameOverFade = 0
    this.saveFlashAlpha = 0.82
    this.catchShakeTimer = 0
    this.shakeTimer = 0
    this.shakeStrength = 0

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
      this.pushBurst(
        'crest',
        cx,
        cy,
        Math.cos(a) * speed,
        Math.sin(a) * speed - (longFloat ? 25 : 55),
        longFloat ? 14 + Math.random() * 3 : 13 + Math.random() * 4,
        longFloat ? 4.2 : 0.95 + Math.random() * 0.3,
        (Math.random() - 0.5) * (longFloat ? 1.5 : 4),
        longFloat,
      )
    }
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2
      const speed = 70 + Math.random() * 140
      this.pushBurst(
        'dot',
        cx,
        cy,
        Math.cos(a) * speed,
        Math.sin(a) * speed - 45,
        3 + Math.random() * 3.5,
        0.78 + Math.random() * 0.35,
        0,
        false,
      )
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
        this.netSpringDirty = true
      }
    }
  }

  private updateNet(dt: number): void {
    if (!this.netSpringDirty) return
    const stiffness = 145
    const damping = 7.6
    let anyActive = false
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
        if (
          Math.abs(node.dx) > 0.01 ||
          Math.abs(node.dy) > 0.01 ||
          Math.abs(node.vx) > 0.01 ||
          Math.abs(node.vy) > 0.01
        ) {
          anyActive = true
        } else {
          node.dx = 0
          node.dy = 0
          node.vx = 0
          node.vy = 0
        }
      }
    }
    this.netSpringDirty = anyActive
  }

  private updateBursts(dt: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]
      if (!b) continue
      b.life += dt
      if (b.life >= b.maxLife) {
        this.bursts.splice(i, 1)
        this.burstPool.push(b)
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

  /**
   * Renders the Pawnalty stadium seamlessly across the full viewport behind `.stage-frame`,
   * sharing the exact camera projection, stands, hoarding, and 3D pitch stripes.
   */
  renderContinuousStadiumBackdrop(
    targetCanvas: HTMLCanvasElement,
    stageRect: {left: number; top: number; width: number; height: number},
  ): void {
    const tCtx = targetCanvas.getContext('2d')
    const bgRect = targetCanvas.getBoundingClientRect()
    if (!tCtx || bgRect.width <= 0 || bgRect.height <= 0) return
    if (stageRect.width <= 0 || stageRect.height <= 0) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const targetW = Math.round(bgRect.width * dpr)
    const targetH = Math.round(bgRect.height * dpr)
    if (targetCanvas.width !== targetW || targetCanvas.height !== targetH) {
      targetCanvas.width = targetW
      targetCanvas.height = targetH
    }

    const layout = getStageLayout(stageRect.width, stageRect.height)
    if (layout.scale <= 0) return
    const view = getCameraView(layout.stageH)

    const originX = (stageRect.left - bgRect.left + layout.offsetX) * dpr
    const originY = (stageRect.top - bgRect.top + layout.offsetY) * dpr
    const totalScale = layout.scale * dpr

    const bleedX = Math.max(
      320,
      Math.ceil((bgRect.width / layout.scale - STAGE_W) / 2 + 80),
    )
    const topBleed = Math.max(
      0,
      Math.ceil((stageRect.top - bgRect.top + layout.offsetY) / layout.scale) +
        20,
    )
    const bottomBleed = Math.max(
      0,
      Math.ceil(
        (bgRect.bottom -
          (stageRect.top + layout.offsetY + view.stageH * layout.scale)) /
          layout.scale,
      ) + 20,
    )

    tCtx.save()
    tCtx.setTransform(1, 0, 0, 1, 0, 0)
    tCtx.fillStyle = '#73aa09'
    tCtx.fillRect(0, 0, targetW, targetH)

    tCtx.translate(originX, originY)
    tCtx.scale(totalScale, totalScale)
    tCtx.beginPath()
    tCtx.rect(
      -bleedX,
      -topBleed,
      STAGE_W + bleedX * 2,
      view.stageH + topBleed + bottomBleed,
    )
    tCtx.clip()

    this.drawTopCrowdAndHoarding(bleedX, 0, view, tCtx, topBleed)
    this.drawPitch(bleedX, view, tCtx, bottomBleed)
    tCtx.restore()
  }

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
    if (
      !this.hasLayoutCache ||
      this.canvas.width <= 0 ||
      this.canvas.height <= 0
    ) {
      this.resize()
    }
    const {ctx} = this
    const cw = this.canvas.width
    const ch = this.canvas.height
    if (cw <= 0 || ch <= 0) return

    const layout = this.cachedCanvasLayout
    const view = this.cachedCameraView
    this.ensureNetGrid(view)

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (this.crowdCtx && this.crowdCanvas) {
      ctx.clearRect(0, 0, cw, ch)
      if (this.saveFlashAlpha > 0) {
        ctx.fillStyle = '#2b3a9e'
        ctx.fillRect(
          0,
          ch - Math.ceil(16 * layout.scale),
          cw,
          Math.ceil(16 * layout.scale) + 2,
        )
      } else {
        ctx.fillStyle = '#3a9d3f'
        ctx.fillRect(
          0,
          ch - Math.ceil(16 * layout.scale),
          cw,
          Math.ceil(16 * layout.scale) + 2,
        )
      }
    } else {
      ctx.fillStyle = this.saveFlashAlpha > 0 ? '#2b3a9e' : '#3a9d3f'
      ctx.fillRect(0, 0, cw, ch)
    }

    let shakeX = 0
    let shakeY = 0
    if (this.shakeTimer > 0) {
      const p = clamp(
        this.shakeTimer / Math.max(0.05, this.shakeDuration),
        0,
        1,
      )
      const mag = this.shakeStrength * p * p
      shakeX = Math.sin(elapsedSec * 36) * mag * 0.85
      shakeY = Math.cos(elapsedSec * 29) * mag * 0.38
    }

    // Draw blurred bokeh crowd + blurred cheer wave on background GPU-composited canvas.
    if (this.crowdCtx && this.crowdCanvas) {
      const crowdBleedX = 360
      const blurPx = (this.crowdCheerTimer > 0 ? 4.2 : 5) / this.cachedDpr
      const nextBlurCss = `${blurPx.toFixed(2)}px`
      if (this.lastCrowdBlurCss !== nextBlurCss) {
        this.lastCrowdBlurCss = nextBlurCss
        this.crowdCanvas.style.setProperty('--crowd-blur-px', nextBlurCss)
      }
      const cCtx = this.crowdCtx
      const padBitmap = this.crowdPadCss * this.cachedDpr
      cCtx.save()
      cCtx.setTransform(1, 0, 0, 1, 0, 0)
      cCtx.clearRect(0, 0, this.crowdCanvas.width, this.crowdCanvas.height)
      cCtx.translate(
        padBitmap + layout.offsetX + shakeX * layout.scale,
        padBitmap + layout.offsetY + shakeY * layout.scale,
      )
      cCtx.scale(layout.scale, layout.scale)
      this.drawCrowdCirclesOnly(
        elapsedSec,
        view,
        cCtx,
        crowdBleedX,
        false,
        true,
      )
      if (this.crowdCheerTimer > 0) {
        projectInto(0, view.pitchEndWy, 0, view, SCRATCH_PT_A)
        const hoardingTopY = SCRATCH_PT_A.y - view.hoardingHeightPx
        this.drawCrowdCheerBlurredLayer(
          cCtx,
          320,
          hoardingTopY,
          elapsedSec,
          false,
        )
      }
      cCtx.restore()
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
    this.drawCachedPitch(bleedX, layout.scale, view)
    if (this.milestoneParades.length > 0) {
      // Positioned clearly farther back on the open turf behind the net (`0.48`)
      // while staying in front of the far hoarding (`0.25`) with larger characters.
      const paradeGroundY =
        view.horizonY + (view.goalLineY - view.horizonY) * 0.48
      const paradeScale = (view.goalHeightPx / 244) * 1.24
      for (const parade of this.milestoneParades) {
        drawMilestoneParade(
          ctx,
          parade,
          paradeGroundY,
          STAGE_W,
          paradeScale,
          elapsedSec,
        )
      }
    }
    const bypassNetCache =
      this.netBulgeTimer > 0 ||
      this.postVibration > 0 ||
      this.netDots.length > 0 ||
      this.netSpringDirty
    if (bypassNetCache) {
      this.drawPerspectiveNetAndGoal(view)
    } else {
      this.drawCachedRestingNet(layout.scale, view)
    }
    if (this.crestConvertElapsed < 0) {
      this.drawNetScoredDots(elapsedSec, view)
    }

    const drawKeeperOverWash =
      this.phase !== 'game_over' &&
      this.saveFlashAlpha > 0 &&
      (this.catchShakeTimer > 0 || this.crestConvertElapsed >= 0)

    if (this.phase !== 'game_over' && this.catchShakeTimer <= 0) {
      this.drawGoalStreakBadge(view)
      if (!drawKeeperOverWash) {
        this.drawInPlayKeeper(elapsedSec, view)
      }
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
      if (this.crowdCtx) {
        // drawCrowdCirclesOnly overwrites globalAlpha with each orb's own opacity;
        // match its rendered opacity directly when blitting the cached bokeh layer.
        this.drawCachedSaveBokeh(bleedX, layout.scale, view)
      } else {
        ctx.globalAlpha = 0.14
        this.drawCrowdCirclesOnly(elapsedSec, view)
      }
      ctx.restore()

      // Faint goal silhouette in pale navy so the pitch structure reads through the tint!
      ctx.save()
      ctx.globalAlpha = 0.18
      this.drawGoalSilhouetteOnly(view)
      ctx.restore()
    }

    // Draw net ball shots & conversion shake behind the keeper rather than on top of it.
    if (this.crestConvertElapsed >= 0) {
      this.drawNetScoredDots(elapsedSec, view)
    }

    if (drawKeeperOverWash) {
      if (this.catchShakeTimer > 0) {
        this.drawCatchShakeKeeper(elapsedSec, view)
      } else {
        this.drawInPlayKeeper(elapsedSec, view)
      }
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
    bleedX = 360,
    useCanvasFilter = true,
    allowVerticalBleed = false,
  ): void {
    projectInto(0, view.pitchEndWy, 0, view, SCRATCH_PT_A)
    const pitchTopY = SCRATCH_PT_A.y
    const hoardingTopY = pitchTopY - view.hoardingHeightPx
    const cheer = clamp(this.crowdCheerTimer / 1.15, 0, 1)
    const tileShifts = bleedX > 420 ? TILE_SHIFTS_WIDE : TILE_SHIFTS_SINGLE
    ctx.save()
    ctx.beginPath()
    if (allowVerticalBleed) {
      ctx.rect(-bleedX, -32, STAGE_W + bleedX * 2, hoardingTopY + 32)
    } else {
      ctx.rect(-bleedX, 0, STAGE_W + bleedX * 2, hoardingTopY)
    }
    ctx.clip()
    if (useCanvasFilter) {
      ctx.filter = cheer > 0 ? 'blur(4.2px)' : 'blur(5px)'
    }
    for (const shift of tileShifts) {
      for (let i = 0; i < CROWD_BOKEH.length; i++) {
        const b = CROWD_BOKEH[i]
        if (!b) continue
        const nx = b.nx + shift
        const idleSwayY = Math.sin(elapsedSec * 1.4 + i * 0.9) * 0.9
        const wave =
          cheer > 0 ? Math.max(0, Math.sin(elapsedSec * 10 - b.nx * 5.6)) : 0
        const goalJumpY =
          cheer > 0
            ? -(
                Math.abs(Math.sin(elapsedSec * 19 + i * 1.15)) * 16 +
                wave * 11
              ) * cheer
            : 0
        const goalSwayX =
          cheer > 0 ? Math.cos(elapsedSec * 12 + i * 1.45) * 5.5 * cheer : 0
        const radiusBoost =
          cheer > 0
            ? 1 +
              (0.32 * wave + Math.abs(Math.sin(elapsedSec * 15 + i)) * 0.22) *
                cheer
            : 1
        const depthFade = 1 - b.ny * 0.25

        ctx.globalAlpha = clamp((0.78 + 0.24 * cheer) * depthFade, 0, 0.98)
        ctx.fillStyle = b.color
        ctx.beginPath()
        ctx.arc(
          nx * STAGE_W + goalSwayX,
          b.ny * hoardingTopY + idleSwayY + goalJumpY,
          b.r * radiusBoost,
          0,
          Math.PI * 2,
        )
        ctx.fill()
      }
    }
    ctx.restore()
  }

  private drawTopCrowdAndHoarding(
    bleedX: number,
    elapsedSec: number,
    view: CameraView,
    ctx: CanvasRenderingContext2D = this.ctx,
    topBleed = 0,
  ): void {
    projectInto(0, view.pitchEndWy, 0, view, SCRATCH_PT_A)
    const pitchTopY = SCRATCH_PT_A.y
    const hoardingTopY = pitchTopY - view.hoardingHeightPx

    const useSeparatedCrowdLayer = ctx === this.ctx && this.crowdCtx !== null
    if (!useSeparatedCrowdLayer) {
      // Distant warm golden bokeh stadium stands well behind the far goal apron.
      let crowdGrad: CanvasGradient
      if (
        ctx === this.ctx &&
        this.cachedCrowdGrad &&
        this.cachedCrowdTopBleed === topBleed &&
        this.cachedCrowdHoardingTopY === hoardingTopY
      ) {
        crowdGrad = this.cachedCrowdGrad
      } else {
        crowdGrad = ctx.createLinearGradient(0, -topBleed, 0, hoardingTopY)
        crowdGrad.addColorStop(0, '#c8a876')
        crowdGrad.addColorStop(0.55, '#b89764')
        crowdGrad.addColorStop(1, '#ab8b5a')
        if (ctx === this.ctx) {
          this.cachedCrowdGrad = crowdGrad
          this.cachedCrowdTopBleed = topBleed
          this.cachedCrowdHoardingTopY = hoardingTopY
        }
      }
      ctx.fillStyle = crowdGrad
      ctx.fillRect(
        -bleedX,
        -topBleed,
        STAGE_W + bleedX * 2,
        hoardingTopY + topBleed,
      )

      // Fine distant seating tiers so the stands read far away behind the goalnet.
      ctx.fillStyle = 'rgba(110, 79, 38, 0.09)'
      const tierStartY = 12 - Math.ceil(topBleed / 11) * 11
      for (let y = tierStartY; y < hoardingTopY - 4; y += 11) {
        ctx.fillRect(-bleedX, y, STAGE_W + bleedX * 2, 4)
      }
      this.drawCrowdCirclesOnly(elapsedSec, view, ctx, Math.max(360, bleedX))
    }

    // Warm atmospheric distance haze separating the far stadium stands from the field.
    const isDynamicCheer = ctx === this.ctx && this.crowdCheerTimer > 0
    const hazeAlpha = isDynamicCheer
      ? 0.34 - 0.12 * clamp(this.crowdCheerTimer / 1.15, 0, 1)
      : 0.34
    const hazeTop = Math.max(0, hoardingTopY - 82)
    let hazeGrad: CanvasGradient
    if (
      ctx === this.ctx &&
      this.cachedHazeGrad &&
      this.cachedHazeTop === hazeTop &&
      this.cachedHazeHoardingTopY === hoardingTopY
    ) {
      hazeGrad = this.cachedHazeGrad
    } else {
      hazeGrad = ctx.createLinearGradient(0, hazeTop, 0, hoardingTopY)
      hazeGrad.addColorStop(0, 'rgba(241, 224, 185, 0)')
      hazeGrad.addColorStop(1, 'rgba(241, 224, 185, 1)')
      if (ctx === this.ctx) {
        this.cachedHazeGrad = hazeGrad
        this.cachedHazeTop = hazeTop
        this.cachedHazeHoardingTopY = hoardingTopY
      }
    }
    const prevAlpha = ctx.globalAlpha
    ctx.globalAlpha = prevAlpha * hazeAlpha
    ctx.fillStyle = hazeGrad
    ctx.fillRect(-bleedX, hazeTop, STAGE_W + bleedX * 2, hoardingTopY - hazeTop)
    ctx.globalAlpha = prevAlpha

    // Cohesive bokeh stadium cheer bursts & camera flashes when a goal is scored.
    if (ctx === this.ctx && this.crowdCheerTimer > 0) {
      this.drawCrowdCheerCelebration(bleedX, hoardingTopY, elapsedSec)
    }

    // Perimeter hoarding band behind the net; illuminates with left-to-right NEW HIGH SCORE marquee.
    const showHighScoreTicker =
      ctx === this.ctx &&
      this.newHighScoreAchieved &&
      this.phase !== 'game_over'
    ctx.fillStyle = showHighScoreTicker ? '#fcfaf4' : '#ebe3d0'
    ctx.fillRect(
      -bleedX,
      hoardingTopY,
      STAGE_W + bleedX * 2,
      view.hoardingHeightPx,
    )
    ctx.fillStyle = showHighScoreTicker ? '#f59e0b' : '#f7f1e3'
    ctx.fillRect(-bleedX, hoardingTopY, STAGE_W + bleedX * 2, 1.8)

    if (showHighScoreTicker) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(
        -bleedX,
        hoardingTopY,
        STAGE_W + bleedX * 2,
        view.hoardingHeightPx,
      )
      ctx.clip()

      const fontSize = Math.max(10, Math.round(view.hoardingHeightPx * 0.62))
      ctx.font = `800 ${fontSize}px "Fredoka", "Nunito", ui-rounded, sans-serif`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'

      const label = 'NEW HIGH SCORE'
      const separator = '★'
      const labelW = ctx.measureText(label).width
      const sepW = ctx.measureText(separator).width
      const gap = 14
      const tileW = labelW + sepW + gap * 2
      const speedPxPerSec = 78
      const offset = (this.newHighScoreScrollElapsed * speedPxPerSec) % tileW
      const textY = hoardingTopY + view.hoardingHeightPx * 0.54

      for (
        let x = -bleedX - tileW + offset;
        x < STAGE_W + bleedX + tileW;
        x += tileW
      ) {
        ctx.fillStyle = '#f59e0b'
        ctx.fillText(separator, x, textY)
        ctx.fillStyle = '#1a2a6b'
        ctx.fillText(label, x + sepW + gap, textY)
      }
      ctx.restore()
    } else {
      ctx.fillStyle = 'rgba(156, 128, 88, 0.28)'
      const startDividerX =
        -320 - Math.ceil(Math.max(0, bleedX - 320) / 42) * 42
      for (let x = startDividerX; x <= STAGE_W + bleedX; x += 42) {
        ctx.fillRect(x, hoardingTopY + 1.8, 1, view.hoardingHeightPx - 1.8)
      }
    }

    ctx.fillStyle = showHighScoreTicker ? '#f59e0b' : 'rgba(26, 42, 107, 0.1)'
    ctx.fillRect(-bleedX, pitchTopY - 1.5, STAGE_W + bleedX * 2, 1.5)
  }

  private drawCrowdCheerBlurredLayer(
    ctx: CanvasRenderingContext2D,
    bleedX: number,
    hoardingTopY: number,
    elapsedSec: number,
    useCanvasFilter: boolean,
  ): void {
    const cheer = clamp(this.crowdCheerTimer / 1.15, 0, 1)
    if (cheer <= 0 || hoardingTopY <= 10) return

    ctx.save()
    ctx.beginPath()
    ctx.rect(-bleedX, -32, STAGE_W + bleedX * 2, hoardingTopY + 32)
    ctx.clip()

    // 2. Blurred leaping bokeh lights & team-colored cheer wave inside the stands.
    const teamColor = this.yourTeam?.color ?? '#22c55e'
    const teamAccent = this.yourTeam?.accent ?? '#ffc83d'
    const cheerAge = 1.55 - this.crowdCheerTimer
    if (useCanvasFilter) {
      ctx.filter = 'blur(4.2px)'
    }
    const waveOrbCount = 24
    for (let i = 0; i < waveOrbCount; i++) {
      const bx = -130 + (i / (waveOrbCount - 1)) * (STAGE_W + 260)
      const wave = Math.max(0, Math.sin(elapsedSec * 10 - bx * 0.016))
      const hop = Math.abs(Math.sin(elapsedSec * 18 + i * 1.1))
      const riseOffset = ((i * 17) % 34) + (hop * 14 + wave * 12) * cheer
      const by = Math.max(12, hoardingTopY - 8 - riseOffset)
      const r = (6.5 + (i % 3) * 1.6) * (1 + wave * 0.25 * cheer)

      ctx.globalAlpha = (0.48 + 0.36 * wave) * cheer
      ctx.fillStyle =
        i % 3 === 0 ? teamColor : i % 3 === 1 ? teamAccent : '#fff7d6'
      ctx.beginPath()
      ctx.arc(bx, by, r, 0, Math.PI * 2)
      ctx.fill()
    }

    // 3. Soft glowing rising celebration embers/lights floating upward across the stands.
    for (let i = 0; i < 14; i++) {
      const ex =
        -60 +
        ((i * 41) % (STAGE_W + 120)) +
        Math.sin(elapsedSec * 6 + i * 1.4) * 9
      const travel =
        (i * 19 + cheerAge * (34 + (i % 4) * 10)) %
        Math.max(24, hoardingTopY - 10)
      const ey = hoardingTopY - 6 - travel
      ctx.globalAlpha = 0.72 * cheer
      ctx.fillStyle = i % 2 === 0 ? '#fffbeb' : teamAccent
      ctx.beginPath()
      ctx.arc(ex, ey, 3.6 + (i % 3) * 0.9, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  private drawCrowdCheerCelebration(
    bleedX: number,
    hoardingTopY: number,
    elapsedSec: number,
  ): void {
    const {ctx} = this
    const cheer = clamp(this.crowdCheerTimer / 1.15, 0, 1)
    if (cheer <= 0 || hoardingTopY <= 10) return

    ctx.save()
    ctx.beginPath()
    ctx.rect(-bleedX, 0, STAGE_W + bleedX * 2, hoardingTopY)
    ctx.clip()

    // 1. Soft radial golden stadium light surge rising across the far stands.
    let surgeGrad = this.cachedSurgeGrad
    if (!surgeGrad || this.cachedSurgeHoardingTopY !== hoardingTopY) {
      surgeGrad = ctx.createRadialGradient(
        STAGE_W / 2,
        hoardingTopY,
        20,
        STAGE_W / 2,
        hoardingTopY * 0.45,
        STAGE_W * 0.95,
      )
      surgeGrad.addColorStop(0, 'rgba(255, 249, 210, 1)')
      surgeGrad.addColorStop(1, 'rgba(255, 245, 195, 0)')
      this.cachedSurgeGrad = surgeGrad
      this.cachedSurgeHoardingTopY = hoardingTopY
    }
    ctx.globalAlpha = 0.34 * cheer
    ctx.fillStyle = surgeGrad
    ctx.fillRect(-bleedX, 0, STAGE_W + bleedX * 2, hoardingTopY)
    ctx.globalAlpha = 1

    if (!this.crowdCtx) {
      this.drawCrowdCheerBlurredLayer(
        ctx,
        bleedX,
        hoardingTopY,
        elapsedSec,
        true,
      )
    }

    // 4. Crisp stadium camera flash pops + 4-point sparkles across the terrace.
    const flashBand = Math.max(24, Math.round(hoardingTopY - 18))
    ctx.save()
    for (let i = 0; i < 12; i++) {
      const twinkle = Math.sin(elapsedSec * 22 + i * 2.15)
      if (twinkle <= 0.2) continue
      const sx = (-0.14 + i * 0.12) * STAGE_W
      const sy = 12 + ((i * 29) % flashBand)
      ctx.globalAlpha = 0.38 * twinkle * cheer
      ctx.fillStyle = '#ffffff'
      ctx.beginPath()
      ctx.arc(sx, sy, 6.5 + twinkle * 4, 0, Math.PI * 2)
      ctx.fill()

      ctx.globalAlpha = 0.9 * twinkle * cheer
      drawFourPointSparkle(ctx, sx, sy, 3.2 + twinkle * 2.5, '#fffdf0')
    }
    ctx.restore()

    ctx.restore()
  }

  private drawCachedSaveBokeh(
    bleedX: number,
    stageScale: number,
    view: CameraView,
  ): void {
    if (typeof document === 'undefined' || stageScale <= 0) {
      this.drawCrowdCirclesOnly(0, view)
      return
    }
    projectInto(0, view.pitchEndWy, 0, view, SCRATCH_PT_A)
    const hoardingTopY = Math.max(1, SCRATCH_PT_A.y - view.hoardingHeightPx)
    const stageTotalW = STAGE_W + bleedX * 2
    const pxW = Math.max(1, Math.round(stageTotalW * stageScale))
    const pxH = Math.max(1, Math.round(hoardingTopY * stageScale))
    const key = `${pxW}x${pxH}|${view.stageH}|${bleedX}`
    if (!this.saveBokehCacheCanvas || this.saveBokehCacheKey !== key) {
      if (!this.saveBokehCacheCanvas) {
        this.saveBokehCacheCanvas = document.createElement('canvas')
      }
      this.saveBokehCacheCanvas.width = pxW
      this.saveBokehCacheCanvas.height = pxH
      const bCtx = this.saveBokehCacheCanvas.getContext('2d')
      if (!bCtx) {
        this.drawCrowdCirclesOnly(0, view)
        return
      }
      bCtx.setTransform(stageScale, 0, 0, stageScale, bleedX * stageScale, 0)
      const prevCheer = this.crowdCheerTimer
      this.crowdCheerTimer = 0
      this.drawCrowdCirclesOnly(
        0,
        view,
        bCtx,
        Math.max(360, bleedX),
        true,
        false,
      )
      this.crowdCheerTimer = prevCheer
      this.saveBokehCacheKey = key
    }
    this.ctx.drawImage(
      this.saveBokehCacheCanvas,
      -bleedX,
      0,
      stageTotalW,
      hoardingTopY,
    )
  }

  private drawCachedPitch(
    bleedX: number,
    stageScale: number,
    view: CameraView,
  ): void {
    if (typeof document === 'undefined' || stageScale <= 0) {
      this.drawPitch(bleedX, view)
      return
    }
    const stageTotalW = STAGE_W + bleedX * 2
    const pxW = Math.max(1, Math.round(stageTotalW * stageScale))
    const pxH = Math.max(1, Math.round(view.stageH * stageScale))
    const key = `${pxW}x${pxH}|${view.stageH}|${bleedX}`
    if (!this.pitchCacheCanvas || this.pitchCacheKey !== key) {
      if (!this.pitchCacheCanvas) {
        this.pitchCacheCanvas = document.createElement('canvas')
      }
      this.pitchCacheCanvas.width = pxW
      this.pitchCacheCanvas.height = pxH
      const pCtx = this.pitchCacheCanvas.getContext('2d')
      if (!pCtx) {
        this.drawPitch(bleedX, view)
        return
      }
      pCtx.setTransform(stageScale, 0, 0, stageScale, bleedX * stageScale, 0)
      this.drawPitch(bleedX, view, pCtx, 0)
      this.pitchCacheKey = key
    }
    this.ctx.drawImage(
      this.pitchCacheCanvas,
      -bleedX,
      0,
      stageTotalW,
      view.stageH,
    )
  }

  private drawCachedRestingNet(stageScale: number, view: CameraView): void {
    if (typeof document === 'undefined' || stageScale <= 0) {
      this.drawPerspectiveNetAndGoal(view)
      return
    }
    const padX = 12
    const stageSpanW = STAGE_W + padX * 2
    const stageSpanH = Math.ceil(view.goalLineY + 24)
    const pxW = Math.max(1, Math.round(stageSpanW * stageScale))
    const pxH = Math.max(1, Math.round(stageSpanH * stageScale))
    const key = `${pxW}x${pxH}|${view.stageH}|${this.netRows}`
    if (!this.netCacheCanvas || this.netCacheKey !== key) {
      if (!this.netCacheCanvas) {
        this.netCacheCanvas = document.createElement('canvas')
      }
      this.netCacheCanvas.width = pxW
      this.netCacheCanvas.height = pxH
      const nCtx = this.netCacheCanvas.getContext('2d')
      if (!nCtx) {
        this.drawPerspectiveNetAndGoal(view)
        return
      }
      nCtx.setTransform(stageScale, 0, 0, stageScale, padX * stageScale, 0)
      this.drawPerspectiveNetAndGoal(view, nCtx)
      this.netCacheKey = key
    }
    this.ctx.drawImage(this.netCacheCanvas, -padX, 0, stageSpanW, stageSpanH)
  }

  private drawPitch(
    bleedX: number,
    view: CameraView,
    ctx: CanvasRenderingContext2D = this.ctx,
    bottomBleed = 0,
  ): void {
    projectInto(0, view.pitchEndWy, 0, view, SCRATCH_PT_A)
    const pitchTopY = SCRATCH_PT_A.y
    const pitchBottomY = view.stageH + bottomBleed

    // Bright chartreuse-lime turf with perspective diagonal mowing stripes.
    ctx.fillStyle = '#73aa09'
    ctx.fillRect(
      -bleedX,
      pitchTopY,
      STAGE_W + bleedX * 2,
      pitchBottomY - pitchTopY,
    )

    ctx.save()
    ctx.beginPath()
    ctx.rect(-bleedX, pitchTopY, STAGE_W + bleedX * 2, pitchBottomY - pitchTopY)
    ctx.clip()

    ctx.fillStyle = '#84be13'
    const stripeStepW = 0.36
    const stripeW = 0.18
    const diagSkew = -0.78
    const stageTargetBottomY = view.stageH + 24
    const denom = Math.max(1, stageTargetBottomY - view.horizonY)
    const factor =
      (view.goalHeightPx * CAMERA_HEIGHT_Z * (1 + view.depthScale)) / denom
    const nearWy = Math.max(-0.38, (factor - 1) / view.depthScale)
    const targetBottomY = pitchBottomY + 24

    const minWx = bleedX > 400 ? -18.7 : -11.5
    const maxWx = bleedX > 400 ? 18.7 : 11.5
    for (let wx = minWx; wx <= maxWx; wx += stripeStepW) {
      const fL = projectInto(wx, view.pitchEndWy, 0, view, SCRATCH_PT_A)
      const fR = projectInto(
        wx + stripeW,
        view.pitchEndWy,
        0,
        view,
        SCRATCH_PT_B,
      )
      const baseNR = projectInto(
        wx + stripeW + diagSkew,
        nearWy,
        0,
        view,
        SCRATCH_PT_C,
      )
      const baseNL = projectInto(wx + diagSkew, nearWy, 0, view, SCRATCH_PT_D)
      let nLx = baseNL.x
      let nLy = baseNL.y
      let nRx = baseNR.x
      let nRy = baseNR.y
      if (bottomBleed > 0 && baseNL.y > fL.y && baseNR.y > fR.y) {
        const tL = Math.max(1, (targetBottomY - fL.y) / (baseNL.y - fL.y))
        const tR = Math.max(1, (targetBottomY - fR.y) / (baseNR.y - fR.y))
        nLx = fL.x + (baseNL.x - fL.x) * tL
        nLy = fL.y + (baseNL.y - fL.y) * tL
        nRx = fR.x + (baseNR.x - fR.x) * tR
        nRy = fR.y + (baseNR.y - fR.y) * tR
      }
      ctx.beginPath()
      ctx.moveTo(fL.x, fL.y)
      ctx.lineTo(fR.x, fR.y)
      ctx.lineTo(nRx, nRy)
      ctx.lineTo(nLx, nLy)
      ctx.closePath()
      ctx.fill()
    }

    // Subtle sunlit distance haze across the far turf apron in front of the hoarding.
    let farTurfHaze: CanvasGradient
    if (
      ctx === this.ctx &&
      this.cachedFarTurfGrad &&
      this.cachedFarTurfPitchTopY === pitchTopY
    ) {
      farTurfHaze = this.cachedFarTurfGrad
    } else {
      farTurfHaze = ctx.createLinearGradient(0, pitchTopY, 0, pitchTopY + 34)
      farTurfHaze.addColorStop(0, 'rgba(232, 244, 188, 0.24)')
      farTurfHaze.addColorStop(1, 'rgba(232, 244, 188, 0)')
      if (ctx === this.ctx) {
        this.cachedFarTurfGrad = farTurfHaze
        this.cachedFarTurfPitchTopY = pitchTopY
      }
    }
    ctx.fillStyle = farTurfHaze
    ctx.fillRect(-bleedX, pitchTopY, STAGE_W + bleedX * 2, 34)
    ctx.restore()

    // Bright sunlit grass inside the goal footprint + lighter goal-line band.
    const fBL = projectInto(-GOAL_HALF_WIDTH, 1.0, 0, view, SCRATCH_PT_A)
    const fBR = projectInto(GOAL_HALF_WIDTH, 1.0, 0, view, SCRATCH_PT_B)
    const bBL = projectInto(
      -GOAL_HALF_WIDTH,
      view.backNetWy,
      0,
      view,
      SCRATCH_PT_C,
    )
    const bBR = projectInto(
      GOAL_HALF_WIDTH,
      view.backNetWy,
      0,
      view,
      SCRATCH_PT_D,
    )
    ctx.fillStyle = '#9cd11b'
    ctx.beginPath()
    ctx.moveTo(fBL.x, fBL.y)
    ctx.lineTo(bBL.x, bBL.y)
    ctx.lineTo(bBR.x, bBR.y)
    ctx.lineTo(fBR.x, fBR.y)
    ctx.closePath()
    ctx.fill()

    const gl = projectInto(0, 1.0, 0, view, SCRATCH_PT_A)
    ctx.fillStyle = '#8ac715'
    ctx.fillRect(-bleedX, gl.y - 3, STAGE_W + bleedX * 2, 8)

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.moveTo(-bleedX, gl.y)
    ctx.lineTo(STAGE_W + bleedX, gl.y)
    ctx.stroke()

    const spot = projectInto(0, 0, 0, view, SCRATCH_PT_A)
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

    const fBL = projectInto(-GOAL_HALF_WIDTH, 1.0, 0, view, SCRATCH_GOAL_FBL)
    const fTL = projectInto(
      -GOAL_HALF_WIDTH,
      1.0,
      CROSSBAR_Z,
      view,
      SCRATCH_GOAL_FTL,
    )
    const fBR = projectInto(GOAL_HALF_WIDTH, 1.0, 0, view, SCRATCH_GOAL_FBR)
    const fTR = projectInto(
      GOAL_HALF_WIDTH,
      1.0,
      CROSSBAR_Z,
      view,
      SCRATCH_GOAL_FTR,
    )

    const bBL = projectInto(
      -GOAL_HALF_WIDTH,
      view.backNetWy,
      0,
      view,
      SCRATCH_GOAL_BBL,
    )
    const bTL = projectInto(
      -GOAL_HALF_WIDTH,
      view.backNetWy,
      CROSSBAR_Z,
      view,
      SCRATCH_GOAL_BTL,
    )
    const bBR = projectInto(
      GOAL_HALF_WIDTH,
      view.backNetWy,
      0,
      view,
      SCRATCH_GOAL_BBR,
    )
    const bTR = projectInto(
      GOAL_HALF_WIDTH,
      view.backNetWy,
      CROSSBAR_Z,
      view,
      SCRATCH_GOAL_BTR,
    )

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
      const bp = projectInto(
        this.netBulgeCenter.wx,
        view.backNetWy - 0.01,
        this.netBulgeCenter.wz,
        view,
        SCRATCH_PT_A,
      )
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`
      ctx.beginPath()
      ctx.arc(bp.x, bp.y, 38, 0, Math.PI * 2)
      ctx.fill()
    }

    // Fine orthogonal square mesh across back net, side nets, and roof net.
    ctx.strokeStyle = 'rgba(255, 252, 224, 0.62)'
    ctx.lineWidth = 0.9
    ctx.beginPath()

    // Side-net horizontal cords connecting front posts to back-net corners.
    for (let r = 0; r < this.netRows; r++) {
      const t = r / (this.netRows - 1)
      const leftIdx = r * this.netCols
      const leftNode = this.netNodes[leftIdx]
      const leftBackX = (this.netBaseX[leftIdx] ?? 0) + (leftNode?.dx ?? 0)
      const leftBackY = (this.netBaseY[leftIdx] ?? 0) + (leftNode?.dy ?? 0)
      ctx.moveTo(lerp(fTL.x, fBL.x, t), lerp(fTL.y, fBL.y, t))
      ctx.lineTo(leftBackX, leftBackY)

      const rightIdx = leftIdx + this.netCols - 1
      const rightNode = this.netNodes[rightIdx]
      const rightBackX = (this.netBaseX[rightIdx] ?? 0) + (rightNode?.dx ?? 0)
      const rightBackY = (this.netBaseY[rightIdx] ?? 0) + (rightNode?.dy ?? 0)
      ctx.moveTo(lerp(fTR.x, fBR.x, t), lerp(fTR.y, fBR.y, t))
      ctx.lineTo(rightBackX, rightBackY)
    }

    // Side-net vertical depth lines & matching roof cross-lines in true 3D depth.
    for (let j = 1; j < this.netDepthCols; j++) {
      const wy = lerp(1.0, view.backNetWy, j / this.netDepthCols)
      const lTop = projectInto(
        -GOAL_HALF_WIDTH,
        wy,
        CROSSBAR_Z,
        view,
        SCRATCH_PT_A,
      )
      const lBot = projectInto(-GOAL_HALF_WIDTH, wy, 0, view, SCRATCH_PT_B)
      const rTop = projectInto(
        GOAL_HALF_WIDTH,
        wy,
        CROSSBAR_Z,
        view,
        SCRATCH_PT_C,
      )
      const rBot = projectInto(GOAL_HALF_WIDTH, wy, 0, view, SCRATCH_PT_D)

      ctx.moveTo(lTop.x, lTop.y)
      ctx.lineTo(lBot.x, lBot.y)
      ctx.moveTo(rTop.x, rTop.y)
      ctx.lineTo(rBot.x, rBot.y)
      ctx.moveTo(lTop.x, lTop.y)
      ctx.lineTo(rTop.x, rTop.y)
    }

    // Back-net orthogonal square grid.
    for (let r = 0; r < this.netRows; r++) {
      const rowOffset = r * this.netCols
      for (let c = 0; c < this.netCols; c++) {
        const idx = rowOffset + c
        const node = this.netNodes[idx]
        const px = (this.netBaseX[idx] ?? 0) + (node?.dx ?? 0)
        const py = (this.netBaseY[idx] ?? 0) + (node?.dy ?? 0)
        if (c < this.netCols - 1) {
          const rightIdx = idx + 1
          const rightNode = this.netNodes[rightIdx]
          ctx.moveTo(px, py)
          ctx.lineTo(
            (this.netBaseX[rightIdx] ?? 0) + (rightNode?.dx ?? 0),
            (this.netBaseY[rightIdx] ?? 0) + (rightNode?.dy ?? 0),
          )
        }
        if (r < this.netRows - 1) {
          const downIdx = idx + this.netCols
          const downNode = this.netNodes[downIdx]
          ctx.moveTo(px, py)
          ctx.lineTo(
            (this.netBaseX[downIdx] ?? 0) + (downNode?.dx ?? 0),
            (this.netBaseY[downIdx] ?? 0) + (downNode?.dy ?? 0),
          )
        }
      }
    }

    // Roof mesh lines from crossbar to top edge of back net.
    for (let c = 0; c < this.netCols; c++) {
      const u = c / (this.netCols - 1)
      const front = projectInto(
        -GOAL_HALF_WIDTH + u * 2 * GOAL_HALF_WIDTH,
        1.0,
        CROSSBAR_Z,
        view,
        SCRATCH_PT_A,
      )
      const backNode = this.netNodes[c]
      const backX = (this.netBaseX[c] ?? 0) + (backNode?.dx ?? 0)
      const backY = (this.netBaseY[c] ?? 0) + (backNode?.dy ?? 0)
      ctx.moveTo(front.x, front.y)
      ctx.lineTo(backX, backY)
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
    const elapsedCatch = Math.max(
      0,
      this.catchShakeDuration - this.catchShakeTimer,
    )
    const rampIn = clamp(elapsedCatch / 0.06, 0, 1)
    const rawEnv = clamp(
      this.catchShakeTimer / Math.max(0.1, this.catchShakeDuration),
      0,
      1,
    )
    const env = rampIn * rawEnv * rawEnv
    const shakeX = Math.sin(elapsedCatch * 22) * 3.4 * env
    const shakeY = Math.cos(elapsedCatch * 18) * 1.1 * env
    const opts = {
      breed: this.rivalTeam?.breed ?? 'hound',
      kitColor: this.rivalTeam?.color ?? '#19b5a5',
      pose: k.pose,
      mood: k.mood,
      lean: k.lean,
      squashX: 1 + Math.sin(elapsedCatch * 24) * 0.045 * env,
      squashY: 1 - Math.sin(elapsedCatch * 24) * 0.045 * env,
      timeSec: elapsedSec,
      tauntElapsed: k.tauntElapsed,
      goalReact: clamp(k.goalReactTimer / 0.82, 0, 1),
      diveDir: k.diveDir,
      tintIndigo: true,
      showBall: true,
    }

    // Translucent motion-blur echo ghost during catch shudder.
    if (Math.abs(shakeX) > 1.0) {
      this.ctx.save()
      this.ctx.globalAlpha = 0.36 * env
      drawDogKeeper(
        this.ctx,
        pt.x - shakeX * 1.4,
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
    if (this.crestConvertElapsed >= 0 && this.crestConvertElapsed < 0.45) {
      this.ctx.save()
      this.ctx.globalAlpha = 0.3 * pulseWave * env
      this.ctx.fillStyle = '#ffffff'
      this.ctx.beginPath()
      this.ctx.ellipse(
        pt.x + shakeX,
        pt.y - 34 * view.keeperScale,
        34 * view.keeperScale,
        42 * view.keeperScale,
        0,
        0,
        Math.PI * 2,
      )
      this.ctx.fill()
      this.ctx.restore()
    }
  }

  private drawNetScoredDots(elapsedSec: number, view: CameraView): void {
    const {ctx} = this
    const converting = this.crestConvertElapsed >= 0

    for (let i = 0; i < this.netDots.length; i++) {
      const dot = this.netDots[i]
      if (!dot) continue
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

      const dotPos = getBallStagePosInto(
        dot.wx,
        view.goalSettleWy,
        dot.wz,
        view,
        SCRATCH_BALL_POS_A,
      )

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

      // Smooth bell-curved symbol shake & tilt (60fps-friendly harmonic curve).
      const rampIn = clamp(localT / 0.055, 0, 1)
      const fadeOut = clamp(1 - (localT - 0.055) / 0.34, 0, 1) ** 1.6
      const symShakeEnv = rampIn * fadeOut
      const symShakeX = Math.sin(localT * 20 + i * 0.7) * 2.2 * symShakeEnv
      const symShakeY = Math.cos(localT * 16 + i * 1.1) * 0.8 * symShakeEnv
      const symTilt = Math.sin(localT * 20 + i * 0.7) * 0.08 * symShakeEnv
      const cx = dotPos.x + symShakeX
      const cy = dotPos.y + symShakeY

      // Smooth cubic-ease scale from scored white dot (0.34) up to team crest (1.0).
      const popP = clamp(localT / 0.2, 0, 1)
      const smoothScale =
        0.34 + 0.66 * (1 - (1 - popP) ** 3) + 0.06 * Math.sin(popP * Math.PI)
      const crestR = 13.5 * smoothScale

      // Soft warm white glow behind the shaking white symbol onset.
      if (localT < 0.28) {
        const flashP = localT / 0.28
        const flashR = crestR + 3 + Math.sin(flashP * Math.PI) * 6.5
        ctx.save()
        ctx.globalAlpha = Math.sin(flashP * Math.PI) * 0.55
        ctx.fillStyle = '#fff9d6'
        ctx.beginPath()
        ctx.arc(cx, cy, flashR, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      // 8 crisp white dots arranged on an imaginary circle whose radius is strictly
      // bigger than the team's symbol while shaking and converting.
      if (localT < 0.6) {
        const appearU = clamp(localT / 0.09, 0, 1)
        const fadeU = clamp((localT - 0.4) / 0.2, 0, 1)
        const appearA = 0.5 - 0.5 * Math.cos(appearU * Math.PI)
        const fadeOutA = 0.5 + 0.5 * Math.cos(fadeU * Math.PI)
        const ringAlpha = appearA * fadeOutA
        const expandU = clamp(localT / 0.5, 0, 1)
        const ringR =
          Math.max(crestR + 6.8, 20.5) + (1 - (1 - expandU) ** 2) * 2.5
        const spin = localT * 1.25
        ctx.save()
        ctx.globalAlpha = ringAlpha
        ctx.fillStyle = '#ffffff'
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI * 2) / 8 + spin
          ctx.beginPath()
          ctx.arc(
            cx + Math.cos(a) * ringR,
            cy + Math.sin(a) * ringR,
            2.15,
            0,
            Math.PI * 2,
          )
          ctx.fill()
        }
        ctx.restore()
      }

      // First shake as a crisp white symbol (0..0.18s), then ease smoothly (S-curve)
      // into the full-color team's symbol (0.18..0.42s).
      const colorU = clamp((localT - 0.18) / 0.24, 0, 1)
      const whiteMix = 0.5 + 0.5 * Math.cos(colorU * Math.PI)
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(symTilt)
      drawRoundCrest(ctx, 0, 0, crestR, this.yourTeam, whiteMix)
      ctx.restore()

      if (this.streak >= 10 && localT >= 0.42 && dot === this.netDots[0]) {
        const sparkleA = clamp((localT - 0.42) / 0.14, 0, 1)
        const pulse = 0.75 + Math.sin(elapsedSec * 7) * 0.25
        ctx.save()
        ctx.globalAlpha = sparkleA
        drawFourPointSparkle(ctx, cx - 16, cy - 14, 7 * pulse, '#ffc83d')
        ctx.restore()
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

    const pt = getBallStagePosInto(
      this.goalBadgeWx,
      view.goalSettleWy,
      this.goalBadgeWz,
      view,
      SCRATCH_BALL_POS_A,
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
    const pt = projectInto(k.wx, 0.95, k.wz, view, SCRATCH_PT_A)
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
      goalReact: clamp(k.goalReactTimer / 0.82, 0, 1),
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
      for (const angle of POST_BLOCK_SPARK_ANGLES) {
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

    const pos = getBallStagePosInto(b.wx, b.wy, b.wz, view, SCRATCH_BALL_POS_A)
    const shadowPt = projectInto(b.wx, b.wy, 0, view, SCRATCH_PT_B)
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
    hoardingHeightPx: lerp(21, 18, compact),
    ballRadius: lerp(FOREGROUND_BALL_R, 36, compact),
    keeperScale: KEEPER_HEIGHT_SCALE * (goalHeightPx / 244),
  }
}

/**
 * Checks whether a shot crossing the keeper plane `(ballX, ballZ)` directly hits
 * the standing dog keeper (including head reach up to the top of the net).
 */
export function isShotCaughtByKeeper(
  ballX: number,
  ballZ: number,
  keeperWx: number,
  view: CameraView = DEFAULT_CAMERA_VIEW,
): boolean {
  if (ballZ > CROSSBAR_Z - 0.01) return false

  const relScale = (1 + view.depthScale) / (1 + view.depthScale * 0.95)
  const pxPerUnitX = GOAL_HALF_WIDTH_PX * relScale
  const pxPerUnitZ = view.goalHeightPx * relScale
  const ballR = BALL_RADIUS_W * 0.85

  for (let i = 0; i < KEEPER_HIT_PARTS.length; i++) {
    const part = KEEPER_HIT_PARTS[i]
    if (!part) continue
    const partWx = keeperWx + (part.cx * view.keeperScale) / pxPerUnitX
    const partWz = (-part.cy * view.keeperScale) / pxPerUnitZ
    const rx = (part.rx * view.keeperScale) / pxPerUnitX + ballR
    const rz = (part.rz * view.keeperScale) / pxPerUnitZ + ballR
    const nx = (ballX - partWx) / rx
    const nz = (ballZ - partWz) / rz
    if (nx * nx + nz * nz <= 1) return true
  }
  return false
}

function projectInto(
  wx: number,
  wy: number,
  wz: number,
  view: CameraView,
  out: ProjectedPoint,
): ProjectedPoint {
  const safeWy = Math.max(-0.42, wy)
  const relScale = (1 + view.depthScale) / (1 + view.depthScale * safeWy)

  // Straight-on level camera framed tightly on the goal at CAMERA_HEIGHT_Z:
  // goal spans x = 7..383 horizontally with edge-to-edge posts.
  out.x = STAGE_W / 2 + wx * GOAL_HALF_WIDTH_PX * relScale
  out.y = view.horizonY - (wz - CAMERA_HEIGHT_Z) * view.goalHeightPx * relScale
  out.scale = relScale / (1 + view.depthScale)
  return out
}

/** Projects 3D pitch coordinates `(wx, wy, wz)` onto the stage from a straight front camera. */
export function project(
  wx: number,
  wy: number,
  wz: number,
  view: CameraView = DEFAULT_CAMERA_VIEW,
): {x: number; y: number; scale: number} {
  const out = {x: 0, y: 0, scale: 0}
  return projectInto(wx, wy, wz, view, out)
}

function getBallStagePosInto(
  wx: number,
  wy: number,
  wz: number,
  view: CameraView,
  out: BallStagePos,
): BallStagePos {
  projectInto(wx, wy, wz, view, SCRATCH_PT_C)
  const r = view.ballRadius / (1 + view.depthScale * Math.max(0, wy))
  out.x = SCRATCH_PT_C.x
  out.y = SCRATCH_PT_C.y - r * 0.45
  out.r = r
  return out
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function easeOutBack(t: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2
}

function resetBallInPlace(b: BallState): BallState {
  b.wx = 0
  b.wy = 0
  b.wz = 0
  b.vx0 = 0
  b.bendAccel = 0
  b.vz0 = 0
  b.gravity = 1.85
  b.flightTime = 0
  b.flightDuration = 0.5
  b.targetZ = 0.4
  b.power = 0.7
  b.bend = 0
  b.rotAngle = 0
  b.spinRate = 0
  b.resolvedOutcome = 'pending'
  b.deflectVx = 0
  b.deflectVy = 0
  b.deflectVz = 0
  b.spawnPop = 1
  return b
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

function resetKeeperInPlace(k: KeeperState): KeeperState {
  k.wx = 0
  k.wz = 0
  k.hopOffset = 0
  k.diveTargetX = 0
  k.diveTargetZ = 0.25
  k.diveDir = 1
  k.lean = 0
  k.squashX = 1
  k.squashY = 1
  k.reactionElapsed = 0
  k.reactionDelay = 0.25
  k.diveSpeed = 1.5
  k.pose = 'idle'
  k.mood = 'ready'
  k.tauntElapsed = 0
  k.goalReactTimer = 0
  k.endingPose = 'ending_smug'
  return k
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

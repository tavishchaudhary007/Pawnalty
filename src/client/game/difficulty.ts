import {
  type KeeperGhost,
  type KeeperPattern,
  type KeeperSize,
  type ObstacleType,
  type RulesetV1,
  type ScoringZone,
  seededFloat,
} from '../../shared/ruleset.ts'
import {TWIST_TUNING, type TwistId} from '../../shared/twists.ts'

/** Keeper difficulty tier based on current consecutive goals scored. */
export type KeeperTier = 'rookie' | 'pro' | 'legend'

export type KeeperDifficulty = {
  tier: KeeperTier
  label: string
  /** Seconds after kick before the keeper reacts and launches the dive. */
  reactionDelaySec: number
  /** Horizontal dive speed in normalized half-goal units per second. */
  diveSpeed: number
  /** Max horizontal reach of the keeper's leading glove (0..1 of goal half-width). */
  maxGloveReach: number
  /** Max vertical reach as fraction of crossbar height. */
  maxVerticalReach: number
  /** Probability (0..1) that the keeper reads the shot's true side cleanly. */
  readAccuracy: number
}

/**
 * Returns the goalkeeper's difficulty profile for the upcoming shot:
 * - Goals 1..10 (`goalsScored < 10`): slow keeper
 * - Goals 11..24 (`goalsScored >= 10`): faster reactions & wider dives
 * - Goals 25+ (`goalsScored >= 24`): much faster reactions & near post-to-post reach
 */
export function getKeeperDifficulty(goalsScored: number): KeeperDifficulty {
  if (goalsScored >= 24) {
    return {
      tier: 'legend',
      label: 'Legend Keeper',
      reactionDelaySec: 0.065,
      diveSpeed: 3.3,
      maxGloveReach: 0.96,
      maxVerticalReach: 0.94,
      readAccuracy: 0.9,
    }
  }

  if (goalsScored >= 10) {
    return {
      tier: 'pro',
      label: 'Pro Keeper',
      reactionDelaySec: 0.14,
      diveSpeed: 2.35,
      maxGloveReach: 0.84,
      maxVerticalReach: 0.8,
      readAccuracy: 0.75,
    }
  }

  return {
    tier: 'rookie',
    label: 'Rookie Keeper',
    reactionDelaySec: 0.25,
    diveSpeed: 1.5,
    maxGloveReach: 0.66,
    maxVerticalReach: 0.62,
    readAccuracy: 0.56,
  }
}

export const KEEPER_INITIAL_FREQUENCY = 0.44
export const KEEPER_INCREASE_PER_GOAL = 0.1053
// Keep original ±0.56 patrol extremes inside [-1, +1] (0.56 / 2.0) so outstretched gloves stay in frame.
export const KEEPER_AMPLITUDE_RATIO = 0.28

/**
 * Returns the goalkeeper's horizontal sweep frequency (one-way crossings per second).
 * Scales linearly with confirmed goals scored without caps or compounding.
 */
export function getKeeperSweepFrequency(goalsScored: number): number {
  const safeGoals = Math.max(0, goalsScored)
  return KEEPER_INITIAL_FREQUENCY + KEEPER_INCREASE_PER_GOAL * safeGoals
}

/**
 * Returns the goalkeeper's horizontal patrol speed (radians/sec) before the shot.
 * Phase advances by `Math.PI * frequency * dt` so each pi radians is one sweep.
 */
export function getKeeperPatrolSpeed(goalsScored: number): number {
  return Math.PI * getKeeperSweepFrequency(goalsScored)
}

/**
 * Computes horizontal goalkeeper position using continuous sinusoidal patrol across
 * the symmetric patrol bounds (`center - amplitude * Math.cos(phase)`, default ±0.56).
 */
export function computeKeeperPatrolX(
  phase: number,
  goalLeft: number,
  goalWidth: number,
  amplitudeRatio = KEEPER_AMPLITUDE_RATIO,
): number {
  const center = goalLeft + goalWidth / 2
  const amplitude = goalWidth * amplitudeRatio
  return center - amplitude * Math.cos(phase)
}

export type SwipePoint = {
  x: number
  y: number
  t: number
}

export type ShotInput = {
  valid: boolean
  /** Horizontal aim ratio where -1..1 spans goal width (wider values miss wide). */
  aimX: number
  /** Normalized power (0.38..1.35). Values > OVER_BAR_POWER fly over the crossbar. */
  power: number
  /** Lateral curve factor (-1 = strong left bend, +1 = strong right bend). */
  bend: number
}

/** Power threshold above which the ball climbs over the crossbar. */
export const OVER_BAR_POWER = 1.0

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Converts a touch or mouse swipe path into shot aim, power, and curve bend.
 * - Swipe direction sets the initial aim.
 * - Swipe speed sets shot power (too fast/hard blasts over the bar).
 * - Curved swipe adds lateral Magnus bend in the hook direction.
 */
export function analyzeSwipe(rawPoints: readonly SwipePoint[]): ShotInput {
  if (rawPoints.length < 2) {
    return {valid: false, aimX: 0, power: 0, bend: 0}
  }

  const origin = rawPoints[0]
  if (!origin) return {valid: false, aimX: 0, power: 0, bend: 0}

  // Skip initial resting jitter until the pointer actually begins moving.
  let startIdx = 0
  for (let i = 1; i < rawPoints.length; i++) {
    const p = rawPoints[i]
    if (!p) continue
    if (Math.hypot(p.x - origin.x, p.y - origin.y) >= 6) {
      startIdx = Math.max(0, i - 1)
      break
    }
  }

  const points = rawPoints.slice(startIdx)
  const start = points[0]
  const end = points[points.length - 1]
  if (!start || !end) {
    return {valid: false, aimX: 0, power: 0, bend: 0}
  }

  const upwardDy = start.y - end.y
  const chordDx = end.x - start.x
  const chordLen = Math.hypot(chordDx, upwardDy)

  if (upwardDy < 18 || chordLen < 26) {
    return {valid: false, aimX: 0, power: 0, bend: 0}
  }

  let pathLen = 0
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]
    const curr = points[i]
    if (prev && curr) {
      pathLen += Math.hypot(curr.x - prev.x, curr.y - prev.y)
    }
  }

  const earlyIdx = Math.max(1, Math.floor((points.length - 1) * 0.38))
  const lateIdx = Math.min(
    points.length - 2,
    Math.floor((points.length - 1) * 0.62),
  )
  const earlyPt = points[earlyIdx] ?? end
  const latePt = points[lateIdx] ?? start

  const startDirX = normalizeX(earlyPt.x - start.x, start.y - earlyPt.y)
  const endDirX = normalizeX(end.x - latePt.x, latePt.y - end.y)
  const chordDirX = normalizeX(chordDx, upwardDy)

  // Initial direction blends early launch vector with overall chord so straight
  // swipes feel accurate while curved swipes launch slightly wide before bending.
  const launchSlopeX = startDirX * 0.62 + chordDirX * 0.38
  const aimX = clamp(launchSlopeX * 1.42, -1.65, 1.65)

  // Curvature is determined by how much the finish hooked relative to the start.
  const rawHook = endDirX - startDirX
  const bend =
    Math.abs(rawHook) < 0.08
      ? 0
      : clamp((rawHook - Math.sign(rawHook) * 0.08) * 1.35, -1, 1)

  const dtMs = clamp(end.t - start.t, 75, 680)
  const speedPxPerSec = (pathLen / dtMs) * 1000
  const speedNorm = clamp((speedPxPerSec - 380) / 1850, 0, 1.35)
  const distNorm = clamp((pathLen - 45) / 260, 0, 1.15)
  const power = clamp(
    0.42 + (speedNorm * 0.72 + distNorm * 0.28) * 0.76,
    0.42,
    1.3,
  )

  return {valid: true, aimX, power, bend}
}

function normalizeX(dx: number, upwardDy: number): number {
  const safeDy = Math.max(18, upwardDy)
  return clamp(dx / Math.hypot(dx, safeDy), -0.92, 0.92)
}

/** Returns world half-width of the goal (`1.0` normally, `0.7` in Tiny Net). */
export function getEffectiveGoalHalfWidth(twistId?: TwistId | null): number {
  return twistId === 'tiny_net' ? TWIST_TUNING.tinyNetWidthScale : 1.0
}

/** Returns goal half-width from Ruleset v1 (`tiny=0.7, normal=1.0, wide=1.24`). */
export function getGoalHalfWidthFromRuleset(r: RulesetV1): number {
  if (r.goal.width === 'tiny') return TWIST_TUNING.tinyNetWidthScale
  if (r.goal.width === 'wide') return 1.24
  return 1.0
}

/** Returns crossbar height Z from Ruleset v1 (`low=0.76, normal=1.0, tall=1.24`). */
export function getGoalCrossbarZFromRuleset(r: RulesetV1): number {
  if (r.goal.height === 'low') return 0.76
  if (r.goal.height === 'tall') return 1.24
  return 1.0
}

/** Returns keeper visual/hitbox scale multiplier from `keeper.size`. */
export function getKeeperScaleMult(size: KeeperSize): number {
  if (size === 'small') return 0.78
  if (size === 'big') return 1.25
  return 1.0
}

/** Returns ball gravity acceleration in world units/s^2 from `ball.gravity`. */
export function getBallGravityFromRuleset(r: RulesetV1): number {
  if (r.ball.gravity === 'moon') return 1.85 * 0.3
  if (r.ball.gravity === 'heavy') return 1.85 * 2.4
  return 1.85
}

/**
 * Flight-time multiplier for `ball.gravity`. Moon floats a little longer and
 * Heavy drops a little faster, so the difference is felt and not only seen as arc height.
 */
export function getGravityDurationMult(r: RulesetV1): number {
  if (r.ball.gravity === 'moon') return 1.2
  if (r.ball.gravity === 'heavy') return 0.9
  return 1.0
}

/** Returns effective goals used for keeper sweep frequency (`+28` in Turbo). */
export function getEffectiveKeeperSweepGoals(
  goalsScored: number,
  twistId?: TwistId | null,
): number {
  const safeGoals = Math.max(0, goalsScored)
  return twistId === 'turbo'
    ? safeGoals + TWIST_TUNING.turboSpeedEquivalentGoals
    : safeGoals
}

/** Returns keeper horizontal sweep frequency driven purely by `RulesetV1`. */
export function getSweepFrequencyFromRuleset(
  goalsScored: number,
  r: RulesetV1,
): number {
  const safeGoals = Math.max(0, goalsScored)
  const startEqGoals = (r.keeper.startSpeed - 1) * 7
  const speedUpMult =
    r.keeper.speedUp === 'none' ? 0 : r.keeper.speedUp === 'brutal' ? 1.8 : 1.0
  return (
    KEEPER_INITIAL_FREQUENCY +
    KEEPER_INCREASE_PER_GOAL * (startEqGoals + safeGoals * speedUpMult)
  )
}

/** Returns synchronized twin keeper positions starting at `x=0` and fanning out to ±0.56*halfWidth. */
export function computeTwinKeeperPositions(
  phase: number,
  halfWidth: number,
): [number, number] {
  const offset = Math.abs(Math.sin(phase)) * (halfWidth * 0.56)
  return [-offset, offset]
}

/** Writes horizontal world positions `[0..count-1]` into `out` with zero allocations. */
export function computeRulesetKeeperPositions(params: {
  pattern: KeeperPattern
  count: 1 | 2 | 3
  phase: number
  halfW: number
  centerWx: number
  clockSec: number
  seed: number
  lastShotWx: number
  flightProgress: number
  predictedBallWx: number
  out: number[]
}): void {
  const {
    pattern,
    count,
    phase,
    halfW,
    centerWx,
    clockSec,
    seed,
    lastShotWx,
    flightProgress,
    predictedBallWx,
    out,
  } = params
  const goalLeft = centerWx - halfW
  const goalWidth = halfW * 2

  if (pattern === 'scissor') {
    const offset = Math.abs(Math.sin(phase)) * (halfW * 0.56)
    if (count === 1) {
      out[0] = centerWx + Math.sin(phase) * (halfW * 0.56)
      return
    }
    if (count === 2) {
      out[0] = centerWx - offset
      out[1] = centerWx + offset
      return
    }
    out[0] = centerWx - offset
    out[1] = centerWx + Math.sin(phase) * (halfW * 0.28)
    out[2] = centerWx + offset
    return
  }

  if (pattern === 'teleport') {
    const slot = Math.floor(Math.max(0, clockSec) / 1.35)
    const span = halfW * 0.68
    for (let i = 0; i < count; i++) {
      const f = seededFloat(seed, slot, 10 + i)
      out[i] = centerWx + (f * 2 - 1) * span
    }
    return
  }

  if (pattern === 'mirror') {
    const anchor = clamp(lastShotWx, -halfW * 0.68, halfW * 0.68)
    const sway = Math.sin(phase * 0.8) * (halfW * 0.16)
    if (count === 1) {
      out[0] = centerWx + clamp(anchor + sway, -halfW * 0.72, halfW * 0.72)
      return
    }
    if (count === 2) {
      out[0] = centerWx + clamp(anchor + sway, -halfW * 0.72, halfW * 0.72)
      out[1] = centerWx - clamp(anchor - sway, -halfW * 0.72, halfW * 0.72)
      return
    }
    out[0] = centerWx + clamp(anchor + sway, -halfW * 0.72, halfW * 0.72)
    out[1] = centerWx + Math.sin(phase) * (halfW * 0.26)
    out[2] = centerWx - clamp(anchor - sway, -halfW * 0.72, halfW * 0.72)
    return
  }

  if (pattern === 'stand_dive') {
    const diveT = clamp((flightProgress - 0.18) / 0.65, 0, 1)
    const targetLocal = clamp(
      predictedBallWx - centerWx,
      -halfW * 0.76,
      halfW * 0.76,
    )
    if (count === 1) {
      out[0] = centerWx + targetLocal * diveT
      return
    }
    if (count === 2) {
      const baseLeft = -halfW * 0.34
      const baseRight = halfW * 0.34
      if (targetLocal <= 0) {
        out[0] = centerWx + baseLeft + (targetLocal - baseLeft) * diveT
        out[1] = centerWx + baseRight
      } else {
        out[0] = centerWx + baseLeft
        out[1] = centerWx + baseRight + (targetLocal - baseRight) * diveT
      }
      return
    }
    out[0] = centerWx - halfW * 0.48
    out[1] = centerWx + targetLocal * diveT
    out[2] = centerWx + halfW * 0.48
    return
  }

  // Default: 'sweep'
  if (count === 1) {
    out[0] = computeKeeperPatrolX(phase, goalLeft, goalWidth)
    return
  }
  const ampRatio = count === 2 ? 0.28 : 0.31
  for (let i = 0; i < count; i++) {
    const offsetPhase = phase + (i * Math.PI * 2) / count
    out[i] = computeKeeperPatrolX(offsetPhase, goalLeft, goalWidth, ampRatio)
  }
}

/** Computes goalkeeper alpha for Ghost Keeper: visible hold -> fade out -> invisible -> fade in. */
export function computeGhostKeeperAlpha(elapsedSec: number): number {
  return computeGhostAlphaFromRuleset(elapsedSec, 'sometimes')
}

/** Computes goalkeeper alpha for a `KeeperGhost` ruleset knob. */
export function computeGhostAlphaFromRuleset(
  elapsedSec: number,
  ghost: KeeperGhost,
): number {
  if (ghost === 'never') return 1
  const cycle = ghost === 'often' ? 2.3 : TWIST_TUNING.ghostCycleSec
  const invis = ghost === 'often' ? 1.15 : TWIST_TUNING.ghostInvisibleSec
  const fade = ghost === 'often' ? 0.14 : TWIST_TUNING.ghostFadeSec
  const t = ((elapsedSec % cycle) + cycle) % cycle
  const visibleHold = Math.max(0.2, cycle - invis - fade * 2)
  if (t < visibleHold) return 1
  if (t < visibleHold + fade) {
    return 1 - (t - visibleHold) / fade
  }
  if (t < visibleHold + fade + invis) return 0
  return Math.min(1, (t - (visibleHold + fade + invis)) / fade)
}

/** Checks whether a goal-line hit `(wx, wz)` lands in either top corner zone. */
export function isTopCornerGoal(
  wx: number,
  wz: number,
  halfWidth: number,
  crossbarZ = 1.0,
): boolean {
  return (
    Math.abs(wx) >= halfWidth * TWIST_TUNING.cornersMinXRatio &&
    wz >= crossbarZ * TWIST_TUNING.cornersMinZ
  )
}

/** Checks whether a goal-line hit satisfies the active `ScoringZone` requirement. */
export function isShotInScoringZone(
  localWx: number,
  wz: number,
  halfWidth: number,
  crossbarZ: number,
  zone: ScoringZone,
): {
  ok: boolean
  failReason?:
    | 'Missed the top corner!'
    | 'Missed the low zone!'
    | 'Missed the high zone!'
} {
  if (zone === 'anywhere') return {ok: true}
  if (zone === 'corners') {
    return isTopCornerGoal(localWx, wz, halfWidth, crossbarZ)
      ? {ok: true}
      : {ok: false, failReason: 'Missed the top corner!'}
  }
  if (zone === 'low') {
    return wz <= crossbarZ * 0.46
      ? {ok: true}
      : {ok: false, failReason: 'Missed the low zone!'}
  }
  return wz >= crossbarZ * 0.54
    ? {ok: true}
    : {ok: false, failReason: 'Missed the high zone!'}
}

/** Computes seeded wind lateral acceleration from Ruleset v1 (`0` when `off`). */
export function computeGoalWindAccel(r: RulesetV1, shotIndex: number): number {
  if (r.ball.wind === 'off') return 0
  const idx = r.ball.wind === 'fixed' ? 0 : Math.max(0, shotIndex)
  const dir = seededFloat(r.seed, idx, 1) < 0.5 ? -1 : 1
  const mag =
    TWIST_TUNING.windMinAccel +
    seededFloat(r.seed, idx, 2) *
      (TWIST_TUNING.windMaxAccel - TWIST_TUNING.windMinAccel)
  return dir * mag
}

/** Computes moving Golden Patch target circle in local goal coords for `(seed, goalsScored)`. */
export function computeGoldenPatchCenter(
  seed: number,
  goalsScored: number,
  halfWidth: number,
  crossbarZ: number,
): {localWx: number; wz: number; radius: number} {
  const rx = seededFloat(seed, goalsScored, 21)
  const rz = seededFloat(seed, goalsScored, 22)
  const spanX = Math.max(0.2, halfWidth - 0.24)
  const localWx = (rx * 2 - 1) * spanX
  const wz = clamp(0.24 + rz * (crossbarZ - 0.46), 0.2, crossbarZ - 0.2)
  return {localWx, wz, radius: 0.26}
}

/** Computes moving goal center X at elapsed active clock `clockSec`. */
export function computeMovingGoalCenterX(
  moving: boolean,
  clockSec: number,
): number {
  if (!moving) return 0
  return Math.sin(clockSec * 1.15) * 0.28
}

/** Returns whether the ball currently on the spot is a 3-point Golden Ball. */
export function isNextBallGolden(
  currentGoals: number,
  twistId?: TwistId | null,
): boolean {
  return (
    twistId === 'golden_ball' &&
    (currentGoals + 1) % TWIST_TUNING.goldenEveryNGoals === 0
  )
}

/** Returns challenge points earned for scoring the Nth goal (`nextGoalNumber` is 1-based). */
export function getGoldenBallGoalPoints(
  nextGoalNumber: number,
  twistId?: TwistId | null,
): number {
  if (
    twistId === 'golden_ball' &&
    nextGoalNumber > 0 &&
    nextGoalNumber % TWIST_TUNING.goldenEveryNGoals === 0
  ) {
    return TWIST_TUNING.goldenGoalPoints
  }
  return 1
}

/** Computes points awarded for a scored goal under `RulesetV1` (golden cadence / patch / combo). */
export function computeShotGoalPoints(params: {
  nextGoalNumber: number
  consecutiveComboStreak: number
  hitGoldenPatch: boolean
  r: RulesetV1
}): number {
  const {nextGoalNumber, consecutiveComboStreak, hitGoldenPatch, r} = params
  const cadenceN = r.rules.goldenEveryN ?? 0
  let pts =
    cadenceN > 0 && nextGoalNumber > 0 && nextGoalNumber % cadenceN === 0
      ? TWIST_TUNING.goldenGoalPoints
      : 1
  if (hitGoldenPatch) {
    pts *= 3
  }
  if (r.rules.combo) {
    const mult = Math.min(4, Math.max(1, consecutiveComboStreak))
    pts *= mult
  }
  return pts
}

export type FieldObstacle = {
  kind: 'wall_player' | 'cone' | 'post'
  wx: number
  wy: number
  halfWidthW: number
  heightZ: number
  jerseyNum?: number
}

/**
 * Computes seeded physical obstacles for Phase D (`wall_1`..`wall_3`, `cones`, `center_post`).
 * Returns an empty array for `'none'` so Classic & Daily Twist runs pay zero cost.
 */
export function computeFieldObstacles(
  type: ObstacleType | undefined,
  seed: number,
  goalCenterWx: number,
  crossbarZ: number,
  shotIndex = 0,
): FieldObstacle[] {
  if (!type || type === 'none') return []
  if (type === 'center_post') {
    return [
      {
        kind: 'post',
        wx: goalCenterWx,
        wy: 0.96,
        halfWidthW: 0.085,
        heightZ: crossbarZ,
      },
    ]
  }
  if (type === 'cones') {
    const shift = (seededFloat(seed, shotIndex, 61) - 0.5) * 0.24
    return [-0.62, 0, 0.62].map(x => ({
      kind: 'cone',
      wx: goalCenterWx + x + shift,
      wy: 0.58,
      halfWidthW: 0.135,
      heightZ: 0.36,
    }))
  }
  const count = type === 'wall_3' ? 3 : type === 'wall_2' ? 2 : 1
  const wallCenter =
    goalCenterWx + (seededFloat(seed, shotIndex, 62) - 0.5) * 0.42
  const spacing = 0.29
  const out: FieldObstacle[] = []
  for (let i = 0; i < count; i++) {
    const offset = (i - (count - 1) / 2) * spacing
    out.push({
      kind: 'wall_player',
      wx: wallCenter + offset,
      wy: 0.62,
      halfWidthW: 0.145,
      heightZ: 0.62,
      jerseyNum: i + 2,
    })
  }
  return out
}

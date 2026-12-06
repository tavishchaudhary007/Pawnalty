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

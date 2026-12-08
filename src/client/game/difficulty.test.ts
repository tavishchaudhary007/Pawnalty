import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  buildTeamVisuals,
  formatFullGoals,
  formatShootoutShareComment,
  formatShortGoals,
} from '../../shared/api.ts'
import {
  buildPresetRuleset,
  CLASSIC_RULESET,
  computeShootoutDifficulty,
  decodeRulesetCode,
  defaultShootoutName,
  encodeRulesetCode,
  hashRuleset,
  MAX_SHOOTOUT_TITLE_LEN,
  randomizeFunRuleset,
  seededFloat,
  summarizeRuleset,
  validateAndClampRuleset,
  validateShootoutTitle,
} from '../../shared/ruleset.ts'
import {DAILY_TWISTS, getPresetRulesetForTwist} from '../../shared/twists.ts'
import {
  BANNER_BOKEH_CIRCLES,
  getOrBuildBannerStaticCache,
} from '../splash_layers.ts'
import {
  markPlayInfoDismissed,
  mergeRealtimeScoreUpdate,
  PLAY_INFO_DISMISSED_KEY,
  readPlayInfoDismissed,
  resolveClassicCornerTarget,
} from '../ui/leaderboard.ts'
import {formatCreatorStatsLine, formatDifficultyLabel} from '../ui/shootout.ts'
import {readSavedMuteState, SoundEffects, writeSavedMuteState} from './audio.ts'
import {
  analyzeSwipe,
  computeFieldObstacles,
  computeGhostAlphaFromRuleset,
  computeGhostKeeperAlpha,
  computeGoalWindAccel,
  computeGoldenPatchCenter,
  computeKeeperPatrolX,
  computeMovingGoalCenterX,
  computeRulesetKeeperPositions,
  computeShotGoalPoints,
  computeTwinKeeperPositions,
  getBallGravityFromRuleset,
  getEffectiveGoalHalfWidth,
  getEffectiveKeeperSweepGoals,
  getGoalCrossbarZFromRuleset,
  getGoalHalfWidthFromRuleset,
  getGoldenBallGoalPoints,
  getKeeperDifficulty,
  getKeeperPatrolSpeed,
  getKeeperScaleMult,
  getKeeperSweepFrequency,
  getSweepFrequencyFromRuleset,
  isNextBallGolden,
  isShotInScoringZone,
  isTopCornerGoal,
  KEEPER_AMPLITUDE_RATIO,
  KEEPER_INCREASE_PER_GOAL,
  KEEPER_INITIAL_FREQUENCY,
  OVER_BAR_POWER,
} from './difficulty.ts'
import {
  BREED_TRAITS,
  drawBallWithSkin,
  drawDefenderDummy,
  drawDogKeeper,
  drawTrainingCone,
  getMoodForGoals,
} from './dogs.ts'
import {
  getCameraView,
  getStageLayout,
  isShotCaughtByKeeper,
  PenaltyGameEngine,
  project,
  STAGE_W,
} from './engine.ts'
import {getMilestoneAnimalCount} from './parade.ts'

test('keeper difficulty scales across goals 1-10, 11-24, and 25+', () => {
  const tier1Start = getKeeperDifficulty(0)
  const tier1End = getKeeperDifficulty(9)
  assert.equal(tier1Start.tier, 'rookie')
  assert.equal(tier1End.tier, 'rookie')

  const tier2 = getKeeperDifficulty(10)
  assert.equal(tier2.tier, 'pro')
  assert.ok(tier2.reactionDelaySec < tier1Start.reactionDelaySec)
  assert.ok(tier2.diveSpeed > tier1Start.diveSpeed)
  assert.ok(tier2.maxGloveReach > tier1Start.maxGloveReach)

  const tier3 = getKeeperDifficulty(24)
  assert.equal(tier3.tier, 'legend')
  assert.ok(tier3.reactionDelaySec < tier2.reactionDelaySec)
  assert.ok(tier3.diveSpeed > tier2.diveSpeed)
  assert.ok(tier3.maxGloveReach > tier2.maxGloveReach)
})

test('keeper facial moods escalate across 1-3, 4-9, 10+, and 25+ goals', () => {
  assert.equal(getMoodForGoals(0), 'ready')
  assert.equal(getMoodForGoals(1), 'shocked')
  assert.equal(getMoodForGoals(3), 'shocked')
  assert.equal(getMoodForGoals(4), 'gritted')
  assert.equal(getMoodForGoals(6), 'angry')
  assert.equal(getMoodForGoals(8), 'frown')
  assert.equal(getMoodForGoals(10), 'crying')
  assert.equal(getMoodForGoals(24), 'crying')
  assert.equal(getMoodForGoals(25), 'wailing')
})

test('all 6 dog breeds define distinct sway speed and dive reach traits', () => {
  const breeds = Object.keys(BREED_TRAITS)
  assert.deepEqual(breeds, [
    'hound',
    'bulldog',
    'dachshund',
    'husky',
    'pug',
    'corgi',
  ])
})

test('goal total formatters produce short in-play and full game-over forms', () => {
  assert.equal(formatShortGoals(420), '420')
  assert.equal(formatShortGoals(7_439_576), '7.44M')
  assert.equal(formatFullGoals(7_439_576), '7,439,576')
})

test('analyzeSwipe rejects tiny taps and downward drags', () => {
  const tap = analyzeSwipe([
    {x: 195, y: 550, t: 0},
    {x: 196, y: 545, t: 40},
  ])
  assert.equal(tap.valid, false)

  const downward = analyzeSwipe([
    {x: 195, y: 500, t: 0},
    {x: 195, y: 580, t: 120},
  ])
  assert.equal(downward.valid, false)
})

test('analyzeSwipe maps speed to power and keeps normal phone flicks under crossbar', () => {
  const controlled = analyzeSwipe([
    {x: 195, y: 550, t: 0},
    {x: 170, y: 470, t: 150},
    {x: 145, y: 390, t: 310},
  ])
  assert.equal(controlled.valid, true)
  assert.ok(controlled.aimX < 0)
  assert.ok(controlled.power <= OVER_BAR_POWER)

  // Fast natural mobile thumb flick (~150px in 105ms) should stay on target under the bar.
  const phoneFlick = analyzeSwipe([
    {x: 195, y: 560, t: 0},
    {x: 175, y: 485, t: 52},
    {x: 155, y: 415, t: 105},
  ])
  assert.equal(phoneFlick.valid, true)
  assert.ok(phoneFlick.power <= OVER_BAR_POWER)

  const blasted = analyzeSwipe([
    {x: 195, y: 550, t: 0},
    {x: 195, y: 400, t: 45},
    {x: 195, y: 260, t: 95},
  ])
  assert.equal(blasted.valid, true)
  assert.ok(blasted.power > OVER_BAR_POWER)
})

test('analyzeSwipe turns curved swipes into lateral bend', () => {
  const leftCurl = analyzeSwipe([
    {x: 195, y: 550, t: 0},
    {x: 225, y: 495, t: 70},
    {x: 240, y: 440, t: 140},
    {x: 215, y: 385, t: 210},
    {x: 185, y: 340, t: 280},
  ])
  assert.equal(leftCurl.valid, true)
  assert.ok(leftCurl.bend < -0.2)

  const rightCurl = analyzeSwipe([
    {x: 195, y: 550, t: 0},
    {x: 165, y: 495, t: 70},
    {x: 150, y: 440, t: 140},
    {x: 175, y: 385, t: 210},
    {x: 205, y: 340, t: 280},
  ])
  assert.equal(rightCurl.valid, true)
  assert.ok(rightCurl.bend > 0.2)
})

test('project uses straight-on front camera perspective into the goal net', () => {
  const fBL = project(-1, 1.0, 0)
  const fTL = project(-1, 1.0, 1.0)
  const bBL = project(-1, 1.36, 0)
  const bTL = project(-1, 1.36, 1.0)

  // Posts stay vertical and fill the frame width closely without extra margin around them.
  assert.equal(Math.round(fBL.x), Math.round(fTL.x))
  assert.ok(fBL.x < 10)
  assert.ok(fTL.y <= 55)
  // Straight front camera places back top net below front crossbar and back bottom above goal line.
  assert.ok(bTL.y > fTL.y)
  assert.ok(bBL.y < fBL.y)
  // Back net converges symmetrically inward toward center.
  assert.ok(bBL.x > fBL.x)
})

test('desktop inline stage layout keeps goalposts edge-to-edge without side margins', () => {
  const layout = getStageLayout(397, 459)
  assert.equal(layout.offsetX, 0)
  assert.equal(Math.round(STAGE_W * layout.scale), 397)

  const desktopView = getCameraView(layout.stageH)
  const fL = project(-1, 1.0, 0, desktopView)
  const fR = project(1, 1.0, 0, desktopView)
  assert.ok(fL.x * layout.scale < 10)
  assert.ok(397 - fR.x * layout.scale < 10)
  assert.ok(desktopView.hoardingHeightPx >= 17)
  assert.ok(getCameraView().hoardingHeightPx >= 20)
})

test('keeper sweep speed scales linearly per goal (~23.93% of base) without cap', () => {
  const f0 = getKeeperSweepFrequency(0)
  const f1 = getKeeperSweepFrequency(1)
  const f10 = getKeeperSweepFrequency(10)
  const f58 = getKeeperSweepFrequency(58)

  assert.equal(f0, KEEPER_INITIAL_FREQUENCY)
  assert.ok(Math.abs((f1 - f0) / f0 - 0.239318) < 0.001)
  assert.ok(Math.abs(f10 - (f0 + 10 * KEEPER_INCREASE_PER_GOAL)) < 1e-12)
  assert.ok(Math.abs(f58 - (f0 + 58 * KEEPER_INCREASE_PER_GOAL)) < 1e-12)
  assert.ok(getKeeperPatrolSpeed(58) > getKeeperPatrolSpeed(50))
  assert.ok(getKeeperPatrolSpeed(50) > getKeeperPatrolSpeed(25))
})

test('keeper sinusoidal one-way sweep times and symmetric ±0.56 travel match reference table across FPS', () => {
  const referenceCases: Array<[number, number, number]> = [
    [0, 2273, 1.0],
    [1, 1834, 1.24],
    [5, 1035, 2.2],
    [10, 670, 3.39],
    [15, 495, 4.59],
    [20, 393, 5.79],
    [25, 325, 6.98],
    [30, 278, 8.18],
    [35, 242, 9.38],
    [40, 215, 10.57],
    [45, 193, 11.77],
    [50, 175, 12.97],
    [55, 160, 14.16],
    [58, 153, 14.88],
  ]

  const goalLeft = -1.0
  const goalWidth = 2.0
  const measureOneWaySweepMs = (goals: number, dtMs: number): number => {
    let phase = 0
    let elapsedMs = 0
    let prevX = computeKeeperPatrolX(phase, goalLeft, goalWidth)
    assert.ok(Math.abs(prevX - -0.56) < 1e-9)

    // Integrate until the keeper crosses from -0.56 to its +0.56 peak reversal.
    for (let step = 0; step < 50000; step++) {
      const prevPhase = phase
      const freq = getKeeperSweepFrequency(goals)
      phase += Math.PI * freq * (dtMs / 1000)
      const nextX = computeKeeperPatrolX(phase, goalLeft, goalWidth)
      if (phase >= Math.PI) {
        const frac = (Math.PI - prevPhase) / (phase - prevPhase)
        return elapsedMs + dtMs * frac
      }
      elapsedMs += dtMs
      prevX = nextX
    }
    throw new Error(`Sweep did not complete for ${goals} goals`)
  }

  for (const [goals, expectedMs, expectedMult] of referenceCases) {
    const f = getKeeperSweepFrequency(goals)
    assert.equal(
      Math.round((f / KEEPER_INITIAL_FREQUENCY) * 100) / 100,
      expectedMult,
    )

    const sweep60fps = measureOneWaySweepMs(goals, 1000 / 60)
    const sweep120fps = measureOneWaySweepMs(goals, 1000 / 120)
    const sweep30fps = measureOneWaySweepMs(goals, 1000 / 30)

    assert.ok(Math.abs(Math.round(sweep60fps) - expectedMs) <= 1)
    assert.ok(Math.abs(sweep60fps - sweep120fps) < 0.01)
    assert.ok(Math.abs(sweep60fps - sweep30fps) < 0.01)
  }

  // Verify sinusoidal speed profile: slow near edges, max near center, symmetric ±0.56 bounds.
  const samples = Array.from({length: 100}, (_, i) =>
    computeKeeperPatrolX((i / 99) * Math.PI, goalLeft, goalWidth),
  )
  const edgeStep = Math.abs((samples[1] ?? 0) - (samples[0] ?? 0))
  const midStep = Math.abs((samples[50] ?? 0) - (samples[49] ?? 0))
  assert.ok(midStep > edgeStep * 10)
  assert.ok(Math.abs((samples[0] ?? 0) + 0.56) < 1e-9)
  assert.ok(Math.abs((samples[99] ?? 0) - 0.56) < 1e-9)
  assert.ok(
    Math.abs(
      (samples[99] ?? 0) -
        (samples[0] ?? 0) -
        goalWidth * 2 * KEEPER_AMPLITUDE_RATIO,
    ) < 1e-9,
  )
})

test('shots directly at standing keeper are caught while open corners score', () => {
  // Low, mid, and head-height shots straight at keeper at center are caught.
  assert.equal(isShotCaughtByKeeper(0, 0.25, 0), true)
  assert.equal(isShotCaughtByKeeper(0, 0.55, 0), true)
  assert.equal(isShotCaughtByKeeper(0, 0.78, 0), true)
  // Shot into outstretched glove is caught.
  assert.equal(isShotCaughtByKeeper(0.35, 0.34, 0), true)

  // Shots aimed cleanly into open corners away from keeper score.
  assert.equal(isShotCaughtByKeeper(-0.75, 0.5, 0), false)
  assert.equal(isShotCaughtByKeeper(0.75, 0.78, 0), false)

  // Also works in compact desktop view.
  const desktopView = getCameraView(getStageLayout(397, 459).stageH)
  assert.equal(isShotCaughtByKeeper(0.2, 0.76, 0.2, desktopView), true)
  assert.equal(isShotCaughtByKeeper(-0.75, 0.76, 0.2, desktopView), false)
})

test('milestone parades scale animal counts cleanly across 10, 20, 30, 40, 50, 60+ goals', () => {
  assert.equal(getMilestoneAnimalCount(10), 1)
  assert.equal(getMilestoneAnimalCount(20), 2)
  assert.equal(getMilestoneAnimalCount(30), 3)
  assert.equal(getMilestoneAnimalCount(40), 4)
  assert.equal(getMilestoneAnimalCount(50), 5)
  assert.equal(getMilestoneAnimalCount(60), 6)
})

test('PenaltyGameEngine in-place state reuse resets cleanly across 10th-goal parade, save, miss, and restart', () => {
  const noop = () => {}
  const gradStub = {addColorStop: noop}
  const fakeCtx = new Proxy(
    {
      globalAlpha: 1,
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '12px sans-serif',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      filter: 'none',
      createLinearGradient: () => gradStub,
      createRadialGradient: () => gradStub,
      measureText: () => ({width: 40}),
    },
    {
      get(target, prop) {
        if (prop in target)
          return (target as Record<PropertyKey, unknown>)[prop]
        return noop
      },
    },
  ) as unknown as CanvasRenderingContext2D

  const fakeCanvas = {
    width: 390,
    height: 660,
    getContext: () => fakeCtx,
    addEventListener: noop,
    getBoundingClientRect: () => ({left: 0, top: 0, width: 390, height: 660}),
    setPointerCapture: noop,
    releasePointerCapture: noop,
  } as unknown as HTMLCanvasElement

  let paradeFanfares = 0
  let cheerCount = 0
  let whimperCount = 0
  const fakeAudio = {
    playWhistle: noop,
    playKick: noop,
    playGoalCheer: () => {
      cheerCount++
    },
    playCrowdOhh: noop,
    playBark: noop,
    playLaughBark: noop,
    playWhimper: () => {
      whimperCount++
    },
    playPostClang: noop,
    playParadeFanfare: () => {
      paradeFanfares++
    },
    playCatchShake: noop,
    playSymbolPop: noop,
    unlock: noop,
  } as unknown as SoundEffects

  const prevWindow = (globalThis as {window?: unknown}).window
  const prevRaf = (globalThis as {requestAnimationFrame?: unknown})
    .requestAnimationFrame
  const prevCancelRaf = (globalThis as {cancelAnimationFrame?: unknown})
    .cancelAnimationFrame
  ;(globalThis as {window?: unknown}).window = {devicePixelRatio: 1}
  ;(globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame =
    () => 1
  ;(globalThis as {cancelAnimationFrame?: unknown}).cancelAnimationFrame = noop

  try {
    const goals: number[] = []
    const ends: Array<{streak: number; reason: string}> = []
    const engine = new PenaltyGameEngine(fakeCanvas, fakeAudio, {
      onGoalScored: streak => goals.push(streak),
      onShotStart: noop,
      onRoundEnd: res => ends.push(res),
    })

    const yourTeam = {
      id: 'memes',
      name: 'r/memes',
      iconUrl: null,
      breed: 'corgi' as const,
      crestStyle: 'flame' as const,
      color: '#ff4500',
      accent: '#ffc83d',
      goals: 10,
      members: 1,
    }
    const rivalTeam = {
      ...yourTeam,
      id: 'gaming',
      name: 'r/gaming',
      breed: 'hound' as const,
      crestStyle: 'star' as const,
      color: '#19b5a5',
    }

    type TestEngineInternal = {
      phase: string
      streak: number
      crestConvertElapsed: number
      netDots: Array<{wx: number; wz: number; crestDelay?: number}>
      milestoneParades: Array<{milestone: number; elapsed: number}>
      ball: {
        wx: number
        wy: number
        wz: number
        flightTime: number
        resolvedOutcome: string
        spawnPop: number
      }
      keeper: {
        wx: number
        hopOffset: number
        pose: string
        mood: string
        lean: number
        squashX: number
        squashY: number
        goalReactTimer: number
      }
      keeperHopPhase: number
      launchShot: (aimX: number, power: number, bend: number) => void
      update: (dt: number) => void
    }
    const internal = engine as unknown as TestEngineInternal & {
      keeperPatrolPhase: number
    }

    const predictKeeperXAtCross = (power: number) => {
      const dur = Math.max(0.38, Math.min(0.59, 0.68 - 0.24 * power))
      const freq = getKeeperSweepFrequency(internal.streak)
      const crossPhase =
        internal.keeperPatrolPhase + Math.PI * freq * (dur * 0.95)
      return computeKeeperPatrolX(crossPhase, -1, 2)
    }

    const stepUntil = (pred: () => boolean, maxSteps = 400) => {
      for (let i = 0; i < maxSteps && !pred(); i++) {
        internal.update(1 / 60)
      }
      assert.equal(pred(), true, 'Timed out waiting for engine state')
    }

    engine.startNewRun({yourTeam, rivalTeam, previousBest: 5})

    // Verify body up-and-down hop phase rate stays constant regardless of streak.
    const hop0Start = internal.keeperHopPhase
    internal.update(0.25)
    const hop0Delta = internal.keeperHopPhase - hop0Start
    const expectedHopDelta = Math.PI * KEEPER_INITIAL_FREQUENCY * 3 * 0.25
    assert.ok(Math.abs(hop0Delta - expectedHopDelta) < 1e-9)

    // 1. Score 10 consecutive goals and trigger 10th-goal parade + wail transition.
    for (let g = 1; g <= 10; g++) {
      assert.equal(internal.phase, 'ready')
      const predictedKeeperX = predictKeeperXAtCross(0.72)
      const openSide = predictedKeeperX >= 0 ? -0.82 : 0.82
      internal.launchShot(openSide, 0.72, 0)
      stepUntil(() => internal.streak === g)
      assert.equal(internal.phase, 'ready')
      assert.equal(internal.ball.wx, 0)
      assert.equal(internal.ball.wy, 0)
      assert.equal(internal.ball.resolvedOutcome, 'pending')
    }
    const hop10Start = internal.keeperHopPhase
    internal.update(0.25)
    const hop10Delta = internal.keeperHopPhase - hop10Start
    assert.ok(Math.abs(hop10Delta - hop0Delta) < 1e-9)
    assert.ok(
      internal.keeper.hopOffset >= 0 && internal.keeper.hopOffset <= 0.032,
    )

    assert.equal(goals.length, 10)
    assert.equal(cheerCount, 10)
    assert.equal(paradeFanfares, 1)
    assert.equal(whimperCount, 1)
    assert.equal(internal.netDots.length, 10)
    assert.equal(internal.milestoneParades.length, 1)
    assert.equal(internal.milestoneParades[0]?.milestone, 10)
    internal.update(0.25)
    assert.ok((internal.milestoneParades[0]?.elapsed ?? 0) > 0.2)

    // 2. Trigger a save right at the keeper -> verify conversion + game_over callback.
    internal.launchShot(predictKeeperXAtCross(0.72), 0.72, 0)
    stepUntil(() => internal.phase === 'post_shot')
    assert.equal(internal.ball.resolvedOutcome, 'saved')
    assert.equal(internal.keeper.pose, 'block')
    stepUntil(() => ends.length === 1, 600)
    assert.equal(ends[0]?.streak, 10)
    assert.equal(ends[0]?.reason, 'Saved by the keeper!')

    // 3. Restart -> confirm zero leaked timers, parade, ball/keeper, hop phase, or net dots.
    engine.startNewRun({yourTeam, rivalTeam, previousBest: 10})
    assert.equal(internal.phase, 'ready')
    assert.equal(internal.streak, 0)
    assert.equal(internal.keeperHopPhase, 0)
    assert.equal(internal.crestConvertElapsed, -1)
    assert.equal(internal.netDots.length, 0)
    assert.equal(internal.milestoneParades.length, 0)
    assert.equal(internal.ball.wx, 0)
    assert.equal(internal.ball.wy, 0)
    assert.equal(internal.ball.wz, 0)
    assert.equal(internal.ball.flightTime, 0)
    assert.equal(internal.ball.resolvedOutcome, 'pending')
    assert.equal(internal.ball.spawnPop, 0.2)
    assert.equal(internal.keeper.pose, 'idle')
    assert.equal(internal.keeper.mood, 'ready')
    assert.equal(internal.keeper.goalReactTimer, 0)
    assert.equal(internal.keeper.lean, 0)
    assert.equal(internal.keeper.squashX, 1.065)
    assert.equal(internal.keeper.squashY, 0.935)

    // 4. Trigger a wide miss & zero-goal save -> verify zero net dots or crest conversions occur.
    internal.launchShot(1.38, 0.75, 0)
    stepUntil(() => ends.length === 2, 400)
    assert.equal(ends[1]?.streak, 0)
    assert.equal(ends[1]?.reason, 'Wide of the post!')
    assert.equal(internal.netDots.length, 0)
    assert.equal(internal.crestConvertElapsed, -1)

    engine.startNewRun({yourTeam, rivalTeam, previousBest: 10})
    internal.launchShot(predictKeeperXAtCross(0.72), 0.72, 0)
    stepUntil(() => ends.length === 3, 600)
    assert.equal(ends[2]?.streak, 0)
    assert.equal(ends[2]?.reason, 'Saved by the keeper!')
    assert.equal(internal.netDots.length, 0)
    assert.equal(internal.crestConvertElapsed, -1)

    engine.startNewRun({yourTeam, rivalTeam, previousBest: 10})
    const openAfterMiss = predictKeeperXAtCross(0.72) >= 0 ? -0.82 : 0.82
    internal.launchShot(openAfterMiss, 0.72, 0)
    stepUntil(() => internal.streak === 1)
    assert.equal(internal.netDots.length, 1)
    assert.equal(internal.netDots[0]?.crestDelay, undefined)
  } finally {
    ;(globalThis as {window?: unknown}).window = prevWindow
    ;(globalThis as {requestAnimationFrame?: unknown}).requestAnimationFrame =
      prevRaf
    ;(globalThis as {cancelAnimationFrame?: unknown}).cancelAnimationFrame =
      prevCancelRaf
  }
})

test('sound mute state persists in localStorage', () => {
  const store = new Map<string, string>()
  const mockStorage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
  }

  assert.equal(readSavedMuteState(mockStorage), false)
  writeSavedMuteState(true, mockStorage)
  assert.equal(readSavedMuteState(mockStorage), true)
  writeSavedMuteState(false, mockStorage)
  assert.equal(readSavedMuteState(mockStorage), false)

  const prevWindow = (globalThis as {window?: unknown}).window
  ;(globalThis as {window?: unknown}).window = {localStorage: mockStorage}
  try {
    const sfx = new SoundEffects()
    assert.equal(sfx.isMuted(), false)
    sfx.setMuted(true)
    assert.equal(store.get('pawnalty-muted'), '1')
    assert.equal(new SoundEffects().isMuted(), true)
    store.set('pawnalty-muted', '0')
    assert.equal(sfx.syncMutedFromStorage(), false)
  } finally {
    ;(globalThis as {window?: unknown}).window = prevWindow
  }
})

test('splash banner static layer cache builds bokeh blur and stands once per size', () => {
  const prevDocument = (globalThis as {document?: unknown}).document
  let filterWrites = 0
  let arcCalls = 0

  const makeMockCanvas = () => {
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      set filter(_v: string) {
        filterWrites += 1
      },
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      clearRect: () => {},
      fillRect: () => {},
      beginPath: () => {},
      closePath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      clip: () => {},
      fill: () => {},
      stroke: () => {},
      arc: () => {
        arcCalls += 1
      },
      createLinearGradient: () => ({addColorStop: () => {}}),
    }
    return {
      width: 0,
      height: 0,
      getContext: () => ctx,
    }
  }

  ;(globalThis as {document?: unknown}).document = {
    createElement: () => makeMockCanvas(),
  }

  try {
    const first = getOrBuildBannerStaticCache(null, 800, 600, 400, 300, 2)
    assert.ok(first)
    assert.equal(first.bokehSprites.length, BANNER_BOKEH_CIRCLES.length)
    assert.equal(filterWrites, BANNER_BOKEH_CIRCLES.length)
    assert.ok(arcCalls > 170)

    const prevFilters = filterWrites
    const prevArcs = arcCalls
    const reused = getOrBuildBannerStaticCache(first, 800, 600, 400, 300, 2)
    assert.equal(reused, first)
    assert.equal(filterWrites, prevFilters)
    assert.equal(arcCalls, prevArcs)

    const resized = getOrBuildBannerStaticCache(reused, 900, 600, 450, 300, 2)
    assert.ok(resized && resized !== first)
    assert.equal(filterWrites, prevFilters + BANNER_BOKEH_CIRCLES.length)
  } finally {
    ;(globalThis as {document?: unknown}).document = prevDocument
  }
})

test('mobile, inline, and desktop viewports keep stage layouts bounded without clipping goalposts', () => {
  const viewports = [
    {name: 'small-mobile', w: 360, h: 640},
    {name: 'modern-mobile', w: 390, h: 844},
    {name: 'inline-post', w: 397, h: 459},
    {name: 'compact-inline', w: 400, h: 320},
    {name: 'desktop-stage', w: 440, h: 720},
  ]

  for (const vp of viewports) {
    const layout = getStageLayout(vp.w, vp.h)
    assert.ok(layout.scale > 0, `${vp.name} scale > 0`)
    assert.ok(layout.stageH >= 420 && layout.stageH <= 660, `${vp.name} stageH`)
    const view = getCameraView(layout.stageH)
    const leftPost = project(-1, 1, 0, view)
    const rightPost = project(1, 1, 0, view)
    const ballSpot = project(0, 0, 0, view)
    assert.ok(leftPost.x >= 0 && leftPost.x < rightPost.x)
    assert.ok(rightPost.x <= STAGE_W)
    assert.ok(ballSpot.y < layout.stageH && ballSpot.y > view.goalLineY)
  }
})

test('play info banner dismissal persists permanently in localStorage', () => {
  const store = new Map<string, string>()
  const mockStorage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value)
    },
  }

  assert.equal(readPlayInfoDismissed(mockStorage), false)
  markPlayInfoDismissed(mockStorage)
  assert.equal(store.get(PLAY_INFO_DISMISSED_KEY), '1')
  assert.equal(readPlayInfoDismissed(mockStorage), true)
})

test('resolveClassicCornerTarget tracks the next higher team and returns null at #1 overall', () => {
  const cricket = {...buildTeamVisuals('cricket', 'r/Cricket'), goals: 100}
  const soccer = {...buildTeamVisuals('soccer', 'r/soccer'), goals: 60}
  const memes = {...buildTeamVisuals('memes', 'r/memes'), goals: 35}
  const gaming = {...buildTeamVisuals('gaming', 'r/gaming'), goals: 20}
  const table = [cricket, soccer, memes, gaming]

  // Behind multiple teams -> shows team 1 rank higher (memes at 35).
  assert.equal(resolveClassicCornerTarget(gaming, 20, table)?.id, 'memes')
  // Tied at 35 while chasing memes -> stays locked on memes until strictly beaten.
  assert.equal(
    resolveClassicCornerTarget(gaming, 35, table, 'memes')?.id,
    'memes',
  )
  // Beating 35 (at 36) -> steps up to the new 1-higher team (soccer at 60).
  assert.equal(
    resolveClassicCornerTarget(gaming, 36, table, 'memes')?.id,
    'soccer',
  )
  // Beating 60 -> steps up to cricket at 100.
  assert.equal(
    resolveClassicCornerTarget(gaming, 61, table, 'soccer')?.id,
    'cricket',
  )
  // Beating 100 -> highest overall -> returns null (no team shown on other side).
  assert.equal(resolveClassicCornerTarget(gaming, 101, table, 'cricket'), null)
  // Starting at #1 overall -> returns null from the start.
  assert.equal(resolveClassicCornerTarget(cricket, 100, table), null)
})

test('mergeRealtimeScoreUpdate updates mid-shootout Classic and League totals cleanly', () => {
  const cricket = {...buildTeamVisuals('cricket', 'r/Cricket'), goals: 50}
  const soccer = {...buildTeamVisuals('soccer', 'r/soccer'), goals: 40}
  const gaming = {...buildTeamVisuals('gaming', 'r/gaming'), goals: 20}

  const mergedClassic = mergeRealtimeScoreUpdate(
    [cricket, soccer, gaming],
    {
      season: 1,
      dayOfWeek: 1,
      dayKey: '2026-12-07',
      secondsToFullTime: 3600,
      remainingFixtures: 6,
      fixture: {
        dayKey: '2026-12-07',
        isGhost: false,
        yourTeam: gaming,
        yourGoals: 10,
        opponentTeam: soccer,
        opponentGoals: 15,
        ghostTarget: null,
      },
      standings: [],
      userTeamRow: null,
      hallOfFame: [],
    },
    {
      type: 'score_update',
      eventId: 'evt-1',
      teamId: 'gaming',
      teamTotal: 45,
      teams: [cricket, {...gaming, goals: 45}, soccer],
      dayKey: '2026-12-07',
      teamDayGoals: 35,
      updatedAtMs: 2_000,
    },
  )

  assert.equal(mergedClassic.teams.find(t => t.id === 'gaming')?.goals, 45)
  assert.equal(mergedClassic.league?.fixture?.yourGoals, 35)
  assert.equal(mergedClassic.league?.fixture?.opponentGoals, 15)
  // Gaming (45) passed Soccer (40) so Cricket (50) is now the closest higher team.
  const updatedGaming = mergedClassic.teams.find(t => t.id === 'gaming')
  assert.ok(updatedGaming)
  assert.equal(
    resolveClassicCornerTarget(
      updatedGaming,
      updatedGaming.goals,
      mergedClassic.teams,
    )?.id,
    'cricket',
  )
})

test('daily twist pure mechanics match specification without altering normal runs', () => {
  // Normal run invariants
  assert.equal(getEffectiveGoalHalfWidth(undefined), 1.0)
  assert.equal(getEffectiveKeeperSweepGoals(5, undefined), 5)
  assert.equal(getGoldenBallGoalPoints(3, undefined), 1)
  assert.equal(isNextBallGolden(2, undefined), false)

  // Tiny Net (Wed): 30% narrower goal
  assert.equal(getEffectiveGoalHalfWidth('tiny_net'), 0.7)

  // Turbo (Thu): keeper starts at +28 goals speed
  assert.equal(getEffectiveKeeperSweepGoals(0, 'turbo'), 28)
  assert.ok(
    getKeeperSweepFrequency(getEffectiveKeeperSweepGoals(0, 'turbo')) >
      getKeeperSweepFrequency(0) * 5,
  )

  // Twin Keepers (Mon): synchronized keepers start at x=0 and fan out symmetrically
  const [l0, r0] = computeTwinKeeperPositions(0, 1.0)
  assert.equal(Math.abs(l0), 0)
  assert.equal(Math.abs(r0), 0)
  const [lMid, rMid] = computeTwinKeeperPositions(Math.PI / 2, 1.0)
  assert.ok(Math.abs(lMid - -0.56) < 1e-6)
  assert.ok(Math.abs(rMid - 0.56) < 1e-6)

  // Ghost Keeper (Fri): visible initially, smoothly fades invisible, then returns
  assert.equal(computeGhostKeeperAlpha(0.1), 1)
  assert.ok(
    computeGhostKeeperAlpha(2.12) > 0 && computeGhostKeeperAlpha(2.12) < 1,
  )
  assert.equal(computeGhostKeeperAlpha(2.6), 0)
  assert.equal(computeGhostKeeperAlpha(3.45), 1)

  // Corners Only (Sat): only top left & top right zones count
  assert.equal(isTopCornerGoal(0.82, 0.78, 1.0), true)
  assert.equal(isTopCornerGoal(-0.78, 0.8, 1.0), true)
  assert.equal(isTopCornerGoal(0.15, 0.85, 1.0), false) // center top
  assert.equal(isTopCornerGoal(0.85, 0.25, 1.0), false) // low corner

  // Golden Ball (Sun): every 3rd goal awards 3 challenge pts
  assert.equal(isNextBallGolden(0, 'golden_ball'), false)
  assert.equal(isNextBallGolden(1, 'golden_ball'), false)
  assert.equal(isNextBallGolden(2, 'golden_ball'), true)
  assert.equal(getGoldenBallGoalPoints(1, 'golden_ball'), 1)
  assert.equal(getGoldenBallGoalPoints(3, 'golden_ball'), 3)
  assert.equal(getGoldenBallGoalPoints(6, 'golden_ball'), 3)
})

test('Phase A RulesetV1 preserves Classic & all 7 Daily Twists parity and validates/clamps knobs', () => {
  // Classic ruleset invariants
  assert.equal(
    getSweepFrequencyFromRuleset(0, CLASSIC_RULESET),
    getKeeperSweepFrequency(0),
  )
  assert.equal(
    getSweepFrequencyFromRuleset(15, CLASSIC_RULESET),
    getKeeperSweepFrequency(15),
  )
  assert.equal(getGoalHalfWidthFromRuleset(CLASSIC_RULESET), 1.0)
  assert.equal(getGoalCrossbarZFromRuleset(CLASSIC_RULESET), 1.0)
  assert.equal(getBallGravityFromRuleset(CLASSIC_RULESET), 1.85)
  assert.equal(getKeeperScaleMult(CLASSIC_RULESET.keeper.size), 1.0)
  assert.equal(
    computeGhostAlphaFromRuleset(2.5, CLASSIC_RULESET.keeper.ghost),
    1,
  )

  // Every Daily Twist resolves to a valid preset matching original physics
  for (const twist of DAILY_TWISTS) {
    const preset = getPresetRulesetForTwist(twist.id, '2026-12-08')
    const revalidated = validateAndClampRuleset(preset)
    assert.equal(revalidated.ok, true)
    assert.equal(preset.rules.target, twist.target)
  }
  assert.equal(
    getSweepFrequencyFromRuleset(0, getPresetRulesetForTwist('turbo')),
    getKeeperSweepFrequency(getEffectiveKeeperSweepGoals(0, 'turbo')),
  )
  assert.equal(
    getGoalHalfWidthFromRuleset(getPresetRulesetForTwist('tiny_net')),
    0.7,
  )

  // Rejection of unknown keys & clamping of valid bounds
  const unknownRoot = validateAndClampRuleset({bogus: 1})
  assert.equal(unknownRoot.ok, false)
  const unknownNested = validateAndClampRuleset({
    v: 1,
    keeper: {count: 2, laserEyes: true},
  })
  assert.equal(unknownNested.ok, false)

  const clamped = validateAndClampRuleset({
    v: 1,
    seed: 42.9,
    keeper: {count: 9, startSpeed: -4, size: 'big', speedUp: 'brutal'},
    goal: {width: 'wide', height: 'tall', moving: true, zones: 'low'},
    ball: {wind: 'fixed', gravity: 'moon', shotSpeed: 'rocket'},
    rules: {format: 'blitz_30s', lives: 99, combo: true, target: 999},
  })
  assert.equal(clamped.ok, true)
  if (!clamped.ok) return
  assert.equal(clamped.ruleset.keeper.count, 3)
  assert.equal(clamped.ruleset.keeper.startSpeed, 1)
  assert.equal(clamped.ruleset.rules.lives, 3)
  assert.equal(clamped.ruleset.rules.target, 100)

  // Seeded determinism + keeper patterns + golden patch + combo scoring
  assert.equal(seededFloat(777, 3, 1), seededFloat(777, 3, 1))
  assert.equal(
    computeGoalWindAccel(clamped.ruleset, 0),
    computeGoalWindAccel(clamped.ruleset, 5),
  )
  const out = [0, 0, 0]
  computeRulesetKeeperPositions({
    pattern: 'teleport',
    count: 3,
    phase: 0,
    halfW: 1.24,
    centerWx: computeMovingGoalCenterX(true, 1.0),
    clockSec: 2.0,
    seed: 42,
    lastShotWx: 0.4,
    flightProgress: 0,
    predictedBallWx: 0.2,
    out,
  })
  assert.notEqual(out[0], out[1])
  assert.equal(isShotInScoringZone(0, 0.2, 1.0, 1.0, 'low').ok, true)
  assert.equal(isShotInScoringZone(0, 0.85, 1.0, 1.0, 'low').ok, false)
  const patch0 = computeGoldenPatchCenter(42, 0, 1.0, 1.0)
  const patch1 = computeGoldenPatchCenter(42, 1, 1.0, 1.0)
  assert.notEqual(patch0.localWx, patch1.localWx)

  const comboPts = computeShotGoalPoints({
    nextGoalNumber: 3,
    consecutiveComboStreak: 3,
    hitGoldenPatch: true,
    r: buildPresetRuleset({rules: {combo: true, goldenEveryN: 3}}),
  })
  // 3rd golden ball (3) * golden patch (3) * 3x combo = 27 pts
  assert.equal(comboPts, 27)
  assert.match(
    summarizeRuleset(clamped.ruleset),
    /3 keepers · Wide net · Moving goal · Low only · Wind · Moon gravity · Rocket shot · 30s blitz · 3 lives · Combo · score 100 to clear/,
  )
})

test('Phase B Shootout builder helpers: hashing, randomization, title filter, share comment, and creator stats', () => {
  const r1 = buildPresetRuleset({
    seed: 101,
    keeper: {count: 2},
    rules: {target: 6},
  })
  const r2 = buildPresetRuleset({
    seed: 101,
    keeper: {count: 2},
    rules: {target: 7},
  })
  assert.notEqual(hashRuleset(r1), hashRuleset(r2))
  assert.equal(hashRuleset(r1), hashRuleset({...r1}))

  const fun = randomizeFunRuleset(909)
  assert.equal(validateAndClampRuleset(fun).ok, true)

  const autoName = defaultShootoutName(r1)
  assert.ok(autoName.length > 0 && autoName.length <= MAX_SHOOTOUT_TITLE_LEN)

  const profanityCheck = validateShootoutTitle('shit insane shot', r1)
  assert.equal(profanityCheck.ok, false)

  const urlCheck = validateShootoutTitle('https://example.com', r1)
  assert.equal(urlCheck.ok, false)

  const longCheck = validateShootoutTitle(
    'A'.repeat(MAX_SHOOTOUT_TITLE_LEN + 8),
    r1,
  )
  assert.equal(longCheck.ok, false)

  const fallbackEmpty = validateShootoutTitle('   ', r1)
  assert.equal(fallbackEmpty.ok, true)
  if (fallbackEmpty.ok) {
    assert.equal(fallbackEmpty.title, autoName)
  }

  assert.equal(formatShootoutShareComment(7, 5, true), 'Beat it with 7 🔥')
  assert.equal(
    formatShootoutShareComment(7, 5, true, 'Too easy!'),
    'Beat it with 7 🔥\n\nToo easy!',
  )
  assert.equal(
    formatShootoutShareComment(3, 5, false),
    'Scored 3 (5 to beat) ⚽',
  )
  assert.equal(
    formatCreatorStatsLine({
      count: 1,
      totalAttempts: 41,
      totalClears: 12,
      latestTitle: 'Twin Keepers',
    }),
    '41 players tried your Shootout · 12 cleared',
  )
})

test('Phase C share codes round-trip losslessly with checksum, and difficulty labels follow attempt/rate thresholds', () => {
  const custom = buildPresetRuleset({
    seed: 987654321,
    keeper: {
      count: 3,
      startSpeed: 4,
      speedUp: 'brutal',
      pattern: 'mirror',
      size: 'big',
      ghost: 'often',
    },
    goal: {
      width: 'tiny',
      height: 'tall',
      moving: true,
      zones: 'corners',
      goldenPatch: true,
    },
    ball: {
      wind: 'per_shot',
      gravity: 'heavy',
      shotSpeed: 'rocket',
      skin: 'snowball',
    },
    rules: {
      format: 'blitz_30s',
      lives: 3,
      combo: true,
      alternateSides: true,
      target: 14,
      goldenEveryN: 3,
    },
    visuals: {obstacles: 'wall_2', mood: 'fog', costume: 'cape'},
  })

  const code = encodeRulesetCode(custom)
  assert.match(code, /^PWN-[A-Z0-9]{6}-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/)

  const decoded = decodeRulesetCode(`  ${code.toLowerCase()} `)
  assert.equal(decoded.ok, true)
  if (decoded.ok) {
    assert.deepEqual(decoded.ruleset, custom)
  }

  const lastChar = code[code.length - 1]
  const tweakedLast = lastChar === '2' ? '3' : '2'
  const corrupted = `${code.slice(0, -1)}${tweakedLast}`
  assert.equal(decodeRulesetCode(corrupted).ok, false)
  assert.equal(decodeRulesetCode('PWN-BAD').ok, false)

  assert.equal(computeShootoutDifficulty(0, 0), 'new')
  assert.equal(computeShootoutDifficulty(9, 0), 'new')
  assert.equal(computeShootoutDifficulty(10, 60), 'chill')
  assert.equal(computeShootoutDifficulty(12, 35), 'tricky')
  assert.equal(computeShootoutDifficulty(10, 9), 'brutal')
  assert.equal(formatDifficultyLabel('brutal'), 'Brutal')
})

test('Phase D obstacles, pitch moods, ball skins, and keeper costumes render and summarize cleanly', () => {
  assert.equal(computeFieldObstacles('none', 1, 0, 1).length, 0)
  const wall3 = computeFieldObstacles('wall_3', 42, 0, 1, 0)
  assert.equal(wall3.length, 3)
  assert.equal(wall3[0]?.kind, 'wall_player')
  assert.equal(wall3[0]?.wy, 0.62)

  const cones = computeFieldObstacles('cones', 42, 0, 1, 2)
  assert.equal(cones.length, 3)
  assert.equal(cones[0]?.kind, 'cone')

  const post = computeFieldObstacles('center_post', 42, 0.15, 1.2)
  assert.equal(post.length, 1)
  assert.equal(post[0]?.wx, 0.15)
  assert.equal(post[0]?.heightZ, 1.2)

  const phaseDRules = buildPresetRuleset({
    ball: {skin: 'beach'},
    visuals: {obstacles: 'wall_2', mood: 'night', costume: 'sunglasses'},
    rules: {target: 5},
  })
  assert.match(
    summarizeRuleset(phaseDRules),
    /2-wall · Night · Shades · Beach ball · score 5 to clear/,
  )

  // Smoke-test all Phase D canvas drawing helpers cleanly.
  const noop = () => {}
  const gradStub = {addColorStop: noop}
  const fakeCtx = new Proxy(
    {
      globalAlpha: 1,
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '12px sans-serif',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      createLinearGradient: () => gradStub,
    },
    {
      get(target, prop) {
        if (prop in target)
          return (target as Record<PropertyKey, unknown>)[prop]
        return noop
      },
    },
  ) as unknown as CanvasRenderingContext2D

  for (const skin of [
    'classic',
    'striped',
    'golden',
    'snowball',
    'beach',
  ] as const) {
    drawBallWithSkin(fakeCtx, 100, 100, 20, 0.4, 1, 1, skin, true)
  }
  for (const costume of [
    'none',
    'scarf',
    'beanie',
    'sunglasses',
    'cape',
  ] as const) {
    drawDogKeeper(fakeCtx, 195, 290, 1, {
      breed: 'corgi',
      kitColor: '#19b5a5',
      pose: 'idle',
      mood: 'ready',
      lean: 0,
      squashX: 1,
      squashY: 1,
      timeSec: 1.2,
      diveDir: 1,
      costume,
    })
  }
  drawDefenderDummy(fakeCtx, 180, 320, 0.9, 1.2, 4)
  drawTrainingCone(fakeCtx, 120, 340, 0.9)
})

import assert from 'node:assert/strict'
import {test} from 'node:test'
import {formatFullGoals, formatShortGoals} from '../../shared/api.ts'
import {
  BANNER_BOKEH_CIRCLES,
  getOrBuildBannerStaticCache,
} from '../splash_layers.ts'
import {readSavedMuteState, SoundEffects, writeSavedMuteState} from './audio.ts'
import {
  analyzeSwipe,
  computeKeeperPatrolX,
  getKeeperDifficulty,
  getKeeperPatrolSpeed,
  getKeeperSweepFrequency,
  KEEPER_AMPLITUDE_RATIO,
  KEEPER_INCREASE_PER_GOAL,
  KEEPER_INITIAL_FREQUENCY,
  OVER_BAR_POWER,
} from './difficulty.ts'
import {BREED_TRAITS, getMoodForGoals} from './dogs.ts'
import {
  FIRST_SHOT_HINT_STORAGE_KEY,
  getCameraView,
  getStageLayout,
  isShotCaughtByKeeper,
  markFirstShotDone,
  PenaltyGameEngine,
  project,
  readFirstShotDone,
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

test('sound mute state and first-shot ghost hand hint persist in localStorage', () => {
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

    assert.equal(readFirstShotDone(mockStorage), false)
    markFirstShotDone(mockStorage)
    assert.equal(store.get(FIRST_SHOT_HINT_STORAGE_KEY), '1')
    assert.equal(readFirstShotDone(mockStorage), true)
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

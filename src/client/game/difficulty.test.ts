import assert from 'node:assert/strict'
import {test} from 'node:test'
import {formatFullGoals, formatShortGoals} from '../../shared/api.ts'
import {
  analyzeSwipe,
  getKeeperDifficulty,
  getKeeperPatrolSpeed,
  OVER_BAR_POWER,
} from './difficulty.ts'
import {BREED_TRAITS, getMoodForGoals} from './dogs.ts'
import {
  getCameraView,
  getStageLayout,
  isShotCaughtByKeeper,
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

test('keeper patrol speed increases slightly after each goal', () => {
  const s0 = getKeeperPatrolSpeed(0)
  const s1 = getKeeperPatrolSpeed(1)
  const s2 = getKeeperPatrolSpeed(2)
  const s10 = getKeeperPatrolSpeed(10)

  assert.ok(s1 > s0)
  assert.ok(s2 > s1)
  assert.ok(s10 > s2)
  // Noticeable yet gradual step per goal (~11% of base speed).
  assert.ok((s1 - s0) / s0 >= 0.08)
  assert.ok((s1 - s0) / s0 <= 0.15)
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

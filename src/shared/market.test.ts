import assert from 'node:assert/strict'
import test from 'node:test'
import {
  allowedOutcomes,
  decimalOdds,
  displayPools,
  FP_RULES,
  impliedShare,
  isEarlyOdds,
  isRefundResult,
  marketLockAtMs,
  outcomeFromGoals,
  parseMatchId,
  potentialPayout,
  settlementPayout,
  underdogFor,
} from './market.ts'

test('early odds: an empty market shows 1/3 and 3.0x from display seeds', () => {
  const pools = [0, 0, 0] as const
  assert.equal(isEarlyOdds(pools), true)
  assert.deepEqual(displayPools(pools), [100, 100, 100])
  assert.equal(impliedShare(pools, 0), 1 / 3)
  assert.equal(decimalOdds(pools, 1), 3)
})

test('early odds use seeds below 300 real FP, real pools from 300', () => {
  const early = [100, 0, 100] as const // 200 real: seeds -> 200, 100, 200
  assert.equal(isEarlyOdds(early), true)
  assert.equal(impliedShare(early, 0), 0.4)
  assert.equal(decimalOdds(early, 1), 5)
  const real = [150, 50, 100] as const // 300 real: no seeds
  assert.equal(isEarlyOdds(real), false)
  assert.deepEqual(displayPools(real), [150, 50, 100])
  assert.equal(impliedShare(real, 0), 0.5)
  assert.equal(decimalOdds(real, 2), 3)
  // Nobody on an outcome: no odds, not infinity.
  assert.equal(decimalOdds([300, 0, 0], 1), 0)
})

test('payout = floor(stake x real total / real winning pool), seeds never pay', () => {
  const pools = [100, 125, 100] as const // real total 325
  assert.equal(settlementPayout(100, pools, 0), 325) // 32500 / 100
  assert.equal(settlementPayout(50, pools, 1), 130) // 16250 / 125
  assert.equal(settlementPayout(10, pools, 2), 32) // 3250 / 100 = 32.5 -> 32 (remainder burned)
  assert.equal(potentialPayout(10, pools, 2), 32)
  // Paid out never exceeds what was staked.
  const split = [60, 0, 40] as const // two winners staked 20 + 40, 40 lost
  const paid = settlementPayout(20, split, 0) + settlementPayout(40, split, 0)
  assert.equal(paid, 99) // 33 + 66, one FP burned by rounding
  assert.ok(paid <= 100)
})

test('everyone backed the winner pays 1.0x; no winner backer refunds', () => {
  assert.equal(settlementPayout(40, [100, 0, 0], 0), 40)
  assert.equal(isRefundResult([100, 0, 0], 0), false)
  // Nobody backed the draw and it happened: refund every stake.
  assert.equal(isRefundResult([60, 0, 40], 1), true)
  assert.equal(settlementPayout(60, [60, 0, 40], 1), 60)
})

test('same goals is a draw', () => {
  assert.equal(outcomeFromGoals(4, 4), 1)
  assert.equal(outcomeFromGoals(5, 3), 0)
  assert.equal(outcomeFromGoals(2, 9), 2)
})

test('picks lock at 12:00 UTC of the match day', () => {
  assert.equal(marketLockAtMs('2026-12-08'), Date.UTC(2026, 11, 8, 12, 0, 0))
})

test('your own match: only your team to win is allowed', () => {
  const ids = {a: 'cricket', b: 'soccer'}
  assert.deepEqual(allowedOutcomes(ids, 'cricket'), [0])
  assert.deepEqual(allowedOutcomes(ids, 'soccer'), [2])
  assert.deepEqual(allowedOutcomes(ids, 'nba'), [0, 1, 2])
  assert.deepEqual(allowedOutcomes(ids, null), [0, 1, 2])
})

test('underdog: real FP only, draws excluded, 65%, 100 FP, 5 predictors', () => {
  // B win holds 73% of the two win outcomes: team A is the underdog.
  const dog = underdogFor([30, 500, 80], [2, 9, 4])
  assert.equal(dog?.side, 0)
  assert.ok(Math.abs((dog?.shareAgainst ?? 0) - 80 / 110) < 1e-9)
  assert.ok((dog?.shareAgainst ?? 0) >= FP_RULES.underdogShare)
  // Draw FP does not count toward the share.
  assert.equal(underdogFor([50, 1000, 50], [3, 9, 3]), null)
  // Under 100 real FP on the two wins: no banner.
  assert.equal(underdogFor([10, 0, 80], [2, 0, 4]), null)
  // Under 5 predictors on the two wins: no banner.
  assert.equal(underdogFor([20, 0, 180], [1, 0, 3]), null)
  // Just under 65%: no banner. 65%: banner.
  assert.equal(underdogFor([36, 0, 64], [3, 0, 3]), null)
  assert.equal(underdogFor([35, 0, 65], [3, 0, 3])?.side, 0)
  // Team B is the underdog when team A is the favourite.
  assert.equal(underdogFor([180, 0, 20], [4, 0, 2])?.side, 2)
})

test('match ids: sorted slugs only, no ghost matches', () => {
  assert.deepEqual(parseMatchId('cricket|soccer'), {a: 'cricket', b: 'soccer'})
  assert.equal(parseMatchId('soccer|cricket'), null)
  assert.equal(parseMatchId('cricket|ghost'), null)
  assert.equal(parseMatchId('nonsense'), null)
  assert.equal(parseMatchId(42), null)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatChipCountdown,
  formatCountdown,
  msUntilNextUtcDay,
  reviveText,
  shouldShowTomorrowCard,
  streakText,
} from './tomorrow.ts'

const DAY = 24 * 60 * 60 * 1000

test('the countdown targets 00:00 UTC and rolls over exactly at midnight', () => {
  const noon = Date.UTC(2026, 11, 8, 12, 0, 0)
  assert.equal(msUntilNextUtcDay(noon), 12 * 60 * 60 * 1000)
  // One second before midnight: 1 s left.
  assert.equal(msUntilNextUtcDay(Date.UTC(2026, 11, 8, 23, 59, 59)), 1000)
  // At midnight the next match day is a full day away (never 0).
  assert.equal(msUntilNextUtcDay(Date.UTC(2026, 11, 9, 0, 0, 0)), DAY)
  // One millisecond after midnight.
  assert.equal(msUntilNextUtcDay(Date.UTC(2026, 11, 9, 0, 0, 0, 1)), DAY - 1)
  // A countdown that crosses midnight lands on the new day's full length.
  const before = Date.UTC(2026, 11, 8, 23, 59, 58)
  const left = msUntilNextUtcDay(before)
  assert.equal(left, 2000)
  assert.equal(msUntilNextUtcDay(before + left), DAY)
})

test('countdown text for the card and the chip', () => {
  assert.equal(
    formatCountdown(5 * 3600_000 + 12 * 60_000 + 3_000),
    '5h 12m 03s',
  )
  assert.equal(formatCountdown(59_000), '0m 59s')
  assert.equal(formatCountdown(-5), '0m 00s')
  assert.equal(
    formatChipCountdown(5 * 3600_000 + 12 * 60_000 + 59_000),
    '5h 12m',
  )
  assert.equal(formatChipCountdown(4 * 60_000), '4m')
})

test('the full card is once per day, at exits only, never mid-run or before a run', () => {
  const base = {
    enabled: true,
    hasData: true,
    shownToday: false,
    runsThisSession: 1,
    runInProgress: false,
  }
  assert.equal(shouldShowTomorrowCard(base), true)
  assert.equal(shouldShowTomorrowCard({...base, shownToday: true}), false)
  assert.equal(shouldShowTomorrowCard({...base, runsThisSession: 0}), false)
  assert.equal(shouldShowTomorrowCard({...base, runInProgress: true}), false)
  assert.equal(shouldShowTomorrowCard({...base, enabled: false}), false)
  assert.equal(shouldShowTomorrowCard({...base, hasData: false}), false)
})

test('streak and revive lines', () => {
  assert.equal(streakText(12), '🔥 12 - play tomorrow to keep it')
  assert.equal(streakText(0), 'Play tomorrow to start a streak')
  assert.equal(
    reviveText({held: 1, ready: true, daysToNext: null}),
    'Revive ready',
  )
  assert.equal(
    reviveText({held: 0, ready: false, daysToNext: 2}),
    '2 days to your next Revive',
  )
  assert.equal(
    reviveText({held: 0, ready: false, daysToNext: 1}),
    '1 day to your next Revive',
  )
})

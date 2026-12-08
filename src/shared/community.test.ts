import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildRivalryLines,
  pickDailyQuestion,
  TWIST_QUESTIONS,
} from './community.ts'
import {DAILY_TWISTS} from './twists.ts'

test('every twist has 2-3 question templates', () => {
  for (const t of DAILY_TWISTS) {
    const n = TWIST_QUESTIONS[t.id].length
    assert.ok(n >= 2 && n <= 3, t.id)
  }
})

test('question is deterministic by date and uses the twist', () => {
  const a = pickDailyQuestion('twin_keepers', '2026-12-07')
  assert.equal(a, pickDailyQuestion('twin_keepers', '2026-12-07'))
  assert.ok(TWIST_QUESTIONS.twin_keepers.includes(a))
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
  const withTeam = days.map(d => pickDailyQuestion('wind', d, 'soccer'))
  assert.ok(withTeam.every(q => q.length > 0))
})

test('rivalry lines pick the 3 closest decided matches, no weekday', () => {
  const lines = buildRivalryLines([
    {home: 'cricket', away: 'soccer', homeGoals: 412, awayGoals: 390},
    {home: 'nba', away: 'nfl', homeGoals: 300, awayGoals: 100},
    {home: 'a', away: 'b', homeGoals: 50, awayGoals: 49},
    {home: 'c', away: 'd', homeGoals: 20, awayGoals: 20},
    {home: 'e', away: 'ghost', homeGoals: 9, awayGoals: 8, isGhost: true},
    {home: 'f', away: 'g', homeGoals: 70, awayGoals: 60},
  ])
  assert.deepEqual(lines, [
    'r/a beat r/b 50-49. Rematch?',
    'r/f beat r/g 70-60. Rematch?',
    'r/cricket beat r/soccer 412-390. Rematch?',
  ])
})

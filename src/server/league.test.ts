import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildTeamVisuals, formatLeagueGameOverLine} from '../shared/api.ts'
import {
  addUtcDays,
  buildDailyFixtures,
  getLeagueCalendar,
  parseGhostTarget,
  settleDayFixtures,
  sortLeagueStandings,
} from './league.ts'

test('league calendar maps Monday-Sunday 7-day UTC seasons accurately', () => {
  const monMs = Date.UTC(2026, 11, 7, 12, 0, 0) // Monday Dec 7, 2026
  const mon = getLeagueCalendar(monMs)
  assert.equal(mon.dayKey, '2026-12-07')
  assert.equal(mon.yesterdayKey, '2026-12-06')
  assert.equal(mon.season, 1)
  assert.equal(mon.dayOfWeek, 1)
  assert.equal(mon.remainingFixtures, 6)

  const thu = getLeagueCalendar(Date.UTC(2026, 11, 10, 0, 0, 0))
  assert.equal(thu.season, 1)
  assert.equal(thu.dayOfWeek, 4)
  assert.equal(thu.remainingFixtures, 3)

  const sun = getLeagueCalendar(Date.UTC(2026, 11, 13, 23, 59, 59))
  assert.equal(sun.season, 1)
  assert.equal(sun.dayOfWeek, 7)
  assert.equal(sun.remainingFixtures, 0)
  assert.equal(sun.secondsToFullTime, 1)

  const nextMon = getLeagueCalendar(Date.UTC(2026, 11, 14, 0, 0, 0))
  assert.equal(nextMon.season, 2)
  assert.equal(nextMon.yesterdaySeason, 1)
  assert.equal(nextMon.yesterdayDayOfWeek, 7)
  assert.equal(addUtcDays(nextMon.dayKey, -1), '2026-12-13')
})

test('matchmaking pairs neighbors, swaps only close repeats, and assigns Ghost to odd team', () => {
  // Even count with close repeat -> swaps #2 and #3.
  const closeFixtures = buildDailyFixtures([
    {
      slug: 'alpha',
      yesterdayGoals: 100,
      lifetimeGoals: 300,
      lastOpponent: 'beta',
    },
    {
      slug: 'beta',
      yesterdayGoals: 95,
      lifetimeGoals: 250,
      lastOpponent: 'alpha',
    },
    {slug: 'gamma', yesterdayGoals: 90, lifetimeGoals: 200, lastOpponent: null},
    {slug: 'delta', yesterdayGoals: 40, lifetimeGoals: 100, lastOpponent: null},
  ])
  assert.equal(closeFixtures.alpha, 'gamma')
  assert.equal(closeFixtures.gamma, 'alpha')
  assert.equal(closeFixtures.beta, 'delta')
  assert.equal(closeFixtures.delta, 'beta')

  // Large gap prevents forced blowout swap, keeps repeat opponent.
  const wideGapFixtures = buildDailyFixtures([
    {
      slug: 'alpha',
      yesterdayGoals: 200,
      lifetimeGoals: 500,
      lastOpponent: 'beta',
    },
    {
      slug: 'beta',
      yesterdayGoals: 190,
      lifetimeGoals: 400,
      lastOpponent: 'alpha',
    },
    {slug: 'gamma', yesterdayGoals: 20, lifetimeGoals: 50, lastOpponent: null},
    {slug: 'delta', yesterdayGoals: 15, lifetimeGoals: 40, lastOpponent: null},
  ])
  assert.equal(wideGapFixtures.alpha, 'beta')
  assert.equal(wideGapFixtures.beta, 'alpha')

  // Odd team out receives Ghost with min 10 target; first day falls back to lifetimeGoals.
  const oddDayOne = buildDailyFixtures([
    {slug: 't1', yesterdayGoals: 0, lifetimeGoals: 90, lastOpponent: null},
    {slug: 't2', yesterdayGoals: 0, lifetimeGoals: 60, lastOpponent: null},
    {slug: 't3', yesterdayGoals: 0, lifetimeGoals: 5, lastOpponent: null},
  ])
  assert.equal(oddDayOne.t1, 't2')
  assert.equal(oddDayOne.t2, 't1')
  assert.equal(parseGhostTarget(oddDayOne.t3), 10)
})

test('settlement scores win=3, draw=1, loss=0, ghost matches, and tiebreakers Pts -> GD -> GF', () => {
  const {updatedRecords} = settleDayFixtures(
    '2026-12-07',
    {
      alpha: 'beta',
      beta: 'alpha',
      gamma: 'delta',
      delta: 'gamma',
      echo: 'GHOST:12',
    },
    new Map([
      ['alpha', 50],
      ['beta', 50],
      ['gamma', 30],
      ['delta', 10],
      ['echo', 18],
    ]),
    new Map(),
  )

  assert.deepEqual(updatedRecords.get('alpha'), {
    p: 1,
    w: 0,
    d: 1,
    l: 0,
    gf: 50,
    ga: 50,
    pts: 1,
  })
  assert.deepEqual(updatedRecords.get('beta'), {
    p: 1,
    w: 0,
    d: 1,
    l: 0,
    gf: 50,
    ga: 50,
    pts: 1,
  })
  assert.deepEqual(updatedRecords.get('gamma'), {
    p: 1,
    w: 1,
    d: 0,
    l: 0,
    gf: 30,
    ga: 10,
    pts: 3,
  })
  assert.deepEqual(updatedRecords.get('echo'), {
    p: 1,
    w: 1,
    d: 0,
    l: 0,
    gf: 18,
    ga: 12,
    pts: 3,
  })

  // Gamma (+20 GD) leads Echo (+6 GD), both on 3 Pts.
  const ranked = sortLeagueStandings(
    [...updatedRecords.entries()].map(([slug, r]) => ({slug, ...r})),
  )
  assert.deepEqual(
    ranked.map(r => r.slug),
    ['gamma', 'echo', 'alpha', 'beta', 'delta'],
  )
})

test('formatLeagueGameOverLine reports ahead, behind, tie, and Ghost targets cleanly', () => {
  const yours = buildTeamVisuals('cricket', 'r/Cricket')
  const rival = buildTeamVisuals('soccer', 'r/soccer')

  assert.equal(
    formatLeagueGameOverLine(7, {
      dayKey: '2026-12-07',
      isGhost: false,
      yourTeam: yours,
      yourGoals: 317,
      opponentTeam: rival,
      opponentGoals: 100,
      ghostTarget: null,
    }),
    "+7 for r/Cricket. You're 217 ahead",
  )

  assert.equal(
    formatLeagueGameOverLine(3, {
      dayKey: '2026-12-07',
      isGhost: false,
      yourTeam: yours,
      yourGoals: 40,
      opponentTeam: rival,
      opponentGoals: 55,
      ghostTarget: null,
    }),
    "+3 for r/Cricket. You're 15 behind",
  )

  assert.equal(
    formatLeagueGameOverLine(5, {
      dayKey: '2026-12-07',
      isGhost: true,
      yourTeam: yours,
      yourGoals: 14,
      opponentTeam: null,
      opponentGoals: 10,
      ghostTarget: 10,
    }),
    "+5 for r/Cricket. You're 4 ahead of Ghost",
  )

  assert.equal(
    formatLeagueGameOverLine(0, {
      dayKey: '2026-12-07',
      isGhost: false,
      yourTeam: yours,
      yourGoals: 20,
      opponentTeam: rival,
      opponentGoals: 20,
      ghostTarget: null,
    }),
    'r/Cricket: All square (20–20)',
  )
})

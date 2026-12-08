import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createJourneys,
  endlessProgress,
  shotProgress,
  type TelemetryLike,
} from './journeys.ts'

const receipt = {status: 'JOURNEY_RECEIPT_DENIED_PLAYTEST'}

/** A fake client that records every call, with an active journey id like the real one. */
function makeFake() {
  const calls: string[] = []
  let active: string | null = null
  let counter = 0
  const client: TelemetryLike = {
    async startJourney() {
      active = `j${++counter}`
      calls.push('startJourney')
      return {journeyId: active, receipt}
    },
    async progress(input) {
      calls.push(`progress ${active} ${JSON.stringify(input)}`)
      return {receipt}
    },
    async interaction(input) {
      calls.push(`interaction ${JSON.stringify(input)}`)
      return {receipt}
    },
    async endJourney(input) {
      calls.push(`end ${active} ${JSON.stringify(input)}`)
      return {receipt}
    },
    async appReady() {
      calls.push('appReady')
      return {receipt}
    },
    clearJourneyId() {
      active = null
    },
  }
  return {client, calls}
}

function setup() {
  const fake = makeFake()
  const logs: string[] = []
  const journeys = createJourneys(fake.client, line => logs.push(line))
  return {...fake, journeys, logs}
}

test('app ready is sent once', async () => {
  const {journeys, calls} = setup()
  journeys.appReady()
  journeys.appReady()
  await journeys.flush()
  assert.deepEqual(calls, ['appReady'])
})

test('a full Classic run: start on first kick, progress per shot, end with score', async () => {
  const {journeys, calls, logs} = setup()
  journeys.appReady()
  journeys.beginRun({mode: 'classic', twist: null})
  // Nothing is sent before the first kick.
  await journeys.flush()
  assert.deepEqual(calls, ['appReady'])
  journeys.firstKick()
  journeys.firstKick() // never a second start for the same run
  journeys.shot('goal', 1, 5, 1)
  journeys.shot('goal', 2, 5, 2)
  journeys.shot('save', 3, 5, 2)
  journeys.shot('goal', 4, 5, 3)
  journeys.shot('goal', 5, 5, 4)
  journeys.end({score: 4, win: true, complete: true})
  await journeys.flush()
  assert.equal(calls.filter(c => c === 'startJourney').length, 1)
  assert.equal(calls.filter(c => c.startsWith('progress')).length, 5)
  assert.match(calls[2] ?? '', /"progress":0.2/)
  assert.match(calls[2] ?? '', /goal;mode=classic;twist=none/)
  assert.match(
    calls.at(-1) ?? '',
    /end j1 .*"complete":true.*"win":true.*"score":4/,
  )
  console.log(`\n[full Classic run]\n${logs.join('\n')}`)
})

test('a game-over run before the target ends complete=false, win=false', async () => {
  const {journeys, calls, logs} = setup()
  journeys.beginRun({mode: 'challenge', twist: 'wind'})
  journeys.firstKick()
  journeys.shot('goal', 1, 0, 1)
  journeys.shot('miss', 2, 0, 1)
  // Target 5, score 1: lost early.
  journeys.end({score: 1, win: false, complete: false})
  await journeys.flush()
  assert.match(calls.at(-1) ?? '', /"complete":false.*"win":false.*"score":1/)
  assert.match(calls[1] ?? '', /twist=wind/)
  // Endless run: capped curve, never 1.
  assert.match(calls[1] ?? '', /"progress":0.05/)
  console.log(`\n[game-over run]\n${logs.join('\n')}`)
})

test('quitting mid-run ends once with complete=false, never twice', async () => {
  const {journeys, calls, logs} = setup()
  journeys.beginRun({mode: 'league', twist: null})
  journeys.firstKick()
  journeys.shot('goal', 1, 0, 1)
  journeys.leave()
  journeys.leave()
  journeys.end({score: 1, win: true, complete: true}) // late end after leaving: ignored
  await journeys.flush()
  assert.equal(calls.filter(c => c.startsWith('end')).length, 1)
  assert.match(calls.at(-1) ?? '', /"complete":false.*"win":false.*"score":1/)
  console.log(`\n[quit mid-run]\n${logs.join('\n')}`)
})

test('leaving before the first kick sends nothing', async () => {
  const {journeys, calls} = setup()
  journeys.beginRun({mode: 'classic', twist: null})
  journeys.leave()
  await journeys.flush()
  assert.deepEqual(calls, [])
})

test('back to menu then play again is a new journey, ended in order', async () => {
  const {journeys, calls} = setup()
  journeys.beginRun({mode: 'classic', twist: null})
  journeys.firstKick()
  journeys.shot('goal', 1, 0, 1)
  journeys.leave()
  journeys.beginRun({mode: 'classic', twist: null})
  journeys.firstKick()
  journeys.shot('goal', 1, 0, 1)
  await journeys.flush()
  const progress = calls.filter(c => c.startsWith('progress'))
  assert.match(progress[0] ?? '', /progress j1/)
  assert.match(progress[1] ?? '', /progress j2/)
  assert.ok(
    calls.findIndex(c => c.startsWith('end j1')) <
      calls.lastIndexOf('startJourney'),
  )
})

test('a custom shootout run with interactions', async () => {
  const {journeys, calls, logs} = setup()
  journeys.interaction('open_browse')
  journeys.interaction('play_shootout')
  journeys.beginRun({mode: 'shootout', twist: null})
  journeys.firstKick()
  journeys.shot('goal', 1, 5, 2)
  journeys.shot('goal', 2, 5, 5)
  journeys.shot('goal', 3, 5, 8)
  journeys.shot('save', 4, 5, 8)
  journeys.shot('goal', 5, 5, 11)
  journeys.end({score: 11, win: true, complete: true})
  journeys.interaction('open_thread')
  await journeys.flush()
  assert.match(calls[0] ?? '', /open_browse/)
  assert.match(calls.at(-2) ?? '', /"win":true.*"score":11/)
  console.log(`\n[custom shootout]\n${logs.join('\n')}`)
})

test('a failing client never throws into the game', async () => {
  const fake = makeFake()
  fake.client.progress = () => Promise.reject(new Error('network'))
  fake.client.startJourney = () => {
    throw new Error('sync boom')
  }
  const journeys = createJourneys(fake.client)
  journeys.beginRun({mode: 'classic', twist: null})
  journeys.firstKick()
  journeys.shot('goal', 1, 5, 1)
  journeys.end({score: 1, win: true, complete: true})
  await journeys.flush()
})

test('progress is capped for endless runs and exact for fixed runs', () => {
  assert.equal(shotProgress(2, 5), 0.4)
  assert.equal(shotProgress(5, 5), 1)
  assert.equal(endlessProgress(100), 0.95)
  assert.equal(shotProgress(10, 0), 0.5)
})

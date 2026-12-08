import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AUDIO_ACTIVE_STORAGE_KEY,
  type ChannelLike,
  createAudioCoordinator,
} from './audio-coordinator.ts'

/** Two fake posts sharing one in-memory BroadcastChannel bus. */
function makeBus() {
  const members: Array<{fn: (ev: {data: unknown}) => void}> = []
  const make = (): ChannelLike => {
    const me: {fn: (ev: {data: unknown}) => void} = {fn: () => {}}
    members.push(me)
    return {
      postMessage(message) {
        for (const m of members) if (m !== me) m.fn({data: message})
      },
      addEventListener(_t, fn) {
        me.fn = fn
      },
      close() {},
    }
  }
  return make
}

test('a post that starts audio silences the others, never itself', () => {
  const make = makeBus()
  const yielded: string[] = []
  const a = createAudioCoordinator(() => yielded.push('a'), {
    channelFactory: make,
    storage: null,
    onStorage: () => () => {},
  })
  createAudioCoordinator(() => yielded.push('b'), {
    channelFactory: make,
    storage: null,
    onStorage: () => () => {},
  })
  const c = createAudioCoordinator(() => yielded.push('c'), {
    channelFactory: make,
    storage: null,
    onStorage: () => () => {},
  })
  a.announceStart()
  assert.deepEqual(yielded.sort(), ['b', 'c'])
  yielded.length = 0
  c.announceStart()
  assert.deepEqual(yielded.sort(), ['a', 'b'])
})

test('the storage fallback reaches other posts when no channel exists', () => {
  const sub: {fn: ((key: string | null, value: string | null) => void) | null} =
    {fn: null}
  const store = new Map<string, string>()
  let yielded = 0
  const post = createAudioCoordinator(() => yielded++, {
    channelFactory: () => null,
    storage: {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    },
    onStorage: fn => {
      sub.fn = fn
      return () => {}
    },
  })
  // Another post wrote its id: this post yields.
  sub.fn?.(AUDIO_ACTIVE_STORAGE_KEY, 'other-id|123')
  assert.equal(yielded, 1)
  // Its own write is ignored.
  post.announceStart()
  const own = store.get(AUDIO_ACTIVE_STORAGE_KEY) ?? ''
  sub.fn?.(AUDIO_ACTIVE_STORAGE_KEY, own)
  assert.equal(yielded, 1)
})

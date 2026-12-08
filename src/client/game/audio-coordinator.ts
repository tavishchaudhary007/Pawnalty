/**
 * Makes sure only one Pawnalty post plays sound at a time. When a post starts audio
 * it announces itself on a BroadcastChannel (with a localStorage `storage` event as
 * fallback); every other post then yields.
 *
 * Both channels are same-origin only. If the host gives each post its own origin they
 * cannot reach each other, and each post still stays silent until it is tapped.
 */

export const AUDIO_CHANNEL_NAME = 'pawnalty-audio'
export const AUDIO_ACTIVE_STORAGE_KEY = 'pawnalty-audio-active'

export type ChannelLike = {
  postMessage(message: unknown): void
  addEventListener(type: 'message', fn: (ev: {data: unknown}) => void): void
  close(): void
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export type AudioCoordinator = {
  /** Tell every other post that this one is now playing sound. */
  announceStart(): void
  dispose(): void
}

type Deps = {
  channelFactory?: (name: string) => ChannelLike | null
  storage?: StorageLike | null
  /** Subscribes to cross-document storage events; returns an unsubscribe function. */
  onStorage?: (
    fn: (key: string | null, value: string | null) => void,
  ) => () => void
}

function defaultChannel(name: string): ChannelLike | null {
  try {
    if (typeof BroadcastChannel !== 'function') return null
    const channel = new BroadcastChannel(name)
    // Node (tests) only: do not let an open channel keep the process alive.
    ;(channel as unknown as {unref?: () => void}).unref?.()
    return channel as unknown as ChannelLike
  } catch {
    return null
  }
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function defaultOnStorage(
  fn: (key: string | null, value: string | null) => void,
): () => void {
  if (
    typeof window === 'undefined' ||
    typeof window.addEventListener !== 'function'
  ) {
    return () => {}
  }
  const handler = (ev: StorageEvent) => fn(ev.key, ev.newValue)
  window.addEventListener('storage', handler)
  return () => window.removeEventListener('storage', handler)
}

export function createAudioCoordinator(
  onOtherStarted: () => void,
  deps: Deps = {},
): AudioCoordinator {
  const myId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const channel = (deps.channelFactory ?? defaultChannel)(AUDIO_CHANNEL_NAME)
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage

  channel?.addEventListener('message', ev => {
    const data = ev.data as {type?: string; id?: string} | null
    if (data?.type === 'start' && data.id && data.id !== myId) {
      onOtherStarted()
    }
  })

  const unsubscribeStorage = (deps.onStorage ?? defaultOnStorage)(
    (key, value) => {
      if (key !== AUDIO_ACTIVE_STORAGE_KEY || !value) return
      const [id] = value.split('|')
      if (id && id !== myId) onOtherStarted()
    },
  )

  return {
    announceStart() {
      channel?.postMessage({type: 'start', id: myId})
      try {
        storage?.setItem(AUDIO_ACTIVE_STORAGE_KEY, `${myId}|${Date.now()}`)
      } catch {
        // Storage can be blocked in embedded webviews.
      }
    },
    dispose() {
      unsubscribeStorage()
      channel?.close()
    },
  }
}

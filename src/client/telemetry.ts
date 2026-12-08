import {telemetry} from '@devvit/analytics/client/reddit'
import {createJourneys, type TelemetryLike} from './journeys.ts'

/** Set by esbuild: true for dev builds (`npm run build:client`, watch), false for prod. */
declare const __DEV__: boolean | undefined

const isDev = typeof __DEV__ !== 'undefined' && __DEV__

const inner = createJourneys(
  telemetry as unknown as TelemetryLike,
  isDev ? line => console.log(`[journeys] ${line}`) : undefined,
)

/** Wraps a call so telemetry can never throw into the game. */
function guard<A extends unknown[]>(fn: (...args: A) => void) {
  return (...args: A): void => {
    try {
      fn(...args)
    } catch {
      // Telemetry is optional.
    }
  }
}

/**
 * Devvit Journeys telemetry. Fire-and-forget: none of these awaits, throws or
 * blocks, and none of them carries personal data.
 */
export const journeys = {
  appReady: guard(inner.appReady),
  beginRun: guard(inner.beginRun),
  firstKick: guard(inner.firstKick),
  shot: guard(inner.shot),
  interaction: guard(inner.interaction),
  end: guard(inner.end),
  leave: guard(inner.leave),
}

/**
 * Devvit Journeys telemetry logic, kept free of the analytics package so it can be
 * unit-tested with a fake client. Every call is fire-and-forget: nothing here throws,
 * awaits in the caller, or touches the game loop.
 *
 * No personal data goes out: actions and details are mode names, twist names,
 * numbers and booleans only.
 */

export type JourneyReceiptLike = {status: string; message?: string}

export type TelemetryLike = {
  startJourney(): Promise<{journeyId: string; receipt: JourneyReceiptLike}>
  progress(input: {
    progress: number
    action?: string
    actionDetails?: string
  }): Promise<{receipt: JourneyReceiptLike}>
  interaction(input: {
    action: string
    actionDetails?: string
  }): Promise<{receipt: JourneyReceiptLike}>
  endJourney(input?: {
    complete?: boolean
    game?: {win: boolean; score: number}
  }): Promise<{receipt: JourneyReceiptLike}>
  appReady(): Promise<{receipt: JourneyReceiptLike}>
  clearJourneyId(): void
}

export type RunContext = {
  /** `classic`, `league`, `challenge`, `shootout` or `shootout_test`. */
  mode: string
  /** Daily twist id (for example `wind`), or null. */
  twist: string | null
}

export type ShotResult = 'goal' | 'save' | 'miss'

export type InteractionName =
  | 'share_result'
  | 'change_team'
  | 'open_builder'
  | 'builder_test'
  | 'post_shootout'
  | 'open_browse'
  | 'play_shootout'
  | 'revive_used'
  | 'open_league'
  | 'open_thread'

export type RunEnd = {
  score: number
  /** Goals above zero, or the target was beaten (decided by the caller). */
  win: boolean
  /** True when the run finished normally; false when it was lost early or left. */
  complete: boolean
}

type ActiveRun = {
  ctx: RunContext
  started: boolean
  ended: boolean
  shots: number
  score: number
}

/** Progress for endless runs: a capped curve that never reaches 1. */
export function endlessProgress(shots: number): number {
  return Math.max(0, Math.min(0.95, shots / 20))
}

export function shotProgress(shotsTaken: number, maxShots: number): number {
  if (maxShots > 0) return Math.max(0, Math.min(1, shotsTaken / maxShots))
  return endlessProgress(shotsTaken)
}

export function createJourneys(
  client: TelemetryLike,
  log?: (line: string) => void,
) {
  let run: ActiveRun | null = null
  let appReadySent = false
  let looseQueue: Promise<unknown> = Promise.resolve()

  const describe = (ctx: RunContext): string =>
    `mode=${ctx.mode};twist=${ctx.twist ?? 'none'}`

  const emit = (
    name: string,
    payload: unknown,
    call: () => Promise<{receipt: JourneyReceiptLike}>,
  ): Promise<unknown> =>
    Promise.resolve()
      .then(call)
      .then(rsp => {
        log?.(
          `${name} ${JSON.stringify(payload)} -> ${rsp.receipt?.status ?? 'no receipt'}`,
        )
      })
      .catch(() => {
        log?.(`${name} ${JSON.stringify(payload)} -> failed (ignored)`)
      })

  // One global queue: a journey's End is always sent before the next journey starts,
  // so the client's active journey id never crosses between runs.
  const enqueue = (
    name: string,
    payload: unknown,
    call: () => Promise<{receipt: JourneyReceiptLike}>,
  ): void => {
    try {
      looseQueue = looseQueue.then(() => emit(name, payload, call))
    } catch {
      // Telemetry must never break the game.
    }
  }

  const clearIdInOrder = (): void => {
    looseQueue = looseQueue.then(() => {
      try {
        client.clearJourneyId()
      } catch {
        // Ignore.
      }
    })
  }

  const finish = (current: ActiveRun, end: RunEnd): void => {
    if (current.ended) return
    current.ended = true
    if (!current.started) return
    const payload = {
      complete: end.complete,
      game: {win: end.win, score: end.score},
    }
    enqueue('Journey.End', payload, () => client.endJourney(payload))
    // The next run starts a new journey.
    clearIdInOrder()
  }

  return {
    /** The menu or home became interactive. Sent once. */
    appReady(): void {
      if (appReadySent) return
      appReadySent = true
      enqueue('App.Ready', {}, () => client.appReady())
    },

    /** A run is set up. Nothing is sent until the first kick is released. */
    beginRun(ctx: RunContext): void {
      // A previous run that never ended (player went back and started again).
      if (run?.started && !run.ended) {
        finish(run, {complete: false, win: false, score: run.score})
      }
      run = {
        ctx,
        started: false,
        ended: false,
        shots: 0,
        score: 0,
      }
    },

    /** The first kick of the run was released: Journey.Start, once per run. */
    firstKick(): void {
      const current = run
      if (!current || current.started || current.ended) return
      current.started = true
      clearIdInOrder()
      enqueue('Journey.Start', describe(current.ctx), () =>
        client.startJourney().then(rsp => ({receipt: rsp.receipt})),
      )
    },

    /** A shot resolved (goal, save or miss). */
    shot(
      result: ShotResult,
      shotsTaken: number,
      maxShots: number,
      score: number,
    ): void {
      const current = run
      if (!current?.started || current.ended) return
      current.shots = shotsTaken
      current.score = score
      const payload = {
        progress: shotProgress(shotsTaken, maxShots),
        action: 'shot',
        actionDetails: `${result};${describe(current.ctx)}`,
      }
      enqueue('Journey.Progress', payload, () => client.progress(payload))
    },

    /** A committed click (never a press-down). */
    interaction(name: InteractionName): void {
      const payload = {action: name}
      enqueue('Journey.Interaction', payload, () => client.interaction(payload))
    },

    /** The run finished: normally, or lost early. */
    end(result: RunEnd): void {
      if (run) finish(run, result)
    },

    /** The player left mid-run (back to menu, page closed). Best effort, never twice. */
    leave(): void {
      if (run?.started && !run.ended) {
        finish(run, {complete: false, win: false, score: run.score})
      }
    },

    /** Test helper: resolves when everything queued so far was sent. */
    async flush(): Promise<void> {
      await looseQueue
    },
  }
}

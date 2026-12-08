import {buildPresetRuleset, type RulesetV1, seedFromString} from './ruleset.ts'

export type TwistId =
  | 'twin_keepers'
  | 'wind'
  | 'tiny_net'
  | 'turbo'
  | 'ghost_keeper'
  | 'corners_only'
  | 'golden_ball'

export type TwistConfig = {
  id: TwistId
  /** UTC ISO weekday (1 = Monday .. 7 = Sunday). */
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7
  dayName: string
  name: string
  shortRule: string
  /** Tunable target score required to clear today's Challenge. */
  target: number
  /** Unit displayed alongside target (`goals` or `pts`). */
  unit: 'goals' | 'pts'
}

/** Tunable Daily Twist definitions and targets (indexed Mon=1 .. Sun=7 UTC). */
export const DAILY_TWISTS: readonly [TwistConfig, ...TwistConfig[]] = [
  {
    id: 'twin_keepers',
    weekday: 1,
    dayName: 'Monday',
    name: 'Twin Keepers',
    shortRule: 'Two keepers slide center-to-post in sync.',
    target: 5,
    unit: 'goals',
  },
  {
    id: 'wind',
    weekday: 2,
    dayName: 'Tuesday',
    name: 'Wind',
    shortRule: 'Sideways gust bends every shot — watch the arrow.',
    target: 5,
    unit: 'goals',
  },
  {
    id: 'tiny_net',
    weekday: 3,
    dayName: 'Wednesday',
    name: 'Tiny Net',
    shortRule: 'Goal is 30% narrower.',
    target: 4,
    unit: 'goals',
  },
  {
    id: 'turbo',
    weekday: 4,
    dayName: 'Thursday',
    name: 'Turbo',
    shortRule: 'Keeper starts at top speed.',
    target: 4,
    unit: 'goals',
  },
  {
    id: 'ghost_keeper',
    weekday: 5,
    dayName: 'Friday',
    name: 'Ghost Keeper',
    shortRule: 'Keeper vanishes briefly every few seconds.',
    target: 5,
    unit: 'goals',
  },
  {
    id: 'corners_only',
    weekday: 6,
    dayName: 'Saturday',
    name: 'Corners Only',
    shortRule: 'Only top-corner goals count — anything else is a miss!',
    target: 3,
    unit: 'goals',
  },
  {
    id: 'golden_ball',
    weekday: 7,
    dayName: 'Sunday',
    name: 'Golden Ball',
    shortRule: 'Every 3rd goal scores 3 points.',
    target: 8,
    unit: 'pts',
  },
] as const

/** Tunable gameplay constants for Daily Twists. */
export const TWIST_TUNING = {
  tinyNetWidthScale: 0.7,
  turboSpeedEquivalentGoals: 28,
  windMinAccel: 1.5,
  windMaxAccel: 3.8,
  ghostCycleSec: 3.4,
  ghostInvisibleSec: 1.0,
  ghostFadeSec: 0.18,
  cornersMinXRatio: 0.44,
  cornersMinZ: 0.56,
  goldenEveryNGoals: 3,
  goldenGoalPoints: 3,
} as const

/** Tunable streak celebration days and revive limits. */
export const STREAK_TUNING = {
  celebrationDays: [3, 7, 30, 100] as readonly number[],
  reviveEveryDays: 7,
  maxRevivesHeld: 2,
  maxRevivesPerRun: 1,
  revivePromptSeconds: 5,
} as const

export const TWIST_PRESETS: Record<TwistId, Omit<RulesetV1, 'seed'>> = {
  twin_keepers: buildPresetRuleset({
    keeper: {count: 2, pattern: 'scissor'},
    rules: {target: 5},
  }),
  wind: buildPresetRuleset({
    ball: {wind: 'per_shot'},
    rules: {target: 5},
  }),
  tiny_net: buildPresetRuleset({
    goal: {width: 'tiny'},
    rules: {target: 4},
  }),
  turbo: buildPresetRuleset({
    keeper: {startSpeed: 5},
    rules: {target: 4},
  }),
  ghost_keeper: buildPresetRuleset({
    keeper: {ghost: 'sometimes'},
    rules: {target: 5},
  }),
  corners_only: buildPresetRuleset({
    goal: {zones: 'corners'},
    rules: {target: 3},
  }),
  golden_ball: buildPresetRuleset({
    ball: {skin: 'golden'},
    rules: {target: 8, goldenEveryN: 3},
  }),
}

/** Builds a concrete seeded RulesetV1 preset for a Daily Twist ID and optional UTC dayKey. */
export function getPresetRulesetForTwist(
  id: TwistId,
  dayKeyOrSeed: string | number = 1,
): RulesetV1 {
  const seed =
    typeof dayKeyOrSeed === 'number'
      ? Math.floor(Math.abs(dayKeyOrSeed)) >>> 0 || 1
      : seedFromString(dayKeyOrSeed)
  return {
    ...TWIST_PRESETS[id],
    seed,
  }
}

export function getTwistForWeekday(weekday: number): TwistConfig {
  return DAILY_TWISTS.find(t => t.weekday === weekday) ?? DAILY_TWISTS[0]
}

export function getTwistById(
  id: string | undefined | null,
): TwistConfig | null {
  if (!id) return null
  return DAILY_TWISTS.find(t => t.id === id) ?? null
}

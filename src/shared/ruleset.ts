export const RULESET_VERSION = 1 as const

export type KeeperPattern =
  | 'sweep'
  | 'scissor'
  | 'teleport'
  | 'mirror'
  | 'stand_dive'
export type KeeperSpeedUp = 'none' | 'normal' | 'brutal'
export type KeeperSize = 'small' | 'normal' | 'big'
export type KeeperGhost = 'never' | 'sometimes' | 'often'

export type GoalWidth = 'tiny' | 'normal' | 'wide'
export type GoalHeight = 'low' | 'normal' | 'tall'
export type ScoringZone = 'anywhere' | 'corners' | 'low' | 'high'

export type BallWind = 'off' | 'fixed' | 'per_shot'
export type BallGravity = 'normal' | 'moon' | 'heavy'
export type BallShotSpeed = 'slow' | 'normal' | 'rocket'
export type BallSkin = 'classic' | 'striped' | 'golden' | 'snowball' | 'beach'

export type RunFormat = 'shots_5' | 'shots_10' | 'sudden_death' | 'blitz_30s'

export type ObstacleType =
  | 'none'
  | 'wall_1'
  | 'wall_2'
  | 'wall_3'
  | 'cones'
  | 'center_post'
export type PitchMood = 'day' | 'night' | 'fog' | 'snow'
export type KeeperCostume = 'none' | 'scarf' | 'beanie' | 'sunglasses' | 'cape'

export type RulesetV1 = {
  v: 1
  seed: number
  keeper: {
    count: 1 | 2 | 3
    startSpeed: 1 | 2 | 3 | 4 | 5
    speedUp: KeeperSpeedUp
    pattern: KeeperPattern
    size: KeeperSize
    ghost: KeeperGhost
  }
  goal: {
    width: GoalWidth
    height: GoalHeight
    moving: boolean
    zones: ScoringZone
    goldenPatch: boolean
  }
  ball: {
    wind: BallWind
    gravity: BallGravity
    shotSpeed: BallShotSpeed
    skin: BallSkin
  }
  rules: {
    format: RunFormat
    lives: 1 | 2 | 3
    combo: boolean
    alternateSides: boolean
    target: number
    /** 0 = off, 3 = every 3rd scored goal scores 3 pts (Sunday Golden Ball cadence). */
    goldenEveryN?: 0 | 3
  }
  visuals?: {
    obstacles: ObstacleType
    mood: PitchMood
    costume: KeeperCostume
  }
}

/** Classic & League baseline ruleset: pixel- and timing-identical to the core game. */
export const CLASSIC_RULESET: Readonly<RulesetV1> = {
  v: 1,
  seed: 1,
  keeper: {
    count: 1,
    startSpeed: 1,
    speedUp: 'normal',
    pattern: 'sweep',
    size: 'normal',
    ghost: 'never',
  },
  goal: {
    width: 'normal',
    height: 'normal',
    moving: false,
    zones: 'anywhere',
    goldenPatch: false,
  },
  ball: {
    wind: 'off',
    gravity: 'normal',
    shotSpeed: 'normal',
    skin: 'classic',
  },
  rules: {
    format: 'sudden_death',
    lives: 1,
    combo: false,
    alternateSides: false,
    target: 1,
  },
}

const ROOT_KEYS = new Set([
  'v',
  'seed',
  'keeper',
  'goal',
  'ball',
  'rules',
  'visuals',
])
const KEEPER_KEYS = new Set([
  'count',
  'startSpeed',
  'speedUp',
  'pattern',
  'size',
  'ghost',
])
const GOAL_KEYS = new Set(['width', 'height', 'moving', 'zones', 'goldenPatch'])
const BALL_KEYS = new Set(['wind', 'gravity', 'shotSpeed', 'skin'])
const RULES_KEYS = new Set([
  'format',
  'lives',
  'combo',
  'alternateSides',
  'target',
  'goldenEveryN',
])
const VISUALS_KEYS = new Set(['obstacles', 'mood', 'costume'])

const KEEPER_SPEEDUPS: readonly KeeperSpeedUp[] = ['none', 'normal', 'brutal']
const KEEPER_PATTERNS: readonly KeeperPattern[] = [
  'sweep',
  'scissor',
  'teleport',
  'mirror',
  'stand_dive',
]
const KEEPER_SIZES: readonly KeeperSize[] = ['small', 'normal', 'big']
const KEEPER_GHOSTS: readonly KeeperGhost[] = ['never', 'sometimes', 'often']
const GOAL_WIDTHS: readonly GoalWidth[] = ['tiny', 'normal', 'wide']
const GOAL_HEIGHTS: readonly GoalHeight[] = ['low', 'normal', 'tall']
const SCORING_ZONES: readonly ScoringZone[] = [
  'anywhere',
  'corners',
  'low',
  'high',
]
const BALL_WINDS: readonly BallWind[] = ['off', 'fixed', 'per_shot']
const BALL_GRAVITIES: readonly BallGravity[] = ['normal', 'moon', 'heavy']
const BALL_SHOT_SPEEDS: readonly BallShotSpeed[] = ['slow', 'normal', 'rocket']
const BALL_SKINS: readonly BallSkin[] = [
  'classic',
  'striped',
  'golden',
  'snowball',
  'beach',
]
const RUN_FORMATS: readonly RunFormat[] = [
  'shots_5',
  'shots_10',
  'sudden_death',
  'blitz_30s',
]
const OBSTACLE_TYPES: readonly ObstacleType[] = [
  'none',
  'wall_1',
  'wall_2',
  'wall_3',
  'cones',
  'center_post',
]
const PITCH_MOODS: readonly PitchMood[] = ['day', 'night', 'fog', 'snow']
const KEEPER_COSTUMES: readonly KeeperCostume[] = [
  'none',
  'scarf',
  'beanie',
  'sunglasses',
  'cape',
]

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  prefix: string,
): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      return `Unknown ruleset key: ${prefix ? `${prefix}.` : ''}${key}`
    }
  }
  return null
}

function pickEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw)
    ? (raw as T)
    : fallback
}

function clampInt(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.max(min, Math.min(max, Math.round(raw)))
}

function pickBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback
}

export type RulesetValidationResult =
  | {ok: true; ruleset: RulesetV1}
  | {ok: false; error: string}

/**
 * Validates and clamps an incoming v1 Ruleset JSON object.
 * Rejects unknown keys strictly at every level and clamps all numeric/enum knobs.
 */
export function validateAndClampRuleset(
  input: unknown,
  opts?: {rejectUnknownKeys?: boolean},
): RulesetValidationResult {
  if (!isPlainObject(input)) {
    return {ok: false, error: 'Ruleset must be an object'}
  }
  const rejectUnknown = opts?.rejectUnknownKeys !== false
  if (rejectUnknown) {
    const err = checkAllowedKeys(input, ROOT_KEYS, '')
    if (err) return {ok: false, error: err}
  }
  if (input.v !== undefined && input.v !== 1) {
    return {ok: false, error: 'Unsupported ruleset version'}
  }

  for (const section of [
    'keeper',
    'goal',
    'ball',
    'rules',
    'visuals',
  ] as const) {
    if (input[section] !== undefined && !isPlainObject(input[section])) {
      return {ok: false, error: `Ruleset.${section} must be an object`}
    }
  }

  const keeperRaw = isPlainObject(input.keeper) ? input.keeper : {}
  const goalRaw = isPlainObject(input.goal) ? input.goal : {}
  const ballRaw = isPlainObject(input.ball) ? input.ball : {}
  const rulesRaw = isPlainObject(input.rules) ? input.rules : {}
  const visualsRaw = isPlainObject(input.visuals) ? input.visuals : null

  if (rejectUnknown) {
    const subErr =
      checkAllowedKeys(keeperRaw, KEEPER_KEYS, 'keeper') ??
      checkAllowedKeys(goalRaw, GOAL_KEYS, 'goal') ??
      checkAllowedKeys(ballRaw, BALL_KEYS, 'ball') ??
      checkAllowedKeys(rulesRaw, RULES_KEYS, 'rules') ??
      (visualsRaw
        ? checkAllowedKeys(visualsRaw, VISUALS_KEYS, 'visuals')
        : null)
    if (subErr) return {ok: false, error: subErr}
  }

  const rawSeed =
    typeof input.seed === 'number' && Number.isFinite(input.seed)
      ? Math.floor(Math.abs(input.seed)) >>> 0 || 1
      : CLASSIC_RULESET.seed

  const goldenEveryN: 0 | 3 | undefined =
    rulesRaw.goldenEveryN === 3
      ? 3
      : rulesRaw.goldenEveryN === 0
        ? 0
        : undefined

  const ruleset: RulesetV1 = {
    v: 1,
    seed: rawSeed,
    keeper: {
      count: clampInt(keeperRaw.count, 1, 3, CLASSIC_RULESET.keeper.count) as
        | 1
        | 2
        | 3,
      startSpeed: clampInt(
        keeperRaw.startSpeed,
        1,
        5,
        CLASSIC_RULESET.keeper.startSpeed,
      ) as 1 | 2 | 3 | 4 | 5,
      speedUp: pickEnum(
        keeperRaw.speedUp,
        KEEPER_SPEEDUPS,
        CLASSIC_RULESET.keeper.speedUp,
      ),
      pattern: pickEnum(
        keeperRaw.pattern,
        KEEPER_PATTERNS,
        CLASSIC_RULESET.keeper.pattern,
      ),
      size: pickEnum(keeperRaw.size, KEEPER_SIZES, CLASSIC_RULESET.keeper.size),
      ghost: pickEnum(
        keeperRaw.ghost,
        KEEPER_GHOSTS,
        CLASSIC_RULESET.keeper.ghost,
      ),
    },
    goal: {
      width: pickEnum(goalRaw.width, GOAL_WIDTHS, CLASSIC_RULESET.goal.width),
      height: pickEnum(
        goalRaw.height,
        GOAL_HEIGHTS,
        CLASSIC_RULESET.goal.height,
      ),
      moving: pickBool(goalRaw.moving, CLASSIC_RULESET.goal.moving),
      zones: pickEnum(goalRaw.zones, SCORING_ZONES, CLASSIC_RULESET.goal.zones),
      goldenPatch: pickBool(
        goalRaw.goldenPatch,
        CLASSIC_RULESET.goal.goldenPatch,
      ),
    },
    ball: {
      wind: pickEnum(ballRaw.wind, BALL_WINDS, CLASSIC_RULESET.ball.wind),
      gravity: pickEnum(
        ballRaw.gravity,
        BALL_GRAVITIES,
        CLASSIC_RULESET.ball.gravity,
      ),
      shotSpeed: pickEnum(
        ballRaw.shotSpeed,
        BALL_SHOT_SPEEDS,
        CLASSIC_RULESET.ball.shotSpeed,
      ),
      skin: pickEnum(ballRaw.skin, BALL_SKINS, CLASSIC_RULESET.ball.skin),
    },
    rules: {
      format: pickEnum(
        rulesRaw.format,
        RUN_FORMATS,
        CLASSIC_RULESET.rules.format,
      ),
      lives: clampInt(rulesRaw.lives, 1, 3, CLASSIC_RULESET.rules.lives) as
        | 1
        | 2
        | 3,
      combo: pickBool(rulesRaw.combo, CLASSIC_RULESET.rules.combo),
      alternateSides: pickBool(
        rulesRaw.alternateSides,
        CLASSIC_RULESET.rules.alternateSides,
      ),
      target: clampInt(rulesRaw.target, 1, 100, CLASSIC_RULESET.rules.target),
      ...(goldenEveryN !== undefined ? {goldenEveryN} : {}),
    },
  }

  if (ruleset.keeper.count === 1 && ruleset.keeper.pattern === 'scissor') {
    ruleset.keeper.pattern = 'sweep'
  }

  if (visualsRaw) {
    ruleset.visuals = {
      obstacles: pickEnum(visualsRaw.obstacles, OBSTACLE_TYPES, 'none'),
      mood: pickEnum(visualsRaw.mood, PITCH_MOODS, 'day'),
      costume: pickEnum(visualsRaw.costume, KEEPER_COSTUMES, 'none'),
    }
  }

  return {ok: true, ruleset}
}

/** Creates a normalized RulesetV1 from partial overrides over CLASSIC_RULESET. */
export function buildPresetRuleset(
  overrides: {
    seed?: number
    keeper?: Partial<RulesetV1['keeper']>
    goal?: Partial<RulesetV1['goal']>
    ball?: Partial<RulesetV1['ball']>
    rules?: Partial<RulesetV1['rules']>
    visuals?: Partial<NonNullable<RulesetV1['visuals']>>
  },
  seed = CLASSIC_RULESET.seed,
): RulesetV1 {
  const merged = {
    v: 1 as const,
    seed: overrides.seed ?? seed,
    keeper: {...CLASSIC_RULESET.keeper, ...overrides.keeper},
    goal: {...CLASSIC_RULESET.goal, ...overrides.goal},
    ball: {...CLASSIC_RULESET.ball, ...overrides.ball},
    rules: {...CLASSIC_RULESET.rules, ...overrides.rules},
    ...(overrides.visuals
      ? {
          visuals: {
            obstacles: 'none' as const,
            mood: 'day' as const,
            costume: 'none' as const,
            ...overrides.visuals,
          },
        }
      : {}),
  }
  const validated = validateAndClampRuleset(merged)
  return validated.ok ? validated.ruleset : {...CLASSIC_RULESET, seed}
}

/** Deterministic FNV-1a 32-bit hash for deriving daily challenge seeds from YYYY-MM-DD keys. */
export function seedFromString(text: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h || 1
}

/** Deterministic float in `[0, 1)` derived from `(seed, stepIndex, channel)` using Mulberry32. */
export function seededFloat(
  seed: number,
  stepIndex: number,
  channel = 0,
): number {
  let a =
    ((seed >>> 0) +
      Math.imul((stepIndex | 0) + 1, 0x9e3779b9) +
      Math.imul((channel | 0) + 1, 0x85ebca6b)) >>>
    0
  a = (a + 0x6d2b79f5) >>> 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Builds a concise one-line summary of the non-default knobs (e.g. "2 keepers · Wind · Tiny net · beat 6"). */
export function summarizeRuleset(ruleset: RulesetV1): string {
  const parts: string[] = []
  if (ruleset.keeper.count > 1) parts.push(`${ruleset.keeper.count} keepers`)
  if (ruleset.keeper.pattern !== 'sweep') {
    const labelMap: Record<KeeperPattern, string> = {
      sweep: 'Sweep',
      scissor: 'Twin scissor',
      teleport: 'Teleport',
      mirror: 'Mirror',
      stand_dive: 'Stand & dive',
    }
    if (!(ruleset.keeper.count === 2 && ruleset.keeper.pattern === 'scissor')) {
      parts.push(labelMap[ruleset.keeper.pattern])
    }
  }
  if (ruleset.keeper.startSpeed >= 4) parts.push('Turbo keeper')
  if (ruleset.keeper.ghost !== 'never') parts.push('Ghost keeper')
  if (ruleset.goal.width === 'tiny') parts.push('Tiny net')
  if (ruleset.goal.width === 'wide') parts.push('Wide net')
  if (ruleset.goal.moving) parts.push('Moving goal')
  if (ruleset.goal.zones === 'corners') parts.push('Corners only')
  if (ruleset.goal.zones === 'low') parts.push('Low only')
  if (ruleset.goal.zones === 'high') parts.push('High only')
  if (ruleset.goal.goldenPatch) parts.push('Golden patch')
  if (ruleset.ball.wind !== 'off') parts.push('Wind')
  if (ruleset.ball.gravity === 'moon') parts.push('Moon gravity')
  if (ruleset.ball.gravity === 'heavy') parts.push('Heavy gravity')
  if (ruleset.ball.shotSpeed === 'rocket') parts.push('Rocket shot')
  if (ruleset.rules.format === 'blitz_30s') parts.push('30s blitz')
  if (ruleset.rules.format === 'shots_5') parts.push('5 shots')
  if (ruleset.rules.format === 'shots_10') parts.push('10 shots')
  if (ruleset.rules.lives > 1) parts.push(`${ruleset.rules.lives} lives`)
  if (ruleset.rules.combo) parts.push('Combo')
  if (ruleset.rules.alternateSides) parts.push('Alternating sides')
  if (ruleset.visuals?.obstacles && ruleset.visuals.obstacles !== 'none') {
    const obsMap: Record<ObstacleType, string> = {
      none: '',
      wall_1: '1-wall',
      wall_2: '2-wall',
      wall_3: '3-wall',
      cones: 'Cones',
      center_post: 'Center post',
    }
    const lbl = obsMap[ruleset.visuals.obstacles]
    if (lbl) parts.push(lbl)
  }
  if (ruleset.visuals?.mood && ruleset.visuals.mood !== 'day') {
    const moodMap: Record<PitchMood, string> = {
      day: '',
      night: 'Night',
      fog: 'Fog',
      snow: 'Snow',
    }
    const lbl = moodMap[ruleset.visuals.mood]
    if (lbl) parts.push(lbl)
  }
  if (ruleset.visuals?.costume && ruleset.visuals.costume !== 'none') {
    const costumeMap: Record<KeeperCostume, string> = {
      none: '',
      scarf: 'Scarf',
      beanie: 'Beanie',
      sunglasses: 'Shades',
      cape: 'Cape',
    }
    const lbl = costumeMap[ruleset.visuals.costume]
    if (lbl) parts.push(lbl)
  }
  if (ruleset.ball.skin !== 'classic') {
    const skinMap: Record<BallSkin, string> = {
      classic: '',
      striped: 'Striped ball',
      golden: 'Gold ball',
      snowball: 'Snowball',
      beach: 'Beach ball',
    }
    const lbl = skinMap[ruleset.ball.skin]
    if (lbl) parts.push(lbl)
  }
  parts.push(`score ${ruleset.rules.target} to clear`)
  return parts.join(' · ')
}

/** Flight duration multiplier for `ball.shotSpeed`. */
export function getShotSpeedDurationMult(shotSpeed: BallShotSpeed): number {
  if (shotSpeed === 'slow') return 1.28
  if (shotSpeed === 'rocket') return 0.72
  return 1.0
}

/** Server-side minimum plausible duration for a completed run of `streak` goals under `ruleset`. */
export function computeRulesetMinimumRunDurationMs(
  streak: number,
  ruleset?: RulesetV1 | null,
): number {
  const safe = Math.max(0, Math.floor(streak))
  if (safe <= 0) return 0
  const mult = ruleset ? getShotSpeedDurationMult(ruleset.ball.shotSpeed) : 1.0
  // Slight slack under client min ~500ms * mult per kick to absorb jitter without false rejects.
  return Math.round(safe * 420 * mult)
}

export const MAX_SHOOTOUT_TITLE_LEN = 30

const PROFANITY_PATTERNS: readonly RegExp[] = [
  /\b(fuck\w*|shit\w*|bitch\w*|cunt\w*|cock\w*|dick\w*|puss(y|ies)|asshole\w*|bastard\w*|whore\w*|slut\w*|motherfuck\w*)\b/i,
  /\b(nigg(a|er)\w*|fagg?ot\w*|kike\w*|chink\w*|wetback\w*|retard\w*)\b/i,
  /\b(kill\s*your\s*self|kys|nazi\w*|hitler)\b/i,
  /https?:\/\//i,
]

/** Canonical stable FNV-1a hash of a RulesetV1 (excluding visuals cosmetic flags if desired — covers all gameplay knobs & seed). */
export function hashRuleset(r: RulesetV1): string {
  const canonical = JSON.stringify({
    v: r.v,
    seed: r.seed,
    keeper: r.keeper,
    goal: r.goal,
    ball: r.ball,
    rules: r.rules,
    ...(r.visuals ? {visuals: r.visuals} : {}),
  })
  return seedFromString(canonical).toString(36)
}

/** Auto-generates a concise default Shootout title (<= 30 chars) from its knobs. */
export function defaultShootoutName(r: RulesetV1): string {
  const tokens: string[] = []
  if (r.keeper.count > 1) tokens.push(`${r.keeper.count}-Keeper`)
  else if (r.keeper.pattern === 'teleport') tokens.push('Teleport')
  else if (r.keeper.pattern === 'mirror') tokens.push('Mirror')
  else if (r.keeper.pattern === 'stand_dive') tokens.push('Dive')

  if (r.goal.width === 'tiny') tokens.push('Tiny Net')
  else if (r.goal.width === 'wide') tokens.push('Wide Net')
  else if (r.goal.moving) tokens.push('Moving Goal')

  if (r.ball.wind !== 'off') tokens.push('Windy')
  else if (r.ball.gravity === 'moon') tokens.push('Moonshot')
  else if (r.ball.shotSpeed === 'rocket') tokens.push('Rocket')

  if (r.rules.format === 'blitz_30s') tokens.push('Blitz')
  else if (r.goal.zones === 'corners') tokens.push('Corners')
  else if (r.goal.goldenPatch) tokens.push('Golden')

  const base =
    tokens.length > 0 ? `${tokens.slice(0, 2).join(' ')} Cup` : 'Custom Cup'
  return base.slice(0, MAX_SHOOTOUT_TITLE_LEN).trim()
}

/** Sanitizes and validates a Shootout title (max 30 chars, profanity & URL filtered). */
export function validateShootoutTitle(
  raw: unknown,
  fallbackRuleset?: RulesetV1,
): {ok: true; title: string} | {ok: false; error: string} {
  const rawStr = typeof raw === 'string' ? raw : ''
  let cleaned = ''
  for (let i = 0; i < rawStr.length; i++) {
    const code = rawStr.charCodeAt(i)
    cleaned += code < 0x20 || code === 0x7f ? ' ' : rawStr[i]
  }
  const collapsed = cleaned.replace(/\s+/g, ' ').trim()
  const finalTitle =
    collapsed.length > 0
      ? collapsed
      : fallbackRuleset
        ? defaultShootoutName(fallbackRuleset)
        : ''
  if (!finalTitle) {
    return {ok: false, error: 'Enter a Shootout name'}
  }
  if (finalTitle.length > MAX_SHOOTOUT_TITLE_LEN) {
    return {
      ok: false,
      error: `Name must be ${MAX_SHOOTOUT_TITLE_LEN} characters or fewer`,
    }
  }
  for (const re of PROFANITY_PATTERNS) {
    if (re.test(finalTitle)) {
      return {ok: false, error: 'Please pick a clean Shootout name'}
    }
  }
  return {ok: true, title: finalTitle}
}

/** Rolls a balanced, fun valid RulesetV1 seeded by `seed`. */
export function randomizeFunRuleset(
  seed = Date.now() & 0xffff_ffff || 1,
): RulesetV1 {
  const s = Math.floor(Math.abs(seed)) >>> 0 || 1
  const r = (step: number) => seededFloat(s, step, 99)
  const count = (r(1) < 0.45 ? 1 : r(1) < 0.85 ? 2 : 3) as 1 | 2 | 3
  const patterns: readonly KeeperPattern[] = [
    'sweep',
    'scissor',
    'teleport',
    'mirror',
    'stand_dive',
  ]
  const pattern = patterns[Math.floor(r(2) * patterns.length)] ?? 'sweep'
  const startSpeed = (1 + Math.floor(r(3) * 4)) as 1 | 2 | 3 | 4 | 5
  const speedUp: KeeperSpeedUp =
    r(4) < 0.25 ? 'none' : r(4) < 0.82 ? 'normal' : 'brutal'
  const size: KeeperSize =
    r(5) < 0.25 ? 'small' : r(5) < 0.78 ? 'normal' : 'big'
  const ghost: KeeperGhost =
    r(6) < 0.7 ? 'never' : r(6) < 0.9 ? 'sometimes' : 'often'
  const width: GoalWidth = r(7) < 0.3 ? 'tiny' : r(7) < 0.75 ? 'normal' : 'wide'
  const height: GoalHeight =
    r(8) < 0.2 ? 'low' : r(8) < 0.75 ? 'normal' : 'tall'
  const moving = r(9) < 0.28
  const zones: ScoringZone =
    r(10) < 0.6
      ? 'anywhere'
      : r(10) < 0.78
        ? 'corners'
        : r(10) < 0.9
          ? 'low'
          : 'high'
  const goldenPatch = r(11) < 0.4
  const wind: BallWind =
    r(12) < 0.45 ? 'off' : r(12) < 0.75 ? 'fixed' : 'per_shot'
  const gravity: BallGravity =
    r(13) < 0.6 ? 'normal' : r(13) < 0.82 ? 'moon' : 'heavy'
  const shotSpeed: BallShotSpeed =
    r(14) < 0.2 ? 'slow' : r(14) < 0.72 ? 'normal' : 'rocket'
  const formats: readonly RunFormat[] = [
    'sudden_death',
    'shots_5',
    'shots_10',
    'blitz_30s',
  ]
  const format = formats[Math.floor(r(15) * formats.length)] ?? 'sudden_death'
  const lives = (
    format === 'shots_5' || format === 'blitz_30s' ? 2 : r(16) < 0.5 ? 1 : 2
  ) as 1 | 2 | 3
  const combo = r(17) < 0.4
  const alternateSides = r(18) < 0.35
  const rawTarget =
    format === 'shots_5'
      ? 2 + Math.floor(r(19) * 3)
      : format === 'blitz_30s'
        ? 4 + Math.floor(r(19) * 5)
        : 3 + Math.floor(r(19) * 5)

  const skins: readonly BallSkin[] = [
    'classic',
    'striped',
    'golden',
    'snowball',
    'beach',
  ]
  const moods: readonly PitchMood[] = ['day', 'night', 'fog', 'snow']
  const obstaclesList: readonly ObstacleType[] = [
    'none',
    'wall_1',
    'wall_2',
    'cones',
    'center_post',
  ]
  const costumes: readonly KeeperCostume[] = [
    'none',
    'scarf',
    'beanie',
    'sunglasses',
    'cape',
  ]
  const mood = moods[Math.floor(r(20) * moods.length)] ?? 'day'
  const obstacles =
    r(21) < 0.55
      ? 'none'
      : (obstaclesList[Math.floor(r(22) * obstaclesList.length)] ?? 'none')
  const costume =
    r(23) < 0.5
      ? 'none'
      : (costumes[Math.floor(r(24) * costumes.length)] ?? 'none')
  const skin = goldenPatch
    ? 'golden'
    : mood === 'snow' && r(25) < 0.65
      ? 'snowball'
      : (skins[Math.floor(r(25) * skins.length)] ?? 'classic')

  return buildPresetRuleset(
    {
      seed: s,
      keeper: {count, startSpeed, speedUp, pattern, size, ghost},
      goal: {width, height, moving, zones, goldenPatch},
      ball: {
        wind,
        gravity,
        shotSpeed,
        skin,
      },
      rules: {
        format,
        lives,
        combo,
        alternateSides,
        target: Math.max(1, Math.min(25, rawTarget)),
      },
      ...(obstacles !== 'none' || mood !== 'day' || costume !== 'none'
        ? {visuals: {obstacles, mood, costume}}
        : {}),
    },
    s,
  )
}

export type ShootoutDifficulty = 'new' | 'chill' | 'tricky' | 'brutal'

/** Computes automatic Shootout difficulty tier from real play attempts and clear rate. */
export function computeShootoutDifficulty(
  attempts: number,
  clearRatePct: number,
): ShootoutDifficulty {
  if (attempts < 10) return 'new'
  if (clearRatePct >= 60) return 'chill'
  if (clearRatePct < 10) return 'brutal'
  return 'tricky'
}

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ' as const
const SPEED_UP_CODES: readonly KeeperSpeedUp[] = ['none', 'normal', 'brutal']
const PATTERN_CODES: readonly KeeperPattern[] = [
  'sweep',
  'scissor',
  'teleport',
  'mirror',
  'stand_dive',
]
const SIZE_CODES: readonly KeeperSize[] = ['small', 'normal', 'big']
const GHOST_CODES: readonly KeeperGhost[] = ['never', 'sometimes', 'often']
const WIDTH_CODES: readonly GoalWidth[] = ['tiny', 'normal', 'wide']
const HEIGHT_CODES: readonly GoalHeight[] = ['low', 'normal', 'tall']
const ZONE_CODES: readonly ScoringZone[] = [
  'anywhere',
  'corners',
  'low',
  'high',
]
const WIND_CODES: readonly BallWind[] = ['off', 'fixed', 'per_shot']
const GRAVITY_CODES: readonly BallGravity[] = ['normal', 'moon', 'heavy']
const SHOT_SPEED_CODES: readonly BallShotSpeed[] = ['slow', 'normal', 'rocket']
const SKIN_CODES: readonly BallSkin[] = [
  'classic',
  'striped',
  'golden',
  'snowball',
  'beach',
]
const FORMAT_CODES: readonly RunFormat[] = [
  'sudden_death',
  'shots_5',
  'shots_10',
  'blitz_30s',
]
const OBSTACLE_CODES: readonly ObstacleType[] = [
  'none',
  'wall_1',
  'wall_2',
  'wall_3',
  'cones',
  'center_post',
]
const MOOD_CODES: readonly PitchMood[] = ['day', 'night', 'fog', 'snow']
const COSTUME_CODES: readonly KeeperCostume[] = [
  'none',
  'scarf',
  'beanie',
  'sunglasses',
  'cape',
]

function pushBits(bits: number[], val: number, width: number): void {
  const clean = Math.floor(val) >>> 0
  for (let i = width - 1; i >= 0; i--) {
    bits.push((clean >>> i) & 1)
  }
}

function readBits(
  bits: readonly number[],
  offset: number,
  width: number,
): number {
  let out = 0
  for (let i = 0; i < width; i++) {
    out = out * 2 + (bits[offset + i] ?? 0)
  }
  return out
}

function indexIn<T extends string>(
  arr: readonly T[],
  val: T,
  fallback = 0,
): number {
  const idx = arr.indexOf(val)
  return idx >= 0 ? idx : fallback
}

/** Encodes a `RulesetV1` + seed into a checksummed `PWN-...` share code. */
export function encodeRulesetCode(r: RulesetV1): string {
  const bits: number[] = []
  pushBits(bits, RULESET_VERSION, 4)
  pushBits(bits, r.seed >>> 0, 32)
  pushBits(bits, r.keeper.count - 1, 2)
  pushBits(bits, r.keeper.startSpeed - 1, 3)
  pushBits(bits, indexIn(SPEED_UP_CODES, r.keeper.speedUp, 1), 2)
  pushBits(bits, indexIn(PATTERN_CODES, r.keeper.pattern), 3)
  pushBits(bits, indexIn(SIZE_CODES, r.keeper.size, 1), 2)
  pushBits(bits, indexIn(GHOST_CODES, r.keeper.ghost), 2)
  pushBits(bits, indexIn(WIDTH_CODES, r.goal.width, 1), 2)
  pushBits(bits, indexIn(HEIGHT_CODES, r.goal.height, 1), 2)
  pushBits(bits, r.goal.moving ? 1 : 0, 1)
  pushBits(bits, indexIn(ZONE_CODES, r.goal.zones), 2)
  pushBits(bits, r.goal.goldenPatch ? 1 : 0, 1)
  pushBits(bits, indexIn(WIND_CODES, r.ball.wind), 2)
  pushBits(bits, indexIn(GRAVITY_CODES, r.ball.gravity), 2)
  pushBits(bits, indexIn(SHOT_SPEED_CODES, r.ball.shotSpeed, 1), 2)
  pushBits(bits, indexIn(SKIN_CODES, r.ball.skin), 3)
  pushBits(bits, indexIn(FORMAT_CODES, r.rules.format), 2)
  pushBits(bits, r.rules.lives - 1, 2)
  pushBits(bits, r.rules.combo ? 1 : 0, 1)
  pushBits(bits, r.rules.alternateSides ? 1 : 0, 1)
  pushBits(bits, Math.max(1, Math.min(100, r.rules.target)), 7)
  pushBits(bits, r.rules.goldenEveryN === 3 ? 1 : 0, 1)
  pushBits(bits, indexIn(OBSTACLE_CODES, r.visuals?.obstacles ?? 'none'), 3)
  pushBits(bits, indexIn(MOOD_CODES, r.visuals?.mood ?? 'day'), 2)
  pushBits(bits, indexIn(COSTUME_CODES, r.visuals?.costume ?? 'none'), 3)
  bits.push(0) // Pad 89 -> 90 bits (18 Base32 chars).

  let payload = ''
  for (let i = 0; i < 90; i += 5) {
    payload += CODE_ALPHABET[readBits(bits, i, 5)] ?? '2'
  }
  const csum = seedFromString(`pwn_v1:${payload}`) & 0x7fff
  const c1 = CODE_ALPHABET[(csum >>> 10) & 31] ?? '2'
  const c2 = CODE_ALPHABET[(csum >>> 5) & 31] ?? '2'
  const c3 = CODE_ALPHABET[csum & 31] ?? '2'
  const full = `${payload}${c1}${c2}${c3}`
  return `PWN-${full.slice(0, 6)}-${full.slice(6, 11)}-${full.slice(11, 16)}-${full.slice(16, 21)}`
}

/** Decodes and checksum-verifies a `PWN-...` Shootout share code back into a clamped `RulesetV1`. */
export function decodeRulesetCode(
  raw: string,
): {ok: true; ruleset: RulesetV1} | {ok: false; error: string} {
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/^PWN-?/i, '')
    .replace(/[^A-Z0-9]/g, '')
  if (clean.length !== 21) {
    return {
      ok: false,
      error: 'Share code must look like PWN-XXXXXX-XXXXX-XXXXX-XXXXX',
    }
  }
  for (let i = 0; i < clean.length; i++) {
    if (!CODE_ALPHABET.includes(clean[i] ?? '')) {
      return {ok: false, error: 'Invalid characters in share code'}
    }
  }
  const payload = clean.slice(0, 18)
  const expectedCsum = seedFromString(`pwn_v1:${payload}`) & 0x7fff
  const actualCsum =
    ((CODE_ALPHABET.indexOf(clean[18] ?? '') & 31) << 10) |
    ((CODE_ALPHABET.indexOf(clean[19] ?? '') & 31) << 5) |
    (CODE_ALPHABET.indexOf(clean[20] ?? '') & 31)
  if (expectedCsum !== actualCsum) {
    return {ok: false, error: 'Share code checksum failed — check for typos'}
  }

  const bits: number[] = []
  for (let i = 0; i < payload.length; i++) {
    pushBits(bits, CODE_ALPHABET.indexOf(payload[i] ?? '2'), 5)
  }
  let pos = 0
  const take = (w: number): number => {
    const v = readBits(bits, pos, w)
    pos += w
    return v
  }

  const ver = take(4)
  if (ver !== RULESET_VERSION) {
    return {ok: false, error: 'Unsupported share code version'}
  }
  const seed = take(32) >>> 0 || 1
  const count = (take(2) + 1) as 1 | 2 | 3
  const startSpeed = (take(3) + 1) as 1 | 2 | 3 | 4 | 5
  const speedUp = SPEED_UP_CODES[take(2)] ?? 'normal'
  const pattern = PATTERN_CODES[take(3)] ?? 'sweep'
  const size = SIZE_CODES[take(2)] ?? 'normal'
  const ghost = GHOST_CODES[take(2)] ?? 'never'
  const width = WIDTH_CODES[take(2)] ?? 'normal'
  const height = HEIGHT_CODES[take(2)] ?? 'normal'
  const moving = take(1) === 1
  const zones = ZONE_CODES[take(2)] ?? 'anywhere'
  const goldenPatch = take(1) === 1
  const wind = WIND_CODES[take(2)] ?? 'off'
  const gravity = GRAVITY_CODES[take(2)] ?? 'normal'
  const shotSpeed = SHOT_SPEED_CODES[take(2)] ?? 'normal'
  const skin = SKIN_CODES[take(3)] ?? 'classic'
  const format = FORMAT_CODES[take(2)] ?? 'sudden_death'
  const lives = (take(2) + 1) as 1 | 2 | 3
  const combo = take(1) === 1
  const alternateSides = take(1) === 1
  const target = take(7)
  const goldenEveryN = take(1) === 1 ? 3 : 0
  const obstacles = OBSTACLE_CODES[take(3)] ?? 'none'
  const mood = MOOD_CODES[take(2)] ?? 'day'
  const costume = COSTUME_CODES[take(3)] ?? 'none'

  const candidate: RulesetV1 = {
    v: 1,
    seed,
    keeper: {count, startSpeed, speedUp, pattern, size, ghost},
    goal: {width, height, moving, zones, goldenPatch},
    ball: {wind, gravity, shotSpeed, skin},
    rules: {
      format,
      lives,
      combo,
      alternateSides,
      target,
      ...(goldenEveryN === 3 ? {goldenEveryN: 3 as const} : {}),
    },
    ...(obstacles !== 'none' || mood !== 'day' || costume !== 'none'
      ? {visuals: {obstacles, mood, costume}}
      : {}),
  }
  const validated = validateAndClampRuleset(candidate)
  if (!validated.ok) return validated
  return {ok: true, ruleset: validated.ruleset}
}

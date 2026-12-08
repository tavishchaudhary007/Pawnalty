import type {
  CreatorShootoutStats,
  ShootoutBrowseItem,
  ShootoutSummary,
} from '../../shared/api.ts'
import {
  computeShootoutDifficulty,
  defaultShootoutName,
  encodeRulesetCode,
  type RulesetV1,
  type ShootoutDifficulty,
  summarizeRuleset,
  validateShootoutTitle,
} from '../../shared/ruleset.ts'

export type BuilderGroup = 'keeper' | 'goal' | 'ball' | 'rules'

export type BuilderState = {
  ruleset: RulesetV1
  activeGroup: BuilderGroup
  customNameTouched: boolean
  name: string
  verifiedRulesHash: string | null
  isPosting: boolean
  parentId?: string | null
  parentCreator?: string | null
}

/** Formats automatic difficulty tier for display badges. */
export function formatDifficultyLabel(diff: ShootoutDifficulty): string {
  if (diff === 'chill') return 'Chill'
  if (diff === 'tricky') return 'Tricky'
  if (diff === 'brutal') return 'Brutal'
  return 'New'
}

/** Formats creator Shootout stats into a compact feedback line for the Play menu. */
export function formatCreatorStatsLine(stats: CreatorShootoutStats): string {
  const playersWord = stats.totalAttempts === 1 ? 'player' : 'players'
  const noun =
    stats.count === 1 ? 'your Shootout' : `your ${stats.count} Shootouts`
  return `${stats.totalAttempts} ${playersWord} tried ${noun} · ${stats.totalClears} cleared`
}

/** Updates the menu creator feedback strip (hidden if user has published 0 Shootouts). */
export function renderCreatorStatsStrip(
  container: HTMLElement,
  stats: CreatorShootoutStats | null | undefined,
): void {
  if (!stats || stats.count <= 0) {
    container.textContent = ''
    container.classList.add('hidden')
    return
  }
  container.textContent = formatCreatorStatsLine(stats)
  container.classList.remove('hidden')
}

export type ShootoutLandingEls = {
  titleEl: HTMLElement
  creatorEl: HTMLElement
  diffBadgeEl: HTMLElement
  remixMetaEl: HTMLElement
  rulesLineEl: HTMLElement
  shareCodeEl: HTMLElement
  clearRateEl: HTMLElement
  creatorBestEl: HTMLElement
  yourBestEl: HTMLElement
  lbListEl: HTMLElement
}

/** Populates the Shootout Post landing view with difficulty, remix chain, share code, stats, and Top-10 board. */
export function renderShootoutLanding(
  so: ShootoutSummary,
  els: ShootoutLandingEls,
  isLoggedIn: boolean,
): void {
  const diff =
    so.difficulty ?? computeShootoutDifficulty(so.attempts, so.clearRatePct)
  els.diffBadgeEl.textContent = formatDifficultyLabel(diff)
  els.diffBadgeEl.className = `diff-badge is-${diff}`

  els.titleEl.textContent = so.title
  els.creatorEl.textContent = `by u/${so.creatorUsername}`

  const metaParts: string[] = []
  if (so.parentCreator) {
    metaParts.push(
      `Remixed from u/${so.parentCreator}${so.parentTitle ? ` (${so.parentTitle})` : ''}`,
    )
  }
  if (so.remixCount > 0) {
    metaParts.push(
      `${so.remixCount} ${so.remixCount === 1 ? 'remix' : 'remixes'}`,
    )
  }
  if (metaParts.length > 0) {
    els.remixMetaEl.textContent = metaParts.join(' · ')
    els.remixMetaEl.classList.remove('hidden')
  } else {
    els.remixMetaEl.textContent = ''
    els.remixMetaEl.classList.add('hidden')
  }

  els.rulesLineEl.textContent = summarizeRuleset(so.ruleset)
  els.shareCodeEl.textContent = so.shareCode ?? encodeRulesetCode(so.ruleset)
  els.clearRateEl.textContent =
    so.attempts > 0
      ? `${so.clearRatePct}% cleared · ${so.attempts} ${so.attempts === 1 ? 'try' : 'tries'}`
      : 'New · 0 tries'
  els.creatorBestEl.textContent = `Creator's best: ${so.creatorBest}`

  if (!isLoggedIn) {
    els.yourBestEl.textContent = 'Log in to track your rank & streak'
  } else if (typeof so.userBest === 'number') {
    els.yourBestEl.textContent = `Your best: ${so.userBest}${so.userCleared ? ' ✓ Cleared' : ` (score ${so.ruleset.rules.target} to clear)`}`
  } else {
    els.yourBestEl.textContent = `Score ${so.ruleset.rules.target} to clear`
  }

  els.lbListEl.replaceChildren()
  if (so.top10.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = 'No scores posted yet — be the first to beat it!'
    els.lbListEl.append(empty)
    return
  }

  for (const row of so.top10) {
    const item = document.createElement('div')
    item.className = 'player-row'

    const rank = document.createElement('span')
    rank.className = 'player-rank'
    rank.textContent =
      row.rank === 1
        ? '🥇'
        : row.rank === 2
          ? '🥈'
          : row.rank === 3
            ? '🥉'
            : `#${row.rank}`

    const name = document.createElement('span')
    name.className = 'player-name'
    name.textContent = `u/${row.username}${row.cleared ? ' ✓' : ''}`

    const score = document.createElement('span')
    score.className = 'player-score'
    score.textContent = `${row.score}`

    item.append(rank, name, score)
    els.lbListEl.append(item)
  }
}

/** Renders paginated Shootout Browse cards (Hot today / New / Brutal). */
export function renderBrowseList(
  container: HTMLElement,
  items: readonly ShootoutBrowseItem[],
  emptyMessage: string,
  onSelect: (item: ShootoutBrowseItem) => void,
  onManage?: (item: ShootoutBrowseItem, action: 'edit' | 'delete') => void,
): void {
  container.replaceChildren()
  if (items.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'browse-empty'
    empty.textContent = emptyMessage
    container.append(empty)
    return
  }

  for (const item of items) {
    const card = document.createElement('button')
    card.type = 'button'
    card.className = 'browse-card'

    const top = document.createElement('div')
    top.className = 'browse-card-top'

    const title = document.createElement('span')
    title.className = 'browse-card-title'
    title.textContent = item.title

    const diff = document.createElement('span')
    diff.className = `diff-badge is-${item.difficulty}`
    diff.textContent = formatDifficultyLabel(item.difficulty)

    top.append(title, diff)

    const rules = document.createElement('div')
    rules.className = 'browse-card-rules'
    rules.textContent = item.rulesSummary

    const meta = document.createElement('div')
    meta.className = 'browse-card-meta'
    const remixPart =
      item.remixCount > 0
        ? ` · ${item.remixCount} ${item.remixCount === 1 ? 'remix' : 'remixes'}`
        : ''
    const clearPart =
      item.attempts > 0
        ? `${item.clearRatePct}% cleared · ${item.attempts} ${item.attempts === 1 ? 'try' : 'tries'}`
        : '0 tries'
    const left = document.createElement('span')
    left.textContent = `${item.parentCreator ? `Remix of u/${item.parentCreator} · ` : ''}by u/${item.creatorUsername}`
    const right = document.createElement('span')
    right.textContent = `${clearPart}${remixPart}`

    meta.append(left, right)
    card.append(top, rules, meta)
    card.addEventListener('click', () => onSelect(item))

    if (!item.canManage || !onManage) {
      container.append(card)
      continue
    }

    // Creator and mods get a small "⋯" menu. It sits beside the card, not inside the
    // card button, because buttons cannot be nested.
    const wrap = document.createElement('div')
    wrap.className = 'browse-card-wrap'
    top.classList.add('has-manage')
    const moreBtn = document.createElement('button')
    moreBtn.type = 'button'
    moreBtn.className = 'browse-more-btn'
    moreBtn.textContent = '⋯'
    moreBtn.setAttribute('aria-label', `Manage ${item.title}`)
    moreBtn.setAttribute('aria-haspopup', 'true')
    const menu = document.createElement('div')
    menu.className = 'browse-card-menu hidden'
    menu.setAttribute('role', 'menu')
    for (const [action, label] of [
      ['edit', 'Edit'],
      ['delete', 'Delete'],
    ] as const) {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'settings-row'
      row.setAttribute('role', 'menuitem')
      row.textContent = label
      row.addEventListener('click', () => {
        menu.classList.add('hidden')
        onManage(item, action)
      })
      menu.append(row)
    }
    moreBtn.addEventListener('click', ev => {
      ev.stopPropagation()
      const wasHidden = menu.classList.contains('hidden')
      for (const open of container.querySelectorAll('.browse-card-menu')) {
        open.classList.add('hidden')
      }
      menu.classList.toggle('hidden', !wasHidden)
    })
    wrap.append(card, moreBtn, menu)
    container.append(wrap)
  }
}

function createOptionRow<T extends string | number>(
  label: string,
  value: T,
  options: readonly {label: string; value: T}[],
  onPick: (next: T) => void,
): HTMLDivElement {
  const row = document.createElement('div')
  row.className = 'builder-knob-row'

  const lbl = document.createElement('span')
  lbl.className = 'builder-knob-label'
  lbl.textContent = label

  const pills = document.createElement('div')
  pills.className = 'builder-pill-group'
  for (const opt of options) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `builder-pill${opt.value === value ? ' is-selected' : ''}`
    btn.textContent = opt.label
    btn.setAttribute('aria-pressed', String(opt.value === value))
    btn.addEventListener('click', () => onPick(opt.value))
    pills.append(btn)
  }

  row.append(lbl, pills)
  return row
}

function createStepperRow(
  label: string,
  value: number,
  min: number,
  max: number,
  onChange: (next: number) => void,
): HTMLDivElement {
  const row = document.createElement('div')
  row.className = 'builder-knob-row is-inline'

  const lbl = document.createElement('span')
  lbl.className = 'builder-knob-label'
  lbl.textContent = label

  const ctrl = document.createElement('div')
  ctrl.className = 'builder-stepper'

  const decBtn = document.createElement('button')
  decBtn.type = 'button'
  decBtn.className = 'builder-step-btn'
  decBtn.textContent = '−'
  decBtn.disabled = value <= min
  decBtn.addEventListener('click', () => onChange(Math.max(min, value - 1)))

  const valEl = document.createElement('span')
  valEl.className = 'builder-step-val'
  valEl.textContent = `${value}`

  const incBtn = document.createElement('button')
  incBtn.type = 'button'
  incBtn.className = 'builder-step-btn'
  incBtn.textContent = '+'
  incBtn.disabled = value >= max
  incBtn.addEventListener('click', () => onChange(Math.min(max, value + 1)))

  ctrl.append(decBtn, valEl, incBtn)
  row.append(lbl, ctrl)
  return row
}

/** Renders the active knob group inside the Builder UI. */
export function renderBuilderKnobs(
  container: HTMLElement,
  state: BuilderState,
  onMutate: (next: RulesetV1) => void,
): void {
  container.replaceChildren()
  const r = state.ruleset
  const update = (patch: Partial<RulesetV1>) => {
    onMutate({
      ...r,
      ...patch,
    })
  }
  const curVisuals = r.visuals ?? {
    obstacles: 'none' as const,
    mood: 'day' as const,
    costume: 'none' as const,
  }
  const updateVisuals = (patch: Partial<NonNullable<RulesetV1['visuals']>>) => {
    const merged = {...curVisuals, ...patch}
    if (
      merged.obstacles === 'none' &&
      merged.mood === 'day' &&
      merged.costume === 'none'
    ) {
      const rest = {...r}
      delete rest.visuals
      onMutate(rest)
      return
    }
    update({visuals: merged})
  }

  if (state.activeGroup === 'keeper') {
    container.append(
      createOptionRow(
        'Keepers',
        r.keeper.count,
        [
          {label: '1', value: 1},
          {label: '2', value: 2},
          {label: '3', value: 3},
        ],
        count =>
          update({
            keeper: {
              ...r.keeper,
              count,
              ...(count === 1 && r.keeper.pattern === 'scissor'
                ? {pattern: 'sweep' as const}
                : {}),
            },
          }),
      ),
      createOptionRow(
        'Start speed',
        r.keeper.startSpeed,
        [
          {label: '1', value: 1},
          {label: '2', value: 2},
          {label: '3', value: 3},
          {label: '4', value: 4},
          {label: '5', value: 5},
        ],
        startSpeed => update({keeper: {...r.keeper, startSpeed}}),
      ),
      createOptionRow(
        'Speed-up per goal',
        r.keeper.speedUp,
        [
          {label: 'None', value: 'none'},
          {label: 'Normal', value: 'normal'},
          {label: 'Brutal', value: 'brutal'},
        ],
        speedUp => update({keeper: {...r.keeper, speedUp}}),
      ),
      createOptionRow(
        'Pattern',
        r.keeper.pattern,
        [
          {label: 'Sweep', value: 'sweep'},
          {label: 'Scissor', value: 'scissor'},
          {label: 'Teleport', value: 'teleport'},
          {label: 'Mirror', value: 'mirror'},
          {label: 'Stand & dive', value: 'stand_dive'},
        ],
        pattern =>
          update({
            keeper: {
              ...r.keeper,
              pattern,
              ...(pattern === 'scissor' && r.keeper.count === 1
                ? {count: 2 as const}
                : {}),
            },
          }),
      ),
      createOptionRow(
        'Keeper size',
        r.keeper.size,
        [
          {label: 'Small', value: 'small'},
          {label: 'Normal', value: 'normal'},
          {label: 'Big', value: 'big'},
        ],
        size => update({keeper: {...r.keeper, size}}),
      ),
      createOptionRow(
        'Ghost vanish',
        r.keeper.ghost,
        [
          {label: 'Never', value: 'never'},
          {label: 'Sometimes', value: 'sometimes'},
          {label: 'Often', value: 'often'},
        ],
        ghost => update({keeper: {...r.keeper, ghost}}),
      ),
      createOptionRow(
        'Costume',
        curVisuals.costume,
        [
          {label: 'None', value: 'none'},
          {label: 'Scarf', value: 'scarf'},
          {label: 'Beanie', value: 'beanie'},
          {label: 'Shades', value: 'sunglasses'},
          {label: 'Cape', value: 'cape'},
        ],
        costume => updateVisuals({costume}),
      ),
    )
    return
  }

  if (state.activeGroup === 'goal') {
    container.append(
      createOptionRow(
        'Goal width',
        r.goal.width,
        [
          {label: 'Tiny', value: 'tiny'},
          {label: 'Normal', value: 'normal'},
          {label: 'Wide', value: 'wide'},
        ],
        width => update({goal: {...r.goal, width}}),
      ),
      createOptionRow(
        'Goal height',
        r.goal.height,
        [
          {label: 'Low', value: 'low'},
          {label: 'Normal', value: 'normal'},
          {label: 'Tall', value: 'tall'},
        ],
        height => update({goal: {...r.goal, height}}),
      ),
      createOptionRow(
        'Moving goal',
        r.goal.moving ? 'on' : 'off',
        [
          {label: 'Off', value: 'off'},
          {label: 'Slide side to side', value: 'on'},
        ],
        val => update({goal: {...r.goal, moving: val === 'on'}}),
      ),
      createOptionRow(
        'Scoring zones',
        r.goal.zones,
        [
          {label: 'Anywhere', value: 'anywhere'},
          {label: 'Corners only', value: 'corners'},
          {label: 'Low only', value: 'low'},
          {label: 'High only', value: 'high'},
        ],
        zones => update({goal: {...r.goal, zones}}),
      ),
      createOptionRow(
        'Golden ×3 patch',
        r.goal.goldenPatch ? 'on' : 'off',
        [
          {label: 'Off', value: 'off'},
          {label: 'Moving ×3 zone', value: 'on'},
        ],
        val => update({goal: {...r.goal, goldenPatch: val === 'on'}}),
      ),
      createOptionRow(
        'Obstacles',
        curVisuals.obstacles,
        [
          {label: 'None', value: 'none'},
          {label: '1-Wall', value: 'wall_1'},
          {label: '2-Wall', value: 'wall_2'},
          {label: '3-Wall', value: 'wall_3'},
          {label: 'Cones', value: 'cones'},
          {label: 'Center post', value: 'center_post'},
        ],
        obstacles => updateVisuals({obstacles}),
      ),
      createOptionRow(
        'Pitch mood',
        curVisuals.mood,
        [
          {label: 'Day', value: 'day'},
          {label: 'Night', value: 'night'},
          {label: 'Fog', value: 'fog'},
          {label: 'Snow', value: 'snow'},
        ],
        mood => updateVisuals({mood}),
      ),
    )
    return
  }

  if (state.activeGroup === 'ball') {
    container.append(
      createOptionRow(
        'Wind gust',
        r.ball.wind,
        [
          {label: 'Off', value: 'off'},
          {label: 'Fixed', value: 'fixed'},
          {label: 'Changes per shot', value: 'per_shot'},
        ],
        wind => update({ball: {...r.ball, wind}}),
      ),
      createOptionRow(
        'Gravity',
        r.ball.gravity,
        [
          {label: 'Normal', value: 'normal'},
          {label: 'Moon', value: 'moon'},
          {label: 'Heavy', value: 'heavy'},
        ],
        gravity => update({ball: {...r.ball, gravity}}),
      ),
      createOptionRow(
        'Shot speed',
        r.ball.shotSpeed,
        [
          {label: 'Slow', value: 'slow'},
          {label: 'Normal', value: 'normal'},
          {label: 'Rocket', value: 'rocket'},
        ],
        shotSpeed => update({ball: {...r.ball, shotSpeed}}),
      ),
      createOptionRow(
        'Ball skin',
        r.ball.skin,
        [
          {label: 'Classic', value: 'classic'},
          {label: 'Striped', value: 'striped'},
          {label: 'Golden', value: 'golden'},
          {label: 'Snowball', value: 'snowball'},
          {label: 'Beach', value: 'beach'},
        ],
        skin => update({ball: {...r.ball, skin}}),
      ),
    )
    return
  }

  container.append(
    createOptionRow(
      'Run format',
      r.rules.format,
      [
        {label: 'Sudden death', value: 'sudden_death'},
        {label: '5 shots', value: 'shots_5'},
        {label: '10 shots', value: 'shots_10'},
        {label: '30s blitz', value: 'blitz_30s'},
      ],
      format => update({rules: {...r.rules, format}}),
    ),
    createOptionRow(
      'Lives',
      r.rules.lives,
      [
        {label: '1', value: 1},
        {label: '2', value: 2},
        {label: '3', value: 3},
      ],
      lives => update({rules: {...r.rules, lives}}),
    ),
    createOptionRow(
      'Combo multiplier',
      r.rules.combo ? 'on' : 'off',
      [
        {label: 'Off', value: 'off'},
        {label: 'On (up to ×4)', value: 'on'},
      ],
      val => update({rules: {...r.rules, combo: val === 'on'}}),
    ),
    createOptionRow(
      'Alternate sides',
      r.rules.alternateSides ? 'on' : 'off',
      [
        {label: 'Off', value: 'off'},
        {label: 'On', value: 'on'},
      ],
      val => update({rules: {...r.rules, alternateSides: val === 'on'}}),
    ),
    createStepperRow('Score needed to clear', r.rules.target, 1, 100, target =>
      update({rules: {...r.rules, target}}),
    ),
  )
}

/** Validates builder name input and returns clean title or fallback default error. */
export function resolveBuilderDisplayName(state: BuilderState): {
  displayName: string
  error: string | null
} {
  const auto = defaultShootoutName(state.ruleset)
  if (!state.customNameTouched || !state.name.trim()) {
    return {displayName: auto, error: null}
  }
  const check = validateShootoutTitle(state.name, state.ruleset)
  return check.ok
    ? {displayName: check.title, error: null}
    : {displayName: state.name, error: check.error}
}

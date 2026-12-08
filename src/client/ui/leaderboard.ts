import {
  buildTeamVisuals,
  type ChallengeSummary,
  formatFullGoals,
  LEAGUE_SEASON_DAYS,
  type LeaderboardEntry,
  type LeagueFixture,
  type LeagueSnapshot,
  type LeagueStandingRow,
  type LiveScoreRealtimeMsg,
  type TeamConfig,
  type TeamStanding,
} from '../../shared/api.ts'
import {FEATURES} from '../../shared/features.ts'
import {SEASON_NAME, seasonLabel} from '../../shared/season.ts'
import {createTeamBadgeElement} from '../game/crests.ts'
import {showNumber} from './count.ts'
import {createChampionTrophy, createTwistCardArt} from './twist-cards.ts'

export type MatchPair = {
  teamA: TeamStanding
  teamB: TeamStanding
}

const renderCacheKeys = new WeakMap<HTMLElement, string>()

/** Clears cached DOM render signature for a container (e.g. before custom error states). */
export function invalidateRenderCache(container: HTMLElement): void {
  renderCacheKeys.delete(container)
}

/**
 * Returns the closest opponent team strictly ahead of `yourLiveTotal`, keeping
 * `currentTargetId` locked until `yourLiveTotal` strictly exceeds its goals,
 * or returns null when `yourTeam` is #1 overall.
 */
export function resolveClassicCornerTarget(
  yourTeam: TeamStanding,
  yourLiveTotal: number,
  teams: readonly TeamStanding[],
  currentTargetId?: string | null,
): TeamStanding | null {
  if (currentTargetId && currentTargetId !== yourTeam.id) {
    const locked = teams.find(t => t.id === currentTargetId)
    if (locked && locked.goals >= yourLiveTotal) {
      return locked
    }
  }
  let closestHigher: TeamStanding | null = null
  for (const team of teams) {
    if (team.id === yourTeam.id) continue
    if (team.goals <= yourLiveTotal) continue
    if (
      closestHigher === null ||
      team.goals < closestHigher.goals ||
      (team.goals === closestHigher.goals &&
        team.id.localeCompare(closestHigher.id) < 0)
    ) {
      closestHigher = team
    }
  }
  return closestHigher
}

/** Merges a realtime broadcast into local team standings and today's League fixture. */
export function mergeRealtimeScoreUpdate(
  currentTeams: readonly TeamStanding[],
  currentLeague: LeagueSnapshot | null,
  msg: LiveScoreRealtimeMsg,
): {teams: TeamStanding[]; league: LeagueSnapshot | null} {
  if (msg.type === 'league_sync' || msg.type === 'market_update') {
    return {teams: [...currentTeams], league: currentLeague}
  }

  const byId = new Map<string, TeamStanding>()
  for (const team of currentTeams) {
    byId.set(team.id, team)
  }
  for (const team of msg.teams) {
    byId.set(team.id, team)
  }

  if (msg.type === 'score_update') {
    const existingUpdated = byId.get(msg.teamId)
    if (existingUpdated && existingUpdated.goals < msg.teamTotal) {
      byId.set(msg.teamId, {...existingUpdated, goals: msg.teamTotal})
    } else if (!existingUpdated) {
      byId.set(msg.teamId, {
        ...buildTeamVisuals(msg.teamId),
        goals: msg.teamTotal,
      })
    }
  }

  const teams = [...byId.values()].sort((a, b) => b.goals - a.goals)

  let league = currentLeague
  if (msg.type === 'score_update') {
    const fixture = currentLeague?.fixture
    if (
      currentLeague &&
      fixture &&
      msg.dayKey &&
      msg.dayKey === fixture.dayKey &&
      typeof msg.teamDayGoals === 'number'
    ) {
      if (fixture.yourTeam.id === msg.teamId) {
        league = {
          ...currentLeague,
          fixture: {
            ...fixture,
            yourGoals: msg.teamDayGoals,
          },
          ...(msg.honours ? {honours: msg.honours} : {}),
        }
      } else if (fixture.opponentTeam?.id === msg.teamId) {
        league = {
          ...currentLeague,
          fixture: {
            ...fixture,
            opponentGoals: msg.teamDayGoals,
          },
          ...(msg.honours ? {honours: msg.honours} : {}),
        }
      } else if (msg.honours) {
        league = {...currentLeague, honours: msg.honours}
      }
    } else if (currentLeague && msg.honours) {
      league = {...currentLeague, honours: msg.honours}
    }
  }

  return {teams, league}
}

function formatUnitLabel(count: number, unit: 'goals' | 'pts'): string {
  if (unit === 'pts') return `${count} ${count === 1 ? 'pt' : 'pts'}`
  return `${count} ${count === 1 ? 'goal' : 'goals'}`
}

/** Renders the separate Daily Twist Challenge button card under the Play match slot. */
export function renderChallengeCard(
  container: HTMLElement,
  challenge: ChallengeSummary | null,
  isLoggedIn: boolean,
  onPlayChallenge: () => void,
): void {
  if (!challenge) {
    container.replaceChildren()
    renderCacheKeys.delete(container)
    return
  }
  const {twist, bestScore, cleared, dayKey} = challenge
  const key = `chal|${FEATURES.twistCards ? 1 : 0}|${dayKey}|${twist.id}|${twist.target}|${bestScore}|${cleared ? 1 : 0}|${isLoggedIn ? 1 : 0}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'challenge-card-btn'
  btn.setAttribute('aria-label', `Play Daily Twist: ${twist.name}`)
  btn.addEventListener('click', onPlayChallenge)

  const meta = document.createElement('div')
  meta.className = 'challenge-card-meta'

  const badgeRow = document.createElement('div')
  badgeRow.className = 'challenge-badge-row'
  const dayTag = document.createElement('span')
  dayTag.className = 'challenge-day-tag'
  // With art, "Daily Twist" sits above the image and the weekday stays here.
  dayTag.textContent = FEATURES.twistCards
    ? twist.dayName
    : `Daily Twist · ${twist.dayName}`
  badgeRow.append(dayTag)
  if (cleared) {
    const okTag = document.createElement('span')
    okTag.className = 'challenge-cleared-tag'
    okTag.textContent = '✓ Cleared'
    badgeRow.append(okTag)
  }

  const title = document.createElement('span')
  title.className = 'challenge-title'
  title.textContent = twist.name

  const rule = document.createElement('span')
  rule.className = 'challenge-rule'
  rule.textContent = twist.shortRule

  meta.append(badgeRow, title, rule)

  const cta = document.createElement('div')
  cta.className = 'challenge-cta'
  const pill = document.createElement('span')
  pill.className = 'challenge-target-pill'
  pill.textContent = `Target ${formatUnitLabel(twist.target, twist.unit)}`
  const sub = document.createElement('span')
  sub.className = 'challenge-best-sub'
  sub.textContent = isLoggedIn
    ? bestScore > 0
      ? `Best: ${formatUnitLabel(bestScore, twist.unit)}`
      : 'Unlimited tries'
    : 'Log in to save'
  cta.append(pill, sub)

  if (FEATURES.twistCards) {
    const artCol = document.createElement('div')
    artCol.className = 'challenge-art-col'
    const label = document.createElement('span')
    label.className = 'challenge-art-label'
    label.textContent = 'Daily Twist'
    artCol.append(label, createTwistCardArt(twist.id))
    btn.append(artCol)
  }
  btn.append(meta, cta)
  container.append(btn)
  renderCacheKeys.set(container, key)
}

export const PLAY_INFO_DISMISSED_KEY = 'pawnalty-play-info-dismissed'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function resolveHintStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

/** Returns true once the user has dismissed the Play-tab score hint banner. */
export function readPlayInfoDismissed(storage?: StorageLike | null): boolean {
  try {
    return resolveHintStorage(storage)?.getItem(PLAY_INFO_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

/** Persists dismissal of the Play-tab score hint banner. */
export function markPlayInfoDismissed(storage?: StorageLike | null): void {
  try {
    resolveHintStorage(storage)?.setItem(PLAY_INFO_DISMISSED_KEY, '1')
  } catch {
    // Ignore storage errors in restricted webviews.
  }
}

/** Builds a matchup pairing your team against a background keeper for the pitch engine. */
export function buildPrimaryMatchPair(
  yourTeam: TeamStanding,
  teams: readonly TeamStanding[],
): MatchPair {
  const rival =
    teams.find(t => t.id !== yourTeam.id) ??
    ({
      ...buildTeamVisuals(yourTeam.id === 'gaming' ? 'memes' : 'gaming'),
      goals: 0,
    } satisfies TeamStanding)

  return {teamA: yourTeam, teamB: rival}
}

/** Round "G" badge for guests, who play without a subreddit team. */
export function createGuestBadge(sizePx = 34): HTMLElement {
  const badge = document.createElement('span')
  badge.className = 'guest-g'
  badge.textContent = 'G'
  badge.setAttribute('role', 'img')
  badge.setAttribute('aria-label', 'Guest')
  badge.style.width = `${sizePx}px`
  badge.style.height = `${sizePx}px`
  badge.style.fontSize = `${Math.round(sizePx * 0.5)}px`
  return badge
}

/** Renders the Play button card inside the Game Menu Play tab (no vs matchup). */
export function renderPlayButtonCard(
  container: HTMLElement,
  yourTeam: TeamStanding,
  isLoggedIn: boolean,
  onPlay: () => void,
): void {
  const key = `play|${isLoggedIn ? 1 : 0}|${yourTeam.id}|${yourTeam.name}|${yourTeam.goals}|${yourTeam.color}|${yourTeam.accent}|${yourTeam.crestStyle}|${yourTeam.iconUrl ?? ''}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'play-solo-btn'
  btn.style.background = yourTeam.color
  btn.setAttribute('aria-label', 'Play Pawnalty shootout')
  btn.addEventListener('click', onPlay)

  const left = document.createElement('div')
  left.className = 'play-solo-left'

  const crestBox = document.createElement('div')
  crestBox.className = 'crest-square'
  crestBox.append(
    isLoggedIn ? createTeamBadgeElement(yourTeam, 34) : createGuestBadge(34),
  )

  const meta = document.createElement('div')
  meta.className = 'play-solo-meta'
  const title = document.createElement('span')
  title.className = 'play-solo-title'
  title.textContent = isLoggedIn ? yourTeam.name : 'Quick shootout'
  const sub = document.createElement('span')
  sub.className = 'play-solo-sub'
  sub.textContent = isLoggedIn
    ? `${formatFullGoals(yourTeam.goals)} ${yourTeam.goals === 1 ? 'team goal' : 'team goals'}`
    : 'Guest mode'
  meta.append(title, ' ', sub)

  left.append(crestBox, meta)

  const playPill = document.createElement('span')
  playPill.className = 'play-pill-btn'
  playPill.textContent = 'Play'

  btn.append(left, playPill)
  container.append(btn)
  renderCacheKeys.set(container, key)
}

/** Formats remaining full-time countdown for the League card (`7h left · Day 3 of 7`). */
export function formatLeagueCountdown(
  secondsToFullTime: number,
  dayOfWeek: number,
): string {
  const sec = Math.max(0, Math.floor(secondsToFullTime))
  const hours = Math.floor(sec / 3600)
  const mins = Math.max(1, Math.floor((sec % 3600) / 60))
  const timePart = hours >= 1 ? `${hours}h left` : `${mins}m left`
  return `${timePart} · Day ${dayOfWeek} of ${LEAGUE_SEASON_DAYS}`
}

function formatFixtureLeadText(fixture: LeagueFixture): string {
  if (fixture.isGhost) {
    const target = fixture.ghostTarget ?? fixture.opponentGoals
    const diff = fixture.yourGoals - target
    if (diff > 0) {
      return `Beat yesterday's ${fixture.yourTeam.name}: ${target} (+${diff})`
    }
    return `Beat yesterday's ${fixture.yourTeam.name}: ${target}`
  }

  const oppName = fixture.opponentTeam?.name ?? 'Ghost'
  const diff = Math.abs(fixture.yourGoals - fixture.opponentGoals)
  if (diff === 0) {
    return `All square (${formatFullGoals(fixture.yourGoals)} each)`
  }
  const leader =
    fixture.yourGoals > fixture.opponentGoals ? fixture.yourTeam.name : oppName
  return `${leader} leads by ${formatFullGoals(diff)} ${diff === 1 ? 'goal' : 'goals'}`
}

function buildTugOfWarBar(
  yourGoals: number,
  oppGoals: number,
  leftColor: string,
  rightColor: string,
): HTMLDivElement {
  const bar = document.createElement('div')
  bar.className = 'tug-bar'
  const total = Math.max(0, yourGoals) + Math.max(0, oppGoals)
  const rawPct = total === 0 ? 50 : (Math.max(0, yourGoals) / total) * 100
  const leftPct = Math.max(12, Math.min(88, Math.round(rawPct)))

  const leftSeg = document.createElement('span')
  leftSeg.className = 'tug-seg'
  leftSeg.style.width = `${leftPct}%`
  leftSeg.style.background = leftColor

  const rightSeg = document.createElement('span')
  rightSeg.className = 'tug-seg'
  rightSeg.style.width = `${100 - leftPct}%`
  rightSeg.style.background = rightColor

  bar.append(leftSeg, rightSeg)
  return bar
}

/** Renders today's League match card and Play CTA inside `#match-cards-list`. */
export function renderLeagueMatchCard(
  container: HTMLElement,
  snapshot: LeagueSnapshot | null,
  yourTeam: TeamStanding,
  isLoggedIn: boolean,
  elapsedSec: number,
  onPlay: () => void,
): void {
  const fixture = snapshot?.fixture ?? null
  const remainingSec = snapshot
    ? Math.max(0, snapshot.secondsToFullTime - elapsedSec)
    : 0
  const countdownText = snapshot
    ? formatLeagueCountdown(remainingSec, snapshot.dayOfWeek)
    : 'Daily fixture'

  const fixSig = fixture
    ? `${fixture.dayKey}|${fixture.isGhost ? 1 : 0}|${fixture.yourTeam.id}:${fixture.yourGoals}:${fixture.yourTeam.color}:${fixture.yourTeam.iconUrl ?? ''}|${fixture.opponentTeam?.id ?? 'ghost'}:${fixture.opponentTeam?.name ?? ''}:${fixture.opponentGoals}:${fixture.opponentTeam?.color ?? ''}:${fixture.opponentTeam?.iconUrl ?? ''}`
    : `none|${yourTeam.id}:${yourTeam.goals}`
  const key = `league-play|${isLoggedIn ? 1 : 0}|${countdownText}|${fixSig}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  const card = document.createElement('div')
  card.className = 'league-match-card'

  const top = document.createElement('div')
  top.className = 'league-match-top'
  const titleEl = document.createElement('span')
  titleEl.className = 'league-match-title'
  if (fixture) {
    titleEl.textContent = fixture.isGhost
      ? `${fixture.yourTeam.name} vs Ghost`
      : `${fixture.yourTeam.name} vs ${fixture.opponentTeam?.name ?? 'Rival'}`
  } else {
    titleEl.textContent = isLoggedIn
      ? `${yourTeam.name} · Daily League`
      : 'Pawnalty League'
  }
  const cdEl = document.createElement('span')
  cdEl.className = 'league-countdown'
  cdEl.textContent = countdownText
  top.append(titleEl, cdEl)
  card.append(top)

  if (fixture) {
    const oppVisual: TeamConfig =
      fixture.opponentTeam ??
      ({
        ...fixture.yourTeam,
        name: 'Ghost',
        color: fixture.yourTeam.accent,
      } satisfies TeamConfig)

    const vsRow = document.createElement('div')
    vsRow.className = 'league-vs-row'

    const leftSide = document.createElement('div')
    leftSide.className = 'league-side'
    leftSide.append(createTeamBadgeElement(fixture.yourTeam, 30))
    const leftInfo = document.createElement('div')
    leftInfo.className = 'league-side-info'
    const leftName = document.createElement('span')
    leftName.className = 'league-team-label'
    leftName.textContent = fixture.yourTeam.name
    const leftScore = document.createElement('span')
    leftScore.className = 'league-team-score'
    showNumber(
      leftScore,
      `league|${fixture.dayKey}|${fixture.yourTeam.id}`,
      fixture.yourGoals,
      formatFullGoals,
    )
    leftInfo.append(leftName, leftScore)
    leftSide.append(leftInfo)

    const sep = document.createElement('span')
    sep.className = 'league-vs-sep'
    sep.textContent = 'vs'

    const rightSide = document.createElement('div')
    rightSide.className = 'league-side is-right'
    const rightInfo = document.createElement('div')
    rightInfo.className = 'league-side-info'
    const rightName = document.createElement('span')
    rightName.className = 'league-team-label'
    rightName.textContent = fixture.isGhost ? 'Yesterday Ghost' : oppVisual.name
    const rightScore = document.createElement('span')
    rightScore.className = 'league-team-score'
    showNumber(
      rightScore,
      `league|${fixture.dayKey}|opp|${fixture.opponentTeam?.id ?? 'ghost'}`,
      fixture.opponentGoals,
      formatFullGoals,
    )
    rightInfo.append(rightName, rightScore)
    rightSide.append(rightInfo, createTeamBadgeElement(oppVisual, 30))

    vsRow.append(leftSide, sep, rightSide)

    const tug = buildTugOfWarBar(
      fixture.yourGoals,
      fixture.opponentGoals,
      fixture.yourTeam.color,
      oppVisual.color,
    )

    const leadLine = document.createElement('p')
    leadLine.className = 'league-lead-line'
    leadLine.textContent = formatFixtureLeadText(fixture)

    card.append(vsRow, tug, leadLine)
  } else {
    const emptyLine = document.createElement('p')
    emptyLine.className = 'league-lead-line'
    emptyLine.textContent = isLoggedIn
      ? 'Score goals today to enter your daily fixture!'
      : 'Log in & pick a subreddit team to enter the daily league.'
    card.append(emptyLine)
  }

  const playBtn = document.createElement('button')
  playBtn.type = 'button'
  playBtn.className = 'play-solo-btn'
  playBtn.style.background = (fixture?.yourTeam ?? yourTeam).color
  playBtn.setAttribute('aria-label', 'Play League shootout')
  playBtn.addEventListener('click', onPlay)

  const btnLeft = document.createElement('div')
  btnLeft.className = 'play-solo-left'
  const crestBox = document.createElement('div')
  crestBox.className = 'crest-square'
  crestBox.append(
    isLoggedIn
      ? createTeamBadgeElement(fixture?.yourTeam ?? yourTeam, 32)
      : createGuestBadge(32),
  )
  const meta = document.createElement('div')
  meta.className = 'play-solo-meta'
  const btnTitle = document.createElement('span')
  btnTitle.className = 'play-solo-title'
  btnTitle.textContent = isLoggedIn ? 'Play League Match' : 'Quick shootout'
  const btnSub = document.createElement('span')
  btnSub.className = 'play-solo-sub'
  btnSub.textContent = fixture
    ? 'Goals count everywhere'
    : `${formatFullGoals(yourTeam.goals)} ${yourTeam.goals === 1 ? 'lifetime goal' : 'lifetime goals'}`
  meta.append(btnTitle, ' ', btnSub)
  btnLeft.append(crestBox, meta)

  const pill = document.createElement('span')
  pill.className = 'play-pill-btn'
  pill.textContent = 'Play'
  playBtn.append(btnLeft, pill)

  container.append(card, playBtn)
  renderCacheKeys.set(container, key)
}

/** Renders "Today's fixture" inside the desktop left sidebar below standings. */
export function renderSideLeagueFixture(
  container: HTMLElement,
  initLoaded: boolean,
  snapshot: LeagueSnapshot | null,
  elapsedSec: number,
): void {
  const fixture = snapshot?.fixture ?? null
  const remainingSec = snapshot
    ? Math.max(0, snapshot.secondsToFullTime - elapsedSec)
    : 0
  const countdownText = snapshot
    ? formatLeagueCountdown(remainingSec, snapshot.dayOfWeek)
    : ''

  const key = !initLoaded
    ? 'side-fix-loading'
    : fixture
      ? `side-fix|${countdownText}|${fixture.dayKey}|${fixture.isGhost ? 1 : 0}|${fixture.yourTeam.id}:${fixture.yourGoals}|${fixture.opponentTeam?.id ?? 'ghost'}:${fixture.opponentGoals}`
      : `side-fix-none|${countdownText}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  const head = document.createElement('div')
  head.className = 'side-fixture-heading'
  const h = document.createElement('h3')
  h.className = 'side-fixture-title'
  h.textContent = "Today's fixture"
  head.append(h)
  if (countdownText) {
    const cd = document.createElement('span')
    cd.className = 'league-countdown'
    cd.textContent = countdownText
    head.append(cd)
  }
  container.append(head)

  if (!initLoaded) {
    const skel = document.createElement('div')
    skel.className = 'skeleton-row skeleton-shimmer'
    container.append(skel)
    renderCacheKeys.set(container, key)
    return
  }

  if (!fixture) {
    const empty = document.createElement('p')
    empty.className = 'side-fixture-empty'
    empty.textContent = 'Pick a subreddit team to see today’s matchup.'
    container.append(empty)
    renderCacheKeys.set(container, key)
    return
  }

  const card = document.createElement('div')
  card.className = 'side-fixture-card'

  const scoresRow = document.createElement('div')
  scoresRow.className = 'side-fixture-scores'
  const leftLabel = document.createElement('span')
  const leftNum = document.createElement('span')
  showNumber(
    leftNum,
    `side|${fixture.dayKey}|${fixture.yourTeam.id}`,
    fixture.yourGoals,
    formatFullGoals,
  )
  leftLabel.append(`${fixture.yourTeam.name} `, leftNum)
  const oppLabel = document.createElement('span')
  const oppNum = document.createElement('span')
  showNumber(
    oppNum,
    `side|${fixture.dayKey}|opp|${fixture.opponentTeam?.id ?? 'ghost'}`,
    fixture.opponentGoals,
    formatFullGoals,
  )
  if (fixture.isGhost) oppLabel.append('Ghost ', oppNum)
  else oppLabel.append(oppNum, ` ${fixture.opponentTeam?.name ?? 'Rival'}`)
  scoresRow.append(leftLabel, oppLabel)

  const tug = buildTugOfWarBar(
    fixture.yourGoals,
    fixture.opponentGoals,
    fixture.yourTeam.color,
    fixture.opponentTeam?.color ?? fixture.yourTeam.accent,
  )

  const lead = document.createElement('p')
  lead.className = 'side-fixture-lead'
  lead.textContent = formatFixtureLeadText(fixture)

  card.append(scoresRow, tug, lead)
  container.append(card)
  renderCacheKeys.set(container, key)
}

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function createGoldTrophySvg(size = 16): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', `${size}`)
  svg.setAttribute('height', `${size}`)
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-label', 'League leader')

  const cup = document.createElementNS(ns, 'path')
  cup.setAttribute('d', 'M7 4h10v6a5 5 0 0 1-10 0V4Z')
  cup.setAttribute('fill', '#ffc83d')
  cup.setAttribute('stroke', '#1a2a6b')
  cup.setAttribute('stroke-width', '2')

  const stem = document.createElementNS(ns, 'rect')
  stem.setAttribute('x', '10')
  stem.setAttribute('y', '15')
  stem.setAttribute('width', '4')
  stem.setAttribute('height', '4')
  stem.setAttribute('fill', '#ffc83d')

  const base = document.createElementNS(ns, 'rect')
  base.setAttribute('x', '7')
  base.setAttribute('y', '19')
  base.setAttribute('width', '10')
  base.setAttribute('height', '2.5')
  base.setAttribute('rx', '1')
  base.setAttribute('fill', '#ffc83d')

  svg.append(cup, stem, base)
  return svg
}

function createLeagueTableRow(
  entry: LeagueStandingRow,
  selectedTeamId: string | null,
): HTMLDivElement {
  const row = document.createElement('div')
  const isYou = entry.team.id === selectedTeamId
  row.className = `league-row${isYou ? ' is-you' : ''}`

  const rankCell = document.createElement('span')
  rankCell.className = 'league-rank-badge'
  if (entry.rank === 1) {
    rankCell.append(createGoldTrophySvg(16))
  } else {
    rankCell.textContent = `${entry.rank}`
  }

  const teamCell = document.createElement('div')
  teamCell.className = 'league-team-cell'
  teamCell.append(createTeamBadgeElement(entry.team, 22))
  const nameEl = document.createElement('span')
  nameEl.className = 'league-team-cell-name'
  nameEl.textContent = entry.team.name
  teamCell.append(nameEl)

  const pEl = document.createElement('span')
  pEl.className = 'league-num'
  pEl.textContent = `${entry.p}`

  const wEl = document.createElement('span')
  wEl.className = 'league-num'
  wEl.textContent = `${entry.w}`

  const dEl = document.createElement('span')
  dEl.className = 'league-num'
  dEl.textContent = `${entry.d}`

  const lEl = document.createElement('span')
  lEl.className = 'league-num'
  lEl.textContent = `${entry.l}`

  const ptsEl = document.createElement('span')
  ptsEl.className = 'league-pts'
  ptsEl.textContent = `${entry.pts}`

  row.append(rankCell, teamCell, pEl, wEl, dEl, lEl, ptsEl)
  return row
}

/** Renders the League Season table inside `#league-panel-view`. */
export function renderLeagueTableView(
  container: HTMLElement,
  snapshot: LeagueSnapshot | null,
  selectedTeamId: string | null,
): void {
  if (!snapshot) {
    const waitKey = 'league-table-empty'
    if (renderCacheKeys.get(container) === waitKey) return
    container.replaceChildren()
    const msg = document.createElement('p')
    msg.className = 'empty-state'
    msg.textContent = 'League season table is loading...'
    container.append(msg)
    renderCacheKeys.set(container, waitKey)
    return
  }

  const sigRows = snapshot.standings
    .map(
      r =>
        `${r.rank}:${r.team.id}:${r.team.iconUrl ?? ''}:${r.team.stars ?? 0}:${r.team.lifetimeGoals ?? 0}:${r.p}:${r.w}:${r.d}:${r.l}:${r.pts}`,
    )
    .join(',')
  const extra = snapshot.userTeamRow
    ? `${snapshot.userTeamRow.rank}:${snapshot.userTeamRow.team.id}:${snapshot.userTeamRow.p}:${snapshot.userTeamRow.pts}`
    : ''
  const honours = snapshot.honours
  const honSig = honours
    ? `${honours.playerOfTheDay ?? ''}|${honours.goldenBoot?.username ?? ''}:${honours.goldenBoot?.goals ?? 0}|${honours.teamMvpUsername ?? ''}:${honours.teamMvpGoals}`
    : ''
  const key = `league-table|${snapshot.season}|${snapshot.dayOfWeek}|${snapshot.remainingFixtures}|${selectedTeamId ?? ''}|${sigRows}|${extra}|${honSig}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  const head = document.createElement('div')
  head.className = 'league-table-head'
  const titleRow = document.createElement('div')
  titleRow.className = 'league-season-row'
  const trophy = document.createElement('span')
  trophy.className = 'league-season-trophy'
  trophy.append(createChampionTrophy())
  const title = document.createElement('h3')
  title.className = 'league-season-title'
  title.textContent = FEATURES.twistCards
    ? `${seasonLabel(snapshot.season)} · Day ${snapshot.dayOfWeek} of ${LEAGUE_SEASON_DAYS}`
    : `Pawnalty League — Season ${snapshot.season}, Day ${snapshot.dayOfWeek} of ${LEAGUE_SEASON_DAYS}`
  titleRow.append(trophy, title)

  const weekBar = document.createElement('div')
  weekBar.className = 'season-week-bar'
  for (let d = 1; d <= LEAGUE_SEASON_DAYS; d++) {
    const cell = document.createElement('div')
    const stateClass =
      d < snapshot.dayOfWeek
        ? 'is-done'
        : d === snapshot.dayOfWeek
          ? 'is-today'
          : ''
    cell.className = `season-day-cell${stateClass ? ` ${stateClass}` : ''}`
    const pill = document.createElement('span')
    pill.className = `season-day-pill${stateClass ? ` ${stateClass}` : ''}`
    const lbl = document.createElement('span')
    lbl.className = 'season-day-lbl'
    lbl.textContent = WEEKDAY_SHORT[d - 1] ?? `D${d}`
    cell.append(pill, lbl)
    weekBar.append(cell)
  }
  head.append(titleRow, weekBar)
  container.append(head)

  if (honours && (honours.goldenBoot || honours.teamMvpUsername)) {
    const grid = document.createElement('div')
    grid.className = 'honours-grid'
    if (honours.goldenBoot) {
      const card = document.createElement('div')
      card.className = 'honour-card'
      const lbl = document.createElement('span')
      lbl.className = 'honour-lbl'
      lbl.textContent = '🥾 Golden Boot'
      const val = document.createElement('span')
      val.className = 'honour-val'
      val.textContent = `u/${honours.goldenBoot.username}`
      const sub = document.createElement('span')
      sub.className = 'honour-sub'
      sub.textContent = `${honours.goldenBoot.goals} season ${honours.goldenBoot.goals === 1 ? 'goal' : 'goals'} · ${honours.goldenBoot.teamName ?? ''}`
      card.append(lbl, val, sub)
      grid.append(card)
    }
    if (honours.teamMvpUsername) {
      const card = document.createElement('div')
      card.className = 'honour-card'
      const lbl = document.createElement('span')
      lbl.className = 'honour-lbl'
      lbl.textContent = '👑 Team MVP'
      const val = document.createElement('span')
      val.className = 'honour-val'
      val.textContent = `u/${honours.teamMvpUsername}`
      const sub = document.createElement('span')
      sub.className = 'honour-sub'
      sub.textContent = `${honours.teamMvpGoals} ${honours.teamMvpGoals === 1 ? 'goal' : 'goals'} this season`
      card.append(lbl, val, sub)
      grid.append(card)
    }
    container.append(grid)
  }

  if (snapshot.standings.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent =
      'Season results appear here after today’s full-time settlement.'
    container.append(empty)
  } else {
    const cols = document.createElement('div')
    cols.className = 'league-cols'
    for (const label of ['#', 'Team', 'P', 'W', 'D', 'L', 'Pts']) {
      const span = document.createElement('span')
      span.textContent = label
      cols.append(span)
    }

    const rowsWrap = document.createElement('div')
    rowsWrap.className = 'league-table-rows'
    for (const row of snapshot.standings) {
      rowsWrap.append(createLeagueTableRow(row, selectedTeamId))
    }
    if (snapshot.userTeamRow) {
      rowsWrap.append(createEllipsisRow())
      rowsWrap.append(
        createLeagueTableRow(snapshot.userTeamRow, selectedTeamId),
      )
    }

    container.append(cols, rowsWrap)
  }

  const footer = document.createElement('p')
  footer.className = 'league-table-footer'
  footer.textContent =
    snapshot.remainingFixtures === 1
      ? '1 fixture remaining this season'
      : `${snapshot.remainingFixtures} fixtures remaining this season`
  container.append(footer)

  renderCacheKeys.set(container, key)
}

/** Renders the Hall of Fame list of past League season champions. */
export function renderHallOfFame(
  container: HTMLElement,
  snapshot: LeagueSnapshot | null,
  selectedTeamId: string | null,
): void {
  const entries = snapshot?.hallOfFame ?? []
  if (entries.length === 0) {
    const emptyKey = 'hof-empty'
    if (renderCacheKeys.get(container) === emptyKey) return
    container.replaceChildren()
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent =
      'No league champions yet — win a 7-day season to enter the Hall of Fame!'
    container.append(empty)
    renderCacheKeys.set(container, emptyKey)
    return
  }

  const key = `hof|${selectedTeamId ?? ''}|${entries.map(e => `${e.rank}:${e.team.id}:${e.team.iconUrl ?? ''}:${e.team.stars ?? 0}:${e.team.lifetimeGoals ?? 0}:${e.titles}:${e.mvpUsername ?? ''}`).join(',')}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  if (FEATURES.twistCards) {
    const champ = document.createElement('div')
    champ.className = 'hof-champion'
    const first = entries[0]
    const label = document.createElement('span')
    label.className = 'hof-champion-label'
    label.textContent = first
      ? `${SEASON_NAME} champion · ${first.team.name}`
      : SEASON_NAME
    champ.append(createChampionTrophy(), label)
    container.append(champ)
  }

  const list = document.createElement('div')
  list.className = 'hof-list'

  for (const entry of entries) {
    const row = document.createElement('div')
    const isYou = entry.team.id === selectedTeamId
    row.className = `hof-row${isYou ? ' is-you' : ''}`

    const rank = document.createElement('span')
    rank.className = 'rank-num'
    rank.textContent = `${entry.rank}`

    const crestBox = document.createElement('div')
    crestBox.className = 'crest-square is-sm'
    crestBox.append(createTeamBadgeElement(entry.team, 28))

    const metaWrap = document.createElement('div')
    metaWrap.className = 'hof-team-meta'
    const name = document.createElement('span')
    name.className = 'hof-team-name'
    name.textContent = entry.team.name
    const mvpSub = document.createElement('span')
    mvpSub.className = 'hof-mvp-sub'
    mvpSub.textContent = entry.mvpUsername
      ? `👑 MVP: u/${entry.mvpUsername}`
      : '👑 MVP'
    metaWrap.append(name, mvpSub)

    const titles = document.createElement('span')
    titles.className = 'hof-titles-badge'
    titles.append(createGoldTrophySvg(15))
    const countText = document.createElement('span')
    countText.textContent =
      entry.titles === 1 ? '1 title' : `${entry.titles} titles`
    titles.append(countText)

    row.append(rank, crestBox, metaWrap, titles)
    list.append(row)
  }

  container.append(list)
  renderCacheKeys.set(container, key)
}

/** Renders the Standings tab rows with pale blue rank pill on your team's row. */
export function renderStandingsRows(
  container: HTMLElement,
  teams: readonly TeamStanding[],
  selectedTeamId: string | null,
  emptyMessage = 'No subreddit teams on the board yet — kick off!',
): void {
  if (teams.length === 0) {
    const emptyKey = `standings-empty|${emptyMessage}`
    if (renderCacheKeys.get(container) === emptyKey) return
    container.replaceChildren()
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = emptyMessage
    container.append(empty)
    renderCacheKeys.set(container, emptyKey)
    return
  }

  const sorted = [...teams].sort((a, b) => b.goals - a.goals)
  const key = `standings|${selectedTeamId ?? ''}|${sorted.map(t => `${t.id}:${t.name}:${t.goals}:${t.stars ?? 0}:${t.lifetimeGoals ?? 0}:${t.color}:${t.accent}:${t.crestStyle}:${t.iconUrl ?? ''}`).join(',')}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  sorted.forEach((team, idx) => {
    const row = document.createElement('div')
    const isYou = team.id === selectedTeamId
    row.className = `standings-row${isYou ? ' is-you' : ''}`

    const rank = document.createElement('span')
    rank.className = 'rank-num'
    rank.textContent = `${idx + 1}`

    const crestBox = document.createElement('div')
    crestBox.className = 'crest-square is-sm'
    crestBox.append(createTeamBadgeElement(team, 28))

    const name = document.createElement('span')
    name.className = 'standings-team-name'
    name.textContent = team.name

    const goals = document.createElement('span')
    goals.className = 'standings-goals'
    showNumber(
      goals,
      `${container.id}|goals|${team.id}`,
      team.goals,
      formatFullGoals,
    )

    row.append(rank, crestBox, name, goals)
    container.append(row)
  })
  renderCacheKeys.set(container, key)
}

/** Which list is being rendered, so the same player in two lists animates separately. */
let playerScope = ''

function createLeaderboardPlayerRow(
  player: LeaderboardEntry,
  rankNumber: number,
  teamMap: ReadonlyMap<string, TeamConfig>,
  isSelf: boolean,
  isMvp = false,
): HTMLDivElement {
  const row = document.createElement('div')
  row.className = `player-row${isSelf ? ' is-self' : ''}`

  const rank = document.createElement('span')
  rank.className = 'player-rank'
  rank.textContent =
    rankNumber === 1
      ? '🥇'
      : rankNumber === 2
        ? '🥈'
        : rankNumber === 3
          ? '🥉'
          : `#${rankNumber}`

  const dot = document.createElement('span')
  dot.className = 'player-team-dot'
  const team = player.teamId
    ? (teamMap.get(player.teamId) ?? buildTeamVisuals(player.teamId))
    : undefined
  dot.style.background = team?.color ?? '#94a3b8'
  if (team) dot.title = team.name

  const name = document.createElement('span')
  name.className = 'player-name'
  name.textContent = `${isMvp ? '👑 ' : ''}u/${player.username}`

  const score = document.createElement('span')
  score.className = 'player-score'
  showNumber(score, `${playerScope}|score|${player.username}`, player.best)

  row.append(rank, dot, name, score)
  return row
}

function createEllipsisRow(): HTMLDivElement {
  const row = document.createElement('div')
  row.className = 'player-ellipsis-row'
  row.textContent = '...'
  row.setAttribute('aria-hidden', 'true')
  return row
}

/**
 * Renders the Top 20 personal best streak leaderboard inside the Results tab.
 * When the current user ranks outside the Top 20, shows `...`, their rank row, and `...`.
 */
export function renderPersonalLeaderboard(
  container: HTMLElement,
  players: readonly LeaderboardEntry[],
  teams: readonly TeamConfig[],
  opts: {
    currentUsername: string | null
    currentUserRank: number | null
    currentUserBest: number
    currentUserTeamId: string | null
    teamMvpUsername?: string | null
    emptyMessage?: string
  },
): void {
  playerScope = container.id || 'players'
  if (players.length === 0) {
    const emptyMsg =
      opts.emptyMessage ?? 'No streaks posted yet — tap Play to kick off!'
    const emptyKey = `lb-empty|${emptyMsg}`
    if (renderCacheKeys.get(container) === emptyKey) return
    container.replaceChildren()
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = emptyMsg
    container.append(empty)
    renderCacheKeys.set(container, emptyKey)
    return
  }

  const mvpLower = opts.teamMvpUsername?.toLowerCase() ?? null
  const teamMap = new Map(teams.map(t => [t.id, t]))
  const key = `lb|${opts.currentUsername ?? ''}|${opts.currentUserRank ?? ''}|${opts.currentUserBest}|${opts.currentUserTeamId ?? ''}|${mvpLower ?? ''}|${players
    .map(p => {
      const t = p.teamId ? teamMap.get(p.teamId) : undefined
      return `${p.username}:${p.best}:${p.teamId ?? ''}:${t?.color ?? ''}:${t?.name ?? ''}`
    })
    .join(',')}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  let userInTopList = false

  players.forEach((player, idx) => {
    const isSelf =
      opts.currentUsername !== null &&
      player.username.toLowerCase() === opts.currentUsername.toLowerCase()
    if (isSelf) userInTopList = true
    const isMvp =
      mvpLower !== null && player.username.toLowerCase() === mvpLower
    container.append(
      createLeaderboardPlayerRow(player, idx + 1, teamMap, isSelf, isMvp),
    )
  })

  if (
    !userInTopList &&
    opts.currentUsername !== null &&
    opts.currentUserRank !== null &&
    opts.currentUserRank > players.length
  ) {
    const isSelfMvp =
      mvpLower !== null && opts.currentUsername.toLowerCase() === mvpLower
    container.append(createEllipsisRow())
    container.append(
      createLeaderboardPlayerRow(
        {
          username: opts.currentUsername,
          best: opts.currentUserBest,
          teamId: opts.currentUserTeamId,
        },
        opts.currentUserRank,
        teamMap,
        true,
        isSelfMvp,
      ),
    )
    container.append(createEllipsisRow())
  }
  renderCacheKeys.set(container, key)
}

/** Renders a shimmering skeleton placeholder for the Play card during initial load. */
export function renderPlaySkeleton(container: HTMLElement): void {
  const key = 'skel:play'
  if (renderCacheKeys.get(container) === key) return
  const card = document.createElement('div')
  card.className = 'skeleton-play-card'
  card.setAttribute('aria-hidden', 'true')

  const left = document.createElement('div')
  left.className = 'skeleton-play-left'

  const crest = document.createElement('div')
  crest.className = 'skeleton-play-crest skeleton-shimmer'

  const lines = document.createElement('div')
  lines.style.flex = '1'
  const lineTop = document.createElement('div')
  lineTop.className = 'skeleton-line is-short skeleton-shimmer'
  const lineBot = document.createElement('div')
  lineBot.className = 'skeleton-line is-med skeleton-shimmer'
  lines.append(lineTop, lineBot)

  left.append(crest, lines)

  const pill = document.createElement('div')
  pill.className = 'skeleton-play-pill skeleton-shimmer'

  card.append(left, pill)
  container.replaceChildren(card)
  renderCacheKeys.set(container, key)
}

/** Renders shimmering skeleton list rows during initial load. */
export function renderRowsSkeleton(container: HTMLElement, count = 4): void {
  const key = `skel:rows:${count}`
  if (renderCacheKeys.get(container) === key) return
  const nodes: HTMLElement[] = []
  for (let i = 0; i < count; i++) {
    const row = document.createElement('div')
    row.className = 'skeleton-row skeleton-shimmer'
    row.setAttribute('aria-hidden', 'true')
    nodes.push(row)
  }
  container.replaceChildren(...nodes)
  renderCacheKeys.set(container, key)
}

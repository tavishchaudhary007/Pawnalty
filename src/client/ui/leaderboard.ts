import {
  buildTeamVisuals,
  formatFullGoals,
  LEAGUE_SEASON_DAYS,
  type LeaderboardEntry,
  type LeagueFixture,
  type LeagueSnapshot,
  type LeagueStandingRow,
  type TeamConfig,
  type TeamStanding,
} from '../../shared/api.ts'
import {createTeamBadgeElement} from '../game/crests.ts'

export type MatchPair = {
  teamA: TeamStanding
  teamB: TeamStanding
}

const renderCacheKeys = new WeakMap<HTMLElement, string>()

/** Clears cached DOM render signature for a container (e.g. before custom error states). */
export function invalidateRenderCache(container: HTMLElement): void {
  renderCacheKeys.delete(container)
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
  crestBox.append(createTeamBadgeElement(yourTeam, 34))

  const meta = document.createElement('div')
  meta.className = 'play-solo-meta'
  const title = document.createElement('span')
  title.className = 'play-solo-title'
  title.textContent = isLoggedIn ? yourTeam.name : 'Quick shootout'
  const sub = document.createElement('span')
  sub.className = 'play-solo-sub'
  sub.textContent = isLoggedIn
    ? `${formatFullGoals(yourTeam.goals)} team goals`
    : 'Guest mode'
  meta.append(title, sub)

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
    leftScore.textContent = formatFullGoals(fixture.yourGoals)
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
    rightScore.textContent = formatFullGoals(fixture.opponentGoals)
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
  crestBox.append(createTeamBadgeElement(fixture?.yourTeam ?? yourTeam, 32))
  const meta = document.createElement('div')
  meta.className = 'play-solo-meta'
  const btnTitle = document.createElement('span')
  btnTitle.className = 'play-solo-title'
  btnTitle.textContent = isLoggedIn ? 'Play League Match' : 'Quick shootout'
  const btnSub = document.createElement('span')
  btnSub.className = 'play-solo-sub'
  btnSub.textContent = fixture
    ? 'Goals count everywhere'
    : `${formatFullGoals(yourTeam.goals)} lifetime goals`
  meta.append(btnTitle, btnSub)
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
  leftLabel.textContent = `${fixture.yourTeam.name} ${formatFullGoals(fixture.yourGoals)}`
  const oppLabel = document.createElement('span')
  oppLabel.textContent = fixture.isGhost
    ? `Ghost ${formatFullGoals(fixture.opponentGoals)}`
    : `${formatFullGoals(fixture.opponentGoals)} ${fixture.opponentTeam?.name ?? 'Rival'}`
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
        `${r.rank}:${r.team.id}:${r.team.iconUrl ?? ''}:${r.p}:${r.w}:${r.d}:${r.l}:${r.pts}`,
    )
    .join(',')
  const extra = snapshot.userTeamRow
    ? `${snapshot.userTeamRow.rank}:${snapshot.userTeamRow.team.id}:${snapshot.userTeamRow.p}:${snapshot.userTeamRow.pts}`
    : ''
  const key = `league-table|${snapshot.season}|${snapshot.dayOfWeek}|${snapshot.remainingFixtures}|${selectedTeamId ?? ''}|${sigRows}|${extra}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

  const head = document.createElement('div')
  head.className = 'league-table-head'
  const title = document.createElement('h3')
  title.className = 'league-season-title'
  title.textContent = `Pawnalty League — Season ${snapshot.season}, Day ${snapshot.dayOfWeek} of ${LEAGUE_SEASON_DAYS}`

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
  head.append(title, weekBar)
  container.append(head)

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

  const key = `hof|${selectedTeamId ?? ''}|${entries.map(e => `${e.rank}:${e.team.id}:${e.team.iconUrl ?? ''}:${e.titles}`).join(',')}`
  if (renderCacheKeys.get(container) === key) return

  container.replaceChildren()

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

    const name = document.createElement('span')
    name.className = 'hof-team-name'
    name.textContent = entry.team.name

    const titles = document.createElement('span')
    titles.className = 'hof-titles-badge'
    titles.append(createGoldTrophySvg(15))
    const countText = document.createElement('span')
    countText.textContent =
      entry.titles === 1 ? '1 title' : `${entry.titles} titles`
    titles.append(countText)

    row.append(rank, crestBox, name, titles)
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
  const key = `standings|${selectedTeamId ?? ''}|${sorted.map(t => `${t.id}:${t.name}:${t.goals}:${t.color}:${t.accent}:${t.crestStyle}:${t.iconUrl ?? ''}`).join(',')}`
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
    goals.textContent = formatFullGoals(team.goals)

    row.append(rank, crestBox, name, goals)
    container.append(row)
  })
  renderCacheKeys.set(container, key)
}

function createLeaderboardPlayerRow(
  player: LeaderboardEntry,
  rankNumber: number,
  teamMap: ReadonlyMap<string, TeamConfig>,
  isSelf: boolean,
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
  name.textContent = `u/${player.username}`

  const score = document.createElement('span')
  score.className = 'player-score'
  score.textContent = `${player.best}`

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
    emptyMessage?: string
  },
): void {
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

  const teamMap = new Map(teams.map(t => [t.id, t]))
  const key = `lb|${opts.currentUsername ?? ''}|${opts.currentUserRank ?? ''}|${opts.currentUserBest}|${opts.currentUserTeamId ?? ''}|${players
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
    container.append(
      createLeaderboardPlayerRow(player, idx + 1, teamMap, isSelf),
    )
  })

  if (
    !userInTopList &&
    opts.currentUsername !== null &&
    opts.currentUserRank !== null &&
    opts.currentUserRank > players.length
  ) {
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

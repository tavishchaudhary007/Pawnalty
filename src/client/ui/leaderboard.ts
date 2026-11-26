import {
  formatFullGoals,
  type LeaderboardEntry,
  type TeamConfig,
  type TeamStanding,
} from '../../shared/api.ts'
import {createCrestElement} from '../game/crests.ts'

export type MatchPair = {
  teamA: TeamStanding
  teamB: TeamStanding
}

/** Builds the two matchup cards covering all 4 post teams. */
export function buildMatchPairs(teams: readonly TeamStanding[]): MatchPair[] {
  const pairs: MatchPair[] = []
  if (teams[0] && teams[1]) {
    pairs.push({teamA: teams[0], teamB: teams[1]})
  }
  if (teams[2] && teams[3]) {
    pairs.push({teamA: teams[2], teamB: teams[3]})
  }
  return pairs
}

/** Renders the diagonal-split match cards inside the Game Menu Play tab. */
export function renderMatchCards(
  container: HTMLElement,
  teams: readonly TeamStanding[],
  onPlayMatch: (pair: MatchPair) => void,
): void {
  container.replaceChildren()
  const pairs = buildMatchPairs(teams)

  for (const pair of pairs) {
    const card = document.createElement('div')
    card.className = 'match-card'

    const bar = document.createElement('button')
    bar.type = 'button'
    bar.className = 'match-bar'
    bar.setAttribute(
      'aria-label',
      `Play ${pair.teamA.name} versus ${pair.teamB.name}`,
    )
    bar.addEventListener('click', () => onPlayMatch(pair))

    const leftHalf = document.createElement('div')
    leftHalf.className = 'match-half-left'
    leftHalf.style.background = pair.teamA.color

    const rightHalf = document.createElement('div')
    rightHalf.className = 'match-half-right'
    rightHalf.style.background = pair.teamB.color

    const seam = document.createElement('div')
    seam.className = 'match-diagonal-seam'

    const leftCrestBox = document.createElement('div')
    leftCrestBox.className = 'crest-square'
    leftCrestBox.append(createCrestElement(pair.teamA, 34))

    const playPill = document.createElement('span')
    playPill.className = 'play-pill-btn'
    playPill.textContent = 'Play'

    const rightCrestBox = document.createElement('div')
    rightCrestBox.className = 'crest-square'
    rightCrestBox.append(createCrestElement(pair.teamB, 34))

    bar.append(leftHalf, rightHalf, seam, leftCrestBox, playPill, rightCrestBox)

    const metaRow = document.createElement('div')
    metaRow.className = 'match-meta-row'

    const leftMeta = document.createElement('div')
    leftMeta.className = 'match-side-meta'
    const leftName = document.createElement('span')
    leftName.className = 'match-team-name'
    leftName.textContent = pair.teamA.name
    const leftGoals = document.createElement('span')
    leftGoals.className = 'match-team-goals'
    leftGoals.textContent = formatFullGoals(pair.teamA.goals)
    leftMeta.append(leftName, leftGoals)

    const rightMeta = document.createElement('div')
    rightMeta.className = 'match-side-meta is-right'
    const rightName = document.createElement('span')
    rightName.className = 'match-team-name'
    rightName.textContent = pair.teamB.name
    const rightGoals = document.createElement('span')
    rightGoals.className = 'match-team-goals'
    rightGoals.textContent = formatFullGoals(pair.teamB.goals)
    rightMeta.append(rightName, rightGoals)

    metaRow.append(leftMeta, rightMeta)
    card.append(bar, metaRow)
    container.append(card)
  }
}

/** Renders the Standings tab rows with pale blue rank pill on your team's row. */
export function renderStandingsRows(
  container: HTMLElement,
  teams: readonly TeamStanding[],
  selectedTeamId: string | null,
): void {
  container.replaceChildren()
  const sorted = [...teams].sort((a, b) => b.goals - a.goals)

  sorted.forEach((team, idx) => {
    const row = document.createElement('div')
    const isYou = team.id === selectedTeamId
    row.className = `standings-row${isYou ? ' is-you' : ''}`

    const rank = document.createElement('span')
    rank.className = 'rank-num'
    rank.textContent = `${idx + 1}`

    const crestBox = document.createElement('div')
    crestBox.className = 'crest-square is-sm'
    crestBox.append(createCrestElement(team, 28))

    const name = document.createElement('span')
    name.className = 'standings-team-name'
    name.textContent = team.name

    const goals = document.createElement('span')
    goals.className = 'standings-goals'
    goals.textContent = formatFullGoals(team.goals)

    row.append(rank, crestBox, name, goals)
    container.append(row)
  })
}

/** Renders the Top 10 personal best streak leaderboard inside the Results tab. */
export function renderPersonalLeaderboard(
  container: HTMLElement,
  players: readonly LeaderboardEntry[],
  teams: readonly TeamConfig[],
  currentUsername: string | null,
): void {
  container.replaceChildren()

  if (players.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = 'No streaks posted yet — tap Play to kick off!'
    container.append(empty)
    return
  }

  const teamMap = new Map(teams.map(t => [t.id, t]))

  players.forEach((player, idx) => {
    const row = document.createElement('div')
    const isSelf =
      currentUsername !== null &&
      player.username.toLowerCase() === currentUsername.toLowerCase()
    row.className = `player-row${isSelf ? ' is-self' : ''}`

    const rank = document.createElement('span')
    rank.className = 'player-rank'
    rank.textContent =
      idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `#${idx + 1}`

    const dot = document.createElement('span')
    dot.className = 'player-team-dot'
    const team = player.teamId ? teamMap.get(player.teamId) : undefined
    dot.style.background = team?.color ?? '#94a3b8'
    if (team) dot.title = team.name

    const name = document.createElement('span')
    name.className = 'player-name'
    name.textContent = `u/${player.username}`

    const score = document.createElement('span')
    score.className = 'player-score'
    score.textContent = `${player.best}`

    row.append(rank, dot, name, score)
    container.append(row)
  })
}

/** Formats epoch milliseconds into `Updated HH:MM`. */
export function formatUpdatedTime(tsMs: number): string {
  const date = new Date(tsMs)
  const hh = `${date.getHours()}`.padStart(2, '0')
  const mm = `${date.getMinutes()}`.padStart(2, '0')
  return `Updated ${hh}:${mm}`
}

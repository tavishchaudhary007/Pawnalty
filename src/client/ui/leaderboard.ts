import {
  buildTeamVisuals,
  formatFullGoals,
  type LeaderboardEntry,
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

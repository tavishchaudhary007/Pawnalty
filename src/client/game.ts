import {
  canRunAsUser,
  context,
  exitExpandedMode,
  getWebViewMode,
  showToast,
} from '@devvit/web/client'
import {
  DEFAULT_TEAMS,
  formatFullGoals,
  formatShortGoals,
  type GameInitRsp,
  type LeaderboardEntry,
  type TeamStanding,
} from '../shared/api.ts'
import {
  ApiError,
  fetchInit,
  fetchLeaderboard,
  fetchSelectTeam,
  fetchShareScore,
  fetchSubmitScore,
} from './fetch.ts'
import {SoundEffects} from './game/audio.ts'
import {createCrestElement, drawFourPointSparkle} from './game/crests.ts'
import {drawFlatSoccerBall, drawKeeperHeadPeek} from './game/dogs.ts'
import {PenaltyGameEngine} from './game/engine.ts'
import {
  buildMatchPairs,
  formatUpdatedTime,
  type MatchPair,
  renderMatchCards,
  renderPersonalLeaderboard,
  renderStandingsRows,
} from './ui/leaderboard.ts'

type AppScreen = 'menu' | 'join' | 'play'
type MenuTab = 'results' | 'play' | 'standings'

const screenMenu = document.getElementById('screen-menu') as HTMLElement
const screenJoin = document.getElementById('screen-join') as HTMLElement
const screenPlay = document.getElementById('screen-play') as HTMLElement

// Game Menu elements
const menuHeaderCanvas = document.getElementById(
  'menu-header-canvas',
) as HTMLCanvasElement
const menuCloseBtn = document.getElementById(
  'menu-close-btn',
) as HTMLButtonElement
const tabResultsBtn = document.getElementById(
  'tab-results',
) as HTMLButtonElement
const tabPlayBtn = document.getElementById('tab-play') as HTMLButtonElement
const tabStandingsBtn = document.getElementById(
  'tab-standings',
) as HTMLButtonElement
const panelPlay = document.getElementById('panel-play') as HTMLElement
const panelStandings = document.getElementById('panel-standings') as HTMLElement
const panelResults = document.getElementById('panel-results') as HTMLElement
const playInfoRow = document.getElementById('play-info-row') as HTMLElement
const dismissPlayInfoBtn = document.getElementById(
  'dismiss-play-info',
) as HTMLButtonElement
const playUpdatedEl = document.getElementById('play-updated') as HTMLSpanElement
const standingsUpdatedEl = document.getElementById(
  'standings-updated',
) as HTMLSpanElement
const resultsUpdatedEl = document.getElementById(
  'results-updated',
) as HTMLSpanElement
const matchCardsList = document.getElementById(
  'match-cards-list',
) as HTMLDivElement
const standingsRowsEl = document.getElementById(
  'standings-rows',
) as HTMLDivElement
const menuResTotalEl = document.getElementById(
  'menu-res-total',
) as HTMLSpanElement
const menuResBestEl = document.getElementById(
  'menu-res-best',
) as HTMLSpanElement
const resultsPlayerListEl = document.getElementById(
  'results-player-list',
) as HTMLDivElement

// Join Team screen elements
const joinBgCanvas = document.getElementById(
  'join-bg-canvas',
) as HTMLCanvasElement
const joinProgressFill = document.getElementById(
  'join-progress-fill',
) as HTMLDivElement
const joinTitleEl = document.getElementById('join-title') as HTMLHeadingElement
const joinTilesRow = document.getElementById('join-tiles-row') as HTMLDivElement
const joinBackBtn = document.getElementById(
  'join-back-btn',
) as HTMLButtonElement

// Play & Game Over elements
const pitchCanvas = document.getElementById('pitch-canvas') as HTMLCanvasElement
const playMuteBtn = document.getElementById(
  'play-mute-btn',
) as HTMLButtonElement
const playExitBtn = document.getElementById(
  'play-exit-btn',
) as HTMLButtonElement
const newBestPill = document.getElementById('new-best-pill') as HTMLDivElement
const hudPlusBadge = document.getElementById(
  'hud-plus-badge',
) as HTMLSpanElement
const hudLeftCrest = document.getElementById('hud-left-crest') as HTMLDivElement
const hudLeftTotal = document.getElementById(
  'hud-left-total',
) as HTMLSpanElement
const hudRightTotal = document.getElementById(
  'hud-right-total',
) as HTMLSpanElement
const hudRightCrest = document.getElementById(
  'hud-right-crest',
) as HTMLDivElement

const gameoverOverlay = document.getElementById(
  'gameover-overlay',
) as HTMLDivElement
const goTotalGoalsEl = document.getElementById(
  'go-total-goals',
) as HTMLSpanElement
const goBestGameEl = document.getElementById('go-best-game') as HTMLSpanElement
const goPlayAgainBtn = document.getElementById(
  'go-play-again-btn',
) as HTMLButtonElement
const goShareBtn = document.getElementById('go-share-btn') as HTMLButtonElement
const goViewStandingsBtn = document.getElementById(
  'go-view-standings-btn',
) as HTMLButtonElement
const goStatusMsgEl = document.getElementById(
  'go-status-msg',
) as HTMLParagraphElement

const audio = new SoundEffects()
let engine: PenaltyGameEngine | null = null

const initialStandings: TeamStanding[] = DEFAULT_TEAMS.map(t => ({
  ...t,
  goals: 0,
}))
let teams: TeamStanding[] = initialStandings
let players: LeaderboardEntry[] = []
let username: string | null = context.username ?? null
let selectedTeamId: string | null = null
let personalBest = 0
let userTotalGoals = 0
let updatedAtMs = Date.now()
let postTitle = 'Pawnalty'

const defaultTeamA: TeamStanding = {
  id: 'red',
  name: 'r/memes',
  color: '#f4402c',
  accent: '#ff9689',
  breed: 'hound',
  crestStyle: 'flame',
  goals: 0,
}
const defaultTeamB: TeamStanding = {
  id: 'teal',
  name: 'r/gaming',
  color: '#19b5a5',
  accent: '#7feae0',
  breed: 'bulldog',
  crestStyle: 'star',
  goals: 0,
}

let activeScreen: AppScreen = 'menu'
let activeMatchPair: MatchPair = {
  teamA: initialStandings[0] ?? defaultTeamA,
  teamB: initialStandings[1] ?? defaultTeamB,
}
let activeYourTeam: TeamStanding = initialStandings[0] ?? defaultTeamA
let activeRivalTeam: TeamStanding = initialStandings[1] ?? defaultTeamB
let liveGoalsRun = 0
let hasSharedRun = false

let menuRafId: number | null = null
let joinRafId: number | null = null
let joinSparkleAnchor: {x: number; y: number} | null = null
let joinTimerId: number | null = null

async function init(): Promise<void> {
  setupStaticIcons()

  engine = new PenaltyGameEngine(pitchCanvas, audio, {
    onGoalScored: streak => {
      liveGoalsRun = streak
      updateBottomHud(false)
      if (personalBest > 0 && streak > personalBest) {
        newBestPill.classList.remove('hidden')
      }
    },
    onShotStart: () => {},
    onRoundEnd: result => {
      void handleRoundEnd(result.streak)
    },
  })

  window.addEventListener('resize', () => {
    engine?.resize()
    resizeMenuHeaderCanvas()
    resizeJoinCanvas()
  })

  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      engine?.resize()
      resizeMenuHeaderCanvas()
      resizeJoinCanvas()
    })
    ro.observe(pitchCanvas)
    ro.observe(menuHeaderCanvas)
    ro.observe(joinBgCanvas)
  }

  // Menu navigation
  tabResultsBtn.addEventListener('click', () => setMenuTab('results'))
  tabPlayBtn.addEventListener('click', () => setMenuTab('play'))
  tabStandingsBtn.addEventListener('click', () => setMenuTab('standings'))

  dismissPlayInfoBtn.addEventListener('click', () => {
    playInfoRow.classList.add('hidden')
  })

  menuCloseBtn.addEventListener('click', ev => {
    try {
      if (getWebViewMode() === 'expanded') {
        exitExpandedMode(ev)
        return
      }
    } catch {
      // Fall through to inline banner return.
    }
    window.location.href = `splash.html${window.location.hash}`
  })

  joinBackBtn.addEventListener('click', () => {
    cancelPendingJoin()
    showScreen('menu')
    renderMenu()
  })

  playMuteBtn.addEventListener('click', () => {
    const nextMuted = !audio.isMuted()
    audio.setMuted(nextMuted)
    if (!nextMuted) audio.unlock()
    updatePlayMuteIcon()
  })

  playExitBtn.addEventListener('click', () => {
    engine?.stop()
    showScreen('menu')
    renderMenu()
  })

  goPlayAgainBtn.addEventListener('click', () => {
    audio.unlock()
    startPitchShootout()
  })

  goViewStandingsBtn.addEventListener('click', () => {
    engine?.stop()
    showScreen('menu')
    setMenuTab('standings')
    renderMenu()
  })

  goShareBtn.addEventListener('click', ev => {
    void handleShareClick(ev)
  })

  showScreen('menu')
  renderMenu()

  try {
    const data: GameInitRsp = await fetchInit()
    teams = data.teams
    players = data.players
    username = data.user.username ?? username
    selectedTeamId = data.user.selectedTeamId
    personalBest = data.user.best
    userTotalGoals = data.user.totalGoals
    updatedAtMs = data.updatedAtMs
    postTitle = data.postTitle || 'Pawnalty'

    const pairs = buildMatchPairs(teams)
    if (pairs[0]) {
      activeMatchPair =
        pairs.find(
          p => p.teamA.id === selectedTeamId || p.teamB.id === selectedTeamId,
        ) ?? pairs[0]
    }
    renderMenu()
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Unable to load match data')
  }
}

function setupStaticIcons(): void {
  menuCloseBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round"><title>Close</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
  playExitBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="3" stroke-linecap="round"><title>Exit</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
  goShareBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2a3fbf" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><title>Share score</title><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`
  updatePlayMuteIcon()
}

function updatePlayMuteIcon(): void {
  const muted = audio.isMuted()
  playMuteBtn.innerHTML = muted
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><title>Unmute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#1a2a6b"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><title>Mute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#1a2a6b"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
}

function showScreen(screen: AppScreen): void {
  activeScreen = screen
  screenMenu.classList.toggle('hidden', screen !== 'menu')
  screenJoin.classList.toggle('hidden', screen !== 'join')
  screenPlay.classList.toggle('hidden', screen !== 'play')

  if (screen === 'menu') {
    startMenuHeaderLoop()
    stopJoinLoop()
  } else if (screen === 'join') {
    stopMenuHeaderLoop()
    startJoinLoop()
  } else {
    stopMenuHeaderLoop()
    stopJoinLoop()
  }
}

function setMenuTab(tab: MenuTab): void {
  tabResultsBtn.classList.toggle('is-active', tab === 'results')
  tabPlayBtn.classList.toggle('is-active', tab === 'play')
  tabStandingsBtn.classList.toggle('is-active', tab === 'standings')

  panelResults.classList.toggle('hidden', tab !== 'results')
  panelPlay.classList.toggle('hidden', tab !== 'play')
  panelStandings.classList.toggle('hidden', tab !== 'standings')
}

function renderMenu(): void {
  const updatedStr = formatUpdatedTime(updatedAtMs)
  playUpdatedEl.textContent = updatedStr
  standingsUpdatedEl.textContent = updatedStr
  resultsUpdatedEl.textContent = updatedStr

  menuResTotalEl.textContent = formatFullGoals(userTotalGoals)
  menuResBestEl.textContent = `${personalBest}`

  renderMatchCards(matchCardsList, teams, pair => openJoinTeamScreen(pair))
  renderStandingsRows(standingsRowsEl, teams, selectedTeamId)
  renderPersonalLeaderboard(resultsPlayerListEl, players, teams, username)
}

function openJoinTeamScreen(pair: MatchPair): void {
  activeMatchPair = pair
  cancelPendingJoin()
  joinSparkleAnchor = null
  joinProgressFill.style.width = '0%'
  joinTitleEl.textContent = 'Join your subreddit'

  joinTilesRow.replaceChildren()
  for (const team of [pair.teamA, pair.teamB]) {
    const tile = document.createElement('button')
    tile.type = 'button'
    tile.className = `join-tile${team.id === selectedTeamId ? ' is-picked' : ''}`
    tile.append(createCrestElement(team, 88))

    const label = document.createElement('span')
    label.className = 'join-tile-name'
    label.textContent = team.name
    tile.append(label)

    tile.addEventListener('click', () => {
      void handleJoinTileClick(team, pair, tile)
    })
    joinTilesRow.append(tile)
  }

  showScreen('join')
  resizeJoinCanvas()
}

async function handleJoinTileClick(
  chosenTeam: TeamStanding,
  pair: MatchPair,
  tileEl: HTMLButtonElement,
): Promise<void> {
  if (joinTimerId !== null) return
  audio.unlock()
  audio.playBark()

  selectedTeamId = chosenTeam.id
  activeYourTeam = chosenTeam
  activeRivalTeam = chosenTeam.id === pair.teamA.id ? pair.teamB : pair.teamA

  for (const child of joinTilesRow.children) {
    child.classList.remove('is-picked')
  }
  tileEl.classList.add('is-picked')

  // Position yellow 4-point sparkles around the chosen tile!
  const canvasRect = joinBgCanvas.getBoundingClientRect()
  const tileRect = tileEl.getBoundingClientRect()
  joinSparkleAnchor = {
    x: tileRect.left - canvasRect.left + tileRect.width / 2,
    y: tileRect.top - canvasRect.top + tileRect.height / 2,
  }

  joinTitleEl.textContent = `Joining ${chosenTeam.name} fans…`
  joinProgressFill.style.width = '100%'

  const savePromise = fetchSelectTeam(chosenTeam.id)
    .then(rsp => {
      selectedTeamId = rsp.selectedTeamId
      teams = rsp.teams
      activeYourTeam = teams.find(t => t.id === chosenTeam.id) ?? chosenTeam
      activeRivalTeam =
        teams.find(t => t.id === activeRivalTeam.id) ?? activeRivalTeam
    })
    .catch(err => {
      if (err instanceof ApiError && err.status === 401) {
        return
      }
      showToast(err instanceof Error ? err.message : 'Saved locally')
    })

  await new Promise<void>(resolve => {
    joinTimerId = window.setTimeout(() => {
      joinTimerId = null
      resolve()
    }, 640)
  })

  await savePromise
  if (activeScreen === 'join') {
    startPitchShootout()
  }
}

function cancelPendingJoin(): void {
  if (joinTimerId !== null) {
    window.clearTimeout(joinTimerId)
    joinTimerId = null
  }
}

function startPitchShootout(): void {
  liveGoalsRun = 0
  hasSharedRun = false
  showScreen('play')
  gameoverOverlay.classList.add('hidden')
  newBestPill.classList.add('hidden')
  hudPlusBadge.classList.add('hidden')
  goStatusMsgEl.textContent = ''

  // Refresh team references from latest standings.
  activeYourTeam = teams.find(t => t.id === activeYourTeam.id) ?? activeYourTeam
  activeRivalTeam =
    teams.find(t => t.id === activeRivalTeam.id) ?? activeRivalTeam

  hudLeftCrest.replaceChildren(createCrestElement(activeYourTeam, 32))
  hudRightCrest.replaceChildren(createCrestElement(activeRivalTeam, 32))
  updateBottomHud(false)

  engine?.resize()
  engine?.startNewRun({
    yourTeam: activeYourTeam,
    rivalTeam: activeRivalTeam,
    previousBest: personalBest,
  })
}

function updateBottomHud(isGameOver: boolean): void {
  const yourTotal = activeYourTeam.goals + (isGameOver ? 0 : liveGoalsRun)
  const rivalTotal = activeRivalTeam.goals

  hudLeftTotal.textContent = isGameOver
    ? formatFullGoals(yourTotal)
    : formatShortGoals(yourTotal)
  hudRightTotal.textContent = isGameOver
    ? formatFullGoals(rivalTotal)
    : formatShortGoals(rivalTotal)
}

async function handleRoundEnd(streak: number): Promise<void> {
  liveGoalsRun = streak
  hasSharedRun = false

  if (streak > personalBest) {
    personalBest = streak
  }
  const optimisticTotal = userTotalGoals + streak

  goTotalGoalsEl.textContent = formatFullGoals(optimisticTotal)
  goBestGameEl.textContent = `${personalBest}`
  goShareBtn.disabled = streak <= 0
  goStatusMsgEl.textContent = streak > 0 ? 'Saving goals...' : ''

  if (streak > 0) {
    hudPlusBadge.textContent = `+${streak}`
    hudPlusBadge.classList.remove('hidden')
  } else {
    hudPlusBadge.classList.add('hidden')
  }

  // Optimistically include this run in Game Over HUD until server responds.
  activeYourTeam = {
    ...activeYourTeam,
    goals: activeYourTeam.goals + streak,
  }
  updateBottomHud(true)
  gameoverOverlay.classList.remove('hidden')

  try {
    if (streak > 0) {
      const rsp = await fetchSubmitScore(activeYourTeam.id, streak)
      personalBest = rsp.best
      userTotalGoals = rsp.userTotalGoals
      teams = rsp.teams
      players = rsp.players
      updatedAtMs = rsp.updatedAtMs

      activeYourTeam =
        teams.find(t => t.id === activeYourTeam.id) ?? activeYourTeam
      activeRivalTeam =
        teams.find(t => t.id === activeRivalTeam.id) ?? activeRivalTeam

      goTotalGoalsEl.textContent = formatFullGoals(userTotalGoals)
      goBestGameEl.textContent = `${personalBest}`
      updateBottomHud(true)
      goStatusMsgEl.textContent = rsp.isNewBest
        ? 'New personal best saved!'
        : ''
    } else {
      const rsp = await fetchLeaderboard()
      teams = rsp.teams
      players = rsp.players
      personalBest = rsp.user.best
      userTotalGoals = rsp.user.totalGoals
      updatedAtMs = rsp.updatedAtMs

      activeYourTeam =
        teams.find(t => t.id === activeYourTeam.id) ?? activeYourTeam
      activeRivalTeam =
        teams.find(t => t.id === activeRivalTeam.id) ?? activeRivalTeam

      goTotalGoalsEl.textContent = formatFullGoals(userTotalGoals)
      goBestGameEl.textContent = `${personalBest}`
      updateBottomHud(true)
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      goStatusMsgEl.textContent =
        'Sign in to Reddit to save goals to the leaderboard.'
    } else {
      goStatusMsgEl.textContent =
        err instanceof Error ? err.message : 'Unable to save score'
    }
  }
}

async function handleShareClick(ev: MouseEvent): Promise<void> {
  if (liveGoalsRun <= 0 || hasSharedRun) return
  goShareBtn.disabled = true
  goStatusMsgEl.textContent = 'Posting comment...'

  try {
    const allowed = await canRunAsUser(ev)
    if (!allowed) {
      goShareBtn.disabled = false
      goStatusMsgEl.textContent =
        'Allow comment permission to share your score.'
      return
    }

    const rsp = await fetchShareScore(activeYourTeam.id, liveGoalsRun)
    hasSharedRun = true
    goStatusMsgEl.textContent = `Posted: "${rsp.text}"`
    showToast({text: 'Score posted to comments!', appearance: 'success'})
  } catch (err) {
    goShareBtn.disabled = false
    const msg = err instanceof Error ? err.message : 'Failed to post comment'
    goStatusMsgEl.textContent = msg
    showToast(msg)
  }
}

// ---------------------------------------------------------------------------
// Game Menu Header Canvas (Crowd + Net + Tilted Cropped Ball + Peeking Keeper)
// ---------------------------------------------------------------------------
function resizeMenuHeaderCanvas(): void {
  const rect = menuHeaderCanvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  menuHeaderCanvas.width = Math.round(rect.width * dpr)
  menuHeaderCanvas.height = Math.round(rect.height * dpr)
}

function startMenuHeaderLoop(): void {
  if (menuRafId !== null) return
  resizeMenuHeaderCanvas()
  const render = (now: number) => {
    drawMenuHeader(now / 1000)
    menuRafId = requestAnimationFrame(render)
  }
  menuRafId = requestAnimationFrame(render)
}

function stopMenuHeaderLoop(): void {
  if (menuRafId !== null) {
    cancelAnimationFrame(menuRafId)
    menuRafId = null
  }
}

function drawMenuHeader(timeSec: number): void {
  const ctx = menuHeaderCanvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = menuHeaderCanvas.width / dpr
  const h = menuHeaderCanvas.height / dpr
  if (w <= 0 || h <= 0) return

  ctx.save()
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  // Blurred stadium crowd photo-style background + turf strip behind goal (Reference #1).
  ctx.fillStyle = '#c89b3c'
  ctx.fillRect(0, 0, w, h)

  ctx.save()
  ctx.filter = 'blur(7px)'
  const crowdDots = [
    {x: 0.1, y: 0.25, r: 24, c: '#fef3c7'},
    {x: 0.28, y: 0.22, r: 28, c: '#f59e0b'},
    {x: 0.48, y: 0.3, r: 26, c: '#fde68a'},
    {x: 0.68, y: 0.22, r: 28, c: '#fb923c'},
    {x: 0.88, y: 0.3, r: 24, c: '#fef3c7'},
  ]
  for (const d of crowdDots) {
    ctx.fillStyle = d.c
    ctx.globalAlpha = 0.65
    ctx.beginPath()
    ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  // Green turf strip across bottom of header.
  ctx.fillStyle = '#5ca915'
  ctx.fillRect(0, h * 0.68, w, h * 0.32)

  // Faint white goal frame & net behind header.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'
  ctx.lineWidth = 1.1
  ctx.beginPath()
  for (let x = w * 0.12; x <= w * 0.88; x += 14) {
    ctx.moveTo(x, h * 0.38)
    ctx.lineTo(x, h * 0.88)
  }
  for (let y = h * 0.42; y <= h * 0.84; y += 12) {
    ctx.moveTo(w * 0.12, y)
    ctx.lineTo(w * 0.88, y)
  }
  ctx.stroke()

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
  ctx.lineWidth = 4.5
  ctx.beginPath()
  ctx.moveTo(w * 0.12, h * 0.88)
  ctx.lineTo(w * 0.12, h * 0.38)
  ctx.lineTo(w * 0.88, h * 0.38)
  ctx.lineTo(w * 0.88, h * 0.88)
  ctx.stroke()

  // Large flat navy-and-white ball at top-left (tilted, partly cropped off top-left).
  drawFlatSoccerBall(ctx, 74, 8, 48, -0.35)

  // Game name ("Pawnalty") in crisp white rounded type centered.
  const titleText = postTitle.length > 18 ? 'Pawnalty' : postTitle
  const titleSize = titleText.length > 12 ? 25 : 30
  ctx.font = `700 ${titleSize}px "Fredoka", "Nunito", ui-rounded, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = 'rgba(26, 42, 107, 0.22)'
  ctx.fillText(titleText, w * 0.5, h * 0.36 + 2)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(titleText, w * 0.5, h * 0.36)

  // Current matchup's dog keeper peeking up dead-center from bottom edge (head only, angry glare).
  const featuredKeeper =
    activeMatchPair.teamB.id === selectedTeamId
      ? activeMatchPair.teamA
      : activeMatchPair.teamB
  drawKeeperHeadPeek(
    ctx,
    w * 0.5,
    h + 10,
    0.94,
    featuredKeeper.breed,
    featuredKeeper.color,
    timeSec,
  )

  ctx.restore()
}

// ---------------------------------------------------------------------------
// Join Your Team Background Canvas (Dark pitch + faint goal + sparkles)
// ---------------------------------------------------------------------------
function resizeJoinCanvas(): void {
  const rect = joinBgCanvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  joinBgCanvas.width = Math.round(rect.width * dpr)
  joinBgCanvas.height = Math.round(rect.height * dpr)
}

function startJoinLoop(): void {
  if (joinRafId !== null) return
  resizeJoinCanvas()
  const render = (now: number) => {
    drawJoinBackground(now / 1000)
    joinRafId = requestAnimationFrame(render)
  }
  joinRafId = requestAnimationFrame(render)
}

function stopJoinLoop(): void {
  if (joinRafId !== null) {
    cancelAnimationFrame(joinRafId)
    joinRafId = null
  }
}

function drawJoinBackground(timeSec: number): void {
  const ctx = joinBgCanvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = joinBgCanvas.width / dpr
  const h = joinBgCanvas.height / dpr
  if (w <= 0 || h <= 0) return

  if (engine) {
    engine.renderBlurredShootingBackdrop(joinBgCanvas, timeSec)
  } else {
    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#1b5723'
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }

  ctx.save()
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  // Yellow 4-point sparkle stars twinkling crisply over the blurred shooting pitch!
  if (joinSparkleAnchor) {
    const offsets = [
      {dx: -78, dy: -66, s: 12, p: 0},
      {dx: 80, dy: -60, s: 14, p: 1.1},
      {dx: -84, dy: 58, s: 11, p: 2.2},
      {dx: 78, dy: 64, s: 13, p: 3.1},
      {dx: 0, dy: -88, s: 10, p: 4.0},
    ]
    for (const o of offsets) {
      const pulse = 0.4 + 0.6 * Math.abs(Math.sin(timeSec * 8 + o.p))
      drawFourPointSparkle(
        ctx,
        joinSparkleAnchor.x + o.dx,
        joinSparkleAnchor.y + o.dy,
        o.s * pulse,
        '#ffc83d',
      )
    }
  }

  ctx.restore()
}

void init()

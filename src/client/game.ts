import {
  canRunAsUser,
  context,
  exitExpandedMode,
  getWebViewMode,
  showToast,
} from '@devvit/web/client'
import {
  buildTeamVisuals,
  formatFullGoals,
  formatLeagueGameOverLine,
  formatShareComment,
  formatShortGoals,
  type GameInitRsp,
  type LeaderboardEntry,
  type LeaderboardRsp,
  type LeagueSnapshot,
  normalizeSubredditInput,
  type PickedTeam,
  type PlayMode,
  type SubmitScoreRsp,
  sanitizeShareNote,
  type TeamLookupRsp,
  type TeamStanding,
  type TeamSuggestion,
} from '../shared/api.ts'
import {
  ApiError,
  fetchInit,
  fetchLeaderboard,
  fetchLookupTeam,
  fetchPickTeam,
  fetchShareScore,
  fetchStartRun,
  fetchSubmitScore,
  fetchSubscribeSubreddit,
  fetchTeamSuggestions,
} from './fetch.ts'
import {MUTE_STORAGE_KEY, SoundEffects} from './game/audio.ts'
import {createTeamBadgeElement, preloadTeamLogo} from './game/crests.ts'
import {drawFlatSoccerBall, drawKeeperHeadPeek} from './game/dogs.ts'
import {PenaltyGameEngine} from './game/engine.ts'
import {
  buildPrimaryMatchPair,
  invalidateRenderCache,
  type MatchPair,
  renderHallOfFame,
  renderLeagueMatchCard,
  renderLeagueTableView,
  renderPersonalLeaderboard,
  renderPlayButtonCard,
  renderPlaySkeleton,
  renderRowsSkeleton,
  renderSideLeagueFixture,
  renderStandingsRows,
} from './ui/leaderboard.ts'

type AppScreen = 'menu' | 'picker' | 'play'
type MenuTab = 'results' | 'play' | 'standings'
type LookupCandidate = Extract<TeamLookupRsp, {valid: true}>['team']

const appShellEl = document.querySelector('.app-shell') as HTMLElement
const stageFrameEl = document.querySelector('.stage-frame') as HTMLElement
const stadiumBgCanvas = document.getElementById(
  'stadium-bg-canvas',
) as HTMLCanvasElement
const screenMenu = document.getElementById('screen-menu') as HTMLElement
const screenPicker = document.getElementById('screen-picker') as HTMLElement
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
const menuErrorRow = document.getElementById('menu-error-row') as HTMLElement
const menuErrorText = document.getElementById(
  'menu-error-text',
) as HTMLSpanElement
const menuRetryBtn = document.getElementById(
  'menu-retry-btn',
) as HTMLButtonElement
const menuTeamBadge = document.getElementById(
  'menu-team-badge',
) as HTMLDivElement
const menuTeamLabel = document.getElementById(
  'menu-team-label',
) as HTMLSpanElement
const menuTeamName = document.getElementById(
  'menu-team-name',
) as HTMLSpanElement
const menuChangeTeamBtn = document.getElementById(
  'menu-change-team-btn',
) as HTMLButtonElement
const playInfoRow = document.getElementById('play-info-row') as HTMLElement
const dismissPlayInfoBtn = document.getElementById(
  'dismiss-play-info',
) as HTMLButtonElement
const matchCardsList = document.getElementById(
  'match-cards-list',
) as HTMLDivElement
const standingsViewOverallBtn = document.getElementById(
  'standings-view-overall-btn',
) as HTMLButtonElement
const standingsViewLeagueBtn = document.getElementById(
  'standings-view-league-btn',
) as HTMLButtonElement
const standingsViewHofBtn = document.getElementById(
  'standings-view-hof-btn',
) as HTMLButtonElement
const standingsOverallView = document.getElementById(
  'standings-overall-view',
) as HTMLDivElement
const leaguePanelView = document.getElementById(
  'league-panel-view',
) as HTMLDivElement
const hofPanelView = document.getElementById('hof-panel-view') as HTMLDivElement
const standingsRowsEl = document.getElementById(
  'standings-rows',
) as HTMLDivElement
const resultsModeTotalBtn = document.getElementById(
  'results-mode-total',
) as HTMLButtonElement
const resultsModeMaxBtn = document.getElementById(
  'results-mode-max',
) as HTMLButtonElement
const modeClassicBtn = document.getElementById(
  'mode-classic-btn',
) as HTMLButtonElement
const modeLeagueBtn = document.getElementById(
  'mode-league-btn',
) as HTMLButtonElement
const resultsListHeadingEl = document.getElementById(
  'results-list-heading',
) as HTMLHeadingElement
const menuResTotalEl = document.getElementById(
  'menu-res-total',
) as HTMLSpanElement
const menuResBestEl = document.getElementById(
  'menu-res-best',
) as HTMLSpanElement
const resultsTotalListEl = document.getElementById(
  'results-total-list',
) as HTMLDivElement
const resultsMaxListEl = document.getElementById(
  'results-max-list',
) as HTMLDivElement

// Desktop side panels (visible at >=900px only)
const sideStandingsListEl = document.getElementById(
  'side-standings-list',
) as HTMLDivElement
const sideLeagueFixtureEl = document.getElementById(
  'side-league-fixture',
) as HTMLDivElement
const sideDailyListEl = document.getElementById(
  'side-daily-list',
) as HTMLDivElement

// Team Picker screen elements
const pickerBgCanvas = document.getElementById(
  'picker-bg-canvas',
) as HTMLCanvasElement
const pickerBackBtn = document.getElementById(
  'picker-back-btn',
) as HTMLButtonElement
const pickerCooldownNote = document.getElementById(
  'picker-cooldown-note',
) as HTMLDivElement
const pickerInput = document.getElementById('picker-input') as HTMLInputElement
const pickerClearBtn = document.getElementById(
  'picker-clear-btn',
) as HTMLButtonElement
const pickerLookupBox = document.getElementById(
  'picker-lookup-box',
) as HTMLDivElement
const pickerPreviewRow = document.getElementById(
  'picker-preview-row',
) as HTMLDivElement
const pickerPreviewBadge = document.getElementById(
  'picker-preview-badge',
) as HTMLDivElement
const pickerPreviewName = document.getElementById(
  'picker-preview-name',
) as HTMLSpanElement
const pickerPreviewSub = document.getElementById(
  'picker-preview-sub',
) as HTMLSpanElement
const pickerConfirmBtn = document.getElementById(
  'picker-confirm-btn',
) as HTMLButtonElement
const pickerStatusRow = document.getElementById(
  'picker-status-row',
) as HTMLDivElement
const pickerStatusText = document.getElementById(
  'picker-status-text',
) as HTMLSpanElement
const pickerRetryBtn = document.getElementById(
  'picker-retry-btn',
) as HTMLButtonElement
const pickerSuggestionsTitle = document.getElementById(
  'picker-suggestions-title',
) as HTMLSpanElement
const pickerSuggestionsList = document.getElementById(
  'picker-suggestions-list',
) as HTMLDivElement

// Play & Game Over elements
const pitchCrowdCanvas = document.getElementById(
  'pitch-crowd-canvas',
) as HTMLCanvasElement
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
const goTeamBadge = document.getElementById('go-team-badge') as HTMLDivElement
const goTeamName = document.getElementById('go-team-name') as HTMLSpanElement
const goChangeTeamBtn = document.getElementById(
  'go-change-team-btn',
) as HTMLButtonElement
const goTotalGoalsEl = document.getElementById(
  'go-total-goals',
) as HTMLSpanElement
const goBestGameEl = document.getElementById('go-best-game') as HTMLSpanElement
const goLeagueLineEl = document.getElementById(
  'go-league-line',
) as HTMLParagraphElement
const goPlayAgainBtn = document.getElementById(
  'go-play-again-btn',
) as HTMLButtonElement
const goShareBtn = document.getElementById('go-share-btn') as HTMLButtonElement
const goViewStandingsBtn = document.getElementById(
  'go-view-standings-btn',
) as HTMLButtonElement
const goSubscribeBtn = document.getElementById(
  'go-subscribe-btn',
) as HTMLButtonElement
const goStatusMsgEl = document.getElementById(
  'go-status-msg',
) as HTMLParagraphElement
const goRetryScoreBtn = document.getElementById(
  'go-retry-score-btn',
) as HTMLButtonElement
const shareConfirmModal = document.getElementById(
  'share-confirm-modal',
) as HTMLElement
const shareModalCloseBtn = document.getElementById(
  'share-modal-close-btn',
) as HTMLButtonElement
const shareAccountLine = document.getElementById(
  'share-account-line',
) as HTMLParagraphElement
const shareNoteInput = document.getElementById(
  'share-note-input',
) as HTMLInputElement
const shareTargetPill = document.getElementById(
  'share-target-pill',
) as HTMLSpanElement
const sharePreviewText = document.getElementById(
  'share-preview-text',
) as HTMLParagraphElement
const shareModalError = document.getElementById(
  'share-modal-error',
) as HTMLParagraphElement
const shareCancelBtn = document.getElementById(
  'share-cancel-btn',
) as HTMLButtonElement
const shareConfirmBtn = document.getElementById(
  'share-confirm-btn',
) as HTMLButtonElement

const audio = new SoundEffects()
let engine: PenaltyGameEngine | null = null

const guestFallbackTeam: TeamStanding = {
  ...buildTeamVisuals('memes', 'r/memes', null),
  goals: 0,
}

let teams: TeamStanding[] = []
let players: LeaderboardEntry[] = []
let totalGoalsPlayers: LeaderboardEntry[] = []
let dailyPlayers: LeaderboardEntry[] = []
let username: string | null = context?.username ?? null
let pickedTeam: PickedTeam | null = null
let nextChangeAtMs: number | null = null
let personalBest = 0
let userTotalGoals = 0
let userRank: number | null = null
let userTotalGoalsRank: number | null = null
let userDailyBest = 0
let userDailyRank: number | null = null
let postTitle = 'Pawnalty'
let hostSubredditName: string | null = context?.subredditName ?? null
let hasSubscribedSubreddit = false
let isSubscribingSubreddit = false
let initLoaded = false
let tabRefreshSeq = 0
let leagueSnapshot: LeagueSnapshot | null = null
let leagueSnapshotAtMs = 0
let selectedPlayMode: PlayMode = 'classic'
let activeRunMode: PlayMode = 'classic'
let selectedStandingsView: 'overall' | 'league' | 'hof' = 'overall'
let leagueCountdownTimerId: number | null = null

let activeMatchPair: MatchPair = buildPrimaryMatchPair(guestFallbackTeam, [])
let activeYourTeam: TeamStanding = guestFallbackTeam
let activeRivalTeam: TeamStanding = activeMatchPair.teamB
let liveGoalsRun = 0
let hasSharedRun = false
let isSubmittingShare = false
let activeRunToken: string | null = null
let activeRunTokenPromise: Promise<string | null> | null = null
let activeRunSeq = 0
let isLoadingInit = false
let isSubmittingScore = false
let lastShootoutStartMs = 0
let pendingScoreRetry: {
  teamId: string
  streak: number
  runToken: string
} | null = null

let currentScreen: AppScreen = 'menu'
let menuRafId: number | null = null
let stadiumBgRafId: number | null = null
let pickerRenderedKey = ''
let resizeDebounceId: number | null = null
let pendingGoalHudId: number | null = null
let hiddenStartedMs = 0
let totalHiddenMs = 0
let lastMenuTotalText = ''
let lastMenuBestText = ''
let lastMenuTeamCardKey = ''
let lastHudLeftText = ''
let lastHudRightText = ''
let lastHudLeftCrestKey = ''
let lastHudRightCrestKey = ''
let lastGoTeamPillKey = ''

// Picker state
let pickerReturnScreen: 'menu' | 'play' = 'menu'
let pickerSuggestions: TeamSuggestion[] = []
let pickerDebounceId: number | null = null
let lookupAbortController: AbortController | null = null
let pendingCandidate: LookupCandidate | null = null
let lastLookupQuery = ''
let isSavingTeam = false
let lastSidePanelsVisible =
  typeof window !== 'undefined' ? window.innerWidth >= 900 : false
let stageResizeObserver: ResizeObserver | null = null

function areSidePanelsVisible(): boolean {
  return typeof window !== 'undefined' && window.innerWidth >= 900
}

function clearPendingGoalHud(): void {
  if (pendingGoalHudId !== null) {
    window.clearTimeout(pendingGoalHudId)
    pendingGoalHudId = null
  }
}

async function init(): Promise<void> {
  setupStaticIcons()

  engine = new PenaltyGameEngine(
    pitchCanvas,
    audio,
    {
      onGoalScored: streak => {
        liveGoalsRun = streak
        clearPendingGoalHud()
        pendingGoalHudId = window.setTimeout(() => {
          pendingGoalHudId = null
          if (currentScreen !== 'play') return
          updateBottomHud(false)
          if (personalBest > 0 && liveGoalsRun > personalBest) {
            newBestPill.classList.remove('hidden')
          }
        }, 0)
      },
      onShotStart: () => {},
      onRoundEnd: result => {
        void handleRoundEnd(result.streak)
      },
    },
    pitchCrowdCanvas,
  )

  const scheduleDebouncedResizes = () => {
    if (resizeDebounceId !== null) {
      window.clearTimeout(resizeDebounceId)
    }
    resizeDebounceId = window.setTimeout(() => {
      resizeDebounceId = null
      engine?.resize()
      resizeMenuHeaderCanvas()
      resizePickerCanvas()
      scheduleStadiumBackdropRender()
      const sideVisible = areSidePanelsVisible()
      if (sideVisible !== lastSidePanelsVisible) {
        lastSidePanelsVisible = sideVisible
        if (sideVisible) {
          renderSidePanels()
        }
      }
    }, 80)
  }

  window.addEventListener('resize', scheduleDebouncedResizes)

  if (typeof ResizeObserver === 'function') {
    stageResizeObserver = new ResizeObserver(scheduleDebouncedResizes)
    stageResizeObserver.observe(pitchCanvas)
    stageResizeObserver.observe(menuHeaderCanvas)
    stageResizeObserver.observe(pickerBgCanvas)
    stageResizeObserver.observe(appShellEl)
    stageResizeObserver.observe(stageFrameEl)
  }
  scheduleStadiumBackdropRender()

  // Menu navigation
  tabResultsBtn.addEventListener('click', () => setMenuTab('results'))
  tabPlayBtn.addEventListener('click', () => setMenuTab('play'))
  tabStandingsBtn.addEventListener('click', () => setMenuTab('standings'))
  resultsModeTotalBtn.addEventListener('click', () => setResultsMode('total'))
  resultsModeMaxBtn.addEventListener('click', () => setResultsMode('max'))
  modeClassicBtn.addEventListener('click', () => setPlayMode('classic'))
  modeLeagueBtn.addEventListener('click', () => setPlayMode('league'))
  standingsViewOverallBtn.addEventListener('click', () =>
    setStandingsView('overall'),
  )
  standingsViewLeagueBtn.addEventListener('click', () =>
    setStandingsView('league'),
  )
  standingsViewHofBtn.addEventListener('click', () => setStandingsView('hof'))

  dismissPlayInfoBtn.addEventListener('click', () => {
    playInfoRow.classList.add('hidden')
  })

  menuRetryBtn.addEventListener('click', () => {
    void loadInitialData()
  })

  menuChangeTeamBtn.addEventListener('click', () => {
    openTeamPicker({required: false, returnTo: 'menu'})
  })

  goChangeTeamBtn.addEventListener('click', () => {
    openTeamPicker({required: false, returnTo: 'play'})
  })

  menuCloseBtn.addEventListener('click', ev => {
    audio.stopOpeningScreen()
    audio.stopAmbientCrowd()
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

  // Team picker listeners
  pickerBackBtn.addEventListener('click', () => {
    cancelPendingLookup()
    showScreen(pickerReturnScreen)
    if (pickerReturnScreen === 'menu') {
      renderMenu()
    }
  })

  pickerInput.addEventListener('input', () => {
    handlePickerInputChanged()
  })

  pickerClearBtn.addEventListener('click', () => {
    pickerInput.value = ''
    pickerClearBtn.classList.add('hidden')
    pendingCandidate = null
    cancelPendingLookup()
    pickerLookupBox.classList.add('hidden')
    renderSuggestionsList()
    pickerInput.focus()
  })

  pickerRetryBtn.addEventListener('click', () => {
    const query = lastLookupQuery || pickerInput.value
    if (query.trim()) {
      void runSubredditLookup(query)
    }
  })

  pickerConfirmBtn.addEventListener('click', () => {
    void handleConfirmPickedTeam()
  })

  // Play & Game Over listeners
  playMuteBtn.addEventListener('click', () => {
    const nextMuted = !audio.isMuted()
    audio.setMuted(nextMuted)
    if (!nextMuted) audio.unlock()
    updatePlayMuteIcon()
  })

  playExitBtn.addEventListener('click', () => {
    clearPendingGoalHud()
    engine?.stop()
    showScreen('menu')
    renderMenu()
  })

  goPlayAgainBtn.addEventListener('click', () => {
    audio.unlock()
    startPitchShootout()
  })

  goViewStandingsBtn.addEventListener('click', () => {
    clearPendingGoalHud()
    engine?.stop()
    showScreen('menu')
    setMenuTab('standings')
    renderMenu()
  })

  goShareBtn.addEventListener('click', () => {
    openShareConfirmModal()
  })

  goRetryScoreBtn.addEventListener('click', () => {
    void retryPendingScoreSave()
  })

  goSubscribeBtn.addEventListener('click', ev => {
    void handleSubscribeClick(ev)
  })

  shareModalCloseBtn.addEventListener('click', closeShareConfirmModal)
  shareCancelBtn.addEventListener('click', closeShareConfirmModal)
  shareConfirmModal.addEventListener('click', ev => {
    if (ev.target === shareConfirmModal && !isSubmittingShare) {
      closeShareConfirmModal()
    }
  })
  shareNoteInput.addEventListener('input', refreshSharePreview)
  shareConfirmBtn.addEventListener('click', ev => {
    void handleShareConfirmClick(ev)
  })
  window.addEventListener('keydown', ev => {
    if (
      ev.key === 'Escape' &&
      !shareConfirmModal.classList.contains('hidden') &&
      !isSubmittingShare
    ) {
      closeShareConfirmModal()
    }
  })

  showScreen('menu')
  renderMenu()

  const startCrowdOnGesture = () => {
    window.removeEventListener('pointerdown', startCrowdOnGesture, true)
    window.removeEventListener('keydown', startCrowdOnGesture, true)
    audio.unlock()
  }
  window.addEventListener('pointerdown', startCrowdOnGesture, true)
  window.addEventListener('keydown', startCrowdOnGesture, true)

  if (audio.consumePendingOpeningFlag() && !audio.isMuted()) {
    audio.unlock()
    void audio.playOpeningScreen(true, true)
  } else {
    audio.enableConstantCrowd()
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (hiddenStartedMs === 0) hiddenStartedMs = performance.now()
      audio.stopOpeningScreen()
      audio.stopAmbientCrowd()
      engine?.setPaused(true)
      stopMenuHeaderLoop()
      stopLeagueCountdownTimer()
      return
    }
    if (hiddenStartedMs > 0) {
      totalHiddenMs += performance.now() - hiddenStartedMs
      hiddenStartedMs = 0
    }
    audio.syncMutedFromStorage()
    updatePlayMuteIcon()
    if (!audio.isMuted()) {
      audio.unlock()
    }
    engine?.setPaused(false)
    if (currentScreen === 'menu') {
      startMenuHeaderLoop()
      startLeagueCountdownTimer()
    }
  })

  window.addEventListener('storage', ev => {
    if (ev.key !== MUTE_STORAGE_KEY) return
    audio.syncMutedFromStorage()
    updatePlayMuteIcon()
  })

  window.addEventListener('beforeunload', () => {
    stopMenuHeaderLoop()
    stopLeagueCountdownTimer()
    engine?.stop()
    audio.stopOpeningScreen()
    audio.stopAmbientCrowd()
    clearPendingGoalHud()
    if (stadiumBgRafId !== null) {
      cancelAnimationFrame(stadiumBgRafId)
      stadiumBgRafId = null
    }
    if (resizeDebounceId !== null) {
      window.clearTimeout(resizeDebounceId)
      resizeDebounceId = null
    }
    if (pickerDebounceId !== null) {
      window.clearTimeout(pickerDebounceId)
      pickerDebounceId = null
    }
    lookupAbortController?.abort()
    lookupAbortController = null
    stageResizeObserver?.disconnect()
    stageResizeObserver = null
  })

  await loadInitialData()
}

async function loadInitialData(): Promise<void> {
  if (isLoadingInit) return
  isLoadingInit = true
  menuRetryBtn.disabled = true
  menuErrorRow.classList.add('hidden')
  try {
    const data: GameInitRsp = await fetchInit()
    initLoaded = true
    teams = data.teams
    players = data.players
    totalGoalsPlayers = data.totalGoalsPlayers
    dailyPlayers = data.dailyPlayers
    username = data.user.username ?? username
    pickedTeam = data.user.pickedTeam
    preloadTeamLogo(pickedTeam?.iconUrl)
    nextChangeAtMs = data.user.nextChangeAtMs
    personalBest = data.user.best
    userTotalGoals = data.user.totalGoals
    userRank = data.user.rank
    userTotalGoalsRank = data.user.totalGoalsRank
    userDailyBest = data.user.dailyBest
    userDailyRank = data.user.dailyRank
    postTitle = data.postTitle || 'Pawnalty'
    hostSubredditName = data.subredditName ?? hostSubredditName
    hasSubscribedSubreddit = Boolean(data.subscribedSubreddit)
    syncLeagueSnapshot(data.league)

    syncActiveMatchPair()
    renderMenu()

    // Logged-in user with no saved team must pick one before play starts.
    if (username !== null && pickedTeam === null) {
      openTeamPicker({required: true, returnTo: 'menu'})
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to load match data'
    menuErrorText.textContent = msg
    menuErrorRow.classList.remove('hidden')
    if (!initLoaded) {
      renderSidePanelsError()
    }
    showToast(msg)
  } finally {
    isLoadingInit = false
    menuRetryBtn.disabled = false
  }
}

function getYourTeamStanding(): TeamStanding {
  if (pickedTeam) {
    const fromStandings = teams.find(t => t.id === pickedTeam?.slug)
    if (fromStandings) return fromStandings
    return {
      ...buildTeamVisuals(pickedTeam.slug, pickedTeam.name, pickedTeam.iconUrl),
      goals: 0,
    }
  }
  return teams.find(t => t.id === 'memes') ?? guestFallbackTeam
}

function getLeagueElapsedSec(): number {
  if (!leagueSnapshot || leagueSnapshotAtMs <= 0) return 0
  return Math.max(0, Math.floor((Date.now() - leagueSnapshotAtMs) / 1000))
}

function syncLeagueSnapshot(next: LeagueSnapshot | undefined): void {
  if (!next) return
  leagueSnapshot = next
  leagueSnapshotAtMs = Date.now()
}

function stopLeagueCountdownTimer(): void {
  if (leagueCountdownTimerId !== null) {
    window.clearInterval(leagueCountdownTimerId)
    leagueCountdownTimerId = null
  }
}

function startLeagueCountdownTimer(): void {
  if (leagueCountdownTimerId !== null) return
  leagueCountdownTimerId = window.setInterval(() => {
    if (currentScreen !== 'menu' || document.hidden || !initLoaded) return
    renderPlayModeCard()
    renderSidePanels()
  }, 60_000)
}

function setPlayMode(mode: PlayMode): void {
  selectedPlayMode = mode
  const isClassic = mode === 'classic'
  modeClassicBtn.classList.toggle('is-active', isClassic)
  modeLeagueBtn.classList.toggle('is-active', !isClassic)
  modeClassicBtn.setAttribute('aria-pressed', `${isClassic}`)
  modeLeagueBtn.setAttribute('aria-pressed', `${!isClassic}`)
  renderMenu()
}

function setStandingsView(view: 'overall' | 'league' | 'hof'): void {
  selectedStandingsView = view
  const isOverall = view === 'overall'
  const isLeague = view === 'league'
  const isHof = view === 'hof'
  standingsViewOverallBtn.classList.toggle('is-active', isOverall)
  standingsViewLeagueBtn.classList.toggle('is-active', isLeague)
  standingsViewHofBtn.classList.toggle('is-active', isHof)
  standingsViewOverallBtn.setAttribute('aria-pressed', `${isOverall}`)
  standingsViewLeagueBtn.setAttribute('aria-pressed', `${isLeague}`)
  standingsViewHofBtn.setAttribute('aria-pressed', `${isHof}`)
  standingsOverallView.classList.toggle('hidden', !isOverall)
  leaguePanelView.classList.toggle('hidden', !isLeague)
  hofPanelView.classList.toggle('hidden', !isHof)
  renderMenu()
}

function renderPlayModeCard(): void {
  const yourTeam = getYourTeamStanding()
  if (selectedPlayMode === 'league') {
    renderLeagueMatchCard(
      matchCardsList,
      leagueSnapshot,
      yourTeam,
      username !== null,
      getLeagueElapsedSec(),
      handleMenuPlayClick,
    )
    return
  }
  renderPlayButtonCard(
    matchCardsList,
    yourTeam,
    username !== null,
    handleMenuPlayClick,
  )
}

function syncActiveMatchPair(): void {
  const yourTeam = getYourTeamStanding()
  activeMatchPair = buildPrimaryMatchPair(yourTeam, teams)
  const useLeaguePair =
    currentScreen === 'play' &&
    activeRunMode === 'league' &&
    leagueSnapshot?.fixture !== null &&
    leagueSnapshot?.fixture !== undefined
  if (useLeaguePair && leagueSnapshot?.fixture) {
    const fix = leagueSnapshot.fixture
    activeYourTeam = {...fix.yourTeam, goals: fix.yourGoals}
    activeRivalTeam = fix.opponentTeam
      ? {...fix.opponentTeam, goals: fix.opponentGoals}
      : {...activeMatchPair.teamB, name: 'Ghost', goals: fix.opponentGoals}
    return
  }
  activeYourTeam = activeMatchPair.teamA
  activeRivalTeam = activeMatchPair.teamB
}

function setupStaticIcons(): void {
  menuCloseBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round"><title>Close</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
  playExitBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="3" stroke-linecap="round"><title>Exit</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
  goShareBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2a3fbf" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><title>Share score</title><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`
  updatePlayMuteIcon()
}

function updatePlayMuteIcon(): void {
  const muted = audio.isMuted()
  playMuteBtn.setAttribute('aria-pressed', String(muted))
  playMuteBtn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound')
  playMuteBtn.innerHTML = muted
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><title>Unmute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#1a2a6b"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><title>Mute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="#1a2a6b"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
}

function showScreen(screen: AppScreen): void {
  currentScreen = screen
  screenMenu.classList.toggle('hidden', screen !== 'menu')
  screenPicker.classList.toggle('hidden', screen !== 'picker')
  screenPlay.classList.toggle('hidden', screen !== 'play')

  if (screen === 'menu') {
    startMenuHeaderLoop()
    startLeagueCountdownTimer()
  } else if (screen === 'picker') {
    stopMenuHeaderLoop()
    stopLeagueCountdownTimer()
    renderStaticPickerBackdrop()
  } else {
    stopMenuHeaderLoop()
    stopLeagueCountdownTimer()
  }
}

function setResultsMode(mode: 'total' | 'max'): void {
  const isTotal = mode === 'total'
  resultsModeTotalBtn.classList.toggle('is-active', isTotal)
  resultsModeMaxBtn.classList.toggle('is-active', !isTotal)
  resultsModeTotalBtn.setAttribute('aria-pressed', `${isTotal}`)
  resultsModeMaxBtn.setAttribute('aria-pressed', `${!isTotal}`)
  resultsListHeadingEl.textContent = isTotal ? 'Total goals' : 'Maximum goals'
  resultsTotalListEl.classList.toggle('hidden', !isTotal)
  resultsMaxListEl.classList.toggle('hidden', isTotal)
}

function setMenuTab(tab: MenuTab): void {
  tabResultsBtn.classList.toggle('is-active', tab === 'results')
  tabPlayBtn.classList.toggle('is-active', tab === 'play')
  tabStandingsBtn.classList.toggle('is-active', tab === 'standings')

  panelResults.classList.toggle('hidden', tab !== 'results')
  panelPlay.classList.toggle('hidden', tab !== 'play')
  panelStandings.classList.toggle('hidden', tab !== 'standings')

  if (initLoaded) {
    void refreshLeaderboardInBackground()
  }
}

async function refreshLeaderboardInBackground(): Promise<void> {
  const seq = ++tabRefreshSeq
  try {
    const rsp = await fetchLeaderboard()
    if (seq !== tabRefreshSeq) return
    teams = rsp.teams
    players = rsp.players
    totalGoalsPlayers = rsp.totalGoalsPlayers
    dailyPlayers = rsp.dailyPlayers
    username = rsp.user.username ?? username
    pickedTeam = rsp.user.pickedTeam
    preloadTeamLogo(pickedTeam?.iconUrl)
    nextChangeAtMs = rsp.user.nextChangeAtMs
    personalBest = rsp.user.best
    userTotalGoals = rsp.user.totalGoals
    userRank = rsp.user.rank
    userTotalGoalsRank = rsp.user.totalGoalsRank
    userDailyBest = rsp.user.dailyBest
    userDailyRank = rsp.user.dailyRank
    syncLeagueSnapshot(rsp.league)

    syncActiveMatchPair()
    renderMenu()
  } catch {
    // Keep displaying the previous data silently if a background refresh fails.
  }
}

function handleMenuPlayClick(): void {
  audio.unlock()
  startPitchShootout()
}

function renderMenu(): void {
  if (!initLoaded) {
    if (lastMenuTotalText !== '-') {
      lastMenuTotalText = '-'
      menuResTotalEl.textContent = '-'
    }
    if (lastMenuBestText !== '-') {
      lastMenuBestText = '-'
      menuResBestEl.textContent = '-'
    }
    renderMenuTeamCard()
    renderPlaySkeleton(matchCardsList)
    renderRowsSkeleton(standingsRowsEl, 4)
    renderRowsSkeleton(resultsTotalListEl, 4)
    renderRowsSkeleton(resultsMaxListEl, 4)
    renderSidePanels()
    return
  }

  const totalText = formatFullGoals(userTotalGoals)
  if (lastMenuTotalText !== totalText) {
    lastMenuTotalText = totalText
    menuResTotalEl.textContent = totalText
  }
  const bestText = `${personalBest}`
  if (lastMenuBestText !== bestText) {
    lastMenuBestText = bestText
    menuResBestEl.textContent = bestText
  }

  syncActiveMatchPair()
  renderMenuTeamCard()
  renderPlayModeCard()
  renderStandingsRows(standingsRowsEl, teams, pickedTeam?.slug ?? null)
  if (selectedStandingsView === 'league') {
    renderLeagueTableView(
      leaguePanelView,
      leagueSnapshot,
      pickedTeam?.slug ?? null,
    )
  } else if (selectedStandingsView === 'hof') {
    renderHallOfFame(hofPanelView, leagueSnapshot, pickedTeam?.slug ?? null)
  }
  renderPersonalLeaderboard(resultsTotalListEl, totalGoalsPlayers, teams, {
    currentUsername: username,
    currentUserRank: userTotalGoalsRank,
    currentUserBest: userTotalGoals,
    currentUserTeamId: pickedTeam?.slug ?? null,
    emptyMessage: 'No goals scored yet — tap Play to kick off!',
  })
  renderPersonalLeaderboard(resultsMaxListEl, players, teams, {
    currentUsername: username,
    currentUserRank: userRank,
    currentUserBest: personalBest,
    currentUserTeamId: pickedTeam?.slug ?? null,
    emptyMessage: 'No streaks posted yet — tap Play to kick off!',
  })
  renderSidePanels()
}

function renderSidePanels(): void {
  if (!areSidePanelsVisible()) return
  if (!initLoaded) {
    renderRowsSkeleton(sideStandingsListEl, 5)
    renderSideLeagueFixture(sideLeagueFixtureEl, false, null, 0)
    renderRowsSkeleton(sideDailyListEl, 5)
    return
  }

  renderStandingsRows(
    sideStandingsListEl,
    teams,
    pickedTeam?.slug ?? null,
    'No teams on the board yet — pick a subreddit!',
  )
  renderSideLeagueFixture(
    sideLeagueFixtureEl,
    true,
    leagueSnapshot,
    getLeagueElapsedSec(),
  )
  renderPersonalLeaderboard(sideDailyListEl, dailyPlayers, teams, {
    currentUsername: username,
    currentUserRank: userDailyRank,
    currentUserBest: userDailyBest,
    currentUserTeamId: pickedTeam?.slug ?? null,
    emptyMessage: 'No runs recorded today yet — kick off!',
  })
}

function renderSidePanelsError(): void {
  if (!areSidePanelsVisible()) return
  for (const el of [sideStandingsListEl, sideDailyListEl]) {
    invalidateRenderCache(el)
    el.replaceChildren()
    const msg = document.createElement('p')
    msg.className = 'side-panel-state'
    msg.textContent = 'Unable to load scoreboard.'
    el.append(msg)
  }
}

function renderMenuTeamCard(): void {
  const key = !initLoaded
    ? 'loading'
    : username === null
      ? 'guest'
      : pickedTeam
        ? `picked|${pickedTeam.slug}|${pickedTeam.name}|${pickedTeam.color}|${pickedTeam.accent}|${pickedTeam.crestStyle}|${pickedTeam.iconUrl ?? ''}`
        : 'none'
  if (lastMenuTeamCardKey === key) return
  lastMenuTeamCardKey = key

  if (!initLoaded) {
    const badgeSkel = document.createElement('div')
    badgeSkel.className = 'skeleton-badge skeleton-shimmer'
    menuTeamBadge.replaceChildren(badgeSkel)

    const labelSkel = document.createElement('div')
    labelSkel.className = 'skeleton-line is-short skeleton-shimmer'
    menuTeamLabel.replaceChildren(labelSkel)

    const nameSkel = document.createElement('div')
    nameSkel.className = 'skeleton-line is-med skeleton-shimmer'
    menuTeamName.replaceChildren(nameSkel)

    menuChangeTeamBtn.classList.add('hidden')
    return
  }

  if (username === null) {
    menuTeamBadge.replaceChildren(createTeamBadgeElement(guestFallbackTeam, 30))
    menuTeamLabel.textContent = 'Guest mode'
    menuTeamName.textContent = 'Log in to play for your team'
    menuChangeTeamBtn.classList.add('hidden')
    return
  }

  if (pickedTeam) {
    menuTeamBadge.replaceChildren(createTeamBadgeElement(pickedTeam, 30))
    menuTeamLabel.textContent = 'Playing for'
    menuTeamName.textContent = pickedTeam.name
    menuChangeTeamBtn.classList.remove('hidden')
    return
  }

  menuTeamBadge.replaceChildren(createTeamBadgeElement(guestFallbackTeam, 30))
  menuTeamLabel.textContent = 'No team selected'
  menuTeamName.textContent = 'Pick your subreddit'
  menuChangeTeamBtn.classList.remove('hidden')
}

// ---------------------------------------------------------------------------
// Team Picker Flow
// ---------------------------------------------------------------------------
function isOnChangeCooldown(): boolean {
  return (
    pickedTeam !== null &&
    nextChangeAtMs !== null &&
    Date.now() < nextChangeAtMs
  )
}

function formatNextChangeText(targetMs: number): string {
  const remainingMs = Math.max(0, targetMs - Date.now())
  const totalMins = Math.ceil(remainingMs / 60_000)
  const hours = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  const dateStr = new Date(targetMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
  const waitStr = hours > 0 ? `${hours}h ${mins}m` : `${Math.max(1, mins)}m`
  return `Team changes are limited to once per 24h. Next change in ${waitStr} (around ${dateStr}).`
}

function openTeamPicker(opts: {
  required: boolean
  returnTo: 'menu' | 'play'
}): void {
  pickerReturnScreen = opts.returnTo
  cancelPendingLookup()
  pendingCandidate = null
  isSavingTeam = false

  pickerBackBtn.classList.toggle('hidden', opts.required)

  if (pickedTeam && isOnChangeCooldown() && nextChangeAtMs !== null) {
    pickerCooldownNote.textContent = formatNextChangeText(nextChangeAtMs)
    pickerCooldownNote.classList.remove('hidden')
  } else {
    pickerCooldownNote.classList.add('hidden')
  }

  if (pickedTeam) {
    pickerInput.value = pickedTeam.name
    pickerClearBtn.classList.remove('hidden')
    showLookupPreview({
      slug: pickedTeam.slug,
      name: pickedTeam.name,
      iconUrl: pickedTeam.iconUrl,
      color: pickedTeam.color,
      accent: pickedTeam.accent,
      crestStyle: pickedTeam.crestStyle,
    })
  } else {
    pickerInput.value = ''
    pickerClearBtn.classList.add('hidden')
    pickerLookupBox.classList.add('hidden')
  }

  showScreen('picker')
  resizePickerCanvas()
  void loadPickerSuggestions()
}

async function loadPickerSuggestions(): Promise<void> {
  pickerSuggestionsList.replaceChildren()
  const loading = document.createElement('div')
  loading.className = 'picker-empty'
  loading.textContent = 'Loading teams...'
  pickerSuggestionsList.append(loading)

  try {
    const rsp = await fetchTeamSuggestions()
    pickerSuggestions = rsp.suggestions
    renderSuggestionsList()
  } catch {
    pickerSuggestionsList.replaceChildren()
    const errRow = document.createElement('div')
    errRow.className = 'picker-empty'
    errRow.textContent = 'Could not load suggested teams.'
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'retry-pill-btn'
    retry.style.marginTop = '6px'
    retry.textContent = 'Retry'
    retry.addEventListener('click', () => {
      void loadPickerSuggestions()
    })
    errRow.append(document.createElement('br'), retry)
    pickerSuggestionsList.append(errRow)
  }
}

function renderSuggestionsList(): void {
  const rawFilter = pickerInput.value
    .trim()
    .replace(/^\/+/, '')
    .replace(/^r\//i, '')
    .toLowerCase()

  const filtered = pickerSuggestions.filter(item => {
    if (!rawFilter) return true
    return (
      item.slug.includes(rawFilter) ||
      item.name.toLowerCase().includes(rawFilter)
    )
  })

  pickerSuggestionsTitle.textContent = rawFilter
    ? 'Matching subreddits'
    : 'Popular & suggested teams'

  pickerSuggestionsList.replaceChildren()

  if (filtered.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'picker-empty'
    empty.textContent = rawFilter
      ? 'No matching suggestions — press check above to look up any subreddit.'
      : 'Type any subreddit name above to get started.'
    pickerSuggestionsList.append(empty)
    return
  }

  for (const item of filtered) {
    const btn = document.createElement('button')
    btn.type = 'button'
    const isCurrent = pickedTeam?.slug === item.slug
    btn.className = `picker-suggestion-btn${isCurrent ? ' is-current' : ''}`

    const badge = createTeamBadgeElement(item, 28)

    const nameEl = document.createElement('span')
    nameEl.className = 'picker-suggestion-name'
    nameEl.textContent = item.name

    const metaEl = document.createElement('span')
    metaEl.className = 'picker-suggestion-meta'
    if (isCurrent) {
      metaEl.textContent = 'Current'
    } else if (item.members > 0) {
      metaEl.textContent = `${item.members} ${item.members === 1 ? 'fan' : 'fans'}`
    } else {
      metaEl.textContent = 'Popular'
    }

    btn.append(badge, nameEl, metaEl)
    btn.addEventListener('click', () => {
      pickerInput.value = item.name
      pickerClearBtn.classList.remove('hidden')
      renderSuggestionsList()
      cancelPendingLookup()
      void runSubredditLookup(item.name)
    })

    pickerSuggestionsList.append(btn)
  }
}

function handlePickerInputChanged(): void {
  const raw = pickerInput.value
  pickerClearBtn.classList.toggle('hidden', raw.length === 0)
  renderSuggestionsList()
  cancelPendingLookup()

  const trimmed = raw.trim()
  if (!trimmed) {
    pendingCandidate = null
    pickerLookupBox.classList.add('hidden')
    return
  }

  pickerDebounceId = window.setTimeout(() => {
    pickerDebounceId = null
    void runSubredditLookup(trimmed)
  }, 400)
}

function cancelPendingLookup(): void {
  if (pickerDebounceId !== null) {
    window.clearTimeout(pickerDebounceId)
    pickerDebounceId = null
  }
  if (lookupAbortController) {
    lookupAbortController.abort()
    lookupAbortController = null
  }
}

async function runSubredditLookup(rawName: string): Promise<void> {
  lastLookupQuery = rawName
  const normalized = normalizeSubredditInput(rawName)
  if (!normalized) {
    pendingCandidate = null
    showLookupStatus("Can't use that one", true, false)
    return
  }

  if (lookupAbortController) {
    lookupAbortController.abort()
  }
  const controller = new AbortController()
  lookupAbortController = controller

  pendingCandidate = null
  showLookupStatus(`Checking r/${normalized}…`, false, false)

  try {
    const rsp = await fetchLookupTeam(rawName, controller.signal)
    if (controller.signal.aborted) return

    if (!rsp.valid) {
      pendingCandidate = null
      showLookupStatus(rsp.reason || "Can't use that one", true, false)
      return
    }

    showLookupPreview(rsp.team)
  } catch (err) {
    if (controller.signal.aborted) return
    pendingCandidate = null
    const msg =
      err instanceof Error ? err.message : 'Lookup failed. Please try again.'
    showLookupStatus(msg, true, true)
  }
}

function showLookupStatus(
  text: string,
  isError: boolean,
  showRetry: boolean,
): void {
  pickerLookupBox.classList.remove('hidden')
  pickerPreviewRow.classList.add('hidden')
  pickerStatusRow.classList.remove('hidden')
  pickerStatusText.textContent = text
  pickerStatusText.classList.toggle('is-error', isError)
  pickerRetryBtn.classList.toggle('hidden', !showRetry)
}

function showLookupPreview(team: LookupCandidate): void {
  pendingCandidate = team
  pickerLookupBox.classList.remove('hidden')
  pickerStatusRow.classList.add('hidden')
  pickerPreviewRow.classList.remove('hidden')

  pickerPreviewBadge.replaceChildren(createTeamBadgeElement(team, 36))
  pickerPreviewName.textContent = team.name

  const isSame = pickedTeam !== null && pickedTeam.slug === team.slug
  const onCooldown = !isSame && isOnChangeCooldown()

  if (isSame) {
    pickerPreviewSub.textContent = 'Your current team'
    pickerConfirmBtn.textContent = 'Current'
    pickerConfirmBtn.disabled = true
  } else if (onCooldown) {
    pickerPreviewSub.textContent = 'Wait 24h to switch'
    pickerConfirmBtn.textContent = 'Locked'
    pickerConfirmBtn.disabled = true
  } else {
    pickerPreviewSub.textContent = 'Ready to play'
    pickerConfirmBtn.textContent = 'Confirm'
    pickerConfirmBtn.disabled = false
  }
}

async function handleConfirmPickedTeam(): Promise<void> {
  if (!pendingCandidate || isSavingTeam) return
  if (pickedTeam && pickedTeam.slug === pendingCandidate.slug) return
  if (isOnChangeCooldown()) return

  isSavingTeam = true
  pickerConfirmBtn.disabled = true
  pickerConfirmBtn.textContent = 'Saving...'

  try {
    const rsp = await fetchPickTeam(pendingCandidate.slug)
    pickedTeam = rsp.pickedTeam
    preloadTeamLogo(pickedTeam.iconUrl)
    nextChangeAtMs = rsp.nextChangeAtMs
    teams = rsp.teams
    syncLeagueSnapshot(rsp.league)
    syncActiveMatchPair()
    renderSidePanels()

    showToast({
      text: `Playing for ${rsp.pickedTeam.name}!`,
      appearance: 'success',
    })

    if (pickerReturnScreen === 'play') {
      updateGameOverTeamPill()
      showScreen('play')
    } else {
      showScreen('menu')
      renderMenu()
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) {
      if (err.nextChangeAtMs !== undefined) {
        nextChangeAtMs = err.nextChangeAtMs
        pickerCooldownNote.textContent = formatNextChangeText(
          err.nextChangeAtMs,
        )
        pickerCooldownNote.classList.remove('hidden')
      }
      showLookupStatus(err.message, true, false)
    } else {
      const msg =
        err instanceof Error ? err.message : 'Unable to save team right now'
      showLookupStatus(msg, true, true)
    }
  } finally {
    isSavingTeam = false
    if (pendingCandidate) {
      pickerConfirmBtn.textContent = 'Confirm'
      pickerConfirmBtn.disabled =
        (pickedTeam !== null && pickedTeam.slug === pendingCandidate.slug) ||
        isOnChangeCooldown()
    }
  }
}

// ---------------------------------------------------------------------------
// Play & Game Over
// ---------------------------------------------------------------------------
function requestRunTokenWithRetry(runSeq: number): Promise<string | null> {
  return fetchStartRun()
    .then(rsp => {
      if (runSeq === activeRunSeq) {
        activeRunToken = rsp.runToken
      }
      return rsp.runToken
    })
    .catch(() => {
      if (runSeq !== activeRunSeq) return null
      return new Promise<string | null>(resolve => {
        window.setTimeout(() => {
          if (runSeq !== activeRunSeq) {
            resolve(null)
            return
          }
          void fetchStartRun()
            .then(rsp => {
              if (runSeq === activeRunSeq) {
                activeRunToken = rsp.runToken
              }
              resolve(rsp.runToken)
            })
            .catch(() => resolve(null))
        }, 350)
      })
    })
}

function startPitchShootout(): void {
  if (username !== null && pickedTeam === null) {
    openTeamPicker({required: true, returnTo: 'menu'})
    return
  }

  const nowMs = performance.now()
  if (nowMs - lastShootoutStartMs < 280) return
  if (
    currentScreen === 'play' &&
    gameoverOverlay.classList.contains('hidden')
  ) {
    return
  }
  lastShootoutStartMs = nowMs

  clearPendingGoalHud()
  closeShareConfirmModal()
  audio.stopOpeningScreen()
  audio.enableConstantCrowd()
  audio.unlock()
  liveGoalsRun = 0
  hasSharedRun = false
  pendingScoreRetry = null
  isSubmittingScore = false
  goRetryScoreBtn.classList.add('hidden')
  goRetryScoreBtn.disabled = false
  goLeagueLineEl.textContent = ''
  goLeagueLineEl.classList.add('hidden')
  activeRunSeq += 1
  const runSeq = activeRunSeq
  activeRunToken = null
  activeRunTokenPromise =
    username !== null ? requestRunTokenWithRetry(runSeq) : null
  activeRunMode = selectedPlayMode
  showScreen('play')
  gameoverOverlay.classList.add('hidden')
  newBestPill.classList.add('hidden')
  hudPlusBadge.classList.add('hidden')
  goStatusMsgEl.textContent = ''

  syncActiveMatchPair()
  const yourCrestKey = `${activeYourTeam.id}|${activeYourTeam.name}|${activeYourTeam.color}|${activeYourTeam.accent}|${activeYourTeam.crestStyle}|${activeYourTeam.iconUrl ?? ''}`
  if (lastHudLeftCrestKey !== yourCrestKey) {
    lastHudLeftCrestKey = yourCrestKey
    hudLeftCrest.replaceChildren(createTeamBadgeElement(activeYourTeam, 32))
  }
  const rivalCrestKey = `${activeRivalTeam.id}|${activeRivalTeam.name}|${activeRivalTeam.color}|${activeRivalTeam.accent}|${activeRivalTeam.crestStyle}|${activeRivalTeam.iconUrl ?? ''}`
  if (lastHudRightCrestKey !== rivalCrestKey) {
    lastHudRightCrestKey = rivalCrestKey
    hudRightCrest.replaceChildren(createTeamBadgeElement(activeRivalTeam, 32))
  }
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

  const leftText = isGameOver
    ? formatFullGoals(yourTotal)
    : formatShortGoals(yourTotal)
  if (lastHudLeftText !== leftText) {
    lastHudLeftText = leftText
    hudLeftTotal.textContent = leftText
  }

  const rightText = isGameOver
    ? formatFullGoals(rivalTotal)
    : formatShortGoals(rivalTotal)
  if (lastHudRightText !== rightText) {
    lastHudRightText = rightText
    hudRightTotal.textContent = rightText
  }
}

function updateGameOverTeamPill(): void {
  if (username === null) {
    const key = 'guest'
    if (lastGoTeamPillKey === key) return
    lastGoTeamPillKey = key
    goTeamBadge.replaceChildren(createTeamBadgeElement(guestFallbackTeam, 22))
    goTeamName.textContent = 'Log in to play for your team'
    goChangeTeamBtn.classList.add('hidden')
    return
  }

  const displayTeam = pickedTeam ?? activeYourTeam
  const displayTeamId =
    'slug' in displayTeam ? displayTeam.slug : displayTeam.id
  const key = `team|${displayTeamId}|${displayTeam.name}|${displayTeam.color}|${displayTeam.accent}|${displayTeam.crestStyle}|${displayTeam.iconUrl ?? ''}`
  if (lastGoTeamPillKey === key) return
  lastGoTeamPillKey = key
  goTeamBadge.replaceChildren(createTeamBadgeElement(displayTeam, 22))
  goTeamName.textContent = displayTeam.name
  goChangeTeamBtn.classList.remove('hidden')
}

function updateGameOverLeagueLine(streak: number, optimisticAdd: number): void {
  if (activeRunMode !== 'league') {
    goLeagueLineEl.textContent = ''
    goLeagueLineEl.classList.add('hidden')
    return
  }
  const baseFixture = leagueSnapshot?.fixture ?? null
  const fixture = baseFixture
    ? {
        ...baseFixture,
        yourGoals: baseFixture.yourGoals + Math.max(0, optimisticAdd),
      }
    : null
  const line = formatLeagueGameOverLine(streak, fixture, activeYourTeam.name)
  if (!line) {
    goLeagueLineEl.textContent = ''
    goLeagueLineEl.classList.add('hidden')
    return
  }
  goLeagueLineEl.textContent = line
  goLeagueLineEl.classList.remove('hidden')
}

function applyScoreSubmitSuccess(rsp: SubmitScoreRsp): void {
  activeRunToken = null
  activeRunTokenPromise = null
  pendingScoreRetry = null
  goRetryScoreBtn.classList.add('hidden')
  personalBest = rsp.best
  userTotalGoals = rsp.userTotalGoals
  userRank = rsp.userRank
  userTotalGoalsRank = rsp.userTotalGoalsRank
  userDailyBest = rsp.userDailyBest
  userDailyRank = rsp.userDailyRank
  teams = rsp.teams
  players = rsp.players
  totalGoalsPlayers = rsp.totalGoalsPlayers
  dailyPlayers = rsp.dailyPlayers
  syncLeagueSnapshot(rsp.league)

  syncActiveMatchPair()
  renderSidePanels()

  goTotalGoalsEl.textContent = formatFullGoals(userTotalGoals)
  goBestGameEl.textContent = `${personalBest}`
  updateGameOverLeagueLine(rsp.streak, 0)
  updateBottomHud(true)
  goStatusMsgEl.textContent = rsp.isNewBest ? 'New personal best saved!' : ''
}

function applyLeaderboardSync(rsp: LeaderboardRsp): void {
  teams = rsp.teams
  players = rsp.players
  totalGoalsPlayers = rsp.totalGoalsPlayers
  dailyPlayers = rsp.dailyPlayers
  personalBest = rsp.user.best
  userTotalGoals = rsp.user.totalGoals
  userRank = rsp.user.rank
  userTotalGoalsRank = rsp.user.totalGoalsRank
  userDailyBest = rsp.user.dailyBest
  userDailyRank = rsp.user.dailyRank
  syncLeagueSnapshot(rsp.league)

  syncActiveMatchPair()
  renderSidePanels()

  goTotalGoalsEl.textContent = formatFullGoals(userTotalGoals)
  goBestGameEl.textContent = `${personalBest}`
  updateGameOverLeagueLine(liveGoalsRun, 0)
  updateBottomHud(true)
}

async function handleRoundEnd(streak: number): Promise<void> {
  clearPendingGoalHud()
  liveGoalsRun = streak
  hasSharedRun = false
  pendingScoreRetry = null
  goRetryScoreBtn.classList.add('hidden')

  if (streak > personalBest) {
    personalBest = streak
  }
  const optimisticTotal = userTotalGoals + streak

  updateGameOverTeamPill()
  goTotalGoalsEl.textContent = formatFullGoals(optimisticTotal)
  goBestGameEl.textContent = `${personalBest}`
  goShareBtn.disabled = streak <= 0 || username === null
  goStatusMsgEl.textContent =
    username === null
      ? 'Log in to play for your team'
      : streak > 0
        ? 'Saving goals...'
        : ''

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
  updateGameOverLeagueLine(streak, streak)
  updateBottomHud(true)
  updateSubscribeButton()
  gameoverOverlay.classList.remove('hidden')

  if (username === null) {
    return
  }

  if (isSubmittingScore) return
  isSubmittingScore = true
  let submittedToken: string | null = null
  try {
    if (streak > 0) {
      const runToken =
        activeRunToken ??
        (activeRunTokenPromise !== null ? await activeRunTokenPromise : null)
      if (!runToken) {
        throw new Error('Could not verify run session offline.')
      }
      submittedToken = runToken
      const rsp = await fetchSubmitScore(activeYourTeam.id, streak, runToken)
      applyScoreSubmitSuccess(rsp)
    } else {
      const rsp = await fetchLeaderboard()
      applyLeaderboardSync(rsp)
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      goStatusMsgEl.textContent = 'Log in to play for your team'
    } else if (err instanceof ApiError && err.status === 409) {
      activeRunToken = null
      activeRunTokenPromise = null
      pendingScoreRetry = null
      goRetryScoreBtn.classList.add('hidden')
      try {
        const synced = await fetchLeaderboard()
        applyLeaderboardSync(synced)
        goStatusMsgEl.textContent = ''
      } catch {
        goStatusMsgEl.textContent = err.message
      }
    } else {
      const retryable = !(err instanceof ApiError) || err.isRetryable()
      if (streak > 0 && submittedToken && retryable) {
        pendingScoreRetry = {
          teamId: activeYourTeam.id,
          streak,
          runToken: submittedToken,
        }
        goRetryScoreBtn.disabled = false
        goRetryScoreBtn.textContent = 'Retry save'
        goRetryScoreBtn.classList.remove('hidden')
      }
      goStatusMsgEl.textContent =
        err instanceof Error ? err.message : 'Unable to save score'
    }
  } finally {
    isSubmittingScore = false
  }
}

async function retryPendingScoreSave(): Promise<void> {
  if (!pendingScoreRetry || isSubmittingScore) return
  isSubmittingScore = true
  goRetryScoreBtn.disabled = true
  goRetryScoreBtn.textContent = 'Saving...'
  goStatusMsgEl.textContent = 'Retrying score save...'

  const payload = pendingScoreRetry
  try {
    const rsp = await fetchSubmitScore(
      payload.teamId,
      payload.streak,
      payload.runToken,
    )
    applyScoreSubmitSuccess(rsp)
    showToast({text: 'Score saved!', appearance: 'success'})
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      pendingScoreRetry = null
      goRetryScoreBtn.classList.add('hidden')
      try {
        const synced = await fetchLeaderboard()
        applyLeaderboardSync(synced)
        goStatusMsgEl.textContent = ''
      } catch {
        goStatusMsgEl.textContent = err.message
      }
    } else {
      const msg = err instanceof Error ? err.message : 'Unable to save score'
      goStatusMsgEl.textContent = msg
      const retryable = !(err instanceof ApiError) || err.isRetryable()
      goRetryScoreBtn.classList.toggle('hidden', !retryable)
      goRetryScoreBtn.disabled = false
      goRetryScoreBtn.textContent = 'Retry save'
      showToast(msg)
    }
  } finally {
    isSubmittingScore = false
  }
}

function updateSubscribeButton(): void {
  if (username === null || !hostSubredditName || hasSubscribedSubreddit) {
    goSubscribeBtn.classList.add('hidden')
    return
  }
  const cleanName = hostSubredditName.replace(/^r\//i, '')
  goSubscribeBtn.textContent = `Subscribe to r/${cleanName}`
  goSubscribeBtn.disabled = false
  goSubscribeBtn.classList.remove('hidden')
}

async function handleSubscribeClick(ev: MouseEvent): Promise<void> {
  if (
    username === null ||
    !hostSubredditName ||
    hasSubscribedSubreddit ||
    isSubscribingSubreddit
  ) {
    return
  }
  isSubscribingSubreddit = true
  goSubscribeBtn.disabled = true
  goSubscribeBtn.textContent = 'Subscribing...'

  try {
    const allowed = await canRunAsUser(ev)
    if (!allowed) {
      updateSubscribeButton()
      const msg = 'Allow permission to subscribe from your account.'
      goStatusMsgEl.textContent = msg
      showToast(msg)
      return
    }
    const rsp = await fetchSubscribeSubreddit()
    hasSubscribedSubreddit = rsp.subscribed
    const cleanName = rsp.subredditName.replace(/^r\//i, '')
    goSubscribeBtn.textContent = `Subscribed to r/${cleanName} ✓`
    goStatusMsgEl.textContent = `Subscribed to r/${cleanName}!`
    showToast({
      text: `Subscribed to r/${cleanName}!`,
      appearance: 'success',
    })
  } catch (err) {
    updateSubscribeButton()
    const msg =
      err instanceof Error ? err.message : 'Unable to subscribe right now'
    goStatusMsgEl.textContent = msg
    showToast(msg)
  } finally {
    isSubscribingSubreddit = false
  }
}

function refreshSharePreview(): void {
  const note = sanitizeShareNote(shareNoteInput.value)
  shareTargetPill.textContent = note
    ? 'Top-level comment on post'
    : 'Reply to pinned thread'
  sharePreviewText.textContent = formatShareComment(
    liveGoalsRun,
    activeYourTeam.name,
    note,
  )
}

function closeShareConfirmModal(): void {
  shareConfirmModal.classList.add('hidden')
  shareModalError.classList.add('hidden')
  shareModalError.textContent = ''
}

function openShareConfirmModal(): void {
  if (liveGoalsRun <= 0 || hasSharedRun || username === null) return
  shareAccountLine.textContent = `Posting publicly as u/${username}`
  shareNoteInput.value = ''
  shareModalError.classList.add('hidden')
  shareModalError.textContent = ''
  shareConfirmBtn.disabled = false
  shareConfirmBtn.textContent = 'Post Comment'
  refreshSharePreview()
  shareConfirmModal.classList.remove('hidden')
}

async function handleShareConfirmClick(ev: MouseEvent): Promise<void> {
  if (liveGoalsRun <= 0 || hasSharedRun || isSubmittingShare) return
  isSubmittingShare = true
  shareConfirmBtn.disabled = true
  shareConfirmBtn.textContent = 'Posting...'
  shareModalError.classList.add('hidden')
  shareModalError.textContent = ''

  try {
    const allowed = await canRunAsUser(ev)
    if (!allowed) {
      const msg = 'Allow comment permission to share your score.'
      shareModalError.textContent = msg
      shareModalError.classList.remove('hidden')
      shareConfirmBtn.disabled = false
      shareConfirmBtn.textContent = 'Post Comment'
      return
    }

    const note = sanitizeShareNote(shareNoteInput.value)
    const rsp = await fetchShareScore(
      activeYourTeam.id,
      liveGoalsRun,
      note || undefined,
    )
    hasSharedRun = true
    goShareBtn.disabled = true
    closeShareConfirmModal()
    goStatusMsgEl.textContent =
      rsp.replyTarget === 'pinned'
        ? `Replied to pinned score thread: "${rsp.text}"`
        : `Posted comment: "${rsp.text}"`
    showToast({text: 'Score posted to comments!', appearance: 'success'})
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to post comment'
    shareModalError.textContent = msg
    shareModalError.classList.remove('hidden')
    shareConfirmBtn.disabled = false
    shareConfirmBtn.textContent = 'Post Comment'
    showToast(msg)
  } finally {
    isSubmittingShare = false
  }
}

// ---------------------------------------------------------------------------
// Game Menu Header Canvas (Crowd + Net + Tilted Cropped Ball + Peeking Keeper)
// ---------------------------------------------------------------------------
let menuHeaderCacheCanvas: HTMLCanvasElement | null = null
let menuHeaderCacheKey = ''
let fontsReadyListenerAttached = false

const MENU_HEADER_CROWD_DOTS = [
  {x: 0.1, y: 0.25, r: 24, c: '#fef3c7'},
  {x: 0.28, y: 0.22, r: 28, c: '#f59e0b'},
  {x: 0.48, y: 0.3, r: 26, c: '#fde68a'},
  {x: 0.68, y: 0.22, r: 28, c: '#fb923c'},
  {x: 0.88, y: 0.3, r: 24, c: '#fef3c7'},
] as const

function resizeMenuHeaderCanvas(): void {
  const rect = menuHeaderCanvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetW = Math.round(rect.width * dpr)
  const targetH = Math.round(rect.height * dpr)
  if (
    menuHeaderCanvas.width !== targetW ||
    menuHeaderCanvas.height !== targetH
  ) {
    menuHeaderCanvas.width = targetW
    menuHeaderCanvas.height = targetH
  }
  menuHeaderCacheKey = ''
}

function getMenuHeaderStaticCache(
  w: number,
  h: number,
  dpr: number,
  titleText: string,
): HTMLCanvasElement | null {
  if (!fontsReadyListenerAttached && 'fonts' in document) {
    fontsReadyListenerAttached = true
    void document.fonts.ready.then(() => {
      menuHeaderCacheKey = ''
    })
  }

  const key = `${menuHeaderCanvas.width}x${menuHeaderCanvas.height}@${dpr}|${titleText}`
  if (menuHeaderCacheCanvas && menuHeaderCacheKey === key) {
    return menuHeaderCacheCanvas
  }

  if (!menuHeaderCacheCanvas) {
    menuHeaderCacheCanvas = document.createElement('canvas')
  }
  menuHeaderCacheCanvas.width = menuHeaderCanvas.width
  menuHeaderCacheCanvas.height = menuHeaderCanvas.height
  const c = menuHeaderCacheCanvas.getContext('2d')
  if (!c) return null

  c.setTransform(dpr, 0, 0, dpr, 0, 0)

  c.fillStyle = '#c89b3c'
  c.fillRect(0, 0, w, h)

  c.save()
  c.filter = 'blur(7px)'
  for (const d of MENU_HEADER_CROWD_DOTS) {
    c.fillStyle = d.c
    c.globalAlpha = 0.65
    c.beginPath()
    c.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2)
    c.fill()
  }
  c.restore()

  c.fillStyle = '#5ca915'
  c.fillRect(0, h * 0.68, w, h * 0.32)

  c.strokeStyle = 'rgba(255, 255, 255, 0.28)'
  c.lineWidth = 1.1
  c.beginPath()
  for (let x = w * 0.12; x <= w * 0.88; x += 14) {
    c.moveTo(x, h * 0.38)
    c.lineTo(x, h * 0.88)
  }
  for (let y = h * 0.42; y <= h * 0.84; y += 12) {
    c.moveTo(w * 0.12, y)
    c.lineTo(w * 0.88, y)
  }
  c.stroke()

  c.strokeStyle = 'rgba(255, 255, 255, 0.55)'
  c.lineWidth = 4.5
  c.beginPath()
  c.moveTo(w * 0.12, h * 0.88)
  c.lineTo(w * 0.12, h * 0.38)
  c.lineTo(w * 0.88, h * 0.38)
  c.lineTo(w * 0.88, h * 0.88)
  c.stroke()

  drawFlatSoccerBall(c, 74, 8, 48, -0.35)

  const titleSize = titleText.length > 12 ? 25 : 30
  c.font = `700 ${titleSize}px "Fredoka", "Nunito", ui-rounded, sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = 'rgba(26, 42, 107, 0.22)'
  c.fillText(titleText, w * 0.5, h * 0.36 + 2)
  c.fillStyle = '#ffffff'
  c.fillText(titleText, w * 0.5, h * 0.36)

  menuHeaderCacheKey = key
  return menuHeaderCacheCanvas
}

function startMenuHeaderLoop(): void {
  if (menuRafId !== null || document.hidden) return
  resizeMenuHeaderCanvas()
  const render = (now: number) => {
    drawMenuHeader((now - totalHiddenMs) / 1000)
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

  const titleText = postTitle.length > 18 ? 'Pawnalty' : postTitle
  const cachedStatic = getMenuHeaderStaticCache(w, h, dpr, titleText)

  ctx.save()
  if (cachedStatic) {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(cachedStatic, 0, 0)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  } else {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  const featuredKeeper = activeMatchPair.teamB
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
// Team Picker Background Canvas (Blurred pitch backdrop)
// ---------------------------------------------------------------------------
function resizePickerCanvas(redrawIfVisible = true): void {
  const rect = pickerBgCanvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const targetW = Math.round(rect.width * dpr)
  const targetH = Math.round(rect.height * dpr)
  if (pickerBgCanvas.width !== targetW || pickerBgCanvas.height !== targetH) {
    pickerBgCanvas.width = targetW
    pickerBgCanvas.height = targetH
    pickerRenderedKey = ''
  }
  if (redrawIfVisible && currentScreen === 'picker') {
    renderStaticPickerBackdrop()
  }
}

function renderStaticPickerBackdrop(): void {
  resizePickerCanvas(false)
  const key = `${pickerBgCanvas.width}x${pickerBgCanvas.height}`
  if (pickerBgCanvas.width <= 0 || pickerBgCanvas.height <= 0) return
  if (pickerRenderedKey === key) return
  drawPickerBackground(0)
  pickerRenderedKey = key
}

function scheduleStadiumBackdropRender(): void {
  if (stadiumBgRafId !== null) return
  stadiumBgRafId = requestAnimationFrame(() => {
    stadiumBgRafId = null
    if (!engine || window.innerWidth < 450) return
    const rect = stageFrameEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    engine.renderContinuousStadiumBackdrop(stadiumBgCanvas, {
      left: rect.left + stageFrameEl.clientLeft,
      top: rect.top + stageFrameEl.clientTop,
      width: stageFrameEl.clientWidth,
      height: stageFrameEl.clientHeight,
    })
  })
}

function drawPickerBackground(timeSec: number): void {
  const ctx = pickerBgCanvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = pickerBgCanvas.width / dpr
  const h = pickerBgCanvas.height / dpr
  if (w <= 0 || h <= 0) return

  if (engine) {
    engine.renderBlurredShootingBackdrop(pickerBgCanvas, timeSec)
  } else {
    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#1b5723'
    ctx.fillRect(0, 0, w, h)
    ctx.restore()
  }
}

void init()

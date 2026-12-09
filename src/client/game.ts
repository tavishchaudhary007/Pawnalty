import {
  canRunAsUser,
  connectRealtime,
  context,
  disconnectRealtime,
  exitExpandedMode,
  getWebViewMode,
  navigateTo,
  showToast,
} from '@devvit/web/client'
import {
  buildTeamVisuals,
  type ChallengeSummary,
  type CreatorShootoutStats,
  formatFullGoals,
  formatLeagueGameOverLine,
  formatShareComment,
  formatShootoutShareComment,
  formatShortGoals,
  type GameInitRsp,
  GLOBAL_REALTIME_CHANNEL,
  getMilestoneRing,
  getPostRealtimeChannel,
  type LeaderboardEntry,
  type LeaderboardRsp,
  type LeagueSnapshot,
  type LiveScoreRealtimeMsg,
  normalizeSubredditInput,
  type PickedTeam,
  type PlayMode,
  runTag,
  type ShootoutBrowseItem,
  type ShootoutBrowseRsp,
  type ShootoutBrowseSort,
  type ShootoutSummary,
  type StreakSummary,
  type SubmitScoreRsp,
  sanitizeShareNote,
  type TeamLookupRsp,
  type TeamStanding,
  type TeamSuggestion,
} from '../shared/api.ts'
import {FEATURES} from '../shared/features.ts'
import {
  CLASSIC_RULESET,
  decodeRulesetCode,
  encodeRulesetCode,
  hashRuleset,
  type RulesetV1,
  randomizeFunRuleset,
  summarizeRuleset,
} from '../shared/ruleset.ts'
import {STREAK_TUNING} from '../shared/twists.ts'
import {
  ApiError,
  fetchBrowseShootouts,
  fetchConsumeRevive,
  fetchCreateShootout,
  fetchDeleteShootout,
  fetchDismissPlayInfo,
  fetchEditShootout,
  fetchGoal,
  fetchInit,
  fetchLeaderboard,
  fetchLookupTeam,
  fetchMarketMatch,
  fetchMarketMine,
  fetchMarketStake,
  fetchMarketTop,
  fetchMatchesToday,
  fetchPickTeam,
  fetchShareScore,
  fetchShootoutSummary,
  fetchStartRun,
  fetchSubmitScore,
  fetchSubscribeSubreddit,
  fetchTeamSuggestions,
  fetchTomorrow,
  markTomorrowSeen,
} from './fetch.ts'
import {MUTE_STORAGE_KEY, SoundEffects} from './game/audio.ts'
import {createTeamBadgeElement, preloadTeamLogo} from './game/crests.ts'
import {drawFlatSoccerBall, drawKeeperHeadPeek} from './game/dogs.ts'
import {PenaltyGameEngine} from './game/engine.ts'
import {journeys} from './telemetry.ts'
import {showNumber} from './ui/count.ts'
import {
  buildPrimaryMatchPair,
  createGuestBadge,
  invalidateRenderCache,
  type MatchPair,
  markPlayInfoDismissed,
  mergeRealtimeScoreUpdate,
  readPlayInfoDismissed,
  renderChallengeCard,
  renderHallOfFame,
  renderLeagueMatchCard,
  renderLeagueTableView,
  renderPersonalLeaderboard,
  renderPlayButtonCard,
  renderPlaySkeleton,
  renderRowsSkeleton,
  renderSideLeagueFixture,
  renderStandingsRows,
  resolveClassicCornerTarget,
} from './ui/leaderboard.ts'
import {LiveMatchesSection} from './ui/live-matches.ts'
import {MarketUI, renderTopPredictors} from './ui/market.ts'
import {RewardFx} from './ui/reward-fx.ts'
import {
  type BuilderGroup,
  type BuilderState,
  renderBrowseList,
  renderBuilderKnobs,
  renderCreatorStatsStrip,
  renderShootoutLanding,
  resolveBuilderDisplayName,
} from './ui/shootout.ts'
import {TomorrowCard} from './ui/tomorrow.ts'

type AppScreen = 'menu' | 'picker' | 'play' | 'shootout' | 'builder'
type MenuTab = 'results' | 'play' | 'standings' | 'browse'
type LookupCandidate = Extract<TeamLookupRsp, {valid: true}>['team']

const appShellEl = document.querySelector('.app-shell') as HTMLElement
const stageFrameEl = document.querySelector('.stage-frame') as HTMLElement
const stadiumBgCanvas = document.getElementById(
  'stadium-bg-canvas',
) as HTMLCanvasElement
const screenMenu = document.getElementById('screen-menu') as HTMLElement
const screenPicker = document.getElementById('screen-picker') as HTMLElement
const screenPlay = document.getElementById('screen-play') as HTMLElement
const screenShootout = document.getElementById('screen-shootout') as HTMLElement
const screenBuilder = document.getElementById('screen-builder') as HTMLElement

// Game Menu elements
const menuHeaderCanvas = document.getElementById(
  'menu-header-canvas',
) as HTMLCanvasElement
const menuMuteBtn = document.getElementById(
  'menu-mute-btn',
) as HTMLButtonElement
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
const tabBrowseBtn = document.getElementById('tab-browse') as HTMLButtonElement
const panelPlay = document.getElementById('panel-play') as HTMLElement
const panelStandings = document.getElementById('panel-standings') as HTMLElement
const panelResults = document.getElementById('panel-results') as HTMLElement
const panelBrowse = document.getElementById('panel-browse') as HTMLElement
const browseSortHotBtn = document.getElementById(
  'browse-sort-hot',
) as HTMLButtonElement
const browseSortNewBtn = document.getElementById(
  'browse-sort-new',
) as HTMLButtonElement
const browseSortBrutalBtn = document.getElementById(
  'browse-sort-brutal',
) as HTMLButtonElement
const browseListEl = document.getElementById('browse-list') as HTMLDivElement
const browsePagerEl = document.getElementById('browse-pager') as HTMLDivElement
const browsePrevBtn = document.getElementById(
  'browse-prev-btn',
) as HTMLButtonElement
const browsePageLabelEl = document.getElementById(
  'browse-page-label',
) as HTMLSpanElement
const browseNextBtn = document.getElementById(
  'browse-next-btn',
) as HTMLButtonElement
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
const menuSettingsBtn = document.getElementById(
  'menu-settings-btn',
) as HTMLButtonElement
const menuSettingsPanel = document.getElementById(
  'menu-settings-panel',
) as HTMLDivElement
const menuWinterStateEl = document.getElementById(
  'menu-winter-state',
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
const challengeCardSlotEl = document.getElementById(
  'challenge-card-slot',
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
const menuCreatorStatsEl = document.getElementById(
  'menu-creator-stats',
) as HTMLDivElement
const openBuilderBtn = document.getElementById(
  'open-builder-btn',
) as HTMLButtonElement
const playExtrasEl = document.getElementById('play-extras') as HTMLDivElement
const shootoutThreadBtn = document.getElementById(
  'shootout-thread-btn',
) as HTMLButtonElement
const shootoutMoreBtn = document.getElementById(
  'shootout-more-btn',
) as HTMLButtonElement
const shootoutMoreMenu = document.getElementById(
  'shootout-more-menu',
) as HTMLDivElement
const shootoutEditBtn = document.getElementById(
  'shootout-edit-btn',
) as HTMLButtonElement
const shootoutDeleteBtn = document.getElementById(
  'shootout-delete-btn',
) as HTMLButtonElement
const shootoutHeroEl = document.getElementById('shootout-hero') as HTMLElement
const shootoutDeletedMsgEl = document.getElementById(
  'shootout-deleted-msg',
) as HTMLElement
const shootoutUpdatedBannerEl = document.getElementById(
  'shootout-updated-banner',
) as HTMLElement
const shootoutUpdatedBtn = document.getElementById(
  'shootout-updated-btn',
) as HTMLButtonElement
const deleteConfirmModal = document.getElementById(
  'delete-confirm-modal',
) as HTMLDivElement
const deleteModalErrorEl = document.getElementById(
  'delete-modal-error',
) as HTMLElement
const deleteCancelBtn = document.getElementById(
  'delete-cancel-btn',
) as HTMLButtonElement
const deleteConfirmBtn = document.getElementById(
  'delete-confirm-btn',
) as HTMLButtonElement
const menuBodyEl = document.querySelector(
  '#screen-menu .menu-body',
) as HTMLElement
const menuWinterBtn = document.getElementById(
  'menu-winter-btn',
) as HTMLButtonElement
const alsoLiveEl = document.getElementById('also-live') as HTMLElement
const byId = (id: string): HTMLElement =>
  document.getElementById(id) as HTMLElement
const menuFpChip = byId('menu-fp-chip')
/** Tomorrow card and chip. Shown at most once per UTC day, only at an exit point. */
const tomorrow = new TomorrowCard(
  {
    chip: byId('tomorrow-chip'),
    modal: byId('tomorrow-modal'),
    closeBtn: byId('tomorrow-close-btn'),
    doneBtn: byId('tomorrow-done-btn'),
    matchup: byId('tomorrow-matchup'),
    projectedNote: byId('tomorrow-projected-note'),
    countdown: byId('tomorrow-countdown'),
    streak: byId('tomorrow-streak'),
    freeze: byId('tomorrow-freeze'),
    revive: byId('tomorrow-revive'),
    prediction: byId('tomorrow-prediction'),
  },
  {
    fetchData: fetchTomorrow,
    markSeen: markTomorrowSeen,
  },
)
/** Fan Points market: one-tap W/D/L row, underdog banner and the pick sheet. */
const market = new MarketUI(
  {
    pickRows: [byId('market-pick-row'), byId('go-market-row')],
    underdogBanners: [byId('underdog-banner'), byId('go-underdog-banner')],
    modal: byId('market-modal'),
    title: byId('market-title'),
    lock: byId('market-lock'),
    balance: byId('market-balance'),
    outcomes: byId('market-outcomes'),
    stakeBtns: byId('market-stakes'),
    mine: byId('market-mine'),
    error: byId('market-error'),
    closeBtn: byId('market-close-btn'),
    disclaimer: byId('market-disclaimer'),
  },
  {
    fetchMatch: fetchMarketMatch,
    fetchMine: fetchMarketMine,
    stake: async (matchId, outcome, amount) => {
      const view = await fetchMarketStake(matchId, outcome, amount)
      // The League chip shows the player's pick, so refresh it.
      void tomorrow.load()
      return view
    },
    onShareUnderdog: note => openShareConfirmModal(note),
    canShare: () =>
      username !== null &&
      !hasSharedRun &&
      liveGoalsRun > 0 &&
      !byId('gameover-overlay').classList.contains('hidden'),
    onWin: fp =>
      rewardFx.play({kind: 'win', value: fp, label: 'Prediction won'}),
    // Repaint the header FP chip the moment the balance changes.
    onBalance: () => renderFpChip(),
  },
)
/** Reward moments: menu and Game Over only, never while a kick can happen. */
const rewardFx = new RewardFx(
  document.querySelector('.stage-frame') as HTMLElement,
  () =>
    currentScreen !== 'play' ||
    !byId('gameover-overlay').classList.contains('hidden'),
)
/** Runs finished in this session; the full card needs at least one. */
let runsThisSession = 0
const liveMatches = new LiveMatchesSection(alsoLiveEl, {
  fetchPage: (cursor, limit) => fetchMatchesToday(cursor, limit),
  // A tapped row is highlighted (inside LiveMatchesSection) and opens its market.
  // Ghost matches have no market.
  onOpen: row => {
    if (row.teamB) void market.openSheet(row.id)
  },
})

const FIRST_SHOT_STORAGE_KEY = 'pawnalty-first-shot-done'
const firstShotHintEl = document.getElementById(
  'first-shot-hint',
) as HTMLDivElement
let firstShotTimers: number[] = []

function hasTakenFirstShot(): boolean {
  try {
    return localStorage.getItem(FIRST_SHOT_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function positionFirstShotHint(): void {
  if (firstShotHintEl.classList.contains('hidden')) return
  const pt = engine?.getBallClientPoint()
  if (!pt) return
  const host = screenPlay.getBoundingClientRect()
  firstShotHintEl.style.left = `${Math.round(pt.x - host.left)}px`
  firstShotHintEl.style.top = `${Math.round(pt.y - host.top)}px`
}

/** Ghost hand swipes up over the ball until the player's first ever shot. */
function showFirstShotHint(): void {
  if (hasTakenFirstShot()) return
  firstShotHintEl.classList.remove('hidden')
  positionFirstShotHint()
  // Layout can settle a moment after the screen switches; re-place twice, no frame loop.
  firstShotTimers.push(
    window.setTimeout(positionFirstShotHint, 250),
    window.setTimeout(positionFirstShotHint, 900),
  )
}

function hideFirstShotHint(markDone: boolean): void {
  for (const id of firstShotTimers) window.clearTimeout(id)
  firstShotTimers = []
  firstShotHintEl.classList.add('hidden')
  if (!markDone) return
  try {
    localStorage.setItem(FIRST_SHOT_STORAGE_KEY, '1')
  } catch {
    // Without storage the hint shows again next visit; harmless.
  }
}

window.addEventListener('resize', positionFirstShotHint)

const WINTER_SKIN_STORAGE_KEY = 'pawnalty-winter-skin'

function readWinterSkin(): boolean {
  try {
    return localStorage.getItem(WINTER_SKIN_STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

/** Winter skin (snow pitch, beanie keeper). On by default; the player can turn it off. */
let winterSkinOn = readWinterSkin()
// Christmas side panels and backdrop follow the same switch as the pitch.
document.body.classList.toggle('winter', winterSkinOn)

function syncWinterButton(): void {
  document.body.classList.toggle('winter', winterSkinOn)
  menuWinterBtn.setAttribute('aria-checked', String(winterSkinOn))
  menuWinterStateEl.textContent = winterSkinOn ? 'On' : 'Off'
}

function setSettingsOpen(open: boolean): void {
  menuSettingsPanel.classList.toggle('hidden', !open)
  menuSettingsBtn.setAttribute('aria-expanded', String(open))
}

function setWinterSkin(on: boolean): void {
  winterSkinOn = on
  try {
    localStorage.setItem(WINTER_SKIN_STORAGE_KEY, on ? 'on' : 'off')
  } catch {
    // Storage may be blocked in a restricted webview; the choice still applies this session.
  }
  engine?.setWinterSkin(on)
  syncWinterButton()
}

/** Repaints live scores only while the Play tab is the visible panel. */
function syncLiveMatchesActive(): void {
  liveMatches.setActive(
    currentScreen === 'menu' &&
      !panelPlay.classList.contains('hidden') &&
      selectedPlayMode === 'league',
  )
}

// Shootout Post Landing elements
const shootoutHomeBtn = document.getElementById(
  'shootout-home-btn',
) as HTMLButtonElement
const shootoutDiffBadgeEl = document.getElementById(
  'shootout-diff-badge',
) as HTMLSpanElement
const shootoutTitleEl = document.getElementById(
  'shootout-title',
) as HTMLHeadingElement
const shootoutCreatorEl = document.getElementById(
  'shootout-creator',
) as HTMLSpanElement
const shootoutRemixMetaEl = document.getElementById(
  'shootout-remix-meta',
) as HTMLParagraphElement
const shootoutRulesLineEl = document.getElementById(
  'shootout-rules-line',
) as HTMLDivElement
const shootoutShareCodeEl = document.getElementById(
  'shootout-share-code',
) as HTMLSpanElement
const shootoutCopyCodeBtn = document.getElementById(
  'shootout-copy-code-btn',
) as HTMLButtonElement
const shootoutClearRateEl = document.getElementById(
  'shootout-clear-rate',
) as HTMLSpanElement
const shootoutCreatorBestEl = document.getElementById(
  'shootout-creator-best',
) as HTMLSpanElement
const shootoutYourBestEl = document.getElementById(
  'shootout-your-best',
) as HTMLSpanElement
const shootoutPlayBtn = document.getElementById(
  'shootout-play-btn',
) as HTMLButtonElement
const shootoutRemixBtn = document.getElementById(
  'shootout-remix-btn',
) as HTMLButtonElement
const shootoutLbListEl = document.getElementById(
  'shootout-lb-list',
) as HTMLDivElement

// Builder screen elements
const builderCancelBtn = document.getElementById(
  'builder-cancel-btn',
) as HTMLButtonElement
const builderRemixBannerEl = document.getElementById(
  'builder-remix-banner',
) as HTMLParagraphElement
const builderSummaryLineEl = document.getElementById(
  'builder-summary-line',
) as HTMLDivElement
const builderNameInput = document.getElementById(
  'builder-name-input',
) as HTMLInputElement
const builderNameErrEl = document.getElementById(
  'builder-name-err',
) as HTMLParagraphElement
const builderCodeInput = document.getElementById(
  'builder-code-input',
) as HTMLInputElement
const builderCodeLoadBtn = document.getElementById(
  'builder-code-load-btn',
) as HTMLButtonElement
const builderCodeErrEl = document.getElementById(
  'builder-code-err',
) as HTMLParagraphElement
const builderCurrentCodeEl = document.getElementById(
  'builder-current-code',
) as HTMLParagraphElement
const builderTabKeeperBtn = document.getElementById(
  'builder-tab-keeper',
) as HTMLButtonElement
const builderTabGoalBtn = document.getElementById(
  'builder-tab-goal',
) as HTMLButtonElement
const builderTabBallBtn = document.getElementById(
  'builder-tab-ball',
) as HTMLButtonElement
const builderTabRulesBtn = document.getElementById(
  'builder-tab-rules',
) as HTMLButtonElement
const builderKnobsBodyEl = document.getElementById(
  'builder-knobs-body',
) as HTMLDivElement
const builderClearGateEl = document.getElementById(
  'builder-clear-gate',
) as HTMLDivElement
const builderRandomBtn = document.getElementById(
  'builder-random-btn',
) as HTMLButtonElement
const builderTestBtn = document.getElementById(
  'builder-test-btn',
) as HTMLButtonElement
const builderPostBtn = document.getElementById(
  'builder-post-btn',
) as HTMLButtonElement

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
const hudRankUpEl = document.getElementById('hud-rank-up') as HTMLSpanElement
const hudRightSideEl = document.getElementById(
  'hud-right-side',
) as HTMLDivElement
const hudRightTotal = document.getElementById(
  'hud-right-total',
) as HTMLSpanElement
const hudRightCrest = document.getElementById(
  'hud-right-crest',
) as HTMLDivElement

const gameoverOverlay = document.getElementById(
  'gameover-overlay',
) as HTMLDivElement
const reviveOverlayEl = document.getElementById(
  'revive-overlay',
) as HTMLDivElement
const reviveCountdownBadgeEl = document.getElementById(
  'revive-countdown-badge',
) as HTMLSpanElement
const reviveTimerFillEl = document.getElementById(
  'revive-timer-fill',
) as HTMLDivElement
const reviveAcceptBtn = document.getElementById(
  'revive-accept-btn',
) as HTMLButtonElement
const reviveDeclineBtn = document.getElementById(
  'revive-decline-btn',
) as HTMLButtonElement
const goTotalGoalsEl = document.getElementById(
  'go-total-goals',
) as HTMLSpanElement
const goBestGameEl = document.getElementById('go-best-game') as HTMLSpanElement
const goLeagueLineEl = document.getElementById(
  'go-league-line',
) as HTMLParagraphElement
const goStreakRowEl = document.getElementById('go-streak-row') as HTMLDivElement
const goStreakPillEl = document.getElementById(
  'go-streak-pill',
) as HTMLSpanElement
const goChallengePillEl = document.getElementById(
  'go-challenge-pill',
) as HTMLSpanElement
const goStreakCelebrationEl = document.getElementById(
  'go-streak-celebration',
) as HTMLSpanElement
const goPlayAgainBtn = document.getElementById(
  'go-play-again-btn',
) as HTMLButtonElement
const goShareBtn = document.getElementById('go-share-btn') as HTMLButtonElement
const goViewStandingsBtn = document.getElementById(
  'go-view-standings-btn',
) as HTMLButtonElement
const goBackBuilderBtn = document.getElementById(
  'go-back-builder-btn',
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
let streakSummary: StreakSummary | null = null
let challengeSummary: ChallengeSummary | null = null
let creatorShootoutStats: CreatorShootoutStats | null = null
let activeShootoutPost: ShootoutSummary | null = null
const builderState: BuilderState = {
  ruleset: {...CLASSIC_RULESET},
  activeGroup: 'keeper',
  customNameTouched: false,
  name: '',
  verifiedRulesHash: null,
  isPosting: false,
  parentId: null,
  parentCreator: null,
}
let selectedBrowseSort: ShootoutBrowseSort = 'hot'
let browsePage = 1
let browseHasMore = false
let browseReqSeq = 0
let browseItems: ShootoutBrowseItem[] = []
let browseLoadedKey = ''
let selectedPlayMode: 'classic' | 'league' = 'classic'
let activeRunMode: PlayMode = 'classic'
let selectedStandingsView: 'overall' | 'league' | 'hof' = 'overall'
let leagueCountdownTimerId: number | null = null

let activeMatchPair: MatchPair = buildPrimaryMatchPair(guestFallbackTeam, [])
let activeYourTeam: TeamStanding = guestFallbackTeam
let activeRivalTeam: TeamStanding = activeMatchPair.teamB
let liveGoalsRun = 0
let liveChallengePointsRun = 0
/** Team goals when this run started (	eams data is frozen to it during the run). */
let runBaseTeamGoals = 0
/** Latest team total seen from a teammate's goal while this run is on. */
let runForeignTeamTotal: number | null = null
/** Goals of this run the server has confirmed (already inside any server team total). */
let runConfirmedOwnGoals = 0
let lastSavedShootoutPoints: number | null = null
let hasSharedRun = false
let isSubmittingShare = false
let activeRunToken: string | null = null
let activeRunTokenPromise: Promise<string | null> | null = null
let activeRunRevivesAvailable = 0
let usedReviveInRun = false
let reviveCountdownTimerId: number | null = null
let reviveDeadlineMs = 0
let isResolvingRevive = false
let activeRunSeq = 0
let isLoadingInit = false
let isSubmittingScore = false
let lastShootoutStartMs = 0
let pendingScoreRetry: {
  teamId: string
  streak: number
  runToken: string
  mode: PlayMode
  challengePoints?: number
} | null = null

let currentScreen: AppScreen = 'menu'
let menuRafId: number | null = null
let stadiumBgRafId: number | null = null
let pickerRenderedKey = ''
let resizeDebounceId: number | null = null
let pendingGoalHudId: number | null = null
let pendingRealtimeHudId: number | null = null
let hudRankUpHideTimerId: number | null = null
let lastClassicCornerTargetId: string | null = null
let realtimeChannel: string | null = null
let globalRealtimeConnected = false
let lastSyncedAtMs = 0
const seenRealtimeEventIds = new Set<string>()
let hiddenStartedMs = 0
let totalHiddenMs = 0
let lastMenuTotalText = ''
let lastMenuBestText = ''
let lastMenuTeamCardKey = ''
let lastHudLeftText = ''
let lastHudRightText = ''
let lastHudLeftCrestKey = ''
let lastHudRightCrestKey = ''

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
  if (pendingRealtimeHudId !== null) {
    window.clearTimeout(pendingRealtimeHudId)
    pendingRealtimeHudId = null
  }
}

function clearHudRankUp(): void {
  if (hudRankUpHideTimerId !== null) {
    window.clearTimeout(hudRankUpHideTimerId)
    hudRankUpHideTimerId = null
  }
  hudRankUpEl.classList.remove('is-popping')
  hudRankUpEl.classList.add('hidden')
}

function triggerHudRankUp(): void {
  clearHudRankUp()
  hudRankUpEl.classList.remove('hidden')
  void hudRankUpEl.offsetWidth
  hudRankUpEl.classList.add('is-popping')
  hudRankUpHideTimerId = window.setTimeout(() => {
    hudRankUpHideTimerId = null
    hudRankUpEl.classList.remove('is-popping')
    hudRankUpEl.classList.add('hidden')
  }, 2400)
}

function safeShowToast(
  arg: string | {text: string; appearance?: 'neutral' | 'success'},
): void {
  if (typeof (globalThis as {devvit?: unknown}).devvit === 'undefined') {
    return
  }
  try {
    if (typeof arg === 'string') {
      showToast(arg)
    } else {
      showToast(arg)
    }
  } catch {
    // Ignore when native Devvit toast bridge is unavailable (e.g. local preview).
  }
}

async function safeCanRunAsUser(ev: MouseEvent): Promise<boolean> {
  if (typeof (globalThis as {devvit?: unknown}).devvit === 'undefined') {
    return true
  }
  return canRunAsUser(ev)
}

function toggleMuteState(): void {
  const nextMuted = !audio.isMuted()
  audio.setMuted(nextMuted)
  if (!nextMuted) audio.unlock()
  updatePlayMuteIcon()
}

let userDismissedPlayInfo = false

function hidePlayInfoBanner(): void {
  playInfoRow.classList.add('hidden')
  playInfoRow.hidden = true
  playInfoRow.style.display = 'none'
}

async function init(): Promise<void> {
  setupStaticIcons()
  if (readPlayInfoDismissed()) {
    userDismissedPlayInfo = true
    hidePlayInfoBanner()
  }
  dismissPlayInfoBtn.addEventListener('click', ev => {
    ev.preventDefault()
    ev.stopPropagation()
    userDismissedPlayInfo = true
    markPlayInfoDismissed()
    hidePlayInfoBanner()
    if (username !== null) {
      void fetchDismissPlayInfo().catch(() => {})
    }
  })

  engine = new PenaltyGameEngine(
    pitchCanvas,
    audio,
    {
      onGoalScored: (streak, challengePoints) => {
        liveGoalsRun = streak
        liveChallengePointsRun = challengePoints ?? streak
        creditGoalNow(streak)
        clearPendingGoalHud()
        pendingGoalHudId = window.setTimeout(() => {
          pendingGoalHudId = null
          if (currentScreen !== 'play') return
          updateBottomHud(false)
          if (
            activeRunMode !== 'shootout' &&
            activeRunMode !== 'shootout_test' &&
            personalBest > 0 &&
            liveGoalsRun > personalBest
          ) {
            newBestPill.classList.remove('hidden')
          }
        }, 0)
      },
      onShotStart: () => {
        hideFirstShotHint(true)
        // First kick released: one Journey.Start per run.
        journeys.firstKick()
      },
      onShotResolved: (result, shotsTaken, maxShots) => {
        journeys.shot(result, shotsTaken, maxShots, currentRunScore())
      },
      onMissOrSavePause: () => {
        if (
          (activeRunMode !== 'classic' && activeRunMode !== 'league') ||
          usedReviveInRun ||
          username === null ||
          activeRunRevivesAvailable < 1
        ) {
          return false
        }
        showRevivePrompt()
        return true
      },
      onRoundEnd: result => {
        liveChallengePointsRun = result.challengePoints ?? result.streak
        reportRunEnd(result.streak)
        void handleRoundEnd(result.streak)
      },
    },
    pitchCrowdCanvas,
  )
  engine.setWinterSkin(winterSkinOn)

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
  tabBrowseBtn.addEventListener('click', () => {
    journeys.interaction('open_browse')
    setMenuTab('browse')
  })
  browseSortHotBtn.addEventListener('click', () => setBrowseSort('hot'))
  browseSortNewBtn.addEventListener('click', () => setBrowseSort('new'))
  browseSortBrutalBtn.addEventListener('click', () => setBrowseSort('brutal'))
  browsePrevBtn.addEventListener('click', () => {
    if (browsePage > 1) {
      void loadBrowseShootouts(selectedBrowseSort, browsePage - 1)
    }
  })
  browseNextBtn.addEventListener('click', () => {
    if (browseHasMore) {
      void loadBrowseShootouts(selectedBrowseSort, browsePage + 1)
    }
  })
  resultsModeTotalBtn.addEventListener('click', () => setResultsMode('total'))
  resultsModeMaxBtn.addEventListener('click', () => setResultsMode('max'))
  modeClassicBtn.addEventListener('click', () => setPlayMode('classic'))
  modeLeagueBtn.addEventListener('click', () => {
    journeys.interaction('open_league')
    setPlayMode('league')
  })
  standingsViewOverallBtn.addEventListener('click', () =>
    setStandingsView('overall'),
  )
  standingsViewLeagueBtn.addEventListener('click', () =>
    setStandingsView('league'),
  )
  standingsViewHofBtn.addEventListener('click', () => setStandingsView('hof'))

  menuMuteBtn.addEventListener('click', toggleMuteState)
  menuWinterBtn.addEventListener('click', () => setWinterSkin(!winterSkinOn))
  syncWinterButton()

  menuRetryBtn.addEventListener('click', () => {
    void loadInitialData()
  })

  menuChangeTeamBtn.addEventListener('click', () => {
    journeys.interaction('change_team')
    setSettingsOpen(false)
    openTeamPicker({required: false, returnTo: 'menu'})
  })
  menuSettingsBtn.addEventListener('click', ev => {
    ev.stopPropagation()
    setSettingsOpen(menuSettingsPanel.classList.contains('hidden'))
  })
  document.addEventListener('pointerdown', ev => {
    if (menuSettingsPanel.classList.contains('hidden')) return
    const target = ev.target as Node
    if (
      menuSettingsPanel.contains(target) ||
      menuSettingsBtn.contains(target)
    ) {
      return
    }
    setSettingsOpen(false)
  })
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') setSettingsOpen(false)
  })

  /** Leaves the game for the post's home screen (same as the menu's close button). */
  const leaveToHome = (ev: MouseEvent): void => {
    journeys.leave()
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
  }
  // Back from the menu: the Tomorrow card shows first when it is due.
  menuCloseBtn.addEventListener('click', ev => {
    tomorrow.maybeShowThen(tomorrow.isEligible(runsThisSession, false), ev, e =>
      leaveToHome(e ?? ev),
    )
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
  playMuteBtn.addEventListener('click', toggleMuteState)

  const exitPlayScreen = (): void => {
    journeys.leave()
    clearPendingGoalHud()
    clearHudRankUp()
    clearRevivePrompt()
    goStreakRowEl.classList.add('hidden')
    goChallengePillEl.classList.add('hidden')
    goSubscribeBtn.classList.add('hidden')
    engine?.stop()
    // Builder test runs return to the menu like any other run; "Back to Builder"
    // on the Game Over screen is the way back to the Builder.
    if (activeRunMode === 'shootout' && activeShootoutPost) {
      renderShootoutLandingView()
      showScreen('shootout')
      return
    }
    showScreen('menu')
    renderMenu()
  }
  playExitBtn.addEventListener('click', ev => {
    // Mid-run never shows the card; the Game Over screen is an exit point.
    const onGameOver = !gameoverOverlay.classList.contains('hidden')
    const eligible = onGameOver && tomorrow.isEligible(runsThisSession, false)
    // The card replaces the Game Over screen, so close it first.
    if (eligible) gameoverOverlay.classList.add('hidden')
    tomorrow.maybeShowThen(eligible, ev, exitPlayScreen)
  })

  openBuilderBtn.addEventListener('click', () => {
    journeys.interaction('open_builder')
    openBuilderScreen()
  })

  shootoutHomeBtn.addEventListener('click', () => {
    if (shootoutFromBrowse) {
      leaveBrowseShootout()
      return
    }
    showScreen('menu')
    setMenuTab('play')
    renderMenu()
  })

  shootoutMoreBtn.addEventListener('click', ev => {
    ev.stopPropagation()
    setShootoutMenuOpen(shootoutMoreMenu.classList.contains('hidden'))
  })
  shootoutEditBtn.addEventListener('click', () => {
    if (activeShootoutPost) startEditShootout(activeShootoutPost)
  })
  shootoutDeleteBtn.addEventListener('click', () => {
    if (activeShootoutPost) openDeleteConfirm(activeShootoutPost.id)
  })
  deleteCancelBtn.addEventListener('click', closeDeleteConfirm)
  deleteConfirmBtn.addEventListener('click', () => {
    void confirmDeleteShootout()
  })
  deleteConfirmModal.addEventListener('click', ev => {
    if (ev.target === deleteConfirmModal) closeDeleteConfirm()
  })
  shootoutUpdatedBtn.addEventListener('click', () => {
    const next = activeShootoutPost?.updatedVersion
    if (!next) return
    void fetchShootoutSummary(next.id)
      .then(summary => {
        activeShootoutPost = summary
        shootoutFromBrowse = summary.postId !== context?.postId
        renderShootoutLandingView()
        syncShootoutBackButton()
      })
      .catch(() => {
        if (next.postUrl)
          openShootoutPostThread(next.postUrl, 'updated version')
      })
  })
  document.addEventListener('pointerdown', ev => {
    const target = ev.target as Node
    if (
      !shootoutMoreMenu.classList.contains('hidden') &&
      !shootoutMoreMenu.contains(target) &&
      !shootoutMoreBtn.contains(target)
    ) {
      setShootoutMenuOpen(false)
    }
    if (!(target as HTMLElement).closest?.('.browse-card-wrap')) {
      for (const open of browseListEl.querySelectorAll('.browse-card-menu')) {
        open.classList.add('hidden')
      }
    }
  })

  shootoutThreadBtn.addEventListener('click', () => {
    journeys.interaction('open_thread')
    if (!activeShootoutPost) return
    openShootoutPostThread(
      activeShootoutPost.postUrl ??
        `https://www.reddit.com/comments/${activeShootoutPost.postId.replace(/^t3_/, '')}`,
      activeShootoutPost.title,
    )
  })

  shootoutPlayBtn.addEventListener('click', () => {
    journeys.interaction('play_shootout')
    audio.unlock()
    startPitchShootout('shootout')
  })

  shootoutRemixBtn.addEventListener('click', () => {
    openRemixBuilderScreen()
  })

  shootoutCopyCodeBtn.addEventListener('click', () => {
    if (!activeShootoutPost) return
    const code =
      activeShootoutPost.shareCode ??
      encodeRulesetCode(activeShootoutPost.ruleset)
    void navigator.clipboard?.writeText(code).catch(() => {})
    shootoutCopyCodeBtn.textContent = 'Copied ✓'
    window.setTimeout(() => {
      shootoutCopyCodeBtn.textContent = 'Copy code'
    }, 1500)
  })

  const builderCodeToggleBtn = document.getElementById(
    'builder-code-toggle-btn',
  ) as HTMLButtonElement
  const builderCodeRowEl = document.getElementById(
    'builder-code-row',
  ) as HTMLDivElement
  builderCodeToggleBtn.addEventListener('click', () => {
    const open = builderCodeRowEl.classList.toggle('hidden') === false
    builderCodeToggleBtn.setAttribute('aria-expanded', String(open))
    if (open) builderCodeInput.focus()
  })
  builderCodeLoadBtn.addEventListener('click', () => {
    handleLoadBuilderCode()
  })
  builderCodeInput.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') {
      ev.preventDefault()
      handleLoadBuilderCode()
    }
  })

  builderCancelBtn.addEventListener('click', () => {
    editingShootoutId = null
    editingOriginalHash = null
    if (activeShootoutPost) {
      renderShootoutLandingView()
      showScreen('shootout')
      return
    }
    showScreen('menu')
    setMenuTab('play')
    renderMenu()
  })

  const setBuilderTab = (group: BuilderGroup) => {
    builderState.activeGroup = group
    renderBuilderUI()
  }
  builderTabKeeperBtn.addEventListener('click', () => setBuilderTab('keeper'))
  builderTabGoalBtn.addEventListener('click', () => setBuilderTab('goal'))
  builderTabBallBtn.addEventListener('click', () => setBuilderTab('ball'))
  builderTabRulesBtn.addEventListener('click', () => setBuilderTab('rules'))

  builderNameInput.addEventListener('input', () => {
    builderState.name = builderNameInput.value
    builderState.customNameTouched = builderNameInput.value.trim().length > 0
    renderBuilderValidationAndGate()
  })

  builderRandomBtn.addEventListener('click', () => {
    builderState.ruleset = randomizeFunRuleset()
    builderState.verifiedRulesHash = null
    if (!builderState.customNameTouched) {
      builderNameInput.value = ''
    }
    renderBuilderUI()
  })

  builderTestBtn.addEventListener('click', () => {
    journeys.interaction('builder_test')
    audio.unlock()
    startPitchShootout('shootout_test')
  })

  builderPostBtn.addEventListener('click', ev => {
    void handlePublishShootoutClick(ev)
  })

  reviveAcceptBtn.addEventListener('click', () => {
    journeys.interaction('revive_used')
    void handleAcceptRevive()
  })
  reviveDeclineBtn.addEventListener('click', () => {
    handleDeclineRevive()
  })

  goPlayAgainBtn.addEventListener('click', () => {
    audio.unlock()
    startPitchShootout(activeRunMode)
  })

  goBackBuilderBtn.addEventListener('click', () => {
    clearPendingGoalHud()
    clearHudRankUp()
    clearRevivePrompt()
    goStreakRowEl.classList.add('hidden')
    goChallengePillEl.classList.add('hidden')
    goSubscribeBtn.classList.add('hidden')
    engine?.stop()
    renderBuilderUI()
    showScreen('builder')
  })

  // "Go to menu": back to the game menu.
  goViewStandingsBtn.addEventListener('click', ev => {
    const goToMenu = (): void => {
      clearPendingGoalHud()
      clearHudRankUp()
      clearRevivePrompt()
      goStreakRowEl.classList.add('hidden')
      goChallengePillEl.classList.add('hidden')
      goSubscribeBtn.classList.add('hidden')
      engine?.stop()
      showScreen('menu')
      setMenuTab('play')
      renderMenu()
    }
    const eligible = tomorrow.isEligible(runsThisSession, false)
    // The card replaces the Game Over screen, so close it first.
    if (eligible) gameoverOverlay.classList.add('hidden')
    tomorrow.maybeShowThen(eligible, ev, goToMenu)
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
    journeys.interaction('share_result')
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

  // The menu and the game never play the splash music, however the player got here
  // (a quick tap on the splash, "Open thread", a reload). They use the in-game crowd.
  audio.consumePendingOpeningFlag()
  consumeSkipOpening()
  audio.stopOpeningScreen()
  audio.enableConstantCrowd()

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (hiddenStartedMs === 0) hiddenStartedMs = performance.now()
      audio.pauseForHidden()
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
      audio.resumeAfterVisible()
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

  // The page is going away for good: end an open journey (best effort, never twice).
  window.addEventListener('pagehide', () => journeys.leave())
  window.addEventListener('beforeunload', () => {
    stopMenuHeaderLoop()
    stopLeagueCountdownTimer()
    stopRealtimeSubscription()
    engine?.stop()
    audio.stopOpeningScreen()
    audio.stopAmbientCrowd()
    clearPendingGoalHud()
    clearHudRankUp()
    clearRevivePrompt()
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
  startRealtimeSubscription()
}

function recordSyncedSnapshot(updatedAtMs: number, eventId?: string): void {
  if (updatedAtMs > lastSyncedAtMs) {
    lastSyncedAtMs = updatedAtMs
  }
  if (eventId) {
    seenRealtimeEventIds.add(eventId)
    if (seenRealtimeEventIds.size > 64) {
      const oldest = seenRealtimeEventIds.values().next().value
      if (oldest !== undefined) seenRealtimeEventIds.delete(oldest)
    }
  }
}

function startRealtimeSubscription(): void {
  const postId = context?.postId
  if (postId && realtimeChannel === null) {
    const channel = getPostRealtimeChannel(postId)
    try {
      connectRealtime<LiveScoreRealtimeMsg>({
        channel,
        onMessage: handleRealtimeScoreMessage,
      })
      realtimeChannel = channel
    } catch {
      // Realtime channel may be unavailable in offline local preview or restricted webviews.
    }
  }
  if (!globalRealtimeConnected) {
    try {
      connectRealtime<LiveScoreRealtimeMsg>({
        channel: GLOBAL_REALTIME_CHANNEL,
        onMessage: handleRealtimeScoreMessage,
      })
      globalRealtimeConnected = true
    } catch {
      // Non-blocking if global channel is unavailable.
    }
  }
}

function stopRealtimeSubscription(): void {
  if (realtimeChannel) {
    try {
      disconnectRealtime(realtimeChannel)
    } catch {
      // Ignore teardown errors on unload.
    }
    realtimeChannel = null
  }
  if (globalRealtimeConnected) {
    try {
      disconnectRealtime(GLOBAL_REALTIME_CHANNEL)
    } catch {
      // Ignore teardown errors on unload.
    }
    globalRealtimeConnected = false
  }
}

function handleRealtimeScoreMessage(msg: LiveScoreRealtimeMsg): void {
  if (!initLoaded || !msg) return
  if (!msg.eventId || seenRealtimeEventIds.has(msg.eventId)) return
  seenRealtimeEventIds.add(msg.eventId)
  if (seenRealtimeEventIds.size > 64) {
    const oldest = seenRealtimeEventIds.values().next().value
    if (oldest !== undefined) seenRealtimeEventIds.delete(oldest)
  }

  if (msg.type === 'market_update') {
    market.applyLive(msg.update)
    liveMatches.applyMarket(msg.update)
    return
  }

  if (msg.type === 'league_sync') {
    if (currentScreen === 'menu') {
      void refreshLeaderboardInBackground()
    }
    return
  }

  // Feeds "Also live today". Only stores the score; painting is batched there.
  if (msg.type === 'score_update' && msg.match) {
    liveMatches.applyLive(msg.match)
  }

  // A per-goal update (no standings attached) during a run played here. Our own goal is
  // already counted by the HUD, so it is skipped. A teammate's goal is shown live.
  if (
    msg.type === 'score_update' &&
    msg.teams.length === 0 &&
    currentScreen === 'play' &&
    (activeRunMode === 'classic' ||
      activeRunMode === 'league' ||
      activeRunMode === 'challenge')
  ) {
    const mine =
      activeRunToken !== null && msg.runTag === runTag(activeRunToken)
    if (!mine && msg.teamId === activeYourTeam.id) {
      const total =
        activeRunMode === 'league' ? (msg.teamDayGoals ?? 0) : msg.teamTotal
      runForeignTeamTotal = Math.max(runForeignTeamTotal ?? 0, total)
      updateBottomHud(false)
    }
    return
  }

  if (msg.updatedAtMs < lastSyncedAtMs) return
  lastSyncedAtMs = msg.updatedAtMs

  const merged = mergeRealtimeScoreUpdate(teams, leagueSnapshot, msg)
  teams = merged.teams
  leagueSnapshot = merged.league
  if (merged.league !== null) {
    leagueSnapshotAtMs = Date.now()
  }

  if (
    msg.type === 'score_update' &&
    (!msg.postId || msg.postId === context?.postId)
  ) {
    if (msg.players) players = msg.players
    if (msg.totalGoalsPlayers) totalGoalsPlayers = msg.totalGoalsPlayers
    if (msg.dailyPlayers) dailyPlayers = msg.dailyPlayers
  }

  const isGameOver = !gameoverOverlay.classList.contains('hidden')
  if (currentScreen === 'play') {
    if (isGameOver && isSubmittingScore) {
      return
    }
    syncActiveMatchPair()
    // A teammate finished a run: the refreshed team total also feeds the live HUD.
    if (
      activeRunMode === 'classic' ||
      activeRunMode === 'league' ||
      activeRunMode === 'challenge'
    ) {
      runForeignTeamTotal = Math.max(
        runForeignTeamTotal ?? 0,
        activeYourTeam.goals,
      )
    }
    if (pendingRealtimeHudId === null) {
      pendingRealtimeHudId = window.setTimeout(() => {
        pendingRealtimeHudId = null
        if (currentScreen !== 'play') return
        const onGameOver = !gameoverOverlay.classList.contains('hidden')
        updateBottomHud(onGameOver)
        if (onGameOver) {
          updateGameOverLeagueLine(0, 0)
        }
        renderSidePanels()
      }, 0)
    }
    return
  }

  syncActiveMatchPair()
  if (currentScreen === 'menu') {
    renderMenu()
  } else {
    renderSidePanels()
  }
}

async function loadInitialData(): Promise<void> {
  if (isLoadingInit) return
  isLoadingInit = true
  menuRetryBtn.disabled = true
  menuErrorRow.classList.add('hidden')
  try {
    const data: GameInitRsp = await fetchInit()
    initLoaded = true
    userAvatarUrl = data.avatarUrl ?? null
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
    if (
      data.playInfoDismissed ||
      userDismissedPlayInfo ||
      readPlayInfoDismissed()
    ) {
      hidePlayInfoBanner()
      markPlayInfoDismissed()
      if (
        userDismissedPlayInfo &&
        !data.playInfoDismissed &&
        username !== null
      ) {
        void fetchDismissPlayInfo().catch(() => {})
      }
    }
    syncLeagueSnapshot(data.league)
    streakSummary = data.streak ?? null
    challengeSummary = data.challenge ?? null
    creatorShootoutStats = data.creatorStats ?? null
    activeShootoutPost = data.shootoutPost ?? null
    ownShootoutPost = activeShootoutPost
    recordSyncedSnapshot(data.updatedAtMs)
    checkTeamRewards()

    syncActiveMatchPair()
    renderMenu()
    // The menu (or shootout screen) is now interactive.
    journeys.appReady()
    void tomorrow.load()
    market.setTeamSlug(pickedTeam?.slug ?? null)
    void market.refreshMine().then(renderFpChip)
    void loadPredictionEntry()

    if (activeShootoutPost) {
      renderShootoutLandingView()
      showScreen('shootout')
    } else if (username !== null && pickedTeam === null) {
      // Logged-in user with no saved team must pick one before play starts.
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

const STREAK_FX_DAYS: readonly number[] = [7, 14, 30]
const FX_SEEN_PREFIX = 'pawnalty-fx-seen:'

/** Plays star and ring moments when the picked team gained them since last seen. */
function checkTeamRewards(): void {
  if (!pickedTeam) return
  const team = teams.find(t => t.id === pickedTeam?.slug)
  if (!team) return
  const stars = team.stars ?? 0
  const tier = getMilestoneRing(team.lifetimeGoals ?? 0)
  const key = `${FX_SEEN_PREFIX}${pickedTeam.slug}`
  let seen: string | null = null
  try {
    seen = window.localStorage.getItem(key)
    window.localStorage.setItem(key, `${stars}|${tier.tier}`)
  } catch {
    return
  }
  // First sight only records the baseline.
  if (seen === null) return
  const [seenStars = '0', seenTier = 'none'] = seen.split('|')
  if (stars > Number(seenStars)) {
    rewardFx.play({
      kind: 'star',
      value: stars,
      label: `${team.name} won a star`,
    })
  }
  if (tier.tier !== seenTier && tier.tier !== 'none') {
    rewardFx.play({kind: 'ring', label: 'Ring upgraded'})
  }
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
    tomorrow.updateChip()
  }, 60_000)
}

function setPlayMode(mode: 'classic' | 'league'): void {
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
  leaguePredictorsEl.classList.toggle('hidden', !isLeague)
  if (isLeague) loadTopPredictors()
  renderMenu()
}

const leaguePredictorsEl = byId('league-predictors')

/** Weekly Top Predictors under the league table (FP won this season). */
function loadTopPredictors(): void {
  if (!FEATURES.market) return
  void fetchMarketTop()
    .then(rsp => renderTopPredictors(leaguePredictorsEl, rsp.season, rsp.top))
    .catch(() => {})
}

function renderPlayModeCard(): void {
  const yourTeam = getYourTeamStanding()
  // Daily twist and Create Shootout belong to Classic only.
  playExtrasEl.classList.toggle('hidden', selectedPlayMode === 'league')
  // "Also live today" belongs to League only, and the Tomorrow chip is Classic only.
  alsoLiveEl.classList.toggle('hidden', selectedPlayMode !== 'league')
  tomorrow.setChipMode(selectedPlayMode)
  syncLiveMatchesActive()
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
  syncMatchCardStreak()
}

/** Puts the streak pill next to the team name on the match card under "Play a match". */
function syncMatchCardStreak(): void {
  const title = matchCardsList.querySelector<HTMLElement>(
    '.play-solo-title, .league-match-title',
  )
  if (!title) return
  let row = title.parentElement
  if (!row?.classList.contains('match-title-row')) {
    row = document.createElement('div')
    row.className = 'match-title-row'
    title.replaceWith(row)
    row.append(title)
  }
  let pill = row.querySelector<HTMLElement>('.match-streak-pill')
  if (!pill) {
    pill = document.createElement('span')
    pill.className = 'streak-pill match-streak-pill hidden'
    row.append(pill)
  }
  renderStreakBadgeEl(pill, initLoaded ? streakSummary : null)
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
  menuSettingsBtn.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><title>Settings</title><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01A1.7 1.7 0 0 0 10.2 3.1V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03Z"/></svg>`
  menuCloseBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round"><title>Close</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
  playExitBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1a2a6b" stroke-width="3" stroke-linecap="round"><title>Exit</title><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
  goShareBtn.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2a3fbf" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><title>Share score</title><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`
  updatePlayMuteIcon()
}

function renderMuteSvg(strokeColor: string, muted: boolean): string {
  return muted
    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><title>Unmute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="${strokeColor}"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`
    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${strokeColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><title>Mute</title><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="${strokeColor}"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
}

function updatePlayMuteIcon(): void {
  const muted = audio.isMuted()
  const label = muted ? 'Unmute sound' : 'Mute sound'
  playMuteBtn.setAttribute('aria-pressed', String(muted))
  playMuteBtn.setAttribute('aria-label', label)
  playMuteBtn.innerHTML = renderMuteSvg('#1a2a6b', muted)

  menuMuteBtn.setAttribute('aria-pressed', String(muted))
  menuMuteBtn.setAttribute('aria-label', label)
  menuMuteBtn.innerHTML = renderMuteSvg('#ffffff', muted)
}

function showScreen(screen: AppScreen): void {
  currentScreen = screen
  screenMenu.classList.toggle('hidden', screen !== 'menu')
  screenPicker.classList.toggle('hidden', screen !== 'picker')
  screenPlay.classList.toggle('hidden', screen !== 'play')
  screenShootout.classList.toggle('hidden', screen !== 'shootout')
  screenBuilder.classList.toggle('hidden', screen !== 'builder')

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
  syncLiveMatchesActive()
  if (screen === 'play') showFirstShotHint()
  else hideFirstShotHint(false)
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
  tabBrowseBtn.classList.toggle('is-active', tab === 'browse')

  panelResults.classList.toggle('hidden', tab !== 'results')
  panelPlay.classList.toggle('hidden', tab !== 'play')
  panelStandings.classList.toggle('hidden', tab !== 'standings')
  panelBrowse.classList.toggle('hidden', tab !== 'browse')
  syncLiveMatchesActive()

  if (tab === 'browse') {
    void loadBrowseShootouts(selectedBrowseSort, browsePage)
    prefetchBrowseSorts()
    return
  }
  if (initLoaded) {
    void refreshLeaderboardInBackground()
  }
}

function setBrowseSort(sort: ShootoutBrowseSort): void {
  selectedBrowseSort = sort
  browseSortHotBtn.classList.toggle('is-active', sort === 'hot')
  browseSortNewBtn.classList.toggle('is-active', sort === 'new')
  browseSortBrutalBtn.classList.toggle('is-active', sort === 'brutal')
  browseSortHotBtn.setAttribute('aria-pressed', `${sort === 'hot'}`)
  browseSortNewBtn.setAttribute('aria-pressed', `${sort === 'new'}`)
  browseSortBrutalBtn.setAttribute('aria-pressed', `${sort === 'brutal'}`)
  void loadBrowseShootouts(sort, 1)
}

const SKIP_OPENING_STORAGE_KEY = 'pawnalty-skip-opening-until'

/** True when the player just opened another post from inside the game. */
function consumeSkipOpening(): boolean {
  try {
    const until = Number(localStorage.getItem(SKIP_OPENING_STORAGE_KEY) ?? 0)
    localStorage.removeItem(SKIP_OPENING_STORAGE_KEY)
    return Number.isFinite(until) && until > Date.now()
  } catch {
    return false
  }
}

function openShootoutPostThread(url: string, title: string): void {
  // Arriving by "Open thread" is not arriving from the splash: no opening music there.
  audio.stopOpeningScreen()
  audio.setPendingOpeningFlag(false)
  try {
    localStorage.setItem(SKIP_OPENING_STORAGE_KEY, `${Date.now() + 20_000}`)
  } catch {
    // Storage can be blocked in embedded webviews.
  }
  if (typeof (globalThis as {devvit?: unknown}).devvit === 'undefined') {
    window.location.assign(url)
    return
  }
  try {
    navigateTo(url)
  } catch {
    safeShowToast(`Open ${title}`)
  }
}

/** The shootout tied to the post that is open, restored when leaving a Browse shootout. */
let ownShootoutPost: ShootoutSummary | null = null
/** True while a Browse shootout is played in place inside this post. */
let shootoutFromBrowse = false
let browseScrollTopBeforeOpen = 0
let browseOpenSeq = 0

function syncShootoutBackButton(): void {
  shootoutHomeBtn.textContent = shootoutFromBrowse ? '‹ Browse' : 'All modes ›'
  shootoutThreadBtn.classList.toggle('hidden', !shootoutFromBrowse)
}

/** Plays a Browse shootout in place: same challenge screen and leaderboard, no new post. */
function openBrowseShootoutItem(item: ShootoutBrowseItem): void {
  if (item.postId === context?.postId) {
    // Already inside this shootout's own post.
    if (ownShootoutPost) {
      activeShootoutPost = ownShootoutPost
      shootoutFromBrowse = false
      renderShootoutLandingView()
      syncShootoutBackButton()
      showScreen('shootout')
      return
    }
  }
  const seq = ++browseOpenSeq
  browseScrollTopBeforeOpen = menuBodyEl.scrollTop
  void fetchShootoutSummary(item.id)
    .then(summary => {
      if (seq !== browseOpenSeq) return
      activeShootoutPost = summary
      shootoutFromBrowse = true
      renderShootoutLandingView()
      syncShootoutBackButton()
      showScreen('shootout')
    })
    .catch(() => {
      if (seq !== browseOpenSeq) return
      // Could not load it in place: fall back to opening its post.
      openShootoutPostThread(item.postUrl, item.title)
    })
}

/** Back from an in-place Browse shootout to Browse, keeping the scroll position. */
function leaveBrowseShootout(): void {
  shootoutFromBrowse = false
  activeShootoutPost = ownShootoutPost
  syncShootoutBackButton()
  showScreen('menu')
  setMenuTab('browse')
  renderMenu()
  const restore = () => {
    menuBodyEl.scrollTop = browseScrollTopBeforeOpen
  }
  restore()
  window.setTimeout(restore, 60)
}

function renderBrowseSection(emptyMsg: string): void {
  renderBrowseList(
    browseListEl,
    browseItems,
    emptyMsg,
    openBrowseShootoutItem,
    (item, action) => {
      if (action === 'delete') {
        openDeleteConfirm(item.id)
        return
      }
      // Editing needs the full ruleset, so load it first.
      void fetchShootoutSummary(item.id)
        .then(summary => {
          activeShootoutPost = summary
          shootoutFromBrowse = summary.postId !== context?.postId
          browseScrollTopBeforeOpen = menuBodyEl.scrollTop
          startEditShootout(summary)
        })
        .catch(() => safeShowToast('Could not open this shootout.'))
    },
  )
  browsePrevBtn.disabled = browsePage <= 1
  browseNextBtn.disabled = !browseHasMore
  browsePageLabelEl.textContent = `Page ${browsePage}`
  // Paging controls appear only when there is more than one page to move through.
  browsePagerEl.classList.toggle('hidden', browsePage === 1 && !browseHasMore)
}

type BrowseCacheEntry = {rsp: ShootoutBrowseRsp; atMs: number}
const browseCache = new Map<string, BrowseCacheEntry>()
const BROWSE_FRESH_MS = 15_000

function browseEmptyMessage(sort: ShootoutBrowseSort): string {
  return sort === 'hot'
    ? 'No custom Shootouts played today yet — create or play one!'
    : sort === 'brutal'
      ? 'No Brutal Shootouts (<10% clear rate after 10+ tries) yet.'
      : 'No custom Shootouts published yet — tap + Create Shootout!'
}

function applyBrowseResponse(
  sort: ShootoutBrowseSort,
  page: number,
  rsp: ShootoutBrowseRsp,
): void {
  selectedBrowseSort = rsp.sort
  browsePage = rsp.page
  browseHasMore = rsp.hasMore
  browseItems = rsp.items
  browseLoadedKey = `${sort}:${page}`
  renderBrowseSection(browseEmptyMessage(sort))
}

/** Warms the cache for every sort so switching tabs is instant. */
function prefetchBrowseSorts(): void {
  for (const sort of ['hot', 'new', 'brutal'] as const) {
    if (sort === selectedBrowseSort) continue
    const key = `${sort}:1`
    const hit = browseCache.get(key)
    if (hit && Date.now() - hit.atMs < BROWSE_FRESH_MS) continue
    void fetchBrowseShootouts(sort, 1)
      .then(rsp => {
        browseCache.set(key, {rsp, atMs: Date.now()})
      })
      .catch(() => {})
  }
}

async function loadBrowseShootouts(
  sort: ShootoutBrowseSort,
  page: number,
): Promise<void> {
  const reqId = ++browseReqSeq
  const nextKey = `${sort}:${page}`
  const cached = browseCache.get(nextKey)
  if (cached) {
    // Show what we have right away, then refresh quietly if it is getting old.
    applyBrowseResponse(sort, page, cached.rsp)
    if (Date.now() - cached.atMs < BROWSE_FRESH_MS) return
  } else if (browseLoadedKey !== nextKey) {
    renderRowsSkeleton(browseListEl, 4)
    browsePagerEl.classList.add('hidden')
  }
  try {
    const rsp = await fetchBrowseShootouts(sort, page)
    browseCache.set(nextKey, {rsp, atMs: Date.now()})
    if (reqId !== browseReqSeq) return
    applyBrowseResponse(sort, page, rsp)
  } catch (err) {
    if (cached) return
    if (reqId !== browseReqSeq) return
    browseItems = []
    browseHasMore = false
    const msg =
      err instanceof Error ? err.message : 'Unable to load Shootouts right now.'
    renderBrowseSection(msg)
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
    if (rsp.streak) streakSummary = rsp.streak
    if (rsp.challenge) challengeSummary = rsp.challenge
    recordSyncedSnapshot(rsp.updatedAtMs)

    syncActiveMatchPair()
    renderMenu()
  } catch {
    // Keep displaying the previous data silently if a background refresh fails.
  }
}

function handleMenuPlayClick(): void {
  audio.unlock()
  startPitchShootout(selectedPlayMode)
}

function handleMenuChallengeClick(): void {
  audio.unlock()
  startPitchShootout('challenge')
}

function enrichBadgeWithTeamMeta<
  T extends Pick<PickedTeam, 'name' | 'color' | 'accent' | 'crestStyle'> & {
    iconUrl?: string | null
  },
>(team: T, slug: string): T & {stars?: number; lifetimeGoals?: number} {
  const standing = teams.find(t => t.id === slug)
  if (!standing) return team
  return {
    ...team,
    ...(standing.stars !== undefined ? {stars: standing.stars} : {}),
    ...(standing.lifetimeGoals !== undefined
      ? {lifetimeGoals: standing.lifetimeGoals}
      : {}),
  }
}

function renderStreakBadgeEl(
  el: HTMLElement,
  summary: StreakSummary | null,
): void {
  if (!summary || username === null) {
    el.classList.add('hidden')
    el.textContent = ''
    return
  }
  const hasFreeze = summary.freezeJustUsed || summary.freezeProtected
  el.textContent = `🔥 ${summary.count}${hasFreeze ? ' ❄️' : ''}`
  el.classList.toggle('is-frozen', hasFreeze)
  el.title = hasFreeze
    ? 'Weekly freeze active — missed day protected!'
    : summary.revives > 0
      ? `${summary.revives} revive${summary.revives === 1 ? '' : 's'} ready`
      : 'Consecutive UTC days played'
  el.classList.remove('hidden')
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
    showNumber(menuResTotalEl, 'menu|total', userTotalGoals, formatFullGoals)
  }
  const bestText = `${personalBest}`
  if (lastMenuBestText !== bestText) {
    lastMenuBestText = bestText
    showNumber(menuResBestEl, 'menu|best', personalBest)
  }

  syncActiveMatchPair()
  renderMenuTeamCard()
  renderCreatorStatsStrip(menuCreatorStatsEl, creatorShootoutStats)
  renderPlayModeCard()
  renderChallengeCard(
    challengeCardSlotEl,
    challengeSummary,
    username !== null,
    handleMenuChallengeClick,
  )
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
    teamMvpUsername: leagueSnapshot?.honours?.teamMvpUsername ?? null,
    emptyMessage: 'No goals scored yet — tap Play to kick off!',
  })
  renderPersonalLeaderboard(resultsMaxListEl, players, teams, {
    currentUsername: username,
    currentUserRank: userRank,
    currentUserBest: personalBest,
    currentUserTeamId: pickedTeam?.slug ?? null,
    teamMvpUsername: leagueSnapshot?.honours?.teamMvpUsername ?? null,
    emptyMessage: 'No streaks posted yet — tap Play to kick off!',
  })
  renderSidePanels()
  tomorrow.updateChip()
  market.setTeamSlug(pickedTeam?.slug ?? null)
  if (selectedStandingsView === 'league') loadTopPredictors()
  renderFpChip()
}

/** Header FP chip: shows the balance, or the guest invite. */
function renderFpChip(): void {
  if (!FEATURES.market || !initLoaded) {
    menuFpChip.classList.add('hidden')
    return
  }
  menuFpChip.classList.remove('hidden')
  menuFpChip.classList.toggle('is-guest', username === null)
  if (username === null) {
    menuFpChip.textContent = 'FP — Log in to earn'
    return
  }
  const balance = market.getBalance()
  menuFpChip.textContent =
    balance === null ? 'FP — Play to earn' : `FP ${balance}`
}

/** Guests get one real match to open the prediction sheet read-only. */
async function loadPredictionEntry(): Promise<void> {
  if (!FEATURES.market || username !== null) return
  try {
    const rsp = await fetchMatchesToday(0, 6)
    const row = rsp.rows.find(r => r.teamB !== null) ?? null
    market.setEntryMatch(
      row?.id ?? null,
      row?.teamB ? `${row.teamA.name} vs ${row.teamB.name}` : '',
    )
  } catch {
    market.setEntryMatch(null, '')
  }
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
    teamMvpUsername: leagueSnapshot?.honours?.teamMvpUsername ?? null,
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
  const enriched = pickedTeam
    ? enrichBadgeWithTeamMeta(pickedTeam, pickedTeam.slug)
    : null
  const key = !initLoaded
    ? 'loading'
    : username === null
      ? 'guest'
      : enriched
        ? `picked|${enriched.slug}|${enriched.name}|${enriched.color}|${enriched.accent}|${enriched.crestStyle}|${enriched.iconUrl ?? ''}|${enriched.stars ?? 0}|${enriched.lifetimeGoals ?? 0}`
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

  if (enriched) {
    menuTeamBadge.replaceChildren(createTeamBadgeElement(enriched, 30))
    menuTeamLabel.textContent = 'Playing for'
    menuTeamName.textContent = enriched.name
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
// Shootout Landing & Custom Builder
// ---------------------------------------------------------------------------
function renderShootoutLandingView(): void {
  if (!activeShootoutPost) return
  renderShootoutLanding(
    activeShootoutPost,
    {
      titleEl: shootoutTitleEl,
      creatorEl: shootoutCreatorEl,
      diffBadgeEl: shootoutDiffBadgeEl,
      remixMetaEl: shootoutRemixMetaEl,
      rulesLineEl: shootoutRulesLineEl,
      shareCodeEl: shootoutShareCodeEl,
      clearRateEl: shootoutClearRateEl,
      creatorBestEl: shootoutCreatorBestEl,
      yourBestEl: shootoutYourBestEl,
      lbListEl: shootoutLbListEl,
    },
    username !== null,
  )
  syncShootoutManageUI(activeShootoutPost)
}

/** "⋯" menu, "Updated version available" banner and the deleted state of the shootout screen. */
function syncShootoutManageUI(so: ShootoutSummary): void {
  const deleted = so.deleted === true
  shootoutMoreBtn.classList.toggle('hidden', !so.canManage || deleted)
  if (deleted || !so.canManage) setShootoutMenuOpen(false)
  shootoutHeroEl.classList.toggle('is-deleted', deleted)
  screenShootout.classList.toggle('is-deleted', deleted)
  shootoutDeletedMsgEl.classList.toggle('hidden', !deleted)
  if (deleted) {
    shootoutTitleEl.textContent = 'This shootout was deleted'
    shootoutCreatorEl.textContent = ''
  }
  const updated = so.updatedVersion
  shootoutUpdatedBannerEl.classList.toggle('hidden', !updated || deleted)
}

function setShootoutMenuOpen(open: boolean): void {
  shootoutMoreMenu.classList.toggle('hidden', !open)
  shootoutMoreBtn.setAttribute('aria-expanded', String(open))
}

// ---------------------------------------------------------------------------
// Edit and delete your own shootout (creator and mods; the server checks again)
// ---------------------------------------------------------------------------
/** Set while the Builder is editing an existing shootout instead of creating one. */
let editingShootoutId: string | null = null
/** Hash of the rules being edited; unchanged rules can be saved without a new Test clear. */
let editingOriginalHash: string | null = null
let pendingDeleteId: string | null = null
let isDeleting = false

function openEditBuilderFor(so: ShootoutSummary): void {
  editingShootoutId = so.id
  editingOriginalHash = hashRuleset(so.ruleset)
  builderState.ruleset = structuredClone(so.ruleset)
  builderState.parentId = null
  builderState.parentCreator = null
  builderState.verifiedRulesHash = editingOriginalHash
  builderState.customNameTouched = true
  builderState.name = so.title
  builderNameInput.value = so.title
  builderCodeInput.value = ''
  builderCodeErrEl.textContent = ''
  builderCodeErrEl.classList.add('hidden')
  renderBuilderUI()
  showScreen('builder')
}

function startEditShootout(so: ShootoutSummary): void {
  setShootoutMenuOpen(false)
  openEditBuilderFor(so)
}

function openDeleteConfirm(shootoutId: string): void {
  setShootoutMenuOpen(false)
  pendingDeleteId = shootoutId
  deleteModalErrorEl.classList.add('hidden')
  deleteConfirmModal.classList.remove('hidden')
}

function closeDeleteConfirm(): void {
  if (isDeleting) return
  pendingDeleteId = null
  deleteConfirmModal.classList.add('hidden')
}

async function confirmDeleteShootout(): Promise<void> {
  if (!pendingDeleteId || isDeleting) return
  const id = pendingDeleteId
  isDeleting = true
  deleteConfirmBtn.disabled = true
  try {
    await fetchDeleteShootout(id)
    browseCache.clear()
    pendingDeleteId = null
    deleteConfirmModal.classList.add('hidden')
    safeShowToast({text: 'Shootout deleted', appearance: 'success'})
    if (activeShootoutPost && activeShootoutPost.id === id) {
      // The post link now shows the deleted state; a Browse shootout returns to Browse.
      if (shootoutFromBrowse) {
        leaveBrowseShootout()
      } else {
        activeShootoutPost = {...activeShootoutPost, deleted: true}
        ownShootoutPost = activeShootoutPost
        renderShootoutLandingView()
      }
    }
    if (!panelBrowse.classList.contains('hidden')) {
      void loadBrowseShootouts(selectedBrowseSort, 1)
    }
  } catch (err) {
    deleteModalErrorEl.textContent =
      err instanceof Error ? err.message : 'Could not delete this shootout.'
    deleteModalErrorEl.classList.remove('hidden')
  } finally {
    isDeleting = false
    deleteConfirmBtn.disabled = false
  }
}

/** Saves an edit: overwrites in place, or publishes v2 when others have played. */
async function handleSaveShootoutEdit(): Promise<void> {
  if (!editingShootoutId || builderState.isPosting) return
  const resolved = resolveBuilderDisplayName(builderState)
  if (resolved.error) {
    renderBuilderValidationAndGate()
    return
  }
  builderState.isPosting = true
  renderBuilderValidationAndGate()
  try {
    const rsp = await fetchEditShootout({
      shootoutId: editingShootoutId,
      name: resolved.displayName,
      ruleset: builderState.ruleset,
    })
    browseCache.clear()
    editingShootoutId = null
    editingOriginalHash = null
    builderState.verifiedRulesHash = null
    builderState.customNameTouched = false
    builderState.name = ''
    builderNameInput.value = ''
    activeShootoutPost = rsp.shootout
    shootoutFromBrowse = rsp.shootout.postId !== context?.postId
    if (!shootoutFromBrowse) ownShootoutPost = rsp.shootout
    renderShootoutLandingView()
    syncShootoutBackButton()
    showScreen('shootout')
    safeShowToast({
      text:
        rsp.mode === 'new_version'
          ? 'Posted as a new version'
          : 'Shootout updated',
      appearance: 'success',
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to save changes.'
    builderNameErrEl.textContent = msg
    builderNameErrEl.classList.remove('hidden')
    safeShowToast(msg)
  } finally {
    builderState.isPosting = false
    renderBuilderValidationAndGate()
  }
}

function renderBuilderValidationAndGate(): void {
  const resolved = resolveBuilderDisplayName(builderState)
  if (builderState.parentId && builderState.parentCreator) {
    builderRemixBannerEl.textContent = `Remixing u/${builderState.parentCreator}'s Shootout`
    builderRemixBannerEl.classList.remove('hidden')
  } else {
    builderRemixBannerEl.textContent = ''
    builderRemixBannerEl.classList.add('hidden')
  }
  builderSummaryLineEl.textContent = summarizeRuleset(builderState.ruleset)
  builderCurrentCodeEl.textContent = `Share code: ${encodeRulesetCode(builderState.ruleset)}`
  builderNameInput.placeholder = `Auto: ${resolved.displayName}`
  builderNameErrEl.textContent = resolved.error ?? ''
  builderNameErrEl.classList.toggle('hidden', !resolved.error)

  const currentHash = hashRuleset(builderState.ruleset)
  // Editing: the original rules can be saved as they are; changed rules need a Test clear.
  const isVerified =
    (builderState.verifiedRulesHash !== null &&
      builderState.verifiedRulesHash === currentHash) ||
    (editingShootoutId !== null && currentHash === editingOriginalHash)

  if (editingShootoutId !== null) {
    builderRemixBannerEl.textContent = 'Editing your Shootout'
    builderRemixBannerEl.classList.remove('hidden')
  }

  if (username === null) {
    builderClearGateEl.textContent = 'Log in to verify and post your Shootout.'
    builderClearGateEl.classList.remove('is-unlocked')
  } else if (isVerified) {
    builderClearGateEl.textContent = 'Cleared ✓ — ready to post!'
    builderClearGateEl.classList.add('is-unlocked')
  } else {
    builderClearGateEl.textContent = `Clear target (${builderState.ruleset.rules.target}) once in Test to unlock Post.`
    builderClearGateEl.classList.remove('is-unlocked')
  }

  builderPostBtn.disabled =
    builderState.isPosting ||
    username === null ||
    !isVerified ||
    Boolean(resolved.error)
  builderPostBtn.textContent = builderState.isPosting
    ? editingShootoutId !== null
      ? 'Saving...'
      : 'Posting...'
    : editingShootoutId !== null
      ? 'Save changes'
      : builderState.parentId
        ? 'Post Remix'
        : 'Post Shootout'
}

function renderBuilderUI(): void {
  const tabs: Array<[BuilderGroup, HTMLButtonElement]> = [
    ['keeper', builderTabKeeperBtn],
    ['goal', builderTabGoalBtn],
    ['ball', builderTabBallBtn],
    ['rules', builderTabRulesBtn],
  ]
  for (const [group, btn] of tabs) {
    const active = builderState.activeGroup === group
    btn.classList.toggle('is-active', active)
    btn.setAttribute('aria-selected', `${active}`)
  }

  renderBuilderKnobs(builderKnobsBodyEl, builderState, nextRuleset => {
    const prevHash = hashRuleset(builderState.ruleset)
    const nextHash = hashRuleset(nextRuleset)
    builderState.ruleset = nextRuleset
    if (prevHash !== nextHash) {
      builderState.verifiedRulesHash = null
    }
    renderBuilderUI()
  })
  renderBuilderValidationAndGate()
}

function handleLoadBuilderCode(): void {
  const raw = builderCodeInput.value.trim()
  if (!raw) {
    builderCodeErrEl.textContent = 'Paste a PWN-... share code to load.'
    builderCodeErrEl.classList.remove('hidden')
    return
  }
  const decoded = decodeRulesetCode(raw)
  if (!decoded.ok) {
    builderCodeErrEl.textContent = decoded.error
    builderCodeErrEl.classList.remove('hidden')
    return
  }
  builderCodeErrEl.textContent = ''
  builderCodeErrEl.classList.add('hidden')
  builderState.ruleset = decoded.ruleset
  builderState.verifiedRulesHash = null
  renderBuilderUI()
  safeShowToast({text: 'Share code loaded!', appearance: 'success'})
}

function openBuilderScreen(): void {
  editingShootoutId = null
  editingOriginalHash = null
  builderState.parentId = null
  builderState.parentCreator = null
  builderCodeErrEl.textContent = ''
  builderCodeErrEl.classList.add('hidden')
  if (builderState.name !== builderNameInput.value) {
    builderNameInput.value = builderState.name
  }
  renderBuilderUI()
  showScreen('builder')
}

function openRemixBuilderScreen(): void {
  if (!activeShootoutPost) return
  editingShootoutId = null
  editingOriginalHash = null
  builderState.ruleset = structuredClone(activeShootoutPost.ruleset)
  builderState.parentId = activeShootoutPost.id
  builderState.parentCreator = activeShootoutPost.creatorUsername
  builderState.verifiedRulesHash = null
  builderState.customNameTouched = false
  builderState.name = ''
  builderNameInput.value = ''
  builderCodeInput.value = ''
  builderCodeErrEl.textContent = ''
  builderCodeErrEl.classList.add('hidden')
  renderBuilderUI()
  showScreen('builder')
}

async function handlePublishShootoutClick(ev: MouseEvent): Promise<void> {
  if (builderState.isPosting || username === null) return
  journeys.interaction('post_shootout')
  if (editingShootoutId !== null) {
    const changed = hashRuleset(builderState.ruleset) !== editingOriginalHash
    if (
      changed &&
      builderState.verifiedRulesHash !== hashRuleset(builderState.ruleset)
    ) {
      renderBuilderValidationAndGate()
      return
    }
    await handleSaveShootoutEdit()
    return
  }
  const resolved = resolveBuilderDisplayName(builderState)
  if (resolved.error) {
    renderBuilderValidationAndGate()
    return
  }
  const currentHash = hashRuleset(builderState.ruleset)
  if (builderState.verifiedRulesHash !== currentHash) {
    renderBuilderValidationAndGate()
    return
  }

  builderState.isPosting = true
  renderBuilderValidationAndGate()
  try {
    const allowed = await safeCanRunAsUser(ev)
    if (!allowed) {
      const msg = 'Allow post permission to publish your Shootout.'
      builderNameErrEl.textContent = msg
      builderNameErrEl.classList.remove('hidden')
      safeShowToast(msg)
      return
    }
    const rsp = await fetchCreateShootout({
      name: resolved.displayName,
      ruleset: builderState.ruleset,
      ...(builderState.parentId ? {parentId: builderState.parentId} : {}),
    })
    activeShootoutPost = rsp.shootout
    creatorShootoutStats = {
      count: (creatorShootoutStats?.count ?? 0) + 1,
      totalAttempts: creatorShootoutStats?.totalAttempts ?? 0,
      totalClears: creatorShootoutStats?.totalClears ?? 0,
      latestTitle: rsp.shootout.title,
    }
    builderState.verifiedRulesHash = null
    builderState.customNameTouched = false
    builderState.name = ''
    builderState.parentId = null
    builderState.parentCreator = null
    builderNameInput.value = ''
    builderCodeInput.value = ''
    renderMenu()
    renderShootoutLandingView()
    showScreen('shootout')
    safeShowToast({text: 'Shootout posted!', appearance: 'success'})
    if (rsp.postUrl) {
      if (typeof (globalThis as {devvit?: unknown}).devvit === 'undefined') {
        window.location.assign(rsp.postUrl)
        return
      }
      try {
        navigateTo(rsp.postUrl)
      } catch {
        // Keep user on local landing view if host navigation is unavailable.
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to post Shootout.'
    builderNameErrEl.textContent = msg
    builderNameErrEl.classList.remove('hidden')
    safeShowToast(msg)
  } finally {
    builderState.isPosting = false
    renderBuilderValidationAndGate()
  }
}

// ---------------------------------------------------------------------------
// Play & Game Over
// ---------------------------------------------------------------------------
function requestRunTokenWithRetry(
  runSeq: number,
  mode: PlayMode,
  twistId?: NonNullable<ChallengeSummary['twist']['id']>,
  ruleset?: RulesetV1,
  shootoutId?: string,
): Promise<string | null> {
  return fetchStartRun(mode, twistId, ruleset, shootoutId)
    .then(rsp => {
      if (runSeq === activeRunSeq) {
        activeRunToken = rsp.runToken
        activeRunRevivesAvailable = rsp.revivesAvailable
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
          void fetchStartRun(mode, twistId, ruleset, shootoutId)
            .then(rsp => {
              if (runSeq === activeRunSeq) {
                activeRunToken = rsp.runToken
                activeRunRevivesAvailable = rsp.revivesAvailable
              }
              resolve(rsp.runToken)
            })
            .catch(() => resolve(null))
        }, 350)
      })
    })
}

function clearRevivePrompt(): void {
  if (reviveCountdownTimerId !== null) {
    window.clearInterval(reviveCountdownTimerId)
    reviveCountdownTimerId = null
  }
  isResolvingRevive = false
  reviveAcceptBtn.disabled = false
  reviveDeclineBtn.disabled = false
  reviveOverlayEl.classList.add('hidden')
}

function showRevivePrompt(): void {
  clearRevivePrompt()
  const totalMs = STREAK_TUNING.revivePromptSeconds * 1000
  reviveDeadlineMs = Date.now() + totalMs
  reviveAcceptBtn.textContent = `Revive (${activeRunRevivesAvailable} left)`
  reviveCountdownBadgeEl.textContent = `${STREAK_TUNING.revivePromptSeconds}s`
  reviveTimerFillEl.style.width = '100%'
  reviveOverlayEl.classList.remove('hidden')

  reviveCountdownTimerId = window.setInterval(() => {
    const leftMs = Math.max(0, reviveDeadlineMs - Date.now())
    const leftSec = Math.ceil(leftMs / 1000)
    reviveCountdownBadgeEl.textContent = `${leftSec}s`
    reviveTimerFillEl.style.width = `${Math.round((leftMs / totalMs) * 100)}%`
    if (leftMs <= 0) {
      handleDeclineRevive()
    }
  }, 100)
}

async function handleAcceptRevive(): Promise<void> {
  if (isResolvingRevive || usedReviveInRun) return
  isResolvingRevive = true
  reviveAcceptBtn.disabled = true
  reviveDeclineBtn.disabled = true
  try {
    const runToken =
      activeRunToken ??
      (activeRunTokenPromise !== null ? await activeRunTokenPromise : null)
    if (!runToken) {
      throw new Error('Could not verify run token offline.')
    }
    const rsp = await fetchConsumeRevive(runToken)
    usedReviveInRun = true
    rewardFx.play({kind: 'revive', urgent: true})
    activeRunRevivesAvailable = rsp.revivesLeft
    if (streakSummary) {
      streakSummary = {...streakSummary, revives: rsp.revivesLeft}
    }
    clearRevivePrompt()
    engine?.resumeAfterRevive()
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Unable to use revive right now.'
    showToast(msg)
    handleDeclineRevive()
  }
}

function handleDeclineRevive(): void {
  clearRevivePrompt()
  engine?.finishPausedRoundEnd()
}

function startPitchShootout(modeOverride?: PlayMode): void {
  const nextMode = modeOverride ?? selectedPlayMode
  const isCustomShootout =
    nextMode === 'shootout' || nextMode === 'shootout_test'
  if (!isCustomShootout && username !== null && pickedTeam === null) {
    openTeamPicker({required: true, returnTo: 'menu'})
    return
  }
  if (nextMode === 'shootout' && !activeShootoutPost) {
    showToast('No Shootout challenge loaded on this post.')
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
  clearRevivePrompt()
  closeShareConfirmModal()
  audio.stopOpeningScreen()
  audio.enableConstantCrowd()
  audio.unlock()
  liveGoalsRun = 0
  liveChallengePointsRun = 0
  lastSavedShootoutPoints = null
  usedReviveInRun = false
  hasSharedRun = false
  pendingScoreRetry = null
  isSubmittingScore = false
  goRetryScoreBtn.classList.add('hidden')
  goRetryScoreBtn.disabled = false
  goBackBuilderBtn.classList.add('hidden')
  goShareBtn.classList.toggle('hidden', nextMode === 'shootout_test')
  goPlayAgainBtn.textContent =
    nextMode === 'shootout_test' ? 'Test Again' : 'Play Again'
  goLeagueLineEl.textContent = ''
  goLeagueLineEl.classList.add('hidden')
  goStreakRowEl.classList.add('hidden')
  goChallengePillEl.classList.add('hidden')
  goStreakCelebrationEl.classList.add('hidden')
  goSubscribeBtn.classList.add('hidden')
  activeRunSeq += 1
  const runSeq = activeRunSeq
  activeRunMode = nextMode
  const twistId =
    nextMode === 'challenge' ? challengeSummary?.twist.id : undefined
  // Back to menu and play again is a new journey; nothing is sent until the first kick.
  journeys.beginRun({mode: nextMode, twist: twistId ?? null})
  const customRuleset =
    nextMode === 'shootout_test'
      ? builderState.ruleset
      : nextMode === 'shootout'
        ? activeShootoutPost?.ruleset
        : nextMode === 'challenge'
          ? challengeSummary?.ruleset
          : undefined
  activeRunRevivesAvailable =
    nextMode === 'classic' || nextMode === 'league'
      ? (streakSummary?.revives ?? 0)
      : 0
  activeRunToken = null
  activeRunTokenPromise =
    username !== null
      ? requestRunTokenWithRetry(
          runSeq,
          nextMode,
          twistId,
          isCustomShootout ? customRuleset : undefined,
          nextMode === 'shootout' ? activeShootoutPost?.id : undefined,
        )
      : null
  showScreen('play')
  gameoverOverlay.classList.add('hidden')
  newBestPill.classList.add('hidden')
  hudPlusBadge.classList.add('hidden')
  goStatusMsgEl.textContent = ''

  syncActiveMatchPair()
  clearHudRankUp()
  runBaseTeamGoals = activeYourTeam.goals
  runForeignTeamTotal = null
  runConfirmedOwnGoals = 0
  lastClassicCornerTargetId =
    activeRunMode === 'classic'
      ? (resolveClassicCornerTarget(activeYourTeam, activeYourTeam.goals, teams)
          ?.id ?? null)
      : null
  const yourCrestKey = `${activeYourTeam.id}|${activeYourTeam.name}|${activeYourTeam.color}|${activeYourTeam.accent}|${activeYourTeam.crestStyle}|${activeYourTeam.iconUrl ?? ''}|${activeYourTeam.stars ?? 0}|${activeYourTeam.lifetimeGoals ?? 0}`
  if (lastHudLeftCrestKey !== yourCrestKey) {
    lastHudLeftCrestKey = yourCrestKey
    hudLeftCrest.replaceChildren(createTeamBadgeElement(activeYourTeam, 32))
  }
  updateBottomHud(false)

  engine?.resize()
  engine?.startNewRun({
    yourTeam: activeYourTeam,
    rivalTeam: activeRivalTeam,
    previousBest: personalBest,
    ...(twistId ? {twistId} : {}),
    ...(customRuleset ? {ruleset: customRuleset} : {}),
    ...(challengeSummary?.dayKey ? {dayKey: challengeSummary.dayKey} : {}),
    keeperName: keeperNameForRun(),
  })
}

let userAvatarUrl: string | null = null

/** Round Reddit avatar, or the first letter of the username when there is none. */
function createAvatarElement(
  url: string | null,
  name: string | null,
): HTMLElement {
  const letter = document.createElement('span')
  letter.className = 'hud-avatar is-letter'
  letter.textContent = (name ?? '?').slice(0, 1).toUpperCase()
  if (!url) return letter
  const img = document.createElement('img')
  img.className = 'hud-avatar'
  img.src = url
  img.alt = name ? `u/${name}` : 'Player avatar'
  img.width = 32
  img.height = 32
  img.decoding = 'async'
  img.referrerPolicy = 'no-referrer'
  img.addEventListener('error', () => img.replaceWith(letter), {once: true})
  return img
}

/**
 * Saves each goal for the team the moment it is scored, so goals count even if the
 * player leaves mid-run. Background request: it never blocks the game, and the
 * server ignores repeats of the same run and shot.
 */
function creditGoalNow(shotIndex: number): void {
  if (
    username === null ||
    (activeRunMode !== 'classic' &&
      activeRunMode !== 'league' &&
      activeRunMode !== 'challenge')
  ) {
    return
  }
  const token = activeRunToken
  const pending = activeRunTokenPromise
  const send = (t: string | null): void => {
    if (!t) return
    // One quiet retry; the run-end submit adds anything still missing.
    const confirm = (rsp: {counted: boolean}): void => {
      if (rsp.counted) runConfirmedOwnGoals += 1
    }
    void fetchGoal(t, shotIndex)
      .then(confirm)
      .catch(() =>
        window.setTimeout(
          () =>
            void fetchGoal(t, shotIndex)
              .then(confirm)
              .catch(() => {}),
          1500,
        ),
      )
  }
  if (token) {
    send(token)
  } else if (pending !== null) {
    void pending.then(send).catch(() => {})
  }
}

/** Target to clear in modes that have one (daily twist, custom shootout, builder test). */
function currentRunTarget(): number | null {
  if (activeRunMode === 'challenge')
    return challengeSummary?.twist.target ?? null
  if (activeRunMode === 'shootout') {
    return activeShootoutPost?.ruleset.rules.target ?? null
  }
  if (activeRunMode === 'shootout_test')
    return builderState.ruleset.rules.target
  return null
}

/** Score of the run so far: points where a target applies, otherwise goals. */
function currentRunScore(): number {
  return currentRunTarget() !== null ? liveChallengePointsRun : liveGoalsRun
}

/**
 * Journey.End for a finished run. With a target, falling short is a run lost early
 * (complete false, win false). Without one, the run simply finished (win = any goals).
 */
function reportRunEnd(goals: number): void {
  const target = currentRunTarget()
  const score = target !== null ? liveChallengePointsRun : goals
  const cleared = target !== null ? score >= target : goals > 0
  journeys.end({
    score,
    win: cleared,
    complete: target !== null ? cleared : true,
  })
}

/** Player of the day names the keeper, unless that player is the one playing. */
function keeperNameForRun(): string | null {
  const name = leagueSnapshot?.honours?.playerOfTheDay?.trim()
  if (!name) return null
  if (username !== null && name.toLowerCase() === username.toLowerCase()) {
    return null
  }
  return name
}

function updateBottomHud(isGameOver: boolean): void {
  const isCustomShootout =
    activeRunMode === 'shootout' || activeRunMode === 'shootout_test'
  // During a run the team's goals are pinned to what they were at kick-off, plus this
  // run's goals, plus goals teammates scored since (live from the realtime channel).
  const runIsLive = !isGameOver && !isCustomShootout
  const teammateGoals =
    runIsLive && runForeignTeamTotal !== null
      ? Math.max(
          0,
          runForeignTeamTotal - runBaseTeamGoals - runConfirmedOwnGoals,
        )
      : 0
  const yourTotal = runIsLive
    ? runBaseTeamGoals + liveGoalsRun + teammateGoals
    : activeYourTeam.goals

  // Builder and custom Shootouts have no team corners: the player's avatar and
  // run score, top left.
  hudLeftCrest.classList.remove('hidden')
  if (isCustomShootout) {
    const avatarKey = `avatar|${userAvatarUrl ?? ''}|${username ?? ''}`
    if (lastHudLeftCrestKey !== avatarKey) {
      lastHudLeftCrestKey = avatarKey
      hudLeftCrest.replaceChildren(createAvatarElement(userAvatarUrl, username))
    }
    const runScore = liveChallengePointsRun
    const runText = isGameOver
      ? formatFullGoals(runScore)
      : formatShortGoals(runScore)
    if (lastHudLeftText !== runText) {
      lastHudLeftText = runText
      hudLeftTotal.textContent = runText
    }
    hudRightSideEl.classList.add('hidden')
    return
  }

  // Guests have no subreddit team: a "G" badge and their run goals, no rival corner.
  if (username === null) {
    if (lastHudLeftCrestKey !== 'guest-g') {
      lastHudLeftCrestKey = 'guest-g'
      hudLeftCrest.replaceChildren(createGuestBadge(32))
    }
    const guestText = isGameOver
      ? formatFullGoals(liveGoalsRun)
      : formatShortGoals(liveGoalsRun)
    if (lastHudLeftText !== guestText) {
      lastHudLeftText = guestText
      hudLeftTotal.textContent = guestText
    }
    hudRightSideEl.classList.add('hidden')
    return
  }

  const leftText = isGameOver
    ? formatFullGoals(yourTotal)
    : formatShortGoals(yourTotal)
  if (lastHudLeftText !== leftText) {
    lastHudLeftText = leftText
    hudLeftTotal.textContent = leftText
  }

  let rightTeam: TeamStanding | null = activeRivalTeam
  if (activeRunMode === 'classic') {
    const prevId = lastClassicCornerTargetId
    const nextTarget = resolveClassicCornerTarget(
      activeYourTeam,
      yourTotal,
      teams,
      prevId,
    )
    const nextId = nextTarget?.id ?? null
    if (prevId !== null && nextId !== prevId && liveGoalsRun > 0) {
      const prevTeam = teams.find(t => t.id === prevId)
      if (!prevTeam || yourTotal > prevTeam.goals) {
        triggerHudRankUp()
      }
    }
    lastClassicCornerTargetId = nextId
    rightTeam = nextTarget
  }

  if (!rightTeam) {
    hudRightSideEl.classList.add('hidden')
    return
  }

  hudRightSideEl.classList.remove('hidden')
  const rightCrestKey = `${rightTeam.id}|${rightTeam.name}|${rightTeam.color}|${rightTeam.accent}|${rightTeam.crestStyle}|${rightTeam.iconUrl ?? ''}|${rightTeam.stars ?? 0}|${rightTeam.lifetimeGoals ?? 0}`
  if (lastHudRightCrestKey !== rightCrestKey) {
    lastHudRightCrestKey = rightCrestKey
    hudRightCrest.replaceChildren(createTeamBadgeElement(rightTeam, 32))
  }

  const rightText = isGameOver
    ? formatFullGoals(rightTeam.goals)
    : formatShortGoals(rightTeam.goals)
  if (lastHudRightText !== rightText) {
    lastHudRightText = rightText
    hudRightTotal.textContent = rightText
  }
}

function updateGameOverLeagueLine(streak: number, optimisticAdd: number): void {
  if (activeRunMode === 'shootout_test') {
    const pts = liveChallengePointsRun
    const target = builderState.ruleset.rules.target
    const cleared = pts >= target
    goChallengePillEl.textContent = `Test: ${pts}/${target}${cleared ? ' ✓' : ''}`
    goChallengePillEl.classList.remove('hidden')
    goLeagueLineEl.textContent = cleared
      ? 'Target cleared! Return to Builder to post.'
      : `Score ${target} or more in Test to unlock Post.`
    goLeagueLineEl.classList.remove('hidden')
    return
  }
  if (activeRunMode === 'shootout' && activeShootoutPost) {
    const pts = lastSavedShootoutPoints ?? liveChallengePointsRun
    const target = activeShootoutPost.ruleset.rules.target
    const cleared = pts >= target
    goChallengePillEl.textContent = `${activeShootoutPost.title}: ${pts}/${target}${cleared ? ' ✓' : ''}`
    goChallengePillEl.classList.remove('hidden')
    goLeagueLineEl.textContent =
      streak !== pts
        ? `${pts} ${pts === 1 ? 'pt' : 'pts'} (${streak} ${streak === 1 ? 'goal' : 'goals'}) · ${activeShootoutPost.clearRatePct}% cleared`
        : `${activeShootoutPost.clearRatePct}% cleared · Shootouts don't count for League`
    goLeagueLineEl.classList.remove('hidden')
    return
  }
  if (activeRunMode === 'challenge') {
    const twist = challengeSummary?.twist
    const target = twist?.target ?? 0
    if (twist?.id === 'golden_ball') {
      const pts = liveChallengePointsRun
      const cleared = pts >= target || Boolean(challengeSummary?.cleared)
      goChallengePillEl.textContent = `${twist.name}: ${pts}/${target}${cleared ? ' ✓' : ''}`
      goChallengePillEl.classList.remove('hidden')
      goLeagueLineEl.textContent = `Challenge ${pts} ${pts === 1 ? 'pt' : 'pts'} · ${streak} ${streak === 1 ? 'goal' : 'goals'} for ${activeYourTeam.name}${cleared ? ' ✓' : ''}`
      goLeagueLineEl.classList.remove('hidden')
      return
    }
    const cleared = streak >= target || Boolean(challengeSummary?.cleared)
    goChallengePillEl.textContent = `${twist?.name ?? 'Daily Twist'}: ${streak}/${target}${cleared ? ' ✓' : ''}`
    goChallengePillEl.classList.remove('hidden')
    goLeagueLineEl.textContent = ''
    goLeagueLineEl.classList.add('hidden')
    return
  }
  goChallengePillEl.textContent = ''
  goChallengePillEl.classList.add('hidden')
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

function updateGameOverStreakRow(celebrationDay: number | null): void {
  const showChallengePill =
    (activeRunMode === 'challenge' ||
      activeRunMode === 'shootout' ||
      activeRunMode === 'shootout_test') &&
    goChallengePillEl.textContent.trim().length > 0
  if ((username === null || !streakSummary) && !showChallengePill) {
    goStreakRowEl.classList.add('hidden')
    return
  }
  renderStreakBadgeEl(goStreakPillEl, streakSummary)
  if (celebrationDay) {
    goStreakCelebrationEl.textContent = `🎉 ${celebrationDay}-Day Streak!`
    goStreakCelebrationEl.classList.remove('hidden')
    audio.playParadeFanfare()
    engine?.triggerStreakCelebration(celebrationDay)
  } else if (streakSummary?.freezeJustUsed) {
    goStreakCelebrationEl.textContent = '❄️ Freeze saved your streak!'
    goStreakCelebrationEl.classList.remove('hidden')
  } else {
    goStreakCelebrationEl.classList.add('hidden')
  }
  goStreakRowEl.classList.remove('hidden')
}

// Builder test runs never count toward team totals, so Game Over shows this
// session's own test goals and best test run instead of the unchanged account totals.
let builderTestTotal = 0
let builderTestBest = 0

function setGameOverTotals(accountTotal: number): void {
  if (activeRunMode === 'shootout_test') {
    goTotalGoalsEl.textContent = formatFullGoals(builderTestTotal)
    goBestGameEl.textContent = `${builderTestBest}`
    return
  }
  goTotalGoalsEl.textContent = formatFullGoals(accountTotal)
  goBestGameEl.textContent = `${personalBest}`
}

function applyScoreSubmitSuccess(rsp: SubmitScoreRsp): void {
  // Streak and revive progress changed with this run; goals earned Fan Points.
  void tomorrow.load()
  void market.refreshMine()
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
  const prevStreakCount = streakSummary?.count ?? 0
  if (rsp.streakSummary) streakSummary = rsp.streakSummary
  const newStreakCount = streakSummary?.count ?? 0
  if (
    newStreakCount > prevStreakCount &&
    STREAK_FX_DAYS.includes(newStreakCount)
  ) {
    rewardFx.play({kind: 'streak', value: newStreakCount})
  }
  checkTeamRewards()
  if (rsp.challenge) challengeSummary = rsp.challenge
  if (typeof rsp.challengePoints === 'number') {
    liveChallengePointsRun = rsp.challengePoints
    if (activeRunMode === 'shootout') {
      lastSavedShootoutPoints = rsp.challengePoints
    }
  }
  if (activeRunMode === 'shootout_test' && rsp.shootoutVerifiedForBuilder) {
    builderState.verifiedRulesHash = hashRuleset(builderState.ruleset)
    renderBuilderValidationAndGate()
  }
  if (rsp.shootoutPost) {
    activeShootoutPost = rsp.shootoutPost
    renderShootoutLandingView()
  }
  recordSyncedSnapshot(rsp.updatedAtMs, rsp.eventId)

  syncActiveMatchPair()
  renderSidePanels()

  setGameOverTotals(userTotalGoals)
  updateGameOverLeagueLine(rsp.streak, 0)
  updateGameOverStreakRow(rsp.streakCelebrationDay ?? null)
  updateBottomHud(true)
  goStatusMsgEl.textContent =
    activeRunMode === 'shootout_test'
      ? rsp.shootoutVerifiedForBuilder
        ? 'Challenge cleared! Post is unlocked ✓'
        : `Need ${builderState.ruleset.rules.target} to unlock Post`
      : activeRunMode === 'shootout'
        ? rsp.challengeClearedNow
          ? 'Shootout cleared! ✓'
          : 'Attempt saved to Shootout board'
        : rsp.challengeClearedNow
          ? 'Daily Twist cleared! ✓'
          : rsp.unlockedRevive
            ? '7-Day Streak! +1 Revive earned!'
            : rsp.isNewBest
              ? 'New personal best saved!'
              : ''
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
  if (rsp.streak) streakSummary = rsp.streak
  if (rsp.challenge) challengeSummary = rsp.challenge
  recordSyncedSnapshot(rsp.updatedAtMs)

  syncActiveMatchPair()
  renderSidePanels()

  setGameOverTotals(userTotalGoals)
  updateGameOverLeagueLine(liveGoalsRun, 0)
  updateGameOverStreakRow(null)
  updateBottomHud(true)
}

async function handleRoundEnd(streak: number): Promise<void> {
  runsThisSession += 1
  clearPendingGoalHud()
  liveGoalsRun = streak
  hasSharedRun = false
  pendingScoreRetry = null
  goRetryScoreBtn.classList.add('hidden')
  const isCustomShootout =
    activeRunMode === 'shootout' || activeRunMode === 'shootout_test'
  const shouldSubmitRun = streak > 0 || isCustomShootout

  if (!isCustomShootout && streak > personalBest) {
    personalBest = streak
  }
  const optimisticTotal = isCustomShootout
    ? userTotalGoals
    : userTotalGoals + streak

  if (activeRunMode === 'shootout_test') {
    builderTestTotal += streak
    builderTestBest = Math.max(builderTestBest, streak)
  }
  setGameOverTotals(optimisticTotal)
  goBackBuilderBtn.classList.toggle('hidden', activeRunMode !== 'shootout_test')
  goShareBtn.classList.toggle('hidden', activeRunMode === 'shootout_test')
  goShareBtn.disabled =
    activeRunMode === 'shootout_test' ||
    username === null ||
    (!isCustomShootout && streak <= 0)
  goStatusMsgEl.textContent =
    username === null
      ? activeRunMode === 'shootout_test'
        ? 'Log in to verify and post your Shootout'
        : activeRunMode === 'shootout'
          ? 'Log in to post your Shootout score'
          : 'Log in to play for your team'
      : activeRunMode === 'shootout_test'
        ? 'Checking test run...'
        : activeRunMode === 'shootout'
          ? 'Saving attempt...'
          : streak > 0
            ? streak === 1
              ? 'Saving goal...'
              : 'Saving goals...'
            : ''

  if (!isCustomShootout && streak > 0) {
    hudPlusBadge.textContent = `+${streak}`
    hudPlusBadge.classList.remove('hidden')
  } else {
    hudPlusBadge.classList.add('hidden')
  }

  if (!isCustomShootout) {
    // Optimistically include this run in Game Over HUD until server responds.
    activeYourTeam = {
      ...activeYourTeam,
      goals: activeYourTeam.goals + streak,
    }
  }
  updateGameOverLeagueLine(streak, isCustomShootout ? 0 : streak)
  updateGameOverStreakRow(null)
  updateBottomHud(true)
  if (activeRunMode === 'shootout_test') {
    goSubscribeBtn.classList.add('hidden')
  } else {
    updateSubscribeButton()
  }
  gameoverOverlay.classList.remove('hidden')

  if (username === null) {
    return
  }

  if (isSubmittingScore) return
  isSubmittingScore = true
  let submittedToken: string | null = null
  try {
    if (shouldSubmitRun) {
      const runToken =
        activeRunToken ??
        (activeRunTokenPromise !== null ? await activeRunTokenPromise : null)
      if (!runToken) {
        throw new Error('Could not verify run session offline.')
      }
      submittedToken = runToken
      const challengePointsArg =
        activeRunMode === 'challenge' || isCustomShootout
          ? liveChallengePointsRun
          : undefined
      const rsp = await fetchSubmitScore(
        activeYourTeam.id,
        streak,
        runToken,
        challengePointsArg,
      )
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
      if (shouldSubmitRun && submittedToken && retryable) {
        pendingScoreRetry = {
          teamId: activeYourTeam.id,
          streak,
          runToken: submittedToken,
          mode: activeRunMode,
          ...(activeRunMode === 'challenge' || isCustomShootout
            ? {challengePoints: liveChallengePointsRun}
            : {}),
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
      payload.challengePoints,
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
    const allowed = await safeCanRunAsUser(ev)
    if (!allowed) {
      updateSubscribeButton()
      const msg = 'Allow permission to subscribe from your account.'
      goStatusMsgEl.textContent = msg
      safeShowToast(msg)
      return
    }
    const rsp = await fetchSubscribeSubreddit()
    hasSubscribedSubreddit = rsp.subscribed
    const cleanName = rsp.subredditName.replace(/^r\//i, '')
    goSubscribeBtn.textContent = `Subscribed to r/${cleanName} ✓`
    goStatusMsgEl.textContent = `Subscribed to r/${cleanName}!`
    safeShowToast({
      text: `Subscribed to r/${cleanName}!`,
      appearance: 'success',
    })
  } catch (err) {
    updateSubscribeButton()
    const msg =
      err instanceof Error ? err.message : 'Unable to subscribe right now'
    goStatusMsgEl.textContent = msg
    safeShowToast(msg)
  } finally {
    isSubscribingSubreddit = false
  }
}

function refreshSharePreview(): void {
  const note = sanitizeShareNote(shareNoteInput.value)
  shareTargetPill.textContent = note
    ? 'Top-level comment on post'
    : 'Reply to pinned thread'
  if (activeRunMode === 'shootout' && activeShootoutPost) {
    const score = lastSavedShootoutPoints ?? liveChallengePointsRun
    const target = activeShootoutPost.ruleset.rules.target
    sharePreviewText.textContent = formatShootoutShareComment(
      score,
      target,
      score >= target,
      note,
    )
    return
  }
  sharePreviewText.textContent = formatShareComment(
    liveGoalsRun,
    activeYourTeam.name,
    note,
    {
      streakCount: streakSummary?.count ?? 0,
      dailyCleared: Boolean(challengeSummary?.cleared),
      isTeamMvp: Boolean(leagueSnapshot?.honours?.isUserTeamMvp),
    },
  )
}

function closeShareConfirmModal(): void {
  shareConfirmModal.classList.add('hidden')
  shareModalError.classList.add('hidden')
  shareModalError.textContent = ''
}

function openShareConfirmModal(presetNote = ''): void {
  const isShootoutShare =
    activeRunMode === 'shootout' && activeShootoutPost !== null
  if (
    hasSharedRun ||
    username === null ||
    activeRunMode === 'shootout_test' ||
    (!isShootoutShare && liveGoalsRun <= 0)
  ) {
    return
  }
  shareAccountLine.textContent = `Posting publicly as u/${username}`
  shareNoteInput.value = presetNote.slice(0, 180)
  shareModalError.classList.add('hidden')
  shareModalError.textContent = ''
  shareConfirmBtn.disabled = false
  shareConfirmBtn.textContent = 'Post Comment'
  refreshSharePreview()
  shareConfirmModal.classList.remove('hidden')
}

async function handleShareConfirmClick(ev: MouseEvent): Promise<void> {
  const isShootoutShare =
    activeRunMode === 'shootout' && activeShootoutPost !== null
  if (
    hasSharedRun ||
    isSubmittingShare ||
    activeRunMode === 'shootout_test' ||
    (!isShootoutShare && liveGoalsRun <= 0)
  ) {
    return
  }
  isSubmittingShare = true
  shareConfirmBtn.disabled = true
  shareConfirmBtn.textContent = 'Posting...'
  shareModalError.classList.add('hidden')
  shareModalError.textContent = ''

  try {
    const allowed = await safeCanRunAsUser(ev)
    if (!allowed) {
      const msg = 'Allow comment permission to share your score.'
      shareModalError.textContent = msg
      shareModalError.classList.remove('hidden')
      shareConfirmBtn.disabled = false
      shareConfirmBtn.textContent = 'Post Comment'
      return
    }

    const note = sanitizeShareNote(shareNoteInput.value)
    const shootoutPayload =
      isShootoutShare && activeShootoutPost
        ? (() => {
            const score = lastSavedShootoutPoints ?? liveChallengePointsRun
            const target = activeShootoutPost.ruleset.rules.target
            return {score, target, cleared: score >= target}
          })()
        : undefined
    const rsp = await fetchShareScore(
      activeYourTeam.id,
      liveGoalsRun,
      note || undefined,
      shootoutPayload,
      // A shootout played from Browse replies in its own thread, not this post.
      isShootoutShare ? activeShootoutPost?.id : undefined,
    )
    hasSharedRun = true
    goShareBtn.disabled = true
    closeShareConfirmModal()
    goStatusMsgEl.textContent =
      rsp.replyTarget === 'pinned'
        ? `Replied to pinned score thread: "${rsp.text}"`
        : `Posted comment: "${rsp.text}"`
    safeShowToast({text: 'Score posted to comments!', appearance: 'success'})
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to post comment'
    shareModalError.textContent = msg
    shareModalError.classList.remove('hidden')
    shareConfirmBtn.disabled = false
    shareConfirmBtn.textContent = 'Post Comment'
    safeShowToast(msg)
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

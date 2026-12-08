/**
 * Feature flags for the final feature pass. Set a flag to `false` to switch that
 * feature off everywhere: the client hides its UI and the server answers 404 on its
 * endpoints. Change here, rebuild, done.
 */
export const FEATURES: Readonly<{
  tomorrowCard: boolean
  market: boolean
  twistCards: boolean
  community: boolean
  rewardFx: boolean
}> = {
  tomorrowCard: true,
  market: true,
  twistCards: true,
  community: true,
  rewardFx: true,
}

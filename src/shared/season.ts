/** Season branding. Change the name here to rebrand every surface. */
export const SEASON_NAME = 'Winter Cup'

/** Long label, e.g. "Winter Cup · Season 1". */
export function seasonLabel(season: number): string {
  return `${SEASON_NAME} · Season ${season}`
}

/** Short label for post titles, e.g. "Winter Cup S1". */
export function seasonShort(season: number): string {
  return `${SEASON_NAME} S${season}`
}

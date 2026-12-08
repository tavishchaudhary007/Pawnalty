import type {TwistId} from '../../shared/twists.ts'

/**
 * Code-drawn twist art (inline SVG), built once per twist and cloned on use.
 * Uses the game's palette: base navy, key red, pinned green, trophy yellow.
 */
const NAVY = '#172969'
const DEEP = '#0e1a4a'
const RED = '#E63A2E'
const GREEN = '#86D01B'
const GOLD = '#ffc83d'
const WHITE = '#ffffff'

const BG = `<rect width="160" height="90" rx="10" fill="${NAVY}"/><rect y="64" width="160" height="26" fill="${GREEN}" opacity=".85"/><rect y="64" width="160" height="3" fill="${WHITE}" opacity=".5"/>`

function goal(x: number, w: number, hi = false): string {
  const top = 16
  const h = 46
  const net = `<rect x="${x}" y="${top}" width="${w}" height="${h}" fill="${DEEP}" opacity=".7"/>`
  const posts = `<path d="M${x} ${top + h}V${top}H${x + w}V${top + h}" fill="none" stroke="${WHITE}" stroke-width="3.5" stroke-linejoin="round"/>`
  const mesh = `<path d="M${x} ${top + 15}H${x + w}M${x} ${top + 30}H${x + w}" stroke="${WHITE}" stroke-width=".8" opacity=".35"/>`
  const corners = hi
    ? `<circle cx="${x + 6}" cy="${top + 6}" r="7" fill="${RED}"/><circle cx="${x + w - 6}" cy="${top + 6}" r="7" fill="${RED}"/>`
    : ''
  return net + mesh + corners + posts
}

function keeper(
  cx: number,
  opts: {ghost?: boolean; color?: string} = {},
): string {
  const c = opts.color ?? GOLD
  const o = opts.ghost ? ' opacity=".4"' : ''
  const dash = opts.ghost ? ` stroke-dasharray="3 2"` : ''
  return `<g${o}><circle cx="${cx}" cy="34" r="6" fill="${c}" stroke="${DEEP}" stroke-width="1.6"${dash}/><rect x="${cx - 7}" y="40" width="14" height="17" rx="5" fill="${c}" stroke="${DEEP}" stroke-width="1.6"${dash}/><circle cx="${cx - 11}" cy="43" r="3.4" fill="${WHITE}" stroke="${DEEP}" stroke-width="1.2"/><circle cx="${cx + 11}" cy="43" r="3.4" fill="${WHITE}" stroke="${DEEP}" stroke-width="1.2"/></g>`
}

function ball(cx: number, cy: number, r = 6, fill = WHITE): string {
  return `<g><circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${DEEP}" stroke-width="1.6"/><path d="M${cx} ${cy - r * 0.45}l${r * 0.43} ${r * 0.32}l-${r * 0.17} ${r * 0.5}h-${r * 0.52}l-${r * 0.17} -${r * 0.5}z" fill="${DEEP}"/></g>`
}

const ART: Record<TwistId, string> = {
  twin_keepers: `${goal(40, 80)}${keeper(66)}${keeper(94, {color: RED})}${ball(80, 78, 6)}`,
  wind: `${goal(46, 68)}${keeper(80)}${ball(116, 70, 6)}<path d="M8 22h40M14 34h46M6 46h34" stroke="${WHITE}" stroke-width="2.4" stroke-linecap="round" opacity=".75"/><path d="M110 72q-14 -4 -22 -18" fill="none" stroke="${GOLD}" stroke-width="2" stroke-dasharray="3 3"/>`,
  tiny_net: `${goal(68, 24)}${keeper(80)}${ball(80, 78, 6)}<path d="M34 40h24M126 40h-24" stroke="${GOLD}" stroke-width="2.2" stroke-linecap="round"/><path d="M54 35l5 5-5 5M106 35l-5 5 5 5" fill="none" stroke="${GOLD}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  turbo: `${goal(46, 68)}<path d="M20 30h34M12 40h40M22 50h30" stroke="${WHITE}" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>${keeper(98)}<path d="M126 8l-10 16h8l-6 14 14 -18h-8z" fill="${GOLD}" stroke="${DEEP}" stroke-width="1.4" stroke-linejoin="round"/>${ball(60, 78, 6)}`,
  ghost_keeper: `${goal(46, 68)}${keeper(80, {ghost: true, color: WHITE})}<path d="M70 16q10 -12 20 0" fill="none" stroke="${WHITE}" stroke-width="1.6" opacity=".6"/>${ball(80, 78, 6)}`,
  corners_only: `${goal(40, 80, true)}${keeper(80)}${ball(80, 78, 6)}<path d="M52 26l-8 -4M108 26l8 -4" stroke="${GOLD}" stroke-width="2" stroke-linecap="round"/>`,
  golden_ball: `${goal(40, 80)}${keeper(80)}<circle cx="80" cy="60" r="17" fill="${GOLD}" opacity=".35"/>${ball(80, 60, 11, GOLD)}<path d="M40 50l3 6 6 3-6 3-3 6-3-6-6-3 6-3zM122 40l2.4 4.8 4.8 2.4-4.8 2.4-2.4 4.8-2.4-4.8-4.8-2.4 4.8-2.4z" fill="${GOLD}"/>`,
}

const TROPHY = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 80" aria-hidden="true"><path d="M14 10H6q-2 18 14 24M50 10h8q2 18 -14 24" fill="none" stroke="${GOLD}" stroke-width="4" stroke-linecap="round"/><path d="M14 4h36v22a18 18 0 0 1-36 0z" fill="${GOLD}" stroke="${DEEP}" stroke-width="3" stroke-linejoin="round"/><path d="M21 10v16a11 11 0 0 0 5 9" fill="none" stroke="${WHITE}" stroke-width="3" stroke-linecap="round" opacity=".6"/><rect x="27" y="44" width="10" height="12" fill="${GOLD}" stroke="${DEEP}" stroke-width="3"/><rect x="16" y="56" width="32" height="8" rx="2" fill="${RED}" stroke="${DEEP}" stroke-width="3"/><rect x="12" y="64" width="40" height="10" rx="3" fill="${NAVY}" stroke="${DEEP}" stroke-width="3"/><path d="M32 14l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" fill="${RED}"/></svg>`

const cache = new Map<string, string>()

function svgFor(id: TwistId): string {
  let s = cache.get(id)
  if (!s) {
    s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90" aria-hidden="true" focusable="false">${BG}${ART[id]}</svg>`
    cache.set(id, s)
  }
  return s
}

function toElement(markup: string, className: string): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = className
  // Static, code-authored markup only (no user data).
  el.innerHTML = markup
  return el
}

/** Returns a fresh element holding the cached twist card art (16:9 SVG). */
export function createTwistCardArt(id: TwistId): HTMLSpanElement {
  return toElement(svgFor(id), 'twist-art')
}

/** Returns a fresh element holding the champion trophy art. */
export function createChampionTrophy(): HTMLSpanElement {
  return toElement(TROPHY, 'champion-trophy')
}

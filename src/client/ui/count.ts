/** Short count-up for numbers that change live. No frame loop: a few timer ticks. */

const lastValues = new Map<string, number>()
const MAX_REMEMBERED = 600
const STEPS = 10
const STEP_MS = 55

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Writes `value` into `el`. When the same `key` was shown before with a different
 * value, the number counts from the old value to the new one. Elements that are
 * rebuilt on every render keep their animation because the old value lives in `key`.
 */
export function showNumber(
  el: HTMLElement,
  key: string,
  value: number,
  format: (n: number) => string = n => `${n}`,
): void {
  const prev = lastValues.get(key)
  if (lastValues.size > MAX_REMEMBERED) lastValues.clear()
  lastValues.set(key, value)
  if (prev === undefined || prev === value || prefersReducedMotion()) {
    el.textContent = format(value)
    return
  }
  el.textContent = format(prev)
  el.classList.add('num-tick')
  let step = 0
  const id = window.setInterval(() => {
    step++
    if (step >= STEPS || !el.isConnected) {
      window.clearInterval(id)
      el.textContent = format(value)
      el.classList.remove('num-tick')
      return
    }
    const t = step / STEPS
    const eased = 1 - (1 - t) * (1 - t)
    el.textContent = format(Math.round(prev + (value - prev) * eased))
  }, STEP_MS)
}

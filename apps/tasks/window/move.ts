/** How things move. The styles hold where each one ends up, and motion only leads there, so nothing can get stuck half way. */

/** Starts gently enough to be seen: a phone may show only every second picture. */
export const OUT = 'cubic-bezier(.32, .72, 0, 1)'
export const SPRING = 'cubic-bezier(.34, 1.24, .5, 1)'
export const IN = 'cubic-bezier(.4, 0, .8, .3)'

const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true }
export const isCalm = () => still.matches

/** Runs over the styles of `e`, and says when it is over. Something newer that moves the same thing ends it early. */
export function move(e: Element | null | undefined, frames: Keyframe[], ms: number, easing = OUT, delay = 0): Promise<void> {
  if (!e) return Promise.resolve()
  const run = e.animate(frames, { duration: still.matches ? 1 : ms, easing, delay: still.matches ? 0 : delay, fill: 'backwards' })
  return run.finished.then(() => {}, () => {})
}


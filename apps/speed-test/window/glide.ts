/** Lets a needle and a number move like real ones. It draws only while something moves. */
import { useEffect, useRef, useState } from 'preact/hooks'

export interface Moving { at: number; speed: number }
/** A needle on a spring swings a little too far and comes back. A number just runs up to its value. */
export type How = 'spring' | 'run'
const STIFF = 90, HOLD = 11.5, HURRY = 9
/** Close enough that nobody sees the difference, as a part of the whole way. */
const REST = 0.0008

/** Where it is `dt` seconds later. */
export function move({ at, speed }: Moving, to: number, dt: number, how: How): Moving {
  if (how === 'run') return { at: to + (at - to) * Math.exp(-HURRY * dt), speed: 0 }
  // In small pieces, or a slow phone would throw the needle out of the gauge.
  const pieces = Math.max(1, Math.ceil(dt / 0.008)), d = dt / pieces
  for (let n = 0; n < pieces; n++) { speed += ((to - at) * STIFF - speed * HOLD) * d; at += speed * d }
  return { at, speed }
}
export const rests = ({ at, speed }: Moving, to: number, size: number) => Math.abs(at - to) < size * REST && Math.abs(speed) < size * REST * 10

const still = matchMedia('(prefers-reduced-motion: reduce)')
/** The value on its way to `to`. `size` is the whole way it can go. It begins at 0, after `wait` ms. */
export function useGlide(to: number, how: How, size = 1, wait = 0): number {
  const now = useRef<Moving>({ at: 0, speed: 0 })
  const begun = useRef(0)
  const [, draw] = useState(0)
  useEffect(() => {
    if (still.matches) { now.current = { at: to, speed: 0 }; draw((n) => n + 1); return }
    begun.current ||= performance.now() + wait
    let last = 0
    let frame = requestAnimationFrame(function next(time) {
      // Whoever comes back to the window sees it go on, and not jump.
      const dt = last ? Math.min((time - last) / 1000, 0.05) : 0
      last = time
      if (time >= begun.current) now.current = move(now.current, to, dt, how)
      const over = time >= begun.current && rests(now.current, to, size)
      if (over) now.current = { at: to, speed: 0 }
      else frame = requestAnimationFrame(next)
      draw((n) => n + 1)
    })
    return () => cancelAnimationFrame(frame)
  }, [to, how, size])
  return now.current.at
}

/** Picking things up with the pointer and carrying them, for cards. */
import { flushSync } from 'preact/compat'

/** Less than this is a click with an unsteady hand. */
const STEADY = 5
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** `move` hears of every step once the pointer has gone far enough. `end` comes after that, and says if it was let go or given up. */
export function lift(e: { button: number; clientX: number; clientY: number }, move: (m: PointerEvent) => void, end: (dropped: boolean) => void) {
  if (e.button !== 0) return
  let going = false
  const over = new AbortController()
  const options = { signal: over.signal, capture: true }
  const stop = (dropped: boolean) => {
    over.abort()
    if (!going) return
    // The click that ends it means nothing.
    const eat = (c: Event) => c.stopPropagation()
    window.addEventListener('click', eat, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', eat, { capture: true }))
    end(dropped)
  }
  window.addEventListener('pointermove', (m) => {
    if (!going && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < STEADY) return
    going = true
    move(m)
  }, options)
  window.addEventListener('pointerup', () => stop(true), options)
  window.addEventListener('pointercancel', () => stop(false), options)
  window.addEventListener('keydown', (k) => { if (k.key === 'Escape' && going) { k.preventDefault(); k.stopPropagation(); stop(false) } }, options)
}

/** Runs a change and lets everything with this mark in `box` slide from its old place to the new one. */
export function glide(box: HTMLElement | null, mark: string, change: () => void) {
  const all = () => [...(box?.querySelectorAll<HTMLElement>(`[data-${mark}]`) ?? [])]
  const before = new Map(all().map((el) => [el.dataset[mark], el.getBoundingClientRect()]))
  flushSync(change)
  if (calm()) return
  for (const el of all()) {
    const a = before.get(el.dataset[mark])
    const b = el.getBoundingClientRect()
    if (a && (Math.abs(a.x - b.x) > 1 || Math.abs(a.y - b.y) > 1)) el.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2, .9, .3, 1)' })
  }
}

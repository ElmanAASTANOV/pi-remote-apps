/** Cards that change places, come or go. The styles hold where each one ends up, and only `transform` and `opacity` lead there. */
import { move, OUT } from './move'

const cards = (box: Element | null) => [...(box?.querySelectorAll<HTMLElement>('[data-task]') ?? [])]

/** Runs `change`, which draws the new order at once, and lets each card glide there from where it was. */
export function slide(box: Element | null, change: () => void) {
  const was = new Map(cards(box).map((e) => [e.dataset.task, { at: e.getBoundingClientRect(), lane: e.closest('[data-lane]') }]))
  change()
  const seen = (r: DOMRect) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
  for (const e of cards(box)) {
    const before = was.get(e.dataset.task)
    const now = e.getBoundingClientRect()
    if (before && before.lane === e.closest('[data-lane]')) {
      const [dx, dy] = [before.at.x - now.x, before.at.y - now.y]
      if ((dx || dy) && (seen(now) || seen(before.at))) void move(e, [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], 340)
    } else if (seen(now)) void move(e, [{ transform: 'translateY(-14px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], 340)
  }
}

/** Takes a card out of sight: to the right for 1 or more, to the left below 0, and on the spot for 0. It stays away until it is drawn anew. */
export async function goAway(e: HTMLElement | null | undefined, way: number) {
  if (!e) return
  const to = way ? `translateX(${Math.sign(way) * 72}%)` : 'scale(.9)'
  const run = move(e, [{ transform: 'none', opacity: 1 }, { transform: to, opacity: 0 }], 210, OUT)
  e.style.opacity = '0'
  await run
}

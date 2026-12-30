/**
 * Fingers on the cards of a list. A long press lifts one: let go for its menu, or carry it to another place, or onto one of
 * the chips above. A finger that moves earlier scrolls, as anywhere else.
 */
import { flushSync, useEffect, useRef, type RefObject } from 'preact/compat'
import { pi } from 'kit'
import { move, OUT } from './move'

const LONG = 380
export interface Does { menu: (id: number) => void; /** In front of `before`, or at the end for null. */ put: (id: number, before: number | null) => void; /** Onto the chip `n`. */ send: (id: number, n: number) => void }
interface Mate { e: HTMLElement; id: number; middle: number; high: number }

export function useCardTouch(ref: RefObject<HTMLElement | null>, chips: RefObject<HTMLElement | null>, on: boolean, does: Does) {
  const act = useRef(does)
  act.current = does
  useEffect(() => {
    const box = ref.current
    if (!on || !box) return
    const off = new AbortController()
    const listen = <K extends keyof HTMLElementEventMap>(type: K, run: (e: HTMLElementEventMap[K]) => void, more: AddEventListenerOptions = {}) => box.addEventListener(type, run, { signal: off.signal, ...more })
    let timer: ReturnType<typeof setTimeout> | undefined
    let start: { x: number; y: number; card: HTMLElement } | null = null
    let held: { card: HTMLElement; /** What the finger carries. The list would cut the card itself off at its edge. */ copy: HTMLElement; list: HTMLElement; mates: Mate[]; from: number; to: number; high: number; scrolled: number; chip: number; moved: boolean; x: number; y: number } | null = null
    let frame = 0
    let used = false

    const lift = () => {
      if (!start) return
      const { card } = start
      const list = card.closest<HTMLElement>('.scroll')!
      const all = [...list.querySelectorAll<HTMLElement>('[data-task]')]
      const gap = all.length > 1 ? all[1]!.offsetTop - all[0]!.offsetTop - all[0]!.offsetHeight : 10
      const from = all.indexOf(card)
      const r = card.getBoundingClientRect()
      const copy = card.cloneNode(true) as HTMLElement
      copy.removeAttribute('data-task')
      copy.classList.add('lifted')
      Object.assign(copy.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px`, transform: 'scale(1.03)' })
      document.body.append(copy)
      held = { card, copy, list, from, to: from, high: card.offsetHeight + gap, scrolled: list.scrollTop, chip: -1, moved: false, x: start.x, y: start.y, mates: all.filter((e) => e !== card).map((e) => ({ e, id: Number(e.dataset.task), middle: e.offsetTop + e.offsetHeight / 2, high: e.offsetHeight })) }
      used = true
      pi.buzz(14)
      card.classList.add('carried')
    }
    const draw = () => {
      frame = 0
      if (!held || !start) return
      const { card, copy, list, mates, from, high } = held
      const edge = list.getBoundingClientRect()
      // Near the upper or lower end, the list comes along.
      const push = held.y < edge.top + 40 ? -7 : held.y > edge.bottom - 90 ? 7 : 0
      const before = list.scrollTop
      if (push && held.moved) list.scrollTop += push
      const dy = held.y - start.y + list.scrollTop - held.scrolled
      copy.style.transform = `translate(${held.x - start.x}px, ${held.y - start.y}px) scale(1.03)`
      const middle = card.offsetTop + card.offsetHeight / 2 + dy
      const to = mates.filter((m) => m.middle < middle).length
      const row = [...chips.current?.querySelectorAll('button') ?? []]
      const chip = row.findIndex((b) => { const r = b.getBoundingClientRect(); return held!.x > r.left && held!.x < r.right && held!.y > r.top - 10 && held!.y < r.bottom + 6 })
      if (chip !== held.chip) { row.forEach((b, i) => b.classList.toggle('over', i === chip)); if (chip >= 0) pi.buzz(8); held.chip = chip }
      if (to !== held.to) {
        pi.buzz(4)
        held.to = to
        mates.forEach((m, i) => { m.e.style.transform = i >= from && i < to ? `translateY(${-high}px)` : i < from && i >= to ? `translateY(${high}px)` : '' })
      }
      if (push && held.moved && list.scrollTop !== before) frame = requestAnimationFrame(draw)
    }
    const end = (counts: boolean) => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      frame = 0
      const h = held
      start = held = null
      if (!h) return
      const { card, copy, list, mates, from, to, chip, moved } = h
      chips.current?.querySelectorAll('.over').forEach((b) => b.classList.remove('over'))
      const id = Number(card.dataset.task)
      const was = copy.getBoundingClientRect()
      const clear = () => { copy.remove(); card.classList.remove('carried'); list.classList.add('is-put'); mates.forEach((m) => { m.e.style.transform = '' }) }
      if (counts && moved && chip >= 0) { clear(); list.classList.remove('is-put'); return act.current.send(id, chip) }
      clear()
      if (counts && moved && to !== from) flushSync(() => act.current.put(id, mates[to]?.id ?? null))
      void list.offsetHeight // the others are where they belong by now, so nothing glides twice
      list.classList.remove('is-put')
      const now = card.isConnected ? card.getBoundingClientRect() : was
      if (moved) void move(card, [{ transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(1.03)` }, { transform: 'none' }], 300, OUT)
      if (counts && !moved) act.current.menu(id)
    }

    listen('pointerdown', (e) => {
      const card = (e.target as Element).closest<HTMLElement>('[data-task]')
      used = false
      if (!card || e.button || start) return
      start = { x: e.clientX, y: e.clientY, card }
      timer = setTimeout(lift, LONG)
    })
    listen('pointermove', (e) => {
      if (!start) return
      if (!held) { if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 9) { clearTimeout(timer); start = null } return }
      held.x = e.clientX
      held.y = e.clientY
      if (!held.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 9) return
      held.moved = true
      frame ||= requestAnimationFrame(draw)
    })
    // Without this, the browser would scroll as soon as the finger moves, and take it away from us.
    listen('touchmove', (e) => { if (held && e.cancelable) e.preventDefault() }, { passive: false })
    // Else a tap would follow, and hit the menu that has just opened.
    listen('touchend', (e) => { if (used && e.cancelable) e.preventDefault() }, { passive: false })
    listen('pointerup', () => end(true))
    listen('pointercancel', () => end(false))
    listen('contextmenu', (e) => e.preventDefault())
    listen('click', (e) => { if (used) { used = false; e.stopPropagation(); e.preventDefault() } }, { capture: true })
    return () => { off.abort(); end(false) }
  }, [on, ref, chips])
}

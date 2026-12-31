/** Runs a test, one part after the other. Nothing here starts by itself: only a click on Start does. */
import { useSyncExternalStore } from 'preact/compat'
import { pi, toPiError } from 'kit'
import { middle, rounded, type DiskResult, type Home, type Internet, type Kind, type Test } from './facts'
import { keep } from './tests'
import { say } from './texts'

export interface Disk { at: string; name: string | null; kind: Kind; size: number; free: number; locked: boolean; writable: boolean }
interface Link { kind: 'wifi' | 'cable' | 'vpn' | 'other'; signal: number | null; rate: number | null }
export interface About { disks: Disk[]; link: Link | null; server: string; most: { down: number; up: number; disk: number } }

/** internet, home, or the place of a disk. */
export type Part = string
export type Step = { part: Part; is: 'about' | 'delay' | 'down' | 'up' | 'home' | 'disk' }
interface State {
  about: About | null
  trouble: string | null
  /** What to leave out. New disks are in, until somebody says no. */
  off: Part[]
  step: Step | null
  /** What came of the test that runs, or of the last one. */
  now: Partial<Test> & { internet?: Partial<Internet> & Internet }
  problems: Record<Part, string>
  stopping: boolean
}
let state: State = { about: null, trouble: null, off: pi.kept<Part[]>('off') ?? [], step: null, now: {}, problems: {}, stopping: false }
const watchers = new Set<() => void>()
const put = (more: Partial<State>) => { state = { ...state, ...more }; watchers.forEach((run) => run()) }
export const getRun = () => state
export const useRun = () => useSyncExternalStore((run) => { watchers.add(run); return () => watchers.delete(run) }, () => state)

const canTest = (d: Disk) => d.writable && !d.locked
export const partsOf = (about: About): Part[] => ['internet', 'home', ...about.disks.filter(canTest).map((d) => d.at)]
export function flip(part: Part) {
  const off = state.off.includes(part) ? state.off.filter((p) => p !== part) : [...state.off, part]
  put({ off })
  pi.keep('off', off.length ? off : undefined)
}

const timed = async <T,>(name: string, data = {}): Promise<[T, number]> => { const begun = performance.now(); const says = await pi.ask<T>(name, data); return [says, performance.now() - begun] }
export async function look() {
  if (state.step) return
  try { put({ about: await pi.ask<About>('about'), trouble: null }) } catch (e) { put({ trouble: toPiError(e).message }) }
}
class Stopped extends Error {}
/** The Pi itself does not answer any more. */
class Gone extends Error {}
export const stop = () => put({ stopping: true })

function save(): Test | null {
  const { internet, home, disks } = state.now
  if (!internet && !home && !disks) return null
  const test: Test = { at: new Date().toISOString(), note: '', ...state.now }
  keep(test)
  return test
}
export async function start(): Promise<Test | null> {
  if (state.step) return null
  put({ step: { part: '', is: 'about' }, now: {}, problems: {}, stopping: false })
  const step = (part: Part, is: Step['is']) => { if (state.stopping) throw new Stopped(); put({ step: { part, is } }) }
  /** One part that fails does not keep the others from their turn. */
  const attempt = async (part: Part, run: () => Promise<void>) => {
    if (state.off.includes(part)) return
    try { await run() } catch (e) {
      if (e instanceof Stopped) throw e
      // Each part would fail and say the same, if the Pi is not there. The app asks it for something that always works.
      try { await pi.ask('about') } catch (gone) { throw new Gone(toPiError(gone).message) }
      put({ problems: { ...state.problems, [part]: toPiError(e).message } })
    }
  }
  try {
    // The disks and the signal may be others by now. This also tells how long an answer takes that measures nothing.
    const [about, empty] = await timed<About>('about')
    put({ about, trouble: null })
    if (about.link?.kind === 'wifi') put({ now: { ...state.now, wifi: { signal: about.link.signal, rate: about.link.rate } } })
    await attempt('internet', async () => {
      step('internet', 'delay')
      const { ms } = await pi.ask<{ ms: number }>('delay')
      step('internet', 'down')
      const down = await pi.ask<{ bits: number }>('down')
      step('internet', 'up')
      const up = await pi.ask<{ bits: number }>('up')
      put({ now: { ...state.now, internet: { download: rounded(down.bits / 1e6), upload: rounded(up.bits / 1e6), delay: rounded(ms) } } })
    })
    await attempt('home', async () => {
      const speeds: number[] = [], works: number[] = [], delays: number[] = []
      let way: string | null = null
      for (let n = 0; n < 3; n++) {
        step('home', 'home')
        const [got, took] = await timed<{ written: number; bits: number | null; delay: number | null; busy: number | null; link: Link | null }>('home')
        // Some systems don't say what arrived. Then the clock here has to do, without the time that each answer needs.
        speeds.push((got.bits ?? (got.written * 8000) / Math.max(took - empty, 5)) / 1e6)
        if (got.busy !== null) works.push(got.busy)
        if (got.delay !== null) delays.push(got.delay)
        way = got.link?.kind ?? way
      }
      const home: Home = { speed: rounded(middle(speeds)), delay: delays.length ? rounded(Math.min(...delays)) : null, way, busy: middle(works) >= 0.9 }
      put({ now: { ...state.now, home } })
    })
    for (const { at, kind, name } of about.disks.filter(canTest)) await attempt(at, async () => {
      step(at, 'disk')
      const got = await pi.ask<Omit<DiskResult, 'at' | 'kind' | 'name'>>('disk', { at })
      put({ now: { ...state.now, disks: [...(state.now.disks ?? []), { at, kind, name, write: rounded(got.write / 1e6), read: rounded(got.read / 1e6), smallWrite: Math.round(got.smallWrite), smallRead: Math.round(got.smallRead) }] } })
    })
    // The word may come while the last part still runs.
    if (state.stopping) throw new Stopped()
    return save()
  } catch (e) {
    if (e instanceof Stopped) { put({ now: {}, problems: {} }); pi.tell(say('stopped')); return null }
    put({ trouble: toPiError(e).message })
    // What it measured until then is still true.
    return e instanceof Gone ? save() : null
  } finally { put({ step: null, stopping: false }) }
}

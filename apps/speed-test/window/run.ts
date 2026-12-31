/** Runs a test step by step, one after the other. Nothing here starts by itself: only a click on Start does. */
import { useSyncExternalStore } from 'preact/compat'
import { pi, toPiError } from 'kit'
import { middle, rounded, type DiskResult, type Home, type Internet, type Kind, type Test } from './facts'
import { keep } from './tests'
import { say } from './texts'

export interface Disk { at: string; name: string | null; kind: Kind; size: number; free: number; locked: boolean; writable: boolean }
interface Link { kind: 'wifi' | 'cable' | 'vpn' | 'other'; signal: number | null; rate: number | null }
/** Its place is a text of the window, by its id. */
export interface Server { id: string; host: string; by: string }
export interface About { disks: Disk[]; link: Link | null; servers: Server[]; most: { down: number; up: number; disk: number } }

/** internet, home, or the place of a disk. */
export type Part = string
type Measure = 'down' | 'up' | 'home' | 'write' | 'read' | 'smallWrite' | 'smallRead'
export type Step = { part: Part; is: 'about' | 'near' | 'delay' | Measure }
export const keyOf = (part: Part, is: Step['is']) => `${part} ${is}`
interface State {
  about: About | null
  trouble: string | null
  /** What to leave out. New disks are in, until somebody says no. */
  off: Part[]
  /** The server that somebody chose for the internet test, or null for the nearest. */
  chosen: string | null
  /** The one that this test uses. */
  server: string | null
  step: Step | null
  /** Where the needle stands: in Mbit/s, MB/s, or small files in a second. */
  speed: number | null
  /** What the needle showed at the end of each step that is done. */
  reached: Record<string, number>
  /** What came of the test that runs, or of the last one. */
  now: Partial<Test> & { internet?: Partial<Internet> & Internet }
  problems: Record<Part, string>
  stopping: boolean
}
let state: State = { about: null, trouble: null, off: pi.kept<Part[]>('off') ?? [], chosen: pi.kept<string>('server') ?? null, server: null, step: null, speed: null, reached: {}, now: {}, problems: {}, stopping: false }
const watchers = new Set<() => void>()
const put = (more: Partial<State>) => { state = { ...state, ...more }; watchers.forEach((run) => run()) }
export const getRun = () => state
export const useRun = () => useSyncExternalStore((run) => { watchers.add(run); return () => watchers.delete(run) }, () => state)

/** From here on the processor holds up a test, and not what is tested. */
const LIMIT = 0.9
const canTest = (d: Disk) => d.writable && !d.locked
export const partsOf = (about: About): Part[] => ['internet', 'home', ...about.disks.filter(canTest).map((d) => d.at)]
export function flip(part: Part) {
  const off = state.off.includes(part) ? state.off.filter((p) => p !== part) : [...state.off, part]
  put({ off })
  pi.keep('off', off.length ? off : undefined)
}
export function choose(server: string | null) {
  put({ chosen: server })
  pi.keep('server', server ?? undefined)
}
/** Null for the nearest, also if the chosen one is not in the list any more. */
export const serverOf = ({ about, chosen }: Pick<State, 'about' | 'chosen'>) => about?.servers.find((s) => s.id === chosen) ?? null

const timed = async <T,>(name: string, data = {}): Promise<[T, number]> => { const begun = performance.now(); const says = await pi.ask<T>(name, data); return [says, performance.now() - begun] }
export async function look() {
  if (state.step) return
  try { put({ about: await pi.ask<About>('about'), trouble: null }) } catch (e) { put({ trouble: toPiError(e).message }) }
}
class Stopped extends Error {}
/** The Pi itself does not answer any more. */
class Gone extends Error {}
let cut: (() => void) | null = null
export const stop = () => { put({ stopping: true }); cut?.() }

/** How long the needle rests on a result before the next step, in ms. */
export const pace = { rest: 950 }
/** The Pi says at least twice a second that it is still there. Pi Remote tries again by itself after 4 seconds without a connection. */
const SILENCE = 3500
interface Line<T> { id?: number; step?: Measure; speed?: number; done?: T }
/** Asks for something that takes a while, and hears how it goes. It never starts twice: only a click may start a test. */
const listen = <T,>(name: string, data: Record<string, unknown>, hear: (step: Measure, speed: number | null) => void) => new Promise<T>((done, fail) => {
  let id: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const end = (run: () => void) => { clearTimeout(timer); cut = null; leave(); run() }
  const broke = () => end(() => fail(new Error(say('brokeOff'))))
  const leave = pi.follow<Line<T>>(name, { ...data, live: true }, (line) => {
    if (line.id !== undefined) { if (id !== null) return broke(); id = line.id }
    clearTimeout(timer)
    timer = setTimeout(broke, SILENCE)
    if (line.done) { const is = line.done; end(() => done(is)) } else if (line.step) hear(line.step, line.speed ?? null)
  }, (e) => end(() => fail(e)))
  cut = () => end(() => fail(new Stopped()))
})

function save(): Test | null {
  const { internet, home, disks } = state.now
  if (!internet && !home && !disks) return null
  const test: Test = { at: new Date().toISOString(), note: '', ...state.now }
  keep(test)
  return test
}
export async function start(): Promise<Test | null> {
  if (state.step) return null
  put({ step: { part: '', is: 'about' }, server: null, speed: null, reached: {}, now: {}, problems: {}, stopping: false })
  const step = (part: Part, is: Step['is']) => { if (state.stopping) throw new Stopped(); put({ step: { part, is }, speed: null }) }
  const reach = (part: Part, is: Measure, speed: number) => put({ reached: { ...state.reached, [keyOf(part, is)]: speed } })
  /** The step is done. Its result stays for a moment, so that people can read it. */
  const rest = async (part: Part, is: Measure, speed: number) => { put({ speed }); reach(part, is, speed); await new Promise((done) => setTimeout(done, pace.rest)) }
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
      let server = serverOf(state)?.id
      if (!server) { step('internet', 'near'); server = (await pi.ask<{ id: string }>('near')).id }
      put({ server })
      step('internet', 'delay')
      const { ms } = await pi.ask<{ ms: number }>('delay', { server })
      const speeds: number[] = [], works: number[] = []
      for (const way of ['down', 'up'] as const) {
        step('internet', way)
        const { bits, busy } = await listen<{ bits: number; busy?: number | null }>(way, { server }, (_, speed) => { if (speed !== null) put({ speed: speed / 1e6 }) })
        speeds.push(rounded(bits / 1e6))
        works.push(busy ?? 0)
        await rest('internet', way, speeds.at(-1)!)
      }
      put({ now: { ...state.now, internet: { download: speeds[0]!, upload: speeds[1]!, delay: rounded(ms), server, ...(works[0]! >= LIMIT && { busy: true }) } } })
    })
    await attempt('home', async () => {
      const speeds: number[] = [], works: number[] = [], delays: number[] = []
      let way: string | null = null
      step('home', 'home')
      for (let n = 0; n < 3; n++) {
        if (state.stopping) throw new Stopped()
        const [got, took] = await timed<{ written: number; bits: number | null; delay: number | null; busy: number | null; link: Link | null }>('home')
        // Some systems don't say what arrived. Then the clock here has to do, without the time that each answer needs.
        speeds.push((got.bits ?? (got.written * 8000) / Math.max(took - empty, 5)) / 1e6)
        put({ speed: middle(speeds) })
        if (got.busy !== null) works.push(got.busy)
        if (got.delay !== null) delays.push(got.delay)
        way = got.link?.kind ?? way
      }
      const home: Home = { speed: rounded(middle(speeds)), delay: delays.length ? rounded(Math.min(...delays)) : null, way, busy: middle(works) >= LIMIT }
      await rest('home', 'home', home.speed)
      put({ now: { ...state.now, home } })
    })
    for (const { at, kind, name } of about.disks.filter(canTest)) await attempt(at, async () => {
      step(at, 'write')
      const got = await listen<Omit<DiskResult, 'at' | 'kind' | 'name'>>('disk', { at }, (is, speed) => {
        const before = state.step!
        if (before.is !== is) { if (state.speed !== null) reach(at, before.is as Measure, state.speed); put({ step: { part: at, is }, speed: null }) }
        if (speed !== null) put({ speed: is === 'write' || is === 'read' ? speed / 1e6 : speed })
      })
      const disk = { at, kind, name, write: rounded(got.write / 1e6), read: rounded(got.read / 1e6), smallWrite: Math.round(got.smallWrite), smallRead: Math.round(got.smallRead), ...(got.busy && { busy: got.busy }) }
      for (const is of ['write', 'read', 'smallWrite'] as const) reach(at, is, disk[is])
      await rest(at, 'smallRead', disk.smallRead)
      put({ now: { ...state.now, disks: [...(state.now.disks ?? []), disk] } })
    })
    // The word may come while the last part still runs.
    if (state.stopping) throw new Stopped()
    return save()
  } catch (e) {
    if (e instanceof Stopped) { put({ now: {}, problems: {} }); pi.tell(say('stopped')); return null }
    put({ trouble: toPiError(e).message })
    // What it measured until then is still true.
    return e instanceof Gone ? save() : null
  } finally { put({ step: null, speed: null, stopping: false }) }
}

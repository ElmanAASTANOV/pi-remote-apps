/** What the program on the device says, and what the window makes of it. */
import { useEffect, useState } from 'preact/hooks'
import { pi, toPiError, type ServiceState } from 'kit'

export interface Place { path: string; /** The name of the disk, or null for the one of the system. */ disk: string | null; free: number | null; /** Bulud kept files there before. */ known: boolean; /** Bulud can write there. */ adds: boolean; /** Whether this person may open it for Bulud. */ open: boolean }
/** One folder, and those in it. */
export interface Inside { path: string; up: string | null; folders: string[]; known: boolean; /** Why the files can't lie right here. */ wrong: string | null; adds: boolean; free: number | null }
/** Somebody with an account. Only the username: what people keep and how they look is theirs. Times are in ms, and 0 for never. */
export interface Person { id: number; username: string; most: number; used: number; off: number; made: number; seen: number; /** Has a password. */ ready: boolean; /** Has a link that still works. */ linked: boolean; devices: number }
export interface Now { set: boolean; folder: string; there: boolean; writes: boolean; size: number; free: number; /** What all accounts can have together at most. */ room: number; used: number; people: Person[]; new: { id?: number; link?: string; word?: string } }
interface Look { set: boolean; home: string | null; places: Place[]; now: Now | null }

let home = pi.device.home
/** "/home/pi/Bulud" is "~/Bulud" for those at home. */
export const short = (path: string) => (path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path)
export const isHome = (path: string) => path === home
export const lookInto = (path: string) => pi.ask<Inside>('folders', { path })

export const LEAST = 10e6
/** How much somebody may get: what the disk has, without what the others were promised. */
export const roomFor = (now: Now, person?: Person) => Math.max(0, now.room - now.people.reduce((n, p) => n + (p.id === person?.id ? 0 : Math.max(p.most, p.used)), 0))
/** The steps of the slider, so that it stops at round numbers: 10 MB at a time, then 100 MB, then 1 GB. */
export const stepOf = (room: number) => (room < 1e9 ? 1e7 : room < 2e10 ? 1e8 : 1e9)
export const roundTo = (n: number, room: number) => Math.min(room, Math.max(LEAST, Math.round(n / stepOf(room)) * stepOf(room)))

export type Busy = 'start' | 'stop' | 'work' | null
export function useBulud() {
  const [service, setService] = useState<ServiceState | null>(null)
  const [look, setLook] = useState<Look | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<Busy>(null)

  const read = async () => {
    try {
      const [state, seen] = [await pi.service.state(), await pi.ask<Look>('look')]
      setService(state)
      home = seen.home ?? home
      setLook(seen)
      setProblem(null)
    } catch (e) { setProblem(toPiError(e).message) }
  }
  useEffect(() => { const [front, clock] = [pi.onFront(() => void read()), pi.every(60, read)]; return () => { front(); clock() } }, [])

  /** Gives what the program says, or the sentence of what went wrong. */
  const run = async (what: Busy, work: () => Promise<Now | null>): Promise<Now | string | null> => {
    setBusy(what)
    try {
      const now = await work()
      setLook((l) => l && { ...l, set: l.set || !!now?.set, now })
      setProblem(null)
      return now
    } catch (e) { return toPiError(e).message } finally { setBusy(null) }
  }
  const start = async () => { const state = await pi.service.start(); setService(state); if (!state.running && state.problem) throw new Error(state.problem) }
  return {
    service, look, problem, busy, read,
    setUp: (folder: string) => run('start', async () => { await start(); return pi.ask<Now>('folder', { folder }) }),
    start: () => run('start', async () => { await start(); return pi.ask<Now>('state') }),
    stop: () => run('stop', async () => { setService(await pi.service.stop()); return null }),
    ask: (what: string, data: Record<string, unknown>) => run('work', () => pi.ask<Now>(what, data)),
  }
}
export type Data = ReturnType<typeof useBulud>

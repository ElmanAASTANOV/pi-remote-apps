/** What the program on the device says, and what the window makes of it. */
import { useEffect, useState } from 'preact/hooks'
import { pi, toPiError, type ServiceState } from 'kit'

export interface Place { path: string; /** The name of the disk, or null for the one of the system. */ disk: string | null; free: number | null; /** How many are there already. */ films: number; /** There may be more: it did not look at everything. */ more: boolean; /** Ulduz can add films there, and not only show them. */ adds: boolean; /** Whether this person may write there. */ open: boolean }
export interface Now { folder: string; there: boolean; adds: boolean; films: number; bytes: number; free: number | null; busy: boolean }
/** One folder, and those in it. */
export interface Inside { path: string; up: string | null; folders: string[]; films: number; more: boolean; /** Why films can't lie right here. */ wrong: string | null; adds: boolean; free: number | null }
interface Look { set: boolean; home: string | null; places: Place[]; now: Now | null }

let home = pi.device.home
/** "/home/pi/Films" is "~/Films" for those at home. */
export const short = (path: string) => (path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path)
export const isHome = (path: string) => path === home
export const lookInto = (path: string) => pi.ask<Inside>('folders', { path })

export type Busy = 'start' | 'stop' | 'password' | 'folder' | null
export function useUlduz() {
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
  // It counts films only while somebody looks, and not often.
  useEffect(() => { const [front, clock] = [pi.onFront(() => void read()), pi.every(60, read)]; return () => { front(); clock() } }, [])

  // After a start or a new folder it finds the films bit by bit. That is the only time it asks more often.
  const looking = !!look?.now?.busy
  useEffect(() => { if (!looking) return; const again = setTimeout(() => void read(), 4000); return () => clearTimeout(again) }, [looking, look])

  /** Gives what went wrong, or null. */
  const run = async (what: Busy, work: () => Promise<Now | null>): Promise<string | null> => {
    setBusy(what)
    try {
      const now = await work()
      setLook((l) => l && { ...l, set: l.set || !!now, now })
      setProblem(null)
      return null
    } catch (e) { return toPiError(e).message } finally { setBusy(null) }
  }
  const start = async () => { const state = await pi.service.start(); setService(state); if (!state.running && state.problem) throw new Error(state.problem) }
  return {
    service, look, problem, busy, read,
    setUp: (password: string, folder: string) => run('start', async () => { await start(); return pi.ask<Now>('setup', { password, folder }) }),
    start: () => run('start', async () => { await start(); return pi.ask<Now>('state') }),
    stop: () => run('stop', async () => { setService(await pi.service.stop()); return null }),
    choosePassword: (password: string) => run('password', () => pi.ask<Now>('password', { password })),
    chooseFolder: (folder: string) => run('folder', () => pi.ask<Now>('folder', { folder })),
  }
}
export type Data = ReturnType<typeof useUlduz>

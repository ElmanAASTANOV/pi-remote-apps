/** The line to the program on the Pi. */
import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError, type PiError, type ServiceState } from 'kit'
import { aheadBy, FAR, type Check, type Levels, type Often, type Past, type Watched } from './facts'
import { say } from './texts'

interface Part { now: number; offline: boolean; /** Its clock is wrong for certain. */ clock: boolean; tell: string; page: boolean; report: Often; order: number[]; new: Watched[] }
export interface Now extends Omit<Part, 'new' | 'order'> { all: Watched[]; /** By how much the clock of the device is ahead of ours. */ ahead: number }

/** The time that goes by on the device, while somebody looks. */
export function useClock(ahead: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 5000); return () => clearInterval(timer) }, [])
  return Math.max(now, Date.now() - 5000) + ahead
}

export function useUptime() {
  const [service, setService] = useState<ServiceState | null>(null)
  const [now, setNow] = useState<Now | null>(null)
  const [problem, setProblem] = useState<PiError | null>(null)
  const [busy, setBusy] = useState<'start' | 'stop' | null>(null)
  const stop = useRef<(() => void) | null>(null)
  /** By how much the two clocks differ, if that is much. */
  const [apart, setApart] = useState(0)
  const differ = useRef(false)
  const compares = useRef(false)
  // What comes by itself may have waited on the way, such as while this computer slept. So this asks, and looks at the clock before and after.
  const compare = async () => {
    if (compares.current) return
    compares.current = true
    try {
      const from = Date.now()
      const by = aheadBy((await pi.ask<Part>('state')).now, from, Date.now())
      differ.current = Math.abs(by) > FAR
      setApart(differ.current ? by : 0)
    } catch { /* the next news asks again */ } finally { compares.current = false }
  }

  const hear = ({ new: news, order, ...rest }: Part) => {
    setProblem(null)
    if (differ.current || Math.abs(rest.now - Date.now()) > FAR) void compare()
    setNow((old) => {
      const known = new Map([...(old?.all ?? []), ...news].map((w) => [w.id, w]))
      return { ...rest, ahead: rest.now - Date.now(), all: order.flatMap((id) => known.get(id) ?? []) }
    })
  }
  const follow = () => {
    stop.current?.()
    stop.current = pi.follow<Part>('follow', {}, hear, (e) => {
      if (e.kind !== 'stopped') return setProblem(e)
      stop.current?.()
      stop.current = null
      setNow(null)
      setService((s) => s && { ...s, running: false })
    })
  }
  const look = async () => {
    try {
      const state = await pi.service.state()
      setService(state)
      setProblem(null)
      if (state.running && !stop.current) follow()
    } catch (e) { setProblem(toPiError(e)) }
  }
  useEffect(() => { void look(); const end = pi.onFront(() => void look()); return () => { end(); stop.current?.() } }, [])
  const turn = async (to: 'start' | 'stop') => {
    setBusy(to)
    try {
      if (to === 'stop') { stop.current?.(); stop.current = null; setNow(null) }
      const state = await pi.service[to]()
      setService(state)
      setProblem(null)
      if (state.running) follow()
    } catch (e) { setProblem(toPiError(e)) } finally { setBusy(null) }
  }
  const ask = (name: string, data = {}) => pi.ask<unknown>(name, data).then(() => true, (e) => { pi.tell(toPiError(e).message, { bad: true }); return false })
  return {
    service, now, apart, problem, busy, look, start: () => turn('start'),
    stop: async () => { if ((await pi.question(say('stop.title'), say('stop.text'), [say('cancel'), say('stop.yes')], 0)) === 1) await turn('stop') },
    hurry: (id?: number) => ask('hurry', { id: id ?? null }),
    pause: (w: Watched) => ask('pause', { id: w.id, paused: !w.paused }),
    remove: async (w: Watched) => (await pi.question(say('remove.title', { name: w.name }), say('remove.text'), [say('cancel'), say('remove')], 0)) === 1 && ask('remove', { id: w.id }),
    showPage: (on: boolean) => ask('page', { on }),
    reportEvery: (every: Often) => ask('report', { every }),
  }
}
export type Uptime = ReturnType<typeof useUptime>

/** The past of one of them. It is read again when there is something new, but not more than once a minute. */
export function usePast(w: Watched) {
  const [past, setPast] = useState<Past | null>(null)
  const turn = `${w.id}/${w.state}/${Math.floor((w.beats.at(-1)?.[0] ?? 0) / 60_000)}`
  useEffect(() => {
    let over = false
    pi.ask<Past>('one', { id: w.id }).then((p) => { if (!over) setPast(p) }, () => {}) // the list says what is wrong
    return () => { over = true }
  }, [turn])
  return past
}

export const save = (check: Check) => pi.ask<{ id: number }>('save', { check })
export const tryOut = (check: Check) => pi.ask<{ ms: number; clock: boolean; why: string | null; cert: number | null; levels: Levels }>('try', { check })
export const tellTo = (to: string) => pi.ask<null>('tell', { to })
/** One about the time until now. */
export const sendReport = (every: Often) => pi.ask<null>('send', { every })
export const testMessage = (to: string) => pi.ask<null>('test', { to })

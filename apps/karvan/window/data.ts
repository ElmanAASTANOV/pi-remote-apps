import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { dates, digits } from 'kit/language'
import { changeAll, getBook, load, useBook, type Change } from './file'
import { getApps, loadApps, NotArrived, NotSent, send, useApps, type Answer, type App } from './program'
import { addressOf, followed, fromCurl, hereOf, newId, newRequest, titleOf, type Collection, type Req } from './request'
import { say } from './texts'

const KNOWN = [200, 201, 202, 204, 206, 301, 302, 303, 304, 307, 308, 400, 401, 403, 404, 405, 406, 408, 409, 410, 413, 415, 418, 422, 429, 500, 501, 502, 503, 504] as const
export const wordOf = (status: number) => { const known = KNOWN.find((n) => n === status); return known ? say(`status.${known}`) : '' }
export const toneOf = (status: number) => (status < 300 ? 'good' : status < 400 ? 'moved' : status < 500 ? 'warn' : 'bad')
export const sumOf = ({ times: t }: Answer) => t.find + t.reach + t.safe + t.wait + t.load
export const span = (ms: number) => (ms < 0.95 ? '< 1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${digits(ms / 1000, ms < 10_000 ? 1 : 0)} s`)
export const device = pi.device.name || say('device')
/** The app that a request goes to, if we know it. It may listen on another port by now. */
export function appOf(r: Req): App | null {
  if (!r.to) return null
  const { app, port } = r.to, all = getApps().apps
  return (app ? (all.find((a) => a.name === app && a.port === port) ?? all.find((a) => a.name === app)) : all.find((a) => a.port === port)) ?? null
}

/** One that was sent. `request` is there only if it was not saved. */
export interface Recent { id: string; at: number; of: string; request?: Req; status: number | null; ms: number }
/** How it went: on its way, here, or not at all. `sent` is the request as it left, `at` when this began. */
export type Trip = { sent: Req; at: number } & ({ is: 'going'; /** One that nobody waits for any more has to end first. */ behind: boolean } | { is: 'here'; answer: Answer; /** How long the way to the Pi and back took, beside what the Pi did. */ way: number } | { is: 'failed'; message: string; /** Which part of the way failed: to the Pi, or from there on. 0 if it never left. */ leg: 0 | 1 | 2; /** The certificate is the only thing in the way. */ certificate: boolean })

/** Pi Remote keeps 64 kB for an app on this computer. What does not fit is only remembered until the window closes. */
let timer: ReturnType<typeof setTimeout> | undefined
function remember(drafts: Record<string, Req>, recent: Recent[], fresh: Req | null) {
  clearTimeout(timer)
  timer = setTimeout(() => {
    const small = <T,>(value: T, most: number) => (JSON.stringify(value).length < most ? value : undefined)
    let few = recent
    while (few.length && !small(few, 16_000)) few = few.slice(0, -1)
    pi.keep('recent', few)
    pi.keep('drafts', small(drafts, 16_000))
    pi.keep('fresh', small(fresh, 8000) ?? undefined)
  }, 400)
}
/** How many answers stay in memory. Each may have up to 2 MB. */
const MOST_TRIPS = 12
/** The program answers one after the other, also what nobody waits for any more. */
let busy: Promise<unknown> | null = null

export function useKarvan() {
  const { collections, ready, trouble, locked } = useBook()
  useApps()
  const [mine, setMine] = useState<Req>(() => pi.kept<Req>('fresh') ?? newRequest())
  /** What somebody changed and did not save yet, by the id of the request. */
  const [drafts, setDrafts] = useState<Record<string, Req>>(() => pi.kept('drafts') ?? {})
  const [trips, setTrips] = useState<Record<string, Trip>>({})
  const [recent, setRecent] = useState<Recent[]>(() => pi.kept('recent') ?? [])
  const turn = useRef<Record<string, number>>({})
  useEffect(() => { void load(); void loadApps(); return pi.onFront(() => { void load(); void loadApps() }) }, [])

  const find = (id: string) => collections.flatMap((c) => c.requests).find((r) => r.id === id) ?? null
  const home = collections.find((c) => c.requests.some((r) => r.id === mine.id)) ?? null
  const saved = find(mine.id)
  const now = (saved && (drafts[mine.id] ?? saved)) ?? mine
  const changed = saved ? !!drafts[now.id] : !!(now.url || now.to)
  useEffect(() => remember(drafts, recent, saved || !(now.url || now.to) ? null : now), [drafts, recent, saved ? null : now])

  const forget = (id: string) => setDrafts(({ [id]: _, ...rest }) => rest)
  /** As it is on screen, also for what began a while ago. */
  const shown = useRef({ now, saved })
  shown.current = { now, saved }
  const change = (more: Partial<Req>) => {
    const { now, saved } = shown.current, next = { ...now, ...more }
    shown.current = { now: next, saved }
    setMine(next)
    if (saved) setDrafts((all) => { const { [next.id]: _, ...rest } = all; return JSON.stringify(next) === JSON.stringify(saved) ? rest : { ...all, [next.id]: next } })
  }
  const open = (r: Req) => setMine(r)
  const start = (more: Partial<Req> = {}) => setMine(newRequest(more))
  /** Takes an address, or a whole line for curl. An address on this Pi becomes its app. */
  const type = (text: string) => {
    const read = /^\s*curl\s/.test(text) ? fromCurl(text) : null
    const url = read?.url ?? text
    const here = now.to && !read ? null : hereOf(url)
    const app = here && getApps().apps.find((a) => a.port === here.port)
    if (read) pi.tell(say('fromCurl'))
    if (app) return change({ ...read, to: { app: app.name, port: app.port }, url: here.rest })
    if (/^https?:\/\//i.test(url)) return change({ ...read, to: null, url })
    change({ ...read, url })
  }

  const update = (id: string, run: (c: Collection) => Collection): Change => (all) => all.map((c) => (c.id === id ? run(c) : c))
  const save = (to: string | null = home?.id ?? null) => {
    if (!to) return
    const r = { ...now, name: now.name || titleOf(now) }
    if (!changeAll((all) => (all.some((c) => c.requests.some((o) => o.id === r.id)) ? all.map((c) => ({ ...c, requests: c.requests.map((o) => (o.id === r.id ? r : o)) })) : update(to, (c) => ({ ...c, requests: [...c.requests, r] }))(all)))) return
    forget(r.id)
    setMine(r)
    pi.tell(say('savedIn', { name: getBook().collections.find((c) => c.id === to)?.name ?? '' }))
  }
  const undo = () => { if (saved) { forget(now.id); setMine(saved) } }
  const add = (name: string) => { const c: Collection = { id: newId(), name, requests: [] }; changeAll((all) => (all.some((o) => o.id === c.id) ? all : [...all, c])); return c.id }
  const copy = (r: Req) => {
    const twin = { ...r, id: newId(), name: say('copyOf', { name: titleOf(r) }) }
    if (changeAll((all) => all.map((c) => ({ ...c, requests: c.requests.flatMap((o) => (o.id === r.id ? [o, twin] : [o])) })))) setMine(twin)
  }
  /** Puts a request before another one, or at the end of a collection. */
  const move = (id: string, to: string, before: string | null) => {
    if (id === before) return
    changeAll((all) => {
      const r = all.flatMap((c) => c.requests).find((o) => o.id === id)
      if (!r || !all.some((c) => c.id === to)) return all
      return all.map((c) => {
        const others = c.requests.filter((o) => o.id !== id)
        if (c.id !== to) return others.length === c.requests.length ? c : { ...c, requests: others }
        const at = others.findIndex((o) => o.id === before)
        return { ...c, requests: at < 0 ? [...others, r] : [...others.slice(0, at), r, ...others.slice(at)] }
      })
    })
  }
  const drop = (id: string) => {
    const c = collections.find((c) => c.requests.some((r) => r.id === id))
    if (!c) return
    const at = c.requests.findIndex((r) => r.id === id), r = c.requests[at]!, next = c.requests[at + 1]?.id
    if (!changeAll((all) => all.map((c) => ({ ...c, requests: c.requests.filter((r) => r.id !== id) })))) return
    pi.tell(say('deleted', { name: titleOf(r) }), { button: say('undo'), run: () => changeAll(update(c.id, (c) => { const at = c.requests.findIndex((o) => o.id === next); return { ...c, requests: at < 0 ? [...c.requests, r] : [...c.requests.slice(0, at), r, ...c.requests.slice(at)] } })) })
  }
  const dropAll = (id: string) => {
    const at = collections.findIndex((c) => c.id === id), c = collections[at]
    if (!c || !changeAll((all) => all.filter((c) => c.id !== id))) return
    if (c.requests.length) pi.tell(say('deletedAll', { name: c.name }), { button: say('undo'), run: () => changeAll((all) => [...all.slice(0, at), c, ...all.slice(at)]) })
  }
  const rename = (id: string, name: string) => { const c = collections.find((c) => c.id === id); if (c && name.trim() && name.trim() !== c.name) changeAll(update(id, (c) => ({ ...c, name: name.trim().slice(0, 80) }))) }

  const go = async (r: Req = now) => {
    if ((!r.url && !r.to) || trips[r.id]?.is === 'going') return
    if (r.method === 'DELETE' && (await pi.question(say('delete.title', { to: (appOf(r)?.title ?? addressOf(r).split('/')[2] ?? '').slice(0, 100) }), `${addressOf(r).slice(0, 600)}\n\n${say('delete.text')}`, [say('cancel'), say('send')], 0)) !== 1) return
    const mine = (turn.current[r.id] = (turn.current[r.id] ?? 0) + 1)
    const isMine = () => turn.current[r.id] === mine
    const set = (trip: Trip) => { if (isMine()) setTrips(({ [r.id]: _, ...rest }) => Object.fromEntries([...Object.entries(rest).slice(1 - MOST_TRIPS), [r.id, trip]])) }
    const note = (status: number | null, ms: number) => setRecent((all) => [{ id: newId(), at: Date.now(), of: r.id, ...(!getBook().collections.some((c) => c.requests.some((o) => o.id === r.id)) && { request: r }), status, ms }, ...all].slice(0, 30))
    set({ is: 'going', sent: r, at: Date.now(), behind: !!busy })
    while (busy) await busy
    if (!isMine()) return
    const run = send(r, appOf(r)?.title ?? null)
    const quiet = (busy = run.then(() => {}, () => {}).finally(() => { if (busy === quiet) busy = null }))
    set({ is: 'going', sent: r, at: Date.now(), behind: false })
    try {
      const { answer, way } = await run
      set({ is: 'here', sent: r, at: Date.now(), answer, way })
      note(answer.status, sumOf(answer))
      pi.buzz()
      const { port } = answer
      if (port && r.to && shown.current.now.id === r.id && shown.current.now.to?.app === r.to.app) { change({ to: { ...r.to, port } }); pi.tell(say('movedPort', { app: appOf(r)?.title ?? r.to.app, port })) }
    } catch (e) {
      const error = toPiError(e)
      set({ is: 'failed', sent: r, at: Date.now(), message: error.message, leg: error instanceof NotSent ? 0 : error instanceof NotArrived ? 2 : 1, certificate: error instanceof NotArrived && error.kind === 'denied' })
      if (!(error instanceof NotSent)) note(null, 0)
    }
  }
  const stopWaiting = () => { turn.current[now.id] = (turn.current[now.id] ?? 0) + 1; setTrips(({ [now.id]: _, ...rest }) => rest) }
  const goAs = (next: Req) => { change(next); void go(next) }
  const follow = (to: string) => {
    const trip = trips[now.id]
    if (trip?.is !== 'here') return
    try { goAs(followed(trip.sent, trip.answer.status, to)) } catch { pi.tell(say('moved.nowhere'), { bad: true }) }
  }
  const trust = () => goAs({ ...now, anyCertificate: true })
  /** Those that were deleted since then are left out. */
  const past = recent.flatMap((p) => { const r = find(p.of); const is = r ? (drafts[p.of] ?? r) : p.request; return is ? [{ ...p, request: is }] : [] })
  return { collections, ready, trouble, locked, now, home, saved, changed, drafts, recent: past, trip: trips[now.id] ?? null, change, open, start, type, save, undo, add, copy, move, drop, dropAll, rename, go, stopWaiting, follow, trust }
}
export type Karvan = ReturnType<typeof useKarvan>

/** Counts up while a request is on its way. */
export function useSince(since: number | null) {
  const [, setTick] = useState(0)
  useEffect(() => { if (since === null) return; const timer = setInterval(() => setTick((n) => n + 1), 100); return () => clearInterval(timer) }, [since])
  return since === null ? 0 : Date.now() - since
}
const clock = dates({ hour: '2-digit', minute: '2-digit' }), day = dates({ day: 'numeric', month: 'short' })
export const ago = (at: number) => { const s = Math.round((Date.now() - at) / 1000), then = new Date(at); return s < 50 ? say('justNow') : s < 3600 ? say('minutesAgo', { n: Math.round(s / 60) }) : (then.toDateString() === new Date().toDateString() ? clock : day).format(then) }

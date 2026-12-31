import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { changeAll, getBook, load, useBook, type Change } from './file'
import { getApps, loadApps, NotArrived, NotSent, send, useApps, type Answer, type App } from './program'
import { addressOf, followed, fromCurl, hereOf, newId, newRequest, titleOf, type Collection, type Req } from './request'

const WORDS: Record<number, string> = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No content', 206: 'A part', 301: 'Moved', 302: 'Found', 303: 'See there', 304: 'Not modified', 307: 'Moved for now', 308: 'Moved', 400: 'Bad request', 401: 'Not signed in', 403: 'Forbidden', 404: 'Not found', 405: 'Wrong method', 406: 'Not acceptable', 408: 'Too slow', 409: 'Conflict', 410: 'Gone', 413: 'Too large', 415: 'Wrong type', 418: 'A teapot', 422: 'Not accepted', 429: 'Too many requests', 500: 'Error in the app', 501: 'Not built', 502: 'Bad gateway', 503: 'Not ready', 504: 'Too slow' }
export const wordOf = (status: number) => WORDS[status] ?? ''
export const toneOf = (status: number) => (status < 300 ? 'good' : status < 400 ? 'moved' : status < 500 ? 'warn' : 'bad')
export const sumOf = ({ times: t }: Answer) => t.find + t.reach + t.safe + t.wait + t.load
export const span = (ms: number) => (ms < 0.95 ? '< 1 ms' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`)
export const device = pi.device.name || 'the device'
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
    if (read) pi.tell('Filled in from curl')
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
    pi.tell(`Saved in ${getBook().collections.find((c) => c.id === to)?.name}`)
  }
  const undo = () => { if (saved) { forget(now.id); setMine(saved) } }
  const add = (name: string) => { const c: Collection = { id: newId(), name, requests: [] }; changeAll((all) => (all.some((o) => o.id === c.id) ? all : [...all, c])); return c.id }
  const copy = (r: Req) => {
    const twin = { ...r, id: newId(), name: `${titleOf(r)} copy` }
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
    pi.tell(`Deleted “${titleOf(r)}”`, { button: 'Undo', run: () => changeAll(update(c.id, (c) => { const at = c.requests.findIndex((o) => o.id === next); return { ...c, requests: at < 0 ? [...c.requests, r] : [...c.requests.slice(0, at), r, ...c.requests.slice(at)] } })) })
  }
  const dropAll = (id: string) => {
    const at = collections.findIndex((c) => c.id === id), c = collections[at]
    if (!c || !changeAll((all) => all.filter((c) => c.id !== id))) return
    if (c.requests.length) pi.tell(`Deleted “${c.name}” and its requests`, { button: 'Undo', run: () => changeAll((all) => [...all.slice(0, at), c, ...all.slice(at)]) })
  }
  const rename = (id: string, name: string) => { const c = collections.find((c) => c.id === id); if (c && name.trim() && name.trim() !== c.name) changeAll(update(id, (c) => ({ ...c, name: name.trim().slice(0, 80) }))) }

  const go = async (r: Req = now) => {
    if ((!r.url && !r.to) || trips[r.id]?.is === 'going') return
    if (r.method === 'DELETE' && (await pi.question(`Send DELETE to ${(appOf(r)?.title ?? addressOf(r).split('/')[2] ?? '').slice(0, 100)}?`, `${addressOf(r).slice(0, 600)}\n\nWhat it deletes may be gone for good.`, ['Cancel', 'Send'])) !== 1) return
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
      if (port && r.to && shown.current.now.id === r.id && shown.current.now.to?.app === r.to.app) { change({ to: { ...r.to, port } }); pi.tell(`${appOf(r)?.title ?? r.to.app} listens on port ${port} now`) }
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
    try { goAs(followed(trip.sent, trip.answer.status, to)) } catch { pi.tell('The answer names no address that anybody could follow', { bad: true }) }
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
export const ago = (at: number) => { const s = Math.round((Date.now() - at) / 1000), then = new Date(at); return s < 50 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : then.toDateString() === new Date().toDateString() ? then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : then.toLocaleDateString([], { day: 'numeric', month: 'short' }) }

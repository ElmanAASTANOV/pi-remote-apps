import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { APPS, SAMPLE, send, type Answer, type App } from './pretend'
import { addressOf, fromCurl, hereOf, missingIn, newId, newRequest, titleOf, type Collection, type Req, type Value } from './request'

const WORDS: Record<number, string> = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No content', 301: 'Moved', 302: 'Found', 304: 'Not modified', 307: 'Moved for now', 308: 'Moved', 400: 'Bad request', 401: 'Not signed in', 403: 'Forbidden', 404: 'Not found', 405: 'Wrong method', 409: 'Conflict', 415: 'Wrong type', 422: 'Not accepted', 429: 'Too many requests', 500: 'Error in the app', 502: 'Bad gateway', 503: 'Not ready', 504: 'Too slow' }
export const wordOf = (status: number) => WORDS[status] ?? ''
export const toneOf = (status: number) => (status < 300 ? 'good' : status < 400 ? 'moved' : status < 500 ? 'warn' : 'bad')
export const sumOf = ({ times: t }: Answer) => t.find + t.reach + t.safe + t.wait + t.load
export const span = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`)
export const device = pi.device.name || 'the device'
export const appOf = (r: Req): App | null => (r.to ? (APPS.find((a) => a.name === r.to!.app) ?? null) : null)

export interface Recent { id: string; at: number; request: Req; status: number | null; ms: number }
/** How it went: on its way, there, or not. */
export type Trip = { is: 'going'; since: number } | { is: 'here'; answer: Answer } | { is: 'failed'; message: string }

export function useKarvan() {
  const [collections, setCollections] = useState<Collection[]>(SAMPLE)
  const [now, setNow] = useState<Req>(SAMPLE[0]!.requests[0]!)
  /** What somebody changed and did not save yet, by the id of the request. */
  const [drafts, setDrafts] = useState<Record<string, Req>>({})
  const [trips, setTrips] = useState<Record<string, Trip>>({})
  const [recent, setRecent] = useState<Recent[]>([])
  const turn = useRef<Record<string, number>>({})

  const home = collections.find((c) => c.requests.some((r) => r.id === now.id)) ?? null
  const saved = home?.requests.find((r) => r.id === now.id) ?? null
  const values = home?.values ?? []
  const missing = useMemo(() => missingIn(now, values), [now, values])
  const changed = saved ? !!drafts[now.id] : !!now.url

  const change = (more: Partial<Req>) => {
    const next = { ...now, ...more }
    setNow(next)
    if (saved) setDrafts((all) => { const { [next.id]: _, ...rest } = all; return JSON.stringify(next) === JSON.stringify(saved) ? rest : { ...all, [next.id]: next } })
  }
  const open = (r: Req) => setNow(drafts[r.id] ?? r)
  const start = (more: Partial<Req> = {}) => setNow(newRequest(more))
  /** Takes an address, or a whole line for curl. An address on this Pi becomes its app. */
  const type = (text: string) => {
    const read = /^\s*curl\s/.test(text) ? fromCurl(text) : null
    const url = read?.url ?? text
    const here = now.to && !read ? null : hereOf(url)
    const app = here && APPS.find((a) => a.port === here.port)
    if (read) pi.tell('Filled in from curl')
    if (app) return change({ ...read, to: { app: app.name, port: app.port }, url: here.rest })
    if (/^https?:\/\//i.test(url)) return change({ ...read, to: null, url })
    change({ ...read, url })
  }
  const update = (id: string, run: (c: Collection) => Collection) => setCollections((all) => all.map((c) => (c.id === id ? run(c) : c)))
  const save = (to: string | null = home?.id ?? null) => {
    if (!to) return
    const r = { ...now, name: now.name || titleOf(now) }
    update(to, (c) => ({ ...c, requests: c.requests.some((o) => o.id === r.id) ? c.requests.map((o) => (o.id === r.id ? r : o)) : [...c.requests, r] }))
    setDrafts(({ [r.id]: _, ...rest }) => rest)
    setNow(r)
    pi.tell(`Saved in ${collections.find((c) => c.id === to)?.name}`)
  }
  const undo = () => { if (saved) { setDrafts(({ [now.id]: _, ...rest }) => rest); setNow(saved) } }
  const add = (name: string) => { const c: Collection = { id: newId(), name, requests: [], values: [] }; setCollections((all) => [...all, c]); return c.id }
  const copy = (r: Req, to: string) => { const mine = { ...r, id: newId(), name: `${titleOf(r)} copy` }; update(to, (c) => ({ ...c, requests: c.requests.flatMap((o) => (o.id === r.id ? [o, mine] : [o])) })); setNow(mine) }
  const back = (text: string) => { const before = collections; pi.tell(text, { button: 'Undo', run: () => setCollections(before) }) }
  const drop = (id: string) => { back(`Deleted “${titleOf(collections.flatMap((c) => c.requests).find((r) => r.id === id)!)}”`); setCollections((all) => all.map((c) => ({ ...c, requests: c.requests.filter((r) => r.id !== id) }))) }
  const dropAll = (id: string) => { back(`Deleted “${collections.find((c) => c.id === id)?.name}” and its requests`); setCollections((all) => all.filter((c) => c.id !== id)) }
  const setValues = (next: Value[]) => { if (home) update(home.id, (c) => ({ ...c, values: next })) }

  const go = async (r: Req = now) => {
    if (!r.url && !r.to) return
    if (missing.length && r === now) return setTrips((all) => ({ ...all, [r.id]: { is: 'failed', message: `Nobody gave {{${missing[0]}}} a value yet` } }))
    if (r.method === 'DELETE' && (await pi.question(`Send DELETE to ${appOf(r)?.title ?? addressOf(r).split('/')[2]}?`, `${addressOf(r)}\n\nWhat it deletes may be gone for good.`, ['Cancel', 'Send'])) !== 1) return
    const mine = (turn.current[r.id] = (turn.current[r.id] ?? 0) + 1)
    const set = (trip: Trip) => { if (turn.current[r.id] === mine) setTrips((all) => ({ ...all, [r.id]: trip })) }
    const note = (status: number | null, ms: number) => setRecent((all) => [{ id: newId(), at: Date.now(), request: r, status, ms }, ...all].slice(0, 30))
    set({ is: 'going', since: Date.now() })
    try {
      const answer = await send(r, values)
      set({ is: 'here', answer }); note(answer.status, sumOf(answer))
      pi.buzz()
    } catch (e) { set({ is: 'failed', message: toPiError(e).message }); note(null, 0) }
  }
  const stopWaiting = () => { turn.current[now.id] = (turn.current[now.id] ?? 0) + 1; setTrips(({ [now.id]: _, ...rest }) => rest) }
  const follow = (to: string) => { const next = { ...now, url: /^https?:/.test(to) ? to : to, ...(/^https?:/.test(to) && { to: null }) }; change(next); void go(next) }
  return { collections, now, home, saved, values, missing, changed, drafts, recent, trip: trips[now.id] ?? null, change, open, start, type, save, undo, add, copy, drop, dropAll, setValues, rename: (id: string, name: string) => update(id, (c) => ({ ...c, name })), go, stopWaiting, follow }
}
export type Karvan = ReturnType<typeof useKarvan>

/** Counts up while a request is on its way. */
export function useSince(since: number | null) {
  const [, setTick] = useState(0)
  useEffect(() => { if (since === null) return; const timer = setInterval(() => setTick((n) => n + 1), 100); return () => clearInterval(timer) }, [since])
  return since === null ? 0 : Date.now() - since
}
export const ago = (at: number) => { const s = Math.round((Date.now() - at) / 1000); return s < 50 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }

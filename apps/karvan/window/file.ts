/** The collections, kept in one file on the Pi. Read when the window comes to the front, written after each change. */
import { useSyncExternalStore } from 'preact/compat'
import { pi, toPiError } from 'kit'
import { METHODS, newId, newRequest, type Body, type BodyKind, type Collection, type Pair, type Req } from './request'

export const PATH = `${pi.device.home.replace(/\/$/, '')}/Requests.json`

// ---- the text of the file

type Raw = Record<string, unknown>
const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRaw) : [])
const pairs = (v: unknown): Pair[] => list(v).map((p) => ({ ...p, on: p.on !== false, name: text(p.name), value: text(p.value) }))
const KINDS: BodyKind[] = ['none', 'json', 'form', 'text', 'file']

function readRequest(raw: Raw): Req {
  const { to, body } = raw
  const b = isRaw(body) ? body : {}
  const port = isRaw(to) ? Number(to.port) : 0
  return newRequest({
    ...raw, id: text(raw.id) || newId(), name: text(raw.name), url: text(raw.url),
    method: /^[A-Za-z-]{1,20}$/.test(text(raw.method)) ? text(raw.method).toUpperCase() : METHODS[0],
    to: isRaw(to) && Number.isInteger(port) && port > 0 && port < 65536 ? { app: text(to.app), port } : null,
    off: list(raw.off).map((p) => ({ on: false, name: text(p.name), value: text(p.value), at: Number(p.at) || 0 })),
    headers: pairs(raw.headers),
    body: { kind: KINDS.includes(b.kind as BodyKind) ? (b.kind as BodyKind) : 'none', text: text(b.text), form: pairs(b.form), file: text(b.file) || null },
  })
}
/** Null if this is no file of ours. Parts that we don't know stay where they are. */
export function readFile(words: string): { collections: Collection[]; rest: Raw } | null {
  if (!words.trim()) return { collections: [], rest: {} }
  let raw: unknown
  try { raw = JSON.parse(words) } catch { return null }
  if (!isRaw(raw) || !Array.isArray(raw.collections)) return null
  const { collections, ...rest } = raw
  const seen = new Set<string>()
  const once = <T extends { id: string }>(one: T): T => { const it = seen.has(one.id) ? { ...one, id: newId() } : one; seen.add(it.id); return it }
  return { rest, collections: list(collections).map((c) => once({ ...c, id: text(c.id) || newId(), name: text(c.name) || 'Requests', requests: list(c.requests).map((r) => once(readRequest(r))) })) }
}
/** Only what says something, so that people can read it too. */
export function writeFile(collections: Collection[], rest: Raw = {}): string {
  const short = (p: Pair) => { const { on, ...more } = p; return on ? more : { ...more, on } }
  const bodyOf = ({ kind, text, form, file }: Body) => ({ kind, ...(text && { text }), ...(form.length && { form: form.map(short) }), ...(file && { file }) })
  const requestOf = ({ to, off, headers, body, anyCertificate, ...more }: Req) => ({
    ...more, ...(to && { to }), ...(off.length && { off: off.map(({ on: _, ...p }) => p) }), ...(headers.length && { headers: headers.map(short) }),
    ...((body.kind !== 'none' || body.text || body.form.length || body.file) && { body: bodyOf(body) }), ...(anyCertificate && { anyCertificate }),
  })
  return `${JSON.stringify({ ...rest, collections: collections.map((c) => ({ ...c, requests: c.requests.map(requestOf) })) }, null, 2)}\n`
}

// ---- the file on the device

/** A change by the ids of things, so that it also fits when somebody else changed the file in the meantime. */
export type Change = (all: Collection[]) => Collection[]
export interface Book {
  /** What is on the device, and with it the changes that are still on their way. */
  saved: Collection[]
  collections: Collection[]
  waiting: Change[]
  rest: Raw
  /** Null if there is no file yet. */
  version: string | null
  ready: boolean
  /** Why nothing can be saved here. */
  locked: string | null
  trouble: string | null
}
let book: Book = { saved: [], collections: [], waiting: [], rest: {}, version: null, ready: false, locked: null, trouble: null }
const watchers = new Set<() => void>()
export const getBook = () => book
export const useBook = () => useSyncExternalStore((run) => { watchers.add(run); return () => watchers.delete(run) }, getBook)
function put(more: Partial<Book>) {
  const waited = book.waiting.length > 0
  book = { ...book, ...more }
  if (waited !== book.waiting.length > 0) pi.unsaved(!waited)
  watchers.forEach((run) => run())
}
const apply = (all: Collection[], changes: Change[]) => changes.reduce((now, change) => change(now), all)

/** All work on the file goes one after the other. */
let line: Promise<unknown> = Promise.resolve()
function queue<T>(work: () => Promise<T>): Promise<T> {
  const mine = line.then(work)
  line = mine.catch(() => {})
  return mine
}
async function read() {
  try {
    const file = await pi.files.read(PATH)
    const is = readFile(file.text)
    // Whatever it is, it belongs to somebody. So it is not written over.
    if (!is) return put({ ready: true, locked: 'Requests.json is not in order, so Karvan can’t read it. Nothing is saved until it is.', trouble: null })
    put({ saved: is.collections, collections: apply(is.collections, book.waiting), rest: is.rest, version: file.version, ready: true, trouble: null, locked: file.writable ? null : 'You may read Requests.json, but not change it.' })
  } catch (e) {
    const error = toPiError(e)
    if (error.kind !== 'missing') { put({ trouble: error.message }); throw error }
    // Somebody deleted it while a change is on its way. Then writing makes it again, with all that is on screen.
    if (book.waiting.length && book.version !== null) return put({ version: null })
    put({ saved: [], collections: apply([], book.waiting), rest: {}, version: null, ready: true, locked: null, trouble: null })
  }
}
async function write() {
  try {
    for (let tries = 0; book.waiting.length; tries++) {
      if (!book.ready) await read()
      if (book.locked) { const { locked } = book; put({ waiting: [], collections: book.saved }); return pi.tell(locked!, { bad: true }) }
      const { collections, waiting, version, rest } = book
      const words = writeFile(collections, rest)
      try {
        const now = await (version === null ? pi.files.create(PATH, words) : pi.files.write(PATH, words, version))
        put({ saved: collections, version: now.version, waiting: book.waiting.filter((c) => !waiting.includes(c)), trouble: null })
        tries = 0
        // There may be keys in it. A new file could be read by everybody on the device.
        if (version === null) await pi.ask('guard', {}, PATH).catch((e) => pi.tell(toPiError(e).message, { bad: true }))
      } catch (e) {
        const { kind } = toPiError(e)
        if (tries > 3) throw e
        if (kind === 'changed' || kind === 'exists') await read()
        else if (kind === 'missing' && version !== null) put({ version: null })
        else throw e
      }
    }
  } catch (e) { put({ trouble: toPiError(e).message }) }
}
/** Shows a change at once and saves it. False if nothing can be saved. */
export function changeAll(change: Change): boolean {
  if (book.locked) { pi.tell(book.locked, { bad: true }); return false }
  put({ waiting: [...book.waiting, change], collections: change(book.collections) })
  void queue(write)
  return true
}
export const load = () => queue(async () => { await read(); await write() }).catch(() => {})

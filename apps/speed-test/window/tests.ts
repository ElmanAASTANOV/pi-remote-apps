/** The earlier tests, kept in one file on the Pi. Read when the window comes to the front, written after each change. */
import { useSyncExternalStore } from 'preact/compat'
import { pi, toPiError } from 'kit'
import type { DiskResult, Home, Internet, Kind, Test, Wifi } from './facts'
import { say } from './texts'

export const PATH = `${pi.device.home.replace(/\/$/, '')}/Speed Tests.json`

// ---- the text of the file

type Raw = Record<string, unknown>
const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const signed = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const text = (v: unknown) => (typeof v === 'string' ? v : null)
const KINDS: Kind[] = ['card', 'chip', 'usb', 'nvme', 'disk']

const internet = (r: Raw): Internet => ({ ...r, download: number(r.download), upload: number(r.upload), delay: number(r.delay) })
const home = (r: Raw): Home => ({ ...r, speed: number(r.speed), delay: signed(r.delay), way: text(r.way), busy: r.busy === true })
const wifi = (r: Raw): Wifi => ({ ...r, signal: signed(r.signal), rate: signed(r.rate) })
const disk = (r: Raw): DiskResult => ({ ...r, at: text(r.at) ?? '/', kind: KINDS.includes(r.kind as Kind) ? (r.kind as Kind) : 'disk', name: text(r.name), write: number(r.write), read: number(r.read), smallWrite: number(r.smallWrite), smallRead: number(r.smallRead) })
/** Null for what has no date, and so is no test. */
function readTest(r: Raw): Test | null {
  const at = text(r.at)
  if (!at || Number.isNaN(Date.parse(at))) return null
  const { internet: i, home: h, wifi: w, disks: d, ...more } = r
  return { ...more, at, note: text(r.note) ?? '', ...(isRaw(i) && { internet: internet(i) }), ...(isRaw(h) && { home: home(h) }), ...(isRaw(w) && { wifi: wifi(w) }), ...(Array.isArray(d) && { disks: d.filter(isRaw).map(disk) }) }
}
/** Null if this is no file of ours. Parts that we don't know stay where they are. */
export function readFile(words: string): { tests: Test[]; rest: Raw } | null {
  if (!words.trim()) return { tests: [], rest: {} }
  let raw: unknown
  try { raw = JSON.parse(words) } catch { return null }
  if (!isRaw(raw) || !Array.isArray(raw.tests)) return null
  const { tests, ...rest } = raw
  const all = (tests as unknown[]).map((t) => (isRaw(t) ? readTest(t) : null))
  // Whoever wrote something else into it wants to keep it.
  if (all.includes(null)) return null
  return { rest, tests: (all as Test[]).toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)) }
}
/** One line for each test, the newest first, so that people can read and compare them there too. */
export function writeFile(tests: Test[], rest: Raw = {}): string {
  const head = Object.entries(rest).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},\n`).join('')
  return `{\n${head}  "tests": [${tests.map((t) => `\n    ${JSON.stringify(t)}`).join(',')}${tests.length ? '\n  ' : ''}]\n}\n`
}

// ---- the file on the device

/** A change that also fits when somebody else changed the file in the meantime. */
type Change = (all: Test[]) => Test[]
interface Book {
  /** What is on the device, and with it the changes that are still on their way. */
  saved: Test[]
  tests: Test[]
  waiting: Change[]
  rest: Raw
  /** Null if there is no file yet. */
  version: string | null
  ready: boolean
  /** Why nothing can be saved here. */
  locked: string | null
  trouble: string | null
}
let book: Book = { saved: [], tests: [], waiting: [], rest: {}, version: null, ready: false, locked: null, trouble: null }
const watchers = new Set<() => void>()
export const getBook = () => book
export const useBook = () => useSyncExternalStore((run) => { watchers.add(run); return () => watchers.delete(run) }, () => book)
function put(more: Partial<Book>) {
  const waited = book.waiting.length > 0
  book = { ...book, ...more }
  if (waited !== book.waiting.length > 0) pi.unsaved(!waited)
  watchers.forEach((run) => run())
}
const apply = (all: Test[], changes: Change[]) => changes.reduce((now, change) => change(now), all)

/** All work on the file goes one after the other. */
let line: Promise<unknown> = Promise.resolve()
function queue(work: () => Promise<void>): Promise<void> {
  const mine = line.then(work)
  line = mine.catch(() => {})
  return mine
}
async function read() {
  try {
    const file = await pi.files.read(PATH)
    const is = readFile(file.text)
    // Whatever it is, it belongs to somebody. So it is not written over.
    if (!is) return put({ ready: true, locked: say('file.broken'), trouble: null })
    put({ saved: is.tests, tests: apply(is.tests, book.waiting), rest: is.rest, version: file.version, ready: true, trouble: null, locked: file.writable ? null : say('file.onlyRead') })
  } catch (e) {
    const error = toPiError(e)
    if (error.kind !== 'missing') { put({ trouble: error.message }); throw error }
    // Somebody deleted it while a change is on its way. Then writing makes it again, with all that is on screen.
    if (book.waiting.length && book.version !== null) return put({ version: null })
    put({ saved: [], tests: apply([], book.waiting), rest: {}, version: null, ready: true, locked: null, trouble: null })
  }
}
async function write() {
  try {
    for (let tries = 0; book.waiting.length; tries++) {
      if (!book.ready) await read()
      // What was just measured stays on screen, so that nobody has to test again.
      if (book.locked) { put({ waiting: [] }); return pi.tell(book.locked!, { bad: true }) }
      const { tests, waiting, version, rest } = book
      const words = writeFile(tests, rest)
      try {
        const now = await (version === null ? pi.files.create(PATH, words) : pi.files.write(PATH, words, version))
        put({ saved: tests, version: now.version, waiting: book.waiting.filter((c) => !waiting.includes(c)), trouble: null })
        tries = 0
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
function change(how: Change) {
  put({ waiting: [...book.waiting, how], tests: how(book.tests) })
  void queue(write)
}
export const load = () => void queue(async () => { await read(); await write() }).catch(() => {})
export const keep = (test: Test) => change((all) => [test, ...all.filter((t) => t.at !== test.at)].toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)))
export const rename = (at: string, note: string) => change((all) => all.map((t) => (t.at === at ? { ...t, note } : t)))
export function remove(test: Test) {
  if (book.locked) return pi.tell(book.locked, { bad: true })
  change((all) => all.filter((t) => t.at !== test.at))
  pi.tell(say('deleted'), { button: say('undo'), run: () => keep(test) })
}

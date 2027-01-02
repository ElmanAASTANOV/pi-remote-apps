/**
 * The one way an app talks to Pi Remote. The window of an app runs in a closed box: it has no network, and reaches neither
 * Pi Remote nor the Pi. It asks here, and Pi Remote does only what `may` in app.toml lists.
 *
 * Pi Remote keeps one connection to the Pi for all apps. So it runs one request of an app after the other, at most 30 in a
 * minute, and reads nothing while nobody sees the window. Saving always goes through.
 */
import { LANGUAGE, learn, said, speak } from './language'

export type Kind = 'missing' | 'exists' | 'changed' | 'denied' | 'invalid' | 'stopped' | 'other'

/** What went wrong. The message can be shown as it is. */
export class PiError extends Error {
  constructor(readonly kind: Kind, message: string) { super(message) }
}
/** Any error, as one of ours. */
export const toPiError = (e: unknown) => (e instanceof PiError ? e : new PiError('other', e instanceof Error ? e.message : String(e)))

export interface Device {
  name: string
  /** Such as "Raspberry Pi Zero W Rev 1.1", if it says so. */
  model: string | null
  /** What `uname -m` says, such as armv6l. */
  chip: string
  /** In bytes. */
  memory: number
  /** Whose files the app sees, and where they are. */
  user: string
  home: string
  /** True on a phone, where the window fills the screen. */
  phone: boolean
}
export interface TextFile { text: string; /** Give it back when you write. */ version: string; writable: boolean }
export interface Picked { path: string; /** False if the user chose a name for a new file. */ exists: boolean }
/** Read about every five seconds, once for all windows that ask. */
export interface Status { /** Load of the processor and use of the memory, 0 to 1. */ cpu: number; memory: number; /** In °C. */ temperature: number | null; disks: { name: string; used: number; size: number }[] }
export interface ServiceState {
  running: boolean
  /** Why it does not run although it should, if so. */
  problem: string | null
  /** Where it can be reached: by the name of the Pi and the port, and by each address that Flue has for it. */
  addresses: string[]
  /** How many instances run, and how many should. Only for an app with `copies` in app.toml, and from Pi Remote 0.30.0 on. */
  instances?: { up: number; all: number }
}
export type Sign = 'plus' | 'check' | 'edit' | 'trash' | 'up' | 'file' | 'folder' | 'person' | 'people' | 'refresh' | 'chevron'
export interface Item { label: string; /** A tick beside it. */ on?: boolean; icon?: Sign; note?: string; bad?: boolean; disabled?: boolean }

/** What Pi Remote puts into the name of the frame, so that the first picture is right. */
interface Start { kit: 1; device: Device; vars: Record<string, string>; kept: Record<string, unknown>; opened?: string }
type Event = { is: 'vars'; vars: Record<string, string> } | { is: 'front' } | { is: 'seen'; seen: boolean } | { is: 'back' } | { is: 'status'; status: Status } | { is: 'file'; path: string } | { is: 'hover'; over: boolean } | { is: 'part'; ok?: unknown; error?: { kind: Kind; message: string } }

function readStart(): Start {
  try {
    const start = JSON.parse(window.name) as Start
    if (start.kit === 1) return start
  } catch { /* said below */ }
  throw new Error('This page works only as an app in Pi Remote. To try it on your computer, run ./try')
}
const start = readStart()

// What is for a dark screen is in a file of its own. The user can choose light or dark in Pi Remote alone, whatever the system has.
const dark = document.createElement('link')
dark.media = '(prefers-color-scheme: dark)'
dark.rel = 'stylesheet'
dark.href = 'dark.css'

function wear(vars: Record<string, string>) {
  const look = vars['color-scheme']
  if (look) dark.media = look === 'dark' ? 'all' : 'not all'
  for (const [name, value] of Object.entries(vars)) document.documentElement.style.setProperty(name, value)
}
wear(start.vars)
document.head.append(dark)
document.documentElement.classList.add(start.device.phone ? 'phone' : 'desk')

// ---- requests

const waiting = new Map<number, { done: (value: never) => void; fail: (e: PiError) => void }>()
let count = 0
let port: MessagePort | null = null
const early: unknown[] = []
const send = (message: unknown) => { if (port) port.postMessage(message); else early.push(message) }
function call<T>(what: string, data: Record<string, unknown> = {}): Promise<T> {
  const id = ++count
  return new Promise<T>((done, fail) => {
    waiting.set(id, { done, fail })
    send({ id, do: what, ...data })
  })
}

const fronts = new Set<() => void>()
const statuses = new Set<(status: Status) => void>()
const looks = new Set<() => void>()
let followed: { part: (part: unknown) => void; fail: (e: PiError) => void } | null = null
const opens = new Set<(path: string) => void>()
const hovers = new Set<(over: boolean) => void>()
const backs: (() => void)[] = []
let seen = true

function hear(message: { id: number; ok?: never; error?: { kind: Kind; message: string } } | Event) {
  if ('id' in message) {
    const mine = waiting.get(message.id)
    waiting.delete(message.id)
    if (message.error) mine?.fail(new PiError(message.error.kind, said(message.error.message)))
    else mine?.done(message.ok as never)
    return
  }
  if (message.is === 'vars') wear(message.vars)
  if (message.is === 'front') fronts.forEach((run) => run())
  if (message.is === 'seen') { seen = message.seen; looks.forEach((run) => run()) }
  if (message.is === 'back') backs.at(-1)?.()
  if (message.is === 'part') { if (message.error) followed?.fail(new PiError(message.error.kind, said(message.error.message))); else followed?.part(message.ok) }
  if (message.is === 'hover') hovers.forEach((run) => run(message.over))
  if (message.is === 'file') opens.forEach((run) => run(message.path))
  if (message.is === 'status') statuses.forEach((run) => run(message.status))
}
window.addEventListener('message', (e) => {
  if (e.source !== parent || port || e.data !== 'kit' || !e.ports[0]) return
  port = e.ports[0]
  port.onmessage = (m) => hear(m.data)
  early.splice(0).forEach(send)
})
parent.postMessage('kit', '*')

// Pi Remote sees nothing of what happens in the frame. It has to know when you point at the window, to bring it to the front.
addEventListener('pointerdown', () => send({ do: 'touched' }), { capture: true, passive: true })
let moved = 0
addEventListener('pointermove', (e) => {
  moved ||= requestAnimationFrame(() => { moved = 0; send({ do: 'moved', x: e.clientX, y: e.clientY, buttons: e.buttons }) })
}, { capture: true, passive: true })
addEventListener('keydown', (e) => {
  if (e.defaultPrevented || !(e.metaKey || e.ctrlKey || e.key === 'F5')) return
  if (e.key === 'F5' || e.key.toLowerCase() === 'r') e.preventDefault() // it would load the page again, and lose what you typed
  send({ do: 'key', key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey })
})
// The window can't take a file by itself, and must not go to it as a page. Pi Remote takes it, and `onFile` tells.
for (const name of ['dragenter', 'dragover', 'drop']) addEventListener(name, (e) => { e.preventDefault(); if (name === 'dragenter') send({ do: 'drag' }) })
addEventListener('contextmenu', (e) => { if (!(e.target as Element).closest?.('input, textarea')) e.preventDefault() })

const kept = start.kept

export const pi = {
  device: start.device,

  /** The language that the user has in Pi Remote: en, de or az. `speak` gives the texts of the app in it. Each window begins anew when it changes. */
  language: LANGUAGE,
  speak,
  /** Teaches the window the sentences of its program in the other languages, so that errors come in the one of the user. `said` is for other fields. */
  learn,
  said,

  files: {
    /** `~` is the home folder of the user. Needs `read:` or `change:` in app.toml, unless the user picked the file. */
    read: (path: string) => call<TextFile>('read', { path }),
    /** Fails with `changed` if somebody else saved since you read `version`. Gives the new version. */
    write: (path: string, text: string, version: string) => call<{ version: string }>('write', { path, text, version }),
    /** Makes a new file. Fails with `exists` if there is one. */
    create: (path: string, text: string) => call<{ version: string }>('create', { path, text }),
    /** Puts a file into the Trash of Pi Remote. */
    trash: (path: string) => call<void>('trash', { path }),
    /** Lets the user choose a file, or a place and a name for a new one. Null if they don't. The app may change it from then on. */
    pick: (wish: { title: string; /** Where to begin. */ path: string; /** Such as ".md", or several of them. Only these show. */ ending: string | string[] }) => call<Picked | null>('pick', wish),
    /** Says which file the app uses from now on, one that the user picked. Null goes back to the usual one. */
    use: (path: string | null) => call<void>('use', { path }),
    /** That file, also after the user moved or renamed it in Pi Remote. Null if there is none. */
    used: () => call<string | null>('used'),
    /** Shows a file in the Text Editor. */
    open: (path: string) => call<void>('open', { path }),
  },

  /**
   * Asks the program of the app on the Pi. Only for the types `tool` and `service`. It gets `{ do: name, ...data, language }`, and the
   * file if you name one. That has to be a file the user picked or opened, or one that app.toml lists. A tool runs only for
   * this one answer. An answer has up to 2 MB.
   */
  ask: <T>(name: string, data: Record<string, unknown> = {}, file?: string) => call<T>('ask', { name, data: { ...data, language: LANGUAGE }, file }),

  /**
   * Saves what the program writes for this question into a file on the computer or phone of the user. It does not come through
   * the window, so it may be large. `title` is the name to begin with. False if the user did not want it after all.
   */
  save: (title: string, name: string, data: Record<string, unknown> = {}, file?: string) => call<boolean>('save', { title, name, data: { ...data, language: LANGUAGE }, file }),

  /**
   * The same, but the program answers again and again, one line each time, until you call what this gives back. It runs only
   * while somebody sees the window, and begins anew when they come back. An app can follow one thing at a time.
   */
  follow<T>(name: string, data: Record<string, unknown>, onPart: (part: T) => void, onError: (e: PiError) => void = () => {}): () => void {
    const mine = { part: onPart as (part: unknown) => void, fail: onError }
    followed = mine
    call<void>('follow', { name, data: { ...data, language: LANGUAGE } }).catch((e) => { if (followed === mine) onError(e) })
    return () => { if (followed === mine) { followed = null; void call<void>('follow', { name: null }).catch(() => {}) } }
  },

  /** The program of a `service`, which Stoker runs. The user decides when it runs, so call these only after a click. */
  service: {
    state: () => call<ServiceState>('service', { to: 'state' }),
    start: () => call<ServiceState>('service', { to: 'start' }),
    stop: () => call<ServiceState>('service', { to: 'stop' }),
    /** Opens the form of Pi Remote for its web address through Flue. */
    address: () => call<void>('service', { to: 'address' }),
    /** Opens its settings in Service Manager, at the number of copies. Only where `state` tells `instances`. */
    instances: () => call<void>('service', { to: 'instances' }),
  },

  /** The file that Files opened the app with, if any. `onFile` hears of each later one. Needs `opens` in app.toml. */
  opened: start.opened ?? null,
  onFile(run: (path: string) => void): () => void { opens.add(run); return () => opens.delete(run) },
  /** Says if somebody holds a file over the window that it could open. When they let go, `onFile` hears of it. */
  onHover(run: (over: boolean) => void): () => void { hovers.add(run); return () => hovers.delete(run) },

  /** Who can sign in to the Pi. Needs `people`. */
  people: () => call<string[]>('people'),

  /** Follows the load of the Pi until you call what it gives back. Needs `status`. All windows share one reading. */
  status(run: (status: Status) => void): () => void {
    statuses.add(run)
    if (statuses.size === 1) call<void>('status', { on: true }).catch(() => {})
    return () => { if (statuses.delete(run) && !statuses.size) void call<void>('status', { on: false }) }
  },

  /**
   * Runs `read` now and then again every so many seconds, 10 or more, while somebody sees the window. The next one waits for
   * the last one to end. Whoever only looks away for a moment gets the next one when it is due. Gives a way to stop it.
   */
  every(seconds: number, read: () => Promise<unknown>): () => void {
    const pace = Math.max(10, seconds) * 1000
    let over = false, last = -Infinity, busy = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const plan = () => {
      clearTimeout(timer)
      if (over || busy || !seen) return
      timer = setTimeout(async () => {
        busy = true
        try { await read() } catch { /* the app shows its own errors */ }
        busy = false
        last = Date.now()
        plan()
      }, Math.max(0, last + pace - Date.now()))
    }
    looks.add(plan)
    plan()
    return () => { over = true; looks.delete(plan); clearTimeout(timer) }
  },

  /** Remembers a choice for this Pi on this computer or phone. Undefined forgets it. */
  keep(key: string, value: unknown) {
    if (value === undefined) delete kept[key]
    else kept[key] = value
    call<void>('keep', { key, value }).catch(() => {})
  },
  kept: <T>(key: string) => kept[key] as T | undefined,

  /** Shows a short message, with a button if you give one. */
  tell(text: string, more: { bad?: boolean; button?: string; run?: () => void } = {}) {
    void call<boolean>('tell', { text, bad: !!more.bad, button: more.button }).then((clicked) => { if (clicked) more.run?.() }, () => {})
  },
  /** Opens a menu at a place in the window, or a sheet on a phone. Null in the list draws a line. Gives the number of what was chosen, or null. */
  menu: (items: (Item | null)[], at: { x: number; y: number; title?: string; note?: string }) => call<number | null>('menu', { items, ...at }),
  /** Asks a question with up to three answers. The last one is what you suggest, and `safe` is the number of the one that changes nothing, such as “Cancel”. Gives the number of the answer, or null. */
  question: (title: string, text: string, answers: string[], safe?: number) => call<number | null>('question', { title, text, answers, safe }),

  /** While true, Pi Remote waits with closing the window until it is false. */
  unsaved(on: boolean) { send({ do: 'unsaved', on }) },
  /** Runs when the window comes to the front, or files changed elsewhere in Pi Remote. Read your files again here. */
  onFront(run: () => void): () => void { fronts.add(run); return () => fronts.delete(run) },
  /** Until you call what it gives back, Back on a phone runs this instead of leaving the app. Use it for what lies over your page. */
  onBack(run: () => void): () => void {
    const mine = () => run()
    backs.push(mine)
    send({ do: 'layers', count: backs.length })
    return () => {
      const at = backs.indexOf(mine)
      if (at < 0) return
      backs.splice(at, 1)
      send({ do: 'layers', count: backs.length })
    }
  },
  /** A short tap to feel, on a phone. */
  buzz(ms = 8) { if (start.device.phone) send({ do: 'buzz', ms }) },
}

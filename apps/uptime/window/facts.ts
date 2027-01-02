/** What the window makes of what the program says. Nothing here needs the Pi. */
import { dates, digits, LANGUAGE, said } from 'kit/language'
import { say } from './texts'

export type Kind = 'web' | 'port' | 'ping' | 'mail'
/** What a mail server does. */
export type Part = 'receive' | 'send' | 'read'
export type State = 'new' | 'up' | 'shaky' | 'down'
export interface Check { id: number; name: string; kind: Kind; target: string; every: number; tries: number; status: number; word: string; loose: boolean; mail: Part[]; paused: boolean; /** Where its messages go. Null for where all others go, and empty for nowhere. */ tell: string | null }
export type Levels = [slow: number, very: number]
/** How often a report goes out. */
export type Often = 'never' | 'day' | 'week' | 'month'
export const OFTEN = (['never', 'day', 'week', 'month'] as const).map((often): [Often, label: string] => [often, say(`report.${often}`)])
export interface Watched extends Check {
  state: State
  since: number
  why: string | null
  /** The clock of the Pi was in the way the last time. The rest is from before. */
  clock: boolean
  /** When the certificate ends, in seconds. */
  cert: number | null
  /** When it was asked, and how long the answer took. -1 if there was none. */
  beats: [at: number, ms: number][]
  day: number | null
  week: number | null
  month: number | null
  /** An answer that took longer than this many milliseconds is slow, or very slow. */
  levels: Levels
}
/** The number of the hour or day, right answers, all answers, and the time of the right ones together. */
type Span = [number: number, right: number, all: number, ms: number]
/** From when to when it is valid, in seconds. `by` is empty if it signed itself, `names` are the first of `count`. */
export interface Cert { begin: number; end: number; by: string; names: string[]; count: number; why: string | null }
export interface Past { hours: Span[]; days: Span[]; falls: [from: number, to: number | null, why: string][]; cert?: Cert | null; today: number; quarter: number | null }

export const EVERY = ([20, 60, 300, 900, 3600, 86_400] as const).map((s): [seconds: number, label: string] => [s, say(`every.${s}`)])
export const everyOf = (seconds: number) => EVERY.find(([s]) => s === seconds)?.[1] ?? say('every.other', { n: seconds })
export const KINDS = (['web', 'port', 'ping', 'mail'] as const).map((kind): [Kind, name: string, asks: string] => [kind, say(`kind.${kind}`), say(`kind.${kind}.asks`)])
export const PARTS = (['receive', 'send', 'read'] as const).map((part): [Part, name: string, about: string] => [part, say(`part.${part}`), say(`part.${part}.about`)])
/** Such as "Receiving, sending". German writes each of them large. */
export function partsOf(mail: Part[]): string {
  const all = PARTS.filter(([p]) => mail.includes(p)).map(([, name]) => name).join(', ')
  return LANGUAGE === 'de' ? all : all.slice(0, 1) + all.slice(1).toLowerCase()
}

/** What somebody means by an address that they type or paste. */
export function kindOf(text: string): Kind {
  const t = text.trim()
  if (/^https?:\/\//i.test(t) || t.includes('/')) return 'web'
  if (/^(\[[0-9a-f:]+\]|[^:]+):\d+$/i.test(t)) return 'port'
  if (/^(mail|smtp|imap|mx\d*)\../i.test(t) || t.includes('@')) return 'mail'
  if (/^[\d.]+$/.test(t) || t.includes(':') || !t.includes('.') || /\.(local|lan|home|internal|fritz\.box)$/i.test(t)) return 'ping'
  return 'web'
}
/** The address as the program wants it. A website without http in front gets the safe kind, one at home the plain one. */
export function targetOf(text: string, kind: Kind): string {
  const t = text.trim()
  if (kind === 'web') {
    if (!t || /^[a-z]+:\/\//i.test(t)) return t
    const host = t.split(/[/:?]/)[0]!
    return `${!host.includes('.') || /^[\d.]+$/.test(host) || /\.(local|lan|home|internal|box)$/i.test(host) || t.startsWith('[') ? 'http' : 'https'}://${t}`
  }
  const bare = t.replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '').replace(/^.*@/, '')
  if (kind === 'port') return !/:\d+$/.test(bare) && /^https?:/i.test(t) ? `${bare}:${/^https/i.test(t) ? 443 : 80}` : bare
  return bare.replace(/^\[(.*)\](:\d+)?$/, '$1').replace(/^([^:]+):\d+$/, '$1')
}
/** What to call the place where messages go, without the part that is as good as a key. */
export function placeOf(address: string): string {
  const [host = '', ...path] = address.trim().replace(/^[a-z]+:\/\//i, '').split(/[?#]/)[0]!.split('/')
  const end = (text = '') => (text.length > 4 ? ` …${text.slice(-4)}` : '')
  if (/(^|\.)discord(app)?\.com$/i.test(host)) return `Discord${end(path[2])}`
  if (/(^|\.)slack\.com$/i.test(host)) return `Slack${end(path[2])}`
  if (/^ntfy\./i.test(host)) return `ntfy${path[0] ? `, ${path[0]}` : ''}`
  return host
}
/** Does anybody hear of it when one goes down? Only if each one has a place, and not all of them nowhere. */
export const isHeard = (all: Check[], tell: string) => (all.length ? all.some((c) => c.tell ?? tell) && all.every((c) => c.tell !== null || tell) : !!tell)
/** The places that some of them have for themselves, each with the first one that uses it. */
export const placesOf = (all: Check[]) => [...new Map(all.toReversed().flatMap((c) => (c.tell ? [[c.tell, c.name] as const] : [])))].toReversed()

/** A name to begin with, such as "example.org". */
export const nameOf = (target: string) => target.replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').split('?')[0]!.slice(0, 60)

/** 99.99 never turns into 100 by rounding. */
export function percent(part: number | null): string {
  if (part === null) return '–'
  const n = Math.floor(part * 10_000 + 1e-6) / 100
  return say('percent', { value: n >= 99 && n < 100 ? digits(n, 2).replace(/0$/, '') : n >= 100 ? 100 : digits(n, 1).replace(/[.,]0$/, '') })
}
function lasting(ms: number, days: 'long.days' | 'since.days'): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 90) return say('long.seconds', { n: s })
  if (s < 5400) return say('long.minutes', { n: Math.round(s / 60) })
  if (s < 172_800) return say('long.hours', { n: Math.round(s / 3600) })
  return say(days, { n: Math.round(s / 86_400) })
}
export const long = (ms: number) => lasting(ms, 'long.days')
/** The same for "2 days ago" and "down for 2 days". */
export const since = (ms: number) => lasting(ms, 'since.days')
/** By how much the clock of the Pi is ahead of ours for certain, if it said `at` after we asked `from` and before we heard it at `to`. A slow line makes it less, never more. */
export const aheadBy = (at: number, from: number, to: number) => (at < from ? at - from : Math.max(0, at - to))
/** Clocks that differ by less than this do no harm. */
export const FAR = 5 * 60_000
export const speed = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${digits(ms / 1000, 1)} s`)
export type Level = 'fast' | 'slow' | 'very'
export const levelOf = (ms: number, [slow, very]: Levels): Level => (ms > very ? 'very' : ms > slow ? 'slow' : 'fast')
/** The same with a word for it, if it is not fast. Colors alone say nothing to some. */
export function told(ms: number, levels: Levels): string {
  const level = levelOf(ms, levels)
  return level === 'fast' ? speed(ms) : say(`speed.${level}`, { speed: speed(ms) })
}
/** Days until the certificate ends, if there is one. */
export const certDays = (w: Watched, now: number) => (w.cert === null ? null : Math.floor((w.cert * 1000 - now) / 86_400_000))

/** What to say of a certificate, and how much of its time is over. Of one that the first version saw, only the end is known. */
export function certOf(w: Watched, cert: Cert | null, now: number): { tone: Tone; text: string; why: string | null; gone: number | null } | null {
  const days = certDays(w, now)
  if (days === null || w.cert === null) return null
  const over = w.cert * 1000 <= now
  const why = over ? null : (cert?.why ? said(cert.why) : null)
  return {
    tone: over || why ? (w.loose ? 'warn' : 'bad') : days < 14 ? 'warn' : 'good',
    text: over ? say('cert.ended', { long: since(now - w.cert * 1000) }) : why ? say('cert.wrong') : days < 1 ? say('cert.today') : say('cert.valid', { n: days }),
    why,
    gone: cert && cert.end > cert.begin ? Math.min(1, Math.max(0, (now / 1000 - cert.begin) / (cert.end - cert.begin))) : null,
  }
}

export type Tone = 'good' | 'warn' | 'bad' | 'plain'
export const toneOf = (w: Watched): Tone => (w.paused ? 'plain' : w.clock ? 'warn' : w.state === 'up' ? 'good' : w.state === 'down' ? 'bad' : w.state === 'shaky' ? 'warn' : 'plain')
export const wordOf = (w: Watched) => say(w.paused ? 'state.paused' : w.clock ? 'state.clock' : `state.${w.state}`)
/** Those that need a look come first. The others stay in their order. */
export const inOrder = (all: Watched[]) => {
  const bad = (w: Watched) => !w.paused && (w.clock || w.state === 'down')
  return [...all.filter(bad), ...all.filter((w) => !bad(w))]
}

/** The one line above all of it. */
export function headline(all: Watched[], offline: boolean, clock = false): { tone: Tone; text: string } {
  const on = all.filter((w) => !w.paused)
  const down = on.filter((w) => !w.clock && w.state === 'down')
  if (offline) return { tone: 'plain', text: say('head.offline') }
  if (down.length) return { tone: 'bad', text: down.length === 1 ? say('head.down', { name: down[0]!.name }) : say('head.downMany', { n: down.length }) }
  if (clock || on.some((w) => w.clock)) return { tone: 'warn', text: say('head.clock') }
  if (!on.length) return { tone: 'plain', text: say('head.paused') }
  if (on.every((w) => w.state === 'new')) return { tone: 'plain', text: say('head.first') }
  return { tone: 'good', text: on.length === 1 ? say('head.one', { name: on[0]!.name }) : say('head.all', { n: on.length }) }
}

export type Range = 'last' | 'day' | 'week' | 'quarter' | 'year'
/** `ms` is null without a right answer, `part` is null if nobody asked. */
export interface Point { label: string; ms: number | null; part: number | null }
const HOUR = 3_600_000
const second = dates({ hour: '2-digit', minute: '2-digit', second: '2-digit' }), hour = dates({ weekday: 'short', hour: '2-digit', minute: '2-digit' }), date = dates({ day: 'numeric', month: 'short', timeZone: 'UTC' }), full = dates({ day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export function pointsOf(range: Range, w: Watched, past: Past | null, now: number): Point[] {
  if (range === 'last') return w.beats.map(([at, ms]) => ({ label: second.format(at), ms: ms < 0 ? null : ms, part: ms < 0 ? 0 : 1 }))
  if (!past) return []
  const days = range === 'quarter' || range === 'year'
  const spans = new Map((days ? past.days : past.hours).map((s) => [s[0], s]))
  const last = days ? past.today : Math.floor(now / HOUR)
  const count = { day: 24, week: 168, quarter: 90, year: 365 }[range]
  return Array.from({ length: count }, (_, i) => {
    const n = last - count + 1 + i
    const s = spans.get(n)
    // The number of a day is that of the device, and stands for no moment of its own.
    const label = days ? (range === 'year' ? full : date).format(n * 86_400_000) : hour.format(n * HOUR)
    return { label, ms: s && s[1] ? s[3] / s[1] : null, part: s ? s[1] / s[2] : null }
  })
}
/** The end of the scale: a round number above the highest one. */
export function topOf(points: Point[]): number {
  const most = Math.max(10, ...points.map((p) => p.ms ?? 0))
  const ten = 10 ** Math.floor(Math.log10(most))
  return [1, 2, 4, 5, 10].map((n) => n * ten).find((n) => n >= most)!
}

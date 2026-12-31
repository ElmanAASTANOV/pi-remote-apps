/** What the window makes of what the program says. Nothing here needs the Pi. */

export type Kind = 'web' | 'port' | 'ping' | 'mail'
/** What a mail server does. */
export type Part = 'receive' | 'send' | 'read'
export type State = 'new' | 'up' | 'shaky' | 'down'
export interface Check { id: number; name: string; kind: Kind; target: string; every: number; tries: number; status: number; word: string; loose: boolean; mail: Part[]; paused: boolean; /** Where its messages go. Null for where all others go, and empty for nowhere. */ tell: string | null }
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
}
/** The number of the hour or day, right answers, all answers, and the time of the right ones together. */
type Span = [number: number, right: number, all: number, ms: number]
/** From when to when it is valid, in seconds. `by` is empty if it signed itself, `names` are the first of `count`. */
export interface Cert { begin: number; end: number; by: string; names: string[]; count: number; why: string | null }
export interface Past { hours: Span[]; days: Span[]; falls: [from: number, to: number | null, why: string][]; cert?: Cert | null; today: number; quarter: number | null }

export const EVERY: [seconds: number, label: string][] = [[20, '20 seconds'], [60, 'minute'], [300, '5 minutes'], [900, '15 minutes'], [3600, 'hour'], [86_400, 'day']]
export const everyOf = (seconds: number) => EVERY.find(([s]) => s === seconds)?.[1] ?? `${seconds} seconds`
export const KINDS: [Kind, string][] = [['web', 'Website'], ['port', 'Port'], ['ping', 'Ping'], ['mail', 'Mail']]
export const PARTS: [Part, name: string, about: string][] = [['receive', 'Receiving', 'Others can bring mail'], ['send', 'Sending', 'Your app can send it'], ['read', 'Reading', 'Your app can show it']]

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
  return `${n >= 99 && n < 100 ? n.toFixed(2).replace(/0$/, '') : n >= 100 ? 100 : n.toFixed(1).replace(/\.0$/, '')}%`
}
export function long(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  const say = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`
  if (s < 90) return say(s, 'second')
  if (s < 5400) return say(Math.round(s / 60), 'minute')
  if (s < 172_800) return say(Math.round(s / 3600), 'hour')
  return say(Math.round(s / 86_400), 'day')
}
/** By how much the clock of the Pi is ahead of ours for certain, if it said `at` after we asked `from` and before we heard it at `to`. A slow line makes it less, never more. */
export const aheadBy = (at: number, from: number, to: number) => (at < from ? at - from : Math.max(0, at - to))
/** Clocks that differ by less than this do no harm. */
export const FAR = 5 * 60_000
export const speed = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
/** Days until the certificate ends, if there is one. */
export const certDays = (w: Watched, now: number) => (w.cert === null ? null : Math.floor((w.cert * 1000 - now) / 86_400_000))

/** What to say of a certificate, and how much of its time is over. Of one that the first version saw, only the end is known. */
export function certOf(w: Watched, cert: Cert | null, now: number): { tone: Tone; text: string; why: string | null; gone: number | null } | null {
  const days = certDays(w, now)
  if (days === null || w.cert === null) return null
  const over = w.cert * 1000 <= now
  const why = over ? null : (cert?.why ?? null)
  return {
    tone: over || why ? (w.loose ? 'warn' : 'bad') : days < 14 ? 'warn' : 'good',
    text: over ? `Ended ${long(now - w.cert * 1000)} ago` : why ? 'Not right' : days < 1 ? 'Ends today' : `Valid for ${days === 1 ? '1 more day' : `${days} more days`}`,
    why,
    gone: cert && cert.end > cert.begin ? Math.min(1, Math.max(0, (now / 1000 - cert.begin) / (cert.end - cert.begin))) : null,
  }
}

export type Tone = 'good' | 'warn' | 'bad' | 'plain'
export const toneOf = (w: Watched): Tone => (w.paused ? 'plain' : w.clock ? 'warn' : w.state === 'up' ? 'good' : w.state === 'down' ? 'bad' : w.state === 'shaky' ? 'warn' : 'plain')
export const wordOf = (w: Watched) => (w.paused ? 'Paused' : w.clock ? 'Can’t be checked' : { new: 'Not asked yet', up: 'Up', shaky: 'No answer, asks again', down: 'Down' }[w.state])
/** Those that need a look come first. The others stay in their order. */
export const inOrder = (all: Watched[]) => {
  const bad = (w: Watched) => !w.paused && (w.clock || w.state === 'down')
  return [...all.filter(bad), ...all.filter((w) => !bad(w))]
}

/** The one line above all of it. */
export function headline(all: Watched[], offline: boolean, clock = false): { tone: Tone; text: string } {
  const on = all.filter((w) => !w.paused)
  const down = on.filter((w) => !w.clock && w.state === 'down')
  if (offline) return { tone: 'plain', text: 'The device has no network' }
  if (down.length) return { tone: 'bad', text: down.length === 1 ? `${down[0]!.name} is down` : `${down.length} services are down` }
  if (clock || on.some((w) => w.clock)) return { tone: 'warn', text: 'The clock of your Pi is wrong' }
  if (!on.length) return { tone: 'plain', text: 'All are paused' }
  if (on.every((w) => w.state === 'new')) return { tone: 'plain', text: 'Asks them for the first time' }
  return { tone: 'good', text: on.length === 1 ? `${on[0]!.name} answers` : `All ${on.length} services answer` }
}

export type Range = 'last' | 'day' | 'week' | 'quarter'
/** `ms` is null without a right answer, `part` is null if nobody asked. */
export interface Point { label: string; ms: number | null; part: number | null }
const HOUR = 3_600_000
export function pointsOf(range: Range, w: Watched, past: Past | null, now: number): Point[] {
  const time = (at: number, how: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString([], how)
  if (range === 'last') return w.beats.map(([at, ms]) => ({ label: time(at, { hour: '2-digit', minute: '2-digit', second: '2-digit' }), ms: ms < 0 ? null : ms, part: ms < 0 ? 0 : 1 }))
  if (!past) return []
  const days = range === 'quarter'
  const spans = new Map((days ? past.days : past.hours).map((s) => [s[0], s]))
  const last = days ? past.today : Math.floor(now / HOUR)
  const count = days ? 90 : range === 'day' ? 24 : 168
  return Array.from({ length: count }, (_, i) => {
    const n = last - count + 1 + i
    const s = spans.get(n)
    // The number of a day is that of the device, and stands for no moment of its own.
    const label = days ? new Date(n * 86_400_000).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' }) : time(n * HOUR, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
    return { label, ms: s && s[1] ? s[3] / s[1] : null, part: s ? s[1] / s[2] : null }
  })
}
/** The end of the scale: a round number above the highest one. */
export function topOf(points: Point[]): number {
  const most = Math.max(10, ...points.map((p) => p.ms ?? 0))
  const ten = 10 ** Math.floor(Math.log10(most))
  return [1, 2, 4, 5, 10].map((n) => n * ten).find((n) => n >= most)!
}

/** What the program on the Pi says, and what the window makes of it. */
import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError, type PiError, type ServiceState } from 'kit'
import { bytes, dates } from 'kit/language'
import { say } from './texts'

export interface Brief { id: number; at: number; method: string; path: string; from: string; bytes: number; type: string | null; status: number }
export interface Whole extends Brief { headers: [string, string][]; text: string | null; hex: string | null; cut: boolean }
interface Part { secret: string; status: number; until: number; refused: number; first: number | null; last: number; new: Brief[] }
export interface Now extends Omit<Part, 'new'> { all: Brief[] }
export interface Sent { status: number; ms: number; text: string }

/** Who sends such a request, as far as it tells. */
export function senderOf(headers: [string, string][]): string | null {
  const get = (name: string) => headers.find(([n]) => n.toLowerCase() === name)?.[1]
  const known: [RegExp, string][] = [[/github/i, 'GitHub'], [/gitlab/i, 'GitLab'], [/stripe/i, 'Stripe'], [/homeassistant/i, 'Home Assistant'], [/uptime-kuma/i, 'Uptime Kuma'], [/slack/i, 'Slack'], [/shopify/i, 'Shopify'], [/telegram/i, 'Telegram'], [/esp8266|esp32/i, say('sender.board')], [/curl/i, 'curl'], [/mozilla/i, say('sender.browser')]]
  const agent = get('user-agent') ?? ''
  return known.find(([is]) => is.test(agent))?.[1] ?? (agent.split(/[/ ]/)[0] || null)
}
/** What happened, if a well known service says it in a header. */
export const eventOf = (headers: [string, string][]) => headers.find(([n]) => /^x-(github|gitlab|shopify|gitea)-(event|topic)$/i.test(n))?.[1] ?? null
/** Headers that can hold a key. */
export const isSecret = (name: string) => /authorization|cookie|token|secret|signature|api-?key|password/i.test(name)

/** Where requests went before, the last one first. Up to 0.1.1 it was only a port. */
export const sentTo = (): string[] => pi.kept<string[]>('sentTo') ?? (pi.kept<number>('port') ? [`http://localhost:${pi.kept<number>('port')}/`] : [])

export const ANSWERS = [200, 201, 202, 204, 400, 401, 403, 404, 410, 429, 500, 503] as const
const isKnown = (status: number): status is (typeof ANSWERS)[number] => (ANSWERS as readonly number[]).includes(status)
export const wordOf = (status: number) => say(isKnown(status) ? `status.${status}` : status < 300 ? 'status.fine' : status < 400 ? 'status.moved' : 'status.error')
export const toneOf = (status: number) => (status < 300 ? 'good' : status < 400 ? 'plain' : status < 500 ? 'warn' : 'bad')

/** The time that goes by, while somebody looks. */
export function useClock(every: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, every); return () => clearInterval(timer) }, [every])
  return now
}
const clock = dates({ hour: '2-digit', minute: '2-digit' })
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 5) return say('time.now')
  if (s < 60) return say('time.seconds', { n: s })
  if (s < 3600) return say('time.minutes', { n: Math.floor(s / 60) })
  return clock.format(at)
}
export function left(until: number, now: number): string {
  const min = Math.max(0, Math.ceil((until - now) / 60_000))
  return min >= 60 ? say('left.hours', { hours: Math.floor(min / 60), min: min % 60 }) : say('left.minutes', { min })
}

export function useCatcher() {
  const [service, setService] = useState<ServiceState | null>(null)
  const [now, setNow] = useState<Now | null>(null)
  const [problem, setProblem] = useState<PiError | null>(null)
  const [busy, setBusy] = useState<'start' | 'stop' | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set())
  const seen = useRef(false)
  const stop = useRef<(() => void) | null>(null)

  const hear = (part: Part) => {
    setProblem(null)
    // The first one tells what was there before. Only what comes later is news.
    if (seen.current && part.new.length) setFresh(new Set(part.new.map((r) => r.id)))
    seen.current = true
    setNow((old) => {
      const { new: news, ...rest } = part
      const kept = (old?.all ?? []).filter((r) => part.first !== null && r.id >= part.first && !news.some((n) => n.id === r.id))
      return { ...rest, all: [...news.toReversed(), ...kept] }
    })
  }
  const follow = () => {
    stop.current?.()
    seen.current = false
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
  const tell = (e: unknown) => pi.tell(toPiError(e).message, { bad: true })
  const ask = (name: string, data = {}) => pi.ask<Part>(name, data).catch(tell)
  return {
    service, now, problem, busy, fresh, look, start: () => turn('start'), stop: () => turn('stop'),
    answerWith: (status: number) => ask('answer', { status }), clear: () => { setFresh(new Set()); return ask('clear') },
    renew: async () => { if ((await pi.question(say('renew.title'), say('renew.text'), [say('cancel'), say('renew.yes')], 0)) === 1) await ask('renew') },
  }
}
/** What came, in one or two words, and how much of it. */
const kindOf = (type: string | null) => (!type ? say('kind.data') : /urlencoded|form-data/.test(type) ? say('kind.form') : type.split(';')[0]!.replace(/^(application|text)\//, ''))
export const sizeOf = (r: Brief) => (r.bytes ? say('kind.size', { kind: kindOf(r.type), size: bytes(r.bytes) }) : say('kind.none'))
export type Catcher = ReturnType<typeof useCatcher>

/** The addresses to hand out, each with the part that nobody can guess. The one from Flue comes first. */
export const addressesOf = (c: Catcher) => (c.service?.addresses ?? []).map((a) => `${a.replace(/\/$/, '')}/${c.now?.secret ?? ''}`)

const known = new Map<string, Whole>()
export function useWhole(brief: Brief | null) {
  const key = brief && `${brief.id}/${brief.at}`
  const [whole, setWhole] = useState<Whole | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    setProblem(null)
    setWhole(key ? (known.get(key) ?? null) : null)
    if (!key || known.has(key)) return
    let over = false
    pi.ask<Whole>('one', { id: brief!.id }).then((all) => {
      const w = { ...all, type: brief!.type } // only the list names it
      known.set(key, w)
      if (known.size > 40) known.delete(known.keys().next().value!)
      if (!over) setWhole(w)
    }, (e) => { if (!over) setProblem(toPiError(e).message) })
    return () => { over = true }
  }, [key])
  return { whole, problem }
}

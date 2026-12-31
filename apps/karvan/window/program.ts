/** The program on the Pi: which apps there are, and sending a request. */
import { useSyncExternalStore } from 'preact/compat'
import { pi, PiError, toPiError } from 'kit'
import { addressOf, takesBody, type Req } from './request'

export interface App { name: string; title: string; port: number; running: boolean; address: string | null }
export interface Times { find: number; reach: number; safe: number; wait: number; load: number }
export interface Answer {
  status: number
  headers: [string, string][]
  /** Null if nobody can read it. */
  text: string | null
  image: string | null
  /** Null if the server did not say it and not all came. */
  bytes: number | null
  /** There is more than what is here. */
  cut: boolean
  broke: string | null
  times: Times
  /** Where the app listens now, if it moved. */
  port: number | null
}
export const headerOf = (answer: Pick<Answer, 'headers'>, name: string) => answer.headers.find(([n]) => n.toLowerCase() === name)?.[1]

// ---- the apps on the device

interface Apps { apps: App[]; ports: number[]; at: number; trouble: string | null }
let there: Apps = { apps: pi.kept<App[]>('apps') ?? [], ports: [], at: 0, trouble: null }
const watchers = new Set<() => void>()
const put = (now: Apps) => { there = now; watchers.forEach((run) => run()) }
export const getApps = () => there
export const useApps = () => useSyncExternalStore((run) => { watchers.add(run); return () => watchers.delete(run) }, getApps)
let asking: Promise<void> | null = null
/** Asks for them, unless we just did. */
export function loadApps(): Promise<void> {
  if (Date.now() - there.at < 15_000) return Promise.resolve()
  return (asking ??= pi.ask<{ apps: App[]; ports: number[] }>('apps').then(({ apps, ports }) => {
    if (JSON.stringify(apps) !== JSON.stringify(pi.kept('apps')) && JSON.stringify(apps).length < 12_000) pi.keep('apps', apps)
    put({ apps, ports, at: Date.now(), trouble: null })
  }, (e) => put({ ...there, trouble: toPiError(e).message })).finally(() => { asking = null }))
}

// ---- sending

const TYPES: Record<string, string> = { json: 'application/json', xml: 'application/xml', csv: 'text/csv', txt: 'text/plain', md: 'text/markdown', html: 'text/html', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', zip: 'application/zip', gz: 'application/gzip', mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav', yaml: 'application/yaml' }
/** Pi Remote shows only files with endings that an app names, up to 20 of them. */
export const ENDINGS = [...Object.keys(TYPES), 'bin'].map((e) => `.${e}`)
/** Pi Remote passes on 64 kB. */
const MOST = 63_000

const formOf = (r: Req) => r.body.form.filter((p) => p.on && p.name).map((p) => `${encodeURIComponent(p.name)}=${encodeURIComponent(p.value)}`).join('&').replace(/%20/g, '+')
/** A name with letters such as ä goes out as the network knows it. */
function plain(url: string): string {
  const host = /^(https?:\/\/)([^/?#:@]*[^\x00-\x7f][^/?#:@]*)/i.exec(url)
  if (!host) return url
  try { return host[1] + new URL(`http://${host[2]}`).hostname + url.slice(host[0].length) } catch { return url }
}
/** The request as the program takes it, and the file that is its body. */
export function wishOf(r: Req, title: string | null): { wish: Record<string, unknown>; file?: string } {
  const headers = r.headers.filter((h) => h.on && h.name.trim()).map((h) => [h.name.trim(), h.value] as [string, string])
  const { kind, text, file } = r.body
  let body: string | null = null, type = ''
  if (takesBody(r.method)) {
    if (kind === 'json') { body = text; type = 'application/json' }
    if (kind === 'text') { body = text; type = 'text/plain; charset=utf-8' }
    if (kind === 'form') { body = formOf(r); type = 'application/x-www-form-urlencoded' }
    if (kind === 'file' && file) type = TYPES[file.split('.').at(-1)!.toLowerCase()] ?? 'application/octet-stream'
  }
  if (type && !headers.some(([n]) => n.toLowerCase() === 'content-type')) headers.push(['Content-Type', type])
  const wish = { method: r.method, url: plain(addressOf(r)), headers, body, any_certificate: !!r.anyCertificate, app: r.to?.app ? { name: r.to.app, title: title ?? r.to.app } : null }
  return { wish, ...(takesBody(r.method) && kind === 'file' && file && { file }) }
}

/** It got to the device, but not on from there. */
export class NotArrived extends PiError {}
/** Nothing went out at all. */
export class NotSent extends PiError {}
const sum = (t: Times) => t.find + t.reach + t.safe + t.wait + t.load

export async function send(r: Req, title: string | null): Promise<{ answer: Answer; way: number }> {
  const { wish, file } = wishOf(r, title)
  if (r.body.kind === 'file' && takesBody(r.method) && !file) throw new NotSent('invalid', 'Choose the file to send first')
  if (new TextEncoder().encode(JSON.stringify(wish)).length > MOST) throw new NotSent('invalid', `This body is too long to type here. Put it into a file on ${pi.device.name}, and choose “File”`)
  const begun = performance.now()
  const says = await pi.ask<{ answer?: Answer; failed?: { kind: PiError['kind']; message: string } }>('send', wish, file).catch((e: PiError) => {
    // Another computer may have picked it. This one has to be told as well.
    if (file && e.kind === 'denied') throw new NotSent('denied', 'Choose the file once more. Karvan may only read files that you chose on this computer')
    throw e
  })
  if (says.failed) throw new NotArrived(says.failed.kind, says.failed.message)
  const answer = says.answer!
  return { answer, way: Math.max(1, performance.now() - begun - sum(answer.times)) }
}

/** What to call the answer as a file. */
export function fileNameOf(r: Req, answer: Answer): string {
  const said = /filename="?([^";]+)"?/i.exec(headerOf(answer, 'content-disposition') ?? '')?.[1]
  const last = said ?? addressOf(r).replace(/^https?:\/\/[^/?#]*/i, '').split(/[?#]/)[0]!.split('/').filter(Boolean).at(-1) ?? 'answer'
  if (/\.\w{1,5}$/.test(last)) return last
  const type = headerOf(answer, 'content-type')?.split(';')[0]!.trim().toLowerCase()
  const ending = Object.entries(TYPES).find(([, t]) => t === type)?.[0]
  return ending ? `${last}.${ending}` : last
}
/** It is sent once more for that, so only what changes nothing can be saved. */
export const canSave = (r: Req, answer: Answer) => r.method === 'GET' && answer.status >= 200 && answer.status < 300 && answer.bytes !== 0
export const save = (r: Req, answer: Answer, title: string | null) => pi.save(fileNameOf(r, answer), 'save', wishOf(r, title).wish)

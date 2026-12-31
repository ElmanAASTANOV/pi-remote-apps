/** What a request is, and how it turns into an address, rows and a line for curl. Nothing here asks the Pi. */
import { say } from './texts'

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const

export interface Pair { on: boolean; name: string; value: string }
export type BodyKind = 'none' | 'json' | 'form' | 'text' | 'file'
export interface Body { kind: BodyKind; text: string; form: Pair[]; file: string | null }
export interface Target { app: string; port: number }
export interface Req {
  id: string
  name: string
  method: string
  /** An app of the Pi. Then `url` is only the path. Null if `url` is a whole address. */
  to: Target | null
  url: string
  /** Parts of the query that are switched off, and their place in the list. Those that are on stand in `url`. */
  off: (Pair & { at: number })[]
  headers: Pair[]
  body: Body
  /** The user looked at the certificate of the other side, and takes it as it is. */
  anyCertificate?: boolean
}
export interface Collection { id: string; name: string; requests: Req[] }

export const newId = () => Math.random().toString(36).slice(2, 10)
export const pair = (name = '', value = '', on = true): Pair => ({ on, name, value })
export const newRequest = (more: Partial<Req> = {}): Req => ({
  id: newId(), name: '', method: 'GET', to: null, url: '', off: [], headers: [], body: { kind: 'none', text: '', form: [], file: null }, ...more,
})
export const takesBody = (method: string) => method !== 'GET' && method !== 'HEAD'
export const titleOf = (r: Req) => r.name || r.url.replace(/^https?:\/\//, '').split('?')[0] || say('newRequest')

// ---- the address

const decode = (text: string) => { try { return decodeURIComponent(text.replace(/\+/g, ' ')) } catch { return text } }
/** Leaves what is easy to read as it is. */
const encode = (text: string) => encodeURIComponent(text).replace(/%(3A|2F|2C|40)/g, decodeURIComponent)

export function queryOf(url: string): Pair[] {
  const at = url.indexOf('?')
  if (at < 0) return []
  return url.slice(at + 1).split('#')[0]!.split('&').filter(Boolean).map((part) => {
    const is = part.indexOf('=')
    return is < 0 ? pair(decode(part)) : pair(decode(part.slice(0, is)), decode(part.slice(is + 1)))
  })
}
/** All parts of the query, each in its place. */
export function rowsOf(r: Pick<Req, 'url' | 'off'>): Pair[] {
  const all = queryOf(r.url)
  for (const { at, ...p } of r.off) all.splice(at, 0, p)
  return all
}
export const withRows = (url: string, all: Pair[]): Pick<Req, 'url' | 'off'> => ({ url: withQuery(url, all), off: all.filter((p) => p.name || p.value || !p.on).map((p, at) => ({ ...p, at })).filter((p) => !p.on) })
export function withQuery(url: string, all: Pair[]): string {
  const bare = url.split(/[?#]/)[0]!
  const query = all.filter((p) => p.on && (p.name || p.value)).map((p) => (p.value ? `${encode(p.name)}=${encode(p.value)}` : encode(p.name))).join('&')
  return query ? `${bare}?${query}` : bare
}

/** The whole address, as the Pi will use it. */
export function addressOf(r: Req): string {
  if (r.to) return `http://localhost:${r.to.port}${r.url.startsWith('/') ? '' : '/'}${r.url}`
  const url = r.url.trim()
  return !url || /^https?:\/\//i.test(url) ? url : `http://${url}`
}
/** Says if a whole address leads to this Pi, and to which port. */
export function hereOf(url: string): { port: number; rest: string } | null {
  const m = /^(?:http:\/\/)?(?:localhost|127\.0\.0\.1)(?::(\d{1,5}))?(\/.*|\?.*|)$/i.exec(url.trim())
  return m ? { port: Number(m[1] ?? 80), rest: m[2] || '/' } : null
}

/** Where an answer leads, as the next request. */
export function followed(r: Req, status: number, to: string): Req {
  const from = new URL(addressOf(r)), next = new URL(to, from)
  const here = from.host === next.host && from.protocol === next.protocol
  // As browsers do it. 307 and 308 say that the same goes there once more.
  const asGet = status === 303 || (status < 303 && r.method === 'POST')
  return {
    ...r, off: [], ...(r.to && here ? { url: next.pathname + next.search } : { to: null, url: next.href }), ...(asGet && { method: 'GET', body: { ...r.body, kind: 'none' as const } }),
    // Keys are for the one they were meant for.
    headers: here ? r.headers : r.headers.filter((h) => !/^(authorization|cookie|.*(key|token|secret).*)$/i.test(h.name)), ...(!here && { anyCertificate: undefined }),
  }
}

// ---- curl

const quote = (text: string) => (/^[\w./:@%+=,-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`)
export function toCurl(r: Req): string {
  const line = ['curl']
  if (r.method !== (takesBody(r.method) && r.body.kind !== 'none' ? 'POST' : 'GET')) line.push(r.method === 'HEAD' ? '-I' : `-X ${r.method}`)
  line.push(quote(addressOf(r)))
  const own = r.headers.filter((h) => h.on && h.name)
  for (const h of own) line.push(`-H ${quote(`${h.name}: ${h.value}`)}`)
  if (takesBody(r.method)) {
    const { kind, text, form, file } = r.body
    const type = (is: string) => { if (!own.some((h) => h.name.toLowerCase() === 'content-type')) line.push(`-H ${quote(`Content-Type: ${is}`)}`) }
    if (kind === 'json') { type('application/json'); line.push(`--data-raw ${quote(text)}`) }
    if (kind === 'text') { type('text/plain'); line.push(`--data-raw ${quote(text)}`) }
    if (kind === 'form') for (const p of form.filter((p) => p.on && p.name)) line.push(`--data-urlencode ${quote(`${p.name}=${p.value}`)}`)
    if (kind === 'file' && file) line.push(`--data-binary ${quote(`@${file}`)}`)
  }
  return line.join(' \\\n  ')
}

/** Splits a line as a shell does, without running any of it. */
function words(line: string): string[] {
  const all: string[] = []
  let now: string | null = null, mode = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (mode === "'") { if (c === "'") mode = ''; else now = (now ?? '') + c; continue }
    if (mode === '"') { if (c === '"') mode = ''; else if (c === '\\' && '"\\$`\n'.includes(line[i + 1] ?? ' ')) { if (line[++i] !== '\n') now = (now ?? '') + line[i] } else now = (now ?? '') + c; continue }
    if (c === "'" || c === '"') { mode = c; now ??= '' }
    else if (c === '\\') { i++; if (line[i] !== '\n' && line[i] !== undefined) now = (now ?? '') + line[i] }
    else if (/\s/.test(c)) { if (now !== null) all.push(now); now = null }
    else now = (now ?? '') + c
  }
  return now === null ? all : [...all, now]
}
/** Null if this is no line for curl, or one without an address. */
export function fromCurl(line: string): Partial<Req> | null {
  const [first, ...rest] = words(line.trim())
  if (first !== 'curl') return null
  let method = '', url = '', json = false, inQuery = false
  const headers: Pair[] = [], data: string[] = []
  let file: string | null = null
  const OPTIONS: Record<string, (value: string) => void> = {
    '-X': (v) => { method = v.toUpperCase() }, '--request': (v) => { method = v.toUpperCase() },
    '-H': (v) => { const at = v.indexOf(':'); if (at > 0) headers.push(pair(v.slice(0, at).trim(), v.slice(at + 1).trim())) },
    '-d': (v) => { data.push(v) }, '--json': (v) => { data.push(v); json = true }, '--data-binary': (v) => { if (v.startsWith('@')) file = v.slice(1); else data.push(v) },
    '-u': (v) => { headers.push(pair('Authorization', `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(v)))}`)) },
    '-A': (v) => { headers.push(pair('User-Agent', v)) }, '-b': (v) => { headers.push(pair('Cookie', v)) }, '-e': (v) => { headers.push(pair('Referer', v)) }, '--url': (v) => { url = v },
    '-o': () => {}, '-m': () => {}, '--max-time': () => {}, '--connect-timeout': () => {}, '-x': () => {}, '--proxy': () => {},
  }
  const SAME: Record<string, string> = { '--header': '-H', '--data': '-d', '--data-raw': '-d', '--data-ascii': '-d', '--data-urlencode': '-d', '--user': '-u', '--user-agent': '-A', '--cookie': '-b', '--referer': '-e', '--output': '-o' }
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!
    const is = word.startsWith('--') ? word.indexOf('=') : -1
    const name = is > 0 ? word.slice(0, is) : word
    const short = /^-[XHdubAeomx]./.test(word) ? word.slice(0, 2) : null
    const run = OPTIONS[short ?? SAME[name] ?? name]
    if (run) run(short ? word.slice(2) : is > 0 ? word.slice(is + 1) : (rest[++i] ?? ''))
    else if (word === '-I' || word === '--head') method = 'HEAD'
    else if (word === '-G' || word === '--get') inQuery = true
    else if (!word.startsWith('-')) url ||= word
  }
  if (!url) return null
  let text = data.join('&')
  if (inQuery && text) { url += (url.includes('?') ? '&' : '?') + text; text = '' }
  const kind = headers.findIndex((h) => h.name.toLowerCase() === 'content-type')
  const type = kind < 0 ? '' : headers[kind]!.value
  const body: Body = { kind: 'none', text: '', form: [], file: null }
  if (file) Object.assign(body, { kind: 'file', file })
  else if (text && (json || /json/i.test(type) || (kind < 0 && /^\s*[[{]/.test(text)))) Object.assign(body, { kind: 'json', text: tidy(text) ?? text })
  else if (text && (kind < 0 || /urlencoded/i.test(type))) Object.assign(body, { kind: 'form', form: queryOf(`?${text}`) })
  else if (text) Object.assign(body, { kind: 'text', text })
  // The kind of body says this already.
  if (kind >= 0 && (body.kind === 'json' || body.kind === 'form')) headers.splice(kind, 1)
  return { method: method || (text || file ? 'POST' : 'GET'), url: /^https?:\/\//i.test(url) ? url : `http://${url}`, to: null, off: [], headers, body }
}

/** The same JSON in good order, or null if it is none. */
export function tidy(text: string): string | null {
  try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return null }
}

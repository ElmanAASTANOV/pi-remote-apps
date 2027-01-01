/** Stands in for Pi Remote and a Pi, so that an app can be tried in a browser. It keeps to the same limits. All files live only in this page. */
import type { Item, Kind } from '../kit/kit'

interface App { id: string; name: string; type: string; may: string[]; window: { size: [number, number] } }
const app: App = await (await fetch('/app.json')).json()
const query = new URLSearchParams(location.search)
const phone = query.has('phone')
/** Null follows the computer. */
const look = query.has('dark') ? 'dark' : query.has('light') ? 'light' : null
if (look) document.documentElement.style.colorScheme = look
const HOME = '/home/pi'
const SAMPLE = `# Tasks\n\n## To do\n\n- [ ] Put a fan on the Pi @lena\n  It gets hot when it is busy.\n- [ ] Back up the photos\n\n## In progress\n\n- [ ] Move the website @pi\n\n## Done\n\n- [x] Turn on the firewall @pi\n`
const program = app.type === 'tool' || app.type === 'service'
/** Files of the sample that lie on this computer, for the program. */
const real: string[] = program ? await (await fetch('/program/files')).json() : []
const files = new Map<string, { text: string; version: number }>(query.has('empty') || program ? [] : [[`${HOME}/Tasks.md`, { text: SAMPLE, version: 1 }]])
// What the app keeps by itself begins as in the sample. From then on it lives in this page alone.
if (program && !query.has('empty')) for (const m of app.may.filter((m) => m.startsWith('change:~/'))) {
  const text: string | null = await (await fetch(`/program/text?name=${encodeURIComponent(m.slice(9))}`)).json()
  if (text !== null) files.set(HOME + m.slice(8), { text, version: 1 })
}
let versions = 1
const kept: Record<string, unknown> = JSON.parse(localStorage.getItem(`kept-${app.id}`) ?? '{}')
const granted = new Set<string>()
let used: string | null = null

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
// The name has to be there before the frame is, or the page inside never gets it.
const frame = Object.assign(document.createElement('iframe'), { id: 'frame' })
frame.setAttribute('sandbox', 'allow-scripts allow-forms')
const log = (text: string, bad = false) => { const p = document.createElement('p'); p.textContent = text; p.className = bad ? 'bad' : ''; $('log').prepend(p) }
class Refusal extends Error { constructor(readonly kind: Kind, message: string) { super(message) } }

const full = (path: string) => {
  const p = path === '~' ? HOME : path.startsWith('~/') ? HOME + path.slice(1) : path
  if (!p.startsWith('/') || p.split('/').includes('..')) throw new Refusal('invalid', 'This is not a whole path')
  return p
}
function allowed(path: string, how: 'read' | 'change') {
  const p = full(path)
  const fits = app.may.some((m) => (m.startsWith('change:') || (how === 'read' && m.startsWith('read:'))) && [full(m.slice(m.indexOf(':') + 1))].some((f) => p === f || p.startsWith(`${f}/`)))
  if (!fits && !granted.has(p)) throw new Refusal('denied', `${app.name} may not ${how} ${p}. It is not in app.toml`)
  if (query.has('locked') && how === 'change') throw new Refusal('denied', 'You may not change this file')
  return p
}
const list = (name: string) => { if (!app.may.includes(name)) throw new Refusal('denied', `${app.name} needs “${name}” in app.toml for that`) }

type Request = Record<string, never> & { id?: number; do: string }
/** What goes to the Pi. All else is answered here and costs nothing. */
const ON_PI: Record<string, (r: Record<string, string>) => unknown> = {
  read: ({ path }) => { const f = files.get(allowed(path!, 'read')); if (!f) throw new Refusal('missing', 'The file is not there'); return { text: f.text, version: String(f.version), writable: !query.has('locked') } },
  write: ({ path, text, version }) => { const p = allowed(path!, 'change'); const f = files.get(p); if (!f) throw new Refusal('missing', 'The file is not there'); if (String(f.version) !== version) throw new Refusal('changed', 'Somebody else changed the file'); files.set(p, { text: text!, version: ++versions }); show(); return { version: String(versions) } },
  create: ({ path, text }) => { const p = allowed(path!, 'change'); if (files.has(p)) throw new Refusal('exists', 'There is a file with this name already'); files.set(p, { text: text!, version: ++versions }); show(); return { version: String(versions) } },
  trash: ({ path }) => { if (!files.delete(allowed(path!, 'change'))) throw new Refusal('missing', 'The file is not there'); show() },
  people: () => { list('people'); return ['pi', 'lena'] },
  ask: async ({ name, data, file }: any) => {
    if (!program) throw new Refusal('invalid', `${app.name} has no program`)
    return took(await (await fetch('/program/ask', { method: 'POST', body: JSON.stringify({ name, data, file: file && allowed(file, 'read') }) })).json())
  },
}
const took = (says: { ok?: unknown; error?: { kind: Kind; message: string } }) => { if (says.error) throw new Refusal(says.error.kind, says.error.message); return says.ok }
let following: AbortController | null = null
async function follow(name: string | null, data: unknown) {
  following?.abort()
  following = null
  if (name === null) return
  const mine = (following = new AbortController())
  const from = await fetch('/program/follow', { method: 'POST', body: JSON.stringify({ name, data }), signal: mine.signal })
  void (async () => {
    let rest = ''
    for await (const bytes of from.body!.pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
      const lines = (rest + bytes).split('\n')
      rest = lines.pop()!
      for (const line of lines) if (line) tellFrame({ is: 'part', ...JSON.parse(line) })
    }
    if (following === mine) tellFrame({ is: 'part', error: { kind: 'stopped', message: 'It does not catch at the moment' } })
  })().catch(() => {})
}
const HERE: Record<string, (r: any) => unknown> = {
  use: ({ path }) => { used = path === null ? null : full(path) },
  used: () => used,
  open: ({ path }) => log(`Text Editor opens ${allowed(path, 'read')}`),
  follow: ({ name, data }) => follow(name, data),
  // The browser saves it. Pi Remote asks for the place first.
  save: async ({ title, name, data, file }) => {
    const says = await fetch('/program/save', { method: 'POST', body: JSON.stringify({ name, data, file: file && allowed(file, 'read') }) })
    if (!says.ok) return took(await says.json())
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await says.blob()), download: title })
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
    log(`Saved ${title} on this computer`)
    return true
  },
  service: async ({ to }) => {
    if (to === 'address') return log('Pi Remote opens the form for a web address')
    if (to === 'instances') return log('Pi Remote opens Service Manager, at the number of copies')
    return took(await (await fetch('/program/service', { method: 'POST', body: JSON.stringify({ to }) })).json())
  },
  pick: async ({ title, path, ending }) => {
    if (program) {
      const n = await HERE.menu!({ title, items: real.map((label) => ({ label })), x: 260, y: 120 }) as number | null
      if (n !== null) granted.add(real[n]!)
      return n === null ? null : { path: real[n]!, exists: true }
    }
    const answer = prompt(`${title}\n\nThere now: ${[...files.keys()].filter((f) => f.endsWith(ending)).join(', ') || 'nothing'}`, full(path))
    if (!answer) return null
    const p = full(answer)
    granted.add(p)
    return { path: p, exists: files.has(p) }
  },
  status: ({ on }) => { list('status'); clearInterval(statusTimer); if (on) statusTimer = setInterval(() => tellFrame({ is: 'status', status: { cpu: Math.random(), memory: 0.4, temperature: 48, disks: [{ name: '/', used: 6e9, size: 32e9 }] } }), 2000) },
  keep: ({ key, value }) => { if (value === undefined) delete kept[key]; else kept[key] = value; localStorage.setItem(`kept-${app.id}`, JSON.stringify(kept)) },
  tell: ({ text, bad, button }) => new Promise((done) => {
    const box = $('tell')
    box.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }), ...(button ? [Object.assign(document.createElement('button'), { textContent: button, onclick: () => { box.hidden = true; done(true) } })] : []))
    box.className = bad ? 'bad' : ''
    box.hidden = false
    clearTimeout(tellTimer)
    tellTimer = setTimeout(() => { box.hidden = true; done(false) }, 5000)
  }),
  menu: ({ items, x, y, title }: { items: (Item | null)[]; x: number; y: number; title?: string }) => new Promise((done) => {
    const at = frame.getBoundingClientRect()
    const box = $<HTMLDialogElement>('menu')
    box.replaceChildren(...(title ? [Object.assign(document.createElement('b'), { textContent: title })] : []), ...items.map((item, i) => item === null ? document.createElement('hr') : Object.assign(document.createElement('button'), { textContent: `${item.on ? '✓ ' : ''}${item.label}`, disabled: !!item.disabled, className: item.bad ? 'bad' : '', onclick: () => { box.onclose = null; box.close(); done(i) } })))
    box.style.left = `${at.x + x}px`
    box.style.top = `${phone ? at.y + 260 : at.y + y}px`
    box.onclose = () => done(null)
    box.showModal()
  }),
  question: ({ title, text, answers }) => { const n = prompt(`${title}\n${text}\n\n${answers.map((a: string, i: number) => `${i}: ${a}`).join('\n')}`, String(answers.length - 1)); return n === null ? null : Number(n) },
}
let statusTimer: ReturnType<typeof setInterval> | undefined
let tellTimer: ReturnType<typeof setTimeout> | undefined

let port: MessagePort | null = null
const tellFrame = (event: unknown) => port?.postMessage(event)
let line: Promise<unknown> = Promise.resolve()
const times: number[] = []
async function answer(r: Request) {
  const reply = (more: object) => port?.postMessage({ id: r.id, ...more })
  try {
    const onPi = ON_PI[r.do]
    if (onPi) {
      const mine = line.then(async () => {
        while (times.length >= 30 && Date.now() - times[0]! > 60_000) times.shift()
        if (times.length >= 30) { log('30 requests in a minute. The rest has to wait.', true); await new Promise((done) => setTimeout(done, times[0]! + 60_000 - Date.now())); times.shift() }
        times.push(Date.now())
        await new Promise((done) => setTimeout(done, 80 + Math.random() * 120)) // about as long as over SSH
        return onPi(r as never)
      })
      line = mine.catch(() => {})
      const ok = await mine
      log(`${r.do} ${(r as { path?: string }).path ?? ''}`)
      return reply({ ok })
    }
    const here = HERE[r.do]
    if (!here) throw new Refusal('invalid', `Pi Remote knows no “${r.do}”`)
    reply({ ok: await here(r) })
  } catch (e) {
    const { kind = 'other', message } = e as Refusal
    log(`${r.do}: ${message}`, true)
    reply({ error: { kind, message } })
  }
}

addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow || e.data !== 'kit') return
  const line = new MessageChannel()
  port = line.port1
  port.onmessage = ({ data }) => {
    if (data.id !== undefined) return void answer(data)
    if (data.do === 'drag') cover()
    if (data.do === 'unsaved') $('unsaved').hidden = !data.on
  }
  frame.contentWindow!.postMessage('kit', '*', [line.port2])
})
function show() {
  $('files').replaceChildren(...[...files].map(([path, { text }]) => Object.assign(document.createElement('pre'), { textContent: `${path}\n\n${text}` })))
}

/** Lies over the frame while something is dragged, as Pi Remote takes files itself. */
function cover() {
  if (!program || document.getElementById('cover')) return
  const box = Object.assign(document.createElement('div'), { id: 'cover' })
  const over = (is: boolean) => tellFrame({ is: 'hover', over: is })
  const away = () => { over(false); box.remove() }
  box.ondragenter = () => over(true)
  box.ondragleave = away
  box.ondragover = (e) => e.preventDefault()
  box.ondrop = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    away()
    let path = e.dataTransfer!.getData('text/x-path')
    const file = e.dataTransfer!.files[0]
    // Pi Remote asks before it copies a file of the computer to the device.
    if (file && confirm(`Copy ${file.name} to the pretend Pi and open it?`)) path = (await (await fetch(`/program/take?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })).json()).path
    if (path) tellFrame({ is: 'file', path: open(path) })
  }
  addEventListener('dragend', away, { once: true })
  frame.after(box)
}
function open(path: string) { granted.add(path); return path }
const [w, h] = phone ? [360, 740] : app.window.size
document.title = `Try ${app.name}`
$('title').textContent = app.name
Object.assign(frame.style, { width: `${w}px`, height: `${h}px` })
document.body.classList.toggle('phone', phone)
frame.name = JSON.stringify({ kit: 1, language: query.get('language') ?? 'en', device: { name: 'zero', model: 'Raspberry Pi Zero W Rev 1.1', chip: 'armv6l', memory: 448e6, user: 'pi', home: HOME, phone }, vars: { ...(phone && { '--top': '0px' }), ...(look && { 'color-scheme': look }) }, kept, ...(query.has('file') && { opened: open(query.get('file')!) }) })
frame.src = '/window/index.html'
$('title').after(frame)
show()
if (program) {
  $('sample').hidden = app.type !== 'service'
  $('sample').onclick = () => void fetch('/program/sample', { method: 'POST' })
  $('open').replaceChildren(...real.map((path) => Object.assign(document.createElement('a'), { href: `/?file=${encodeURIComponent(path)}`, textContent: `Open ${path.split('/').at(-1)}`, ondragstart: (e: DragEvent) => { e.dataTransfer!.setData('text/x-path', path); cover() } })))
  addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) cover() })
  for (const name of ['dragover', 'drop']) addEventListener(name, (e) => e.preventDefault())
}
$('front').onclick = () => tellFrame({ is: 'front' })
$('back').onclick = () => tellFrame({ is: 'back' })
$('other').onclick = () => { for (const [path, f] of files) files.set(path, { text: f.text.replace('## To do\n', '## To do\n\n- [ ] Written by somebody else\n'), version: ++versions }); show() }

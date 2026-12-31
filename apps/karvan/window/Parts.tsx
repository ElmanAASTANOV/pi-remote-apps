import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, copy, CopyButton, Icon, Json, jsonIn, type IconName } from 'kit/parts'
import { appOf, device, span, sumOf, toneOf, useSince, wordOf, type Karvan } from './data'
import { APPS, PORTS, type Answer } from './pretend'
import { Walkers } from './Scene'
import { addressOf, fill, METHODS, pair, queryOf, rowsOf, takesBody, tidy, toCurl, withRows, type BodyKind, type Pair, type Req } from './request'

export const Method = ({ method }: { method: string }) => <span className={`method m-${method}`}>{method === 'DELETE' ? 'DEL' : method === 'OPTIONS' ? 'OPT' : method}</span>
export const Status = ({ status }: { status: number }) => <span className={`status ${toneOf(status)}`}><b>{status}</b>{wordOf(status)}</span>
const at = (e: MouseEvent) => { const box = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: box.left, y: box.bottom + 6 } }

export function Tabs<T extends string>({ all, now, choose, label }: { all: { id: T; name: string; note?: string | number | false }[]; now: T; choose: (id: T) => void; label: string }) {
  const move = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = all[(all.findIndex((t) => t.id === now) + step + all.length) % all.length]!
    choose(next.id)
    ;(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus()
  }
  return <div className="tabs" role="tablist" aria-label={label} onKeyDown={move}>{all.map((t) => <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={t.id === now} tabIndex={t.id === now ? 0 : -1} onClick={() => choose(t.id)}>{t.name}{!!t.note && <em>{t.note}</em>}</button>)}</div>
}

// ---- where it goes

export async function chooseMethod(k: Karvan, e: MouseEvent) {
  const n = await pi.menu(METHODS.map((m) => ({ label: m, on: m === k.now.method })), { ...at(e), title: 'Method' })
  if (n !== null) k.change({ method: METHODS[n]! })
}
/** The list of apps. On a computer it hangs below the address, on a phone it is a sheet. */
export function Targets({ k, close }: { k: Karvan; close: () => void }) {
  const [find, setFind] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pi.device.phone) box.current?.querySelector('input')?.focus()
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.target')) close() }
    if (!pi.device.phone) addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [])
  const fits = (text: string) => text.toLowerCase().includes(find.trim().toLowerCase())
  const apps = APPS.filter((a) => fits(`${a.title} ${a.port} ${a.address}`)), ports = PORTS.filter((p) => fits(String(p)))
  const take = (app: string, port: number) => { k.change({ to: { app, port }, url: k.now.to ? k.now.url : (k.now.url.replace(/^https?:\/\/[^/]*/, '') || '/') }); close() }
  const move = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); return close() }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const all = [...box.current!.querySelectorAll<HTMLElement>('input, .pick')]
    all[Math.min(all.length - 1, Math.max(0, all.indexOf(document.activeElement as HTMLElement) + step))]?.focus()
  }
  return (
    <div className="targets" ref={box} role="dialog" aria-label="Where to send it" onKeyDown={move}>
      <label className="find"><Icon name="search" size={15} /><input value={find} placeholder="Find an app or a port" aria-label="Find an app or a port" spellcheck={false} onInput={(e) => setFind(e.currentTarget.value)} /></label>
      {apps.length > 0 && <h4>Your apps on {device}</h4>}
      {apps.map((a) => (
        <button key={a.name} className="pick" aria-pressed={k.now.to?.port === a.port} onClick={() => take(a.name, a.port)}>
          <i className={`face ${a.running ? 'on' : ''}`}>{a.title[0]}</i><span><b>{a.title}</b><small>{a.running ? (a.address?.replace(/^https?:\/\//, '') ?? 'Runs, without a web address') : 'Does not run'}</small></span><code>:{a.port}</code>
        </button>
      ))}
      {ports.length > 0 && <h4>Other open ports</h4>}
      {ports.map((p) => <button key={p} className="pick small" aria-pressed={k.now.to?.port === p} onClick={() => take('', p)}><i className="face port"><Icon name="link" size={14} /></i><span><b>Port {p}</b></span></button>)}
      {!apps.length && !ports.length && <p className="none">Nothing here is called “{find}”</p>}
      <hr />
      <button className="pick small" aria-pressed={!k.now.to} onClick={() => { k.change({ to: null, url: k.now.to ? '' : k.now.url }); close(); setTimeout(() => document.querySelector<HTMLInputElement>('#address')?.focus()) }}><i className="face any"><Icon name="globe" size={15} /></i><span><b>Any other address</b><small>A device at home or a server on the internet</small></span></button>
    </div>
  )
}
export function TargetButton({ r, open, flip }: { r: Req; open: boolean; flip: () => void }) {
  const app = appOf(r)
  return <button type="button" className="target" aria-expanded={open} aria-haspopup="dialog" title="Where to send it" onClick={flip}>{r.to ? <><i className={`dot ${!app || app.running ? 'on' : ''}`} /><b>{app?.title ?? 'Port'}</b><code>:{r.to.port}</code></> : <><Icon name="globe" size={16} /><b>Address</b></>}<i className="turn"><Icon name="chevron" size={12} /></i></button>
}
export const Address = ({ k }: { k: Karvan }) => (
  <input id="address" value={k.now.url} placeholder={k.now.to ? '/path' : 'https://example.com, or paste a curl line'} aria-label={k.now.to ? 'Path' : 'Address'} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => k.type(e.currentTarget.value)}
    onPaste={(e) => { const text = e.clipboardData?.getData('text') ?? ''; if (/^\s*curl\s/.test(text)) { e.preventDefault(); k.type(text) } }} />
)
/** Says in words from where to where it goes. */
export const Route = ({ k }: { k: Karvan }) => {
  const url = fill(addressOf(k.now), k.values)
  return <p className="route">{url ? <><b>{device}</b><Icon name="send" size={12} /><span>{url}</span></> : <span className="plain">Pick an app, or type any address. The request starts on <b>{device}</b>.</span>}</p>
}

// ---- what goes along

export function Rows({ all, change, name, value, hint }: { all: Pair[]; change: (all: Pair[]) => void; name: string; value: string; hint?: string }) {
  const rows = [...all, pair()]
  const set = (i: number, more: Partial<Pair>) => change(i < all.length ? all.map((p, n) => (n === i ? { ...p, ...more } : p)) : [...all, { ...pair(), ...more }])
  return (
    <div className="rows">
      {rows.map((p, i) => (
        <div key={i} className={`row${p.on ? '' : ' off'}${i === all.length ? ' blank' : ''}`}>
          <button type="button" className="tick" role="checkbox" aria-checked={p.on} aria-label={`Send ${p.name || 'this one'}`} disabled={i === all.length} onClick={() => set(i, { on: !p.on })}><Icon name="check" size={12} /></button>
          <input value={p.name} placeholder={i === all.length ? name : ''} aria-label={name} spellcheck={false} autocapitalize="off" onInput={(e) => set(i, { name: e.currentTarget.value })} />
          <input value={p.value} className={/\{\{.*\}\}/.test(p.value) ? 'has-value' : ''} placeholder={i === all.length ? value : ''} aria-label={value} spellcheck={false} autocapitalize="off" onInput={(e) => set(i, { value: e.currentTarget.value })} />
          <button type="button" className="drop" aria-label={`Remove ${p.name}`} disabled={i === all.length} onClick={() => change(all.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button>
        </div>
      ))}
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}
export type Part = 'query' | 'headers' | 'body' | 'auth' | 'values'
export function partsOf(k: Karvan) {
  const { now } = k
  return [
    { id: 'query' as const, name: 'Query', note: queryOf(now.url).length },
    { id: 'headers' as const, name: 'Headers', note: now.headers.filter((h) => h.on && h.name).length },
    { id: 'body' as const, name: 'Body', note: now.body.kind !== 'none' && takesBody(now.method) && now.body.kind.toUpperCase().replace('NONE', '') },
    { id: 'auth' as const, name: 'Sign-in', note: now.auth.kind !== 'none' && '•' },
    { id: 'values' as const, name: 'Values', note: k.missing.length ? '!' : k.values.length },
  ]
}
export function Editor({ k, part }: { k: Karvan; part: Part }) {
  const { now, change } = k
  if (part === 'query') return <Rows all={rowsOf(now)} change={(all) => change(withRows(now.url, all))} name="Name" value="Value" hint="These stand behind the ? in the address." />
  if (part === 'headers') return <Rows all={now.headers} change={(headers) => change({ headers })} name="Header" value="Value" hint="Host, length and type of the body are added by themselves." />
  if (part === 'body') return <BodyEditor k={k} />
  if (part === 'auth') return <SignIn k={k} />
  return <Values k={k} />
}
const TOKENS = /(\{\{[^{}]*\}\})|("(?:[^"\\\n]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g
/** The text in colour, for below the field that somebody types in. */
function inColour(text: string, json: boolean): ComponentChildren[] {
  const out: ComponentChildren[] = []
  const values = (part: string) => part.split(/(\{\{[^{}]*\}\})/).map((t, i) => (i % 2 ? <span className="c-value">{t}</span> : t))
  if (!json) return values(text)
  let from = 0
  for (const m of text.matchAll(TOKENS)) {
    out.push(text.slice(from, m.index))
    from = m.index + m[0].length
    if (m[1]) out.push(<span className="c-value">{m[1]}</span>)
    else if (m[2]) out.push(<span className={m[3] ? 'j-name' : 'j-string'}>{values(m[2])}</span>, m[3] ?? '')
    else out.push(<span className={m[4] ? 'j-number' : 'j-boolean'}>{m[0]}</span>)
  }
  return [...out, text.slice(from)]
}
const Code = ({ text, json, change }: { text: string; json: boolean; change: (text: string) => void }) => (
  <div className="code"><div><pre aria-hidden="true">{inColour(text, json)}{'\n'}</pre><textarea value={text} aria-label="Body" spellcheck={false} autocapitalize="off" autocomplete="off" placeholder={json ? '{\n  "hello": "world"\n}' : 'Any text'} onInput={(e) => change(e.currentTarget.value)}
    onKeyDown={(e) => { if (e.key === 'Enter' && json && !e.metaKey && !e.ctrlKey) { const at = e.currentTarget, line = at.value.slice(0, at.selectionStart).split('\n').at(-1)!; const space = /^\s*/.exec(line)![0] + (/[[{]\s*$/.test(line) ? '  ' : ''); if (space) { e.preventDefault(); at.setRangeText(`\n${space}`, at.selectionStart, at.selectionEnd, 'end'); change(at.value) } } }} /></div></div>
)
const KINDS: [BodyKind, string][] = [['none', 'None'], ['json', 'JSON'], ['form', 'Form'], ['text', 'Text'], ['file', 'File']]
const Choice = <T extends string>({ all, now, choose, label }: { all: [T, string][]; now: T; choose: (id: T) => void; label: string }) => <div className="choice" role="radiogroup" aria-label={label}>{all.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === now} onClick={() => choose(id)}>{name}</button>)}</div>
function BodyEditor({ k }: { k: Karvan }) {
  const { now, change } = k
  const { body } = now
  const set = (more: Partial<Req['body']>) => change({ body: { ...body, ...more } })
  if (!takesBody(now.method)) return <div className="quiet-note"><Icon name="file" size={22} /><p>A {now.method} request has no body.</p><button type="button" className="ghost" onClick={() => change({ method: 'POST', body: { ...body, kind: 'json' } })}>Make it a POST</button></div>
  const neat = body.kind === 'json' ? tidy(body.text) : null
  return (
    <div className="body-edit">
      <header><Choice all={KINDS} now={body.kind} choose={(kind) => set({ kind })} label="Kind of body" /><span className="space" />
        {neat !== null && neat !== body.text && <button type="button" className="quiet" onClick={() => set({ text: neat! })}><Icon name="code" size={14} />Tidy up</button>}</header>
      {body.kind === 'none' && <div className="quiet-note"><Icon name="file" size={22} /><p>It goes without a body.</p></div>}
      {(body.kind === 'json' || body.kind === 'text') && <Code text={body.text} json={body.kind === 'json'} change={(text) => set({ text })} />}
      {body.kind === 'json' && body.text && (neat === null ? <p className="hint warn"><Icon name="warning" size={13} />This is no valid JSON yet. You can still send it.</p> : <p className="hint good"><Icon name="check" size={13} />Valid JSON, {bytes(new TextEncoder().encode(body.text).length)}</p>)}
      {body.kind === 'form' && <Rows all={body.form} change={(form) => set({ form })} name="Field" value="Value" />}
      {body.kind === 'file' && <button type="button" className="file-pick" onClick={() => set({ file: '~/Pictures/door.jpg' })}><Icon name={body.file ? 'file' : 'folder'} size={24} /><b>{body.file?.split('/').at(-1) ?? 'Choose a file'}</b><small>{body.file ?? `It has to be on ${device}`}</small></button>}
    </div>
  )
}
function SignIn({ k }: { k: Karvan }) {
  const { auth } = k.now
  const set = (more: Partial<Req['auth']>) => k.change({ auth: { ...auth, ...more } })
  const field = (name: string, key: 'token' | 'user' | 'password', holder: string) => <label className="line"><span>{name}</span><input value={auth[key]} className={/\{\{.*\}\}/.test(auth[key]) ? 'has-value' : ''} placeholder={holder} spellcheck={false} autocapitalize="off" autocomplete="off" onInput={(e) => set({ [key]: e.currentTarget.value })} /></label>
  const bare = [auth.kind === 'token' && auth.token, auth.kind === 'basic' && auth.password].some((t) => t && !t.includes('{{'))
  return (
    <div className="body-edit">
      <header><Choice all={[['none', 'None'], ['token', 'Token'], ['basic', 'Name and password']]} now={auth.kind} choose={(kind) => set({ kind })} label="How to sign in" /></header>
      {auth.kind === 'none' && <div className="quiet-note"><Icon name="key" size={22} /><p>It goes without a sign-in.</p></div>}
      {auth.kind === 'token' && field('Token', 'token', '{{token}}')}
      {auth.kind === 'basic' && <>{field('Name', 'user', 'lena')}{field('Password', 'password', '{{password}}')}</>}
      {bare && <p className="hint warn"><Icon name="shield" size={13} />Better keep it as a secret value, such as {'{{token}}'}. Then it does not stand in your collection.</p>}
      {!bare && auth.kind !== 'none' && <p className="hint">The value behind {'{{…}}'} is under Values.</p>}
    </div>
  )
}
export function Values({ k }: { k: Karvan }) {
  if (!k.home) return <div className="quiet-note"><Icon name="key" size={22} /><p>Values belong to a collection. Save this request first.</p></div>
  const all = k.values
  const set = (i: number, more: Partial<(typeof all)[0]>) => k.setValues(all.map((v, n) => (n === i ? { ...v, ...more } : v)))
  return (
    <div className="rows values">
      {all.map((v, i) => (
        <div key={i} className="row">
          <button type="button" className={`lock${v.secret ? ' on' : ''}`} aria-pressed={v.secret} title={v.secret ? 'Secret' : 'Not secret'} aria-label={`Keep ${v.name} secret`} onClick={() => set(i, { secret: !v.secret, value: '' })}><Icon name={v.secret ? 'shield' : 'eye'} size={14} /></button>
          <input value={v.name} aria-label="Name" spellcheck={false} onInput={(e) => set(i, { name: e.currentTarget.value.replace(/[^\w.-]/g, '') })} />
          <input value={v.value} type={v.secret ? 'password' : 'text'} placeholder={v.secret ? '••••••••' : 'Value'} title={v.secret ? 'It is set. Type to change it' : undefined} aria-label="Value" autocomplete="off" spellcheck={false} onInput={(e) => set(i, { value: e.currentTarget.value })} />
          <button type="button" className="drop" aria-label={`Remove ${v.name}`} onClick={() => k.setValues(all.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button>
        </div>
      ))}
      {k.missing.map((name) => <button key={name} type="button" className="give" onClick={() => k.setValues([...all, { name, value: '', secret: /token|key|pass|secret/i.test(name) }])}><Icon name="warning" size={14} /><span><b>{`{{${name}}}`}</b> has no value yet</span><em>Give it one</em></button>)}
      <button type="button" className="quiet add" onClick={() => k.setValues([...all, { name: `value${all.length + 1}`, value: '', secret: false }])}><Icon name="plus" size={14} />Add a value</button>
      <p className="hint">Write {'{{name}}'} anywhere in a request of {k.home.name}. A secret one stays on {device}, in a file that only you can read.</p>
    </div>
  )
}

// ---- what came back

const STEPS = [['find', 'Find the name'], ['reach', 'Connect'], ['safe', 'Secure it'], ['wait', 'The app works'], ['load', 'Download']] as const
export function TimeBar({ answer }: { answer: Answer }) {
  const all = sumOf(answer) || 1
  const parts = STEPS.filter(([id]) => answer.times[id] > 0)
  return <div className="time" role="img" aria-label={parts.map(([id, name]) => `${name}: ${span(answer.times[id])}`).join(', ')}><div>{parts.map(([id]) => <i key={id} className={`t-${id}`} style={{ flexGrow: Math.max(answer.times[id], all * 0.03) }} />)}</div><p>{parts.map(([id, name]) => <span key={id}><i className={`t-${id}`} />{name} <b>{span(answer.times[id])}</b></span>)}</p></div>
}
export function AnswerView({ k }: { k: Karvan }) {
  const { trip } = k
  if (!trip) return <Rest k={k} />
  if (trip.is === 'going') return <Going k={k} since={trip.since} />
  if (trip.is === 'failed') return <div className="calm failed"><i className="round"><Icon name="warning" size={26} /></i><h2>It did not arrive</h2><p>{trip.message}.</p><button className="ghost" onClick={() => void k.go()}><Icon name="refresh" size={15} />Try again</button></div>
  return <Here k={k} answer={trip.answer} />
}
function Rest({ k }: { k: Karvan }) {
  if (k.now.url || k.now.to) return <div className="calm"><div className="camp"><Walkers /></div><h2>Ready to go</h2><p>Send it, and the answer shows here.</p>{!pi.device.phone && <kbd>{/Mac/.test(navigator.userAgent) ? '⌘' : 'Ctrl'} ↵</kbd>}</div>
  return <Start k={k} />
}
/** For a request that goes nowhere yet: the apps, one click away. */
export function Start({ k }: { k: Karvan }) {
  return (
    <div className="calm start"><h2>Where shall it go?</h2><p>These apps run on {device} right now.</p>
      <div className="cards">{APPS.filter((a) => a.running).map((a, i) => <button key={a.name} style={{ '--i': i }} onClick={() => { k.change({ to: { app: a.name, port: a.port }, url: '/' }); setTimeout(() => { const box = document.querySelector<HTMLInputElement>('#address'); box?.focus(); box?.setSelectionRange(1, 1) }) }}><i className="face on">{a.title[0]}</i><b>{a.title}</b><code>:{a.port}</code></button>)}</div>
      <p className="tip"><Icon name="code" size={14} />Or paste a line for curl into the address</p></div>
  )
}
function Going({ k, since }: { k: Karvan; since: number }) {
  const ms = useSince(since)
  return <div className="calm going"><div className="camp"><Walkers /></div><h2>{ms < 2500 ? 'On its way' : `${appOf(k.now)?.title ?? 'The other side'} takes its time`}</h2><p className="count">{(ms / 1000).toFixed(1)} s</p><button className="ghost" onClick={k.stopWaiting}>Stop waiting</button></div>
}
function Here({ k, answer }: { k: Karvan; answer: Answer }) {
  const [tab, setTab] = useState<'body' | 'headers'>('body')
  const [raw, setRaw] = useState(false)
  const json = answer.text === null ? undefined : jsonIn(answer.text)
  const to = answer.status >= 300 && answer.status < 400 ? answer.headers.find(([n]) => n === 'location')?.[1] : undefined
  return (
    <div className={`arrived ${toneOf(answer.status)}`}>
      <header className="result"><Status status={answer.status} /><span className="fact"><Icon name="clock" size={14} />{span(sumOf(answer))}</span><span className="fact"><Icon name="down" size={14} />{answer.bytes ? bytes(answer.bytes) : 'empty'}</span></header>
      <TimeBar answer={answer} />
      <div className="answer-bar"><Tabs label="Answer" now={tab} choose={setTab} all={[{ id: 'body', name: 'Body' }, { id: 'headers', name: 'Headers', note: answer.headers.length }]} /><span className="space" />
        {tab === 'body' && json && <button className="quiet" aria-pressed={raw} aria-label={raw ? 'Show it in order' : 'Show it as it came'} onClick={() => setRaw(!raw)}><Icon name="code" size={14} /><span>{raw ? 'In order' : 'As it came'}</span></button>}
        {(tab === 'headers' || answer.text) && <CopyButton text={tab === 'headers' ? answer.headers.map(([n, v]) => `${n}: ${v}`).join('\n') : answer.text!} />}</div>
      <div className="answer-body" key={`${tab}${raw}`}>
        {tab === 'headers' ? <dl className="pairs">{answer.headers.map(([n, v]) => <div key={n}><dt>{n}</dt><dd>{v}</dd></div>)}</dl>
          : to ? <div className="calm small"><i className="round moved"><Icon name="send" size={22} /></i><h2>It moved</h2><p>The answer says to go to <b>{to}</b></p><button className="main" onClick={() => k.follow(to)}>Follow it</button></div>
          : answer.image ? <div className="picture"><img src={answer.image} alt="The answer is a picture" /></div>
          : !answer.text ? <div className="calm small"><i className="round ok"><Icon name="check" size={24} /></i><h2>Done</h2><p>The answer has no body.</p></div>
          : json && !raw ? <Json value={json} /> : <pre className="raw">{answer.text}</pre>}
      </div>
    </div>
  )
}

// ---- menus

export async function moreOf(k: Karvan, e: MouseEvent) {
  const n = await pi.menu([{ label: 'Copy as curl', icon: 'file' }, { label: 'Make a copy', icon: 'plus', disabled: !k.home }, { label: 'Undo the changes', icon: 'refresh', disabled: !k.saved || !k.changed }, null, { label: 'Delete', icon: 'trash', bad: true, disabled: !k.saved }], { ...at(e), title: k.now.name || 'Request' })
  if (n === 0) pi.tell(copy(toCurl(k.now, k.values)) ? 'Copied as a line for curl' : 'This could not be copied', {})
  if (n === 1) k.copy(k.now, k.home!.id)
  if (n === 2) k.undo()
  if (n === 4) { const id = k.now.id; k.start(); k.drop(id) }
}
export async function saveTo(k: Karvan, e: MouseEvent) {
  if (k.home) return k.save()
  const n = await pi.menu([...k.collections.map((c) => ({ label: c.name, icon: 'folder' as const })), null, { label: 'New collection', icon: 'plus' as const }], { ...at(e), title: 'Save it in' })
  if (n === null) return
  k.save(n < k.collections.length ? k.collections[n]!.id : k.add('New collection'))
}
export const IconButton = ({ name, label, run, children }: { name: IconName; label: string; run: (e: MouseEvent) => void; children?: ComponentChildren }) => <button type="button" className="round-button" aria-label={label} title={label} onClick={run}><Icon name={name} size={17} />{children}</button>

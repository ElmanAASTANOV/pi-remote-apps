import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { digits, said } from 'kit/language'
import { bytes, copy, CopyButton, Icon, Json, jsonIn, type IconName } from 'kit/parts'
import { farOf } from './Journey'
import { appOf, device, span, sumOf, toneOf, useSince, wordOf, type Karvan, type Trip } from './data'
import { canSave, ENDINGS, headerOf, loadApps, save, useApps, type Answer } from './program'
import { load, PATH } from './file'
import { addressOf, METHODS, pair, queryOf, rowsOf, takesBody, tidy, titleOf, toCurl, withRows, type BodyKind, type Collection, type Pair, type Req } from './request'
import { rich, say } from './texts'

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
  const n = await pi.menu(METHODS.map((m) => ({ label: m, on: m === k.now.method })), { ...at(e), title: say('method') })
  if (n !== null) k.change({ method: METHODS[n]! })
}
/** The list of apps. On a computer it hangs below the address, on a phone it is a sheet. */
export function Targets({ k, close }: { k: Karvan; close: () => void }) {
  const [find, setFind] = useState('')
  const there = useApps()
  useEffect(() => { void loadApps() }, [])
  const box = useRef<HTMLDivElement>(null)
  // At once, so that nothing typed right after the click gets lost.
  useLayoutEffect(() => { if (!pi.device.phone) box.current?.querySelector('input')?.focus() }, [])
  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.target')) close() }
    if (!pi.device.phone) addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [])
  const fits = (text: string) => text.toLowerCase().includes(find.trim().toLowerCase())
  const apps = there.apps.filter((a) => fits(`${a.title} ${a.port} ${a.address}`)), ports = there.ports.filter((p) => fits(String(p)))
  // Whoever knows the port need not wait for something to listen there.
  const typed = /^:?(\d{2,5})$/.exec(find.trim())?.[1], own = typed && Number(typed) < 65536 && ![...apps, ...ports.map((port) => ({ port }))].some((a) => a.port === Number(typed)) ? Number(typed) : null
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
    <div className="targets" ref={box} role="dialog" aria-label={say('to.where')} onKeyDown={move}>
      <label className="find"><Icon name="search" size={15} /><input value={find} placeholder={say('to.find')} aria-label={say('to.find')} spellcheck={false} onInput={(e) => setFind(e.currentTarget.value)} /></label>
      {!find && <button className="pick small" aria-pressed={!k.now.to} onClick={() => { k.change({ to: null, url: k.now.to ? '' : k.now.url }); close(); setTimeout(() => document.querySelector<HTMLInputElement>('#address')?.focus()) }}><i className="face any"><Icon name="globe" size={15} /></i><span><b>{say('to.any')}</b><small>{say('to.anyText')}</small></span></button>}
      {apps.length > 0 && <h4>{say('to.apps', { device })}</h4>}
      {apps.map((a) => (
        <button key={`${a.name}${a.port}`} className="pick" aria-pressed={k.now.to?.port === a.port} onClick={() => take(a.name, a.port)}>
          <i className={`face ${a.running ? 'on' : ''}`}>{a.title[0]}</i><span><b>{a.title}</b><small>{a.running ? (a.address?.replace(/^https?:\/\//, '') ?? say('to.noWeb')) : say('to.stopped')}</small></span><code>:{a.port}</code>
        </button>
      ))}
      {ports.length > 0 && <h4>{say('to.ports')}</h4>}
      {own && <button className="pick small" onClick={() => take('', own)}><i className="face port"><Icon name="link" size={14} /></i><span><b>{say('portNumber', { port: own })}</b><small>{say('to.on', { device })}</small></span></button>}
      {ports.map((p) => <button key={p} className="pick small" aria-pressed={k.now.to?.port === p} onClick={() => take('', p)}><i className="face port"><Icon name="link" size={14} /></i><span><b>{say('portNumber', { port: p })}</b></span></button>)}
      {find && !apps.length && !ports.length && !own && <p className="none">{say('find.none', { find })}</p>}
      {!find && !apps.length && <p className="none">{there.trouble ?? say(there.at ? 'to.willShow' : 'to.looking', { device })}</p>}
    </div>
  )
}
export function TargetButton({ r, open, flip }: { r: Req; open: boolean; flip: () => void }) {
  const app = appOf(r)
  return <button type="button" className="target" aria-expanded={open} aria-haspopup="dialog" title={say('to.where')} onClick={flip}>{r.to ? <><i className={`dot ${app?.running ? 'on' : ''}`} /><b>{app?.title ?? (r.to.app || say('port'))}</b><code>:{r.to.port}</code></> : <><Icon name="globe" size={16} /><b>{say('address')}</b></>}<i className="turn"><Icon name="chevron" size={12} /></i></button>
}
export const Address = ({ k }: { k: Karvan }) => (
  <input id="address" value={k.now.url} placeholder={k.now.to ? say('pathHint') : 'https://example.com'} aria-label={say(k.now.to ? 'path' : 'address')} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => k.type(e.currentTarget.value)}
    onPaste={(e) => { const text = e.clipboardData?.getData('text') ?? ''; if (/^\s*curl\s/.test(text)) { e.preventDefault(); k.type(text) } }} />
)
/** Says in words from where to where it goes. */
export const Route = ({ k }: { k: Karvan }) => {
  const url = addressOf(k.now)
  return <p className="route">{url ? <><b>{device}</b><Icon name="send" size={12} /><span>{url}</span></> : <span className="plain">{rich('route.type', { device })}</span>}</p>
}

// ---- what goes along

export function Rows({ all, change, name, value, hint }: { all: Pair[]; change: (all: Pair[]) => void; name: string; value: string; hint?: string }) {
  const rows = [...all, pair()]
  const set = (i: number, more: Partial<Pair>) => change(i < all.length ? all.map((p, n) => (n === i ? { ...p, ...more } : p)) : [...all, { ...pair(), ...more }])
  return (
    <div className="rows">
      {rows.map((p, i) => (
        <div key={i} className={`row${p.on ? '' : ' off'}${i === all.length ? ' blank' : ''}`}>
          <button type="button" className="tick" role="checkbox" aria-checked={p.on} aria-label={p.name ? say('row.send', { name: p.name }) : say('row.sendThis')} disabled={i === all.length} onClick={() => set(i, { on: !p.on })}><Icon name="check" size={12} /></button>
          <input value={p.name} placeholder={i === all.length ? name : ''} aria-label={name} spellcheck={false} autocapitalize="off" onInput={(e) => set(i, { name: e.currentTarget.value })} />
          <input value={p.value} placeholder={i === all.length ? value : ''} aria-label={value} spellcheck={false} autocapitalize="off" onInput={(e) => set(i, { value: e.currentTarget.value })} />
          <button type="button" className="drop" aria-label={say('row.remove', { name: p.name })} disabled={i === all.length} onClick={() => change(all.filter((_, n) => n !== i))}><Icon name="close" size={13} /></button>
        </div>
      ))}
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}
export type Part = 'query' | 'headers' | 'body'
export function partsOf(k: Karvan) {
  const { now } = k
  return [
    { id: 'query' as const, name: say('query'), note: queryOf(now.url).length },
    { id: 'headers' as const, name: say('headers'), note: now.headers.filter((h) => h.on && h.name).length },
    { id: 'body' as const, name: say('body'), note: now.body.kind !== 'none' && takesBody(now.method) && say(`kind.${now.body.kind}`) },
  ]
}
export function Editor({ k, part }: { k: Karvan; part: Part }) {
  const { now, change } = k
  if (part === 'query') return <Rows all={rowsOf(now)} change={(all) => change(withRows(now.url, all))} name={say('row.name')} value={say('row.value')} hint={say('query.hint')} />
  if (part === 'headers') return <Rows all={now.headers} change={(headers) => change({ headers })} name={say('row.header')} value={say('row.value')} hint={say('headers.hint')} />
  return <BodyEditor k={k} />
}
const TOKENS = /("(?:[^"\\\n]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g
/** The text in colour, for below the field that somebody types in. */
function inColour(text: string): ComponentChildren[] {
  const out: ComponentChildren[] = []
  let from = 0
  for (const m of text.matchAll(TOKENS)) {
    out.push(text.slice(from, m.index))
    from = m.index + m[0].length
    if (m[1]) out.push(<span className={m[2] ? 'j-name' : 'j-string'}>{m[1]}</span>, m[2] ?? '')
    else out.push(<span className={m[3] ? 'j-number' : 'j-boolean'}>{m[0]}</span>)
  }
  return [...out, text.slice(from)]
}
const Code = ({ text, json, change }: { text: string; json: boolean; change: (text: string) => void }) => (
  <div className="code"><div><pre aria-hidden="true">{json ? inColour(text) : text}{'\n'}</pre><textarea value={text} aria-label={say('body')} spellcheck={false} autocapitalize="off" autocomplete="off" placeholder={json ? '{\n  "hello": "world"\n}' : say('body.any')} onInput={(e) => change(e.currentTarget.value)}
    onKeyDown={(e) => { if (e.key === 'Enter' && json && !e.metaKey && !e.ctrlKey) { const at = e.currentTarget, line = at.value.slice(0, at.selectionStart).split('\n').at(-1)!; const space = /^\s*/.exec(line)![0] + (/[[{]\s*$/.test(line) ? '  ' : ''); if (space) { e.preventDefault(); at.setRangeText(`\n${space}`, at.selectionStart, at.selectionEnd, 'end'); change(at.value) } } }} /></div></div>
)
const KINDS: [BodyKind, string][] = (['none', 'json', 'form', 'text', 'file'] as const).map((kind) => [kind, say(`kind.${kind}`)])
const Choice = <T extends string>({ all, now, choose, label }: { all: [T, string][]; now: T; choose: (id: T) => void; label: string }) => <div className="choice" role="radiogroup" aria-label={label}>{all.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === now} onClick={() => choose(id)}>{name}</button>)}</div>
function BodyEditor({ k }: { k: Karvan }) {
  const { now, change } = k
  const { body } = now
  const set = (more: Partial<Req['body']>) => change({ body: { ...body, ...more } })
  if (!takesBody(now.method)) return <div className="quiet-note"><Icon name="file" size={22} /><p>{say('body.never', { method: now.method })}</p><button type="button" className="ghost" onClick={() => change({ method: 'POST', body: { ...body, kind: 'json' } })}>{say('body.post')}</button></div>
  const neat = body.kind === 'json' ? tidy(body.text) : null
  return (
    <div className="body-edit">
      <header><Choice all={KINDS} now={body.kind} choose={(kind) => set({ kind })} label={say('kind')} /><span className="space" />
        {neat !== null && neat !== body.text && <button type="button" className="quiet" onClick={() => set({ text: neat! })}><Icon name="code" size={14} />{say('body.tidy')}</button>}</header>
      {body.kind === 'none' && <div className="quiet-note"><Icon name="file" size={22} /><p>{say('body.without')}</p></div>}
      {(body.kind === 'json' || body.kind === 'text') && <Code text={body.text} json={body.kind === 'json'} change={(text) => set({ text })} />}
      {body.kind === 'json' && body.text && (neat === null ? <p className="hint warn"><Icon name="warning" size={13} />{say('body.invalid')}</p> : <p className="hint good"><Icon name="check" size={13} />{say('body.valid', { size: bytes(new TextEncoder().encode(body.text).length) })}</p>)}
      {body.kind === 'form' && <Rows all={body.form} change={(form) => set({ form })} name={say('row.field')} value={say('row.value')} />}
      {body.kind === 'file' && <button type="button" className="file-pick" onClick={() => void pi.files.pick({ title: say('file.which'), path: body.file ?? pi.device.home, ending: ENDINGS }).then((picked) => { if (picked) set({ file: picked.path }) }, (e) => pi.tell(toPiError(e).message, { bad: true }))}><Icon name={body.file ? 'file' : 'folder'} size={24} /><b>{body.file?.split('/').at(-1) ?? say('file.choose')}</b><small>{body.file ?? say('file.hasToBe', { device })}</small></button>}
    </div>
  )
}
// ---- what came back

const STEPS = ['find', 'reach', 'safe', 'wait', 'load'] as const
export function TimeBar({ answer, sent }: { answer: Answer; sent: Req }) {
  const all = sumOf(answer) || 1
  const parts = STEPS.filter((id) => answer.times[id] > 0).map((id) => [id, say(id === 'wait' ? (sent.to ? 'step.app' : 'step.server') : `step.${id}`)] as const)
  return <div className="time" role="img" aria-label={parts.map(([id, name]) => say('step.took', { step: name, span: span(answer.times[id]) })).join(', ')}><div>{parts.map(([id]) => <i key={id} className={`t-${id}`} style={{ flexGrow: Math.max(answer.times[id], all * 0.03) }} />)}</div><p>{parts.map(([id, name]) => <span key={id}><i className={`t-${id}`} />{name} <b>{span(answer.times[id])}</b></span>)}</p></div>
}
export function AnswerView({ k }: { k: Karvan }) {
  const { trip } = k
  if (!trip) return <Rest k={k} />
  if (trip.is === 'going') return <Going k={k} trip={trip} />
  if (trip.is === 'failed') return <div className="calm failed"><i className="round"><Icon name="warning" size={26} /></i><h2>{say(trip.leg ? 'failed.arrive' : 'failed.sent')}</h2><p>{trip.message.replace(/[.]$/, '')}.</p>
    {trip.certificate && <p>{say('failed.trust')}</p>}
    <div className="both"><button className="ghost" onClick={() => void k.go()}><Icon name="refresh" size={15} />{say('tryAgain')}</button>{trip.certificate && <button className="main" onClick={k.trust}>{say('failed.anyway')}</button>}</div></div>
  return <Here k={k} answer={trip.answer} sent={trip.sent} />
}
function Rest({ k }: { k: Karvan }) {
  const ready = !!(k.now.url || k.now.to)
  return <div className="calm"><i className="round go"><Icon name={ready ? 'send' : 'globe'} size={26} /></i><h2>{say(ready ? 'rest.ready' : 'rest.where')}</h2><p>{say(ready ? 'rest.readyText' : 'rest.whereText', { device })}</p>{ready && !pi.device.phone && <kbd>{/Mac/.test(navigator.userAgent) ? '⌘' : 'Ctrl'} ↵</kbd>}</div>
}
/** As long as the light takes for one part of the way. See `.packet` in look.css. */
const LEG = 450
function Going({ k, trip }: { k: Karvan; trip: Trip & { is: 'going' } }) {
  const ms = useSince(trip.at), far = farOf(trip.sent) ?? say('theAddress')
  return <div className="calm going"><p className="count">{digits(ms / 1000, 1)}<small>s</small></p><h2>{trip.behind ? say('going.behind', { device }) : ms < LEG ? say('going.toDevice', { device }) : ms < 2 * LEG ? say('going.passes', { device }) : ms < 3000 ? say('going.waits', { device, far }) : say('going.slow', { far })}</h2><button className="ghost" onClick={k.stopWaiting}>{say('going.stop')}</button></div>
}
function Here({ k, answer, sent }: { k: Karvan; answer: Answer; sent: Req }) {
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<'body' | 'headers'>('body')
  const [raw, setRaw] = useState(false)
  const json = answer.text === null ? undefined : jsonIn(answer.text)
  const keep = () => { setSaving(true); save(sent, answer, appOf(sent)?.title ?? null).catch((e) => pi.tell(toPiError(e).message, { bad: true })).finally(() => setSaving(false)) }
  const note = answer.broke ? say('cut.broke', { why: said(answer.broke) }) : answer.cut && answer.text !== null ? [answer.bytes ? say('cut.beginOf', { size: bytes(answer.bytes) }) : say('cut.begin'), canSave(sent, answer) && say('cut.save')].filter(Boolean).join(' ') : null
  const type = headerOf(answer, 'content-type')?.split(';')[0] ?? say('noType')
  const to = answer.status >= 300 && answer.status < 400 ? headerOf(answer, 'location') : undefined
  return (
    <div className={`arrived ${toneOf(answer.status)}`}>
      <header className="result"><Status status={answer.status} /><span className="fact"><Icon name="clock" size={14} />{span(sumOf(answer))}</span><span className="fact"><Icon name="down" size={14} />{answer.bytes === null ? say('size.unknown') : answer.bytes ? bytes(answer.bytes) : say('size.empty')}</span></header>
      <TimeBar answer={answer} sent={sent} />
      <div className="answer-bar"><Tabs label={say('answer')} now={tab} choose={setTab} all={[{ id: 'body', name: say('body') }, { id: 'headers', name: say('headers'), note: answer.headers.length }]} /><span className="space" />
        {tab === 'body' && json && <button className="quiet" aria-pressed={raw} aria-label={say(raw ? 'order.long' : 'raw.long')} onClick={() => setRaw(!raw)}><Icon name="code" size={14} /><span>{say(raw ? 'order' : 'raw')}</span></button>}
        {tab === 'body' && canSave(sent, answer) && <button className="quiet" aria-label={say('file.save')} title={say('file.saveHint')} disabled={saving} onClick={keep}><Icon name="save" size={14} /><span>{say('save')}</span></button>}
        {(tab === 'headers' || answer.text) && <CopyButton text={tab === 'headers' ? answer.headers.map(([n, v]) => `${n}: ${v}`).join('\n') : answer.text!} />}</div>
      {tab === 'body' && note && <p className="hint warn cut"><Icon name="warning" size={13} />{note}</p>}
      <div className="answer-body" key={`${tab}${raw}`}>
        {tab === 'headers' ? <dl className="pairs">{answer.headers.map(([n, v]) => <div key={n}><dt>{n}</dt><dd>{v}</dd></div>)}</dl>
          : to ? <div className="calm small"><i className="round moved"><Icon name="send" size={22} /></i><h2>{say('moved.title')}</h2><p>{rich('moved.text', { to: <b>{to}</b> })}</p><button className="main" onClick={() => k.follow(to)}>{say('moved.follow')}</button></div>
          : answer.image ? <div className="picture"><img src={answer.image} alt={say('picture.alt')} /></div>
          : answer.text === null && answer.bytes !== 0 ? <div className="calm small"><i className="round go"><Icon name="file" size={24} /></i><h2>{answer.image === null && /^image/.test(headerOf(answer, 'content-type') ?? '') ? say('picture.large') : say('noText')}</h2><p>{answer.bytes ? say('typeSize', { type, size: bytes(answer.bytes) }) : type}</p>{canSave(sent, answer) && <button className="main" disabled={saving} onClick={keep}>{say('file.saveIt')}</button>}</div>
          : !answer.text ? <div className="calm small"><i className="round ok"><Icon name="check" size={24} /></i><h2>{say('done')}</h2><p>{say('done.text')}</p></div>
          : json && !raw ? <Json value={json} /> : <pre className="raw">{answer.text}</pre>}
      </div>
    </div>
  )
}

// ---- menus

/** What can be done with any request of a list, also one that is not open. */
export async function moreOf(k: Karvan, e: MouseEvent, r: Req = k.now) {
  const isNow = r.id === k.now.id, home = k.collections.find((c) => c.requests.some((o) => o.id === r.id)), safe = /^https:/i.test(addressOf(r))
  const items = [
    { label: say('menu.curl'), icon: 'file' as const, run: () => pi.tell(say(copy(toCurl(r)) ? 'menu.curlDone' : 'menu.curlNot'), {}) },
    ...(home ? [{ label: say('menu.copy'), icon: 'plus' as const, run: () => k.copy(r) }] : []),
    ...(home && k.collections.length > 1 ? [{ label: say('menu.move'), icon: 'folder' as const, run: async () => {
      const others = k.collections.filter((c) => c.id !== home.id)
      const n = await pi.menu(others.map((c) => ({ label: c.name, icon: 'folder' as const })), { ...where, title: say('menu.moveTitle') })
      if (n !== null) k.move(r.id, others[n]!.id, null)
    } }] : []),
    ...(isNow && k.saved && k.changed ? [{ label: say('menu.undo'), icon: 'refresh' as const, run: k.undo }] : []),
    ...(isNow && safe ? [{ label: say('menu.any'), on: !!r.anyCertificate, run: () => k.change({ anyCertificate: r.anyCertificate ? undefined : true }) }] : []),
  ]
  const where = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : at(e)
  const n = await pi.menu([...items.map(({ run: _, ...item }) => item), ...(home ? [null, { label: say('menu.delete'), icon: 'trash' as const, bad: true }] : [])], { ...where, title: titleOf(r) })
  if (n === null) return
  if (n < items.length) return void items[n]!.run()
  if (isNow) k.start()
  k.drop(r.id)
}
/** The menu of a collection. `name` lets the user write another name. */
export async function moreOfAll(k: Karvan, e: MouseEvent, c: Collection, name: () => void) {
  const n = await pi.menu([{ label: say('menu.rename'), icon: 'edit' }, null, { label: say('menu.delete'), icon: 'trash', bad: true }], { x: e.clientX, y: e.clientY, title: c.name })
  if (n === 0) name()
  if (n === 2) k.dropAll(c.id)
}
export function Rename({ k, c, done }: { k: Karvan; c: Collection; done: () => void }) {
  const [name, setName] = useState(c.name)
  const end = () => { k.rename(c.id, name); done() }
  const box = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { box.current?.focus(); box.current?.select() }, [])
  return <input className="rename" ref={box} value={name} aria-label={say('nameOfCollection')} onInput={(e) => setName(e.currentTarget.value)} onBlur={end} onKeyDown={(e) => { if (e.key === 'Enter') end(); if (e.key === 'Escape') { e.preventDefault(); done() } }} />
}
/** Why the list is empty or old, if there is something to say. */
export const Trouble = ({ k }: { k: Karvan }) => k.locked || k.trouble ? <div className="trouble"><Icon name="warning" size={15} /><p>{k.locked ?? k.trouble}</p><button className="quiet" onClick={() => void (k.locked ? pi.files.open(PATH).catch((e) => pi.tell(toPiError(e).message, { bad: true })) : load())}>{say(k.locked ? 'openFile' : 'tryAgain')}</button></div> : null
export async function saveTo(k: Karvan, e: MouseEvent) {
  if (k.home) return k.save()
  // The first one needs no question.
  if (!k.collections.length) return k.save(k.add(say('myRequests')))
  const n = await pi.menu([...k.collections.map((c) => ({ label: c.name, icon: 'folder' as const })), null, { label: say('newCollection'), icon: 'plus' as const }], { ...at(e), title: say('menu.saveIn') })
  if (n === null) return
  k.save(n < k.collections.length ? k.collections[n]!.id : k.add(say('newCollection')))
}
export const IconButton = ({ name, label, run, children }: { name: IconName; label: string; run: (e: MouseEvent) => void; children?: ComponentChildren }) => <button type="button" className="round-button" aria-label={label} title={label} onClick={run}><Icon name={name} size={17} />{children}</button>

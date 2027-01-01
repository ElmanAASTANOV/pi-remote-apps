import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { said } from 'kit/language'
import { bytes, CopyButton, count, Icon } from 'kit/parts'
import { isHome, lookInto, short, useUlduz, type Data, type Inside, type Now, type Place } from './data'
import { makePassword, wrongWith } from './password'
import { qr } from './qr'
import { say } from './texts'

export function Ulduz() {
  const u = useUlduz()
  const bar = pi.device.phone && <header className="bar"><div className="bar-title"><h1>Ulduz</h1></div></header>
  if (!u.look) return <main className="wait-for"><Sky />{bar}<div className="middle">{u.problem ? <><p className="wrong" role="alert">{u.problem}</p><button className="glass" onClick={u.read}>{say('lookAgain')}</button></> : <i className="spinner" aria-label={say('looks')} />}</div></main>
  return u.look.set ? <main><Sky />{bar}<Home u={u} now={u.service?.running ? u.look.now : null} /></main> : <main className="first"><Sky />{bar}<First u={u} places={u.look.places} /></main>
}
const Sky = () => <img className="sky" src="files/sky.svg" alt="" />

// ---- the first time

function First({ u, places }: { u: Data; places: Place[] }) {
  const [password, setPassword] = useState('')
  const [folder, setFolder] = useState(places[0]?.path ?? '')
  const [choosing, setChoosing] = useState(!places.length)
  const [walking, setWalking] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  // Which one it is. The full path is only the small print.
  const place = places.find((p) => p.path === folder)
  const start = async (e: Event) => {
    e.preventDefault()
    if (walking) return // Enter in the password
    const bad = wrongWith(password)
    setWrong(bad)
    if (!bad) setWrong(await u.setUp(password, folder))
  }
  return (
    <form className="setup" onSubmit={start}>
      <h1>{say('first.title')}</h1>
      <p className="pale">{say('first.text')}</p>
      <Password value={password} set={setPassword} label={say('password.least')} />
      <fieldset>
        <legend>{say('first.folder')}</legend>
        <p className="pale hint">{say('first.folderText')}</p>
        {choosing ? <Where places={places} value={folder} set={(to) => { setFolder(to); setChoosing(false) }} onWalk={setWalking} /> : (
          <div className="chosen"><Icon name="folder" size={20} /><span><b>{titleOf(place, folder)}</b><small>{about(place, folder)}</small></span><button type="button" className="glass" onClick={() => setChoosing(true)}>{say('change')}</button></div>
        )}
      </fieldset>
      {(wrong ?? u.problem) && <p className="wrong" role="alert">{wrong ?? u.problem}</p>}
      {!walking && <button className="go" disabled={!!u.busy}>{u.busy ? <i className="spinner" /> : <Icon name="play" />}{say(u.busy ? 'first.starting' : 'first.start')}</button>}
    </form>
  )
}

function Password({ value, set, label }: { value: string; set: (to: string) => void; label: string }) {
  const [seen, setSeen] = useState(false)
  return (
    <div className="password">
      <span className="entry"><input type={seen ? 'text' : 'password'} value={value} onInput={(e) => set(e.currentTarget.value)} placeholder={label} aria-label={label} autocomplete="new-password" autocapitalize="off" spellcheck={false} maxLength={200} /><button type="button" aria-label={say(seen ? 'password.hide' : 'password.show')} aria-pressed={seen} onClick={() => setSeen(!seen)}><Icon name="eye" size={20} /></button></span>
      <button type="button" className="make" onClick={() => { set(makePassword()); setSeen(true) }}>{say('password.make')}</button>
    </div>
  )
}

const nameOf = (path: string) => (isHome(path) ? say('folder.home') : path === '/' ? say('folder.device') : path.slice(path.lastIndexOf('/') + 1))
const titleOf = (p: Place | undefined, path: string) => (p ? (p.disk ? say('folder.disk', { name: p.disk }) : say('folder.onDevice')) : nameOf(path))
const filmsIn = (f: { films: number; more: boolean } | undefined | null) => !!f?.films && say(f.more ? 'folder.filmsMore' : 'folder.films', { n: f.films })
const about = (p: Place | undefined, path: string) => [short(path), filmsIn(p), p?.free != null && say('folder.free', { size: bytes(p.free) })].filter(Boolean).join(', ')

/** The usual places, and a way to any other folder. */
function Where({ places, value, set, onWalk }: { places: Place[]; value: string; set: (to: string) => void; /** While somebody is on the way to a folder, none is chosen yet. */ onWalk: (on: boolean) => void }) {
  const [walking, setWalking] = useState(!places.length)
  useEffect(() => { onWalk(walking); return () => onWalk(false) }, [walking])
  const own = !!value && !places.some((p) => p.path === value)
  if (walking) return <Walk from={own ? value : ''} places={places} take={(to) => { set(to); setWalking(false) }} cancel={places.length ? () => setWalking(false) : undefined} />
  const row = (path: string, p?: Place) => (
    <label key={path} className={p && !p.open ? 'shut' : ''}><input type="radio" name="where" checked={value === path} disabled={p && !p.open} onChange={() => set(path)} />
      <span><b>{titleOf(p, path)}</b><small>{p && !(p.open && p.adds) ? say(p.open ? 'folder.shows' : 'folder.shut', { place: about(p, path) }) : about(p, path)}</small></span></label>
  )
  return <div className="where">{places.map((p) => row(p.path, p))}{own && row(value)}<button type="button" className="other" onClick={() => setWalking(true)}><Icon name="folder" size={20} /><b>{say('folder.other')}</b><Icon name="chevron" size={16} /></button></div>
}

/** Click your way to a folder, or make a new one. */
function Walk({ from, places, take, cancel }: { from: string; places: Place[]; take: (to: string) => void; cancel?: (() => void) | undefined }) {
  const [here, setHere] = useState<Inside | null>(null)
  const [busy, setBusy] = useState(true)
  const [wrong, setWrong] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const go = async (path: string) => {
    setBusy(true)
    try { setHere(await lookInto(path)); setWrong(null); setName(null); if (list.current) list.current.scrollTop = 0 } catch (e) { setWrong(toPiError(e).message) } finally { setBusy(false) }
  }
  // A folder that was only named so far is not there yet, so it begins at home then.
  useEffect(() => { void lookInto(from).then((f) => { setHere(f); setBusy(false) }, () => go('')) }, [])
  const below = (n: string) => `${here!.path === '/' ? '' : here!.path}/${n}`
  const bad = name !== null && (/^\.|\//.test(name.trim()) ? say('folder.badName') : null)
  const make = () => { if (name?.trim() && !bad) take(below(name.trim())) }
  const roots = places.filter((p) => p.disk).map((p) => ({ label: p.disk!, path: p.path.slice(0, p.path.lastIndexOf('/')) }))
  return (
    <div className="walk">
      {roots.length > 0 && <div className="roots"><button type="button" className="glass" onClick={() => go('')}>{say('folder.home')}</button>{roots.map((r) => <button key={r.path} type="button" className="glass" onClick={() => go(r.path)}>{r.label}</button>)}</div>}
      <header><button type="button" className="more" disabled={!here?.up || busy} aria-label={say('folder.up')} title={say('folder.up')} onClick={() => go(here!.up!)}><Icon name="back" size={18} /></button><span><b>{here ? nameOf(here.path) : say('folder.looks')}</b><small>{here && [short(here.path), filmsIn(here)].filter(Boolean).join(', ')}</small></span>{busy && <i className="spinner" />}</header>
      <ul ref={list}>{here?.folders.map((f) => <li key={f}><button type="button" disabled={busy} onClick={() => go(below(f))}><Icon name="folder" size={18} /><span>{f}</span><Icon name="chevron" size={14} /></button></li>)}{here && !here.folders.length && <li className="pale none">{say('folder.none')}</li>}</ul>
      {name !== null && <span className="entry"><input value={name} placeholder={say('folder.name')} aria-label={say('folder.name')} maxLength={80} autocapitalize="off" spellcheck={false} ref={focusOnce} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); make() } if (e.key === 'Escape') setName(null) }} /></span>}
      {(wrong ?? bad) && <p className="wrong" role="alert">{wrong ?? bad}</p>}
      {name === null && here?.wrong && <p className="note">{said(here.wrong)}.</p>}
      <div className="buttons">
        {name === null ? <><button type="button" className="go" disabled={!here || busy || !!here.wrong} onClick={() => take(here!.path)}>{here && !here.wrong ? say('folder.useNamed', { name: nameOf(here.path) }) : say('folder.use')}</button><button type="button" className="glass" disabled={!here || busy || !here.adds || here.path === '/'} onClick={() => setName(isHome(here!.path) || !here!.folders.includes(say('folder.newName')) ? say('folder.newName') : '')}><Icon name="plus" size={16} />{say('folder.new')}</button></>
          : <><button type="button" className="go" disabled={!name.trim() || !!bad} onClick={make}>{say('folder.make')}</button><button type="button" className="glass" onClick={() => setName(null)}>{say('back')}</button></>}
        {cancel && name === null && <button type="button" className="glass" onClick={cancel}>{say('cancel')}</button>}
      </div>
    </div>
  )
}
const focusOnce = (el: HTMLInputElement | null) => { if (el && !el.dataset.seen) { el.dataset.seen = 'yes'; el.focus(); el.select() } }

// ---- from then on

function Home({ u, now }: { u: Data; now: Now | null }) {
  const on = !!u.service?.running
  const [wrong, setWrong] = useState<string | null>(null)
  const turn = async () => setWrong(await (on ? u.stop() : u.start()))
  const why = wrong ?? u.problem ?? (on ? null : u.service?.problem)
  return (
    <div className="home">
      <header className="head"><img src="files/icon.svg" alt="" /><div><h1>{say(on ? 'on' : 'off')}</h1><span className="pale">{say(on ? 'on.text' : 'off.text')}</span></div>
        <button className={on ? 'glass' : 'go'} disabled={!!u.busy} onClick={turn}>{u.busy === 'start' || u.busy === 'stop' ? <i className="spinner" /> : <Icon name={on ? 'stop' : 'play'} />}{say(on ? 'stop' : 'start')}</button></header>
      {why && <p className="wrong" role="alert">{why}</p>}
      {on && <Watch addresses={u.service!.addresses} changes={!!u.service!.instances} />}
      {now && <Numbers now={now} />}
      {now && <Folder u={u} now={now} places={u.look!.places} />}
      {on && u.service!.instances && <Instances {...u.service!.instances} />}
      {on && <Change u={u} />}
      <p className="note">{on ? `${say('note.start')} ` : ''}{say('note.stay')}</p>
    </div>
  )
}

/** How many instances run. Service Manager changes it, and an older Pi Remote does not tell. */
function Instances({ up, all }: { up: number; all: number }) {
  const change = () => { pi.service.instances().catch((e) => pi.tell(toPiError(e).message, { bad: true })) }
  return <section className="line"><Icon name="copy" size={20} /><span><b>{up < all ? say('instances.some', { up, all }) : say('instances.all', { n: all })}</b><small className="pale">{say('instances.text')}</small></span><button className="glass" onClick={change}>{say('change')}</button></section>
}

/** Flue gives names without a port, such as "http://ulduz.local". */
const isNamed = (address: string) => { try { return !new URL(address).port } catch { return false } }

/** `changes`: this Pi Remote opens the address that is there. An older one only makes new ones. */
function Watch({ addresses, changes }: { addresses: string[]; changes: boolean }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const named = addresses.find(isNamed)
  const address = chosen && addresses.includes(chosen) ? chosen : named ?? addresses[0] ?? ''
  const more = async (e: MouseEvent) => {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(addresses.map((label) => ({ label, on: label === address })), { x: at.left, y: at.bottom + 6, title: say('address') })
    if (n !== null) setChosen(addresses[n]!)
  }
  const give = () => { pi.service.address().catch((e) => pi.tell(toPiError(e).message, { bad: true })) }
  return (
    <section className="watch">
      <div><h2>{say('watch')}</h2><p className="pale">{say('watch.text')}</p>
        <div className="address">{addresses.length > 1 && <button className="more" aria-label={say('address.others')} title={say('address.others')} onClick={more}><Icon name="link" size={18} /></button>}<code>{address.replace(/^http:\/\//, '')}</code><CopyButton text={address} name="glass" /></div>
        <button className="glass name-it" onClick={give}>{named && changes ? say('change') : <><Icon name="plus" size={16} />{say(named ? 'address.another' : 'address.easy')}</>}</button>
        {!named && <small className="pale">{say('address.easyText')}</small>}</div>
      <Code text={address} />
    </section>
  )
}
function Code({ text }: { text: string }) {
  const rows = useMemo(() => qr(text), [text])
  if (!rows) return null
  const size = rows.length + 4
  return <svg className="code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={say('address.code')} shape-rendering="crispEdges"><path d={rows.map((row, y) => row.map((on, x) => (on ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('')} /></svg>
}

const Numbers = ({ now }: { now: Now }) => (
  <section className="numbers"><div><b>{count(now.films)}</b><span className="pale">{say(now.busy ? 'numbers.looking' : 'numbers.films', { n: now.films })}</span></div><div><b>{bytes(now.bytes)}</b><span className="pale">{say('numbers.take', { n: now.films })}</span></div><div><b>{now.free === null ? '–' : bytes(now.free)}</b><span className="pale">{say('numbers.free')}</span></div></section>
)

function Folder({ u, now, places }: { u: Data; now: Now; places: Place[] }) {
  const [to, setTo] = useState<string | null>(null)
  const [walking, setWalking] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { form.current?.scrollIntoView({ block: 'nearest' }) }, [to === null, walking])
  const save = async (e: Event) => { e.preventDefault(); const bad = await u.chooseFolder(to!); setWrong(bad); if (!bad) setTo(null) }
  const trouble = !now.there ? say('folder.gone') : !now.adds ? say('folder.onlyShows') : null
  return (
    <section className="line"><Icon name="folder" size={20} /><span><b>{short(now.folder)}</b><small className={trouble ? 'wrong' : 'pale'}>{trouble ?? say('folder.text')}</small></span>
      {to === null ? <button className="glass" onClick={() => setTo(now.folder)}>{say('change')}</button> : (
        <form ref={form} onSubmit={save}><Where places={places} value={to} set={setTo} onWalk={setWalking} />{!walking && <><p className="note">{say('folder.old')}</p>{wrong && <p className="wrong" role="alert">{wrong}</p>}<Buttons busy={u.busy === 'folder'} label={say('folder.use')} cancel={() => { setTo(null); setWrong(null) }} /></>}</form>
      )}
    </section>
  )
}
function Change({ u }: { u: Data }) {
  const [password, setPassword] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const end = () => { setPassword(null); setWrong(null) }
  const save = async (e: Event) => {
    e.preventDefault()
    const bad = wrongWith(password!) ?? await u.choosePassword(password!)
    if (bad) return setWrong(bad)
    end()
    void pi.tell(say('password.counts'))
  }
  return (
    <section className="line"><Icon name="key" size={20} /><span><b>{say('password')}</b><small className="pale">{say('password.text')}</small></span>
      {password === null ? <button className="glass" onClick={() => setPassword('')}>{say('password.new')}</button> : (
        <form onSubmit={save}><Password value={password} set={setPassword} label={say('password.new')} /><p className="note">{say('password.again')}</p>{wrong && <p className="wrong" role="alert">{wrong}</p>}<Buttons busy={u.busy === 'password'} label={say('save')} cancel={end} /></form>
      )}
    </section>
  )
}
function Buttons({ busy, label, cancel }: { busy: boolean; label: string; cancel: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.closest('form')?.querySelector<HTMLElement>('input:checked, input:not([type=radio])')?.focus() }, [])
  return <div className="buttons" ref={box}><button className="go" disabled={busy}>{busy && <i className="spinner" />}{label}</button><button type="button" className="glass" onClick={cancel}>{say('cancel')}</button></div>
}

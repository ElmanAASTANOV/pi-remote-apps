import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { bytes, CopyButton, Icon } from 'kit/parts'
import { isHome, lookInto, short, useUlduz, type Data, type Inside, type Now, type Place } from './data'
import { makePassword, wrongWith } from './password'
import { qr } from './qr'

export function Ulduz() {
  const u = useUlduz()
  const bar = pi.device.phone && <header className="bar"><div className="bar-title"><h1>Ulduz</h1></div></header>
  if (!u.look) return <main className="wait-for"><Sky />{bar}<div className="middle">{u.problem ? <><p className="wrong" role="alert">{u.problem}</p><button className="glass" onClick={u.read}>Look again</button></> : <i className="spinner" aria-label="Looks at your films" />}</div></main>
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
      <h1>Choose a password for your films</h1>
      <p className="pale">You need it to add, change and delete films. Watching needs none, so everybody at home can start right away.</p>
      <Password value={password} set={setPassword} label="At least 8 letters or digits" />
      <fieldset>
        <legend>Which folder is for your films?</legend>
        <p className="pale hint">Films that are in it already show up by themselves. New ones go there too.</p>
        {choosing ? <Where places={places} value={folder} set={(to) => { setFolder(to); setChoosing(false) }} onWalk={setWalking} /> : (
          <div className="chosen"><Icon name="folder" size={20} /><span><b>{titleOf(place, folder)}</b><small>{about(place, folder)}</small></span><button type="button" className="glass" onClick={() => setChoosing(true)}>Change</button></div>
        )}
      </fieldset>
      {(wrong ?? u.problem) && <p className="wrong" role="alert">{wrong ?? u.problem}</p>}
      {!walking && <button className="go" disabled={!!u.busy}>{u.busy ? <i className="spinner" /> : <Icon name="play" />}{u.busy ? 'Starting…' : 'Start Ulduz'}</button>}
    </form>
  )
}

function Password({ value, set, label }: { value: string; set: (to: string) => void; label: string }) {
  const [seen, setSeen] = useState(false)
  return (
    <div className="password">
      <span className="entry"><input type={seen ? 'text' : 'password'} value={value} onInput={(e) => set(e.currentTarget.value)} placeholder={label} aria-label={label} autocomplete="new-password" autocapitalize="off" spellcheck={false} maxLength={200} /><button type="button" aria-label={seen ? 'Hide the password' : 'Show the password'} aria-pressed={seen} onClick={() => setSeen(!seen)}><Icon name="eye" size={20} /></button></span>
      <button type="button" className="make" onClick={() => { set(makePassword()); setSeen(true) }}>Make one for me</button>
    </div>
  )
}

const nameOf = (path: string) => (isHome(path) ? 'Home' : path === '/' ? 'This device' : path.slice(path.lastIndexOf('/') + 1))
const titleOf = (p: Place | undefined, path: string) => (p ? (p.disk ? `Disk ${p.disk}` : 'On this device') : nameOf(path))
const filmsIn = (f: { films: number; more: boolean } | undefined | null) => !!f?.films && `${f.films}${f.more ? ' or more' : ''} ${f.films === 1 && !f.more ? 'film' : 'films'} in it`
const about = (p: Place | undefined, path: string) => [short(path), filmsIn(p), p?.free != null && `${bytes(p.free)} free`].filter(Boolean).join(', ')

/** The usual places, and a way to any other folder. */
function Where({ places, value, set, onWalk }: { places: Place[]; value: string; set: (to: string) => void; /** While somebody is on the way to a folder, none is chosen yet. */ onWalk: (on: boolean) => void }) {
  const [walking, setWalking] = useState(!places.length)
  useEffect(() => { onWalk(walking); return () => onWalk(false) }, [walking])
  const own = !!value && !places.some((p) => p.path === value)
  if (walking) return <Walk from={own ? value : ''} places={places} take={(to) => { set(to); setWalking(false) }} cancel={places.length ? () => setWalking(false) : undefined} />
  const row = (path: string, p?: Place) => (
    <label key={path} className={p && !p.open ? 'shut' : ''}><input type="radio" name="where" checked={value === path} disabled={p && !p.open} onChange={() => set(path)} />
      <span><b>{titleOf(p, path)}</b><small>{about(p, path)}{p && !p.open ? '. You may not write there' : p && !p.adds ? '. Ulduz can only show films there, because this kind of disk knows no users' : ''}</small></span></label>
  )
  return <div className="where">{places.map((p) => row(p.path, p))}{own && row(value)}<button type="button" className="other" onClick={() => setWalking(true)}><Icon name="folder" size={20} /><b>Choose another folder…</b><Icon name="chevron" size={16} /></button></div>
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
  const bad = name !== null && (/^\.|\//.test(name.trim()) ? 'A name can’t begin with a dot or have a slash in it.' : null)
  const make = () => { if (name?.trim() && !bad) take(below(name.trim())) }
  const roots = places.filter((p) => p.disk).map((p) => ({ label: p.disk!, path: p.path.slice(0, p.path.lastIndexOf('/')) }))
  return (
    <div className="walk">
      {roots.length > 0 && <div className="roots"><button type="button" className="glass" onClick={() => go('')}>Home</button>{roots.map((r) => <button key={r.path} type="button" className="glass" onClick={() => go(r.path)}>{r.label}</button>)}</div>}
      <header><button type="button" className="more" disabled={!here?.up || busy} aria-label="One folder up" title="One folder up" onClick={() => go(here!.up!)}><Icon name="back" size={18} /></button><span><b>{here ? nameOf(here.path) : 'Looks at your folders'}</b><small>{here && [short(here.path), filmsIn(here)].filter(Boolean).join(', ')}</small></span>{busy && <i className="spinner" />}</header>
      <ul ref={list}>{here?.folders.map((f) => <li key={f}><button type="button" disabled={busy} onClick={() => go(below(f))}><Icon name="folder" size={18} /><span>{f}</span><Icon name="chevron" size={14} /></button></li>)}{here && !here.folders.length && <li className="pale none">No folders in here</li>}</ul>
      {name !== null && <span className="entry"><input value={name} placeholder="Name of the new folder" aria-label="Name of the new folder" maxLength={80} autocapitalize="off" spellcheck={false} ref={focusOnce} onInput={(e) => setName(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); make() } if (e.key === 'Escape') setName(null) }} /></span>}
      {(wrong ?? bad) && <p className="wrong" role="alert">{wrong ?? bad}</p>}
      {name === null && here?.wrong && <p className="note">{here.wrong}.</p>}
      <div className="buttons">
        {name === null ? <><button type="button" className="go" disabled={!here || busy || !!here.wrong} onClick={() => take(here!.path)}>{here && !here.wrong ? `Use “${nameOf(here.path)}”` : 'Use this folder'}</button><button type="button" className="glass" disabled={!here || busy || !here.adds || here.path === '/'} onClick={() => setName(isHome(here!.path) || !here!.folders.includes('Films') ? 'Films' : '')}><Icon name="plus" size={16} />New folder</button></>
          : <><button type="button" className="go" disabled={!name.trim() || !!bad} onClick={make}>Make and use it</button><button type="button" className="glass" onClick={() => setName(null)}>Back</button></>}
        {cancel && name === null && <button type="button" className="glass" onClick={cancel}>Cancel</button>}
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
      <header className="head"><img src="files/icon.svg" alt="" /><div><h1>{on ? 'Ulduz is on' : 'Ulduz is off'}</h1><span className="pale">{on ? 'Everybody at home can watch' : 'Your films and your password stay'}</span></div>
        <button className={on ? 'glass' : 'go'} disabled={!!u.busy} onClick={turn}>{u.busy === 'start' || u.busy === 'stop' ? <i className="spinner" /> : <Icon name={on ? 'stop' : 'play'} />}{on ? 'Stop' : 'Start'}</button></header>
      {why && <p className="wrong" role="alert">{why}</p>}
      {on && <Watch addresses={u.service!.addresses} />}
      {now && <Numbers now={now} />}
      {now && <Folder u={u} now={now} places={u.look!.places} />}
      {on && <Change u={u} />}
      <p className="note">{on ? 'Shall it start with the device? Turn that on in the Service Manager. ' : ''}If you remove Ulduz, your films stay in their folder.</p>
    </div>
  )
}

/** Flue gives names without a port, such as "http://ulduz.local". */
const isNamed = (address: string) => { try { return !new URL(address).port } catch { return false } }

function Watch({ addresses }: { addresses: string[] }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const named = addresses.find(isNamed)
  const address = chosen && addresses.includes(chosen) ? chosen : named ?? addresses[0] ?? ''
  const more = async (e: MouseEvent) => {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(addresses.map((label) => ({ label, on: label === address })), { x: at.left, y: at.bottom + 6, title: 'Address' })
    if (n !== null) setChosen(addresses[n]!)
  }
  const give = () => { pi.service.address().catch((e) => pi.tell(toPiError(e).message, { bad: true })) }
  return (
    <section className="watch">
      <div><h2>Watch on any screen at home</h2><p className="pale">Open this address in a browser, or point the camera of a phone at the code. There you also add films.</p>
        <div className="address">{addresses.length > 1 && <button className="more" aria-label="Other addresses" title="Other addresses" onClick={more}><Icon name="link" size={18} /></button>}<code>{address.replace(/^http:\/\//, '')}</code><CopyButton text={address} name="glass" /></div>
        <button className="glass name-it" onClick={give}><Icon name="plus" size={16} />{named ? 'Add another address' : 'Give it an easy address'}</button>
        {!named && <small className="pale">Such as ulduz.local, so that nobody has to remember a number.</small>}</div>
      <Code text={address} />
    </section>
  )
}
function Code({ text }: { text: string }) {
  const rows = useMemo(() => qr(text), [text])
  if (!rows) return null
  const size = rows.length + 4
  return <svg className="code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Code with the address" shape-rendering="crispEdges"><path d={rows.map((row, y) => row.map((on, x) => (on ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('')} /></svg>
}

const Numbers = ({ now }: { now: Now }) => (
  <section className="numbers"><div><b>{now.films.toLocaleString('en-US')}</b><span className="pale">{now.films === 1 ? 'film' : 'films'}{now.busy && ', still looking'}</span></div><div><b>{bytes(now.bytes)}</b><span className="pale">{now.films === 1 ? 'it takes' : 'they take'}</span></div><div><b>{now.free === null ? '–' : bytes(now.free)}</b><span className="pale">free</span></div></section>
)

function Folder({ u, now, places }: { u: Data; now: Now; places: Place[] }) {
  const [to, setTo] = useState<string | null>(null)
  const [walking, setWalking] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { form.current?.scrollIntoView({ block: 'nearest' }) }, [to === null, walking])
  const save = async (e: Event) => { e.preventDefault(); const bad = await u.chooseFolder(to!); setWrong(bad); if (!bad) setTo(null) }
  const trouble = !now.there ? 'This folder is not there. Is its disk plugged in?' : !now.adds ? 'Ulduz shows the films in this folder but can’t add any. Copy films there with Files, or choose another folder.' : null
  return (
    <section className="line"><Icon name="folder" size={20} /><span><b>{short(now.folder)}</b><small className={trouble ? 'wrong' : 'pale'}>{trouble ?? 'Here are your films. You can also copy some into it yourself'}</small></span>
      {to === null ? <button className="glass" onClick={() => setTo(now.folder)}>Change</button> : (
        <form ref={form} onSubmit={save}><Where places={places} value={to} set={setTo} onWalk={setWalking} />{!walking && <><p className="note">Films in the old folder stay there. Ulduz shows only those in the new one.</p>{wrong && <p className="wrong" role="alert">{wrong}</p>}<Buttons busy={u.busy === 'folder'} label="Use this folder" cancel={() => { setTo(null); setWrong(null) }} /></>}</form>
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
    void pi.tell('The new password counts from now on.')
  }
  return (
    <section className="line"><Icon name="key" size={20} /><span><b>Password</b><small className="pale">For adding, changing and deleting films. Forgot it? Choose a new one</small></span>
      {password === null ? <button className="glass" onClick={() => setPassword('')}>New password</button> : (
        <form onSubmit={save}><Password value={password} set={setPassword} label="New password" /><p className="note">Everybody has to enter it again before they can add films.</p>{wrong && <p className="wrong" role="alert">{wrong}</p>}<Buttons busy={u.busy === 'password'} label="Save" cancel={end} /></form>
      )}
    </section>
  )
}
function Buttons({ busy, label, cancel }: { busy: boolean; label: string; cancel: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.closest('form')?.querySelector<HTMLElement>('input:checked, input:not([type=radio])')?.focus() }, [])
  return <div className="buttons" ref={box}><button className="go" disabled={busy}>{busy && <i className="spinner" />}{label}</button><button type="button" className="glass" onClick={cancel}>Cancel</button></div>
}

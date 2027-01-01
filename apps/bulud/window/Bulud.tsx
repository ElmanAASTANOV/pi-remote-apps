import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { dates, said } from 'kit/language'
import { bytes, CopyButton, Icon } from 'kit/parts'
import { isHome, LEAST, lookInto, roomFor, roundTo, short, stepOf, useBulud, type Data, type Inside, type Now, type Person, type Place } from './data'
import { qr } from './qr'
import { say } from './texts'

type At = { page: 'home' } | { page: 'new' } | { page: 'ready' | 'person'; id: number }
export function Bulud() {
  const u = useBulud()
  const [at, setAt] = useState<At>({ page: 'home' })
  const now = u.service?.running ? u.look?.now ?? null : null
  const person = 'id' in at ? now?.people.find((p) => p.id === at.id) : undefined
  const box = useRef<HTMLElement>(null)
  useEffect(() => { box.current?.scrollTo(0, 0) }, [at.page])
  const bar = pi.device.phone && <header className="bar"><div className="bar-title"><h1>Bulud</h1></div></header>
  if (!u.look) return <main>{bar}<div className="middle">{u.problem ? <><p className="wrong" role="alert">{u.problem}</p><button className="plain" onClick={u.read}>{say('lookAgain')}</button></> : <i className="spinner" aria-label={say('looks')} />}</div></main>
  const home = () => setAt({ page: 'home' })
  const open = (page: 'ready' | 'person', id: number) => setAt({ page, id })
  return (
    <main ref={box}>{bar}
      {!u.look.set ? <First u={u} places={u.look.places} />
        : now && at.page === 'new' ? <New u={u} now={now} back={home} done={(id) => open('ready', id)} />
        : now && person && at.page === 'ready' ? <Ready u={u} now={now} person={person} back={home} />
        : now && person && at.page === 'person' ? <One key={person.id} u={u} now={now} person={person} back={home} link={() => open('ready', person.id)} />
        : <Home u={u} now={now} add={() => setAt({ page: 'new' })} open={(id) => open('person', id)} />}
    </main>
  )
}

// ---- the first time

function First({ u, places }: { u: Data; places: Place[] }) {
  const [folder, setFolder] = useState(places[0]?.path ?? '')
  const [choosing, setChoosing] = useState(!places.length)
  const [walking, setWalking] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const place = places.find((p) => p.path === folder)
  const start = async (e: Event) => { e.preventDefault(); if (walking) return; const says = await u.setUp(folder); setWrong(typeof says === 'string' ? says : null) }
  return (
    <div className="first">
      <form onSubmit={start}>
        <img src="files/icon.svg" alt="" /><h1>{say('first.title')}</h1><p className="pale">{say('first.text')}</p>
        <fieldset><legend>{say('first.folder')}</legend>
          {choosing ? <Where places={places} value={folder} set={(to) => { setFolder(to); setChoosing(false) }} onWalk={setWalking} /> : <div className="chosen"><Icon name="folder" size={20} /><span><b>{titleOf(place, folder)}</b><small>{about(place, folder)}</small></span><button type="button" className="plain" onClick={() => setChoosing(true)}>{say('change')}</button></div>}
        </fieldset>
        {(wrong ?? u.problem) && <p className="wrong" role="alert">{wrong ?? u.problem}</p>}
        {!walking && <button className="go" disabled={!!u.busy || !folder}>{u.busy && <i className="spinner" />}{say(u.busy ? 'first.starting' : 'first.start')}</button>}
      </form>
      <img className="sky" src="files/sky.webp" alt="" />
    </div>
  )
}

const nameOf = (path: string) => (isHome(path) ? say('folder.home') : path === '/' ? say('folder.device') : path.slice(path.lastIndexOf('/') + 1))
const titleOf = (p: Place | undefined, path: string) => (p ? (p.disk ? say('folder.disk', { name: p.disk }) : say('folder.onDevice')) : nameOf(path))
const about = (p: Place | undefined, path: string) => [short(path), p?.known && say('folder.known'), p?.free != null && say('folder.free', { size: bytes(p.free) })].filter(Boolean).join(', ')

/** The usual places, and a way to any other folder. */
function Where({ places, value, set, onWalk }: { places: Place[]; value: string; set: (to: string) => void; /** While somebody is on the way to a folder, none is chosen yet. */ onWalk: (on: boolean) => void }) {
  const [walking, setWalking] = useState(!places.length)
  useEffect(() => { onWalk(walking); return () => onWalk(false) }, [walking])
  const own = !!value && !places.some((p) => p.path === value)
  if (walking) return <Walk from={own ? value : ''} places={places} take={(to) => { set(to); setWalking(false) }} cancel={places.length ? () => setWalking(false) : undefined} />
  const row = (path: string, p?: Place) => {
    const shut = !!p && !(p.open && p.adds)
    return <label key={path} className={shut ? 'shut' : ''}><input type="radio" name="where" checked={value === path} disabled={shut} onChange={() => set(path)} /><span><b>{titleOf(p, path)}</b><small>{shut ? say(p.open ? 'folder.cannot' : 'folder.shut', { place: about(p, path) }) : about(p, path)}</small></span></label>
  }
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
      {roots.length > 0 && <div className="roots"><button type="button" className="plain" onClick={() => go('')}>{say('folder.home')}</button>{roots.map((r) => <button key={r.path} type="button" className="plain" onClick={() => go(r.path)}>{r.label}</button>)}</div>}
      <header><button type="button" className="icon" disabled={!here?.up || busy} aria-label={say('folder.up')} title={say('folder.up')} onClick={() => go(here!.up!)}><Icon name="back" size={18} /></button><span><b>{here ? nameOf(here.path) : say('folder.looks')}</b><small>{here && short(here.path)}</small></span>{busy && <i className="spinner" />}</header>
      <ul ref={list}>{here?.folders.map((f) => <li key={f}><button type="button" disabled={busy} onClick={() => go(below(f))}><Icon name="folder" size={18} /><span>{f}</span><Icon name="chevron" size={14} /></button></li>)}{here && !here.folders.length && <li className="pale none">{say('folder.none')}</li>}</ul>
      {name !== null && <Entry label={say('folder.name')} value={name} set={setName} most={80} focus onKey={(e) => { if (e.key === 'Enter') { e.preventDefault(); make() } if (e.key === 'Escape') setName(null) }} />}
      {(wrong ?? bad) && <p className="wrong" role="alert">{wrong ?? bad}</p>}
      {name === null && here?.wrong && <p className="pale">{said(here.wrong)}.</p>}
      <div className="buttons">
        {name === null ? <><button type="button" className="go" disabled={!here || busy || !!here.wrong} onClick={() => take(here!.path)}>{here && !here.wrong ? say('folder.useNamed', { name: nameOf(here.path) }) : say('folder.use')}</button><button type="button" className="plain" disabled={!here || busy || !here.adds || here.path === '/'} onClick={() => setName(isHome(here!.path) && !here!.folders.includes('Bulud') ? 'Bulud' : '')}><Icon name="plus" size={16} />{say('folder.new')}</button></>
          : <><button type="button" className="go" disabled={!name.trim() || !!bad} onClick={make}>{say('folder.make')}</button><button type="button" className="plain" onClick={() => setName(null)}>{say('back')}</button></>}
        {cancel && name === null && <button type="button" className="plain" onClick={cancel}>{say('cancel')}</button>}
      </div>
    </div>
  )
}
const focusOnce = (el: HTMLInputElement | null) => { if (el && !el.dataset.seen) { el.dataset.seen = 'yes'; el.focus(); el.select() } }
const Entry = ({ label, value, set, most = 60, focus, hint, onKey }: { label: string; value: string; set: (to: string) => void; most?: number; focus?: boolean; hint?: string; onKey?: (e: KeyboardEvent) => void }) => (
  <label className="entry"><small>{label}{hint && <i>{hint}</i>}</small><input value={value} maxLength={most} autocapitalize="off" spellcheck={false} autocomplete="off" {...(focus && { ref: focusOnce })} {...(onKey && { onKeyDown: onKey })} onInput={(e) => set(e.currentTarget.value)} /></label>
)

// ---- from then on

/** Flue gives names without a port, such as "http://bulud.local". */
const isNamed = (address: string) => { try { return !new URL(address).port } catch { return false } }
const bestOf = (u: Data) => { const all = u.service?.addresses ?? []; return all.find(isNamed) ?? all[0] ?? '' }
const plainly = (address: string) => address.replace(/^https?:\/\//, '')
const day = dates({ day: 'numeric', month: 'long' })
const since = (ms: number) => { const days = Math.floor((Date.now() - ms) / 864e5); return !ms ? say('seen.never') : Date.now() - ms < 36e5 ? say('seen.now') : days < 1 ? say('seen.today') : say('seen.on', { day: day.format(ms) }) }
const Bar = ({ part, label }: { part: number; label: string }) => <span className="meter" role="img" aria-label={label}><i className={part > 0.9 ? 'high' : ''} style={{ width: `${Math.min(100, Math.max(part > 0 ? 1 : 0, part * 100))}%` }} /></span>

function Home({ u, now, add, open }: { u: Data; now: Now | null; add: () => void; open: (id: number) => void }) {
  const on = !!u.service?.running
  const [wrong, setWrong] = useState<string | null>(null)
  const turn = async () => { const says = await (on ? u.stop() : u.start()); setWrong(typeof says === 'string' ? says : null) }
  const why = wrong ?? u.problem ?? (on ? null : u.service?.problem)
  return (
    <div className="page">
      <header className="head"><img src="files/icon.svg" alt="" /><div><h1>{say(on ? 'on' : 'off')}</h1><span className="pale">{on ? plainly(bestOf(u)) : say('off.text')}</span></div>
        <button className={on ? 'plain' : 'go'} disabled={!!u.busy} onClick={turn}>{(u.busy === 'start' || u.busy === 'stop') && <i className="spinner" />}{say(on ? 'stop' : 'start')}</button></header>
      {why && <p className="wrong" role="alert">{why}</p>}
      {now && !now.there && <p className="wrong" role="alert">{say('folder.gone', { folder: short(now.folder) })}</p>}
      {now && <People now={now} add={add} open={open} />}
      {on && <Watch u={u} />}
      {now && <Folder u={u} now={now} places={u.look!.places} />}
      {on && u.service!.instances && <Instances {...u.service!.instances} />}
      <p className="pale note">{say('note')}</p>
    </div>
  )
}

/** How many instances run. Service Manager changes it, and an older Pi Remote does not tell. */
function Instances({ up, all }: { up: number; all: number }) {
  const change = () => { pi.service.instances().catch((e) => pi.tell(toPiError(e).message, { bad: true })) }
  return <section className="line"><Icon name="copy" size={20} /><span><b>{up < all ? say('instances.some', { up, all }) : say('instances.all', { n: all })}</b><small>{say('instances.text')}</small></span><button className="plain" onClick={change}>{say('change')}</button></section>
}

function People({ now, add, open }: { now: Now; add: () => void; open: (id: number) => void }) {
  const given = now.people.reduce((n, p) => n + Math.max(p.most, p.used), 0), room = Math.max(now.room, given)
  return (
    <section>
      <header><h2>{say('people')}</h2><button className="go" disabled={roomFor(now) < LEAST} onClick={add}><Icon name="plus" size={16} />{say('people.new')}</button></header>
      {now.people.length ? <>
        <div className="shares" role="img" aria-label={say('people.given', { given: bytes(given), room: bytes(room) })}>{now.people.map((p, n) => <i key={p.id} className={`s${n % 4}`} style={{ width: `${(100 * Math.max(p.most, p.used)) / room}%` }}><b style={{ width: `${(100 * p.used) / Math.max(1, p.most, p.used)}%` }} /></i>)}</div>
        <p className="pale">{say('people.given', { given: bytes(given), room: bytes(room) })}{roomFor(now) < LEAST && ` ${say('people.full')}`}</p>
        <ul className="people">{now.people.map((p) => <li key={p.id} className={p.off ? 'off' : ''}><button onClick={() => open(p.id)}><span className="who">{p.username.slice(0, 2).toUpperCase()}</span><span className="grow"><b>{p.username}</b>{p.off ? <small>{say('person.off')}</small> : !p.ready ? <small>{say(p.linked ? 'person.waits' : 'person.noPassword')}</small> : <small>{since(p.seen)}</small>}</span>
          <span className="room"><small>{say('person.used', { used: bytes(p.used), most: bytes(p.most) })}</small><Bar part={p.used / p.most} label={say('person.used', { used: bytes(p.used), most: bytes(p.most) })} /></span><Icon name="chevron" size={16} /></button></li>)}</ul>
      </> : <div className="none"><b>{say('people.none')}</b><p className="pale">{say('people.noneText')}</p></div>}
    </section>
  )
}

function Watch({ u }: { u: Data }) {
  const addresses = u.service!.addresses
  const [chosen, setChosen] = useState<string | null>(null)
  const address = chosen && addresses.includes(chosen) ? chosen : bestOf(u)
  const more = async (e: MouseEvent) => {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(addresses.map((label) => ({ label, on: label === address })), { x: at.left, y: at.bottom + 6, title: say('address') })
    if (n !== null) setChosen(addresses[n]!)
  }
  const give = () => { pi.service.address().catch((e) => pi.tell(toPiError(e).message, { bad: true })) }
  return (
    <section className="watch"><div><h2>{say('address.title')}</h2><p className="pale">{say('address.text')}</p>
      <div className="address">{addresses.length > 1 && <button className="icon" aria-label={say('address.others')} title={say('address.others')} onClick={more}><Icon name="link" size={18} /></button>}<code>{plainly(address)}</code><CopyButton text={address} name="plain" /></div>
      {addresses.some(isNamed) && u.service!.instances ? <button className="plain" onClick={give}>{say('change')}</button> : <button className="plain" onClick={give}><Icon name="plus" size={16} />{say(addresses.some(isNamed) ? 'address.another' : 'address.easy')}</button>}</div><Code text={address} /></section>
  )
}
function Code({ text }: { text: string }) {
  const rows = useMemo(() => qr(text), [text])
  if (!rows) return null
  const size = rows.length + 4
  return <svg className="code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={say('address.code')} shape-rendering="crispEdges"><path d={rows.map((row, y) => row.map((on, x) => (on ? `M${x + 2} ${y + 2}h1v1h-1z` : '')).join('')).join('')} /></svg>
}

function Folder({ u, now, places }: { u: Data; now: Now; places: Place[] }) {
  const [to, setTo] = useState<string | null>(null)
  const [walking, setWalking] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const save = async (e: Event) => { e.preventDefault(); const says = await u.ask('folder', { folder: to }); if (typeof says === 'string') setWrong(says); else { setWrong(null); setTo(null) } }
  return (
    <section className="line"><Icon name="folder" size={20} /><span><b>{short(now.folder)}</b><small>{say('folder.disks', { free: bytes(now.free), size: bytes(now.size) })}</small></span>
      {to === null ? <button className="plain" onClick={() => setTo(now.folder)}>{say('change')}</button>
        : <form onSubmit={save}><p className="pale">{say('folder.move')}</p><Where places={places} value={to} set={setTo} onWalk={setWalking} />{!walking && <>{wrong && <p className="wrong" role="alert">{wrong}</p>}<div className="buttons"><button className="go" disabled={!!u.busy}>{u.busy && <i className="spinner" />}{say('folder.use')}</button><button type="button" className="plain" onClick={() => { setTo(null); setWrong(null) }}>{say('cancel')}</button></div></>}</form>}
    </section>
  )
}

// ---- accounts

const Top = ({ title, text, back }: { title: string; text?: string; back: () => void }) => <header className="top"><button className="icon" aria-label={say('back')} title={say('back')} onClick={back}><Icon name="back" size={20} /></button><div><h1>{title}</h1>{text && <span className="pale">{text}</span>}</div></header>

/** From nothing to all that the disk still has for this person. */
function Most({ now, person, value, set }: { now: Now; person?: Person; value: number; set: (to: number) => void }) {
  const room = roomFor(now, person), least = Math.min(room, LEAST)
  return (
    <div className="most"><header><small>{say('most')}</small><output>{bytes(value)}</output></header>
      <input type="range" aria-label={say('most')} aria-valuetext={bytes(value)} min={least} max={room} step={stepOf(room) / 10} value={value} style={{ '--part': `${(100 * (value - least)) / Math.max(1, room - least)}%` }} onInput={(e) => set(roundTo(+e.currentTarget.value, room))} />
      <footer><small>{person ? say('most.used', { used: bytes(person.used) }) : bytes(least)}</small><small>{say('most.free', { size: bytes(room) })}</small></footer>
      {person && value < person.used && <p className="pale">{say('most.less')}</p>}</div>
  )
}

function New({ u, now, back, done }: { u: Data; now: Now; back: () => void; done: (id: number) => void }) {
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [surname, setSurname] = useState('')
  const room = roomFor(now)
  const [most, setMost] = useState(() => roundTo(Math.min(15e9, room / 2), room))
  const [wrong, setWrong] = useState<string | null>(null)
  const save = async (e: Event) => { e.preventDefault(); const says = await u.ask('create', { username: username.trim(), name: name.trim(), surname: surname.trim(), most }); if (says && typeof says !== 'string') done(says.new.id!); else setWrong(says) }
  return (
    <form className="page" onSubmit={save}><Top title={say('people.new')} back={back} />
      <Entry label={say('username')} value={username} set={(to) => setUsername(to.toLowerCase().replace(/\s/g, ''))} most={32} focus />
      <p className="pale under">{say('username.text')}</p>
      <div className="pair"><Entry label={say('name')} hint={say('optional')} value={name} set={setName} /><Entry label={say('surname')} hint={say('optional')} value={surname} set={setSurname} /></div>
      <section><Most now={now} value={most} set={setMost} /></section>
      {wrong && <p className="wrong" role="alert">{wrong}</p>}
      <div className="buttons"><button className="go" disabled={!!u.busy || !username}>{u.busy && <i className="spinner" />}{say('people.make')}</button><button type="button" className="plain" onClick={back}>{say('cancel')}</button></div>
    </form>
  )
}

/** How a new person comes in: with a link or its code, or with a first password. */
function Ready({ u, now, person, back }: { u: Data; now: Now; person: Person; back: () => void }) {
  const [wrong, setWrong] = useState<string | null>(null)
  const mine = now.new.id === person.id ? now.new : null, address = `${bestOf(u)}/start/${mine?.link}`
  const ask = async (what: 'word' | 'link') => { const says = await u.ask(what, { id: person.id }); setWrong(typeof says === 'string' ? says : null) }
  useEffect(() => { if (!mine) void ask('link') }, [])
  return (
    <div className="page"><Top title={say('ready', { name: person.username })} text={say('ready.text', { size: bytes(person.most) })} back={back} />
      {wrong && <p className="wrong" role="alert">{wrong}</p>}
      {mine?.link && <section className="watch"><div><h2>{say('ready.link')}</h2><p className="pale">{say('ready.linkText')}</p><div className="address"><code>{plainly(address)}</code><CopyButton text={address} name="plain" /></div></div><Code text={address} /></section>}
      {mine?.word ? <section><h2>{say('ready.word')}</h2><p className="pale">{say('ready.wordText', { name: person.username })}</p><div className="address big"><code>{mine.word}</code><CopyButton text={mine.word} name="plain" /></div></section>
        : mine && <section className="line"><Icon name="key" size={20} /><span><b>{say('ready.word')}</b><small>{say('ready.wordInstead')}</small></span><button className="plain" disabled={!!u.busy} onClick={() => ask('word')}>{say('show')}</button></section>}
      {mine?.word && <section className="line"><Icon name="link" size={20} /><span><b>{say('ready.link')}</b><small>{say('ready.linkInstead')}</small></span><button className="plain" disabled={!!u.busy} onClick={() => ask('link')}>{say('show')}</button></section>}
      <div className="buttons"><button className="go" onClick={back}>{say('done')}</button></div>
    </div>
  )
}

function One({ u, now, person, back, link }: { u: Data; now: Now; person: Person; back: () => void; link: () => void }) {
  const [most, setMost] = useState(person.most)
  const [asks, setAsks] = useState<'off' | 'remove' | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const run = async (what: string, data: object, then?: () => void) => { const says = await u.ask(what, { id: person.id, ...data }); if (typeof says === 'string') setWrong(says); else { setWrong(null); setAsks(null); then?.() } }
  const line = (sign: 'key' | 'stop' | 'play' | 'trash', title: string, text: string, label: string, act: () => void, bad = false) => <section className="line"><Icon name={sign} size={20} /><span><b>{title}</b><small>{text}</small></span><button className={bad ? 'plain bad' : 'plain'} disabled={!!u.busy} onClick={act}>{label}</button></section>
  return (
    <div className="page"><Top title={person.username} text={[person.off ? say('person.off') : !person.ready ? say(person.linked ? 'person.waits' : 'person.noPassword') : since(person.seen), say('person.since', { day: day.format(person.made) })].join(', ')} back={back} />
      {wrong && <p className="wrong" role="alert">{wrong}</p>}
      <section><Most now={now} person={person} value={most} set={setMost} />{most !== person.most && <div className="buttons"><button className="go" disabled={!!u.busy} onClick={() => run('limit', { most })}>{say('save')}</button><button className="plain" onClick={() => setMost(person.most)}>{say('cancel')}</button></div>}</section>
      {!person.off && line('key', say('link.title'), say('link.text'), say('link.make'), link)}
      {person.off ? line('play', say('turn.on'), say('turn.onText'), say('turn.onDo'), () => run('turn', { on: true })) : asks === 'off'
        ? <Sure title={say('turn.offTitle', { name: person.username })} text={say('turn.offText')} yes={say('turn.offDo')} busy={!!u.busy} no={() => setAsks(null)} go={() => run('turn', { on: false })} /> : line('stop', say('turn.off'), say('turn.offShort'), say('turn.offDo'), () => setAsks('off'))}
      {asks === 'remove' ? <Sure title={say('remove.title', { name: person.username })} text={person.used ? say('remove.text', { size: bytes(person.used) }) : say('remove.textEmpty')} yes={say('remove.do')} busy={!!u.busy} no={() => setAsks(null)} go={() => run('remove', {}, back)} /> : line('trash', say('remove'), say('remove.short'), say('remove.do'), () => setAsks('remove'), true)}
    </div>
  )
}
function Sure({ title, text, yes, busy, no, go }: { title: string; text: string; yes: string; busy: boolean; no: () => void; go: () => void }) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); box.current?.querySelector<HTMLElement>('.plain')?.focus() }, [])
  return <section className="sure" role="alertdialog" aria-label={title} ref={box}><h2>{title}</h2><p>{text}</p><div className="buttons"><button className="go danger" disabled={busy} onClick={go}>{busy && <i className="spinner" />}{yes}</button><button className="plain" onClick={no}>{say('cancel')}</button></div></section>
}

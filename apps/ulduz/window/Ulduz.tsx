import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, CopyButton, Icon } from 'kit/parts'
import { short, useUlduz, type Data, type Now, type Place } from './data'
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
  const [wrong, setWrong] = useState<string | null>(null)
  const place = places.find((p) => p.path === folder)
  const start = async (e: Event) => {
    e.preventDefault()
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
        <legend>Where shall the films go?</legend>
        {choosing ? <Where places={places} value={folder} set={setFolder} /> : (
          <div className="chosen"><Icon name="folder" size={20} /><span><b>{short(folder)}</b><small>{about(place)}</small></span><button type="button" className="glass" onClick={() => setChoosing(true)}>Change</button></div>
        )}
      </fieldset>
      {(wrong ?? u.problem) && <p className="wrong" role="alert">{wrong ?? u.problem}</p>}
      <button className="go" disabled={!!u.busy}>{u.busy ? <i className="spinner" /> : <Icon name="play" />}{u.busy ? 'Starting…' : 'Start Ulduz'}</button>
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

const about = (p: Place | undefined) => [p ? (p.disk ? `Disk ${p.disk}` : 'On this device') : 'Another folder', p?.free != null && `${bytes(p.free)} free`].filter(Boolean).join(', ')
/** The usual places, and a field for any other. */
function Where({ places, value, set }: { places: Place[]; value: string; set: (to: string) => void }) {
  const [other, setOther] = useState(places.some((p) => p.path === value) ? null : value)
  const field = useRef<HTMLInputElement>(null)
  return (
    <div className="where">
      {places.map((p) => (
        <label key={p.path} className={p.open ? '' : 'shut'}><input type="radio" name="where" checked={other === null && value === p.path} disabled={!p.open} onChange={() => { setOther(null); set(p.path) }} />
          <span><b>{short(p.path)}</b><small>{about(p)}{!p.open ? '. You may not write there' : !p.adds ? '. Ulduz can only show films there, because this kind of disk knows no users' : ''}</small></span></label>
      ))}
      <label><input type="radio" name="where" checked={other !== null} onChange={() => { const to = short(value); setOther(to); set(to); requestAnimationFrame(() => field.current?.select()) }} /><span><b>Another folder</b>{other === null && <small>Such as /mnt/disk/Films</small>}</span></label>
      {other !== null && <span className="entry"><input ref={field} value={other} onInput={(e) => { setOther(e.currentTarget.value); set(e.currentTarget.value) }} aria-label="The folder for the films" autocapitalize="off" spellcheck={false} /></span>}
    </div>
  )
}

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

function Watch({ addresses }: { addresses: string[] }) {
  const [which, setWhich] = useState(0)
  const address = addresses[which] ?? addresses[0] ?? ''
  const more = async (e: MouseEvent) => {
    const at = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu([...addresses.map((label, i) => ({ label, on: i === which })), null, { label: 'Give it a web address…', icon: 'plus' as const }], { x: at.left, y: at.bottom + 6, title: 'Address' })
    if (n === null) return
    if (n < addresses.length) setWhich(n)
    else void pi.service.address()
  }
  return (
    <section className="watch">
      <div><h2>Watch on any screen at home</h2><p className="pale">Open this address in a browser, or point the camera of a phone at the code. There you also add films.</p>
        <div className="address"><button className="more" aria-label="Other addresses" onClick={more}><Icon name="link" size={18} /></button><code>{address.replace(/^http:\/\//, '')}</code><CopyButton text={address} name="glass" /></div></div>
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
  const [wrong, setWrong] = useState<string | null>(null)
  const save = async (e: Event) => { e.preventDefault(); const bad = await u.chooseFolder(to!); setWrong(bad); if (!bad) setTo(null) }
  const trouble = !now.there ? 'This folder is not there. Is its disk plugged in?' : !now.adds ? 'Ulduz shows the films in this folder but can’t add any. Copy films there with Files, or choose another folder.' : null
  return (
    <section className="line"><Icon name="folder" size={20} /><span><b>{short(now.folder)}</b><small className={trouble ? 'wrong' : 'pale'}>{trouble ?? 'Here are your films. You can also copy some into it yourself'}</small></span>
      {to === null ? <button className="glass" onClick={() => setTo(now.folder)}>Change</button> : (
        <form onSubmit={save}><Where places={places} value={to} set={setTo} /><p className="note">Films in the old folder stay there. Ulduz shows only those in the new one.</p>{wrong && <p className="wrong" role="alert">{wrong}</p>}<Buttons busy={u.busy === 'folder'} label="Use this folder" cancel={() => { setTo(null); setWrong(null) }} /></form>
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

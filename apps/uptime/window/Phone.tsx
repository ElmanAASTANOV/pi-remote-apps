import { useEffect, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { Icon } from 'kit/parts'
import { useClock, useUptime, type Uptime } from './data'
import { headline, inOrder, isHeard, long, percent, toneOf, type Watched } from './facts'
import { Beats, CheckForm, Chip, Clock, Extra, Heart, Reach, Sign, Whole } from './Parts'

export function Phone() {
  const u = useUptime()
  if (u.now) return <Live u={u} />
  const waits = (!u.service && !u.problem) || !!u.busy || !!u.service?.running
  return (
    <><header className="bar"><div className="bar-title"><h1>Uptime</h1></div></header>
      <div className="scroll"><div className="banner good"><Heart size={160} live={u.busy === 'start'} /><h2>Know when something stops</h2><p>Uptime asks your website, your photos or the router again and again if they are still there.</p></div>
        <button className="strong wide" disabled={waits} onClick={u.start}>{waits ? <i className="spinner" /> : <Icon name="play" size={20} />}{u.busy === 'start' ? 'Starting…' : 'Start watching'}</button>
        {(u.problem || u.service?.problem) && <div className="problem gap">{u.problem?.message ?? u.service!.problem}<button className="soft" onClick={u.look}>Look again</button></div>}
        <p className="under">It goes on when you leave the app, until you stop it.</p></div></>
  )
}

function Live({ u }: { u: Uptime }) {
  const now = u.now!
  const time = useClock(now.ahead)
  const [open, setOpen] = useState<number | null>(null)
  const [form, setForm] = useState<'new' | 'reach' | Watched | null>(null)
  const all = inOrder(now.all)
  const w = all.find((x) => x.id === open)
  const { tone, text } = headline(now.all, now.offline, now.clock || u.apart !== 0)
  const last = Math.max(0, ...now.all.map((x) => x.beats.at(-1)?.[0] ?? 0))
  const more = async (e: MouseEvent) => {
    const n = await pi.menu([{ label: 'Ask all now', icon: 'refresh', disabled: !all.length }, { label: 'Messages and status page…', icon: 'people' }, null, { label: 'Stop watching…', bad: true }], { x: e.clientX, y: e.clientY, title: 'Uptime' })
    if (n === 0) void u.hurry()
    if (n === 1) setForm('reach')
    if (n === 3) void u.stop()
  }
  const one = async (e: MouseEvent, x: Watched) => {
    const n = await pi.menu([{ label: 'Ask now', icon: 'refresh', disabled: x.paused }, { label: x.paused ? 'Go on' : 'Pause' }, { label: 'Change…', icon: 'edit' }, null, { label: 'Remove…', icon: 'trash', bad: true }], { x: e.clientX, y: e.clientY, title: x.name })
    if (n === 0) void u.hurry(x.id)
    if (n === 1) void u.pause(x)
    if (n === 2) setForm(x)
    if (n === 4 && await u.remove(x)) setOpen(null)
  }
  return (
    <><header className="bar"><div className="bar-title"><h1>Uptime</h1>{last > 0 && <small>Asked {time - last < 10_000 ? 'just now' : `${long(time - last)} ago`}</small>}</div><button className="icon-button" aria-label="More" onClick={more}><Icon name="dots" size={24} /></button></header>
      <div className="scroll">
        {u.problem && <div className="problem">{u.problem.message}<button className="soft" onClick={u.look}>Try again</button></div>}
        {all.length ? <>
          <div className={`banner card ${tone}`}><Heart size={58} live={tone === 'good'} /><h2>{text}</h2></div>
          <Clock u={u} />
          {!isHeard(now.all, now.tell) && <button className="hint" onClick={() => setForm('reach')}><Extra name="bell" size={22} /><span><b>Get a message when one goes down</b><small>Through ntfy, Discord or Slack</small></span><Icon name="chevron" size={16} /></button>}
          <ul className="services">{all.map((x) => <li key={x.id}><button onClick={() => { pi.buzz(); setOpen(x.id) }}><Sign tone={toneOf(x)} size={30} /><span><b>{x.name}</b><Beats w={x} most={30} /></span><small>{x.paused ? 'Paused' : percent(x.day)}</small></button></li>)}</ul>
        </> : <div className="nothing"><Heart size={150} live /><h2>What should always be there?</h2><p>Add a website, a port such as nas.local:445, or a device by its address.</p></div>}
      </div>
      <button className="fab" onClick={() => setForm('new')}><Icon name="plus" size={24} />Add</button>
      {w && <Sheet close={() => setOpen(null)}><div className="about"><h2>{w.name}</h2><p><Chip w={w} /></p><code>{w.target}</code></div><Whole w={w} now={time} /><div className="answers"><button className="soft" onClick={() => setOpen(null)}>Close</button><button className="soft" onClick={(e) => one(e, w)}><Icon name="dots" size={20} />More</button></div></Sheet>}
      {form && <Sheet close={() => setForm(null)}>{form === 'reach' ? <Reach u={u} now={now} close={() => setForm(null)} /> : <CheckForm now={now} old={form === 'new' ? null : form} close={() => setForm(null)} done={() => setForm(null)} />}</Sheet>}</>
  )
}

function Sheet({ close, children }: { close: () => void; children: preact.ComponentChildren }) {
  const shut = useRef(close)
  shut.current = close
  useEffect(() => pi.onBack(() => shut.current()), [])
  const from = useRef(0)
  const [down, setDown] = useState(0)
  return <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) close() }}><section className={`sheet${down ? ' held' : ''}`} style={{ '--down': `${down}px` }}>
    <div className="grip" onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (from.current) setDown(Math.max(0, e.clientY - from.current)) }} onPointerUp={() => { from.current = 0; if (down > 90) close(); else setDown(0) }}><i /></div>
    <div className="sheet-form">{children}</div></section></div>
}

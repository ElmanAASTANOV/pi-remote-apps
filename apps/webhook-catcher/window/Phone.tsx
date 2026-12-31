import { useEffect, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, CopyButton, Icon } from 'kit/parts'
import { addressesOf, ago, ANSWERS, kindOf, left, useCatcher, useClock, useWhole, wordOf, type Brief, type Catcher } from './data'
import { Again, Body, Head, Headers, Method, Rings } from './Parts'

export function Phone() {
  const c = useCatcher()
  if (c.now) return <Live c={c} />
  const waits = (!c.service && !c.problem) || !!c.busy || !!c.service?.running
  return (
    <><header className="bar"><div className="bar-title"><h1>Webhook Catcher</h1></div></header>
      <div className="scroll"><div className="banner"><Rings size={170} live={c.busy === 'start'} /><h2>See what others send you</h2><p>GitHub, a shop or a door bell can send a message when something happens. Catch it here.</p></div>
        <button className="strong wide" disabled={waits} onClick={c.start}>{waits ? <i className="spinner" /> : <Icon name="play" size={20} />}{c.busy === 'start' ? 'Starting…' : 'Start catching'}</button>
        {(c.problem || c.service?.problem) && <div className="problem gap">{c.problem?.message ?? c.service!.problem}<button className="soft" onClick={c.look}>Look again</button></div>}
        <p className="under">It stops by itself after 8 hours, and keeps nothing on the card but its address.</p></div></>
  )
}

function Live({ c }: { c: Catcher }) {
  const now = c.now!
  const time = useClock(10_000)
  const [open, setOpen] = useState<Brief | null>(null)
  const address = addressesOf(c)[0] ?? ''
  const at = address.lastIndexOf('/') + 1
  const more = async (e: MouseEvent) => {
    const n = await pi.menu([{ label: 'Give it a web address…', icon: 'plus' }, { label: 'Make a new secret part…', icon: 'refresh' }, { label: 'Clear the list', icon: 'trash', disabled: !now.all.length }, null, { label: 'Stop catching', bad: true }], { x: e.clientX, y: e.clientY, title: 'Webhook Catcher' })
    if (n === 0) void pi.service.address()
    if (n === 1) void c.renew()
    if (n === 2) void c.clear()
    if (n === 4) void c.stop()
  }
  const answer = async (e: MouseEvent) => {
    const n = await pi.menu(ANSWERS.map((s) => ({ label: `${s} ${wordOf(s)}`, on: s === now.status })), { x: e.clientX, y: e.clientY, title: 'What each request gets as its answer' })
    if (n !== null) void c.answerWith(ANSWERS[n]!)
  }
  return (
    <><header className="bar"><div className="bar-title"><h1>Catching</h1><small>{left(now.until, time)} left</small></div><button className="icon-button" aria-label="More" onClick={more}><Icon name="dots" size={24} /></button></header>
      <div className="scroll">
        {c.problem && <div className="problem">{c.problem.message}<button className="soft" onClick={c.look}>Try again</button></div>}
        <div className="banner card"><small>Your address</small><code>{address.slice(0, at)}<b>{address.slice(at)}</b></code><div><CopyButton text={address} name="glass" /><button className="glass" onClick={answer}>Answers {now.status}<i className="turn"><Icon name="chevron" size={14} /></i></button></div></div>
        {now.all.length ? <ul className="requests">{now.all.map((r) => (
          <li key={r.id}><button className={c.fresh.has(r.id) ? 'fresh' : ''} onClick={() => { pi.buzz(); setOpen(r) }}><Method method={r.method} /><span><b>{r.path}</b><small>{kindOf(r)}{r.bytes > 0 && `, ${bytes(r.bytes)}`}</small></span><small>{ago(r.at, time)}</small></button></li>
        ))}</ul> : <div className="nothing"><Rings size={150} /><h2>Waiting for the first request</h2><p>Hand out your address. What comes shows here at once.</p></div>}
        {now.refused > 0 && <p className="under">{now.refused} more came too fast and were turned away.</p>}
      </div>
      {open && <Sheet brief={open} close={() => setOpen(null)} />}</>
  )
}

function Sheet({ brief, close }: { brief: Brief; close: () => void }) {
  useEffect(() => pi.onBack(close), [])
  const { whole, problem } = useWhole(brief)
  const from = useRef(0)
  const [down, setDown] = useState(0)
  return <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) close() }}><section className={`sheet${down ? ' held' : ''}`} style={{ '--down': `${down}px` }}>
    <div className="grip" onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (from.current) setDown(Math.max(0, e.clientY - from.current)) }} onPointerUp={() => { from.current = 0; if (down > 90) close(); else setDown(0) }}><i /></div>
    <div className="sheet-form">{whole ? <><Head whole={whole} /><Again whole={whole} /><Body whole={whole} /><Headers whole={whole} /></> : problem ? <div className="problem">{problem}</div> : <p className="wait"><i className="spinner" />Reading it…</p>}<button className="soft wide" onClick={close}>Close</button></div></section></div>
}

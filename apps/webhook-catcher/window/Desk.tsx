import { useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, CopyButton, Icon } from 'kit/parts'
import { addressesOf, ago, ANSWERS, kindOf, left, useCatcher, useClock, useWhole, wordOf, type Brief, type Catcher } from './data'
import { Again, Body, Head, Headers, Method, Rings } from './Parts'

export function Desk() {
  const c = useCatcher()
  if (!c.now) return <Rest c={c} />
  return <Live c={c} />
}

const STEPS = [['Start', 'You get an address that nobody can guess'], ['Hand it out', 'Put it into GitHub, a shop, or a board of your own'], ['Watch', 'Each request shows here at once, and you can send it again']] as const
function Rest({ c }: { c: Catcher }) {
  const waits = !c.service && !c.problem
  return (
    <div className="rest">
      <Rings size={190} live={c.busy === 'start'} />
      <h1>See what others send you</h1>
      <p>GitHub, a shop or a door bell can send a message when something happens. Catch it here and look at all of it.</p>
      <button className="main large" disabled={waits || !!c.busy || c.service?.running} onClick={c.start}>{waits || c.busy || c.service?.running ? <i className="spinner" /> : <Icon name="play" />}{c.busy === 'start' || c.service?.running ? 'Starting…' : 'Start catching'}</button>
      {(c.problem || c.service?.problem) && <p className="strip bad"><Icon name="warning" size={16} />{c.problem?.message ?? c.service!.problem}<button className="ghost" onClick={c.look}>Look again</button></p>}
      <ol>{STEPS.map(([title, text], i) => <li key={title} style={{ '--i': i }}><em>{i + 1}</em><b>{title}</b><small>{text}</small></li>)}</ol>
      <footer><Icon name="shield" size={14} />It stops by itself after 8 hours, and keeps nothing on the card but its address</footer>
    </div>
  )
}

function Live({ c }: { c: Catcher }) {
  const now = c.now!
  const time = useClock(5000)
  const [chosen, setChosen] = useState<number | null>(null)
  // The newest one shows until somebody picks another.
  const brief = now.all.find((r) => r.id === chosen) ?? now.all[0] ?? null
  const all = addressesOf(c)
  const [which, setWhich] = useState(0)
  const address = all[which] ?? all[0] ?? ''
  const at = address.lastIndexOf('/') + 1
  const more = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu([...all.map((a, i) => ({ label: a.slice(0, a.lastIndexOf('/')), on: i === which })), null, { label: 'Give it a web address…', icon: 'plus' as const }, { label: 'Make a new secret part…', icon: 'refresh' as const }], { x: box.left, y: box.bottom + 6 })
    if (n === null) return
    if (n < all.length) setWhich(n)
    else if (n === all.length + 1) void pi.service.address()
    else void c.renew()
  }
  const answer = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(ANSWERS.map((s) => ({ label: `${s} ${wordOf(s)}`, on: s === now.status })), { x: box.left, y: box.bottom + 6 })
    if (n !== null) void c.answerWith(ANSWERS[n]!)
  }
  const move = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step || !brief) return
    e.preventDefault()
    const next = now.all[now.all.indexOf(brief) + step]
    if (next) { setChosen(next.id); document.getElementById(`r${next.id}`)?.focus() }
  }
  return (
    <div className="live">
      <header className="top">
        <div className="top-row"><span className="pulse"><i /></span><h1>Catching</h1><span className="glass"><Icon name="clock" size={14} />{left(now.until, time)} left</span><span className="space" />
          <button className="glass" onClick={answer} title="What each request gets as its answer">Answers <b>{now.status} {wordOf(now.status)}</b><i className="turn"><Icon name="chevron" size={13} /></i></button>
          <button className="glass stop" disabled={!!c.busy} onClick={c.stop}>{c.busy === 'stop' ? <i className="spinner" /> : <Icon name="stop" size={14} />}Stop</button></div>
        <div className="address"><button className="address-more" aria-label="Other addresses" onClick={more}><Icon name="link" size={17} /><i className="turn"><Icon name="chevron" size={12} /></i></button><code title={address}>{address.slice(0, at)}<b>{address.slice(at)}</b></code><CopyButton text={address} label="Copy address" name="address-copy" /></div>
      </header>
      {c.problem && <p className="strip bad"><Icon name="warning" size={16} />{c.problem.message}<button className="ghost" onClick={c.look}>Try again</button></p>}
      {now.all.length === 0 ? <Waiting address={address} /> : (
        <div className="two">
          <nav>
            <header><h3>Requests<span>{now.all.length}</span></h3><button className="quiet" onClick={() => { setChosen(null); void c.clear() }}><Icon name="trash" size={14} />Clear</button></header>
            <ul role="listbox" aria-label="Requests" onKeyDown={move}>{now.all.map((r) => <Row key={r.id} r={r} on={r === brief} fresh={c.fresh.has(r.id)} time={time} choose={() => setChosen(r.id)} />)}</ul>
            {now.refused > 0 && <p className="note"><Icon name="warning" size={14} />{now.refused} more came too fast and were turned away</p>}
          </nav>
          {brief && <One key={brief.id} brief={brief} />}
        </div>
      )}
    </div>
  )
}

const Row = ({ r, on, fresh, time, choose }: { r: Brief; on: boolean; fresh: boolean; time: number; choose: () => void }) => (
  <li><button id={`r${r.id}`} role="option" aria-selected={on} tabIndex={on ? 0 : -1} className={fresh ? 'fresh' : ''} onClick={choose}><Method method={r.method} /><span><b>{r.path}</b><small>{kindOf(r)}{r.bytes > 0 && `, ${bytes(r.bytes)}`}</small></span><small className="when">{ago(r.at, time)}</small></button></li>
)

function One({ brief }: { brief: Brief }) {
  const { whole, problem } = useWhole(brief)
  if (problem) return <article className="center"><p className="strip bad"><Icon name="warning" size={16} />{problem}</p></article>
  if (!whole) return <article className="center"><i className="spinner" /></article>
  return <article><Head whole={whole} /><Again whole={whole} /><Body whole={whole} /><Headers whole={whole} /></article>
}

function Waiting({ address }: { address: string }) {
  const line = `curl -d '{"hello":"${pi.device.name || 'device'}"}' -H 'Content-Type: application/json' ${address}/test`
  return (
    <div className="waiting"><Rings size={170} live /><h2>Waiting for the first request</h2><p>Hand out the address above. Or try it from a terminal:</p>
      <div className="try-line"><code>{line}</code><CopyButton text={line} /></div></div>
  )
}

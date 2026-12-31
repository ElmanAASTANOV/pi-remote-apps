import { useState } from 'preact/hooks'
import { pi } from 'kit'
import { CopyButton, Icon } from 'kit/parts'
import { addressesOf, ago, ANSWERS, left, sizeOf, useCatcher, useClock, useWhole, wordOf, type Brief, type Catcher } from './data'
import { Again, Body, Head, Headers, Method, Rings } from './Parts'
import { rich, say } from './texts'

export function Desk() {
  const c = useCatcher()
  if (!c.now) return <Rest c={c} />
  return <Live c={c} />
}

const STEPS = [[say('step.start'), say('step.startText')], [say('step.hand'), say('step.handText')], [say('step.watch'), say('step.watchText')]] as const
function Rest({ c }: { c: Catcher }) {
  const waits = !c.service && !c.problem
  return (
    <div className="rest">
      <Rings size={190} live={c.busy === 'start'} />
      <h1>{say('rest.title')}</h1>
      <p>{say('rest.why')} {say('rest.catchAll')}</p>
      <button className="main large" disabled={waits || !!c.busy || c.service?.running} onClick={c.start}>{waits || c.busy || c.service?.running ? <i className="spinner" /> : <Icon name="play" />}{say(c.busy === 'start' || c.service?.running ? 'rest.starting' : 'rest.start')}</button>
      {(c.problem || c.service?.problem) && <p className="strip bad"><Icon name="warning" size={16} />{c.problem?.message ?? c.service!.problem}<button className="ghost" onClick={c.look}>{say('lookAgain')}</button></p>}
      <ol>{STEPS.map(([title, text], i) => <li key={title} style={{ '--i': i }}><em>{i + 1}</em><b>{title}</b><small>{text}</small></li>)}</ol>
      <footer><Icon name="shield" size={14} />{say('rest.stops')}</footer>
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
    const n = await pi.menu([...all.map((a, i) => ({ label: a.slice(0, a.lastIndexOf('/')), on: i === which })), null, { label: say('address.web'), icon: 'plus' as const }, { label: say('address.renew'), icon: 'refresh' as const }], { x: box.left, y: box.bottom + 6 })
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
        <div className="top-row"><span className="pulse"><i /></span><h1>{say('catching')}</h1><span className="glass"><Icon name="clock" size={14} />{left(now.until, time)}</span><span className="space" />
          <button className="glass" onClick={answer} title={say('answers.hint')}>{rich('answers', { what: <b>{now.status} {wordOf(now.status)}</b> })}<i className="turn"><Icon name="chevron" size={13} /></i></button>
          <button className="glass stop" disabled={!!c.busy} onClick={c.stop}>{c.busy === 'stop' ? <i className="spinner" /> : <Icon name="stop" size={14} />}{say('stop')}</button></div>
        <div className="address"><button className="address-more" aria-label={say('address.others')} onClick={more}><Icon name="link" size={17} /><i className="turn"><Icon name="chevron" size={12} /></i></button><code title={address}>{address.slice(0, at)}<b>{address.slice(at)}</b></code><CopyButton text={address} label={say('address.copy')} name="address-copy" /></div>
      </header>
      {c.problem && <p className="strip bad"><Icon name="warning" size={16} />{c.problem.message}<button className="ghost" onClick={c.look}>{say('tryAgain')}</button></p>}
      {now.all.length === 0 ? <Waiting address={address} /> : (
        <div className="two">
          <nav>
            <header><h3>{say('requests')}<span>{now.all.length}</span></h3><button className="quiet" onClick={() => { setChosen(null); void c.clear() }}><Icon name="trash" size={14} />{say('clear')}</button></header>
            <ul role="listbox" aria-label={say('requests')} onKeyDown={move}>{now.all.map((r) => <Row key={r.id} r={r} on={r === brief} fresh={c.fresh.has(r.id)} time={time} choose={() => setChosen(r.id)} />)}</ul>
            {now.refused > 0 && <p className="note"><Icon name="warning" size={14} />{say('refused', { n: now.refused })}</p>}
          </nav>
          {brief && <One key={brief.id} brief={brief} />}
        </div>
      )}
    </div>
  )
}

const Row = ({ r, on, fresh, time, choose }: { r: Brief; on: boolean; fresh: boolean; time: number; choose: () => void }) => (
  <li><button id={`r${r.id}`} role="option" aria-selected={on} tabIndex={on ? 0 : -1} className={fresh ? 'fresh' : ''} onClick={choose}><Method method={r.method} /><span><b>{r.path}</b><small>{sizeOf(r)}</small></span><small className="when">{ago(r.at, time)}</small></button></li>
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
    <div className="waiting"><Rings size={170} live /><h2>{say('wait.title')}</h2><p>{say('wait.desk')}</p>
      <div className="try-line"><code>{line}</code><CopyButton text={line} /></div></div>
  )
}

import { useState } from 'preact/hooks'
import { pi } from 'kit'
import { Icon } from 'kit/parts'
import { useClock, useUptime, type Uptime } from './data'
import { headline, inOrder, isHeard, long, percent, toneOf, type Watched } from './facts'
import { Beats, CheckForm, Chip, Clock, Dialog, Extra, Heart, Reach, Sign, Whole } from './Parts'

export function Desk() {
  const u = useUptime()
  return u.now ? <Live u={u} /> : <Rest u={u} />
}

const STEPS = [['Start', 'A small program on the Pi asks, day and night'], ['Add your services', 'A website, a port, or a device that should be there'], ['Hear of it', 'You get a message when one stops to answer']] as const
function Rest({ u }: { u: Uptime }) {
  const waits = (!u.service && !u.problem) || !!u.busy || !!u.service?.running
  return (
    <div className="rest">
      <Heart size={180} live={u.busy === 'start'} />
      <h1>Know when something stops</h1>
      <p>Your website, your photos, the printer or the router: Uptime asks them again and again if they are still there.</p>
      <button className="main large" disabled={waits} onClick={u.start}>{waits ? <i className="spinner" /> : <Icon name="play" />}{u.busy === 'start' || u.service?.running ? 'Starting…' : 'Start watching'}</button>
      {(u.problem || u.service?.problem) && <p className="strip bad"><Icon name="warning" size={16} />{u.problem?.message ?? u.service!.problem}<button className="ghost" onClick={u.look}>Look again</button></p>}
      <ol>{STEPS.map(([title, text], i) => <li key={title} style={{ '--i': i }}><em>{i + 1}</em><b>{title}</b><small>{text}</small></li>)}</ol>
      <footer><Icon name="clock" size={14} />It goes on when you close this window, until you stop it</footer>
    </div>
  )
}

function Live({ u }: { u: Uptime }) {
  const now = u.now!
  const time = useClock(now.ahead)
  const [chosen, setChosen] = useState<number | null>(null)
  const [form, setForm] = useState<'new' | 'reach' | Watched | null>(null)
  const all = inOrder(now.all)
  const w = all.find((x) => x.id === chosen) ?? all[0] ?? null
  const { tone, text } = headline(now.all, now.offline, now.clock || u.apart !== 0)
  const last = Math.max(0, ...now.all.map((x) => x.beats.at(-1)?.[0] ?? 0))
  const move = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step || !w) return
    e.preventDefault()
    const next = all[all.indexOf(w) + step]
    if (next) { setChosen(next.id); document.getElementById(`w${next.id}`)?.focus() }
  }
  const more = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu([{ label: 'Ask all now', icon: 'refresh', disabled: !all.length }, { label: 'Status page…', icon: 'people' }, null, { label: 'Stop watching…', bad: true }], { x: box.right - 180, y: box.bottom + 6 })
    if (n === 0) void u.hurry()
    if (n === 1) setForm('reach')
    if (n === 3) void u.stop()
  }
  return (
    <div className="live">
      <header className={`top ${all.length ? tone : 'good'}`}>
        <span className="top-sign"><Heart size={46} live={!!all.length && tone === 'good'} /></span>
        <div><h1>{all.length ? text : 'Ready to watch'}</h1><small>{now.offline ? 'Others are asked again once it is back' : last ? `Asked ${time - last < 10_000 ? 'just now' : `${long(time - last)} ago`}` : 'Add the first one'}</small></div>
        <span className="space" />
        <button className="glass" onClick={() => setForm('reach')}><Extra name="bell" />{isHeard(now.all, now.tell) ? 'Messages on' : 'Get messages'}</button>
        <button className="glass white" onClick={() => setForm('new')}><Icon name="plus" size={16} />Add</button>
        <button className="glass" aria-label="More" disabled={!!u.busy} onClick={more}>{u.busy ? <i className="spinner" /> : <Icon name="dots" size={16} />}</button>
      </header>
      {u.problem && <p className="strip bad"><Icon name="warning" size={16} />{u.problem.message}<button className="ghost" onClick={u.look}>Try again</button></p>}
      <Clock u={u} />
      {!w ? <Empty add={() => setForm('new')} /> : (
        <div className="two">
          <nav><ul role="listbox" aria-label="Services" onKeyDown={move}>{all.map((x) => (
            <li key={x.id}><button id={`w${x.id}`} role="option" aria-selected={x === w} tabIndex={x === w ? 0 : -1} onClick={() => setChosen(x.id)}><Sign tone={toneOf(x)} size={22} /><span><b>{x.name}</b><Beats w={x} most={24} /></span><small>{x.paused ? 'Paused' : percent(x.day)}</small></button></li>
          ))}</ul></nav>
          <article key={w.id}>
            <div className="about"><div><h2>{w.name}</h2><p><Chip w={w} /><code>{w.target}</code></p></div>
              <span className="tools"><button className="quiet" onClick={() => u.hurry(w.id)} disabled={w.paused}><Icon name="refresh" size={15} />Ask now</button><button className="quiet" onClick={() => u.pause(w)}>{w.paused ? <Icon name="play" size={15} /> : <Extra name="pause" size={15} />}{w.paused ? 'Go on' : 'Pause'}</button><button className="quiet" onClick={() => setForm(w)}><Extra name="pen" size={15} />Change</button><button className="quiet" aria-label="Remove" title="Remove" onClick={() => u.remove(w)}><Icon name="trash" size={15} /></button></span></div>
            <Whole w={w} now={time} />
          </article>
        </div>
      )}
      {form && <Dialog close={() => setForm(null)}>{form === 'reach' ? <Reach u={u} now={now} close={() => setForm(null)} /> : <CheckForm now={now} old={form === 'new' ? null : form} close={() => setForm(null)} done={(id) => { setChosen(id); setForm(null) }} />}</Dialog>}
    </div>
  )
}

const Empty = ({ add }: { add: () => void }) => (
  <div className="empty"><Heart size={150} live /><h2>What should always be there?</h2><p>Add a website, a port such as nas.local:445, or a device by its address.</p><button className="main large" onClick={add}><Icon name="plus" />Add a service</button></div>
)

import { useEffect, useState } from 'preact/hooks'
import { Icon } from 'kit/parts'
import { pi } from 'kit'
import { ago, appOf, span, toneOf, useKarvan, type Karvan } from './data'
import { Address, AnswerView, chooseMethod, Editor, Method, moreOf, partsOf, Route, saveTo, Start, Tabs, TargetButton, Targets, type Part } from './Parts'
import { titleOf, type Req } from './request'
import { Scene } from './Scene'

export function Phone() {
  const k = useKarvan()
  const [open, setOpen] = useState(false)
  return open ? <One k={k} close={() => setOpen(false)} /> : <Home k={k} show={(r) => { pi.buzz(); if (r) k.open(r); else k.start(); setOpen(true) }} />
}
const Line = ({ r, note, end, run }: { r: Req; note: string; end?: preact.ComponentChildren; run: () => void }) => <li><button className="item" onClick={run}><Method method={r.method} /><span><b>{titleOf(r)}</b><small>{note}</small></span>{end ?? <Icon name="chevron" size={18} />}</button></li>
function Home({ k, show }: { k: Karvan; show: (r: Req | null) => void }) {
  const [find, setFind] = useState('')
  const needle = find.trim().toLowerCase()
  const where = (r: Req) => (r.to ? `${appOf(r)?.title ?? `Port ${r.to.port}`} ${r.url.split('?')[0]}` : r.url.replace(/^https?:\/\//, ''))
  const groups = k.collections.map((c) => ({ c, all: c.requests.filter((r) => `${titleOf(r)} ${where(r)} ${c.name}`.toLowerCase().includes(needle)) })).filter((g) => g.all.length)
  return (
    <div className="phone-page">
      <header className="hero"><Scene trip={null} /><div className="bar"><div className="bar-title"><h1>Karvan</h1><small>Requests from {pi.device.name}</small></div></div></header>
      <div className="scroll home">
        <label className="find"><Icon name="search" size={20} /><input value={find} placeholder="Find a request" aria-label="Find a request" onInput={(e) => setFind(e.currentTarget.value)} /></label>
        {!needle && k.recent.length > 0 && <section><h2>Recent</h2><ul className="card">{k.recent.slice(0, 3).map((r) => <Line key={r.id} r={r.request} note={`${r.status === null ? 'did not arrive' : span(r.ms)}, ${ago(r.at)}`} end={<em className={r.status === null ? 'bad' : toneOf(r.status)}>{r.status ?? '–'}</em>} run={() => show(r.request)} />)}</ul></section>}
        {groups.map(({ c, all }) => <section key={c.id}><h2>{c.name}</h2><ul className="card">{all.map((r) => <Line key={r.id} r={r} note={where(r)} run={() => show(r)} />)}</ul></section>)}
        {!groups.length && <p className="none">Nothing here is called “{find}”</p>}
      </div>
      <button className="fab" onClick={() => show(null)}><Icon name="plus" size={24} />New</button>
    </div>
  )
}
function One({ k, close }: { k: Karvan; close: () => void }) {
  const [side, setSide] = useState<'request' | 'answer'>('request')
  const [part, setPart] = useState<Part>('query')
  const [picks, setPicks] = useState(false)
  useEffect(() => pi.onBack(close), [])
  useEffect(() => { if (picks) return pi.onBack(() => setPicks(false)) }, [picks])
  const go = () => { setSide('answer'); void k.go() }
  return (
    <div className="phone-page">
      <header className="hero one"><Scene trip={k.trip} /><button className="icon-button corner" aria-label="Back" onClick={close}><Icon name="back" size={24} /></button>
        <div className="bar"><div className="bar-title"><h1>{titleOf(k.now)}</h1><small>{k.home?.name ?? 'Not saved yet'}</small></div>{k.changed && <button className="text-button" onClick={(e) => void saveTo(k, e)}>Save</button>}<button className="icon-button" aria-label="More" onClick={(e) => void moreOf(k, e)}><Icon name="dots" size={24} /></button></div></header>
      <div className="switch"><Tabs label="Request or answer" now={side} choose={setSide} all={[{ id: 'request', name: 'Request' }, { id: 'answer', name: 'Answer', note: k.trip?.is === 'here' && k.trip.answer.status }]} /></div>
      {side === 'answer' ? <div className="scroll answer" aria-live="polite"><AnswerView k={k} /></div> : (
        <div className="scroll">
          <div className="address"><div><button type="button" className={`verb m-${k.now.method}`} aria-label={`Method: ${k.now.method}`} onClick={(e) => void chooseMethod(k, e)}>{k.now.method}<i className="turn"><Icon name="chevron" size={14} /></i></button><TargetButton r={k.now} open={picks} flip={() => setPicks(true)} /></div><Address k={k} /></div>
          <Route k={k} />
          {!k.now.url && !k.now.to ? <Start k={k} /> : <><div className="part-tabs"><Tabs label="Parts of the request" now={part} choose={setPart} all={partsOf(k)} /></div>
          <Editor k={k} part={part} /></>}
        </div>
      )}
      <div className="thumb"><button className="main send wide" disabled={k.trip?.is === 'going' || (!k.now.url && !k.now.to)} onClick={go}>{k.trip?.is === 'going' ? <i className="spinner" /> : <Icon name="send" size={20} />}{k.trip?.is === 'here' ? 'Send again' : 'Send'}</button></div>
      {picks && <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) setPicks(false) }}><section className="sheet"><div className="grip"><i /></div><Targets k={k} close={() => setPicks(false)} /></section></div>}
    </div>
  )
}

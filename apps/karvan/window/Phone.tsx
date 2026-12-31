import { useEffect, useState } from 'preact/hooks'
import { Icon } from 'kit/parts'
import { pi } from 'kit'
import { ago, appOf, span, toneOf, useKarvan, type Karvan } from './data'
import { Address, AnswerView, chooseMethod, Editor, Method, moreOf, moreOfAll, partsOf, Rename, Route, saveTo, Tabs, TargetButton, Targets, Trouble, type Part } from './Parts'
import { Journey } from './Journey'
import { titleOf, type Req } from './request'
import { say } from './texts'

export function Phone() {
  const k = useKarvan()
  const [open, setOpen] = useState(false)
  return open ? <One k={k} close={() => setOpen(false)} /> : <Home k={k} show={(r) => { pi.buzz(); if (r) k.open(r); else k.start(); setOpen(true) }} />
}
const Line = ({ r, note, end, run }: { r: Req; note: string; end?: preact.ComponentChildren; run: () => void }) => <li><button className="item" onClick={run}><Method method={r.method} /><span><b>{titleOf(r)}</b><small>{note}</small></span>{end ?? <Icon name="chevron" size={18} />}</button></li>
function Home({ k, show }: { k: Karvan; show: (r: Req | null) => void }) {
  const [find, setFind] = useState('')
  const [naming, setNaming] = useState<string | null>(null)
  const needle = find.trim().toLowerCase()
  const where = (r: Req) => (r.to ? `${appOf(r)?.title ?? say('portNumber', { port: r.to.port })} ${r.url.split('?')[0]}` : r.url.replace(/^https?:\/\//, ''))
  const groups = k.collections.map((c) => ({ c, all: c.requests.filter((r) => `${titleOf(r)} ${where(r)} ${c.name}`.toLowerCase().includes(needle)) })).filter((g) => g.all.length || !needle)
  return (
    <div className="phone-page">
      <header className="hero glow"><div className="bar"><div className="bar-title"><h1>Karvan</h1><small>{say('from', { device: pi.device.name })}</small></div></div></header>
      <div className="scroll home">
        <label className="find"><Icon name="search" size={20} /><input value={find} placeholder={say('find.request')} aria-label={say('find.request')} onInput={(e) => setFind(e.currentTarget.value)} /></label>
        <Trouble k={k} />
        {!needle && k.ready && k.recent.length > 0 && <section><h2>{say('recent')}</h2><ul className="card">{k.recent.slice(0, 3).map((r) => <Line key={r.id} r={r.request} note={r.status === null ? say('recent.lost', { ago: ago(r.at) }) : say('recent.took', { span: span(r.ms), ago: ago(r.at) })} end={<em className={r.status === null ? 'bad' : toneOf(r.status)}>{r.status ?? '–'}</em>} run={() => show(r.request)} />)}</ul></section>}
        {groups.map(({ c, all }) => <section key={c.id}><header className="line">{naming === c.id ? <Rename k={k} c={c} done={() => setNaming(null)} /> : <h2>{c.name}</h2>}<button className="icon-button plain" aria-label={say('moreFor', { name: c.name })} onClick={(e) => void moreOfAll(k, e, c, () => setNaming(c.id))}><Icon name="dots" size={22} /></button></header><ul className="card">{all.map((r) => <Line key={r.id} r={r} note={where(r)} run={() => show(r)} />)}{!all.length && <li className="none">{say('noneYet')}</li>}</ul></section>)}
        {needle && !groups.length && <p className="none">{say('find.none', { find })}</p>}
        {!k.ready && !k.trouble && <p className="none">{say('reading')}</p>}
        {k.ready && !k.locked && !needle && !groups.length && <div className="calm"><i className="round go"><Icon name="send" size={26} /></i><h2>{say('first.title')}</h2><p>{say('first.text')}</p></div>}
        {k.ready && !k.locked && !needle && groups.length > 0 && <button className="quiet add" onClick={() => setNaming(k.add(say('newCollection')))}><Icon name="plus" size={18} />{say('newCollection')}</button>}
      </div>
      <button className="fab" onClick={() => show(null)}><Icon name="plus" size={24} />{say('new')}</button>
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
      <header className={`hero one glow${k.trip?.is === 'going' ? ' going' : ''}`}><button className="icon-button corner" aria-label={say('back')} onClick={close}><Icon name="back" size={24} /></button>
        <div className="bar"><div className="bar-title"><h1>{titleOf(k.now)}</h1><small>{k.home?.name ?? say('notSavedYet')}</small></div>{k.changed && <button className="text-button" onClick={(e) => void saveTo(k, e)}>{say('save')}</button>}<button className="icon-button" aria-label={say('more')} onClick={(e) => void moreOf(k, e)}><Icon name="dots" size={24} /></button></div><Journey k={k} /></header>
      <div className="switch"><Tabs label={say('requestOrAnswer')} now={side} choose={setSide} all={[{ id: 'request', name: say('request') }, { id: 'answer', name: say('answer'), note: k.trip?.is === 'here' && k.trip.answer.status }]} /></div>
      {side === 'answer' ? <div className="scroll answer" aria-live="polite"><AnswerView k={k} /></div> : (
        <div className="scroll">
          <div className="address"><i className="halo" /><div><button type="button" className={`verb m-${k.now.method}`} aria-label={say('methodIs', { method: k.now.method })} onClick={(e) => void chooseMethod(k, e)}>{k.now.method}<i className="turn"><Icon name="chevron" size={14} /></i></button><TargetButton r={k.now} open={picks} flip={() => setPicks(true)} /></div><Address k={k} /></div>
          <Route k={k} />
          <div className="part-tabs"><Tabs label={say('partsOfRequest')} now={part} choose={setPart} all={partsOf(k)} /></div>
          <Editor k={k} part={part} />
        </div>
      )}
      <div className="thumb"><button className="main send wide" disabled={k.trip?.is === 'going' || (!k.now.url && !k.now.to)} onClick={go}>{k.trip?.is === 'going' ? <i className="spinner" /> : <Icon name="send" size={20} />}{say(k.trip?.is === 'here' ? 'sendAgain' : 'send')}</button></div>
      {picks && <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) setPicks(false) }}><section className="sheet"><div className="grip"><i /></div><Targets k={k} close={() => setPicks(false)} /></section></div>}
    </div>
  )
}

import { useEffect, useState } from 'preact/hooks'
import { pi } from 'kit'
import { Icon } from 'kit/parts'
import { ago, span, toneOf, useKarvan, type Karvan } from './data'
import { Address, AnswerView, chooseMethod, Editor, IconButton, Method, moreOf, partsOf, saveTo, Tabs, TargetButton, Targets, type Part } from './Parts'
import { Journey } from './Journey'
import { titleOf, type Collection, type Req } from './request'

export function Desk() {
  const k = useKarvan()
  const [part, setPart] = useState<Part>('query')
  const [picks, setPicks] = useState(false)
  useEffect(() => { document.querySelector<HTMLElement>('#address')?.focus() }, [])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key === 'Enter') { e.preventDefault(); void k.go() }
      if (e.key.toLowerCase() === 's' && k.home) { e.preventDefault(); k.save() }
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  })
  return (
    <div className="desk-page">
      <Side k={k} />
      <main>
        <header className={`top glow${k.trip?.is === 'going' ? ' going' : ''}`}>
          <div className="top-row">
            <div className="name"><small>{k.home?.name ?? 'Not saved yet'}</small><input value={k.now.name} placeholder={titleOf(k.now)} aria-label="Name of the request" spellcheck={false} onInput={(e) => k.change({ name: e.currentTarget.value })} /></div>
            <span className="space" />
            {k.changed && <button className="glass" onClick={(e) => void saveTo(k, e)}><Icon name="save" size={15} />Save</button>}
            <IconButton name="dots" label="More" run={(e) => void moreOf(k, e)} />
          </div>
          <form className="address" onSubmit={(e) => { e.preventDefault(); void k.go() }}>
            <i className="halo" />
            <button type="button" className={`verb m-${k.now.method}`} aria-label={`Method: ${k.now.method}`} onClick={(e) => void chooseMethod(k, e)}>{k.now.method}<i className="turn"><Icon name="chevron" size={12} /></i></button>
            <TargetButton r={k.now} open={picks} flip={() => setPicks(!picks)} />
            <Address k={k} />
            <button className="main send" disabled={k.trip?.is === 'going' || (!k.now.url && !k.now.to)}>{k.trip?.is === 'going' ? <i className="spinner" /> : <Icon name="send" size={16} />}Send</button>
            {picks && <Targets k={k} close={() => setPicks(false)} />}
          </form>
          <Journey k={k} />
        </header>
        <div className="panes">
          <section className="pane"><Tabs label="Request" now={part} choose={setPart} all={partsOf(k)} /><div className="pane-body" key={part}><Editor k={k} part={part} /></div></section>
          <section className="pane answer" aria-live="polite"><AnswerView k={k} /></section>
        </div>
      </main>
    </div>
  )
}

function Side({ k }: { k: Karvan }) {
  const [find, setFind] = useState('')
  const needle = find.trim().toLowerCase()
  const fits = (r: Req) => `${titleOf(r)} ${r.url} ${r.method}`.toLowerCase().includes(needle)
  const all = k.collections.map((c) => ({ c, requests: needle && !c.name.toLowerCase().includes(needle) ? c.requests.filter(fits) : c.requests })).filter(({ requests }) => !needle || requests.length)
  return (
    <nav>
      <div className="side-top"><label className="find"><Icon name="search" size={15} /><input value={find} placeholder="Find a request" aria-label="Find a request" spellcheck={false} onInput={(e) => setFind(e.currentTarget.value)} /></label><button className="new" aria-label="New request" title="New request" onClick={() => { k.start(); setTimeout(() => document.querySelector<HTMLElement>('#address')?.focus()) }}><Icon name="plus" size={18} /></button></div>
      <div className="side-list">
        {all.map(({ c, requests }) => <Group key={c.id} k={k} c={c} requests={requests} />)}
        {!all.length && <p className="none">Nothing here is called “{find}”</p>}
        {!needle && <button className="quiet add" onClick={() => k.add('New collection')}><Icon name="plus" size={14} />New collection</button>}
        {!needle && k.recent.length > 0 && <section className="group recent"><header><h3><Icon name="clock" size={14} />Recent</h3></header><ul>{k.recent.slice(0, 8).map((r) => <li key={r.id}><button className="item" onClick={() => k.open(r.request)}><Method method={r.request.method} /><span><b>{titleOf(r.request)}</b><small>{r.status === null ? 'did not arrive' : span(r.ms)}, {ago(r.at)}</small></span><em className={r.status === null ? 'bad' : toneOf(r.status)}>{r.status ?? '–'}</em></button></li>)}</ul></section>}
      </div>
    </nav>
  )
}
function Group({ k, c, requests }: { k: Karvan; c: Collection; requests: Req[] }) {
  const [open, setOpen] = useState(true)
  const [naming, setNaming] = useState(c.name === 'New collection')
  const more = async (e: MouseEvent) => {
    const n = await pi.menu([{ label: 'New request here', icon: 'plus' }, { label: 'Rename', icon: 'edit' }, null, { label: 'Delete', icon: 'trash', bad: true }], { x: e.clientX, y: e.clientY, title: c.name })
    if (n === 0) k.start()
    if (n === 1) setNaming(true)
    if (n === 3) k.dropAll(c.id)
  }
  return (
    <section className="group">
      <header onContextMenu={(e) => void more(e)}>
        {naming ? <input className="rename" value={c.name} aria-label="Name of the collection" ref={(el) => { if (el && document.activeElement !== el) { el.focus(); el.select() } }} onInput={(e) => k.rename(c.id, e.currentTarget.value)} onBlur={() => setNaming(false)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setNaming(false) }} />
          : <button className="fold" aria-expanded={open} onClick={() => setOpen(!open)}><i><Icon name="chevron" size={12} /></i><h3>{c.name}</h3><small>{c.requests.length}</small></button>}
        <button className="more" aria-label={`More for ${c.name}`} onClick={(e) => void more(e)}><Icon name="dots" size={16} /></button>
      </header>
      {open && <ul>{requests.map((r) => { const now = k.drafts[r.id] ?? r; return <li key={r.id}><button className="item" aria-current={r.id === k.now.id} onClick={() => k.open(r)}><Method method={now.method} /><span><b>{titleOf(now)}</b></span>{k.drafts[r.id] && <i className="changed" title="Not saved yet" />}</button></li> })}{!requests.length && <li className="none">No requests yet</li>}</ul>}
    </section>
  )
}

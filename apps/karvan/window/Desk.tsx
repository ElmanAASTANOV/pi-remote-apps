import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from 'kit/parts'
import { ago, span, toneOf, useKarvan, type Karvan } from './data'
import { Address, AnswerView, chooseMethod, Editor, IconButton, Method, moreOf, moreOfAll, partsOf, Rename, saveTo, Tabs, TargetButton, Targets, Trouble, type Part } from './Parts'
import { Journey } from './Journey'
import { titleOf, type Collection, type Req } from './request'
import { say } from './texts'

export function Desk() {
  const k = useKarvan()
  const [part, setPart] = useState<Part>('query')
  const [picks, setPicks] = useState(false)
  useEffect(() => { document.querySelector<HTMLElement>('#address')?.focus() }, [])
  // Before the next key can come, so that ⌘S right after a letter saves that letter too.
  useLayoutEffect(() => {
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
            <div className="name"><small>{k.home?.name ?? say('notSavedYet')}</small><input value={k.now.name} placeholder={titleOf(k.now)} aria-label={say('nameOfRequest')} spellcheck={false} onInput={(e) => k.change({ name: e.currentTarget.value })} /></div>
            <span className="space" />
            {k.changed && <button className="glass" onClick={(e) => void saveTo(k, e)}><Icon name="save" size={15} />{say('save')}</button>}
            <IconButton name="dots" label={say('more')} run={(e) => void moreOf(k, e)} />
          </div>
          <form className="address" onSubmit={(e) => { e.preventDefault(); void k.go() }}>
            <i className="halo" />
            <button type="button" className={`verb m-${k.now.method}`} aria-label={say('methodIs', { method: k.now.method })} onClick={(e) => void chooseMethod(k, e)}>{k.now.method}<i className="turn"><Icon name="chevron" size={12} /></i></button>
            <TargetButton r={k.now} open={picks} flip={() => setPicks(!picks)} />
            <Address k={k} />
            <button className="main send" disabled={k.trip?.is === 'going' || (!k.now.url && !k.now.to)}>{k.trip?.is === 'going' ? <i className="spinner" /> : <Icon name="send" size={16} />}{say('send')}</button>
            {picks && <Targets k={k} close={() => setPicks(false)} />}
          </form>
          <Journey k={k} />
        </header>
        <div className="panes">
          <section className="pane"><Tabs label={say('request')} now={part} choose={setPart} all={partsOf(k)} /><div className="pane-body" key={part}><Editor k={k} part={part} /></div></section>
          <section className="pane answer" aria-live="polite"><AnswerView k={k} /></section>
        </div>
      </main>
    </div>
  )
}

/** Lets a request be carried to another place in the list. It works with the pointer alone, since Pi Remote takes whatever the browser itself drags. */
function useCarry(k: Karvan) {
  const [over, setOver] = useState<{ id: string; to: string; before: string | null } | null>(null)
  const held = useRef<{ id: string; x: number; y: number; on: boolean; over: typeof over } | null>(null)
  const down = (e: PointerEvent, id: string) => {
    if (e.button || e.pointerType === 'touch') return
    held.current = { id, x: e.clientX, y: e.clientY, on: false, over: null }
    const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('keydown', key, true); held.current = null; setOver(null); document.documentElement.classList.remove('carries') }
    const move = (e: PointerEvent) => {
      const h = held.current!
      if (!h.on && Math.hypot(e.clientX - h.x, e.clientY - h.y) < 6) return
      if (!h.on) { h.on = true; document.documentElement.classList.add('carries') }
      const at = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-request], [data-collection]')
      const to = at?.closest<HTMLElement>('[data-collection]')?.dataset.collection
      if (!at || !to) h.over = null
      else if (!at.dataset.request) h.over = { id, to, before: null }
      else { const box = at.getBoundingClientRect(); h.over = { id, to, before: e.clientY < box.y + box.height / 2 ? at.dataset.request : ((at.nextElementSibling as HTMLElement | null)?.dataset.request ?? null) } }
      setOver(h.over)
    }
    const up = () => {
      const h = held.current!
      stop()
      if (!h.on) return
      // The click that ends it opens nothing.
      const swallow = (e: Event) => { e.stopPropagation(); e.preventDefault() }
      addEventListener('click', swallow, true)
      setTimeout(() => removeEventListener('click', swallow, true))
      if (h.over) k.move(id, h.over.to, h.over.before)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); stop() } }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('keydown', key, true)
  }
  return { over, down }
}
function Side({ k }: { k: Karvan }) {
  const [find, setFind] = useState('')
  const [naming, setNaming] = useState<string | null>(null)
  const carry = useCarry(k)
  const needle = find.trim().toLowerCase()
  const fits = (r: Req) => `${titleOf(r)} ${r.url} ${r.method}`.toLowerCase().includes(needle)
  const all = k.collections.map((c) => ({ c, requests: needle && !c.name.toLowerCase().includes(needle) ? c.requests.filter(fits) : c.requests })).filter(({ requests }) => !needle || requests.length)
  return (
    <nav>
      <div className="side-top"><label className="find"><Icon name="search" size={15} /><input value={find} placeholder={say('find.request')} aria-label={say('find.request')} spellcheck={false} onInput={(e) => setFind(e.currentTarget.value)} /></label><button className="new" aria-label={say('newRequest')} title={say('newRequest')} onClick={() => { k.start(); setTimeout(() => document.querySelector<HTMLElement>('#address')?.focus()) }}><Icon name="plus" size={18} /></button></div>
      <div className="side-list">
        {all.map(({ c, requests }) => <Group key={c.id} k={k} c={c} requests={requests} carry={carry} naming={naming === c.id} name={(on) => setNaming(on ? c.id : null)} />)}
        {needle && !all.length && <p className="none">{say('find.none', { find })}</p>}
        {!k.ready && !k.trouble && <p className="none">{say('reading')}</p>}
        {k.ready && !k.locked && !needle && !all.length && <p className="none first">{say('stayHere')}</p>}
        {!needle && k.ready && !k.locked && <button className="quiet add" onClick={() => setNaming(k.add(say('newCollection')))}><Icon name="plus" size={14} />{say('newCollection')}</button>}
        {!needle && k.ready && k.recent.length > 0 && <section className="group recent"><header><h3><Icon name="clock" size={14} />{say('recent')}</h3></header><ul>{k.recent.slice(0, 8).map((r) => <li key={r.id}><button className="item" onClick={() => k.open(r.request)}><Method method={r.request.method} /><span><b>{titleOf(r.request)}</b><small>{r.status === null ? say('recent.lost', { ago: ago(r.at) }) : say('recent.took', { span: span(r.ms), ago: ago(r.at) })}</small></span><em className={r.status === null ? 'bad' : toneOf(r.status)}>{r.status ?? '–'}</em></button></li>)}</ul></section>}
      </div>
      <Trouble k={k} />
    </nav>
  )
}
function Group({ k, c, requests, carry, naming, name }: { k: Karvan; c: Collection; requests: Req[]; carry: ReturnType<typeof useCarry>; naming: boolean; name: (on: boolean) => void }) {
  const [open, setOpen] = useState(true)
  const over = carry.over?.to === c.id ? carry.over : null
  const more = (e: MouseEvent) => moreOfAll(k, e, c, () => name(true))
  return (
    <section className={`group${over && !over.before ? ' drop-end' : ''}`} data-collection={c.id}>
      <header onContextMenu={(e) => void more(e)}>
        {naming ? <Rename k={k} c={c} done={() => name(false)} />
          : <button className="fold" aria-expanded={open} onClick={() => setOpen(!open)}><i><Icon name="chevron" size={12} /></i><h3>{c.name}</h3><small>{c.requests.length}</small></button>}
        <button className="more" aria-label={say('moreFor', { name: c.name })} onClick={(e) => void more(e)}><Icon name="dots" size={16} /></button>
      </header>
      {open && <ul>{requests.map((r) => { const now = k.drafts[r.id] ?? r; return <li key={r.id} data-request={r.id} className={`${over?.before === r.id ? 'drop-here' : ''}${carry.over?.id === r.id ? ' carried' : ''}`}><button className="item" aria-current={r.id === k.now.id} onPointerDown={(e) => carry.down(e, r.id)} onContextMenu={(e) => void moreOf(k, e, now)} onClick={() => k.open(r)}><Method method={now.method} /><span><b>{titleOf(now)}</b></span>{k.drafts[r.id] && <i className="changed" title={say('notSavedYet')} />}</button></li> })}{!requests.length && <li className="none">{say('noneYet')}</li>}</ul>}
    </section>
  )
}

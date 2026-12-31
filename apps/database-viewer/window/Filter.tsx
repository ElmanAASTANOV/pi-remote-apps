/** Chooses which rows of a column show: by its values, by a part of the text, or from here to there. */
import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { count, Icon } from 'kit/parts'
import { inWords, plainOf, putFilter, textOf, type Cell, type Filter, type Kind, type Order, type Plain } from './data'
import { say } from './texts'

const keyOf = (v: Plain) => JSON.stringify(v)

export function FilterPanel({ path, table, order, column, kind, done }: { path: string; table: string; order: Order; column: string; kind: Kind; done: (order: Order | null) => void }) {
  const mine = order.filters.filter((f) => f.column === column)
  const valueOf = (how: Filter['how']) => { const f = mine.find((f) => f.how === how); return f && 'value' in f ? f.value : '' }
  const [all, setAll] = useState<{ values: [Cell, number][]; more: boolean } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [picked, setPicked] = useState<Map<string, Plain>>(() => { const f = mine.find((f) => f.how === 'any'); return new Map(f && 'values' in f ? f.values.map((v) => [keyOf(v), v]) : []) })
  const [has, setHas] = useState(valueOf('has'))
  const [from, setFrom] = useState(valueOf('from'))
  const [to, setTo] = useState(valueOf('to'))
  const first = useRef<HTMLInputElement>(null)
  const measured = kind === 'number' || kind === 'time'
  useEffect(() => {
    let over = false
    if (!pi.device.phone) first.current?.focus()
    // What the other filters leave, but not this one, or nothing else could be chosen.
    pi.ask<{ values: [Cell, number][]; more: boolean }>('values', { table, column, search: order.search, filters: putFilter(order, column, []).filters }, path)
      .then((v) => { if (!over) setAll(v) }, (e) => { if (!over) setProblem(toPiError(e).message) })
    return () => { over = true }
  }, [])
  const some = (): Filter[] => [
    ...(picked.size ? [{ column, how: 'any' as const, values: [...picked.values()] }] : []),
    ...(has.trim() ? [{ column, how: 'has' as const, value: has.trim() }] : []),
    ...(from.trim() ? [{ column, how: 'from' as const, value: from.trim() }] : []),
    ...(to.trim() ? [{ column, how: 'to' as const, value: to.trim() }] : []),
  ]
  const apply = (e?: Event) => { e?.preventDefault(); done(putFilter(order, column, some())) }
  const toggle = (v: Plain) => setPicked((old) => { const next = new Map(old); if (!next.delete(keyOf(v))) next.set(keyOf(v), v); return next })
  const most = Math.max(1, ...(all?.values.map(([, n]) => n) ?? []))
  const fits = all?.values.filter(([v]) => !has.trim() || textOf(v).toLowerCase().includes(has.trim().toLowerCase())) ?? []
  return (
    <form className="filter-panel" onSubmit={apply} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null) } }}>
      <header><h3><Icon name="filter" size={15} />{column}</h3></header>
      {measured ? <div className="range"><label><span>{say('filter.fromField')}</span><input ref={first} value={from} placeholder={kind === 'time' ? '2026-12-01' : '0'} onInput={(e) => setFrom(e.currentTarget.value)} /></label><label><span>{say('filter.toField')}</span><input value={to} placeholder={kind === 'time' ? '2026-12-31' : '100'} onInput={(e) => setTo(e.currentTarget.value)} /></label></div>
        : <label className="find small"><Icon name="search" size={14} /><input ref={first} value={has} placeholder={say('filter.hasField')} aria-label={say('filter.hasField')} onInput={(e) => setHas(e.currentTarget.value)} /></label>}
      <div className="values" role="group" aria-label={say('filter.values')}>
        {fits.map(([cell, n]) => { const v = plainOf(cell); return v === undefined ? null : (
          <label key={keyOf(v)}><input type="checkbox" checked={picked.has(keyOf(v))} onChange={() => toggle(v)} /><i><Icon name="check" size={12} /></i><span className={v === null ? 'null' : ''}>{v === null ? 'null' : textOf(cell) || say('filter.emptyText')}</span><small>{count(n)}</small><b style={{ transform: `scaleX(${n / most})` }} /></label>
        ) })}
        {!all && !problem && <p><i className="spinner" />{say('filter.reading')}</p>}
        {problem && <p>{problem}.</p>}
        {all?.more && <p>{say('filter.common')}</p>}
      </div>
      <footer><button type="button" className="ghost" disabled={!mine.length} onClick={() => done(putFilter(order, column, []))}>{say('filter.clear')}</button><button className="main">{picked.size > 1 ? say('filter.showMany', { n: picked.size }) : say(picked.size ? 'filter.showOne' : 'filter.show')}</button></footer>
    </form>
  )
}

/** The filters that are on, each with a way out. */
export const Chips = ({ order, setOrder }: { order: Order; setOrder: (o: Order) => void }) => order.filters.length === 0 ? null : (
  <div className="chips-row">{order.filters.map((f, i) => (
    <span key={i} className="on-chip"><Icon name="filter" size={12} /><span><b>{f.column}</b> {inWords(f)}</span><button aria-label={say('filter.remove', { name: f.column })} onClick={() => setOrder({ ...order, filters: order.filters.filter((g) => g !== f) })}><Icon name="close" size={12} /></button></span>
  ))}{order.filters.length > 1 && <button className="link" onClick={() => setOrder({ ...order, filters: [] })}>{say('filter.clearAll')}</button>}</div>
)

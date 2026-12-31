/** The rows as a table. Columns can be made wider, sorted and filtered at their heads. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { copy, count, Icon } from 'kit/parts'
import { inWords, kindOf, plainOf, putFilter, textOf, type Cell, type Kind, type Order, type Rows } from './data'
import { say } from './texts'
import { Short, spans, tagsOf } from './Value'

const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px')) || 1
const KIND: Record<Kind, string> = { number: '#', text: 'Aa', time: '◷', yes: '✓', json: '{}', blob: '▣' }
const [LEAST, MOST] = [56, 1200]

/** How wide somebody made the columns of a table. It stays for the next time. */
type Widths = Record<string, Record<string, number>>
function useWidths(key: string) {
  const [mine, setMine] = useState<Record<string, number>>({})
  useEffect(() => setMine(pi.kept<Widths>('widths')?.[key] ?? {}), [key])
  const save = (now: Record<string, number>) => {
    const { [key]: _, ...rest } = pi.kept<Widths>('widths') ?? {}
    pi.keep('widths', Object.fromEntries([...Object.entries(rest).slice(-29), ...(Object.keys(now).length ? [[key, now]] : [])]))
  }
  return { mine, set: (name: string, width: number | null, keep: boolean) => setMine((old) => {
    const { [name]: _, ...rest } = old
    const now = width === null ? rest : { ...old, [name]: Math.round(Math.max(LEAST, Math.min(MOST, width))) }
    if (keep) save(now)
    return now
  }) }
}

interface Wish { name: string; path: string; rows: Rows; busy: boolean; at: number | null; setAt: (n: number | null) => void; turnPage: (step: 1 | -1) => void; /** Not for a query, which has its own order. */ order?: Order; setOrder?: (o: Order) => void; openFilter?: (column: number, left: number) => void; filtering?: number | null }

export function Grid({ name, path, rows, busy, at, setAt, turnPage, order, setOrder, openFilter, filtering }: Wish) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 600 })
  const high = Math.round(35 * scale())
  const head = Math.round(46 * scale())
  const columns = rows.columns.slice(0, rows.rows[0]?.length ?? rows.columns.length)
  const widths = useWidths(`${path}\n${name}`)
  // Two columns of a query can have the same name.
  const keyOf = (i: number) => (columns.findIndex((c) => c.name === columns[i]!.name) === i ? columns[i]!.name : `${columns[i]!.name}\n${i}`)
  const look = useMemo(() => {
    const kinds = columns.map((c, i) => kindOf(c, rows.rows.slice(0, 200).map((r) => r[i]!)))
    const longest = (i: number, most: number) => Math.max(columns[i]!.name.length + (order ? 8 : 5), ...rows.rows.slice(0, 200).map((r) => (kinds[i] === 'blob' ? 9 : Math.min(most, textOf(r[i]!).length))))
    const wide = columns.map((_, i) => Math.round(Math.min(kinds[i] === 'json' ? 250 : 330, Math.max(82, longest(i, 48) * 7.3 + 34))))
    return { kinds, tags: tagsOf(kinds, rows.rows), spans: spans(kinds, columns, rows.rows), wide, fit: (i: number) => longest(i, 160) * 7.3 + 36 }
  }, [rows])
  const now = columns.map((_, i) => widths.mine[keyOf(i)] ?? look.wide[i]!)
  useLayoutEffect(() => { box.current?.scrollTo({ top: 0 }); setView((v) => ({ ...v, top: 0 })) }, [rows.page, rows.ask])
  useEffect(() => {
    const see = new ResizeObserver(() => setView((v) => ({ ...v, height: box.current?.clientHeight ?? v.height })))
    see.observe(box.current!)
    return () => see.disconnect()
  }, [])
  const from = Math.max(0, Math.floor(view.top / high) - 6)
  const to = Math.min(rows.rows.length, Math.ceil((view.top + view.height) / high) + 6)
  const show = (n: number) => {
    const next = Math.max(0, Math.min(rows.rows.length - 1, n))
    setAt(next)
    const e = box.current!
    if (next * high < e.scrollTop) e.scrollTop = next * high
    else if ((next + 1) * high > e.scrollTop + e.clientHeight - head) e.scrollTop = (next + 1) * high - e.clientHeight + head
  }
  const press = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('.head') || !rows.rows.length) return
    const page = Math.floor(view.height / high) - 2
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[e.key]
    if (step !== undefined) { e.preventDefault(); show(at === null ? (step > 0 && step < Infinity ? 0 : step) : at + step) }
    if (e.key === 'ArrowRight' && e.altKey) { e.preventDefault(); turnPage(1) }
    if (e.key === 'ArrowLeft' && e.altKey) { e.preventDefault(); turnPage(-1) }
    if (e.key === 'Escape' && at !== null) setAt(null)
  }
  const drag = (e: PointerEvent, i: number) => {
    e.preventDefault(); e.stopPropagation()
    const handle = e.currentTarget as HTMLElement
    const [start, first, unit] = [e.clientX, now[i]!, scale()]
    let last = first
    handle.setPointerCapture(e.pointerId)
    handle.classList.add('held')
    handle.onpointermove = (m) => { last = first + (m.clientX - start) / unit; widths.set(keyOf(i), last, false) }
    handle.onpointerup = handle.onpointercancel = () => { handle.onpointermove = handle.onpointerup = handle.onpointercancel = null; handle.classList.remove('held'); if (last !== first) widths.set(keyOf(i), last, true) }
  }
  const nudge = (e: KeyboardEvent, i: number) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key]
    if (step) { e.preventDefault(); widths.set(keyOf(i), now[i]! + step, true) }
    if (e.key === 'Enter') widths.set(keyOf(i), look.fit(i), true)
  }
  const menu = async (e: MouseEvent, cell: Cell, i: number) => {
    e.preventDefault()
    const [value, column] = [plainOf(cell), columns[i]!.name]
    const words = value === null ? 'null' : say('value.quoted', { value: `${textOf(cell).slice(0, 30)}${textOf(cell).length > 30 ? '…' : ''}` })
    const filters = order && value !== undefined
    const n = await pi.menu([...(filters ? [{ label: say('value.only', { column, value: words }) }, { label: say('value.without', { column, value: words }) }, null] : []), { label: say('value.copy'), disabled: cell === null || value === undefined }], { x: e.clientX, y: e.clientY })
    if (n === null) return
    if (!filters || n === 3) return void copy(textOf(cell))
    setOrder!(putFilter(order, column, [{ column, how: n === 0 ? 'any' : 'none', values: [value] }]))
  }
  const px = 'var(--px)'
  const template = `calc(56 * ${px}) ${now.map((w, i) => (i === now.length - 1 ? `minmax(calc(${w} * ${px}), 1fr)` : `calc(${w} * ${px})`)).join(' ')}`
  const turn = (column: string) => order && setOrder!({ ...order, ...(order.sort !== column ? { sort: column, down: false } : order.down ? { sort: null, down: false } : { down: true }) })
  return (
    <div className={`grid${busy ? ' busy' : ''}`} ref={box} tabIndex={0} role="grid" aria-label={name} aria-busy={busy} onKeyDown={press} onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })} style={{ '--columns': template, '--row': `${high}px` }}>
      <div className="head" role="row"><span role="columnheader" />{columns.map((c, i) => {
        const filters = order?.filters.filter((f) => f.column === c.name) ?? []
        return (
          <div key={keyOf(i)} role="columnheader" aria-sort={order?.sort === c.name ? (order.down ? 'descending' : 'ascending') : 'none'} className={`k-${look.kinds[i]}${filtering === i ? ' open' : ''}`}>
            <button className="name" disabled={!order} title={c.key ? say('column.key', { name: c.type ? `${c.name}, ${c.type}` : c.name }) : c.type ? `${c.name}, ${c.type}` : c.name} onClick={() => turn(c.name)}>
              <i className="kind">{c.key ? <Icon name="key" size={13} /> : KIND[look.kinds[i]!]}</i><span>{c.name}</span>{order?.sort === c.name && <Icon name={order.down ? 'down' : 'up'} size={13} />}
            </button>
            {openFilter && look.kinds[i] !== 'blob' && <button className={`funnel${filters.length ? ' on' : ''}`} aria-label={say('filter.column', { name: c.name })} aria-expanded={filtering === i} title={filters.length ? `${c.name} ${filters.map(inWords).join(', ')}` : say('filter.column', { name: c.name })} onClick={(e) => openFilter(i, e.currentTarget.parentElement!.getBoundingClientRect().left)}><Icon name="filter" size={14} /></button>}
            <i className="grab" role="separator" tabIndex={0} aria-orientation="vertical" aria-label={say('column.width', { name: c.name })} aria-valuenow={now[i]} title={say('column.drag')} onPointerDown={(e) => drag(e, i)} onDblClick={() => widths.set(keyOf(i), look.fit(i), true)} onKeyDown={(e) => nudge(e, i)} />
          </div>
        )
      })}</div>
      <div className="body" style={{ height: rows.rows.length * high }}>
        {rows.rows.slice(from, to).map((row, i) => {
          const n = from + i
          return (
            <div key={rows.keys[n] ?? n} role="row" aria-selected={n === at} className={n % 2 ? 'line odd' : 'line'} style={{ transform: `translateY(${n * high}px)` }} onClick={() => setAt(n === at ? null : n)}>
              <span className="nth">{count(rows.before + n + 1)}</span>
              {row.map((cell, k) => <span key={k} role="gridcell" className={`k-${look.kinds[k]}`} onContextMenu={(e) => menu(e, cell, k)}><Short cell={cell} kind={look.kinds[k]!} tags={look.tags[k]} span={look.spans[k]} /></span>)}
            </div>
          )
        })}
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, count, Icon } from 'kit/parts'
import { folderOf, kindOf, nameOf, pageSize, PLAIN, saveCsv, textOf, titleColumn, useBase, useRows, type Base, type Order, type Rows, type Table } from './data'
import { Chips, FilterPanel } from './Filter'
import { Pager } from './Pager'
import { Recents, rowsOf, Stack } from './Parts'
import { QueryPage } from './Query'
import { Short, tagsOf, Whole } from './Value'

export function Phone() {
  const store = useBase()
  const { path, base, problem, busy, pick, open, reload } = store
  const [query, setQuery] = useState(false)
  useEffect(() => (path ? pi.onBack(() => open(null)) : undefined), [path])
  if (!path) return (
    <><header className="bar"><div className="bar-title"><h1>Database Viewer</h1></div></header>
      <div className="scroll welcome"><div className="banner"><Stack size={150} /><h2>Look into a database</h2><p>See the tables of an SQLite file on {pi.device.name || 'the device'}. Nothing in it changes.</p></div><button className="strong wide" onClick={pick}><Icon name="folder" size={21} />Open a database</button><Recents open={open} /></div></>
  )
  if (!base) return (
    <><header className="bar"><button className="icon-button corner" aria-label="Close this file" onClick={() => open(null)}><Icon name="back" size={23} /></button><div className="bar-title"><h1>{nameOf(path)}</h1></div></header>
      <div className="nothing"><Stack size={130} />{problem ? <><h2>It does not open</h2><p>{problem.message}.</p><button className="strong" onClick={reload}>Try again</button><button className="text-button" onClick={() => open(null)}>Open another</button></> : <p className="wait"><i className="spinner" />{busy && 'Looking inside…'}</p>}</div></>
  )
  if (query) return <QueryScreen base={base} back={() => setQuery(false)} />
  return <>{store.table ? <RowsPage key={store.table.name} base={base} table={store.table} back={() => store.choose(null)} reload={reload} /> : <Tables base={base} close={() => open(null)} choose={store.choose} pick={pick} reload={reload} busy={busy} toQuery={() => setQuery(true)} />}</>
}

function Tables({ base, close, choose, pick, reload, busy, toQuery }: { toQuery: () => void; close: () => void; base: Base; choose: (name: string) => void; pick: () => void; reload: () => void; busy: boolean }) {
  const most = Math.max(1, ...base.tables.map((t) => t.rows ?? 0))
  return (
    <div className="page"><header className="bar"><button className="icon-button corner" aria-label="Close this file" onClick={close}><Icon name="back" size={23} /></button><div className="bar-title"><h1>{nameOf(base.path)}</h1><small>{folderOf(base.path)}</small></div><button className="icon-button" aria-label="Read it again" onClick={reload}><i className={busy ? 'turning' : ''}><Icon name="refresh" size={23} /></i></button><button className="icon-button" aria-label="Open another database" onClick={pick}><Icon name="folder" size={23} /></button></header>
      <div className="scroll">
        <div className="banner low"><Stack size={92} /><dl><div><dt>Tables</dt><dd>{base.tables.length}</dd></div><div><dt>Rows</dt><dd>{count(base.tables.reduce((sum, t) => sum + (t.rows ?? 0), 0))}</dd></div><div><dt>Size</dt><dd>{bytes(base.bytes)}</dd></div></dl></div>
        <button className="to-query" onClick={toQuery}><span><Icon name="code" size={22} /></span><b>Query</b><small>Ask in SQL</small></button>
        <ul className="cards">{base.tables.map((t, i) => (
          <li key={t.name} style={{ '--i': i }}><button disabled={!!t.problem} onClick={() => choose(t.name)}><span className="disc"><Icon name={t.problem ? 'warning' : t.kind === 'view' ? 'view' : 'table'} size={22} /></span><span><b>{t.name}</b><small>{t.problem ?? t.columns.map((c) => c.name).join(', ')}</small></span><em>{rowsOf(t)}</em>{t.rows !== null && <i style={{ transform: `scaleX(${Math.max(0.02, Math.sqrt(t.rows / most))})` }} />}</button></li>
        ))}</ul>
        {!base.tables.length && <p className="wait">There is no table in it yet</p>}
      </div>
    </div>
  )
}

function RowsPage({ base, table, back, reload }: { base: Base; table: Table; back: () => void; reload: () => void }) {
  const [order, setOrder] = useState<Order>(PLAIN)
  const [words, setWords] = useState('')
  const [size, setSize] = useState(pageSize())
  const ask = { table: table.name, order }
  const { rows, busy, problem, go, on, again } = useRows(base.path, ask, table.columns, size, base.at)
  const [filter, setFilter] = useState<number | null>(null)
  useEffect(() => pi.onBack(back), [])
  useEffect(() => { if (words.trim() !== order.search) { const t = setTimeout(() => setOrder({ ...order, search: words.trim() }), 650); return () => clearTimeout(t) } }, [words])
  const columns = table.columns.slice(0, rows?.rows[0]?.length ?? table.columns.length)
  const kinds = columns.map((c, i) => kindOf(c, (rows?.rows ?? []).map((r) => r[i] ?? null)))
  const less = !!order.search || order.filters.length > 0
  const sortBy = async (e: MouseEvent) => {
    const items = [{ label: 'Oldest first', on: !order.sort && !order.down }, { label: 'Newest first', on: !order.sort && order.down }, null, ...columns.map((c) => ({ label: c.name, on: order.sort === c.name, ...(order.sort === c.name && { note: `${order.down ? 'Large to small' : 'Small to large'}. Tap to turn it round` }) }))]
    const n = await pi.menu(items, { x: e.clientX, y: e.clientY, title: 'Sort by' })
    if (n === null) return
    if (n < 2) return setOrder({ ...order, sort: null, down: n === 1 })
    const name = columns[n - 3]!.name
    setOrder({ ...order, sort: name, down: order.sort === name ? !order.down : false })
  }
  const more = async (e: MouseEvent) => {
    const n = await pi.menu([{ label: 'Sort…' }, { label: 'Filter…', icon: 'plus' }, { label: 'Save as CSV on this phone', disabled: !rows?.rows.length }], { x: e.clientX, y: e.clientY, title: table.name })
    if (n === 0) return sortBy(e)
    if (n === 2) return saveCsv(base.path, ask)
    if (n !== 1) return
    const some = columns.map((c, i) => ({ c, i })).filter(({ i }) => kinds[i] !== 'blob')
    const k = await pi.menu(some.map(({ c }) => ({ label: c.name, on: order.filters.some((f) => f.column === c.name) })), { x: e.clientX, y: e.clientY, title: 'Filter which column?' })
    if (k !== null) setFilter(some[k]!.i)
  }
  return (
    <div className="page in"><header className="bar"><button className="icon-button corner" aria-label="All tables" onClick={back}><Icon name="back" size={23} /></button><div className="bar-title"><h1>{table.name}</h1><small>{less && rows ? `${count(rows.before + rows.rows.length)}${rows.next ? ' or more' : ''} found` : table.rows !== null ? `${count(table.rows)} rows` : `${columns.length} columns`}</small></div><button className="icon-button" aria-label="Sort, filter and save" onClick={more}><Icon name="dots" size={24} /></button></header>
      <label className={`find${words ? ' on' : ''}`}><Icon name="search" size={20} /><input value={words} placeholder="Search in all columns" enterKeyHint="search" onInput={(e) => setWords(e.currentTarget.value)} />{words && <button className="round" aria-label="Clear the search" onClick={() => setWords('')}><Icon name="close" size={18} /></button>}</label>
      <Chips order={order} setOrder={setOrder} />
      <div className="scroll">
        {problem && <div className="problem">{problem.message}.<button className="soft" onClick={problem.kind === 'missing' ? reload : again}>Try again</button></div>}
        {rows && <Cards path={base.path} rows={rows} />}
        {busy && !rows && <p className="wait"><i className="spinner" />Reading rows…</p>}
        {rows?.early && !busy && <button className="soft wide" onClick={on}>Look on, there is more</button>}
        {rows && !rows.rows.length && !busy && !rows.early && <div className="nothing"><span><Icon name={less ? 'search' : 'table'} size={36} /></span><h2>{less ? 'No row fits' : 'This table is empty'}</h2></div>}
      </div>
      {rows && rows.rows.length > 0 && <Pager rows={rows} total={less ? null : table.rows} busy={busy} go={go} size={size} setSize={setSize} />}
      {filter !== null && <Sheet close={() => setFilter(null)}><FilterPanel path={base.path} table={table.name} order={order} column={columns[filter]!.name} kind={kinds[filter]!} done={(to) => { setFilter(null); if (to) setOrder(to) }} /></Sheet>}
    </div>
  )
}

/** Each row as a card. A tap shows all of it. */
function Cards({ path, rows }: { path: string; rows: Rows }) {
  const [at, setAt] = useState<number | null>(null)
  const top = useRef<HTMLUListElement>(null)
  useEffect(() => { setAt(null); top.current?.parentElement?.scrollTo(0, 0) }, [rows.page, rows.ask])
  const columns = rows.columns.slice(0, rows.rows[0]?.length ?? rows.columns.length)
  const look = useMemo(() => { const kinds = columns.map((c, i) => kindOf(c, rows.rows.slice(0, 200).map((r) => r[i]!))); return { kinds, tags: tagsOf(kinds, rows.rows), title: titleColumn(columns, kinds) } }, [rows])
  const others = columns.map((_, i) => i).filter((i) => i !== look.title && !columns[i]!.key && look.kinds[i] !== 'json').slice(0, 4)
  const key = columns.findIndex((c) => c.key)
  const nameOfRow = (n: number) => textOf(rows.rows[n]![look.title] ?? null) || (key >= 0 ? `${columns[key]!.name} ${textOf(rows.rows[n]![key]!)}` : `Row ${count(rows.before + n + 1)}`)
  return (
    <>
      <ul className="rows" ref={top}>{rows.rows.map((row, n) => (
        <li key={rows.keys[n] ?? n}><button onClick={() => { pi.buzz(); setAt(n) }}><b>{nameOfRow(n)}</b><dl>{others.map((i) => <div key={i}><dt>{columns[i]!.name}</dt><dd><Short cell={row[i]!} kind={look.kinds[i]!} tags={look.tags[i]} /></dd></div>)}</dl></button></li>
      ))}</ul>
      {at !== null && rows.rows[at] && <Sheet close={() => setAt(null)}><h2>{nameOfRow(at)}</h2><div className="fields">{columns.map((_, i) => <Whole key={i} path={path} rows={rows} at={at} nth={i} cell={rows.rows[at]![i]!} />)}</div><button className="soft wide" onClick={() => setAt(null)}>Close</button></Sheet>}
    </>
  )
}

function QueryScreen({ base, back }: { base: Base; back: () => void }) {
  useEffect(() => pi.onBack(back), [])
  return <div className="page in query"><header className="bar"><button className="icon-button corner" aria-label="All tables" onClick={back}><Icon name="back" size={23} /></button><div className="bar-title"><h1>Query</h1><small>SQL that only reads</small></div></header>
    <QueryPage base={base} first="" grid={(rows) => <div className="scroll"><Cards path={base.path} rows={rows} /></div>} /></div>
}

function Sheet({ close, children }: { close: () => void; children: preact.ComponentChildren }) {
  useEffect(() => pi.onBack(close), [])
  const from = useRef(0)
  const [down, setDown] = useState(0)
  const held = down > 0
  return <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) close() }}><section className={`sheet${held ? ' held' : ''}`} style={{ '--down': `${down}px` }}><div className="grip" onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (from.current) setDown(Math.max(0, e.clientY - from.current)) }} onPointerUp={() => { from.current = 0; if (down > 90) close(); else setDown(0) }}><i /></div><div className="sheet-form">{children}</div></section></div>
}

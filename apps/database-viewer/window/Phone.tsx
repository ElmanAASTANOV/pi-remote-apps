import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, count, Icon } from 'kit/parts'
import { folderOf, kindOf, nameOf, PLAIN, textOf, titleColumn, useBase, useRows, type Base, type Order, type Table } from './data'
import { Recents, rowsOf, Stack } from './Parts'
import { Short, tagsOf, Whole } from './Value'

export function Phone() {
  const store = useBase()
  const { path, base, problem, busy, pick, open, reload } = store
  useEffect(() => (path ? pi.onBack(() => open(null)) : undefined), [path])
  if (!path) return (
    <><header className="bar"><div className="bar-title"><h1>Database Viewer</h1></div></header>
      <div className="scroll welcome"><div className="banner"><Stack size={150} /><h2>Look into a database</h2><p>See the tables of an SQLite file on {pi.device.name || 'the device'}. Nothing in it changes.</p></div><button className="strong wide" onClick={pick}><Icon name="folder" size={21} />Open a database</button><Recents open={open} /></div></>
  )
  if (!base) return (
    <><header className="bar"><div className="bar-title"><h1>{nameOf(path)}</h1></div></header>
      <div className="nothing"><Stack size={130} />{problem ? <><h2>It does not open</h2><p>{problem.message}.</p><button className="strong" onClick={reload}>Try again</button><button className="text-button" onClick={() => open(null)}>Open another</button></> : <p className="wait"><i className="spinner" />{busy && 'Looking inside…'}</p>}</div></>
  )
  return <>{store.table ? <Rows key={store.table.name} base={base} table={store.table} back={() => store.choose(null)} reload={reload} /> : <Tables base={base} choose={store.choose} pick={pick} reload={reload} busy={busy} />}</>
}

function Tables({ base, choose, pick, reload, busy }: { base: Base; choose: (name: string) => void; pick: () => void; reload: () => void; busy: boolean }) {
  const most = Math.max(1, ...base.tables.map((t) => t.rows ?? 0))
  return (
    <div className="page"><header className="bar"><div className="bar-title"><h1>{nameOf(base.path)}</h1><small>{folderOf(base.path)}</small></div><button className="icon-button" aria-label="Read it again" onClick={reload}><i className={busy ? 'turning' : ''}><Icon name="refresh" size={23} /></i></button><button className="icon-button" aria-label="Open another database" onClick={pick}><Icon name="folder" size={23} /></button></header>
      <div className="scroll">
        <div className="banner low"><Stack size={92} /><dl><div><dt>Tables</dt><dd>{base.tables.length}</dd></div><div><dt>Rows</dt><dd>{count(base.tables.reduce((sum, t) => sum + (t.rows ?? 0), 0))}</dd></div><div><dt>Size</dt><dd>{bytes(base.bytes)}</dd></div></dl></div>
        <ul className="cards">{base.tables.map((t, i) => (
          <li key={t.name} style={{ '--i': i }}><button disabled={!!t.problem} onClick={() => choose(t.name)}><span className="disc"><Icon name={t.problem ? 'warning' : t.kind === 'view' ? 'view' : 'table'} size={22} /></span><span><b>{t.name}</b><small>{t.problem ?? t.columns.map((c) => c.name).join(', ')}</small></span><em>{rowsOf(t)}</em>{t.rows !== null && <i style={{ transform: `scaleX(${Math.max(0.02, Math.sqrt(t.rows / most))})` }} />}</button></li>
        ))}</ul>
        {!base.tables.length && <p className="wait">There is no table in it yet</p>}
      </div>
    </div>
  )
}

function Rows({ base, table, back, reload }: { base: Base; table: Table; back: () => void; reload: () => void }) {
  const [order, setOrder] = useState<Order>(PLAIN)
  const [words, setWords] = useState('')
  const { rows, busy, problem, more, again } = useRows(base.path, table, order, base.at)
  const [at, setAt] = useState<number | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => pi.onBack(back), [])
  useEffect(() => { if (words.trim() !== order.search) { const t = setTimeout(() => setOrder({ ...order, search: words.trim() }), 650); return () => clearTimeout(t) } }, [words])
  useEffect(() => {
    if (!end.current || !rows?.next || rows.early) return
    const see = new IntersectionObserver(([e]) => { if (e!.isIntersecting) more() }, { rootMargin: '600px' })
    see.observe(end.current)
    return () => see.disconnect()
  }, [rows, busy])
  const columns = table.columns.slice(0, rows?.rows[0]?.length ?? table.columns.length)
  const first = rows?.rows.slice(0, 200) ?? []
  const look = useMemo(() => { const kinds = columns.map((c, i) => kindOf(c, first.map((r) => r[i]!))); return { kinds, tags: tagsOf(kinds, first), title: titleColumn(columns, kinds) } }, [rows?.rows[0], first.length])
  const others = columns.map((_, i) => i).filter((i) => i !== look.title && !columns[i]!.key && look.kinds[i] !== 'json').slice(0, 4)
  const sortBy = async (e: MouseEvent) => {
    const items = [{ label: 'As they were added', on: !order.sort && !order.down }, { label: 'Last added first', on: !order.sort && order.down }, null, ...columns.map((c) => ({ label: c.name, on: order.sort === c.name, note: order.sort === c.name ? (order.down ? 'Large to small. Tap to turn it round' : 'Small to large. Tap to turn it round') : undefined }))]
    const n = await pi.menu(items.map((i) => i && { label: i.label, on: i.on, ...('note' in i && i.note && { note: i.note }) }), { x: e.clientX, y: e.clientY, title: 'Sort by' })
    if (n === null) return
    if (n < 2) return setOrder({ ...order, sort: null, down: n === 1 })
    const name = columns[n - 3]!.name
    setOrder({ ...order, sort: name, down: order.sort === name ? !order.down : false })
  }
  return (
    <div className="page in"><header className="bar"><div className="bar-title"><h1>{table.name}</h1><small>{order.search && rows ? `${count(rows.rows.length)}${rows.next ? ' or more' : ''} found` : table.rows !== null ? `${count(table.rows)} rows` : `${columns.length} columns`}</small></div><button className="icon-button" aria-label="All tables" onClick={back}><Icon name="back" size={23} /></button><button className="icon-button" aria-label="Sort" onClick={sortBy}><Icon name="sort" size={23} /></button></header>
      <label className={`find${words ? ' on' : ''}`}><Icon name="search" size={20} /><input value={words} placeholder="Search in all columns" enterKeyHint="search" onInput={(e) => setWords(e.currentTarget.value)} />{words && <button className="round" aria-label="Clear the search" onClick={() => setWords('')}><Icon name="close" size={18} /></button>}</label>
      <div className="scroll">
        {problem && <div className="problem">{problem.message}.<button className="soft" onClick={problem.kind === 'missing' ? reload : again}>Try again</button></div>}
        <ul className="rows">{rows?.rows.map((row, n) => (
          <li key={rows.keys[n] ?? n}><button onClick={() => { pi.buzz(); setAt(n) }}>
            <b>{textOf(row[look.title] ?? null) || (columns.find((c) => c.key) ? `${columns.find((c) => c.key)!.name} ${textOf(row[columns.findIndex((c) => c.key)]!)}` : `Row ${n + 1}`)}</b>
            <dl>{others.map((i) => <div key={i}><dt>{columns[i]!.name}</dt><dd><Short cell={row[i]!} kind={look.kinds[i]!} tags={look.tags[i]} /></dd></div>)}</dl>
          </button></li>
        ))}</ul>
        <div ref={end} />
        {busy && <p className="wait"><i className="spinner" />{order.search ? 'Searching…' : 'Reading rows…'}</p>}
        {rows?.early && !busy && <button className="soft wide" onClick={more}>Search on, there is more</button>}
        {rows && !rows.rows.length && !busy && <div className="nothing"><span><Icon name={order.search ? 'search' : 'table'} size={36} /></span><h2>{order.search ? `Nothing has “${order.search}” in it` : 'This table is empty'}</h2></div>}
      </div>
      {rows && at !== null && <Sheet close={() => setAt(null)}><h2>{textOf(rows.rows[at]![look.title] ?? null) || `Row ${at + 1}`}</h2><div className="fields">{columns.map((c, i) => <Whole key={c.name} path={base.path} rows={rows} at={at} column={c} cell={rows.rows[at]![i]!} />)}</div></Sheet>}
    </div>
  )
}

function Sheet({ close, children }: { close: () => void; children: preact.ComponentChildren }) {
  useEffect(() => pi.onBack(close), [])
  const from = useRef(0)
  const [down, setDown] = useState(0)
  const held = down > 0
  return <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) close() }}><section className={`sheet${held ? ' held' : ''}`} style={{ '--down': `${down}px` }}><div className="grip" onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (from.current) setDown(Math.max(0, e.clientY - from.current)) }} onPointerUp={() => { from.current = 0; if (down > 90) close(); else setDown(0) }}><i /></div><div className="sheet-form">{children}<button className="soft wide" onClick={close}>Close</button></div></section></div>
}

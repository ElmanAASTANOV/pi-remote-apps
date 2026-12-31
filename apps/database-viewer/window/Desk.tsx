import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { bytes, count, Icon } from 'kit/parts'
import { folderOf, kindOf, nameOf, PLAIN, textOf, titleColumn, useBase, useRows, type Base, type Kind, type Order, type Rows, type Table } from './data'
import { Recents, rowsOf, Stack } from './Parts'
import { Short, spans, tagsOf, Whole } from './Value'

type Store = ReturnType<typeof useBase>

export function Desk() {
  const store = useBase()
  const { path, base, problem, busy, pick, open, reload } = store
  useEffect(() => { if (base && !store.chosen) store.choose(base.tables.find((t) => !t.problem)?.name ?? null) }, [base])
  if (!path) return <Start pick={pick} open={open} />
  if (!base) return (
    <div className="start"><Stack size={132} />
      {problem ? <><h1>{nameOf(path)} does not open</h1><p>{problem.message}.</p><div className="row"><button className="ghost" onClick={pick}>Open another</button><button className="main" onClick={reload}>Try again</button></div></>
        : <><h1>{nameOf(path)}</h1><p className="row"><i className="spinner" />{busy ? 'Looking inside…' : ''}</p></>}
    </div>
  )
  return <div className="app"><Side store={store} base={base} />{store.table ? <View key={base.path} path={base.path} table={store.table} turn={base.at} busy={busy} reload={reload} problem={problem?.message ?? null} /> : <main className="hollow"><Stack size={110} /><h2>There is no table in it yet</h2></main>}</div>
}

const Start = ({ pick, open }: { pick: () => void; open: (path: string) => void }) => (
  <div className="start">
    <Stack size={150} />
    <h1>Look into a database</h1>
    <p>Open an SQLite file on {pi.device.name || 'the device'} and see its tables. It stays there, and nothing in it changes.</p>
    <button className="main large" onClick={pick}><Icon name="folder" />Open a database…</button>
    <Recents open={open} />
  </div>
)

function Side({ store, base }: { store: Store; base: Base }) {
  const [find, setFind] = useState('')
  const most = Math.max(1, ...base.tables.map((t) => t.rows ?? 0))
  const fits = base.tables.filter((t) => t.name.toLowerCase().includes(find.trim().toLowerCase()))
  const list = useRef<HTMLDivElement>(null)
  const move = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const all = [...list.current!.querySelectorAll<HTMLButtonElement>('[role=option]')]
    const next = all[all.indexOf(document.activeElement as HTMLButtonElement) + step]
    next?.focus(); next?.click()
  }
  const part = (title: string, some: Table[]) => some.length > 0 && <>
    <h3>{title}<span>{some.length}</span></h3>
    {some.map((t) => (
      <button key={t.name} role="option" aria-selected={t.name === store.chosen} tabIndex={t.name === store.chosen ? 0 : -1} title={t.problem ?? t.name} className={t.problem ? 'broken' : ''} onClick={() => store.choose(t.name)}>
        <Icon name={t.problem ? 'warning' : t.kind === 'view' ? 'view' : 'table'} size={16} /><span>{t.name}</span><small>{rowsOf(t)}</small>
        {t.rows !== null && <i style={{ transform: `scaleX(${Math.max(0.015, Math.sqrt(t.rows / most))})` }} />}
      </button>
    ))}
  </>
  return (
    <aside>
      <button className="hero" onClick={store.pick} title={`${base.path}\nOpen another database`}>
        <Stack size={58} /><span><b>{nameOf(base.path)}</b><small>{folderOf(base.path)}</small></span>
        <em>{bytes(base.bytes)}</em><Icon name="folder" size={16} />
      </button>
      {base.tables.length > 9 && <label className="find small"><Icon name="search" size={14} /><input value={find} placeholder="Find a table" onInput={(e) => setFind(e.currentTarget.value)} /></label>}
      <div className="tables" role="listbox" aria-label="Tables" ref={list} onKeyDown={move}>{part('Tables', fits.filter((t) => t.kind !== 'view'))}{part('Views', fits.filter((t) => t.kind === 'view'))}{!fits.length && <p>No table has this in its name</p>}</div>
      <footer><Icon name="shield" size={14} />Only reads. The file stays as it is</footer>
    </aside>
  )
}

const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px')) || 1
const KIND: Record<Kind, string> = { number: '#', text: 'Aa', time: '◷', yes: '✓', json: '{}', blob: '▣' }

function View({ path, table, turn, busy: loading, reload, problem: old }: { path: string; table: Table; turn: Date; busy: boolean; reload: () => void; problem: string | null }) {
  const [orders, setOrders] = useState<Record<string, Order>>({})
  const order = orders[table.name] ?? PLAIN
  const setOrder = (change: Partial<Order>) => setOrders({ ...orders, [table.name]: { ...order, ...change } })
  const [words, setWords] = useState(order.search)
  const { rows, busy, problem, more, again } = useRows(path, table, order, turn)
  const [at, setAt] = useState<number | null>(null)
  const [total, setTotal] = useState<Record<string, number | 'counting'>>({})
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { setAt(null); setWords(order.search) }, [table.name])
  useEffect(() => { setAt(null) }, [order.sort, order.down, order.search])
  // One question for a word, not one for each letter.
  useEffect(() => {
    if (words.trim() === order.search) return
    const timer = setTimeout(() => setOrder({ search: words.trim() }), 550)
    return () => clearTimeout(timer)
  }, [words])
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if ((e.key.toLowerCase() === 'f' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !(e.target as Element).closest('input'))) { e.preventDefault(); search.current?.focus(); search.current?.select() }
    }
    addEventListener('keydown', press, true)
    return () => removeEventListener('keydown', press, true)
  }, [])
  const known = table.rows ?? total[table.name] ?? null
  const countAll = async () => {
    setTotal({ ...total, [table.name]: 'counting' })
    try {
      const { rows } = await pi.ask<{ rows: number }>('count', { table: table.name }, path)
      setTotal((t) => ({ ...t, [table.name]: rows }))
    } catch (e) {
      setTotal(({ [table.name]: _, ...rest }) => rest)
      pi.tell(toPiError(e).message, { bad: true })
    }
  }
  const found = rows?.rows.length ?? 0
  return (
    <>
      <main>
        <header>
          <div className="title"><h1>{table.name}</h1>
            <p>{order.search ? <b>{busy ? 'Searching…' : `${count(found)}${rows?.next ? ' or more' : ''} found`}</b>
              : typeof known === 'number' ? <b>{count(known)} {known === 1 ? 'row' : 'rows'}</b>
              : known === 'counting' ? <b>Counting…</b> : rows && !rows.next ? <b>{count(found)} rows</b> : <button className="link" onClick={countAll}>Count the rows</button>}<span>{table.columns.length} columns</span></p></div>
          <label className={`find${words ? ' on' : ''}`}><Icon name="search" size={16} /><input ref={search} value={words} placeholder="Search in all columns" aria-label="Search in all columns" onInput={(e) => setWords(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setWords(''); setOrder({ search: '' }) } if (e.key === 'Enter') setOrder({ search: words.trim() }) }} />{words ? <button className="round" aria-label="Clear the search" onClick={() => { setWords(''); setOrder({ search: '' }); search.current?.focus() }}><Icon name="close" size={13} /></button> : <kbd>/</kbd>}</label>
          {!order.sort && !!rows?.keys.length && <button className="tool" aria-pressed={order.down} onClick={() => setOrder({ down: !order.down })}><Icon name="sort" size={16} />{order.down ? 'Newest first' : 'Oldest first'}</button>}
          <button className="tool square" aria-label="Read it again" title={`Read at ${turn.toLocaleTimeString()}. Read it again`} onClick={reload}><i className={loading ? 'turning' : ''}><Icon name="refresh" size={16} /></i></button>
        </header>
        {(old || table.problem) && <p className="strip bad"><Icon name="warning" size={16} />{old ?? table.problem}</p>}
        {rows ? <Grid table={table} rows={rows} order={order} setOrder={setOrder} at={at} setAt={setAt} more={more} busy={busy} />
          : !problem && !table.problem && <div className="ghosts">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ '--i': i }} />)}</div>}
        {rows && !found && !busy && !problem && <div className="nothing-here"><span><Icon name={order.search ? 'search' : 'table'} size={30} /></span><h2>{order.search ? `Nothing has “${order.search}” in it` : 'This table is empty'}</h2>{order.search && <button className="ghost" onClick={() => { setWords(''); setOrder({ search: '' }) }}>Show all rows</button>}</div>}
        {problem && <div className="strip bad"><Icon name="warning" size={16} />{problem.message}.<button className="ghost" onClick={again}>Try again</button></div>}
        {rows?.early && !busy && <div className="strip"><Icon name="clock" size={16} />Searched for 4 seconds, and there is more to look through.<button className="ghost" onClick={more}>Go on</button></div>}
      </main>
      {rows && at !== null && rows.rows[at] && <Inspector path={path} table={table} rows={rows} at={at} setAt={setAt} />}
    </>
  )
}

function Grid({ table, rows, order, setOrder, at, setAt, more, busy }: { table: Table; rows: Rows; order: Order; setOrder: (o: Partial<Order>) => void; at: number | null; setAt: (n: number | null) => void; more: () => void; busy: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 600 })
  const high = Math.round(35 * scale())
  const head = Math.round(46 * scale())
  const columns = table.columns.slice(0, rows.rows[0]?.length ?? table.columns.length)
  // The first page says how the table looks. More rows must not move it.
  const first = rows.rows.slice(0, 200)
  const look = useMemo(() => {
    const kinds = columns.map((c, i) => kindOf(c, first.map((r) => r[i]!)))
    const wide = columns.map((c, i) => {
      const longest = Math.max(c.name.length + 4, ...first.slice(0, 80).map((r) => (kinds[i] === 'blob' ? 9 : Math.min(48, textOf(r[i]!).length))))
      return Math.round(Math.min(kinds[i] === 'json' ? 250 : 330, Math.max(82, longest * 7.3 + 34)))
    })
    return { kinds, tags: tagsOf(kinds, first), spans: spans(kinds, columns, first), wide }
  }, [rows.of, first.length, rows.rows[0], rows.order])
  useLayoutEffect(() => { box.current?.scrollTo(0, 0); setView((v) => ({ ...v, top: 0 })) }, [rows.of, rows.order])
  useEffect(() => {
    const see = new ResizeObserver(() => setView((v) => ({ ...v, height: box.current?.clientHeight ?? v.height })))
    see.observe(box.current!)
    return () => see.disconnect()
  }, [])
  const from = Math.max(0, Math.floor(view.top / high) - 6)
  const to = Math.min(rows.rows.length, Math.ceil((view.top + view.height) / high) + 6)
  useEffect(() => { if (to > rows.rows.length - 60 && !rows.early) more() }, [to, rows])
  const show = (n: number) => {
    const next = Math.max(0, Math.min(rows.rows.length - 1, n))
    setAt(next)
    const e = box.current!
    if (next * high < e.scrollTop) e.scrollTop = next * high
    else if ((next + 1) * high > e.scrollTop + e.clientHeight - head) e.scrollTop = (next + 1) * high - e.clientHeight + head
  }
  const press = (e: KeyboardEvent) => {
    const page = Math.floor(view.height / high) - 2
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[e.key]
    if (step !== undefined && !(e.target as Element).closest('.head')) { e.preventDefault(); show(at === null ? (step > 0 && step < Infinity ? 0 : step) : at + step) }
    if (e.key === 'Escape' && at !== null) setAt(null)
  }
  const px = 'var(--px)'
  const template = `calc(52 * ${px}) ${look.wide.map((w, i) => (i === look.wide.length - 1 ? `minmax(calc(${w} * ${px}), 1fr)` : `calc(${w} * ${px})`)).join(' ')}`
  const turn = (name: string) => setOrder(order.sort !== name ? { sort: name, down: false } : order.down ? { sort: null, down: false } : { down: true })
  return (
    <div className={`grid${busy ? ' busy' : ''}`} ref={box} tabIndex={0} role="grid" aria-label={table.name} aria-rowcount={table.rows ?? -1} onKeyDown={press} onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })} style={{ '--columns': template, '--row': `${high}px` }}>
      <div className="head" role="row"><span role="columnheader" />{columns.map((c, i) => (
        <button key={c.name} role="columnheader" aria-sort={order.sort === c.name ? (order.down ? 'descending' : 'ascending') : 'none'} className={`k-${look.kinds[i]}`} title={`${c.name}${c.type ? `, ${c.type}` : ''}${c.key ? ', key' : ''}`} onClick={() => turn(c.name)}>
          <i className="kind">{c.key ? <Icon name="key" size={13} /> : KIND[look.kinds[i]!]}</i><span>{c.name}</span>{order.sort === c.name && <Icon name={order.down ? 'down' : 'up'} size={13} />}
        </button>
      ))}</div>
      <div className="body" style={{ height: rows.rows.length * high }}>
        {rows.rows.slice(from, to).map((row, i) => {
          const n = from + i
          return (
            <div key={rows.keys[n] ?? n} role="row" aria-selected={n === at} className={n % 2 ? 'line odd' : 'line'} style={{ transform: `translateY(${n * high}px)` }} onClick={() => setAt(n === at ? null : n)}>
              <span className="nth">{count(n + 1)}</span>
              {row.map((cell, k) => <span key={k} role="gridcell" className={`k-${look.kinds[k]}`}><Short cell={cell} kind={look.kinds[k]!} tags={look.tags[k]} span={look.spans[k]} /></span>)}
            </div>
          )
        })}
      </div>
      {busy && rows.next && <div className="coming"><i className="spinner" />More rows are coming</div>}
    </div>
  )
}

function Inspector({ path, table, rows, at, setAt }: { path: string; table: Table; rows: Rows; at: number; setAt: (n: number | null) => void }) {
  const row = rows.rows[at]!
  const columns = table.columns.slice(0, row.length)
  const kinds = columns.map((c, i) => kindOf(c, [row[i]!]))
  const title = textOf(row[titleColumn(columns, kinds)] ?? null)
  return (
    <aside className="inspector" aria-label="The whole row">
      <header><div>{title && <small>Row {count(at + 1)}</small>}<h2>{title || `Row ${count(at + 1)}`}</h2></div>
        <button className="round" aria-label="The row before" disabled={at === 0} onClick={() => setAt(at - 1)}><Icon name="up" size={15} /></button>
        <button className="round" aria-label="The next row" disabled={at === rows.rows.length - 1} onClick={() => setAt(at + 1)}><Icon name="down" size={15} /></button>
        <button className="round" aria-label="Close" onClick={() => setAt(null)}><Icon name="close" size={15} /></button></header>
      <div className="fields">{columns.map((c, i) => <Whole key={c.name} path={path} rows={rows} at={at} column={c} cell={row[i]!} />)}</div>
    </aside>
  )
}

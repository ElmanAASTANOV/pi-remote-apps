import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { dates } from 'kit/language'
import { bytes, count, Icon } from 'kit/parts'
import { folderOf, kindOf, nameOf, pageSize, PLAIN, saveCsv, sqlOf, textOf, titleColumn, recents, useBase, useHover, useRows, type Base, type Order, type Rows, type Table } from './data'
import { Chips, FilterPanel } from './Filter'
import { Grid } from './Grid'
import { Pager } from './Pager'
import { Recents, rowsOf, Stack } from './Parts'
import { QueryPage } from './Query'
import { say } from './texts'
import { Whole } from './Value'

type Store = ReturnType<typeof useBase>

export function Desk() {
  const store = useBase()
  const { path, base, problem, busy, pick, open, reload } = store
  useEffect(() => { if (base && !store.chosen) store.choose(base.tables.find((t) => !t.problem)?.name ?? null) }, [base])
  // What the query page begins with. Null while a table shows.
  const [query, setQuery] = useState<string | null>(null)
  const [last, setLast] = useState('')
  useEffect(() => { setQuery(null); setLast('') }, [path])
  const ask = (sql: string) => { setLast(sql); setQuery(sql) }
  if (!path) return <Start pick={pick} open={open} />
  if (!base) return (
    <div className="start"><Stack size={132} />
      {problem ? <><h1>{say('open.notNamed', { name: nameOf(path) })}</h1><p>{problem.message}.</p><div className="row"><button className="ghost" onClick={() => open(null)}>{say('open.all')}</button><button className="main" onClick={reload}>{say('tryAgain')}</button></div></>
        : <><h1>{nameOf(path)}</h1><p className="row"><i className="spinner" />{busy ? say('open.looking') : ''}</p></>}
    </div>
  )
  return <div className="app"><Hover /><Side store={store} base={base} querying={query !== null} toTable={() => setQuery(null)} toQuery={() => setQuery(last)} />{query !== null ? <Query key={base.path} base={base} first={query} /> : store.table ? <View key={base.path} path={base.path} table={store.table} turn={base.at} busy={busy} reload={reload} problem={problem?.message ?? null} toQuery={ask} /> : <main className="hollow"><Stack size={110} /><h2>{say('tables.none')}</h2></main>}</div>
}

function Start({ pick, open }: { pick: () => void; open: (path: string) => void }) {
  const over = useHover()
  return (
    <div className={`start home${recents().length ? ' two' : ''}`}>
      <section className={`drop${over ? ' over' : ''}`}>
        <Stack size={132} />
        <h1>{say(over ? 'open.letGo' : 'open.title')}</h1>
        <p>{say('open.desk', { device: pi.device.name || say('device') })}</p>
        <button className="main large" onClick={pick}><Icon name="folder" />{say('open.choose')}</button>
        <small>.db, .sqlite, .sqlite3</small>
      </section>
      <Recents open={open} />
    </div>
  )
}
const Hover = () => useHover() ? <div className="hover"><div><Stack size={120} /><h2>{say('open.letGo')}</h2></div></div> : null

function Side({ store, base, querying, toTable, toQuery }: { store: Store; base: Base; querying: boolean; toTable: () => void; toQuery: () => void }) {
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
      <button key={t.name} role="option" aria-selected={!querying && t.name === store.chosen} tabIndex={t.name === store.chosen ? 0 : -1} title={t.problem ?? t.name} className={t.problem ? 'broken' : ''} onClick={() => { store.choose(t.name); toTable() }}>
        <Icon name={t.problem ? 'warning' : t.kind === 'view' ? 'view' : 'table'} size={16} /><span>{t.name}</span><small>{rowsOf(t)}</small>
        {t.rows !== null && <i style={{ transform: `scaleX(${Math.max(0.015, Math.sqrt(t.rows / most))})` }} />}
      </button>
    ))}
  </>
  return (
    <aside>
      <button className="hero" onClick={() => store.open(null)} title={`${base.path}\n${say('open.anotherBase')}`}>
        <Stack size={58} /><span><b>{nameOf(base.path)}</b><small>{folderOf(base.path)}</small></span>
        <em>{bytes(base.bytes)}</em><Icon name="folder" size={16} />
      </button>
      <button className="to-query" aria-pressed={querying} onClick={toQuery}><span><Icon name="code" size={17} /></span><b>{say('query')}</b><small>SQL</small></button>
      {base.tables.length > 9 && <label className="find small"><Icon name="search" size={14} /><input value={find} placeholder={say('tables.find')} onInput={(e) => setFind(e.currentTarget.value)} /></label>}
      <div className="tables" role="listbox" aria-label={say('tables')} ref={list} onKeyDown={move}>{part(say('tables'), fits.filter((t) => t.kind !== 'view'))}{part(say('views'), fits.filter((t) => t.kind === 'view'))}{!fits.length && <p>{say('tables.noFit')}</p>}</div>
      <footer><Icon name="shield" size={14} />{say('onlyReads')}</footer>
    </aside>
  )
}

const clock = dates({ hour: '2-digit', minute: '2-digit', second: '2-digit' })
function View({ path, table, turn, busy: loading, reload, problem: old, toQuery }: { path: string; table: Table; turn: Date; busy: boolean; reload: () => void; problem: string | null; toQuery: (sql: string) => void }) {
  const [orders, setOrders] = useState<Record<string, Order>>({})
  const order = orders[table.name] ?? PLAIN
  const setAll = (to: Order) => setOrders((all) => ({ ...all, [table.name]: to }))
  const setOrder = (change: Partial<Order>) => setAll({ ...order, ...change })
  const [words, setWords] = useState(order.search)
  const [size, setSize] = useState(pageSize())
  const ask = table.problem ? null : { table: table.name, order }
  const { rows, busy, problem, go, on, again } = useRows(path, ask, table.columns, size, turn)
  const [at, setAt] = useState<number | null>(null)
  const [filter, setFilter] = useState<{ column: number; left: number } | null>(null)
  const [total, setTotal] = useState<Record<string, number | 'counting'>>({})
  const search = useRef<HTMLInputElement>(null)
  const main = useRef<HTMLElement>(null)
  useEffect(() => { setAt(null); setFilter(null); setWords(order.search) }, [table.name])
  useEffect(() => { setAt(null) }, [order, rows?.page, size])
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
  useEffect(() => {
    if (!filter) return
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest('.filter-panel, .funnel')) setFilter(null) }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [filter])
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
  const less = !!order.search || order.filters.length > 0
  const seen = rows ? rows.before + rows.rows.length : 0
  const kinds = rows ? rows.columns.map((c, i) => kindOf(c, rows.rows.slice(0, 200).map((r) => r[i] ?? null))) : []
  const openFilter = (column: number, left: number) => setFilter(filter?.column === column ? null : { column, left: Math.max(8, Math.min(left - main.current!.getBoundingClientRect().left, main.current!.clientWidth - 288 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px')) || 1))) })
  return (
    <>
      <main ref={main}>
        <header>
          <div className="title"><h1>{table.name}</h1>
            <p>{less ? <b>{busy ? say('rows.looking') : say(rows?.next ? 'rows.foundMore' : 'rows.found', { n: seen })}</b>
              : typeof known === 'number' ? <b>{say('rows.count', { n: known })}</b>
              : known === 'counting' ? <b>{say('rows.counting')}</b> : rows && !rows.next ? <b>{say('rows.count', { n: seen })}</b> : <button className="link" onClick={countAll}>{say('rows.countThem')}</button>}<span>{say('columns.count', { n: table.columns.length })}</span></p></div>
          <label className={`find${words ? ' on' : ''}`}><Icon name="search" size={16} /><input ref={search} value={words} placeholder={say('search')} aria-label={say('search')} onInput={(e) => setWords(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setWords(''); setOrder({ search: '' }) } if (e.key === 'Enter') setOrder({ search: words.trim() }) }} />{words ? <button className="round" aria-label={say('search.clear')} onClick={() => { setWords(''); setOrder({ search: '' }); search.current?.focus() }}><Icon name="close" size={13} /></button> : <kbd>/</kbd>}</label>
          {!order.sort && !!rows?.keys.length && <button className="tool" aria-pressed={order.down} onClick={() => setOrder({ down: !order.down })}><Icon name="sort" size={16} />{say(order.down ? 'newest' : 'oldest')}</button>}
          <button className="tool square" aria-label={say('toSql')} title={say('toSql.hint')} onClick={() => toQuery(sqlOf(table.name, order))}><Icon name="code" size={16} /></button>
          <button className="tool square" aria-label={say('csv')} title={say(less ? 'csv.found' : 'csv.all')} disabled={!rows?.rows.length} onClick={() => void saveCsv(path, ask!)}><Icon name="save" size={16} /></button>
          <button className="tool square" aria-label={say('readAgain')} title={say('readAt', { time: clock.format(turn) })} onClick={reload}><i className={loading ? 'turning' : ''}><Icon name="refresh" size={16} /></i></button>
        </header>
        <Chips order={order} setOrder={setAll} />
        {(old || table.problem) && <p className="strip bad"><Icon name="warning" size={16} />{old ?? table.problem}</p>}
        {rows ? <Grid name={table.name} path={path} rows={rows} order={order} setOrder={setAll} at={at} setAt={setAt} busy={busy} turnPage={(step) => go(rows.page + step)} openFilter={openFilter} filtering={filter?.column ?? null} />
          : !problem && !table.problem && <div className="ghosts">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ '--i': i }} />)}</div>}
        {filter && rows && <div className="pop" style={{ left: filter.left }}><FilterPanel key={filter.column} path={path} table={table.name} order={order} column={table.columns[filter.column]!.name} kind={kinds[filter.column]!} done={(to) => { setFilter(null); if (to) setAll(to) }} /></div>}
        {rows && !rows.rows.length && !busy && !problem && !rows.early && <div className="nothing-here"><span><Icon name={less ? 'search' : 'table'} size={30} /></span><h2>{say(less ? 'rows.noFit' : 'rows.empty')}</h2>{less && <button className="ghost" onClick={() => { setWords(''); setAll({ ...order, search: '', filters: [] }) }}>{say('rows.showAll')}</button>}</div>}
        {problem && <div className="strip bad"><Icon name="warning" size={16} />{problem.message}.<button className="ghost" onClick={again}>{say('tryAgain')}</button></div>}
        {rows?.early && !busy && <div className="strip"><Icon name="clock" size={16} />{say('rows.early')}<button className="ghost" onClick={on}>{say('rows.goOn')}</button></div>}
        {rows && <Pager rows={rows} total={less ? null : typeof known === 'number' ? known : null} busy={busy} go={go} size={size} setSize={setSize} />}
      </main>
      {rows && at !== null && rows.rows[at] && <Inspector path={path} rows={rows} at={at} setAt={setAt} />}
    </>
  )
}

function Query({ base, first }: { base: Base; first: string }) {
  const [at, setAt] = useState<number | null>(null)
  const [now, setNow] = useState<Rows | null>(null)
  return (
    <>
      <main className="query"><QueryPage base={base} first={first} grid={(rows, busy, turnPage) => <Grid name={say('query.answer')} path={base.path} rows={rows} busy={busy} at={now === rows ? at : null} setAt={(n) => { setNow(rows); setAt(n) }} turnPage={turnPage} />} /></main>
      {now && at !== null && now.rows[at] && <Inspector path={base.path} rows={now} at={at} setAt={setAt} />}
    </>
  )
}

function Inspector({ path, rows, at, setAt }: { path: string; rows: Rows; at: number; setAt: (n: number | null) => void }) {
  const row = rows.rows[at]!
  const columns = rows.columns.slice(0, row.length)
  const kinds = columns.map((c, i) => kindOf(c, [row[i]!]))
  const title = textOf(row[titleColumn(columns, kinds)] ?? null)
  return (
    <aside className="inspector" aria-label={say('row.whole')}>
      <header><div>{title && <small>{say('row.nth', { n: rows.before + at + 1 })}</small>}<h2>{title || say('row.nth', { n: rows.before + at + 1 })}</h2></div>
        <button className="round" aria-label={say('row.before')} disabled={at === 0} onClick={() => setAt(at - 1)}><Icon name="up" size={15} /></button>
        <button className="round" aria-label={say('row.next')} disabled={at === rows.rows.length - 1} onClick={() => setAt(at + 1)}><Icon name="down" size={15} /></button>
        <button className="round" aria-label={say('close')} onClick={() => setAt(null)}><Icon name="close" size={15} /></button></header>
      <div className="fields">{columns.map((_, i) => <Whole key={i} path={path} rows={rows} at={at} nth={i} cell={row[i]!} />)}</div>
    </aside>
  )
}

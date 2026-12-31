/** A field for SQL, with colours and with the names of this database at hand. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { pi } from 'kit'
import { Icon } from 'kit/parts'
import { FUNCTIONS, nameInSql, pageSize, saveCsv, useRows, WORDS, type Base, type Rows, type Table } from './data'
import { Pager } from './Pager'
import { say } from './texts'

const TOKEN = /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*'?)|("(?:[^"]|"")*"?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(\s+|.)/g
function Coloured({ sql, names }: { sql: string; names: ReadonlySet<string> }) {
  const parts = []
  for (const [all, note, text, quoted, number, word] of sql.matchAll(TOKEN)) {
    const kind = note ? 'note' : text ? 'text' : quoted ? 'name' : number ? 'number' : word ? (WORDS.has(word.toUpperCase()) ? 'word' : names.has(word.toLowerCase()) ? 'name' : FUNCTIONS.includes(word.toLowerCase()) ? 'call' : '') : ''
    parts.push(kind ? <span className={`q-${kind}`}>{all}</span> : all)
  }
  return <>{parts}{'\n'}</>
}

interface Offer { word: string; what: string; put: string }
/** What could be meant by the word before the cursor. After "table." only its columns. */
function offersFor(sql: string, at: number, tables: Table[]): { start: number; all: Offer[] } {
  const before = sql.slice(0, at)
  const [, owner, word] = /(?:([A-Za-z_]\w*)\.)?(\w*)$/.exec(before)!
  const start = at - word!.length
  if ((!word && !owner) || /(^|[^\w])'[^']*$|--[^\n]*$/.test(before.replace(/'[^']*'/g, ''))) return { start, all: [] }
  const named = (t: Table) => new RegExp(`\\b${t.name.replace(/\W/g, '\\$&')}\\b`, 'i').test(sql)
  const column = (t: Table) => t.columns.map((c) => ({ word: c.name, what: t.name, put: nameInSql(c.name) }))
  let all: Offer[]
  if (owner) {
    const alias = new RegExp(`\\b(\\w+)"?\\s+(?:AS\\s+)?${owner}\\b`, 'i').exec(sql)?.[1]
    all = tables.filter((t) => [owner, alias].some((n) => n?.toLowerCase() === t.name.toLowerCase())).flatMap(column)
  } else {
    const used = tables.filter(named)
    all = [...used.flatMap(column), ...tables.map((t) => ({ word: t.name, what: say(t.kind === 'view' ? 'view' : 'table'), put: nameInSql(t.name) })), ...[...WORDS].map((w) => ({ word: w, what: '', put: w })), ...FUNCTIONS.map((f) => ({ word: f, what: say('query.function'), put: `${f}(` })), ...(used.length ? [] : tables.flatMap(column))]
  }
  const low = word!.toLowerCase()
  const seen = new Set<string>()
  const fits = all.filter((o) => o.word.toLowerCase().startsWith(low) && !seen.has(o.word) && seen.add(o.word))
  return { start, all: fits.some((o) => o.word.toLowerCase() === low) ? [] : fits.slice(0, 7) }
}

function Editor({ sql, setSql, run, tables }: { sql: string; setSql: (s: string) => void; run: () => void; tables: Table[] }) {
  const field = useRef<HTMLTextAreaElement>(null)
  const paper = useRef<HTMLPreElement>(null)
  const [offer, setOffer] = useState<{ start: number; all: Offer[]; at: number; left: number; top: number } | null>(null)
  const names = useMemo(() => new Set(tables.flatMap((t) => [t.name, ...t.columns.map((c) => c.name)]).map((n) => n.toLowerCase())), [tables])
  useEffect(() => { if (!pi.device.phone) field.current?.focus() }, [])
  const look = () => {
    const e = field.current!
    const found = e.selectionStart === e.selectionEnd ? offersFor(e.value, e.selectionStart, tables) : { start: 0, all: [] }
    if (!found.all.length) return setOffer(null)
    const lines = e.value.slice(0, found.start).split('\n')
    setOffer({ ...found, at: 0, left: lines.at(-1)!.length, top: lines.length })
  }
  const put = (o: Offer) => {
    const e = field.current!
    e.focus()
    e.setSelectionRange(offer!.start, e.selectionStart)
    document.execCommand('insertText', false, o.put) // so that it can be undone
    setSql(e.value)
    setOffer(null)
  }
  const press = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOffer(null); return run() }
    if (offer) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (step) { e.preventDefault(); return setOffer({ ...offer, at: (offer.at + step + offer.all.length) % offer.all.length }) }
      if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); return put(offer.all[offer.at]!) }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return setOffer(null) }
    }
  }
  const scroll = () => { const [e, p] = [field.current!, paper.current!]; p.scrollTop = e.scrollTop; p.scrollLeft = e.scrollLeft; setOffer(null) }
  return (
    <div className="editor">
      <pre ref={paper} aria-hidden="true"><Coloured sql={sql} names={names} /></pre>
      <textarea ref={field} value={sql} wrap="off" spellcheck={false} autocapitalize="off" autocomplete="off" aria-label={say('query')} placeholder="SELECT … FROM …" onInput={(e) => { setSql(e.currentTarget.value); look() }} onKeyDown={press} onClick={() => setOffer(null)} onBlur={() => setTimeout(() => setOffer(null), 150)} onScroll={scroll} />
      {offer && <ul className="offers" role="listbox" style={{ '--left': offer.left, '--top': offer.top }}>{offer.all.map((o, i) => <li key={o.word} role="option" aria-selected={i === offer.at} onPointerDown={(e) => { e.preventDefault(); put(o) }}><span>{o.word}</span><small>{o.what}</small></li>)}</ul>}
    </div>
  )
}

/** Queries to begin with, made from what is there. */
function ideasFor(tables: Table[]): { title: string; says: string; sql: string }[] {
  const real = tables.filter((t) => t.kind === 'table' && !t.problem).toSorted((a, b) => (b.rows ?? 0) - (a.rows ?? 0))
  const big = real[0]
  if (!big) return []
  const n = nameInSql
  const ideas = [{ title: say('idea.last', { table: big.name }), says: say('newest'), sql: `SELECT *\nFROM ${n(big.name)}\nORDER BY ${n((big.columns.find((c) => c.key) ?? big.columns[0]!).name)} DESC` }]
  const group = real.flatMap((t) => t.columns.map((c) => ({ t, c }))).find(({ c }) => /^(level|status|state|type|kind|category|country|room|model|year)$/i.test(c.name))
  if (group) ideas.push({ title: say('idea.count', { column: group.c.name }), says: say('idea.countText', { table: group.t.name }), sql: `SELECT ${n(group.c.name)}, count(*) AS rows\nFROM ${n(group.t.name)}\nGROUP BY ${n(group.c.name)}\nORDER BY rows DESC` })
  for (const a of real) for (const c of a.columns) {
    const bare = c.name.toLowerCase().replace(/_?id$/, '')
    const b = bare && real.find((t) => t !== a && [bare, `${bare}s`, `${bare}es`].includes(t.name.toLowerCase()))
    const key = b && b.columns.find((k) => k.key)
    if (!b || !key) continue
    const name = b.columns.find((k) => /name|title/i.test(k.name)) ?? b.columns.find((k) => !k.key) ?? key
    ideas.push({ title: say('idea.join', { a: a.name, b: b.name }), says: say('idea.joinText'), sql: `SELECT b.${n(name.name)} AS ${n(bare)}, a.*\nFROM ${n(a.name)} AS a\nJOIN ${n(b.name)} AS b ON b.${n(key.name)} = a.${n(c.name)}` })
    return ideas
  }
  return ideas
}

const past = () => pi.kept<string[]>('queries') ?? []

export function useQuery(base: Base, first: string) {
  const [sql, setSql] = useState(first)
  const [ask, setAsk] = useState<{ sql: string; turn: number } | null>(null)
  const [size, setSize] = useState(pageSize())
  const state = useRows(base.path, ask && { sql: ask.sql }, null, size, ask?.turn ?? 0)
  useEffect(() => { if (first) setSql(first) }, [first])
  const run = (text = sql) => {
    if (!text.trim()) return
    setSql(text)
    setAsk({ sql: text, turn: Date.now() })
    pi.keep('queries', [text, ...past().filter((q) => q !== text)].slice(0, 12))
  }
  return { ...state, sql, setSql, run, asked: ask?.sql ?? null, size, setSize }
}

export function QueryPage({ base, first, grid }: { base: Base; first: string; grid: (rows: Rows, busy: boolean, turnPage: (step: 1 | -1) => void) => preact.ComponentChildren }) {
  const q = useQuery(base, first)
  const { rows, busy, problem, sql } = q
  const ideas = useMemo(() => ideasFor(base.tables), [base])
  const mac = /Mac|iPhone/.test(navigator.userAgent)
  const before = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const all = past()
    const n = await pi.menu(all.map((s) => ({ label: s.replace(/\s+/g, ' ').slice(0, 70) })), { x: box.left, y: box.bottom + 6, title: pi.device.phone ? say('query.recentTitle') : undefined })
    if (n !== null) q.setSql(all[n]!)
  }
  return (
    <>
      <div className="query-top">
        <Editor sql={sql} setSql={q.setSql} run={() => q.run()} tables={base.tables} />
        <div className="query-bar"><button className="main" disabled={!sql.trim() || (busy && !rows)} onClick={() => q.run()}>{busy ? <i className="spinner" /> : <Icon name="play" size={15} />}{say('query.run')}{!pi.device.phone && <kbd>{mac ? '⌘' : 'Ctrl'} ↵</kbd>}</button>
          <button className="tool" disabled={!past().length} onClick={before}><Icon name="clock" size={16} />{say('query.recent')}</button>
          {sql && !pi.device.phone && <button className="tool" onClick={() => q.setSql('')}>{say('query.clear')}</button>}
          <span className="space" />{!pi.device.phone && <small><Icon name="shield" size={13} /> {say('query.only')}</small>}
          <button className="tool" disabled={!rows?.rows.length} onClick={() => void saveCsv(base.path, { sql: q.asked! })}><Icon name="save" size={16} />CSV</button></div>
      </div>
      {problem && <p className="strip bad"><Icon name="warning" size={16} /><span>{problem.message}</span></p>}
      {!rows && !problem && !busy && <div className="ideas"><h3>{say('ideas')}</h3><ul>{ideas.map((i, k) => <li key={i.title} style={{ '--i': k }}><button onClick={() => q.run(i.sql)}><b>{i.title}</b><small>{i.says}</small><code>{i.sql.replace(/\n/g, ' ')}</code></button></li>)}</ul></div>}
      {rows && !problem && (rows.rows.length ? grid(rows, busy, (step) => q.go(rows.page + step)) : <div className="ideas"><h3>{say('query.noFit')}</h3></div>)}
      {rows && !problem && rows.rows.length > 0 && <Pager rows={rows} total={null} busy={busy} go={q.go} size={q.size} setSize={q.setSize} />}
    </>
  )
}

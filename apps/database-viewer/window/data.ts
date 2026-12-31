/** What the program on the Pi says, and what the window makes of it. */
import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError, type PiError } from 'kit'
import { dates, either, said as translated } from 'kit/language'
import { say } from './texts'

export type Cell = null | number | string | { number: string } | { text: string; bytes: number } | { blob: number }
export interface Column { name: string; type: string; key: boolean; needed: boolean }
export interface Table { name: string; kind: 'table' | 'view' | 'virtual' | 'shadow'; columns: Column[]; rows: number | null; problem: string | null }
export interface Base { path: string; bytes: number; tables: Table[]; at: Date }
type From = { after: string } | { skip: number }
interface Page { rows: Cell[][]; keys: string[]; next: From | null; early: boolean }
/** A value as it goes back to the program. */
export type Plain = null | number | string | { number: string }
export type Filter = { column: string } & ({ how: 'any' | 'none'; values: Plain[] } | { how: 'has' | 'lacks' | 'from' | 'to'; value: string })
export interface Order { sort: string | null; down: boolean; search: string; filters: Filter[] }
/** What a page of rows was asked with: a table in some order, or a query. */
export type Ask = { table: string; order: Order } | { sql: string }
export interface Rows extends Page { ask: Ask; columns: Column[]; /** Rows before the first one here. */ before: number; from: From | null; page: number }

export const PAGES = [20, 50, 100, 200, 500, 1000]
export const pageSize = () => { const n = pi.kept<number>('page') ?? 20; return PAGES.includes(n) ? n : 20 }

export const ENDINGS = ['.db', '.sqlite', '.sqlite3', '.db3']
export const nameOf = (path: string) => path.split('/').at(-1)!
export const folderOf = (path: string) => (path.slice(0, path.lastIndexOf('/')) || '/').replace(pi.device.home, '~')

// ---- what a column holds

export type Kind = 'number' | 'text' | 'time' | 'yes' | 'json' | 'blob'
const TIME = /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/
/** SQLite lets each cell be what it wants, so the rows that are there say more than the type of the column. */
export function kindOf(column: Column, cells: Cell[]): Kind {
  const some = cells.filter((c) => c !== null).slice(0, 40)
  const all = (is: (c: Cell) => boolean) => some.length > 0 && some.every(is)
  if (all((c) => typeof c === 'object' && c !== null && 'blob' in c)) return 'blob'
  if (all((c) => typeof c === 'string' && TIME.test(c))) return 'time'
  if (all((c) => /^\s*[[{].*[\]}]\s*$/s.test(textOf(c)))) return 'json'
  if (all((c) => c === 0 || c === 1) && !column.key && some.length > 3) return 'yes'
  if (all((c) => typeof c === 'number' || (typeof c === 'object' && c !== null && 'number' in c))) return 'number'
  if (!some.length && /INT|REAL|NUM|FLOA|DOUB/i.test(column.type)) return 'number'
  if (!some.length && /BLOB/i.test(column.type)) return 'blob'
  return 'text'
}
export const textOf = (c: Cell): string => (c === null ? '' : typeof c === 'object' ? ('text' in c ? c.text : 'number' in c ? c.number : '') : String(c))
export const isCut = (c: Cell): c is { text: string; bytes: number } => typeof c === 'object' && c !== null && 'text' in c
export const blobOf = (c: Cell) => (typeof c === 'object' && c !== null && 'blob' in c ? c.blob : null)

/** Picks what names a row best, for a card on the phone: a text that is no time and no key, or else the first column. */
export function titleColumn(columns: Column[], kinds: Kind[]): number {
  const named = columns.findIndex((c, i) => kinds[i] === 'text' && /name|title|label|subject|message/i.test(c.name))
  return named >= 0 ? named : Math.max(0, kinds.findIndex((k, i) => k === 'text' && !columns[i]!.key))
}

// ---- files that were open before

export interface Recent { path: string; tables: number; bytes: number; /** When it was opened last. */ at?: number }
export const recents = (): Recent[] => pi.kept<Recent[]>('recents') ?? []
const remember = (r: Recent) => pi.keep('recents', [r, ...recents().filter((o) => o.path !== r.path)].slice(0, 12))
const clock = dates({ hour: '2-digit', minute: '2-digit' }), date = dates({ day: 'numeric', month: 'short' }), fullDate = dates({ day: 'numeric', month: 'short', year: 'numeric' })
/** Such as "Today, 14:05". */
export function dayOf(at?: number): string {
  if (!at) return ''
  const [day, now] = [new Date(at), new Date()]
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(day).setHours(0, 0, 0, 0)) / 86_400_000)
  return days === 0 ? say('today', { time: clock.format(day) }) : days === 1 ? say('yesterday') : (day.getFullYear() !== now.getFullYear() ? fullDate : date).format(day)
}
export const forget = (path: string) => pi.keep('recents', recents().filter((o) => o.path !== path))

// ---- the state of the window

/** True while somebody holds a file over the window. */
export function useHover() {
  const [over, setOver] = useState(false)
  useEffect(() => pi.onHover(setOver), [])
  return over
}

export function useBase() {
  const [path, setPath] = useState<string | null>(pi.opened)
  const [base, setBase] = useState<Base | null>(null)
  const [problem, setProblem] = useState<PiError | null>(null)
  const [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const turn = useRef(0)

  const load = async (from: string) => {
    const mine = ++turn.current
    setBusy(true)
    try {
      const { tables, bytes } = await pi.ask<{ tables: Table[]; bytes: number }>('tables', {}, from)
      if (mine !== turn.current) return
      const shown = tables.filter((t) => t.kind !== 'shadow').map((t) => ({ ...t, problem: t.problem && translated(t.problem) }))
      setBase({ path: from, bytes, tables: shown, at: new Date() })
      setProblem(null)
      remember({ path: from, tables: shown.length, bytes, at: Date.now() })
      setChosen((now) => (shown.some((t) => t.name === now) ? now : null))
    } catch (e) {
      if (mine === turn.current) setProblem(toPiError(e))
    } finally {
      if (mine === turn.current) setBusy(false)
    }
  }
  const open = (to: string | null) => {
    turn.current++
    setBase(null); setProblem(null); setChosen(null); setBusy(false)
    setPath(to)
  }
  useEffect(() => { if (path) void load(path) }, [path])
  // The same file once more only reads it again, and what you look at stays.
  const now = useRef(path)
  now.current = path
  useEffect(() => pi.onFile((to) => { if (to === now.current) void load(to); else open(to) }), [])
  const pick = async () => {
    const picked = await pi.files.pick({ title: say('open.button'), path: path ?? '~', ending: ENDINGS })
    if (picked?.exists && picked.path !== path) open(picked.path)
  }
  return { path, base, problem, busy, chosen, choose: setChosen, open, pick, reload: () => path && void load(path), table: base?.tables.find((t) => t.name === chosen) ?? null }
}

export const PLAIN: Order = { sort: null, down: false, search: '', filters: [] }
const isQuery = (ask: Ask): ask is { sql: string } => 'sql' in ask
const dataOf = (ask: Ask) => (isQuery(ask) ? ask : { table: ask.table, ...ask.order })

/** One page of rows. A new question, another size or a new `turn` begins at the top. */
export function useRows(path: string, ask: Ask | null, columns: Column[] | null, size: number, turn: unknown) {
  const [rows, setRows] = useState<Rows | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PiError | null>(null)
  const mine = useRef(0)
  /** Where each page began, since the program knows only the way on. */
  const starts = useRef<{ from: From | null; before: number }[]>([])
  const key = ask && JSON.stringify(ask)
  const of = ask && !isQuery(ask) ? ask.table : 'query'

  const run = async (page: number, from: From | null, before: number, add: Rows | null = null) => {
    const now = ++mine.current
    setBusy(true); setProblem(null)
    try {
      const data = isQuery(ask!) ? { sql: ask.sql, limit: size, skip: from && 'skip' in from ? from.skip : 0 } : { ...dataOf(ask!), from, limit: size }
      const says = await pi.ask<Page & { columns?: Column[] }>(isQuery(ask!) ? 'query' : 'rows', data, path)
      if (now !== mine.current) return
      starts.current[page] = { from, before }
      starts.current.length = page + 1
      const all = add ? { ...says, rows: [...add.rows, ...says.rows], keys: [...add.keys, ...says.keys] } : says
      if (all.next) starts.current[page + 1] = { from: all.next, before: before + all.rows.length }
      setRows({ ...all, ask: ask!, columns: says.columns ?? columns!, before, from, page })
    } catch (e) {
      if (now === mine.current) setProblem(toPiError(e))
    } finally {
      if (now === mine.current) setBusy(false)
    }
  }
  const before = useRef(of)
  useEffect(() => {
    mine.current++
    setProblem(null); setBusy(false)
    // The old rows stay until the new ones are there, unless it is another table.
    if (!ask || before.current !== of) setRows(null)
    before.current = of
    if (ask) void run(0, null, 0)
  }, [path, key, size, turn])
  const go = (page: number) => { const to = starts.current[page]; if (to && !busy) void run(page, to.from, to.before) }
  return {
    rows, busy, problem, go,
    /** Looks on after a search that ran out of time, and adds what it finds. */
    on: () => { if (rows?.next && !busy) void run(rows.page, rows.next, rows.before, rows).then(() => { starts.current[rows.page] = { from: rows.from, before: rows.before } }) },
    again: () => { const to = starts.current[rows?.page ?? 0]; void run(rows?.page ?? 0, to?.from ?? null, to?.before ?? 0) },
  }
}

/** Saves all rows of a question on this computer, not only those that show. */
export async function saveCsv(path: string, ask: Ask) {
  const name = `${isQuery(ask) ? say('query.file') : ask.table.replace(/[^\w.-]+/g, '-')}.csv`
  try {
    await pi.save(name, 'export', dataOf(ask) as Record<string, unknown>, path) // Pi Remote says where it is
  } catch (e) { pi.tell(toPiError(e).message, { bad: true }) }
}

// ---- filters, in words and in SQL

export const plainOf = (c: Cell): Plain | undefined => (c === null || typeof c !== 'object' ? c : 'number' in c ? c : undefined)
const said = (v: Plain) => (v === null ? 'null' : typeof v === 'object' ? v.number : v === '' ? say('filter.empty') : String(v))
export function inWords(f: Filter): string {
  if ('values' in f) {
    const all = f.values.map(said)
    return say(`filter.${f.how}`, { values: either(all.length > 2 ? [...all.slice(0, 2), say('filter.more', { n: all.length - 2 })] : all) })
  }
  return say(`filter.${f.how}`, { value: f.value })
}
export const putFilter = (order: Order, column: string, some: Filter[]): Order => ({ ...order, filters: [...order.filters.filter((f) => f.column !== column), ...some] })

const name = (n: string) => (/^[a-z_]\w*$/i.test(n) && !WORDS.has(n.toUpperCase()) ? n : `"${n.replaceAll('"', '""')}"`)
const text = (t: string) => `'${t.replaceAll("'", "''")}'`
const value = (v: Plain) => (v === null ? 'NULL' : typeof v === 'object' ? v.number : typeof v === 'number' ? String(v) : text(v))
export const nameInSql = name
/** The same rows as a query, to go on from there. */
export function sqlOf(table: string, order: Order): string {
  const parts = order.filters.map((f) => {
    const c = name(f.column)
    if ('values' in f) {
      const some = f.values.filter((v) => v !== null).map(value)
      const none = f.how === 'none'
      const all = [...(some.length === 1 ? [`${c} ${none ? '<>' : '='} ${some[0]}`] : some.length ? [`${c} ${none ? 'NOT IN' : 'IN'} (${some.join(', ')})`] : []), ...(f.values.includes(null) ? [`${c} IS ${none ? 'NOT ' : ''}NULL`] : [])]
      return all.length > 1 ? `(${all.join(none ? ' AND ' : ' OR ')})` : all[0]!
    }
    if (f.how === 'has' || f.how === 'lacks') return `${c} ${f.how === 'lacks' ? 'NOT ' : ''}LIKE ${text(`%${f.value}%`)}`
    return `${c} ${f.how === 'from' ? '>=' : '<='} ${/^-?\d+([.,]\d+)?$/.test(f.value.trim()) ? f.value.trim().replace(',', '.') : text(f.value)}`
  })
  return `SELECT *\nFROM ${name(table)}${parts.length ? `\nWHERE ${parts.join('\n  AND ')}` : ''}${order.sort ? `\nORDER BY ${name(order.sort)}${order.down ? ' DESC' : ''}` : ''}`
}
export const WORDS = new Set('SELECT FROM WHERE AND OR NOT NULL IS IN LIKE BETWEEN AS ON JOIN LEFT INNER OUTER CROSS USING GROUP BY ORDER HAVING LIMIT OFFSET DISTINCT UNION ALL EXCEPT INTERSECT WITH RECURSIVE CASE WHEN THEN ELSE END ASC DESC EXISTS CAST GLOB COLLATE OVER PARTITION VALUES EXPLAIN PRAGMA'.split(' '))
export const FUNCTIONS = ['count', 'sum', 'avg', 'min', 'max', 'round', 'length', 'lower', 'upper', 'substr', 'date', 'datetime', 'strftime', 'coalesce', 'json_extract', 'group_concat']

/** All of one cell, for a click on a value that was cut. */
export async function wholeCell(path: string, rows: Rows, at: number, column: number): Promise<{ value: Cell; hex: string | null }> {
  const skip = rows.before + at
  if (isQuery(rows.ask)) return pi.ask('query', { sql: rows.ask.sql, skip, column }, path)
  const row = rows.keys[at]
  return pi.ask('cell', { ...dataOf(rows.ask), column: rows.columns[column]!.name, ...(row !== undefined ? { row } : { from: { skip } }) }, path)
}

/** What a blob is, from its first bytes. */
export function blobName(hex: string | null): string | null {
  const known: [string, string][] = [['89504e47', say('blob.png')], ['ffd8ff', say('blob.jpeg')], ['47494638', say('blob.gif')], ['52494646', say('blob.riff')], ['25504446', say('blob.pdf')], ['1f8b', say('blob.gzip')], ['504b0304', say('blob.zip')], ['53514c69', say('blob.sqlite')]]
  return known.find(([start]) => hex?.toLowerCase().startsWith(start))?.[1] ?? null
}

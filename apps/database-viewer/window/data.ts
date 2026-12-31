/** What the program on the Pi says, and what the window makes of it. */
import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError, type PiError } from 'kit'

export type Cell = null | number | string | { number: string } | { text: string; bytes: number } | { blob: number }
export interface Column { name: string; type: string; key: boolean; needed: boolean }
export interface Table { name: string; kind: 'table' | 'view' | 'virtual' | 'shadow'; columns: Column[]; rows: number | null; problem: string | null }
export interface Base { path: string; bytes: number; tables: Table[]; at: Date }
type From = { after: string } | { skip: number }
interface Page { rows: Cell[][]; keys: string[]; next: From | null; early: boolean }
export interface Order { sort: string | null; down: boolean; search: string }
export interface Rows extends Page { of: string; order: Order }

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

export interface Recent { path: string; tables: number; bytes: number }
export const recents = (): Recent[] => pi.kept<Recent[]>('recents') ?? []
const remember = (r: Recent) => pi.keep('recents', [r, ...recents().filter((o) => o.path !== r.path)].slice(0, 6))
export const forget = (path: string) => pi.keep('recents', recents().filter((o) => o.path !== path))

// ---- the state of the window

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
      const shown = tables.filter((t) => t.kind !== 'shadow')
      setBase({ path: from, bytes, tables: shown, at: new Date() })
      setProblem(null)
      remember({ path: from, tables: shown.length, bytes })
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
  useEffect(() => pi.onFile(open), [])
  const pick = async () => {
    const picked = await pi.files.pick({ title: 'Open a database', path: path ?? '~', ending: ENDINGS })
    if (picked?.exists) open(picked.path)
  }
  return { path, base, problem, busy, chosen, choose: setChosen, open, pick, reload: () => path && void load(path), table: base?.tables.find((t) => t.name === chosen) ?? null }
}

export const PLAIN: Order = { sort: null, down: false, search: '' }
/** The rows of a table, page after page. A new order or a new `turn` begins at the top. */
export function useRows(path: string | null, table: Table | null, order: Order, turn: unknown) {
  const [rows, setRows] = useState<Rows | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<PiError | null>(null)
  const mine = useRef(0)
  const name = table?.name
  const ask = (from: From | null) => pi.ask<Page>('rows', { table: name, ...order, from }, path!)
  const run = async (from: From | null, before: Rows | null) => {
    const now = ++mine.current
    setBusy(true); setProblem(null)
    try {
      const page = await ask(from)
      if (now === mine.current) setRows({ ...page, rows: [...(before?.rows ?? []), ...page.rows], keys: [...(before?.keys ?? []), ...page.keys], of: name!, order })
    } catch (e) {
      if (now === mine.current) setProblem(toPiError(e))
    } finally {
      if (now === mine.current) setBusy(false)
    }
  }
  useEffect(() => {
    mine.current++
    setProblem(null)
    if (rows?.of !== name) setRows(null)
    if (path && table && !table.problem) void run(null, null)
  }, [path, name, order.sort, order.down, order.search, turn])
  return { rows: rows?.of === name ? rows : null, busy, problem, more: () => { if (rows?.next && !busy && !problem) void run(rows.next, rows) }, again: () => void run(rows?.next && !problem ? rows.next : null, null) }
}

/** All of one cell, for a click on a value that was cut. */
export async function wholeCell(path: string, rows: Rows, at: number, column: string): Promise<{ value: Cell; hex: string | null }> {
  const { sort, down, search } = rows.order
  const row = rows.keys[at]
  return pi.ask('cell', { table: rows.of, column, sort, down, search, ...(row !== undefined ? { row } : { from: { skip: at } }) }, path)
}

/** What a blob is, from its first bytes. */
export function blobName(hex: string | null): string | null {
  const known: [string, string][] = [['89504e47', 'PNG picture'], ['ffd8ff', 'JPEG picture'], ['47494638', 'GIF picture'], ['52494646', 'WebP or sound'], ['25504446', 'PDF'], ['1f8b', 'Packed with gzip'], ['504b0304', 'ZIP archive'], ['53514c69', 'SQLite database']]
  return known.find(([start]) => hex?.toLowerCase().startsWith(start))?.[1] ?? null
}

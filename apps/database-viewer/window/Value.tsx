/** One value, in a row and in full. */
import { useEffect, useState } from 'preact/hooks'
import { toPiError } from 'kit'
import { bytes, CopyButton, Icon, Json, jsonIn } from 'kit/parts'
import { blobName, blobOf, isCut, textOf, wholeCell, type Cell, type Column, type Kind, type Rows } from './data'
import { say } from './texts'

/** Texts that come again and again, such as "warning", get a colour each. It belongs to the word. */
export function tagsOf(kinds: Kind[], rows: Cell[][]): (Map<string, number> | null)[] {
  return kinds.map((kind, i) => {
    if (kind !== 'text' || rows.length < 12) return null
    const seen = new Set<string>()
    for (const row of rows.slice(0, 200)) {
      const c = row[i]!
      if (c === null) continue
      if (typeof c !== 'string' || c.length > 16 || c.includes('\n')) return null
      seen.add(c)
      if (seen.size > 7) return null
    }
    return (seen.size > 1 || TONES.some(([is]) => is.test([...seen][0] ?? ''))) && seen.size < rows.length / 3 ? new Map([...seen].map((word) => [word, toneOf(word)])) : null
  })
}
const TONES: [RegExp, number][] = [[/^(critical|error|fail|failed|down|denied)$/i, 0], [/^(warn|warning|waiting|pending)$/i, 1], [/^(ok|done|success|active|up|online)$/i, 2], [/^(info|debug|new)$/i, 3]]
const toneOf = (word: string) => TONES.find(([is]) => is.test(word))?.[1] ?? 2 + ([...word].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) >>> 0) % 6

/** The least and the most of a column with measured numbers, for the thin bars behind them. */
export function spans(kinds: Kind[], columns: Column[], rows: Cell[][]): ([number, number] | null)[] {
  return kinds.map((kind, i) => {
    const column = columns[i]!
    if (kind !== 'number' || column.key || rows.length < 5) return null
    const all = rows.map((r) => r[i]).filter((c): c is number => typeof c === 'number')
    // Whole numbers often only name something, such as a row elsewhere.
    if (!/REAL|FLOA|DOUB|DEC/i.test(column.type) && all.every(Number.isInteger)) return null
    const [low, high] = [Math.min(...all), Math.max(...all)]
    return all.length && high > low ? [low, high] : null
  })
}

export function Short({ cell, kind, tags, span }: { cell: Cell; kind: Kind; tags?: Map<string, number> | null; span?: [number, number] | null }) {
  const blob = blobOf(cell)
  if (cell === null) return <i className="null">null</i>
  if (blob !== null) return <span className="chip blob"><Icon name="file" size={13} />{bytes(blob)}</span>
  const text = textOf(cell)
  if (tags?.has(text)) return <span className={`tag tone-${tags.get(text)}`}>{text}</span>
  if (kind === 'yes') return <span className={cell ? 'yes' : 'no'}><i aria-hidden="true">{cell ? <Icon name="check" size={11} /> : null}</i>{text}</span>
  if (kind === 'time') return <span className="time">{text.slice(0, 10)}<b>{text.slice(10).replace('T', ' ')}</b></span>
  if (kind === 'json') return <span className="code">{text}</span>
  if (kind === 'number') return <span className="number">{span && typeof cell === 'number' && <i style={{ transform: `scaleX(${0.04 + (0.96 * (cell - span[0])) / (span[1] - span[0])})` }} />}{text}</span>
  if (isCut(cell) && !cell.text) return <span className="chip">{say('value.text', { size: bytes(cell.bytes) })}</span>
  return <>{text.replace(/\s+/g, ' ')}{isCut(cell) && '…'}</>
}

/** A value with all that belongs to it. What was cut comes with a click. */
export function Whole({ path, rows, at, nth, cell }: { path: string; rows: Rows; at: number; /** Which column. */ nth: number; cell: Cell }) {
  const column = rows.columns[nth]!
  const [more, setMore] = useState<{ value: Cell; hex: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { setMore(null); setProblem(null) }, [rows, at, nth])
  const load = async () => {
    setBusy(true); setProblem(null)
    try { setMore(await wholeCell(path, rows, at, nth)) } catch (e) { setProblem(toPiError(e).message) } finally { setBusy(false) }
  }
  const now = more?.value ?? cell
  const [text, blob, json] = [textOf(now), blobOf(now), typeof now === 'string' ? jsonIn(now) : undefined]
  const cut = isCut(now)
  const what = blob !== null && more ? blobName(more.hex) : null
  return (
    <div className="field-row">
      <div className="field-name"><span>{column.key && <Icon name="key" size={13} />}{column.name}</span>{column.type && <small>{column.type}</small>}{blob === null && cell !== null && <CopyButton text={text} name="tiny" />}</div>
      {now === null ? <i className="null">null</i>
        : blob !== null ? <div className="blob-box"><Icon name="file" size={22} /><div><b>{what ?? say('value.raw')}</b><small>{bytes(blob)}</small></div></div>
        : json ? <div className="json-box"><Json value={json} /></div>
        : <p className={typeof now === 'number' || text.length < 24 ? 'large' : ''}>{text}{cut && '…'}</p>}
      {more?.hex && <pre className="hex">{more.hex.slice(0, 512).toLowerCase().replace(/(..)/g, '$1 ')}</pre>}
      {(isCut(cell) || blob !== null) && !more && <button className="link" disabled={busy} onClick={load}>{busy && <i className="spinner" />}{blob !== null ? say('value.bytes') : say('value.all', { size: bytes((cell as { bytes: number }).bytes) })}</button>}
      {more && cut && <small>{say('value.beginning', { size: bytes((now as { bytes: number }).bytes) })}</small>}
      {problem && <small className="bad">{problem}</small>}
    </div>
  )
}

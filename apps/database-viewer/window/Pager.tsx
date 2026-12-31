import { pi } from 'kit'
import { count, Icon } from 'kit/parts'
import { PAGES, type Rows } from './data'

/** Which rows show, how many at once, and the way to the others. */
export function Pager({ rows, total, busy, go, size, setSize }: { rows: Rows; total: number | null; busy: boolean; go: (page: number) => void; size: number; setSize: (n: number) => void }) {
  const last = rows.before + rows.rows.length
  const all = rows.next ? total : last
  const choose = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(PAGES.map((p) => ({ label: `${count(p)} rows`, on: p === size })), { x: box.left, y: pi.device.phone ? box.bottom : box.top - PAGES.length * 26 - 14, title: pi.device.phone ? 'Rows on a page' : undefined })
    if (n !== null) { pi.keep('page', PAGES[n]); setSize(PAGES[n]!) }
  }
  return (
    <div className="pager">
      <button className="size" onClick={choose}>{count(size)} rows<i className="turned"><Icon name="chevron" size={12} /></i></button>
      {rows.next && rows.rows.length < size && !rows.early && <small>{count(rows.rows.length)} of them fit into one answer</small>}
      <span className="space" />
      <p>{rows.rows.length > 0 && <><b>{count(rows.before + 1)}–{count(last)}</b>{all !== null && <> of {count(all)}</>}</>}</p>
      <button className="step to-first" aria-label="First page" disabled={busy || rows.page === 0} onClick={() => go(0)}><Icon name="first" size={16} /></button>
      <button className="step" aria-label="Page before" disabled={busy || rows.page === 0} onClick={() => go(rows.page - 1)}><Icon name="back" size={16} /></button>
      <button className="step" aria-label="Next page" disabled={busy || !rows.next} onClick={() => go(rows.page + 1)}>{busy ? <i className="spinner" /> : <Icon name="chevron" size={16} />}</button>
    </div>
  )
}

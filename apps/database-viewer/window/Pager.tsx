import { pi } from 'kit'
import { count, Icon } from 'kit/parts'
import { PAGES, type Rows } from './data'
import { rich, say } from './texts'

/** Which rows show, how many at once, and the way to the others. */
export function Pager({ rows, total, busy, go, size, setSize }: { rows: Rows; total: number | null; busy: boolean; go: (page: number) => void; size: number; setSize: (n: number) => void }) {
  const last = rows.before + rows.rows.length
  const all = rows.next ? total : last
  const choose = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu(PAGES.map((p) => ({ label: say('rows.count', { n: p }), on: p === size })), { x: box.left, y: pi.device.phone ? box.bottom : box.top - PAGES.length * 26 - 14, title: pi.device.phone ? say('page.rows') : undefined })
    if (n !== null) { pi.keep('page', PAGES[n]); setSize(PAGES[n]!) }
  }
  return (
    <div className="pager">
      <button className="size" onClick={choose}>{say('rows.count', { n: size })}<i className="turned"><Icon name="chevron" size={12} /></i></button>
      {rows.next && rows.rows.length < size && !rows.early && <small>{say('page.fit', { n: rows.rows.length })}</small>}
      <span className="space" />
      <p>{rows.rows.length > 0 && (all !== null ? rich('page.of', { from: count(rows.before + 1), to: count(last), all: count(all) }) : rich('page.range', { from: count(rows.before + 1), to: count(last) }))}</p>
      <button className="step to-first" aria-label={say('page.first')} disabled={busy || rows.page === 0} onClick={() => go(0)}><Icon name="first" size={16} /></button>
      <button className="step" aria-label={say('page.before')} disabled={busy || rows.page === 0} onClick={() => go(rows.page - 1)}><Icon name="back" size={16} /></button>
      <button className="step" aria-label={say('page.next')} disabled={busy || !rows.next} onClick={() => go(rows.page + 1)}>{busy ? <i className="spinner" /> : <Icon name="chevron" size={16} />}</button>
    </div>
  )
}

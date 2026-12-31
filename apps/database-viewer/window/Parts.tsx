import { Icon, bytes, count } from 'kit/parts'
import { dayOf, forget, nameOf, recents, type Table } from './data'
import { useState } from 'preact/hooks'
import { say } from './texts'

/** Three discs, one on the other. The upper ones float a little when somebody points at them. */
export const Stack = ({ size }: { size: number }) => (
  <svg className="stack" style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))` }} viewBox="0 0 120 120" aria-hidden="true">
    <defs>
      <linearGradient id="s1" x2="1" y2="1"><stop stop-color="#5ff0c4" /><stop offset="1" stop-color="#12a08a" /></linearGradient>
      <linearGradient id="s2" x2="1" y2="1"><stop stop-color="#33c9b4" /><stop offset="1" stop-color="#0c7784" /></linearGradient>
      <linearGradient id="s3" x2="1" y2="1"><stop stop-color="#1f9aa3" /><stop offset="1" stop-color="#0b4a68" /></linearGradient>
      <linearGradient id="s4" x2="1" y2="1"><stop stop-color="#fff" stop-opacity=".95" /><stop offset="1" stop-color="#b9f7e4" stop-opacity=".55" /></linearGradient>
    </defs>
    <ellipse cx="60" cy="106" rx="40" ry="7" fill="#000" opacity=".16" />
    <g className="d3"><path d="M18 78v12c0 8 18.800 14.500 42 14.500S102 98 102 90V78z" fill="url(#s3)" /><ellipse cx="60" cy="78" rx="42" ry="14.500" fill="#2bb0b0" /></g>
    <g className="d2"><path d="M18 54v12c0 8 18.800 14.500 42 14.500S102 74 102 66V54z" fill="url(#s2)" /><ellipse cx="60" cy="54" rx="42" ry="14.500" fill="#45d8bf" /><circle cx="86" cy="69" r="2.600" fill="#d9fff4" /></g>
    <g className="d1"><path d="M18 30v12c0 8 18.800 14.500 42 14.500S102 50 102 42V30z" fill="url(#s1)" /><ellipse cx="60" cy="30" rx="42" ry="14.500" fill="url(#s4)" /><circle cx="86" cy="45" r="2.600" fill="#eafff8" /></g>
  </svg>
)

export function Recents({ open }: { open: (path: string) => void }) {
  const [all, setAll] = useState(recents())
  if (!all.length) return null
  return (
    <section className="recents">
      <h3>{say('before.title')}</h3>
      <ul>{all.map((r, i) => (
        <li key={r.path} style={{ '--i': Math.min(i, 8) }}>
          <button title={r.path} onClick={() => open(r.path)}><span className="disc"><Icon name="table" size={18} /></span><span><b>{nameOf(r.path)}</b><small className="path"><bdi>{r.path}</bdi></small><small>{[say('tables.count', { n: r.tables }), bytes(r.bytes), dayOf(r.at)].filter(Boolean).join(' · ')}</small></span></button>
          <button className="round" aria-label={say('before.off', { name: nameOf(r.path) })} title={say('before.offHint')} onClick={() => { forget(r.path); setAll(recents()) }}><Icon name="close" size={14} /></button>
        </li>
      ))}</ul>
    </section>
  )
}

export const rowsOf = (t: Table) => (t.problem ? say('broken') : t.rows === null ? (t.kind === 'view' ? say('view') : '') : count(t.rows))

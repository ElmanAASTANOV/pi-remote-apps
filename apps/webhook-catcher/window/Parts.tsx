import { useEffect, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { dates } from 'kit/language'
import { bytes, CopyButton, Icon, Json, jsonIn } from 'kit/parts'
import { addressIn, isHere } from './address'
import { rich, say } from './texts'
import { eventOf, isSecret, senderOf, sentTo, toneOf, wordOf, type Sent, type Whole } from './data'

/** Rings that something falls into. They move only where nothing else happens. */
export const Rings = ({ size, live = false }: { size: number; live?: boolean }) => (
  <svg className={`rings${live ? ' live' : ''}`} style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))` }} viewBox="0 0 160 160" aria-hidden="true">
    <defs>
      <linearGradient id="r1" x2="1" y2="1"><stop stop-color="#ffb199" /><stop offset=".5" stop-color="#ff5c8a" /><stop offset="1" stop-color="#9b4dff" /></linearGradient>
      <linearGradient id="r2" x2="0" y2="1"><stop stop-color="#fff" /><stop offset="1" stop-color="#ffd3df" /></linearGradient>
      <radialGradient id="r3"><stop stop-color="#ff7aa2" stop-opacity=".55" /><stop offset="1" stop-color="#ff7aa2" stop-opacity="0" /></radialGradient>
    </defs>
    <circle cx="80" cy="92" r="66" fill="url(#r3)" />
    {[60, 45, 30].map((r, i) => <path key={r} className={`ring n${i}`} d={`M${80 - r} 88a${r} ${r} 0 0 0 ${2 * r} 0`} fill="none" stroke="url(#r1)" stroke-width={9 - i} stroke-linecap="round" opacity={0.35 + i * 0.3} />)}
    <g className="drop"><circle cx="80" cy="42" r="21" fill="url(#r1)" /><path d="M80 31v20M71.500 43.500 80 52l8.500-8.500" fill="none" stroke="url(#r2)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" /></g>
  </svg>
)

export const Method = ({ method }: { method: string }) => <span className={`method m-${['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method : 'OTHER'}`}>{method}</span>
export const Status = ({ status }: { status: number }) => <span className={`status ${toneOf(status)}`}><i />{status} {wordOf(status)}</span>

/** Shows a form as its fields, since browsers and small boards send those. */
function fieldsIn(whole: Whole): [string, string][] | null {
  if (!whole.text || !/x-www-form-urlencoded/i.test(whole.type ?? '')) return null
  return [...new URLSearchParams(whole.text)]
}

export function Body({ whole }: { whole: Whole }) {
  const [raw, setRaw] = useState(false)
  if (!whole.bytes) return <div className="empty-body"><Icon name="file" size={22} />{say('body.none')}</div>
  const json = whole.text === null ? undefined : jsonIn(whole.text)
  const fields = fieldsIn(whole)
  return (
    <section className="block">
      <header><h3>{say('body')}</h3><small>{say('body.size', { type: whole.type?.split(';')[0] ?? say('body.noType'), size: bytes(whole.bytes) })}</small><span className="space" />
        {(json || fields) && <button className="quiet" aria-pressed={raw} onClick={() => setRaw(!raw)}>{say(raw ? 'body.order' : 'body.raw')}</button>}
        {whole.text !== null && <CopyButton text={whole.text} />}</header>
      {whole.text === null ? <pre className="raw">{whole.hex!.replace(/(..)/g, '$1 ')}</pre>
        : json && !raw ? <Json value={json} />
        : fields && !raw ? <dl className="pairs">{fields.map(([n, v], i) => <div key={i}><dt>{n}</dt><dd>{v}</dd></div>)}</dl>
        : <pre className="raw">{whole.text}</pre>}
      {whole.cut && <p className="note"><Icon name="warning" size={14} />{say('body.cut')}</p>}
    </section>
  )
}

export function Headers({ whole }: { whole: Whole }) {
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set())
  useEffect(() => setShown(new Set()), [whole.id])
  return (
    <section className="block">
      <header><h3>{say('headers')}</h3><small>{whole.headers.length}</small><span className="space" /><CopyButton text={whole.headers.map(([n, v]) => `${n}: ${v}`).join('\n')} /></header>
      <dl className="pairs">{whole.headers.map(([n, v], i) => (
        <div key={i}><dt>{n}</dt><dd>{isSecret(n) && !shown.has(i) ? <button className="hidden" onClick={() => setShown(new Set([...shown, i]))}><span>••••••••••••</span><Icon name="eye" size={14} />{say('show')}</button> : v}</dd></div>
      ))}</dl>
    </section>
  )
}

/** Sends the same request to any address. The last ones stay for the next time. */
export function Again({ whole }: { whole: Whole }) {
  const [text, setText] = useState(sentTo()[0] ?? '')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { setSent(null); setProblem(null) }, [whole.id])
  const to = addressIn(text)
  const device = pi.device.name || say('again.device')
  const secrets = whole.headers.some(([n]) => isSecret(n))
  const go = async (e: Event) => {
    e.preventDefault()
    if (!to || busy || whole.cut) return
    setText(to.href)
    setBusy(true); setProblem(null); setSent(null)
    pi.keep('sentTo', [to.href, ...sentTo().filter((a) => a !== to.href)].slice(0, 6))
    try { setSent(await pi.ask<Sent>('again', { id: whole.id, url: to.href })) } catch (e) { setProblem(toPiError(e).message) } finally { setBusy(false) }
  }
  const earlier = async (e: MouseEvent) => {
    const all = sentTo()
    const n = await pi.menu(all.map((a) => ({ label: a, on: a === to?.href })), { x: e.clientX, y: e.clientY, title: say('again.sentBefore') })
    if (n !== null) setText(all[n]!)
  }
  return (
    <section className="again">
      <header><span className="again-sign"><Icon name="send" size={17} /></span><div><b>{say('again.title')}</b><small>{say('again.text')}</small></div></header>
      <form onSubmit={go}>
        <div className={`to${text && !to ? ' bad' : ''}`}><Icon name="link" size={16} /><input value={text} placeholder="http://localhost:3000/hook" aria-label={say('again.where')} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => setText(e.currentTarget.value)} />
          {sentTo().length > 1 && <button type="button" className="to-more" aria-label={say('again.before')} onClick={earlier}><i className="turn"><Icon name="chevron" size={13} /></i></button>}</div>
        <button className="main" disabled={!to || busy || whole.cut}>{busy ? <i className="spinner" /> : say('again.send')}</button>
      </form>
      <p className="to-note">{whole.cut ? <><Icon name="warning" size={14} />{say('again.cut')}</>
        : text && !to ? <><Icon name="warning" size={14} />{say('again.noAddress')}</>
        : to && !isHere(to) ? <><Icon name={secrets ? 'key' : 'globe'} size={14} /><span>{rich(secrets ? 'again.goesKeys' : 'again.goes', { device, host: <b>{to.host}</b> })}</span></>
        : <><Icon name="check" size={14} /><span>{pi.device.name ? rich('again.itself', { host: <b>localhost</b>, device }) : rich('again.itselfUnnamed', { host: <b>localhost</b> })}</span></>}</p>
      {sent && <div className={`result ${toneOf(sent.status)}`}><p><Status status={sent.status} /><small>{say('again.after', { ms: sent.ms })}</small></p>{sent.text && <pre className="raw">{sent.text}</pre>}</div>}
      {problem && <div className="result bad"><p><Icon name="warning" size={16} />{problem}.</p></div>}
    </section>
  )
}

const moment = dates({ dateStyle: 'medium', timeStyle: 'medium' })
export function Head({ whole }: { whole: Whole }) {
  const [sender, event] = [senderOf(whole.headers), eventOf(whole.headers)]
  return (
    <div className="about">
      <p><Method method={whole.method} />{sender && <b>{sender}</b>}{event && <span className="event">{event}</span>}</p>
      <h2>{whole.path}</h2>
      <p className="facts"><span><Icon name="clock" size={14} />{moment.format(whole.at)}</span><span><Icon name="globe" size={14} />{whole.from}</span><span>{rich('got', { what: <Status status={whole.status} /> })}</span></p>
    </div>
  )
}

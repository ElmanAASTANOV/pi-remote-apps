import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { dates, said } from 'kit/language'
import { CopyButton, Icon } from 'kit/parts'
import { save, sendReport, tellTo, testMessage, tryOut, usePast, type Now, type Uptime } from './data'
import { certOf, EVERY, everyOf, kindOf, KINDS, levelOf, long, nameOf, OFTEN, PARTS, partsOf, percent, placeOf, placesOf, pointsOf, since, speed, targetOf, told, toneOf, topOf, wordOf, type Cert, type Check, type Kind, type Level, type Levels, type Often, type Point, type Range, type Tone, type Watched } from './facts'
import { rich, say } from './texts'

/** A heart that beats while it watches. */
export const Heart = ({ size, live = false }: { size: number; live?: boolean }) => (
  <svg className={`heart${live ? ' live' : ''}`} style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))` }} viewBox="0 0 160 160" aria-hidden="true">
    <defs>
      <linearGradient id="h1" x2="1" y2="1"><stop stop-color="#7df0b4" /><stop offset=".5" stop-color="#1fae76" /><stop offset="1" stop-color="#0b6a66" /></linearGradient>
      <radialGradient id="h2"><stop stop-color="#4fe0a0" stop-opacity=".5" /><stop offset="1" stop-color="#4fe0a0" stop-opacity="0" /></radialGradient>
    </defs>
    <circle cx="80" cy="82" r="76" fill="url(#h2)" />
    <path className="heart-body" d="M80 130C52 110 32 91 32 67c0-16.500 12-28 27-28 8.700 0 16.300 4.200 21 11 4.700-6.800 12.300-11 21-11 15 0 27 11.500 27 28 0 24-20 43-48 63z" fill="url(#h1)" />
    <path className="heart-line" pathLength={1} d="M14 82h38l9-22 16 44 13-32 7 10h49" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
)
export const Sign = ({ tone, size = 20 }: { tone: Tone; size?: number }) => <span className={`sign ${tone}`} style={{ '--s': size }}><Icon name={tone === 'good' ? 'check' : tone === 'bad' ? 'close' : tone === 'warn' ? 'warning' : 'clock'} size={size * 0.7} /></span>
const MORE = { mail: 'M3 5h14v10.500H3zM3.500 5.500l6.500 5.200 6.500-5.200', bell: 'M5 13.500V9a5 5 0 0 1 10 0v4.500l1.500 1.500h-13zM8.500 17h3', pause: 'M7 5v10M13 5v10', pen: 'm4 16 .8-3.500 8.700-8.700 2.700 2.700-8.700 8.700zM11.800 5.500l2.700 2.700' }
/** Signs that the kit does not have. */
export const Extra = ({ name, size = 16 }: { name: keyof typeof MORE; size?: number }) => <svg style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))`, flex: 'none' }} viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width={1.7} stroke-linecap="round" stroke-linejoin="round"><path d={MORE[name]} /></svg>
export const Switch = ({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) => <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => { pi.buzz(); onChange(!on) }}><i /></button>

/** What sets the clock right, for the Terminal. */
const FIX = 'sudo timedatectl set-ntp true'
/** Says once for all of them that the clock is wrong, and what to do. */
export function Clock({ u }: { u: Uptime }) {
  if (!u.now?.clock && !u.apart) return null
  const how = u.apart ? say(`clock.${u.apart < 0 ? 'behind' : 'ahead'}${pi.device.phone ? 'Phone' : 'Computer'}`, { long: long(Math.abs(u.apart)) }) : say('clock.behind')
  return (
    <section className="clock" role="status">
      <Icon name="clock" size={20} />
      <div><b>{how}</b><p>{say('clock.fix')}</p></div>
      <div className="page-at"><code>{FIX}</code><CopyButton text={FIX} /></div>
    </section>
  )
}

const SHAPES: Record<Level, string> = { fast: 'M5 1a4 4 0 1 0 0 8a4 4 0 1 0 0-8z', slow: 'M5 .8 9.600 9H.4z', very: 'M1.200 1.200h7.600v7.600H1.200z' }
/** Each level has a shape of its own besides its color. */
export const Mark = ({ level }: { level: Level }) => <svg className={`mark ${level}`} viewBox="0 0 10 10" aria-hidden="true"><path d={SHAPES[level]} /></svg>
const second = dates({ hour: '2-digit', minute: '2-digit', second: '2-digit' })
/** The last answers, one bar each, in the color of how fast it was. Only those without an answer reach the top. */
export function Beats({ w, most }: { w: Watched; most: number }) {
  const some = w.beats.slice(-most)
  const top = Math.max(1, ...some.map((b) => b[1]))
  return <span className={`beats${w.paused ? ' off' : ''}`} aria-hidden="true">{Array.from({ length: most }, (_, i) => {
    const b = some[i - most + some.length]
    return <i key={i} className={!b ? 'none' : b[1] < 0 ? 'fail' : levelOf(b[1], w.levels)} style={{ height: !b ? '22%' : b[1] < 0 ? '100%' : `${Math.round(34 + 46 * Math.sqrt(b[1] / top))}%` }} title={b && say('beat', { time: second.format(b[0]), what: b[1] < 0 ? say('noAnswer') : told(b[1], w.levels) })} />
  })}</span>
}

const RANGES = (['last', 'day', 'week', 'quarter', 'year'] as const).map((range): [Range, string] => [range, say(`range.${range}`)])
function Chart({ points, label, levels }: { points: Point[]; label: string; levels: Levels }) {
  const [at, setAt] = useState<number | null>(null)
  const top = topOf(points)
  const x = (i: number) => (points.length < 2 ? 50 : (i / (points.length - 1)) * 100)
  const y = (ms: number) => 100 - (ms / top) * 100
  // A new line begins after each gap.
  const lines: string[] = []
  let open: string[] = []
  points.forEach((p, i) => {
    if (p.ms !== null) open.push(`${x(i).toFixed(2)} ${y(p.ms).toFixed(2)}`)
    if ((p.ms === null || i === points.length - 1) && open.length) { lines.push(open.length > 1 ? `M${open.join('L')}` : `M${open[0]}h.01`); open = [] }
  })
  const point = at === null ? null : points[at]
  const move = (e: PointerEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setAt(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - box.left) / box.width) * (points.length - 1)))))
  }
  const step = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!by) return
    e.preventDefault()
    setAt((n) => Math.max(0, Math.min(points.length - 1, (n ?? points.length) + by)))
  }
  if (!points.some((p) => p.part !== null)) return <p className="chart-none">{say('chart.none')}</p>
  const says = (p: Point) => (p.part === null ? say('chart.nobody') : p.ms === null ? say('noAnswer') : p.part < 1 ? say('chart.partly', { speed: told(p.ms, levels), percent: percent(p.part) }) : told(p.ms, levels))
  // The color changes where the line crosses into another level.
  const [slow, very] = levels.map((ms) => Math.max(0, y(ms)))
  const stops = ([['very', 0], ['very', very], ['slow', very], ['slow', slow], ['fast', slow], ['fast', 100]] as const)
  return (
    <div className="chart">
      <div className="scale" aria-hidden="true"><span>{speed(top)}</span><span>{speed(top / 2)}</span><span>0</span></div>
      <div className="plot" tabIndex={0} role="img" aria-label={point ? say('beat', { time: point.label, what: says(point) }) : label} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={step} onBlur={() => setAt(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <linearGradient id="levels" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">{stops.map(([level, at], i) => <stop key={i} className={level} offset={`${at}%`} />)}</linearGradient>
          <path className="grid" d="M0 0h100M0 50h100M0 100h100" />
          {levels.map((ms, i) => ms < top && <path key={ms} className={`from ${i ? 'very' : 'slow'}`} d={`M0 ${y(ms)}h100`} />)}
          {lines.map((d, i) => <path key={i} className="line" d={d} />)}
        </svg>
        {points.map((p, i) => p.part !== null && p.part < 1 && <i key={i} className={`miss${p.part > 0 ? ' some' : ''}`} style={{ left: `${x(i)}%` }} />)}
        {point && <><i className="cross" style={{ left: `${x(at!)}%` }} />{point.ms !== null && <i className={`dot ${levelOf(point.ms, levels)}`} style={{ left: `${x(at!)}%`, top: `${y(point.ms)}%` }} />}<span className="tip" style={{ left: `${x(at!)}%`, '--x': `${-x(at!)}%` }}><b>{says(point)}</b><small>{point.label}</small></span></>}
      </div>
      <div className="ends" aria-hidden="true"><span>{points[0]!.label}</span><span>{points.at(-1)!.label}</span></div>
      <ul className="legend">{([['fast', speed(levels[0])], ['slow', speed(levels[1])], ['very', speed(levels[1])]] as const).map(([level, speed]) => <li key={level}><Mark level={level} />{say(`upTo.${level}`, { speed })}</li>)}{points.some((p) => p.part !== null && p.part < 1) && <li><i className="miss" />{say('upTo.miss')}</li>}</ul>
    </div>
  )
}

const when = dates({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format
const date = dates({ day: 'numeric', month: 'short', year: 'numeric' })
const day = (seconds: number) => date.format(seconds * 1000)
/** Only for those that have one. */
function Certificate({ w, cert, now }: { w: Watched; cert: Cert | null; now: number }) {
  const says = certOf(w, cert, now)
  if (!says) return null
  const { tone, text, why, gone } = says
  return (
    <section className="block cert">
      <header><h3>{say('cert')}</h3><span className="space" /><span className={`chip ${tone}`}><Sign tone={tone} size={15} />{text}</span></header>
      {why && <p>{w.loose ? say('cert.loose', { why }) : why}</p>}
      {gone !== null && <div className={`life ${tone}`} aria-hidden="true"><i style={{ width: `${gone * 100}%` }} /></div>}
      <dl>
        <div><dt>{say('cert.validity')}</dt><dd>{cert ? say('cert.fromTo', { from: day(cert.begin), to: day(cert.end) }) : say('cert.until', { to: day(w.cert!) })}</dd></div>
        {cert && <div><dt>{say('cert.by')}</dt><dd>{cert.by ? said(cert.by) : say('cert.itself')}</dd></div>}
        {cert && cert.names.length > 0 && <div><dt>{say('cert.names', { n: cert.count })}</dt><dd>{cert.count > cert.names.length ? say('cert.andMore', { names: cert.names.join(', '), n: cert.count - cert.names.length }) : cert.names.join(', ')}</dd></div>}
      </dl>
    </section>
  )
}

/** All about one of them. */
export function Whole({ w, now }: { w: Watched; now: number }) {
  const past = usePast(w)
  const [range, setRange] = useState<Range>(pi.kept<Range>('range') ?? 'last')
  const last = w.beats.at(-1)
  const ms = last && last[1] >= 0 && !w.clock && w.state === 'up' ? last[1] : null
  const level = ms === null ? null : levelOf(ms, w.levels)
  return (
    <>
      {!w.paused && w.clock && <p className="why warn"><Icon name="clock" size={17} /><span><b>{say('clock.hides')}</b><small>{say('clock.hidesText')}</small></span></p>}
      {!w.paused && !w.clock && w.why && <p className={`why ${toneOf(w)}`}><Icon name="warning" size={17} /><span><b>{said(w.why)}</b><small>{w.state === 'down' ? say('downFor', { long: since(now - w.since), when: when(w.since) }) : say('countsSoon')}</small></span></p>}
      <dl className="tiles">
        <div><dt>{say('answersIn')}</dt><dd>{ms === null ? '–' : speed(ms)}{level && <span className="level"><Mark level={level} />{say(`level.${level}`)}</span>}</dd></div>
        {([['up.day', w.day], ['up.week', w.week], ['up.month', w.month]] as const).map(([name, part]) => <div key={name}><dt>{say(name)}</dt><dd>{percent(part)}</dd></div>)}
      </dl>
      <section className="block">
        <header><h3>{say('time')}</h3><span className="space" /><div className="pick" role="radiogroup" aria-label={say('range.from')}>{RANGES.map(([r, name]) => <button key={r} role="radio" aria-checked={r === range} onClick={() => { setRange(r); pi.keep('range', r) }}>{name}</button>)}</div></header>
        <Chart key={`${w.id}${range}`} points={pointsOf(range, w, past, now)} label={say('chart.label', { name: w.name })} levels={w.levels} />
      </section>
      <Certificate w={w} cert={past?.cert ?? null} now={now} />
      <section className="block">
        <header><h3>{say('outages')}</h3>{past && past.quarter !== null && <><span className="space" /><small>{say('up.quarter', { percent: percent(past.quarter) })}</small></>}</header>
        {!past ? <p className="wait"><i className="spinner" /></p> : past.falls.length ? <ul className="falls">{past.falls.toReversed().map(([from, to, why]) => <li key={from}><Sign tone={to ? 'plain' : 'bad'} size={20} /><span><b>{said(why)}</b><small>{when(from)}</small></span><em>{to ? long(to - from) : say('outages.still')}</em></li>)}</ul>
          : <p className="fine"><Sign tone="good" size={20} />{say(w.beats.length ? 'outages.never' : 'outages.unknown')}</p>}
      </section>
      <p className="facts"><span>{say('facts.every', { every: everyOf(w.every) })}</span>{w.word && <span>{say('facts.word', { word: w.word })}</span>}{w.status > 0 && <span>{say('facts.status', { status: w.status })}</span>}{w.loose && <span>{say('facts.any')}</span>}{w.kind === 'mail' && <span>{partsOf(w.mail)}</span>}{w.tell !== null && <span><Extra name="bell" size={14} />{w.tell ? say('facts.tells', { place: placeOf(w.tell) }) : say('facts.silent')}</span>}</p>
    </>
  )
}
export const Chip = ({ w }: { w: Watched }) => <span className={`chip ${toneOf(w)}`}><Sign tone={toneOf(w)} size={15} />{wordOf(w)}</span>

// ---- forms, the same on a computer and a phone

const EXAMPLES: Record<Kind, string> = { web: 'https://example.org', port: 'nas.local:445', ping: '192.168.1.1', mail: 'mail.example.org' }
const EMPTY: Check = { id: 0, name: '', kind: 'web', target: '', every: 60, tries: 2, status: 0, word: '', loose: false, mail: ['receive', 'send', 'read'], paused: false, tell: null }
type Place = 'all' | 'none' | 'else' | `at ${string}`
export function CheckForm({ old, now, done, close }: { old: Watched | null; now: Now; done: (id: number) => void; close: () => void }) {
  const [c, setC] = useState<Check>(() => (old ? { id: old.id, name: old.name, kind: old.kind, target: old.target, every: old.every, tries: old.tries, status: old.status, word: old.word, loose: old.loose, mail: old.mail.length ? old.mail : EMPTY.mail, paused: old.paused, tell: old.tell } : EMPTY))
  const [place, setPlace] = useState<Place>(!old || old.tell === null ? 'all' : old.tell ? `at ${old.tell}` : 'none')
  const [own, setOwn] = useState(old?.tell ?? '')
  // It goes by what was typed, until somebody chooses.
  const [chosen, setChosen] = useState(!!old)
  const [more, setMore] = useState(!!old && (old.status > 0 || !!old.word || old.loose || old.tries !== 2))
  const [busy, setBusy] = useState<'try' | 'save' | 'test' | null>(null)
  const [seen, setSeen] = useState<{ good: boolean; text: string; fix?: boolean } | null>(null)
  const set = (part: Partial<Check>) => { setSeen(null); setC({ ...c, ...part }) }
  const target = targetOf(c.target, c.kind)
  const tell = place === 'all' ? null : place === 'none' ? '' : place === 'else' ? own.trim() : place.slice(3)
  const ready: Check = { ...c, target, name: c.name.trim() || nameOf(target), tell }
  const complete = !!target && (c.kind !== 'mail' || c.mail.length > 0)
  const shown = chosen || c.target.trim() !== ''
  const run = async (what: 'try' | 'save' | 'test', job: () => Promise<void>) => {
    if (busy) return
    setBusy(what); setSeen(null)
    try { await job() } catch (e) { setSeen({ good: false, text: toPiError(e).message }) } finally { setBusy(null) }
  }
  const attempt = () => run('try', async () => { const s = await tryOut(ready); if (!s.clock && s.why?.includes('certificate')) setMore(true); setSeen(s.why ? { good: false, text: said(s.why), fix: s.clock } : { good: true, text: say('form.answered', { speed: told(s.ms, s.levels) }) }) })
  const keep = (e: Event) => { e.preventDefault(); void run('save', async () => { const { id } = await save(ready); pi.buzz(); done(id) }) }
  return (
    <form className="form" onSubmit={keep}>
      <h2>{old ? say('form.change', { name: old.name }) : say('form.new')}</h2>
      <label className="line"><span>{say('form.address')}</span><input autoFocus={!pi.device.phone || !old} value={c.target} placeholder={EXAMPLES[c.kind]} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => { const t = e.currentTarget.value; set({ target: t, ...(!chosen && { kind: kindOf(t || 'a.b') }) }) }} /></label>
      <div className="kinds" role="radiogroup" aria-label={say('form.how')}>{KINDS.map(([k, name, asks]) => <button type="button" key={k} role="radio" aria-checked={shown && k === c.kind} onClick={() => { setChosen(true); set({ kind: k }) }}>{k === 'mail' ? <Extra name="mail" /> : <Icon name={k === 'web' ? 'globe' : k === 'port' ? 'link' : 'send'} size={16} />}<b>{name}</b><small>{asks}</small></button>)}</div>
      {shown && c.kind === 'mail' && <div className="kinds parts" role="group" aria-label={say('form.mail')}>{PARTS.map(([p, name, about]) => { const on = c.mail.includes(p); return <button type="button" key={p} role="checkbox" aria-checked={on} onClick={() => { pi.buzz(); set({ mail: PARTS.map(([x]) => x).filter((x) => (x === p ? !on : c.mail.includes(x))) }) }}><i className="tick">{on && <Icon name="check" size={12} />}</i><b>{name}</b><small>{about}</small></button> })}</div>}
      <label className="line"><span>{say('form.name')}</span><input value={c.name} maxLength={60} placeholder={nameOf(target) || say('form.nameHint')} autocomplete="off" onInput={(e) => set({ name: e.currentTarget.value })} /></label>
      <label className="line"><span>{say('form.every')}</span><select value={c.every} onChange={(e) => set({ every: Number(e.currentTarget.value) })}>{(EVERY.some(([s]) => s === c.every) ? EVERY : [...EVERY, [c.every, everyOf(c.every)] as const]).map(([s, name]) => <option key={s} value={s}>{name}</option>)}</select></label>
      <label className="line"><span>{say('form.messages')}</span><select value={place} onChange={(e) => { setSeen(null); setPlace(e.currentTarget.value as Place) }}>
        <option value="all">{now.tell ? say('place.all', { place: placeOf(now.tell) }) : say('place.allNone')}</option>
        {placesOf([...now.all, ...(old ? [old] : [])]).map(([to, name]) => <option key={to} value={`at ${to}`}>{name === old?.name ? placeOf(to) : say('place.asFor', { place: placeOf(to), name })}</option>)}
        <option value="else">{say('place.else')}</option><option value="none">{say('place.none')}</option>
      </select></label>
      {place === 'else' && <div className="more"><label className="line"><span>{say('sendTo')}</span><input value={own} placeholder={say('sendTo.example')} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => { setSeen(null); setOwn(e.currentTarget.value) }} /></label><Ways /></div>}
      {tell && <button type="button" className="quiet test" disabled={!!busy} onClick={() => run('test', async () => { await testMessage(tell); setSeen({ good: true, text: say('test.sent') }) })}>{busy === 'test' ? <i className="spinner" /> : <Icon name="send" size={14} />}{say('test.message')}</button>}
      <button type="button" className="unfold" aria-expanded={more} onClick={() => setMore(!more)}><i><Icon name="chevron" size={13} /></i>{say('more')}</button>
      {more && <div className="more">
        <label className="line"><span>{say('form.tries')}</span><select value={c.tries} onChange={(e) => set({ tries: Number(e.currentTarget.value) })}>{[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{say('form.missing', { n })}</option>)}</select></label>
        {c.kind === 'web' && <>
          <label className="line"><span>{say('form.word')}</span><input value={c.word} maxLength={200} placeholder={say('form.wordHint')} autocomplete="off" onInput={(e) => set({ word: e.currentTarget.value })} /></label>
          <label className="line"><span>{say('form.status')}</span><input value={c.status || ''} inputMode="numeric" maxLength={3} placeholder={say('form.statusHint')} autocomplete="off" onInput={(e) => set({ status: Number(e.currentTarget.value.replace(/\D/g, '')) })} /></label>
        </>}
        {(c.kind === 'web' || c.kind === 'mail') && <div className="line"><span>{say('form.any')}<small>{say('form.anyText')}</small></span><Switch on={c.loose} label={say('form.any')} onChange={(loose) => set({ loose })} /></div>}
      </div>}
      {seen && <p className={`seen ${seen.good ? 'good' : 'bad'}`} role="status"><Sign tone={seen.good ? 'good' : 'bad'} size={20} /><span>{seen.fix ? rich('clock.run', { why: seen.text, command: <code>{FIX}</code> }) : seen.text}</span></p>}
      <footer><button type="button" className="second" disabled={!complete || !!busy} onClick={attempt}>{busy === 'try' ? <i className="spinner" /> : <Icon name="play" size={15} />}{say('form.try')}</button><span className="space" /><button type="button" className="second" onClick={close}>{say('cancel')}</button><button className="main" disabled={!complete || (place === 'else' && !tell) || !!busy}>{busy === 'save' && <i className="spinner" />}{say(old ? 'save' : 'form.watch')}</button></footer>
    </form>
  )
}

const Ways = () => <ul className="ways">{(['ntfy', 'chat', 'others'] as const).map((way) => <li key={way}>{rich(`ways.${way}`)}</li>)}</ul>

/** How often somebody hears how all of them did. */
function Report({ u, now }: { u: Uptime; now: Now }) {
  const [busy, setBusy] = useState(false)
  const [seen, setSeen] = useState<{ good: boolean; text: string } | null>(null)
  const places = now.tell || now.all.some((w) => w.tell)
  const send = async () => {
    setBusy(true); setSeen(null)
    try { await sendReport(now.report); setSeen({ good: true, text: say('test.sent') }) } catch (e) { setSeen({ good: false, text: toPiError(e).message }) } finally { setBusy(false) }
  }
  return (
    <>
      <h2>{say('report')}</h2>
      <p>{say('report.what')}</p>
      <label className="line"><span>{say('report.send')}</span><select value={now.report} disabled={!places && now.report === 'never'} onChange={(e) => { setSeen(null); void u.reportEvery(e.currentTarget.value as Often) }}>{OFTEN.map(([often, name]) => <option key={often} value={often}>{name}</option>)}</select></label>
      {!places ? <p>{say('report.nowhere')}</p> : now.report !== 'never' && <div className="line when"><small>{say(`report.${now.report}Text`)}</small><button type="button" className="quiet test" disabled={busy} onClick={() => void send()}>{busy ? <i className="spinner" /> : <Icon name="send" size={14} />}{say('report.now')}</button></div>}
      {seen && <p className={`seen ${seen.good ? 'good' : 'bad'}`} role="status"><Sign tone={seen.good ? 'good' : 'bad'} size={20} />{seen.text}</p>}
    </>
  )
}

/** Where messages go, and the page for others. */
export function Reach({ u, now, close }: { u: Uptime; now: Now; close: () => void }) {
  const [to, setTo] = useState(now.tell)
  const [busy, setBusy] = useState<'test' | 'save' | null>(null)
  const [seen, setSeen] = useState<{ good: boolean; text: string } | null>(null)
  const run = async (what: 'test' | 'save', job: () => Promise<unknown>, text: string) => {
    if (busy) return
    setBusy(what); setSeen(null)
    try { await job(); setSeen({ good: true, text }) } catch (e) { setSeen({ good: false, text: toPiError(e).message }) } finally { setBusy(null) }
  }
  const page = u.service?.addresses[0] ?? ''
  const changed = to.trim() !== now.tell
  const others = now.all.filter((w) => w.tell !== null).length
  return (
    <div className="form">
      <h2>{say('form.messages')}</h2>
      <p>{say('reach.what')} {others ? say('reach.butSome', { n: others }) : say('reach.forAll')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void run('save', () => tellTo(to), say(to.trim() ? 'reach.there' : others ? 'reach.onlyOwn' : 'reach.none')) }}>
        <label className="line"><span>{say('sendTo')}</span><input autoFocus={!pi.device.phone} value={to} placeholder={say('sendTo.example')} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => { setSeen(null); setTo(e.currentTarget.value) }} /></label>
        <Ways />
        {seen && <p className={`seen ${seen.good ? 'good' : 'bad'}`} role="status"><Sign tone={seen.good ? 'good' : 'bad'} size={20} />{seen.text}</p>}
        <footer><button type="button" className="second" disabled={!to.trim() || !!busy} onClick={() => run('test', () => testMessage(to.trim()), say('test.sent'))}>{busy === 'test' ? <i className="spinner" /> : <Icon name="send" size={15} />}{say('test.short')}</button><span className="space" /><button className="main" disabled={!changed || !!busy}>{busy === 'save' && <i className="spinner" />}{say('save')}</button></footer>
      </form>
      <Report u={u} now={now} />
      <h2>{say('page')}</h2>
      <div className="line"><span>{say('page.show')}<small>{say('page.text')}</small></span><Switch on={now.page} label={say('page.show')} onChange={(on) => void u.showPage(on)} /></div>
      {now.page && page && <div className="page-at"><Icon name="globe" size={15} /><code>{page}</code><CopyButton text={page} /><button className="quiet" onClick={() => void pi.service.address()}>{say('page.web')}</button></div>}
      <h2>{say('restart')}</h2>
      <p>{say('restart.text')}</p>
      <footer><span className="space" /><button className="second" onClick={close}>{say('close')}</button></footer>
    </div>
  )
}

/** Marks what comes over the page, so that Tab stays in it and Escape closes it. */
export function Dialog({ close, children }: { close: () => void; children: preact.ComponentChildren }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { box.current!.showModal(); box.current!.querySelector('input')?.focus() }, [])
  return <dialog ref={box} onCancel={(e) => { e.preventDefault(); close() }} onPointerDown={(e) => { if (e.target === e.currentTarget) close() }}><div>{children}</div></dialog>
}

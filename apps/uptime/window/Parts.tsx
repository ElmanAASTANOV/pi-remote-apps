import { useEffect, useRef, useState } from 'preact/hooks'
import { pi, toPiError } from 'kit'
import { CopyButton, Icon } from 'kit/parts'
import { save, tellTo, testMessage, tryOut, usePast, type Now, type Uptime } from './data'
import { certOf, EVERY, everyOf, kindOf, KINDS, long, nameOf, PARTS, percent, placeOf, placesOf, pointsOf, speed, targetOf, toneOf, topOf, wordOf, type Cert, type Check, type Kind, type Point, type Range, type Tone, type Watched } from './facts'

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
  const how = u.apart ? `${long(Math.abs(u.apart))} ${u.apart < 0 ? 'behind' : 'ahead of'} this ${pi.device.phone ? 'phone' : 'computer'}` : 'behind'
  return (
    <section className="clock" role="status">
      <Icon name="clock" size={20} />
      <div><b>The clock of your Pi is {how}</b><p>Until it is right, some certificates can’t be checked. To set it from the internet, run this in the Terminal:</p></div>
      <div className="page-at"><code>{FIX}</code><CopyButton text={FIX} /></div>
    </section>
  )
}

/** The last answers, one bar each. Those without an answer are red and reach the top. */
export function Beats({ w, most }: { w: Watched; most: number }) {
  const some = w.beats.slice(-most)
  const top = Math.max(1, ...some.map((b) => b[1]))
  return <span className={`beats${w.paused ? ' off' : ''}`} aria-hidden="true">{Array.from({ length: most }, (_, i) => {
    const b = some[i - most + some.length]
    return <i key={i} className={!b ? 'none' : b[1] < 0 ? 'fail' : ''} style={{ height: !b ? '22%' : b[1] < 0 ? '100%' : `${Math.round(34 + 46 * Math.sqrt(b[1] / top))}%` }} title={b && `${new Date(b[0]).toLocaleTimeString()}: ${b[1] < 0 ? 'no answer' : speed(b[1])}`} />
  })}</span>
}

const RANGES: [Range, string][] = [['last', 'Latest'], ['day', 'Day'], ['week', 'Week'], ['quarter', '3 months']]
function Chart({ points, label }: { points: Point[]; label: string }) {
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
  if (!points.some((p) => p.part !== null)) return <p className="chart-none">There is nothing from this time yet</p>
  const says = (p: Point) => (p.part === null ? 'nobody asked' : p.ms === null ? 'no answer' : `${speed(p.ms)}${p.part < 1 ? `, up ${percent(p.part)}` : ''}`)
  return (
    <div className="chart">
      <div className="scale" aria-hidden="true"><span>{speed(top)}</span><span>{speed(top / 2)}</span><span>0</span></div>
      <div className="plot" tabIndex={0} role="img" aria-label={point ? `${point.label}: ${says(point)}` : label} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={step} onBlur={() => setAt(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="grid" d="M0 0h100M0 50h100M0 100h100" />
          {lines.map((d, i) => <path key={i} className="line" d={d} />)}
        </svg>
        {points.map((p, i) => p.part !== null && p.part < 1 && <i key={i} className={`miss${p.part > 0 ? ' some' : ''}`} style={{ left: `${x(i)}%` }} />)}
        {point && <><i className="cross" style={{ left: `${x(at!)}%` }} />{point.ms !== null && <i className="dot" style={{ left: `${x(at!)}%`, top: `${y(point.ms)}%` }} />}<span className="tip" style={{ left: `${x(at!)}%`, '--x': `${-x(at!)}%` }}><b>{says(point)}</b><small>{point.label}</small></span></>}
      </div>
      <div className="ends" aria-hidden="true"><span>{points[0]!.label}</span><span>{points.at(-1)!.label}</span></div>
    </div>
  )
}

const when = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
/** Only for those that have one. */
function Certificate({ w, cert, now }: { w: Watched; cert: Cert | null; now: number }) {
  const says = certOf(w, cert, now)
  if (!says) return null
  const { tone, text, why, gone } = says
  return (
    <section className="block cert">
      <header><h3>Certificate</h3><span className="space" /><span className={`chip ${tone}`}><Sign tone={tone} size={15} />{text}</span></header>
      {why && <p>{why}{w.loose && '. You chose to take any certificate, so it counts as up'}</p>}
      {gone !== null && <div className={`life ${tone}`} aria-hidden="true"><i style={{ width: `${gone * 100}%` }} /></div>}
      <dl>
        <div><dt>Valid</dt><dd>{cert ? `${day(cert.begin)} to ${day(cert.end)}` : `Until ${day(w.cert!)}`}</dd></div>
        {cert && <div><dt>Issued by</dt><dd>{cert.by || 'Itself, so nobody else vouches for it'}</dd></div>}
        {cert && cert.names.length > 0 && <div><dt>{cert.count === 1 ? 'For the name' : 'For the names'}</dt><dd>{cert.names.join(', ')}{cert.count > cert.names.length && ` and ${cert.count - cert.names.length} more`}</dd></div>}
      </dl>
    </section>
  )
}

/** All about one of them. */
export function Whole({ w, now }: { w: Watched; now: number }) {
  const past = usePast(w)
  const [range, setRange] = useState<Range>(pi.kept<Range>('range') ?? 'last')
  const last = w.beats.at(-1)
  return (
    <>
      {!w.paused && w.clock && <p className="why warn"><Icon name="clock" size={17} /><span><b>Its certificate can’t be checked until the clock is right</b><small>It does not count as down for this. Uptime asks again every minute</small></span></p>}
      {!w.paused && !w.clock && w.why && <p className={`why ${toneOf(w)}`}><Icon name="warning" size={17} /><span><b>{w.why}</b><small>{w.state === 'down' ? `Down for ${long(now - w.since)}, since ${when(w.since)}` : 'It counts as down if the next answers are missing too'}</small></span></p>}
      <dl className="tiles">
        <div><dt>Answers in</dt><dd>{last && last[1] >= 0 && !w.clock && w.state === 'up' ? speed(last[1]) : '–'}</dd></div>
        {([['24 hours', w.day], ['7 days', w.week], ['30 days', w.month]] as const).map(([name, part]) => <div key={name}><dt>Up in {name}</dt><dd>{percent(part)}</dd></div>)}
      </dl>
      <section className="block">
        <header><h3>Time to answer</h3><span className="space" /><div className="pick" role="radiogroup" aria-label="From when">{RANGES.map(([r, name]) => <button key={r} role="radio" aria-checked={r === range} onClick={() => { setRange(r); pi.keep('range', r) }}>{name}</button>)}</div></header>
        <Chart key={`${w.id}${range}`} points={pointsOf(range, w, past, now)} label={`How long ${w.name} takes to answer`} />
      </section>
      <Certificate w={w} cert={past?.cert ?? null} now={now} />
      <section className="block">
        <header><h3>Outages</h3>{past && past.quarter !== null && <><span className="space" /><small>Up {percent(past.quarter)} in 90 days</small></>}</header>
        {!past ? <p className="wait"><i className="spinner" /></p> : past.falls.length ? <ul className="falls">{past.falls.toReversed().map(([from, to, why]) => <li key={from}><Sign tone={to ? 'plain' : 'bad'} size={20} /><span><b>{why}</b><small>{when(from)}</small></span><em>{to ? long(to - from) : 'still down'}</em></li>)}</ul>
          : <p className="fine"><Sign tone="good" size={20} />{w.beats.length ? 'It was never down since you added it' : 'Nothing is known yet'}</p>}
      </section>
      <p className="facts"><span>Asked every {everyOf(w.every)}</span>{w.word && <span>Has to contain “{w.word}”</span>}{w.status > 0 && <span>Has to answer with {w.status}</span>}{w.loose && <span>Takes any certificate</span>}{w.kind === 'mail' && <span>{PARTS.filter(([p]) => w.mail.includes(p)).map(([, name], i) => (i ? name.toLowerCase() : name)).join(', ')}</span>}{w.tell !== null && <span><Extra name="bell" size={14} />{w.tell ? `Messages go to ${placeOf(w.tell)}` : 'Sends no messages'}</span>}</p>
    </>
  )
}
export const Chip = ({ w }: { w: Watched }) => <span className={`chip ${toneOf(w)}`}><Sign tone={toneOf(w)} size={15} />{wordOf(w)}</span>

// ---- forms, the same on a computer and a phone

const EXAMPLES: Record<Kind, string> = { web: 'https://example.org', port: 'nas.local:445', ping: '192.168.1.1', mail: 'mail.example.org' }
const ASKS: Record<Kind, string> = { web: 'Does the page come?', port: 'Does it take a connection?', ping: 'Is the device there?', mail: 'Does it take and show mail?' }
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
  const attempt = () => run('try', async () => { const s = await tryOut(ready); if (!s.clock && s.why?.includes('certificate')) setMore(true); setSeen(s.why ? { good: false, text: s.why, fix: s.clock } : { good: true, text: `It answered after ${speed(s.ms)}` }) })
  const keep = (e: Event) => { e.preventDefault(); void run('save', async () => { const { id } = await save(ready); pi.buzz(); done(id) }) }
  return (
    <form className="form" onSubmit={keep}>
      <h2>{old ? `Change ${old.name}` : 'What do you want to watch?'}</h2>
      <label className="line"><span>Address</span><input autoFocus={!pi.device.phone || !old} value={c.target} placeholder={EXAMPLES[c.kind]} inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => { const t = e.currentTarget.value; set({ target: t, ...(!chosen && { kind: kindOf(t || 'a.b') }) }) }} /></label>
      <div className="kinds" role="radiogroup" aria-label="How to ask">{KINDS.map(([k, name]) => <button type="button" key={k} role="radio" aria-checked={shown && k === c.kind} onClick={() => { setChosen(true); set({ kind: k }) }}>{k === 'mail' ? <Extra name="mail" /> : <Icon name={k === 'web' ? 'globe' : k === 'port' ? 'link' : 'send'} size={16} />}<b>{name}</b><small>{ASKS[k]}</small></button>)}</div>
      {shown && c.kind === 'mail' && <div className="kinds parts" role="group" aria-label="What the mail server does">{PARTS.map(([p, name, about]) => { const on = c.mail.includes(p); return <button type="button" key={p} role="checkbox" aria-checked={on} onClick={() => { pi.buzz(); set({ mail: PARTS.map(([x]) => x).filter((x) => (x === p ? !on : c.mail.includes(x))) }) }}><i className="tick">{on && <Icon name="check" size={12} />}</i><b>{name}</b><small>{about}</small></button> })}</div>}
      <label className="line"><span>Name</span><input value={c.name} maxLength={60} placeholder={nameOf(target) || 'My website'} autocomplete="off" onInput={(e) => set({ name: e.currentTarget.value })} /></label>
      <label className="line"><span>Ask every</span><select value={c.every} onChange={(e) => set({ every: Number(e.currentTarget.value) })}>{(EVERY.some(([s]) => s === c.every) ? EVERY : [...EVERY, [c.every, everyOf(c.every)] as const]).map(([s, name]) => <option key={s} value={s}>{name}</option>)}</select></label>
      <label className="line"><span>Messages</span><select value={place} onChange={(e) => { setSeen(null); setPlace(e.currentTarget.value as Place) }}>
        <option value="all">{now.tell ? `As for all: ${placeOf(now.tell)}` : 'As for all: none set up yet'}</option>
        {placesOf([...now.all, ...(old ? [old] : [])]).map(([to, name]) => <option key={to} value={`at ${to}`}>{placeOf(to)}{name === old?.name ? '' : `, as for ${name}`}</option>)}
        <option value="else">Another address…</option><option value="none">None</option>
      </select></label>
      {place === 'else' && <div className="more"><label className="line"><span>Send to</span><input value={own} placeholder="https://ntfy.sh/a-name-nobody-guesses" inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => { setSeen(null); setOwn(e.currentTarget.value) }} /></label><Ways /></div>}
      {tell && <button type="button" className="quiet test" disabled={!!busy} onClick={() => run('test', async () => { await testMessage(tell); setSeen({ good: true, text: 'It is on its way. Did it arrive?' }) })}>{busy === 'test' ? <i className="spinner" /> : <Icon name="send" size={14} />}Send a test message</button>}
      <button type="button" className="unfold" aria-expanded={more} onClick={() => setMore(!more)}><i><Icon name="chevron" size={13} /></i>More</button>
      {more && <div className="more">
        <label className="line"><span>Counts as down after</span><select value={c.tries} onChange={(e) => set({ tries: Number(e.currentTarget.value) })}>{[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n === 1 ? '1 missing answer' : `${n} missing answers`}</option>)}</select></label>
        {c.kind === 'web' && <>
          <label className="line"><span>Page has to contain</span><input value={c.word} maxLength={200} placeholder="Anything" autocomplete="off" onInput={(e) => set({ word: e.currentTarget.value })} /></label>
          <label className="line"><span>Right status</span><input value={c.status || ''} inputMode="numeric" maxLength={3} placeholder="200 to 299" autocomplete="off" onInput={(e) => set({ status: Number(e.currentTarget.value.replace(/\D/g, '')) })} /></label>
        </>}
        {(c.kind === 'web' || c.kind === 'mail') && <div className="line"><span>Take any certificate<small>For a device at home that made its own</small></span><Switch on={c.loose} label="Take any certificate" onChange={(loose) => set({ loose })} /></div>}
      </div>}
      {seen && <p className={`seen ${seen.good ? 'good' : 'bad'}`} role="status"><Sign tone={seen.good ? 'good' : 'bad'} size={20} /><span>{seen.text}{seen.fix && <>. To set it right, run <code>{FIX}</code> in the Terminal</>}</span></p>}
      <footer><button type="button" className="second" disabled={!complete || !!busy} onClick={attempt}>{busy === 'try' ? <i className="spinner" /> : <Icon name="play" size={15} />}Try it</button><span className="space" /><button type="button" className="second" onClick={close}>Cancel</button><button className="main" disabled={!complete || (place === 'else' && !tell) || !!busy}>{busy === 'save' && <i className="spinner" />}{old ? 'Save' : 'Watch it'}</button></footer>
    </form>
  )
}

const Ways = () => <ul className="ways"><li><b>ntfy</b>Get its free app, follow a name that nobody guesses, and put it after https://ntfy.sh/</li><li><b>Discord, Slack</b>Paste the address of a webhook of your channel</li><li><b>Others</b>Get the message as plain text with a POST</li></ul>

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
      <h2>Messages</h2>
      <p>Get a message when a service goes down, when it is back, and 14 days before a certificate ends. {others ? `This is for all but the ${others === 1 ? 'one service that has a choice of its own' : `${others} services that have a choice of their own`}.` : 'This is for all services. Each one can also have an address of its own, where you change it.'}</p>
      <form onSubmit={(e) => { e.preventDefault(); void run('save', () => tellTo(to), to.trim() ? 'Messages go there from now on' : others ? 'Only services with an address of their own send messages now' : 'You get no messages now') }}>
        <label className="line"><span>Send to</span><input autoFocus={!pi.device.phone} value={to} placeholder="https://ntfy.sh/a-name-nobody-guesses" inputMode="url" spellcheck={false} autocomplete="off" autocapitalize="off" onInput={(e) => { setSeen(null); setTo(e.currentTarget.value) }} /></label>
        <Ways />
        {seen && <p className={`seen ${seen.good ? 'good' : 'bad'}`} role="status"><Sign tone={seen.good ? 'good' : 'bad'} size={20} />{seen.text}</p>}
        <footer><button type="button" className="second" disabled={!to.trim() || !!busy} onClick={() => run('test', () => testMessage(to.trim()), 'It is on its way. Did it arrive?')}>{busy === 'test' ? <i className="spinner" /> : <Icon name="send" size={15} />}Send a test</button><span className="space" /><button className="main" disabled={!changed || !!busy}>{busy === 'save' && <i className="spinner" />}Save</button></footer>
      </form>
      <h2>Status page</h2>
      <div className="line"><span>Show a page to others<small>Everybody in your network can see the names, and which ones are up. No addresses</small></span><Switch on={now.page} label="Show a page to others" onChange={(on) => void u.showPage(on)} /></div>
      {now.page && page && <div className="page-at"><Icon name="globe" size={15} /><code>{page}</code><CopyButton text={page} /><button className="quiet" onClick={() => void pi.service.address()}>Web address…</button></div>}
      <h2>After a restart</h2>
      <p>It watches again by itself if “Start with the device” is on for Uptime in the Service Manager.</p>
      <footer><span className="space" /><button className="second" onClick={close}>Close</button></footer>
    </div>
  )
}

/** Marks what comes over the page, so that Tab stays in it and Escape closes it. */
export function Dialog({ close, children }: { close: () => void; children: preact.ComponentChildren }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => { box.current!.showModal(); box.current!.querySelector('input')?.focus() }, [])
  return <dialog ref={box} onCancel={(e) => { e.preventDefault(); close() }} onPointerDown={(e) => { if (e.target === e.currentTarget) close() }}><div>{children}</div></dialog>
}

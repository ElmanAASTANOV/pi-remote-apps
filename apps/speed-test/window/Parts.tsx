import { useEffect, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, count, dates, digits } from 'kit/language'
import { Icon } from 'kit/parts'
import { diskLevel, ENOUGH, levelOf, mbit, NEEDS, ownReads, placeOf, placeOfSmall, signalOf, slowPart, type DiskResult, type Kind, type Test } from './facts'
import { Count, Gauge, type Mark } from './Gauge'
import { choose as chooseServer, flip, keyOf, look, partsOf, serverOf, start, stop, useRun, type Part, type Step } from './run'
import { load, PATH, remove, rename, useBook } from './tests'
import { say } from './texts'

export const device = pi.device.name || 'Pi'
const day = dates({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const whenOf = (t: Test) => day.format(Date.parse(t.at))
const short = (n: number) => (n < 10 ? digits(n, 1) : count(Math.round(n)))
export const mbits = (n: number) => say('unit.mbit', { n: short(n) as never })
export const mbs = (n: number) => say('unit.mb', { n: short(n) as never })

export function useSpeed() {
  const run = useRun(), book = useBook()
  const [chosen, choose] = useState<string | null>(null)
  useEffect(() => {
    void look()
    load()
    return pi.onFront(() => { load(); if (!run.about) void look() })
  }, [])
  const running = run.step !== null
  const { tests } = book
  const failed = Object.keys(run.problems).length > 0
  // After a test of which nothing worked, its reasons show and not some older numbers.
  const latest = failed && !run.now.internet && !run.now.home && !run.now.disks ? null : (tests[0] ?? null)
  const shown = running ? null : chosen ? (tests.find((t) => t.at === chosen) ?? latest) : latest
  const test: Partial<Test> = running ? run.now : (shown ?? {})
  const isNew = running || (!chosen && failed) || shown?.at === tests[0]?.at
  const older = running ? tests : shown ? tests.slice(tests.indexOf(shown) + 1) : tests
  const parts = run.about ? partsOf(run.about).filter((p) => !run.off.includes(p)) : []
  const go = async () => {
    if (run.about && !parts.length) return pi.tell(say('nothingChosen'), { bad: true })
    choose(null)
    pi.buzz()
    await start()
  }
  return { ...run, ...book, trouble: run.trouble ?? book.trouble, running, shown, test, older, parts, go, stop, choose, problems: isNew ? run.problems : {} }
}
export type Speed = ReturnType<typeof useSpeed>

const nameOf = (kind: Kind) => say(kind)
export const headlineOf = (s: Speed) => {
  if (s.running) return s.stopping ? say('stopping') : say(`step.${s.step!.is}`)
  if (!s.shown) return say('first', { device })
  const slow = slowPart(s.shown)
  return slow.is === 'disk' ? say(slow.kind === 'card' ? 'slow.card' : 'slow.disk') : say(`slow.${slow.is}`)
}

/** What to know at this moment. A disk does not mind who uses the internet. */
export const hintOf = (s: Speed) => (!s.running ? say('first.text') : ['internet', 'home'].includes(s.step!.part) ? say('running') : '\u00a0')

export const StartButton = ({ s, wide }: { s: Speed; wide?: boolean }) => s.running
  ? <button className={`stop${wide ? ' wide' : ''}`} disabled={s.stopping} onClick={s.stop}><Icon name="stop" size={wide ? 20 : 15} />{say(s.stopping ? 'stopping' : 'stop')}</button>
  : <button className={`go${wide ? ' wide' : ''}`} id="start" disabled={!s.about && !s.trouble} onClick={() => void s.go()}><Icon name="play" size={wide ? 20 : 15} />{say(s.tests.length ? 'again' : 'start')}</button>

/** What the next test does, and what it costs. All can be left out. */
export function Choices({ s }: { s: Speed }) {
  const { about } = s
  if (!about) return null
  const one = (part: Part, name: string, cost: string, can = true) => {
    const on = can && !s.off.includes(part)
    return <button key={part} role="checkbox" className="choice" aria-checked={on} disabled={!can || s.running} onClick={() => flip(part)}><i className="tick">{on && <Icon name="check" size={13} />}</i><span><b>{name}</b><small>{cost}</small></span></button>
  }
  return (
    <div className="choices" role="group" aria-label={say('parts')}>
      {one('internet', say('internet'), say('cost.internet', { size: bytes(about.most.down + about.most.up) }))}
      {one('home', say('home'), say('cost.home'))}
      {about.disks.map((d) => one(d.at, diskName(d.at, d.kind, about.disks), d.locked ? say('cost.locked') : d.writable ? say('cost.disk', { size: bytes(about.most.disk) }) : say('cost.denied'), d.writable && !d.locked))}
    </div>
  )
}
/** Where it stands. Cloudflare has servers in most large cities, and the nearest one answers. */
const CITIES = ['amsterdam', 'atlanta', 'belgrade', 'chicago', 'frankfurt', 'london', 'losAngeles', 'newYork', 'prague', 'rome', 'tokyo'] as const
const cityOf = (id: string) => { const city = CITIES.find((c) => c === id); return city ? say(`city.${city}`) : id === 'cloudflare' ? 'Cloudflare' : id }
/** Which server the internet test uses, who sees the address of the user, and a menu to choose another one. */
export function ServerChoice({ s }: { s: Speed }) {
  if (!s.about || s.off.includes('internet')) return null
  const { servers } = s.about, chosen = serverOf(s)
  const open = async (e: MouseEvent) => {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const n = await pi.menu([{ label: say('nearest'), on: !chosen }, null, ...servers.map((x) => ({ label: x.id === 'cloudflare' ? say('city.many', { by: x.by }) : `${cityOf(x.id)} · ${x.by}`, on: x === chosen }))], { x: box.left, y: box.bottom + 4, title: say('server') })
    // The line in the menu counts too.
    if (n !== null) chooseServer(n === 0 ? null : (servers[n - 2]?.id ?? null))
  }
  return (
    <div className="server">
      <button className="pick" aria-haspopup="menu" disabled={s.running} onClick={(e) => void open(e)}><small>{say('server')}</small><b>{chosen ? cityOf(chosen.id) : say('nearest')}</b><Icon name="chevron" size={12} /></button>
      <p><Icon name="shield" size={14} /><span>{chosen ? say('privacy', { server: chosen.host, by: chosen.by }) : say('privacy.nearest', { n: servers.length })}</span></p>
    </div>
  )
}
/** Two of the same kind go by the name of their folder. */
const diskName = (at: string, kind: Kind, all: { at: string; kind: Kind }[]) => (all.filter((d) => d.kind === kind).length > 1 && at !== '/' ? (at.split('/').at(-1) ?? at) : nameOf(kind))

// ---- the gauges

const NET: Mark[] = [['scale.music', ENOUGH.music], ['scale.video', ENOUGH.video], ['scale.fourK', ENOUGH.fourK], ['scale.files', ENOUGH.files]].map(([name, at]) => ({ at: placeOf(at as number), name: say(name as 'scale.music') }))
const enough = (at: number): Mark[] => [{ at, name: say('scale.pi') }]
/** What the needle shows in each step, and the marks around it. */
const DIALS: Record<string, { name: string; unit: (n: number) => string; place: (n: number) => number; marks: Mark[] }> = {
  down: { name: say('download'), unit: mbits, place: placeOf, marks: NET },
  up: { name: say('upload'), unit: mbits, place: placeOf, marks: NET },
  home: { name: say('toHere'), unit: mbits, place: placeOf, marks: NET },
  write: { name: say('write'), unit: mbs, place: (n) => placeOf(mbit(n)), marks: enough(placeOf(mbit(NEEDS.write))) },
  read: { name: say('read'), unit: mbs, place: (n) => placeOf(mbit(n)), marks: enough(placeOf(mbit(NEEDS.write))) },
  smallWrite: { name: say('small'), unit: (n) => say('unit.files', { n: count(Math.round(n)) as never }), place: placeOfSmall, marks: enough(placeOfSmall(NEEDS.smallWrite)) },
  smallRead: { name: say('small'), unit: (n) => say('unit.files', { n: count(Math.round(n)) as never }), place: placeOfSmall, marks: enough(placeOfSmall(NEEDS.smallRead)) },
}
/** Each step has a color of its own, the same one while it runs and in its result. */
const hueOf = (is: string) => `hue-${({ near: 'down', delay: 'down', smallWrite: 'small', smallRead: 'small' } as Record<string, string>)[is] ?? is}`
/** One large gauge, and beside it what comes and what is done. It is there while a test runs, and before the first one. */
export function Stage({ s }: { s: Speed }) {
  const now = s.running && s.step!.part ? s.step! : null
  const nameOfPart = (part: Part) => (part === 'internet' && s.server ? `${say(part)} · ${cityOf(s.server)}` : part === 'internet' || part === 'home' ? say(part) : ((d) => (d ? diskName(d.at, d.kind, s.about!.disks) : part))(s.about?.disks.find((d) => d.at === part)))
  const steps = s.parts.flatMap((part): Step[] => (part === 'internet' ? (['down', 'up'] as const) : part === 'home' ? (['home'] as const) : (['write', 'read', 'smallRead'] as const)).map((is) => ({ part, is })))
  const same = (step: Step) => !!now && now.part === step.part && (now.is === step.is || ((now.is === 'near' || now.is === 'delay') && step.is === 'down') || (now.is === 'smallWrite' && step.is === 'smallRead'))
  const at = steps.findIndex(same)
  const dial = DIALS[now?.is ?? ''] ?? DIALS[steps[0]?.is ?? 'down']!
  const [wakes, wake] = useState(false)
  useEffect(() => {
    if (!s.running) return
    wake(true)
    const timer = setTimeout(() => wake(false), 480)
    return () => { clearTimeout(timer); wake(false) }
  }, [s.running])
  if (!steps.length) return null
  const arrived = !!now && s.speed !== null && s.reached[keyOf(now.part, now.is)] !== undefined
  return (
    <section className={`stage${now ? ` ${hueOf(now.is)}` : steps[0] ? ` ${hueOf(steps[0].is)}` : ''}`}>
      <div className="dial">
        <Gauge large busy={s.running && s.speed === null && !wakes} wakes={wakes && s.speed === null} flows={s.speed !== null && !arrived} arrived={arrived} place={s.speed === null ? null : dial.place(s.speed)} marks={dial.marks} />
        <p className={`number${arrived ? ' arrived' : ''}`}><b>{s.speed === null ? '–' : <Count key={now ? keyOf(now.part, now.is) : ''} value={s.speed} say={dial.unit} />}</b><small>{now ? `${nameOfPart(now.part)} · ${dial.name}` : ' '}</small></p>
      </div>
      <ol className={`steps${at >= 0 ? ' on' : ''}`} style={{ '--at': Math.max(at, 0) }} aria-label={say('steps')}>
        {steps.map((step, i) => {
          const reached = s.reached[keyOf(step.part, step.is)], failed = step.part in s.problems, done = s.running && (reached !== undefined || i < at)
          const { name, unit } = DIALS[step.is]!
          return <li key={keyOf(step.part, step.is)} className={`${hueOf(step.is)}${i === at ? ' now' : done ? ' done' : ''}`} aria-current={i === at ? 'step' : undefined}><i>{failed ? <Icon name="warning" size={14} /> : done && i !== at ? <Icon name="check" size={13} /> : i + 1}</i><span><b>{name}</b><small>{nameOfPart(step.part)}</small></span><em>{failed ? '' : reached !== undefined ? unit(reached) : ''}</em></li>
        })}
      </ol>
    </section>
  )
}

// ---- what came of it

/** The needles start one after the other, in ms. */
const APART = 110
interface Way { is: string; value: number | undefined; before: number | undefined }
function Small({ is, value, before, wait }: Way & { wait: number }) {
  const { name, unit, place, marks } = DIALS[is]!
  const past = value !== undefined && before !== undefined && unit(before) !== unit(value) ? before : undefined
  return <li className={hueOf(is)}><Gauge place={value === undefined ? null : place(value)} past={past === undefined ? undefined : place(past)} marks={marks} wait={wait} /><b>{value === undefined ? '–' : <Count value={value} say={unit} wait={wait} />}</b><span>{name}</span><small>{past === undefined ? ' ' : say('before', { value: unit(past) })}</small></li>
}
function Card({ s, part, title, note, verdict, hints, ways, slow, bad, nth }: { /** Which gauge of all is its first one. */ nth: number; s: Speed; part: Part; title: string; note?: string | null | undefined; verdict: string | null; hints: (string | null | undefined | false)[]; ways: Way[]; slow: boolean; bad?: boolean }) {
  const problem = s.problems[part]
  return (
    <section className={`part${slow ? ' slow' : ''}${ways.length > 1 ? ' two' : ''}`} style={{ '--nth': nth }} aria-label={title}>
      <header><h2>{title}</h2>{slow && <em className="tag"><Icon name="warning" size={12} />{say('slow.tag')}</em>}{note && <small>{note}</small>}</header>
      <ul>{ways.map((w, n) => <Small key={w.is} {...w} wait={(nth + n) * APART} />)}</ul>
      {problem ? <p className="verdict bad"><Icon name="warning" size={15} />{problem}</p> : verdict && <p className={`verdict${bad ? ' bad' : ''}`}>{verdict}</p>}
      {(hints.filter(Boolean) as string[]).map((h) => <p key={h} className="hint">{h}</p>)}
    </section>
  )
}
export function Results({ s }: { s: Speed }) {
  const { internet, home, wifi, disks = [] } = s.test
  if (s.running || (!s.shown && !Object.keys(s.problems).length)) return <Stage s={s} />
  const slow = s.shown ? slowPart(s.shown) : { is: 'nothing' as const }
  const past = {
    internet: s.older.find((t) => t.internet && t.internet.server === internet?.server)?.internet, home: s.older.find((t) => t.home)?.home,
    disk: (at: string) => s.older.flatMap((t) => t.disks ?? []).find((d) => d.at === at),
  }
  const shows = (part: Part, has: unknown) => !!has || part in s.problems
  const all: { at: string; kind: Kind; is?: DiskResult }[] = [
    ...(s.about?.disks ?? []).filter((d) => shows(d.at, disks.some((r) => r.at === d.at))),
    ...disks.filter((r) => !s.about?.disks.some((d) => d.at === r.at)),
  ].map((d) => { const is = disks.find((r) => r.at === d.at); return { at: d.at, kind: is?.kind ?? d.kind, ...(is && { is }) } })
  const signal = wifi && wifi.signal !== null ? say(`signal.${signalOf(wifi.signal)}`) : null
  return (
    <div className="parts">
      {shows('internet', internet) && <Card nth={0} s={s} part="internet" title={say('internet')} note={internet?.server && cityOf(internet.server)} slow={slow.is === 'internet' || (slow.is === 'wifi' && !home)} verdict={internet ? say(`level.${levelOf(internet.download)}`) : null}
        hints={[internet && say('delay', { ms: short(internet.delay) }), internet && internet.delay > 100 && say('hint.delay'), internet?.busy && say('hint.busyNet'), !shows('home', home) && signal]}
        ways={[{ is: 'down', value: internet?.download, before: past.internet?.download }, { is: 'up', value: internet?.upload, before: past.internet?.upload }]} />}
      {shows('home', home) && <Card nth={2} s={s} part="home" title={say('home')} slow={slow.is === 'home' || slow.is === 'wifi'} verdict={home ? say(`level.${levelOf(home.speed)}`) : null}
        hints={[home && home.delay !== null && say('delay', { ms: short(home.delay) }), signal, home && (home.way === 'vpn' ? say('hint.vpn') : say(home.busy ? 'hint.busy' : 'hint.ssh'))]}
        ways={[{ is: 'home', value: home?.speed, before: past.home?.speed }]} />}
      {all.map(({ at, kind, is }, n) => {
        const level = is && diskLevel(is), old = past.disk(at)
        return <Card key={at} nth={3 + n * 2} s={s} part={at} title={diskName(at, kind, all)} note={is?.name} slow={slow.is === 'disk' && slow.at === at} bad={level === 'slow'} verdict={level ? (level === 'slow' ? say(kind === 'card' ? 'disk.slowCard' : 'disk.slowDisk') : say(`disk.${level}`)) : null}
          hints={[is && say('hint.small', { write: count(is.smallWrite), read: count(is.smallRead), needWrite: count(NEEDS.smallWrite), needRead: count(NEEDS.smallRead) }), is && is.smallRead < NEEDS.smallRead && ownReads(is) >= NEEDS.smallRead && say('hint.busyDisk')]}
          ways={[{ is: 'write', value: is?.write, before: old?.write }, { is: 'read', value: is?.read, before: old?.read }]} />
      })}
    </div>
  )
}

// ---- earlier tests

/** What a test was for, in the words of the user. It is saved when they leave the field. */
export function Note({ test }: { test: Test }) {
  const [words, setWords] = useState(test.note)
  useEffect(() => setWords(test.note), [test.at, test.note])
  const done = () => { const note = words.trim(); if (note !== test.note) rename(test.at, note) }
  return <input className="note" value={words} maxLength={80} placeholder={say('note.hint')} aria-label={say('note')} spellcheck={false} onInput={(e) => setWords(e.currentTarget.value)} onBlur={done}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setWords(test.note) } }} />
}
export async function moreOf(test: Test, e: MouseEvent) {
  e.preventDefault()
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const n = await pi.menu([{ label: say('delete'), icon: 'trash', bad: true }], { x: e.clientX || box.x, y: e.clientY || box.bottom, title: whenOf(test) })
  if (n === 0) remove(test)
}
/** The slowest disk of a test, or the one with the system. */
export const diskOf = (t: Test) => t.disks?.find((d) => d.at === '/') ?? t.disks?.[0]
/** Drawing hundreds of them takes a while, and nobody reads them all. */
export const FEW = 30

export function Trouble({ s }: { s: Speed }) {
  const text = s.trouble ?? s.locked
  if (!text) return null
  return <div className="trouble" role="alert"><Icon name="warning" size={16} /><p>{text}</p>{s.locked && !s.trouble ? <button className="quiet" onClick={() => void pi.files.open(PATH).catch((e: Error) => pi.tell(e.message, { bad: true }))}>{say('openFile')}</button> : <button className="quiet" onClick={() => { load(); void look() }}>{say('tryAgain')}</button>}</div>
}

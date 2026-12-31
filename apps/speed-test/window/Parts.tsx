import { useEffect, useState } from 'preact/hooks'
import { pi } from 'kit'
import { bytes, count, dates, digits } from 'kit/language'
import { Icon } from 'kit/parts'
import { diskLevel, ENOUGH, levelOf, mbit, NEEDS, placeOf, signalOf, slowPart, type DiskResult, type Kind, type Test } from './facts'
import { flip, look, partsOf, start, stop, useRun, type Part, type Step } from './run'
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
  if (s.running) return s.stopping ? say('stopping') : stepOf(s, s.step!)
  if (!s.shown) return say('first', { device })
  const slow = slowPart(s.shown)
  return slow.is === 'disk' ? say(slow.kind === 'card' ? 'slow.card' : 'slow.disk') : say(`slow.${slow.is}`)
}
const stepOf = (s: Speed, step: Step) => (step.is === 'disk' ? say(s.about?.disks.find((d) => d.at === step.part)?.kind === 'card' ? 'step.card' : 'step.disk') : say(`step.${step.is}`))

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
export const Privacy = ({ s }: { s: Speed }) => (s.about ? <p className="privacy"><Icon name="shield" size={14} /><span>{say('privacy', { server: s.about.server })}</span></p> : null)
/** Two of the same kind go by the name of their folder. */
const diskName = (at: string, kind: Kind, all: { at: string; kind: Kind }[]) => (all.filter((d) => d.kind === kind).length > 1 && at !== '/' ? (at.split('/').at(-1) ?? at) : nameOf(kind))

// ---- the lanes

const MARKS = [['scale.music', ENOUGH.music], ['scale.video', ENOUGH.video], ['scale.fourK', ENOUGH.fourK], ['scale.files', ENOUGH.files]] as const
const Scale = () => <div className="scale" aria-hidden="true">{MARKS.map(([name, at]) => <span key={name} style={{ left: `${placeOf(at) * 100}%` }}>{say(name)}</span>)}</div>

interface Way { name: string; value: number | undefined; before: number | undefined; unit: (n: number) => string; speed: (n: number) => number; busy: boolean }
function Lane({ name, value, before, unit, speed, busy }: Way) {
  const past = value !== undefined && before !== undefined && unit(before) !== unit(value) ? before : undefined
  return (
    <li className={`lane${busy ? ' busy' : ''}`}>
      <span className="lane-name">{name}</span>
      <div className="track" aria-hidden="true">
        {MARKS.map(([mark, at]) => <i key={mark} className="mark" style={{ left: `${placeOf(at) * 100}%` }} />)}
        {value !== undefined && <i className="fill" style={{ width: `${placeOf(speed(value)) * 100}%` }} />}
        {past !== undefined && <i className="past" style={{ left: `${placeOf(speed(past)) * 100}%` }} />}
      </div>
      <span className="value"><b>{value === undefined ? (busy ? '…' : '–') : unit(value)}</b>{past !== undefined && <small>{say('before', { value: unit(past) })}</small>}</span>
    </li>
  )
}
const same = (n: number) => n
function Row({ s, part, title, note, verdict, hints, lanes, slow, tone }: { s: Speed; part: Part; title: string; note?: string | null | undefined; verdict: string | null; hints: (string | null | undefined | false)[]; lanes: Way[]; slow: boolean; tone?: 'bad' | undefined }) {
  const problem = s.problems[part]
  const said = hints.filter(Boolean) as string[]
  return (
    <section className={`part${slow ? ' slow' : ''}${s.running && s.step!.part === part ? ' now' : ''}`} aria-label={title}>
      <header><h2>{title}</h2>{slow && <em className="tag"><Icon name="warning" size={12} />{say('slow.tag')}</em>}{note && <small>{note}</small>}</header>
      {problem ? <p className="verdict bad"><Icon name="warning" size={15} />{problem}</p> : verdict ? <p className={`verdict${tone ? ` ${tone}` : ''}`}>{verdict}</p> : null}
      <ul>{lanes.map((l) => <Lane key={l.name} {...l} />)}</ul>
      {said.map((h) => <p key={h} className="hint">{h}</p>)}
    </section>
  )
}
export function Lanes({ s }: { s: Speed }) {
  const { internet, home, wifi, disks = [] } = s.test
  const slow = s.shown ? slowPart(s.shown) : { is: 'nothing' as const }
  const on = (part: Part, is?: Step['is']) => s.running && s.step!.part === part && (!is || s.step!.is === is)
  // Before the first test they show what will be there.
  const wait = s.running || (!s.shown && !Object.keys(s.problems).length) ? s.parts : []
  const past = {
    internet: s.older.find((t) => t.internet)?.internet, home: s.older.find((t) => t.home)?.home,
    disk: (at: string) => s.older.flatMap((t) => t.disks ?? []).find((d) => d.at === at),
  }
  const shows = (part: Part, has: unknown) => !!has || wait.includes(part) || part in s.problems
  const all: { at: string; kind: Kind; is?: DiskResult }[] = [
    ...(s.about?.disks ?? []).filter((d) => shows(d.at, disks.some((r) => r.at === d.at))),
    ...disks.filter((r) => !s.about?.disks.some((d) => d.at === r.at)),
  ].map((d) => { const is = disks.find((r) => r.at === d.at); return { at: d.at, kind: is?.kind ?? d.kind, ...(is && { is }) } })
  const signal = wifi && wifi.signal !== null ? say(`signal.${signalOf(wifi.signal)}`) : null
  if (!shows('internet', internet) && !shows('home', home) && !all.length) return null
  return (
    <div className="lanes">
      <Scale />
      {shows('internet', internet) && <Row s={s} part="internet" title={say('internet')} note={internet && say('delay', { ms: short(internet.delay) })} slow={slow.is === 'internet' || (slow.is === 'wifi' && !home)} verdict={internet ? say(`level.${levelOf(internet.download)}`) : null}
        hints={[internet && internet.delay > 100 && say('hint.delay'), !shows('home', home) && signal]}
        lanes={[{ name: say('download'), value: internet?.download, before: past.internet?.download, unit: mbits, speed: same, busy: on('internet', 'down') || on('internet', 'delay') }, { name: say('upload'), value: internet?.upload, before: past.internet?.upload, unit: mbits, speed: same, busy: on('internet', 'up') }]} />}
      {shows('home', home) && <Row s={s} part="home" title={say('home')} note={home && home.delay !== null ? say('delay', { ms: short(home.delay) }) : null} slow={slow.is === 'home' || slow.is === 'wifi'} verdict={home ? say(`level.${levelOf(home.speed)}`) : null}
        hints={[signal, home && (home.way === 'vpn' ? say('hint.vpn') : say(home.busy ? 'hint.busy' : 'hint.ssh'))]}
        lanes={[{ name: say('toHere'), value: home?.speed, before: past.home?.speed, unit: mbits, speed: same, busy: on('home') }]} />}
      {all.map(({ at, kind, is }) => {
        const level = is && diskLevel(is), old = past.disk(at)
        const n = (x: number) => count(x)
        return <Row key={at} s={s} part={at} title={diskName(at, kind, all)} note={is?.name} slow={slow.is === 'disk' && slow.at === at} tone={level === 'slow' ? 'bad' : undefined} verdict={level ? (level === 'slow' ? say(kind === 'card' ? 'disk.slowCard' : 'disk.slowDisk') : say(`disk.${level}`)) : null}
          hints={[is && say('hint.small', { write: n(is.smallWrite), read: n(is.smallRead), needWrite: n(NEEDS.smallWrite), needRead: n(NEEDS.smallRead) })]}
          lanes={[{ name: say('write'), value: is?.write, before: old?.write, unit: mbs, speed: mbit, busy: on(at) }, { name: say('read'), value: is?.read, before: old?.read, unit: mbs, speed: mbit, busy: on(at) }]} />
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

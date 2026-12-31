/** The board on a phone: three columns, one at a time on the screen. */
import { flushSync, memo, useEffect, useLayoutEffect, useRef, useState } from 'preact/compat'
import type { JSX } from 'preact'
import { pi } from 'kit'
import { changeTasks, choosePlace, everybody, follow, load, saveAgain, start, tilde, useBoard } from './board'
import { useCardTouch } from './cards'
import { goAway, slide } from './glide'
import { Avatar, focus, Icon, Ring, type Children } from './parts'
import './phone.css'
import { rich, say } from './texts'
import { adding, changing, moving, newId, removing, STATES, tidy, type Status, type Task } from './tickets'

const NEXT: Record<Status, Status> = { todo: 'doing', doing: 'done', done: 'todo' }
const nameOf = (status: Status) => say(`state.${status}`)
const placeOf = (status: Status) => STATES.findIndex((s) => s.id === status)

const Bar = ({ note, children }: { note?: string; children?: Children }) => (
  <header className="bar"><div className="bar-title"><h1>Tasks</h1>{note && <small>{note}</small>}</div>{children}</header>
)
const Empty = ({ icon, title, text, children }: { icon: 'file' | 'warning'; title: string; text: string; children?: Children }) => (
  <div className="nothing"><span><Icon name={icon} size={34} /></span><h2>{title}</h2><p>{text}</p>{children}</div>
)

function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; name: string }[]; onChange: (value: T) => void }) {
  const here = useRef<HTMLButtonElement>(null)
  // Only sideways: scrollIntoView would move the page too.
  useEffect(() => {
    const row = here.current?.parentElement
    row?.scrollTo({ left: here.current!.offsetLeft - row.offsetLeft - (row.clientWidth - here.current!.clientWidth) / 2, behavior: 'smooth' })
  }, [value])
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {options.map((o) => <button type="button" key={o.value} ref={o.value === value ? here : undefined} role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.name}</button>)}
    </div>
  )
}

export function Phone() {
  const board = useBoard()
  useEffect(follow, [])
  const { tasks } = board
  /** The sheet for a task: one to change, or a new one for a column. */
  const [on, setOn] = useState<Task | Status | null>(null)
  const [only, setOnly] = useState<string | null>(null)
  const [at, setAt] = useState<Status>('todo')
  /** The one that was done just now, so that only its tick is drawn. */
  const [fresh, setFresh] = useState(0)
  const pages = useRef<HTMLDivElement>(null)
  const chips = useRef<HTMLDivElement>(null)

  const people = everybody(board)
  const busy = people.filter((p) => tasks.some((t) => t.who === p))
  const who = only !== null && busy.includes(only) ? only : null
  const shown = who === null ? tasks : tasks.filter((t) => t.who === who)
  const done = shown.filter((t) => t.status === 'done').length

  const move = (task: Task, status: Status, before: number | null) => {
    if (status === 'done' && task.status !== 'done') setFresh(task.id)
    changeTasks(moving(task.id, status, before))
  }
  const top = (status: Status) => tasks.find((t) => t.status === status)?.id ?? null
  const cardOf = (task: Task) => pages.current?.querySelector<HTMLElement>(`[data-task="${task.id}"]`)
  /** The card leaves to the side its new column is on. */
  const send = async (task: Task, status: Status) => {
    if (task.status === status) return
    if (board.locked) return pi.tell(board.locked, { bad: true })
    pi.buzz(10)
    await goAway(cardOf(task), placeOf(status) - placeOf(task.status))
    slide(pages.current, () => flushSync(() => move(task, status, top(status))))
    chips.current?.querySelectorAll('button')[placeOf(status)]?.animate([{ transform: 'scale(1.12)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.34, 1.24, .5, 1)' })
  }
  const remove = async (task: Task) => {
    if (board.locked) return pi.tell(board.locked, { bad: true })
    const place = Math.max(0, tasks.findIndex((t) => t.id === task.id))
    await goAway(cardOf(task), 0)
    slide(pages.current, () => flushSync(() => changeTasks(removing(task.id))))
    pi.tell(say('deleted', { title: task.title }), { button: say('undo'), run: () => slide(pages.current, () => flushSync(() => changeTasks(adding(task, place)))) })
  }
  const menu = async (task: Task) => {
    const first = shown.find((t) => t.status === task.status)
    const others = STATES.filter((s) => s.id !== task.status)
    const can = [
      { item: { label: say('change'), icon: 'edit' as const }, run: () => setOn(task) },
      ...others.map((s) => ({ item: { label: s.id === 'done' ? say('itIsDone') : say('moveTo', { lane: nameOf(s.id) }), icon: s.id === 'done' ? 'check' as const : 'chevron' as const }, run: () => void send(task, s.id) })),
      ...(first && first.id !== task.id ? [{ item: { label: say('toTop'), icon: 'up' as const }, run: () => slide(pages.current, () => flushSync(() => move(task, task.status, first.id))) }] : []),
      null,
      { item: { label: say('delete'), icon: 'trash' as const, bad: true }, run: () => void remove(task) },
    ]
    const chosen = await pi.menu(can.map((c) => c && c.item), { x: 0, y: 0, title: task.title || say('noTitle'), note: [nameOf(task.status), task.who].filter(Boolean).join(', ') })
    if (chosen !== null) can[chosen]?.run()
  }

  const latest = useRef({ tasks, menu, move, send })
  latest.current = { tasks, menu, move, send }
  const find = (id: number) => latest.current.tasks.find((t) => t.id === id)
  useCardTouch(pages, chips, board.doc !== null, {
    menu: (id) => { const t = find(id); if (t) void latest.current.menu(t) },
    put: (id, before) => { const t = find(id); if (t) latest.current.move(t, t.status, before) },
    send: (id, n) => { const t = find(id); if (t) void latest.current.send(t, STATES[n]!.id) },
  })
  const go = (status: Status) => { pi.buzz(6); const box = pages.current; box?.scrollTo({ left: box.clientWidth * placeOf(status), behavior: 'smooth' }) }

  if (!board.doc) {
    const retry = <button className="strong" onClick={() => void load()}>{say('tryAgain')}</button>
    return (
      <>
        <Bar />
        {board.gone ? <Empty icon="file" title={say('gone.title')} text={say('gone.textAt', { path: tilde(board.path) })}>{retry}<button className="text-button" onClick={() => void choosePlace()}>{say('newOrOther')}</button></Empty>
          : board.trouble ? <Empty icon="warning" title={say('unreadable')} text={board.trouble}>{retry}<button className="text-button" onClick={() => void choosePlace()}>{say('chooseOther')}</button></Empty>
            : <span className="wait" role="status"><i className="spinner" />{say('reading')}</span>}
      </>
    )
  }
  if (board.version === null && !tasks.length && !board.waiting.length) return <Start path={tilde(board.path)} />

  const more = async () => {
    const n = await pi.menu([{ label: say('otherPlace'), icon: 'folder' }, { label: say('openAsText'), icon: 'file', disabled: board.version === null }, { label: say('readAgain'), icon: 'refresh' }], { x: 0, y: 0, title: 'Tasks', note: tilde(board.path) })
    if (n === 0) void choosePlace()
    if (n === 1) pi.files.open(board.path).catch(() => {})
    if (n === 2) void load()
  }
  const whose = async () => {
    const n = await pi.menu([{ label: say('all'), icon: who === null ? 'check' : 'people' }, ...busy.map((p) => ({ label: p, icon: p === who ? 'check' as const : 'person' as const, note: say('openCount', { n: tasks.filter((t) => t.who === p && t.status !== 'done').length }) }))], { x: 0, y: 0, title: say('whose') })
    if (n !== null) setOnly(n ? busy[n - 1]! : null)
  }

  return (
    <>
      <Bar note={say(board.locked ? 'note.read' : board.trouble ? 'note.trouble' : board.waiting.length ? 'note.saving' : 'note.saved', { path: tilde(board.path) })}>
        {busy.length > 1 && <button type="button" className="faces" aria-label={who ? say('whoseChange', { who }) : say('whoseShow')} onClick={() => void whose()}>{(who ? [who] : busy.slice(0, 3)).map((p) => <Avatar key={p} name={p} size={34} />)}</button>}
        <button type="button" className="icon-button" aria-label={say('more')} onClick={() => void more()}><Icon name="dots" size={24} /></button>
      </Bar>
      <div className="task-sum"><span><i style={{ transform: `scaleX(${shown.length ? done / shown.length : 0})` }} /></span><p role="status">{!shown.length ? <b>{say('noneYet')}</b> : who ? rich('sum.who', { done, all: shown.length, who }) : rich('sum.all', { done, all: shown.length })}</p></div>
      {board.trouble && <p className="problem task-problem" role="alert">{board.trouble}<button className="soft" onClick={() => (board.waiting.length ? saveAgain() : void load())}>{say('tryAgain')}</button></p>}
      <div className="task-tabs" ref={chips}><Chips label={say('which')} value={at} options={STATES.map((s) => ({ value: s.id, name: `${nameOf(s.id)}  ${shown.filter((t) => t.status === s.id).length}` }))} onChange={go} /></div>
      <div className="task-pages" ref={pages} onScroll={(e) => { const b = e.currentTarget; const now = STATES[Math.round(b.scrollLeft / b.clientWidth)]?.id; if (now && now !== at) setAt(now) }}>
        {STATES.map((s) => {
          const mine = shown.filter((t) => t.status === s.id)
          return (
            <section key={s.id} className="scroll" aria-label={nameOf(s.id)} data-lane={s.id}>
              <ul>{mine.map((t) => <Card key={t.id} task={t} fresh={fresh === t.id} go={(task, to) => void latest.current.send(task, to)} open={setOn} />)}</ul>
              {!mine.length && <p className="task-none">{say(s.id === 'todo' ? (tasks.length ? 'none.left' : 'none.first') : s.id === 'doing' ? 'none.doing' : 'none.done')}</p>}
            </section>
          )
        })}
      </div>
      {!board.locked && <button className="fab" onClick={() => setOn(at)}><Icon name="plus" size={24} />{say('new')}</button>}
      {on !== null && <TaskSheet key={typeof on === 'string' ? on : on.id} on={on} people={people} close={() => setOn(null)} onRemove={remove} save={(old, typed) => {
        const task = tidy(typed)
        slide(pages.current, () => flushSync(() => {
          if (!old) return changeTasks(adding({ ...task, id: newId() }))
          // Only what you changed, so it does not undo what somebody else did.
          const { title, text, who: whom } = task
          const changed = { ...(title !== old.title && { title }), ...(text !== old.text && { text }), ...(whom !== old.who && { who: whom }) }
          if (Object.keys(changed).length) changeTasks(changing(old, changed))
          if (task.status !== old.status) move(old, task.status, top(task.status))
        }))
        if (task.status !== at) go(task.status)
      }} />}
    </>
  )
}

const Card = memo(function Card({ task, fresh, go, open }: { task: Task; fresh: boolean; go: (task: Task, to: Status) => void; open: (task: Task) => void }) {
  const { status, title, text, who } = task
  return (
    <li data-task={task.id} className={`task ${status}${fresh ? ' fresh' : ''}`}>
      <button type="button" className="task-ring" aria-label={say(`ring.${status}`, { title })} onClick={() => go(task, NEXT[status])}><Ring name="tring" status={status} /></button>
      <button type="button" className="task-body" aria-label={say('changeTask', { title })} onClick={() => open(task)}><b>{title || say('noTitle')}</b>{text && <span>{text}</span>}{who && <small><Avatar name={who} size={24} />{who}</small>}</button>
    </li>
  )
}, (a, b) => a.task === b.task && a.fresh === b.fresh)

/** Goes away by a tap beside it, Back, or a pull down on its top. */
function Sheet({ label, close, children }: { label: string; close: () => void; children: Children }) {
  const [down, setDown] = useState(0)
  const from = useRef<number | null>(null)
  const latest = useRef(close)
  latest.current = close
  useEffect(() => pi.onBack(() => latest.current()), [])
  const end = () => { if (down > 90) close(); from.current = null; setDown(0) }
  return (
    <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <section className={down ? 'sheet held' : 'sheet'} role="dialog" aria-modal="true" aria-label={label} style={{ '--down': `${down}px` } as JSX.CSSProperties}>
        <div className="grip" onPointerDown={(e) => { from.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (from.current !== null) setDown(Math.max(0, e.clientY - from.current)) }} onPointerUp={end} onPointerCancel={() => { from.current = null; setDown(0) }}><i /></div>
        {children}
      </section>
    </div>
  )
}

const OTHER = '\n'
function TaskSheet({ on, people, save, onRemove, close }: { on: Task | Status; people: string[]; save: (old: Task | null, typed: Omit<Task, 'id'>) => void; onRemove: (task: Task) => unknown; close: () => void }) {
  const old = typeof on === 'string' ? null : on
  const [title, setTitle] = useState(old?.title ?? '')
  const [text, setText] = useState(old?.text ?? '')
  const [status, setStatus] = useState<Status>(old?.status ?? (on as Status))
  const [who, setWho] = useState(old?.who ?? '')
  const [name, setName] = useState('')
  const names = who && who !== OTHER && !people.includes(who) ? [...people, who] : people
  const label = say(old ? 'sheet.change' : 'new')
  return (
    <Sheet label={label} close={close}>
      <form className="sheet-form" onSubmit={(e) => { e.preventDefault(); if (!title.trim()) return; close(); save(old, { title, text, status, who: who === OTHER ? name : who }) }}>
        <h2>{label}</h2>
        <label className="field"><span>{say('sheet.what')}</span><input value={title} placeholder={say('sheet.example')} ref={old ? null : focus} autoComplete="off" onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <label className="field"><span>{say('sheet.more')}</span><textarea rows={text ? Math.min(6, text.split('\n').length + 1) : 2} value={text} onInput={(e) => setText(e.currentTarget.value)} /></label>
        <div className="task-choice"><p>{say('sheet.who')}</p><Chips label={say('sheet.who')} value={who} options={[{ value: '', name: say('sheet.nobody') }, ...names.map((p) => ({ value: p, name: p })), { value: OTHER, name: say('sheet.else') }]} onChange={(p) => { pi.buzz(6); setWho(p) }} /></div>
        {who === OTHER && <label className="field"><span>{say('sheet.name')}</span><input value={name} ref={focus} autoComplete="off" autoCapitalize="off" maxLength={40} onInput={(e) => setName(e.currentTarget.value)} /></label>}
        <div className="task-choice"><p>{say('sheet.where')}</p><Chips label={say('sheet.where')} value={status} options={STATES.map((s) => ({ value: s.id, name: nameOf(s.id) }))} onChange={(s) => { pi.buzz(6); setStatus(s) }} /></div>
        {old && <button type="button" className="text-button bad" onClick={() => { close(); void onRemove(old) }}>{say('sheet.delete')}</button>}
        <div className="answers"><button type="button" className="soft" onClick={close}>{say('cancel')}</button><button className="strong" disabled={!title.trim()}>{say(old ? 'save' : 'sheet.addIt')}</button></div>
      </form>
    </Sheet>
  )
}

/** The first thing you see on a Pi without a task file. */
function Start({ path }: { path: string }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const make = async () => { setBusy(true); setProblem(await start()); setBusy(false) }
  return (
    <>
      <Bar />
      <div className="nothing">
        <div className="task-paper" aria-hidden="true">{STATES.map((s) => <p key={s.id}><Ring name="tring" status={s.id} /><i /></p>)}</div>
        <h2>{say('start.title')}</h2>
        <p>{say('start.kept')} {say('start.any')}</p>
        <button className="text-button" onClick={() => void choosePlace()}>{say('start.changePath', { path })}</button>
        {problem && <p className="problem" role="alert">{problem}</p>}
      </div>
      <footer className="thumb"><button className="strong wide" disabled={busy} onClick={() => void make()}>{busy && <i className="spinner" />}{say(busy ? 'oneMoment' : 'start.createThe')}</button></footer>
    </>
  )
}

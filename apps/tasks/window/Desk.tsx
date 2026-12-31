/** The board on a computer: three columns side by side. */
import { useEffect, useRef, useState } from 'preact/hooks'
import type { JSX } from 'preact'
import { createPortal } from 'preact/compat'
import { pi } from 'kit'
import { changeTasks, choosePlace, everybody, follow, load, me, saveAgain, start, tilde, useBoard } from './board'
import './desk.css'
import { calm, glide, lift } from './lift'
import { Avatar, focus, Icon, Ring } from './parts'
import { say } from './texts'
import { STATES, adding, changing, moving, newId, removing, tidy, type Change, type Status, type Task } from './tickets'

const Sign = ({ status }: { status: Status }) => <Ring name="tk-sign" status={status} />

/** The sheet shows a task to change, or a new one for a column. */
type Open = { task: Task } | { status: Status } | null
interface Lifted { task: Task; width: number; height: number; status: Status; /** The task it would go in front of. */ before: number | null }

export function Desk() {
  const board = useBoard()
  useEffect(follow, [])
  const [open, setOpen] = useState<Open>(null)
  const [only, setOnly] = useState<string | null>(null)
  const [lifted, setLifted] = useState<Lifted | null>(null)
  /** The one that was just done, so only its tick is drawn. */
  const [fresh, setFresh] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const ghost = useRef<HTMLDivElement>(null)

  const { tasks } = board
  const people = everybody(board)
  const busy = people.filter((p) => tasks.some((t) => t.who === p))
  const who = only !== null && busy.includes(only) ? only : null
  const shown = who === null ? tasks : tasks.filter((t) => t.who === who)
  const done = tasks.filter((t) => t.status === 'done').length

  const slide = (change: () => void) => glide(box.current, 'task', change)
  const change = (c: Change) => changeTasks(c)
  const move = (task: Task, status: Status, before: number | null) => {
    if (status === 'done' && task.status !== 'done') setFresh(task.id)
    change(moving(task.id, status, before))
  }
  const toTop = (task: Task, status: Status) => slide(() => move(task, status, tasks.find((t) => t.status === status)?.id ?? null))
  const remove = (task: Task) => {
    const at = Math.max(0, tasks.findIndex((t) => t.id === task.id))
    slide(() => change(removing(task.id)))
    pi.tell(say('deleted', { title: task.title }), { button: say('undo'), run: () => slide(() => change(adding(task, at))) })
  }

  function carry(e: JSX.TargetedPointerEvent<HTMLElement>, task: Task) {
    if ((e.target as Element).closest('.tk-tick')) return
    const card = e.currentTarget.getBoundingClientRect()
    const from = { x: e.clientX, y: e.clientY }
    let now: Lifted | null = null

    lift(e, (m) => {
      const lanes = [...box.current!.querySelectorAll<HTMLElement>('[data-lane]')]
      const near = (r: DOMRect) => Math.max(r.left - m.clientX, m.clientX - r.right, 0)
      const lane = lanes.reduce((a, b) => (near(b.getBoundingClientRect()) < near(a.getBoundingClientRect()) ? b : a))
      const list = lane.querySelector('ul')!
      const edge = list.getBoundingClientRect()
      if (m.clientY < edge.top + 26) list.scrollTop -= 9
      if (m.clientY > edge.bottom - 26) list.scrollTop += 9
      // Its middle counts, not the pointer. offsetHeight does not see cards that still slide.
      const middle = card.y + m.clientY - from.y + card.height / 2 - edge.top + list.scrollTop
      let y = 0
      let before: number | null = null
      for (const el of list.querySelectorAll<HTMLElement>('[data-task]')) {
        if (Number(el.dataset.task) === task.id) continue
        if (middle < y + el.offsetHeight / 2 + 4) { before = Number(el.dataset.task); break }
        y += el.offsetHeight + 8
      }
      const status = lane.dataset.lane as Status
      if (!now || now.status !== status || now.before !== before) {
        now = { task, width: card.width, height: card.height, status, before }
        slide(() => setLifted(now))
      }
      if (ghost.current) ghost.current.style.transform = `translate(${card.x + m.clientX - from.x}px, ${card.y + m.clientY - from.y}px)`
    }, (dropped) => {
      const land = () => slide(() => {
        if (dropped && now) move(task, now.status, now.before)
        setLifted(null)
      })
      const gap = box.current?.querySelector('.tk-gap')?.getBoundingClientRect()
      if (!dropped || !gap || !ghost.current || calm()) return land()
      ghost.current.classList.add('lands')
      void ghost.current.animate([{ transform: ghost.current.style.transform }, { transform: `translate(${gap.x}px, ${gap.y}px)` }], { duration: 170, easing: 'cubic-bezier(.2, .9, .3, 1)', fill: 'forwards' }).finished.then(land, land)
    })
  }

  if (!board.doc) {
    return (
      <div className="tk-app tk-wait">
        {board.gone ? <><Icon name="file" size={34} /><b>{say('gone.titleAt', { path: tilde(board.path) })}</b><p>{say('gone.text')}</p></>
          : board.trouble ? <><Icon name="warning" size={34} /><b>{say('unreadable')}</b><p>{board.trouble}</p></>
            : <p><span className="spinner" /> {say('reading')}</p>}
        {(board.gone || board.trouble) && <div className="buttons"><button onClick={() => void choosePlace()}>{say(board.gone ? 'newOrOther' : 'chooseOther')}</button><button className="tk-new" onClick={() => void load()}>{say('tryAgain')}</button></div>}
      </div>
    )
  }
  if (board.version === null && !tasks.length && !board.waiting.length) return <Start path={tilde(board.path)} />

  function save(old: Task | null, typed: Omit<Task, 'id'>) {
    const task = tidy(typed)
    slide(() => {
      if (!old) return change(adding({ ...task, id: newId() }))
      // Only what you changed, so it does not undo what somebody else did.
      const { title, text, who } = task
      const changed = { ...(title !== old.title && { title }), ...(text !== old.text && { text }), ...(who !== old.who && { who }) }
      if (Object.keys(changed).length) change(changing(old, changed))
      if (task.status !== old.status) move(old, task.status, tasks.find((t) => t.status === task.status)?.id ?? null)
    })
  }

  async function menu(e: MouseEvent, task: Task) {
    e.preventDefault()
    const at = await pi.menu([{ label: say('open') }, null, ...STATES.map((s) => ({ label: say(`state.${s.id}`), on: s.id === task.status })), null, { label: say('delete') }], { x: e.clientX, y: e.clientY })
    if (at === 0) setOpen({ task })
    const state = STATES[(at ?? 0) - 2]
    if (state && state.id !== task.status) toTop(task, state.id)
    if (at === 6) remove(task)
  }

  return (
    <div className="tk-app">
      <header className="tk-bar">
        <span className="tk-count" role="status">{tasks.length > 0 && <i style={{ '--part': done / tasks.length } as JSX.CSSProperties}><b /></i>}{tasks.length ? say('doneOf', { done, all: tasks.length }) : say('noneYet')}</span>
        <span className="tk-people">
          {busy.length > 1 && busy.map((p) => (
            <button key={p} aria-pressed={p === who} aria-label={say('onlyOf', { who: p })} title={p === who ? say('showAll') : say('onlyOf', { who: p })} className={who !== null && p !== who ? 'off' : ''} onClick={() => setOnly(p === who ? null : p)}><Avatar name={p} size={26} />{p === who && <span>{p}</span>}</button>
          ))}
        </span>
        <button className="tk-new" onClick={() => setOpen({ status: 'todo' })}><Icon name="plus" size={15} /> {say('new')}</button>
      </header>

      <div className="tk-board" ref={box}>
        {STATES.map(({ id }) => {
          const name = say(`state.${id}`)
          const all = shown.filter((t) => t.status === id)
          const cards = lifted ? all.filter((t) => t.id !== lifted.task.id) : all
          const gap = lifted?.status === id ? <li key="gap" className="tk-gap" style={{ height: lifted.height }} /> : null
          const rows = cards.map((t) => <Card key={t.id} task={t} fresh={fresh === t.id} carry={carry} open={() => setOpen({ task: t })} tick={() => toTop(t, t.status === 'done' ? 'todo' : 'done')} menu={(e) => void menu(e, t)} />)
          const at = cards.findIndex((t) => t.id === lifted?.before)
          if (gap) rows.splice(at < 0 ? rows.length : at, 0, gap)
          return (
            <section key={id} data-lane={id} className={`tk-lane ${id}${gap ? ' over' : ''}`} aria-label={name}>
              <h3><Sign status={id} />{name}<small>{cards.length + (gap ? 1 : 0)}</small><button aria-label={say('newIn', { lane: name })} title={say('newIn', { lane: name })} onClick={() => setOpen({ status: id })}><Icon name="plus" size={16} /></button></h3>
              <ul>
                {rows}
                {!rows.length && <li className="tk-none">{id === 'todo' ? (tasks.length ? say('none.left') : <button onClick={() => setOpen({ status: 'todo' })}>{say('none.first')}</button>) : say(id === 'doing' ? 'none.dragDoing' : 'none.dragDone')}</li>}
              </ul>
            </section>
          )
        })}
      </div>

      <footer className="tk-foot">
        <button title={say('placeHint')} onClick={() => void choosePlace()} onContextMenu={(e) => { e.preventDefault(); void pi.menu([{ label: say('newOrPlace') }, { label: say('openFile'), disabled: board.version === null }], { x: e.clientX, y: e.clientY }).then((at) => { if (at === 0) void choosePlace(); if (at === 1) void pi.files.open(board.path) }) }}><Icon name="file" size={14} />{tilde(board.path)}</button>
        {board.locked ? <span>{board.locked}</span>
          : board.trouble ? <span className="bad" role="alert"><Icon name="warning" size={14} />{board.waiting.length ? say('notSavedWhy', { why: board.trouble }) : board.trouble} <button onClick={() => (board.waiting.length ? saveAgain() : void load())}>{say('tryAgain')}</button></span>
            : <span role="status">{say(board.waiting.length ? 'saving' : 'saved')}</span>}
      </footer>

      {open && <Sheet open={open} people={people} save={save} remove={remove} close={() => setOpen(null)} />}
      {lifted && createPortal(<div className={`tk-ghost ${lifted.status}`} ref={ghost} style={{ width: lifted.width }}><span className="tk-tick"><Sign status={lifted.status} /></span><Face task={lifted.task} /></div>, document.body)}
    </div>
  )
}

/** The first thing you see on a Pi without a task file. */
function Start({ path }: { path: string }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  async function make() {
    setBusy(true)
    setProblem(await start())
    setBusy(false)
  }
  return (
    <div className="tk-app tk-start">
      <div className="tk-paper" aria-hidden="true">{STATES.map((s) => <span key={s.id} className={s.id}><Sign status={s.id} /><i /></span>)}</div>
      <h2>{say('start.title')}</h2>
      <p>{say('start.kept')}<br />{say('start.any')}</p>
      <button className="tk-at" title={say('start.hint')} onClick={() => void choosePlace()}><Icon name="file" size={15} />{path}<b>{say('start.change')}</b></button>
      <button className="tk-new" disabled={busy} ref={focus} onClick={() => void make()}>{say(busy ? 'oneMoment' : 'start.create')}</button>
      {problem && <p className="bad" role="alert">{problem}</p>}
    </div>
  )
}

/** What a card shows, also while it is carried. */
const Face = ({ task }: { task: Task }) => (
  <>
    <b>{task.title || say('noTitle')}</b>
    {task.text && <p>{task.text}</p>}
    {task.who && <span className="tk-who"><Avatar name={task.who} size={20} />{task.who}</span>}
  </>
)

function Card({ task, fresh, carry, open, tick, menu }: { task: Task; fresh: boolean; carry: (e: JSX.TargetedPointerEvent<HTMLElement>, task: Task) => void; open: () => void; tick: () => void; menu: (e: MouseEvent) => void }) {
  const done = task.status === 'done'
  return (
    <li data-task={task.id} className={`tk-card ${task.status}${fresh ? ' fresh' : ''}`} onPointerDown={(e) => carry(e, task)} onContextMenu={menu}>
      <button className="tk-open" aria-label={say('openTask', { title: task.title })} onClick={open} />
      <button className="tk-tick" aria-label={say(done ? 'isNotDone' : 'isDone', { title: task.title })} title={say(done ? 'notAfterAll' : 'state.done')} onClick={tick}><Sign status={task.status} /></button>
      <Face task={task} />
    </li>
  )
}

/** One sheet for a new task and for a change. */
function Sheet({ open, people, save: keep, remove, close }: { open: NonNullable<Open>; people: string[]; save: (old: Task | null, typed: Omit<Task, 'id'>) => void; remove: (task: Task) => void; close: () => void }) {
  const old = 'task' in open ? open.task : null
  const [title, setTitle] = useState(old?.title ?? '')
  const [text, setText] = useState(old?.text ?? '')
  const [status, setStatus] = useState<Status>(old?.status ?? ('status' in open ? open.status : 'todo'))
  const [who, setWho] = useState(old?.who ?? '')
  const [other, setOther] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = area.current!
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])

  function save() {
    if (!title.trim()) return
    close()
    keep(old, { title, text, status, who: other ?? who })
  }

  const names = who && !people.includes(who) ? [...people, who] : people
  const at = STATES.findIndex((s) => s.id === status)
  return (
    <div className="tk-veil" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form tabIndex={-1} className="tk-sheet" role="dialog" aria-modal="true" aria-label={old ? old.title : say('new')} onSubmit={(e) => { e.preventDefault(); save() }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save() } }}>
        <input className="tk-title" value={title} onInput={(e) => setTitle(e.currentTarget.value)} placeholder={say('sheet.needs')} aria-label={say('sheet.title')} ref={focus} autoComplete="off" />
        <textarea ref={area} value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder={say('sheet.text')} aria-label={say('sheet.text')} rows={3} />

        <div className="tk-states" role="radiogroup" aria-label={say('sheet.status')} data-at={status} style={{ '--at': at } as JSX.CSSProperties}>
          <i />
          {STATES.map((s) => <button key={s.id} type="button" role="radio" aria-checked={s.id === status} onClick={() => setStatus(s.id)}><Sign status={s.id} />{say(`state.${s.id}`)}</button>)}
        </div>

        <div className="tk-give" role="radiogroup" aria-label={say('sheet.assignee')}>
          <button type="button" role="radio" aria-checked={!who && other === null} onClick={() => { setWho(''); setOther(null) }}><i className="tk-nobody" />{say('sheet.nobody')}</button>
          {names.map((p) => <button key={p} type="button" role="radio" aria-checked={p === who && other === null} onClick={() => { setWho(p); setOther(null) }}><Avatar name={p} size={22} />{p}</button>)}
          {other === null
            ? <button type="button" onClick={() => setOther('')}><i className="tk-nobody"><Icon name="plus" size={13} /></i>{say('sheet.else')}</button>
            : <label><Avatar name={other || '?'} size={22} /><input value={other} onInput={(e) => setOther(e.currentTarget.value)} placeholder={say('sheet.name')} aria-label={say('sheet.nameOf')} ref={focus} maxLength={40} autoComplete="off" data-1p-ignore data-lpignore="true" /></label>}
        </div>

        <footer>
          {old && <button type="button" className="tk-drop" onClick={() => { close(); remove(old) }}><Icon name="trash" size={15} /> {say('delete')}</button>}
          <button type="button" onClick={close}>{say('cancel')}</button>
          <button className="tk-new" disabled={!title.trim()}>{say(old ? 'save' : 'sheet.add')}</button>
        </footer>
      </form>
    </div>
  )
}

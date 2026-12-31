/**
 * The Markdown file behind the app Tasks. People may write in it by hand, so whatever this does not understand stays in it.
 *
 *     ## To do
 *
 *     - [ ] Put a fan on the Pi @lena
 *       It gets hot when it is busy.
 */
export type Status = 'todo' | 'doing' | 'done'
/** With the names that the headings in the file have. On the screen they have those of the language. */
export const STATES: { id: Status; name: string }[] = [{ id: 'todo', name: 'To do' }, { id: 'doing', name: 'In progress' }, { id: 'done', name: 'Done' }]

export interface Task {
  /** Only for the screen. The file has no numbers. */
  id: number
  title: string
  text: string
  status: Status
  /** Empty if nobody has it. */
  who: string
}
interface Section {
  /** Null for a heading that is none of ours. */
  status: Status | null
  heading: string
  /** Lines under it that are no tasks. */
  notes: string[]
}
export interface Doc { top: string[]; sections: Section[]; tasks: Task[]; windows: boolean }

const HEADINGS: Record<string, Status> = { 'to do': 'todo', todo: 'todo', 'in progress': 'doing', doing: 'doing', done: 'done' }
const NAME = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_.-]*[\p{L}\p{N}_-])?$/u
const WHO = /^(.*?)(?:^|\s+)@(?:"([^"]+)"|([^\s@"]+))$/
/** The end of a title that would read as a name. A \ in front says it is none. */
const LIKE_WHO = /(^|\s)(\\*)@("[^"]+"|[^\s@"]+)$/

let next = 1
export const newId = () => next++

const trimEnd = (lines: string[]) => lines.slice(0, lines.findLastIndex((l) => l.trim()) + 1)

function readTitle(line: string): Pick<Task, 'title' | 'who'> {
  const text = line.trim()
  const [, title = '', quoted, plain = ''] = WHO.exec(text) ?? []
  if (quoted || NAME.test(plain)) return { title, who: quoted ?? plain }
  return { title: text.replace(LIKE_WHO, (all, before: string, slashes: string, name: string) => (slashes ? `${before}${slashes.slice(1)}@${name}` : all)), who: '' }
}
const writeTitle = ({ title, who }: Task) => (who ? `${title} @${NAME.test(who) ? who : `"${who}"`}`.trim() : title.replace(LIKE_WHO, '$1$2\\@$3'))

/** Puts in what is missing, so that all three columns have a heading. */
function complete(sections: Section[]) {
  STATES.forEach(({ id, name }, i) => {
    if (sections.some((s) => s.status === id)) return
    const before = i ? sections.findIndex((s) => s.status === STATES[i - 1]!.id) + 1 : sections.findIndex((s) => s.status !== null)
    sections.splice(before < 0 ? sections.length : before, 0, { status: id, heading: `## ${name}`, notes: [] })
  })
  return sections
}

export function readBoard(file: string, known: Task[] = []): Doc {
  const top: string[] = []
  const sections: Section[] = []
  const tasks: Task[] = []
  let section: Section | null = null
  let task: Task | null = null
  let body: string[] = []
  const finish = () => {
    if (task) {
      const deep = /^\s*/.exec(body.find((l) => l.trim()) ?? '')![0].length
      task.text = trimEnd(body.map((l) => l.slice(Math.min(deep, /^\s*/.exec(l)![0].length)))).join('\n')
    }
    task = null
    body = []
  }
  for (const line of file.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const heading = /^##?\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading && (sections.length || line.startsWith('##'))) {
      finish()
      const status = (line.startsWith('##') && HEADINGS[heading[1]!.toLowerCase()]) || null
      const same: Section | undefined = status ? sections.find((s) => s.status === status) : undefined
      section = same ?? { status, heading: line.trimEnd(), notes: [] }
      if (!same) sections.push(section)
      continue
    }
    if (!section?.status) {
      ;(section?.notes ?? top).push(line)
      continue
    }
    const item = /^[-*+]\s+(?:\[([ xX])\](?:\s+|$))?(.*)$/.exec(line)
    if (item) {
      finish()
      // A box that somebody ticked, or cleared, in another program counts more than the heading above it.
      const status = item[1] ? (item[1] !== ' ' ? 'done' : section.status === 'done' ? 'todo' : section.status) : section.status
      task = { id: 0, ...readTitle(item[2]!), text: '', status }
      tasks.push(task)
    } else if (task && (!line.trim() || /^\s/.test(line))) {
      if (body.length || line.trim()) body.push(line)
    } else if (line.trim() || section.notes.length) {
      finish()
      section.notes.push(line)
    }
  }
  finish()
  return { top: trimEnd(top), sections: complete(sections), tasks: sameIds(tasks, known), windows: file.includes('\r\n') }
}

/** A task that was there before keeps its number, so the screen can follow it. */
function sameIds(tasks: Task[], known: Task[]): Task[] {
  const left = new Set(known)
  const take = (fits: (old: Task) => boolean) => { const old = [...left].find(fits); if (old) left.delete(old); return old?.id }
  const exact = tasks.map((t) => take((o) => o.title === t.title && o.text === t.text && o.who === t.who && o.status === t.status))
  const close = tasks.map((t, i) => exact[i] ?? take((o) => o.title === t.title))
  return tasks.map((t, i) => ({ ...t, id: close[i] ?? newId() }))
}

export function writeBoard({ top, sections, tasks, windows }: Doc): string {
  const blocks = top.length ? [top.join('\n')] : []
  for (const { status, heading, notes } of sections) {
    blocks.push([heading, ...(status ? [] : trimEnd(notes))].join('\n'))
    if (!status) continue
    if (trimEnd(notes).length) blocks.push(trimEnd(notes).join('\n'))
    const own = tasks.filter((t) => t.status === status)
    if (own.length) blocks.push(own.map((t) => [`- [${status === 'done' ? 'x' : ' '}] ${writeTitle(t)}`.trimEnd(), ...(t.text ? t.text.split('\n').map((l) => (l.trim() ? `  ${l}` : '')) : [])].join('\n')).join('\n'))
  }
  const text = `${blocks.join('\n\n')}\n`
  return windows ? text.replaceAll('\n', '\r\n') : text
}

export const emptyBoard = (): Doc => readBoard('# Tasks\n')

// ---- Changes. Each one also works on a list that somebody else changed in between.

export type Change = (tasks: Task[]) => Task[]

/** One line for the title, no quotes in the name, and no empty lines around the text. */
export const tidy = (t: Omit<Task, 'id'>): Omit<Task, 'id'> => ({ ...t, title: t.title.replace(/\s+/g, ' ').trim(), who: t.who.replace(/["\s]+/g, ' ').trim(), text: t.text.replace(/\r\n?/g, '\n').trim() })

export const adding = (task: Task, at = 0): Change => (all) => (all.some((t) => t.id === task.id) ? all : all.toSpliced(at, 0, task))
export const removing = (id: number): Change => (all) => all.filter((t) => t.id !== id)
/** `before` is the task it goes in front of. Null for the end of the column. */
export const moving = (id: number, status: Status, before: number | null): Change => (all) => {
  const task = all.find((t) => t.id === id)
  if (!task) return all
  const rest = all.filter((t) => t.id !== id)
  const at = rest.findIndex((t) => t.id === before && t.status === status)
  return rest.toSpliced(at < 0 ? rest.length : at, 0, { ...task, status })
}
/** If somebody deleted it in the meantime, it comes back, so nothing you typed is lost. */
export const changing = (was: Task, change: Partial<Task>): Change => (all) =>
  all.some((t) => t.id === was.id) ? all.map((t) => (t.id === was.id ? { ...t, ...change } : t)) : [{ ...was, ...change }, ...all]

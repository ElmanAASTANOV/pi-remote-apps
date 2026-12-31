/** The tasks of the user, kept in one Markdown file on the Pi. Read when the window comes to the front, written after each change. */
import { useSyncExternalStore } from 'preact/compat'
import { pi, toPiError } from 'kit'
import { emptyBoard, readBoard, writeBoard, type Change, type Doc, type Task } from './tickets'

export interface Board {
  /** Where it is if nobody chose another place. */
  usual: string
  path: string
  /** The file as we last read or wrote it. Null before that. */
  doc: Doc | null
  /** Null if there is no file yet. */
  version: string | null
  /** Changes that are not in the file yet. */
  waiting: Change[]
  /** The file with these changes. */
  tasks: Task[]
  /** The file is not where it was chosen to be, maybe because its disk is not plugged in. */
  gone: boolean
  locked: string | null
  trouble: string | null
  /** Others who could do a task. */
  people: string[]
}

const usual = `${pi.device.home.replace(/\/$/, '')}/Tasks.md`
let board: Board = { usual, path: usual, doc: null, version: null, waiting: [], tasks: [], gone: false, locked: null, trouble: null, people: [] }
const watchers = new Set<() => void>()
export const getBoard = () => board
export const useBoard = () => useSyncExternalStore((run) => { watchers.add(run); return () => watchers.delete(run) }, getBoard)
function put(change: Partial<Board>) {
  const waited = board.waiting.length > 0
  board = { ...board, ...change }
  if (waited !== board.waiting.length > 0) pi.unsaved(!waited)
  watchers.forEach((run) => run())
}

export const me = pi.device.user
export const tilde = (path: string) => (path.startsWith(`${pi.device.home}/`) ? `~${path.slice(pi.device.home.length)}` : path)
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)
const onlyToRead = (path: string) => `You may read ${nameOf(path)}, but not change it.`
const apply = (tasks: Task[], changes: Change[]) => changes.reduce((all, change) => change(all), tasks)

/** All work on the file goes one after the other. */
let line: Promise<unknown> = Promise.resolve()
function queue<T>(work: () => Promise<T>): Promise<T> {
  const mine = line.then(work)
  line = mine.catch(() => {})
  return mine
}

async function read() {
  const path = (await pi.files.used()) ?? usual
  try {
    const file = await pi.files.read(path)
    const doc = readBoard(file.text, board.tasks)
    put({ path, doc, version: file.version, tasks: apply(doc.tasks, board.waiting), gone: false, trouble: null, locked: file.writable ? null : onlyToRead(path) })
  } catch (e) {
    const error = toPiError(e)
    if (error.kind !== 'missing') {
      put({ path, trouble: sentence(error.message) })
      throw error
    }
    // With a change on its way, writing it makes the file again, with all that is on screen.
    if (board.waiting.length && board.doc && board.path === path) return put({ version: null })
    const doc = path === usual || board.waiting.length ? emptyBoard() : null // the usual one simply was not made yet
    put({ path, doc, version: null, tasks: doc ? apply([], board.waiting) : [], gone: !doc, trouble: null, locked: null })
  }
}

/** Writes what waits. If the file changed in the meantime, reads it and puts the same changes on top. */
async function write() {
  try {
    for (let tries = 0; board.waiting.length; tries++) {
      if (!board.doc) await read()
      const { doc, tasks, waiting, path, version } = board
      const next = { ...doc!, tasks }
      const text = writeBoard(next)
      try {
        const saved = await (version === null ? pi.files.create(path, text) : pi.files.write(path, text, version))
        put({ doc: next, version: saved.version, waiting: board.waiting.filter((c) => !waiting.includes(c)), trouble: null })
        tries = 0
      } catch (e) {
        const { kind } = toPiError(e)
        if (tries > 3) throw e
        if (kind === 'changed' || kind === 'exists') await read()
        else if (kind === 'missing' && version !== null) put({ version: null }) // somebody deleted it, so make it again
        else throw e
      }
    }
  } catch (e) {
    const error = toPiError(e)
    put({ trouble: error.kind === 'missing' ? `The folder ${folderOf(board.path)} is not there.` : sentence(error.message) })
  }
}
export const saveAgain = () => void queue(write)

/** Shows a change at once and saves it. */
export function changeTasks(change: Change) {
  if (!board.doc) return
  if (board.locked) return pi.tell(board.locked, { bad: true })
  put({ waiting: [...board.waiting, change], tasks: change(board.tasks) })
  saveAgain()
}

export const load = () => queue(async () => { await read(); await write() }).catch(() => {})

/** Keeps the tasks in another file from now on: `move` takes them along, `new` starts one without tasks, and `use` takes a file that is there as it is. If there is a file where `new` wants to start one, it uses that. Nothing in any file is lost. */
async function keepIn(to: string, how: 'move' | 'new' | 'use'): Promise<string | null> {
  try {
    await queue(async () => {
      const { path: from, version } = board
      if (version !== null || how !== 'move') await write()
      if (board.waiting.length && how !== 'move') throw new Error('Your last change is not saved yet. Try again once it is.')
      const use = async () => {
        const file = await pi.files.read(to)
        const doc = readBoard(file.text)
        await pi.files.use(to === usual ? null : to)
        put({ path: to, doc, version: file.version, tasks: doc.tasks, gone: false, trouble: null, locked: file.writable ? null : onlyToRead(to) })
        if (version !== null && from !== to) pi.tell(`Now you see the tasks in ${tilde(to)}. The others are still in ${tilde(from)}.`)
      }
      if (how === 'use') return use()
      const waiting = board.waiting
      const doc = how === 'new' ? emptyBoard() : { ...(board.doc ?? emptyBoard()), tasks: board.tasks }
      const saved = await pi.files.create(to, writeBoard(doc)).catch((e) => {
        if (how === 'new' && toPiError(e).kind === 'exists') return null // somebody put it there in the meantime
        throw e
      })
      if (!saved) return use()
      await pi.files.use(to === usual ? null : to)
      const left = board.waiting.filter((c) => !waiting.includes(c))
      put({ path: to, doc, version: saved.version, waiting: left, tasks: apply(doc.tasks, left), gone: false, trouble: null, locked: null })
      if (version === null) return
      if (how === 'new') return pi.tell(`This is a new file. Your other tasks are still in ${tilde(from)}.`)
      const old = await pi.files.trash(from).then(() => true, () => false)
      pi.tell(old ? `Your tasks are in ${tilde(to)} now. The old file is in the Trash.` : `Your tasks are in ${tilde(to)} now. The old file is still at ${tilde(from)}.`)
    })
    return null
  } catch (e) {
    return sentence(toPiError(e).message)
  } finally {
    if (board.waiting.length) saveAgain()
  }
}
export const start = () => keepIn(board.path, 'new')

/** Lets the user choose another file or place. */
export async function choosePlace() {
  const had = board.version !== null
  const before = board.path
  const picked = await pi.files.pick({ title: had ? 'Where to keep your tasks' : 'Your task file', path: before, ending: '.md' })
  if (!picked) return
  // The same file again. It may have changed since we read it, and whoever chooses it wants to see what is in it now.
  if (picked.path === before && had) return load()
  let how: 'move' | 'new' | 'use' = picked.exists ? 'use' : 'new'
  if (!picked.exists && had) {
    const answer = await pi.question(`Take your tasks along?`, `${tilde(picked.path)} is a new file. Your tasks are in ${tilde(before)} now.`, ['Cancel', 'New empty file', 'Take them along'])
    if (!answer) return
    how = answer === 2 ? 'move' : 'new'
  }
  const problem = await keepIn(picked.path, how)
  if (problem) pi.tell(problem, { bad: true })
}

/** Reads now, and each time somebody comes back to the window. */
export function follow() {
  void load()
  void pi.people().then((people) => put({ people }), () => {})
  return pi.onFront(() => void load())
}
/** Whoever has a task or could have one. */
export const everybody = ({ tasks, people }: Board) => [...new Set([me, ...tasks.map((t) => t.who).filter(Boolean), ...people.filter((p) => p !== 'root')])]

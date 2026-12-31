import { beforeEach, expect, test, vi } from 'vitest'

const HOME = '/home/pi'
const USUAL = `${HOME}/Tasks.md`
const pi = vi.hoisted(() => ({ device: { home: '/home/pi', user: 'pi' }, files: {} as Record<string, unknown>, tell: () => {}, unsaved: () => {}, question: async () => 1 }))
vi.mock('kit', () => ({ pi, toPiError: (e: unknown) => e }))

/** The files on a pretend Pi. Each save gives a new version. */
let disk: Map<string, { text: string; version: string }>
let used: string | null
let picks: string | null
let versions = 0
const fail = (kind: string) => { throw { kind, message: kind } }
/** Somebody saves it past the app. */
const put = (path: string, text: string) => { const version = String(++versions); disk.set(path, { text, version }); return { version } }

const FILE = `# Tasks

## To do

- [ ] Paint the shed @lena
  Colour: Green

  In my words:

  > before the winter

  ## Steps

  1. Sand it
     - the door too

  \`\`\`toml
  [paint]
  litres = 2
  \`\`\`

## In progress

## Done

- [x] Buy a brush
`

let app: typeof import('./board')
const titles = () => app.getBoard().tasks.map((t) => t.title)
beforeEach(async () => {
  disk = new Map()
  used = picks = null
  pi.files = {
    used: async () => used,
    use: async (path: string | null) => { used = path },
    read: async (path: string) => ({ ...(disk.get(path) ?? fail('missing')), writable: true }),
    create: async (path: string, text: string) => (disk.has(path) ? fail('exists') : put(path, text)),
    write: async (path: string, text: string, version: string) => (disk.get(path)?.version === version ? put(path, text) : fail(disk.has(path) ? 'changed' : 'missing')),
    pick: async () => picks && { path: picks, exists: disk.has(picks) },
  }
  vi.resetModules()
  app = await import('./board')
  await app.load()
})

test('choosing the open file again shows what is in it now', async () => {
  expect(await app.start()).toBeNull()
  expect(titles()).toEqual([])
  put(USUAL, FILE)
  picks = USUAL
  await app.choosePlace()
  expect(titles()).toEqual(['Paint the shed', 'Buy a brush'])
  expect(disk.get(USUAL)!.text).toBe(FILE)
})

test('a file that came in the meantime is opened, not made anew', async () => {
  put(USUAL, FILE)
  expect(await app.start()).toBeNull()
  expect(titles()).toEqual(['Paint the shed', 'Buy a brush'])
  expect(disk.get(USUAL)!.text).toBe(FILE)
})

test('opens a file in another folder, and saves a change there with all else as it was', async () => {
  picks = `${HOME}/notes/work.md`
  put(picks, FILE)
  await app.choosePlace()
  expect(used).toBe(picks)
  const { id } = app.getBoard().tasks[1]!
  app.changeTasks((all) => all.map((t) => (t.id === id ? { ...t, title: 'Buy two brushes' } : t)))
  await app.load()
  expect(disk.get(picks)!.text).toBe(FILE.replace('Buy a brush', 'Buy two brushes'))
  expect(disk.has(USUAL)).toBe(false)
})

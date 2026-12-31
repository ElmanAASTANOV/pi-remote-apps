import { beforeEach, expect, test, vi } from 'vitest'
import { newRequest, pair, type Collection } from './request'

const on = vi.hoisted(() => ({ text: null as string | null, version: 0, asked: [] as string[], told: [] as string[], before: null as (() => void) | null }))
const refuse = vi.hoisted(() => (kind: string) => Object.assign(new Error(kind), { kind }))
vi.mock('kit', () => ({
  toPiError: (e: unknown) => e,
  pi: {
    device: { home: '/home/pi' }, unsaved: () => {}, tell: (text: string) => { on.told.push(text) }, ask: async (name: string) => { on.asked.push(name) },
    files: {
      read: async () => { if (on.text === null) throw refuse('missing'); return { text: on.text, version: String(on.version), writable: true } },
      create: async (_: string, text: string) => { on.before?.(); on.before = null; if (on.text !== null) throw refuse('exists'); on.text = text; return { version: String(++on.version) } },
      write: async (_: string, text: string, version: string) => { on.before?.(); on.before = null; if (on.text === null) throw refuse('missing'); if (version !== String(on.version)) throw refuse('changed'); on.text = text; return { version: String(++on.version) } },
    },
  },
}))
const fresh = async () => { vi.resetModules(); return import('./file') }
const settled = async (book: () => { waiting: unknown[] }) => { for (let i = 0; i < 50 && book().waiting.length; i++) await new Promise((done) => setTimeout(done)) }
const names = () => (JSON.parse(on.text!) as { collections: { name: string }[] }).collections.map((c) => c.name)
const add = (name: string) => (all: Collection[]) => [...all, { id: name, name, requests: [] }]
beforeEach(() => Object.assign(on, { text: null, version: 0, asked: [], told: [], before: null }))

test('what is written can be read again, and is short', async () => {
  const { readFile, writeFile } = await fresh()
  const full = newRequest({ id: 'a', name: 'All', to: { app: 'shop', port: 3000 }, url: '/x?a=1', off: [{ ...pair('b', '2', false), at: 1 }], headers: [pair('K', 'v'), pair('N', '', false)], method: 'POST', body: { kind: 'form', text: '', form: [pair('f', '1')], file: null }, anyCertificate: true })
  const all = [{ id: 'c', name: 'Shop', requests: [full, newRequest({ id: 'b', url: 'https://x.de' })] }]
  const text = writeFile(all)
  expect(readFile(text)).toEqual({ collections: all, rest: {} })
  expect(JSON.parse(text).collections[0].requests[1]).toEqual({ id: 'b', name: '', method: 'GET', url: 'https://x.de' })
})

test('takes what people write by hand, and keeps what it does not know', async () => {
  const { readFile, writeFile } = await fresh()
  const { collections, rest } = readFile('{"note":"mine","collections":[{"name":"A","colour":"red","requests":[{"url":"http://x","method":"get","tag":7,"to":{"port":"no"},"headers":[{"name":"H","value":1}]},{"id":"a"},{"id":"a"},3]}]}')!
  const [first, second, third] = collections[0]!.requests
  expect([first!.method, first!.to, first!.headers, first!.body.kind]).toEqual(['GET', null, [pair('H', '')], 'none'])
  expect(second!.id).toBe('a')
  expect(third!.id).not.toBe('a')
  expect(JSON.parse(writeFile(collections, rest))).toMatchObject({ note: 'mine', collections: [{ colour: 'red', requests: [{ tag: 7 }, {}, {}] }] })
  expect([readFile(''), readFile('{'), readFile('[]'), readFile('{"a":1}')]).toEqual([{ collections: [], rest: {} }, null, null, null])
})

test('the first change makes the file, and guards it', async () => {
  const { changeAll, getBook } = await fresh()
  changeAll(add('One'))
  await settled(getBook)
  expect([names(), on.asked]).toEqual([['One'], ['guard']])
})

test('a change goes on top of what somebody else saved', async () => {
  on.text = '{"collections":[{"id":"x","name":"X"}]}'
  const { load, changeAll, getBook } = await fresh()
  await load()
  on.before = () => { on.text = '{"collections":[{"id":"x","name":"X"},{"id":"y","name":"Theirs"}]}'; on.version++ }
  changeAll(add('Mine'))
  await settled(getBook)
  expect(names()).toEqual(['X', 'Theirs', 'Mine'])
  expect(getBook().collections.map((c) => c.name)).toEqual(['X', 'Theirs', 'Mine'])
})

test('makes the file again if somebody deleted it', async () => {
  on.text = '{"collections":[{"id":"x","name":"X"}]}'
  const { load, changeAll, getBook } = await fresh()
  await load()
  on.text = null
  changeAll(add('Mine'))
  await settled(getBook)
  expect(names()).toEqual(['X', 'Mine'])
})

test('never writes over a file that it cannot read', async () => {
  on.text = '{"collections":[{"id":"x",'
  const { load, changeAll, getBook } = await fresh()
  await load()
  expect(getBook().locked).toContain('not in order')
  expect(changeAll(add('Mine'))).toBe(false)
  expect(on.text).toBe('{"collections":[{"id":"x",')
  // Also not if the change came before we knew.
  const again = await fresh()
  again.changeAll(add('Mine'))
  await settled(again.getBook)
  expect([on.text, again.getBook().collections]).toEqual(['{"collections":[{"id":"x",', []])
})

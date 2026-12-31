import { beforeEach, expect, test, vi } from 'vitest'
import type { Test } from './facts'

type Says = Record<string, unknown>
const on = vi.hoisted(() => ({
  text: null as string | null, version: 0, writable: true, asked: [] as string[], told: [] as { text: string; more?: { run?: () => void } | undefined }[], unsaved: false,
  /** What the program says, or an error. */ says: {} as Record<string, unknown>, /** Runs before the file is written. */ before: null as (() => void) | null, /** Runs when this is asked. */ when: {} as Record<string, () => void>,
  gone: false, silent: '', again: '', kept: {} as Record<string, unknown>,
}))
const refuse = vi.hoisted(() => (kind: string, message = kind) => Object.assign(new Error(message), { kind }))
vi.mock('kit', () => {
  const reach = () => { if (on.gone) throw refuse('other', 'No connection') }
  const change = (text: string) => { on.text = text; return { version: String(++on.version) } }
  const first = () => { reach(); on.before?.(); on.before = null; if (!on.writable) throw refuse('denied') }
  return {
    toPiError: (e: unknown) => e,
    pi: {
      device: { home: '/home/pi' }, unsaved: (is: boolean) => { on.unsaved = is }, tell: (text: string, more?: { run?: () => void }) => { on.told.push({ text, more }) },
      kept: (name: string) => on.kept[name], keep: (name: string, value: unknown) => { on.kept[name] = value },
      ask: async (name: string, data: Says) => { on.asked.push(data?.at || data?.server ? `${name} ${data.at ?? data.server}` : name); on.when[name]?.(); reach(); const says = on.says[name]; if (says instanceof Error) throw says; return says },
      // Two lines on the way, and then the answer. What is `silent` never says more than its first line.
      follow: (name: string, data: Says, hear: (line: Says) => void, fail: (e: unknown) => void) => {
        let over = false
        const tell = (line: Says) => { if (!over) hear(line) }
        void (async () => {
          await null
          on.asked.push(data.at || data.server ? `${name} ${data.at ?? data.server}` : name)
          try { reach() } catch (e) { return fail(e) }
          tell({ id: 7 })
          on.when[name]?.()
          if (on.silent === name) return
          if (on.again === name) { tell({ id: 8 }); return }
          for (const step of name === 'disk' ? ['write', 'read', 'smallWrite', 'smallRead'] : [name]) { tell({ step }); tell({ step, speed: 5e6 }) }
          const says = on.says[name]
          if (says instanceof Error) { if (!over) fail(says) } else tell({ done: says })
        })()
        return () => { over = true }
      },
      files: {
        read: async () => { reach(); if (on.text === null) throw refuse('missing'); return { text: on.text, version: String(on.version), writable: on.writable } },
        create: async (_: string, text: string) => { first(); if (on.text !== null) throw refuse('exists'); return change(text) },
        write: async (_: string, text: string, version: string) => { first(); if (on.text === null) throw refuse('missing'); if (version !== String(on.version)) throw refuse('changed'); return change(text) },
      },
    },
  }
})
vi.mock('./texts', () => ({ say: (name: string) => name }))

const card = { at: '/', name: 'SC32G', kind: 'card', size: 1, free: 1, locked: false, writable: true }
const link = { kind: 'wifi', signal: -50, rate: 65 }
const SAYS = {
  about: { disks: [card, { ...card, at: '/boot/old', locked: true }, { ...card, at: '/media/usb', kind: 'usb' }], link, servers: [{ id: 'near', host: 'n.example', by: 'N' }, { id: 'far', host: 'f.example', by: 'F' }], most: { down: 1, up: 1, disk: 1 } },
  near: { id: 'near' }, delay: { ms: 14.26 }, down: { bits: 43.4e6 }, up: { bits: 9.27e6 }, home: { written: 2e6, bits: 39e6, delay: 3.2, busy: 0.95, link }, disk: { write: 17.4e6, read: 22e6, smallWrite: 604.4, smallRead: 1833 },
}
const fresh = async () => { vi.resetModules(); const mine = { ...(await import('./tests')), ...(await import('./run')) }; mine.pace.rest = 0; return mine }
type Mine = Awaited<ReturnType<typeof fresh>>
const settled = async ({ getBook }: Mine) => { for (let i = 0; i < 50 && (getBook().waiting.length || !getBook().ready); i++) await new Promise((done) => setTimeout(done)) }
const later = () => new Promise((done) => setTimeout(done, 5))
const inFile = () => (JSON.parse(on.text!) as { tests: Test[] }).tests
const one = (at: string, note = ''): Test => ({ at: `2026-03-0${at}T10:00:00.000Z`, note })
beforeEach(() => Object.assign(on, { text: null, version: 0, writable: true, asked: [], told: [], unsaved: false, says: { ...SAYS }, before: null, when: {}, gone: false, silent: '', again: '', kept: {} }))

// ---- the test itself

test('measures one part after the other and keeps the result', async () => {
  const mine = await fresh()
  const test = await mine.start()
  await settled(mine)
  expect(on.asked).toEqual(['about', 'near', 'delay near', 'down near', 'up near', 'home', 'home', 'home', 'disk /', 'disk /media/usb'])
  expect(test).toMatchObject({ internet: { download: 43, upload: 9.3, delay: 14, server: 'near' }, home: { speed: 39, delay: 3.2, way: 'wifi', busy: true }, wifi: { signal: -50, rate: 65 }, disks: [{ at: '/', write: 17, smallWrite: 604 }, { at: '/media/usb', kind: 'usb' }] })
  expect(inFile()).toEqual([test])
  expect(mine.getRun().step).toBeNull()
})
test('uses the server that somebody chose, also the next time, and asks no other one', async () => {
  const first = await fresh()
  first.choose('far')
  const mine = await fresh()
  const test = await mine.start()
  expect(on.asked.slice(0, 4)).toEqual(['about', 'delay far', 'down far', 'up far'])
  expect(test!.internet!.server).toBe('far')
  mine.choose(null)
  expect(on.kept.server).toBeUndefined()
})
test('remembers if the processor was the limit', async () => {
  on.says.down = { bits: 9e6, busy: 0.98 }
  on.says.disk = { ...SAYS.disk, busy: 0.54 }
  const test = await (await fresh()).start()
  expect([test!.internet!.busy, test!.disks![0]!.busy]).toEqual([true, 0.54])
})
test('takes the nearest if the chosen server is not there any more', async () => {
  on.kept.server = 'closed'
  await (await fresh()).start()
  expect(on.asked.slice(0, 3)).toEqual(['about', 'near', 'delay near'])
})
test('shows each step, and what came of those before', async () => {
  const mine = await fresh()
  const seen: string[] = []
  on.when.home = () => { const { step, reached } = mine.getRun(); seen.push(`${step!.is} ${JSON.stringify(reached)}`) }
  on.when.disk = () => seen.push(`${mine.getRun().step!.is} ${mine.getRun().speed}`)
  await mine.start()
  expect(seen).toEqual([...Array(3).fill('home {"internet down":43,"internet up":9.3}'), 'write null', 'write null'])
  expect(mine.getRun().reached).toMatchObject({ 'home home': 39, '/ write': 17, '/ read': 22, '/ smallWrite': 604, '/media/usb smallRead': 1833 })
  expect(mine.getRun().speed).toBeNull()
})
test.each(['silent', 'again'] as const)('a step whose connection is %s ends and never starts twice', async (how) => {
  vi.useFakeTimers()
  const mine = await fresh()
  on[how] = 'down'
  const test = mine.start()
  await vi.advanceTimersByTimeAsync(3600)
  await vi.advanceTimersByTimeAsync(100)
  vi.useRealTimers()
  expect((await test)?.home?.speed).toBe(39)
  expect(mine.getRun().problems).toEqual({ internet: 'brokeOff' })
  expect(on.asked.filter((a) => a === 'down near')).toHaveLength(1)
})
test('leaves out what nobody wants to test', async () => {
  const mine = await fresh()
  for (const part of ['internet', '/', '/media/usb']) mine.flip(part)
  await mine.start()
  expect(on.asked).toEqual(['about', 'home', 'home', 'home'])
})
test('one part that fails does not stop the others', async () => {
  const mine = await fresh()
  on.says.down = refuse('other', 'No internet')
  const test = await mine.start()
  expect(mine.getRun().problems).toEqual({ internet: 'No internet' })
  expect(test).not.toHaveProperty('internet')
  expect(test).toHaveProperty('home')
  expect(on.asked).not.toContain('up')
})
test('stops at once when the Pi is gone, and saves what it has when it is back', async () => {
  const mine = await fresh()
  mine.load()
  await settled(mine)
  on.when.home = () => { on.gone = true }
  await mine.start()
  await later()
  expect(mine.getRun()).toMatchObject({ trouble: 'No connection', step: null, problems: {} })
  expect(on.asked.at(-1)).toBe('about')
  expect([mine.getBook().tests.length, on.text, on.unsaved]).toEqual([1, null, true])
  on.gone = false
  mine.load()
  await settled(mine)
  expect(inFile()).toMatchObject([{ internet: { download: 43 } }])
  expect([on.unsaved, mine.getBook().trouble]).toEqual([false, null])
})
test('stopping saves nothing', async () => {
  const mine = await fresh()
  on.when.down = mine.stop
  expect(await mine.start()).toBeNull()
  expect(on.asked).toEqual(['about', 'near', 'delay near', 'down near'])
  expect([on.text, mine.getRun().now, mine.getRun().stopping]).toEqual([null, {}, false])
})
test('stopping counts in the last part too', async () => {
  const mine = await fresh()
  on.when.disk = mine.stop
  expect(await mine.start()).toBeNull()
  expect(on.text).toBeNull()
})
test('a second click starts no second test', async () => {
  const mine = await fresh()
  const [first, second] = await Promise.all([mine.start(), mine.start()])
  expect([first?.home?.speed, second]).toEqual([39, null])
})
test('saves nothing if nothing worked', async () => {
  const mine = await fresh()
  for (const name of ['delay', 'home', 'disk']) on.says[name] = refuse('other')
  expect(await mine.start()).toBeNull()
  expect([Object.keys(mine.getRun().problems).length, on.text]).toEqual([4, null])
})

// ---- the text of the file

const FULL = { at: '2026-03-01T10:00:00.000Z', note: 'Cellar', internet: { download: 6.2, upload: 2, delay: 38 }, home: { speed: 5, delay: null, way: 'wifi', busy: false }, wifi: { signal: -76, rate: null }, disks: [{ at: '/', kind: 'card', name: null, write: 17, read: 22, smallWrite: 600, smallRead: 1800 }] }
test('reads what it wrote, the newest first', async () => {
  const { readFile, writeFile } = await fresh()
  expect(readFile(writeFile([FULL, one('2')] as Test[]))?.tests).toEqual([one('2'), FULL])
  expect([readFile(''), readFile(' \n'), readFile(writeFile([]))]).toEqual(Array(3).fill({ tests: [], rest: {} }))
})
test('knows files that are not its own', async () => {
  const { readFile } = await fresh()
  for (const text of ['{', '[]', '{}', 'null', '{"tests":3}', '{"tests":["mine"]}', '{"tests":[{"at":"soon"}]}']) expect(readFile(text)).toBeNull()
})
test('keeps parts that it does not know, and takes odd values as nothing', async () => {
  const { readFile, writeFile } = await fresh()
  const file = { by: 'me', tests: [{ ...FULL, room: 3, internet: { ...FULL.internet, loss: 1 } }] }
  const is = readFile(JSON.stringify(file))!
  expect(JSON.parse(writeFile(is.tests, is.rest))).toEqual(file)
  const odd = readFile('{"tests":[{"at":"2026-03-01T10:00:00Z","internet":{"download":"fast"},"disks":[{"kind":"tape"},3],"home":7}]}')!
  expect(odd.tests[0]).toEqual({ at: '2026-03-01T10:00:00Z', note: '', internet: { download: 0, upload: 0, delay: 0 }, disks: [{ at: '/', kind: 'disk', name: null, write: 0, read: 0, smallWrite: 0, smallRead: 0 }] })
})

// ---- the file on the Pi

test('two computers save at the same moment, and both tests stay', async () => {
  const mine = await fresh()
  on.text = mine.writeFile([one('1')])
  mine.load()
  await settled(mine)
  on.before = () => { on.text = mine.writeFile([one('2'), one('1')]); on.version++ }
  mine.keep(one('3'))
  await settled(mine)
  expect(inFile()).toEqual([one('3'), one('2'), one('1')])
})
test('both make the file at the same moment', async () => {
  const mine = await fresh()
  mine.load()
  await settled(mine)
  on.before = () => { on.text = mine.writeFile([one('2')]); on.version++ }
  mine.keep(one('3'))
  await settled(mine)
  expect(inFile()).toEqual([one('3'), one('2')])
})
test('a file that somebody deleted is made again', async () => {
  const mine = await fresh()
  on.text = mine.writeFile([one('1')])
  mine.load()
  await settled(mine)
  on.before = () => { on.text = null }
  mine.rename(one('1').at, 'Cellar')
  await settled(mine)
  expect(inFile()).toEqual([one('1', 'Cellar')])
})
test('a deleted test can come back', async () => {
  const mine = await fresh()
  on.text = mine.writeFile([one('2'), one('1')])
  mine.load()
  await settled(mine)
  mine.remove(one('2'))
  await settled(mine)
  expect(inFile()).toEqual([one('1')])
  on.told[0]!.more!.run!()
  await settled(mine)
  expect(inFile()).toEqual([one('2'), one('1')])
})
test.each([['{"mine":true}', true, 'file.broken'], ['{"tests":[]}', false, 'file.onlyRead']])('never writes over %s', async (text, writable, why) => {
  Object.assign(on, { text, writable })
  const mine = await fresh()
  mine.load()
  await settled(mine)
  mine.keep(one('3'))
  await later()
  expect([on.text, mine.getBook().locked, on.told[0]?.text, on.unsaved]).toEqual([text, why, why, false])
  // The new test stays on screen.
  expect(mine.getBook().tests).toEqual([one('3')])
})

import { expect, test } from 'vitest'
import { headline, inOrder, kindOf, long, nameOf, percent, pointsOf, targetOf, topOf, type Past, type Watched } from './facts'

const one = (more: Partial<Watched>): Watched => ({ id: 1, name: 'Shop', kind: 'web', target: 'https://example.org', every: 60, tries: 2, status: 0, word: '', loose: false, paused: false, state: 'up', since: 0, why: null, cert: null, beats: [], day: 1, week: 1, month: 1, ...more })

test('knows what somebody means', () => {
  for (const [text, kind, target] of [
    ['example.org', 'web', 'https://example.org'], ['https://example.org/a', 'web', 'https://example.org/a'], ['nas.local/files', 'web', 'http://nas.local/files'],
    ['nas.local:445', 'port', 'nas.local:445'], ['[::1]:22', 'port', '[::1]:22'],
    ['192.168.1.1', 'ping', '192.168.1.1'], ['nas.local', 'ping', 'nas.local'], ['printer', 'ping', 'printer'], ['fe80::1', 'ping', 'fe80::1'],
  ] as const) {
    expect(kindOf(text), text).toBe(kind)
    expect(targetOf(text, kind), text).toBe(target)
  }
  expect(targetOf('https://example.org/a?b', 'port')).toBe('example.org:443')
  expect(targetOf('http://example.org:8080/a', 'port')).toBe('example.org:8080')
  expect(targetOf('http://example.org:8080/a', 'ping')).toBe('example.org')
  expect(targetOf('192.168.1.5:3000', 'web')).toBe('http://192.168.1.5:3000')
  expect(nameOf('https://www.example.org/')).toBe('example.org')
})

test('never rounds up to all', () => {
  expect([1, 0.99996, 0.9999, 0.995, 0.5, 0, null].map(percent)).toEqual(['100%', '99.99%', '99.99%', '99.5%', '50%', '0%', '–'])
})

test('says how long', () => {
  expect([0, 61_000, 600_000, 7_200_000, 260_000_000].map(long)).toEqual(['1 second', '61 seconds', '10 minutes', '2 hours', '3 days'])
})

test('puts what is down first', () => {
  const all = [one({ id: 1 }), one({ id: 2, state: 'down', paused: true }), one({ id: 3, state: 'down', name: 'Files' }), one({ id: 4 })]
  expect(inOrder(all).map((w) => w.id)).toEqual([3, 1, 2, 4])
  expect(headline(all, false)).toEqual({ tone: 'bad', text: 'Files is down' })
  expect(headline([all[0]!, all[3]!], false).text).toBe('All 2 services answer')
  expect(headline(all, true).tone).toBe('plain')
  expect(headline([all[1]!], false).text).toBe('All are paused')
})

test('leaves a gap where nobody asked', () => {
  const now = 500_000 * 3_600_000
  const past: Past = { hours: [[499_998, 2, 4, 100], [500_000, 0, 3, 0]], days: [[20_833, 10, 10, 200]], falls: [], today: 20_833, quarter: 1 }
  const day = pointsOf('day', one({}), past, now)
  expect(day).toHaveLength(24)
  expect(day.slice(-3).map((p) => [p.ms, p.part])).toEqual([[50, 0.5], [null, null], [null, 0]])
  expect(pointsOf('quarter', one({}), past, now).at(-1)).toMatchObject({ ms: 20, part: 1 })
  expect(pointsOf('last', one({ beats: [[now, 12], [now, -1]] }), null, now).map((p) => p.ms)).toEqual([12, null])
  expect([topOf(day), topOf([]), topOf([{ label: '', ms: 230, part: 1 }])]).toEqual([50, 10, 400])
})

import { expect, test } from 'vitest'
import { aheadBy, certOf, headline, inOrder, isHeard, kindOf, levelOf, long, nameOf, percent, placeOf, placesOf, pointsOf, targetOf, told, toneOf, topOf, wordOf, type Past, type Watched } from './facts'

const one = (more: Partial<Watched>): Watched => ({ id: 1, name: 'Shop', kind: 'web', target: 'https://example.org', every: 60, tries: 2, status: 0, word: '', loose: false, mail: [], paused: false, tell: null, state: 'up', since: 0, why: null, clock: false, cert: null, beats: [], day: 1, week: 1, month: 1, levels: [800, 1800], ...more })

test('knows what somebody means', () => {
  for (const [text, kind, target] of [
    ['example.org', 'web', 'https://example.org'], ['https://example.org/a', 'web', 'https://example.org/a'], ['nas.local/files', 'web', 'http://nas.local/files'],
    ['nas.local:445', 'port', 'nas.local:445'], ['[::1]:22', 'port', '[::1]:22'],
    ['mail.example.org', 'mail', 'mail.example.org'], ['me@example.org', 'mail', 'example.org'], ['mx1.example.org', 'mail', 'mx1.example.org'], ['mail.example.org/inbox', 'web', 'https://mail.example.org/inbox'], ['mail.example.org:993', 'port', 'mail.example.org:993'],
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

test('names the place of a message without its key', () => {
  expect(['https://ntfy.sh/my-pi', 'https://ntfy.home.lan/a?auth=secret', 'https://discord.com/api/webhooks/1234567890/secret', 'https://hooks.slack.com/services/T000/B1234567/secret', 'http://192.168.1.5:8080/hooks/secret'].map(placeOf))
    .toEqual(['ntfy, my-pi', 'ntfy, a', 'Discord …7890', 'Slack …4567', '192.168.1.5:8080'])
})

test('knows if somebody hears of it', () => {
  const [plain, own, none] = [one({}), one({ name: 'Photos', tell: 'https://ntfy.sh/a' }), one({ tell: '' })]
  expect([[], [plain], [own], [none], [own, none], [plain, own]].map((all) => isHeard(all, ''))).toEqual([false, false, true, false, true, false])
  expect([[], [plain], [none], [plain, none]].map((all) => isHeard(all, 'https://x.y'))).toEqual([true, true, false, true])
  expect(placesOf([plain, own, { ...own, name: 'Shop' }, one({ name: 'Files', tell: 'https://ntfy.sh/b' })])).toEqual([['https://ntfy.sh/a', 'Photos'], ['https://ntfy.sh/b', 'Files']])
})

test('says how a certificate is', () => {
  const now = 1_800_000_000_000
  const DAY = 86_400
  const cert = { begin: now / 1000 - 30 * DAY, end: now / 1000 + 60 * DAY, by: 'X', names: ['a'], count: 1, why: null }
  const of = (days: number, more = {}, w = {}) => certOf(one({ cert: now / 1000 + days * DAY, ...w }), { ...cert, end: now / 1000 + days * DAY, ...more }, now)
  expect(certOf(one({}), null, now)).toBeNull()
  expect(of(60)).toEqual({ tone: 'good', text: 'Valid for 60 more days', why: null, gone: 1 / 3 })
  expect([of(1), of(0.5), of(-2)].map((c) => [c?.tone, c?.text])).toEqual([['warn', 'Valid for 1 more day'], ['warn', 'Ends today'], ['bad', 'Ended 2 days ago']])
  expect(of(60, { why: 'No' })).toMatchObject({ tone: 'bad', text: 'Not right', why: 'No' })
  expect(of(60, { why: 'No' }, { loose: true })?.tone).toBe('warn')
  // That of the first version.
  expect(certOf(one({ cert: now / 1000 + 9 * DAY }), null, now)).toEqual({ tone: 'warn', text: 'Valid for 9 more days', why: null, gone: null })
})

test('says how long', () => {
  expect([0, 61_000, 600_000, 7_200_000, 260_000_000].map(long)).toEqual(['1 second', '61 seconds', '10 minutes', '2 hours', '3 days'])
})

test('says how fast an answer was', () => {
  expect([1, 800, 801, 1800, 1801].map((ms) => levelOf(ms, [800, 1800]))).toEqual(['fast', 'fast', 'slow', 'slow', 'very'])
  expect([64, 1234, 2000].map((ms) => told(ms, [800, 1800]))).toEqual(['64 ms', '1.2 s, slow', '2.0 s, very slow'])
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
  const year = pointsOf('year', one({}), past, now)
  expect([year.length, year[0]!.label.includes('2026'), year.at(-1)!.label.includes('2027')]).toEqual([365, true, true])
  expect(pointsOf('last', one({ beats: [[now, 12], [now, -1]] }), null, now).map((p) => p.ms)).toEqual([12, null])
  expect([topOf(day), topOf([]), topOf([{ label: '', ms: 230, part: 1 }])]).toEqual([50, 10, 400])
})

test('blames the clock and not the service', () => {
  const hidden = one({ state: 'down', clock: true })
  expect([toneOf(hidden), wordOf(hidden)]).toEqual(['warn', 'Can’t be checked'])
  expect(headline([hidden, one({ id: 2 })], false)).toEqual({ tone: 'warn', text: 'The clock of your Pi is wrong' })
  expect(headline([one({})], false, true).tone).toBe('warn')
  expect(headline([hidden, one({ id: 2, name: 'Door', state: 'down' })], false).text).toBe('Door is down')
  // A slow answer is no difference between the clocks.
  expect([aheadBy(50, 0, 100), aheadBy(-300, 0, 100), aheadBy(500, 0, 100)]).toEqual([0, -300, 400])
})

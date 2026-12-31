import { expect, test } from 'vitest'
import { diskLevel, levelOf, middle, placeOf, placeOfSmall, rounded, slowPart, type DiskResult, type Home, type Test } from './facts'

const card: DiskResult = { at: '/', kind: 'card', name: null, write: 18, read: 22, smallWrite: 600, smallRead: 1800 }
const home: Home = { speed: 40, delay: 3, way: 'wifi', busy: false }
const net = (download: number) => ({ download, upload: 5, delay: 20 })
const slow = (t: Partial<Test>) => slowPart({ at: '', note: '', ...t }).is

test('says what a speed is good for', () => {
  expect([1, 2, 8, 25, 100].map(levelOf)).toEqual(['slow', 'music', 'video', 'fourK', 'files'])
})
test('says if a disk fits a Pi', () => {
  expect(diskLevel(card)).toBe('good')
  expect(diskLevel({ ...card, smallWrite: 90 })).toBe('slow')
  expect(diskLevel({ ...card, write: 6 })).toBe('slow')
  // One that turns is good for films, and slow for many small files.
  expect(diskLevel({ ...card, kind: 'usb', write: 90, smallWrite: 90 })).toBe('small')
})
test('does not blame a card for the processor of a small Pi', () => {
  // Measured on a Zero W with a good card.
  const zero = { ...card, write: 20, smallWrite: 644, smallRead: 1188 }
  expect([diskLevel(zero), diskLevel({ ...zero, busy: 0.54 })]).toEqual(['slow', 'good'])
  expect(diskLevel({ ...zero, smallRead: 300, busy: 0.99 })).toBe('slow')
  expect(slow({ internet: { ...net(6), busy: true } })).toBe('nothing')
})
test('finds the slow part', () => {
  const [far, near] = [{ signal: -76, rate: 13 }, { signal: -48, rate: 72 }]
  expect(slow({ internet: net(6), home: { ...home, speed: 6 }, wifi: far })).toBe('wifi')
  // Good signal, but whatever goes through the Wi-Fi is equally slow.
  expect(slow({ internet: net(6), home: { ...home, speed: 6 }, wifi: near })).toBe('wifi')
  expect(slow({ internet: net(6), home, wifi: near })).toBe('internet')
  expect(slow({ internet: net(6), home: { ...home, way: 'cable' } })).toBe('internet')
  expect(slow({ internet: net(200), home: { ...home, way: 'cable', speed: 5 } })).toBe('home')
  expect(slow({ internet: net(200), home, disks: [{ ...card, write: 5 }] })).toBe('disk')
  expect(slow({ internet: net(200), home, wifi: near, disks: [card] })).toBe('nothing')
  expect(slow({})).toBe('nothing')
})
test('blames no network for a slow processor or a VPN', () => {
  expect(slow({ internet: net(50), home: { ...home, speed: 6, busy: true }, wifi: { signal: -76, rate: 13 } })).toBe('nothing')
  expect(slow({ internet: net(50), home: { ...home, speed: 6, way: 'vpn' }, wifi: { signal: -50, rate: 65 } })).toBe('nothing')
})
test('places speeds on one scale', () => {
  expect(placeOf(0)).toBeGreaterThan(0)
  expect(placeOf(1e9)).toBe(1)
  expect([placeOfSmall(0) > 0, placeOfSmall(1e9), placeOfSmall(500) < placeOfSmall(1500)]).toEqual([true, 1, true])
  expect(placeOf(80) - placeOf(8)).toBeCloseTo(placeOf(800) - placeOf(80))
})
test('rounds and takes the middle', () => {
  expect([middle([9, 1, 5]), middle([]), rounded(6.24), rounded(41.4)]).toEqual([5, 0, 6.2, 41])
})

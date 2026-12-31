import { expect, test, vi } from 'vitest'

vi.stubGlobal('matchMedia', () => ({ matches: false }))
const { move, rests } = await import('./glide')
const path = (how: 'spring' | 'run', dt: number) => {
  const all: number[] = []
  let is = { at: 0, speed: 0 }
  while (!rests(is, 1, 1) && all.length < 5000) all.push((is = move(is, 1, dt, how)).at)
  return all
}

test('a needle swings a little too far, and rests at its value', () => {
  const all = path('spring', 1 / 60)
  expect(Math.max(...all)).toBeGreaterThan(1.02)
  expect(Math.max(...all)).toBeLessThan(1.2)
  expect(all.at(-1)).toBeCloseTo(1, 2)
  expect(all.length / 60).toBeLessThan(1.6)
})
test('a number never runs past its value', () => {
  const all = path('run', 1 / 60)
  expect(Math.max(...all)).toBeLessThanOrEqual(1)
  expect(all.length / 60).toBeLessThan(1)
})
test('a slow phone sees the same swing', () => {
  expect(Math.max(...path('spring', 0.05))).toBeLessThan(1.2)
})

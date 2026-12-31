import { expect, test } from 'vitest'
import { makePassword, wrongWith } from './password'

test('makes a password that is good enough, and another one each time', () => {
  const all = new Set(Array.from({ length: 50 }, makePassword))
  expect(all.size).toBe(50)
  for (const p of all) { expect(p).toMatch(/^[a-z]+(-[a-z]+){4}$/); expect(wrongWith(p)).toBeNull() }
})
test('says what is wrong with one', () => {
  expect(wrongWith('1234567')).toContain('8')
  expect(wrongWith('12345678')).toBeNull()
  expect(wrongWith('x'.repeat(201))).toContain('long')
})

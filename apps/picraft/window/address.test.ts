import { expect, test } from 'vitest'
import { best } from './address'

const both = ['http://pi.local:8098', 'http://picraft.local']
test('shows the easy address, unless somebody chose another', () => {
  expect(best(both, null)).toBe('http://picraft.local')
  expect(best(both, both[0]!)).toBe(both[0])
  expect(best([both[0]!], 'http://gone.local')).toBe(both[0])
  expect(best([], null)).toBe('')
})

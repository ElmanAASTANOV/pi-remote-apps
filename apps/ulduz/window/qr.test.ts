import { expect, test } from 'vitest'
import { qr } from './qr'

/** Another program read this one back. All lengths up to 106 were tried like that once. */
const KNOWN = 'jtpj3 a6zb5 eiqu5 el1zx ejjvh a7eip jvfy7 15hc jnhyi 79xnm de9uz 61ta9 j88gn b8uy2 cdg0r cjpl5 evfuc 2djw jvtcv a67ff ekjy6 ekk53 el2xx a7pmh jvayn'
test('makes the code that a camera reads', () => {
  const rows = qr('http://raspberrypi.local:8097')!
  expect(rows.map((r) => parseInt(r.map(Number).join(''), 2).toString(36)).join(' ')).toBe(KNOWN)
})
test('grows with the address, and says when it is too long', () => {
  expect([1, 17, 18, 32, 53, 78, 106].map((n) => qr('x'.repeat(n))!.length)).toEqual([21, 21, 25, 25, 29, 33, 37])
  expect(qr('x'.repeat(107))).toBeNull()
})

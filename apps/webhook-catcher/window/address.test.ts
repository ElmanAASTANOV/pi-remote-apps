import { expect, test } from 'vitest'
import { addressIn, isHere } from './address'

test('knows which address somebody means', () => {
  const means: Record<string, string | null> = {
    '7070': 'http://localhost:7070/', '7070/hook?a=1': 'http://localhost:7070/hook?a=1', 'localhost:3000/x': 'http://localhost:3000/x',
    '192.168.1.20/hook': 'http://192.168.1.20/hook', 'nas.local:8080': 'http://nas.local:8080/', 'nas/hook': 'http://nas/hook', '[::1]:9': 'http://[::1]:9/',
    'example.com/hook#part': 'https://example.com/hook', ' https://example.com ': 'https://example.com/', 'http://example.com': 'http://example.com/', 'https://bücher.de': 'https://xn--bcher-kva.de/',
    '': null, 'http://': null, 'ftp://example.com': null, 'https://me:key@example.com': null, '99999': null,
  }
  for (const [text, url] of Object.entries(means)) expect(addressIn(text)?.href ?? null, text).toBe(url)
})
test('knows the device itself', () => {
  expect(['localhost:1', '127.0.0.1', '[::1]:9'].every((a) => isHere(addressIn(a)!))).toBe(true)
  expect(isHere(addressIn('localhost.example.com')!)).toBe(false)
})

import { expect, test } from 'vitest'
import { addressOf, fromCurl, hereOf, newRequest, pair, queryOf, rowsOf, tidy, toCurl, withQuery, withRows } from './request'

test('the query goes into rows and back', () => {
  expect(queryOf('/a?x=1&y=a%20b&z&q=%7B#top')).toEqual([pair('x', '1'), pair('y', 'a b'), pair('z'), pair('q', '{')])
  expect(withQuery('/a?old=1', [pair('x', 'a b&c'), pair('no', '1', false), pair('t', '{x}'), pair(), pair('at', '10:30')])).toBe('/a?x=a%20b%26c&t=%7Bx%7D&at=10:30')
  expect(withQuery('/a?old=1', [])).toBe('/a')
  expect(queryOf('/a?bad=%')).toEqual([pair('bad', '%')])
})

test('a row that is switched off keeps its place', () => {
  const rows = [pair('a', '1'), pair('b', '2', false), pair('c', '3')]
  expect(withRows('/x', rows)).toEqual({ url: '/x?a=1&c=3', off: [{ ...pair('b', '2', false), at: 1 }] })
  expect(rowsOf(withRows('/x', rows))).toEqual(rows)
  expect(rowsOf(withRows('/x', [...rows, pair('n')]))).toEqual([...rows, pair('n')])
  expect(rowsOf(withRows('/x', [pair('', '7')]))).toEqual([pair('', '7')])
})

test('an app or a whole address', () => {
  expect(addressOf(newRequest({ to: { app: 'shop', port: 3000 }, url: 'api' }))).toBe('http://localhost:3000/api')
  expect(addressOf(newRequest({ url: 'example.com/x' }))).toBe('http://example.com/x')
  expect(hereOf('http://localhost:3000/a?b')).toEqual({ port: 3000, rest: '/a?b' })
  expect(hereOf('127.0.0.1')).toEqual({ port: 80, rest: '/' })
  expect(hereOf('http://localhost.example.com/')).toBeNull()
})

test('reads a line for curl', () => {
  const r = fromCurl(`curl -X PUT 'http://localhost:3000/a?b=1' \\\n  -H "Authorization: Bearer abc" -H 'Content-Type: application/json' -H 'X-A: it'\\''s' --data-raw '{"a":1}' --compressed`)!
  expect(r).toMatchObject({ method: 'PUT', url: 'http://localhost:3000/a?b=1', headers: [pair('Authorization', 'Bearer abc'), pair('X-A', "it's")], body: { kind: 'json', text: '{\n  "a": 1\n}' } })
  expect(fromCurl('curl example.com -d a=1 -d b=2')).toMatchObject({ method: 'POST', url: 'http://example.com', body: { kind: 'form', form: [pair('a', '1'), pair('b', '2')] } })
  expect(fromCurl('curl -XDELETE -u me:pass:word https://x.de/1')).toMatchObject({ method: 'DELETE', headers: [pair('Authorization', 'Basic bWU6cGFzczp3b3Jk')] })
  expect(fromCurl('curl -G https://x.de/s -d q=a')).toMatchObject({ method: 'GET', url: 'https://x.de/s?q=a', body: { kind: 'none' } })
  expect(fromCurl('wget x')).toBeNull()
  expect(fromCurl('curl -s')).toBeNull()
})

test('writes a line for curl that it can read again', () => {
  const r = newRequest({ method: 'POST', url: 'https://x.de/a?b=1&c=2', headers: [pair('Authorization', 'Bearer abc'), pair('X-A', "it's"), pair('No', '1', false)], body: { kind: 'json', text: '{\n  "a": "$HOME"\n}', form: [], file: null }  })
  const line = toCurl(r)
  expect(line).toContain(`-H 'Authorization: Bearer abc'`)
  expect(line).not.toContain('No: 1')
  expect(fromCurl(line)).toMatchObject({ method: 'POST', url: r.url, headers: [pair('Authorization', 'Bearer abc'), pair('X-A', "it's")], body: { kind: 'json', text: r.body.text } })
})

test('puts JSON in order', () => {
  expect(tidy('{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}')
  expect(tidy('{a}')).toBeNull()
})

import { expect, test } from 'vitest'
import { addressOf, fill, fromCurl, hereOf, missingIn, newRequest, pair, queryOf, rowsOf, tidy, toCurl, withQuery, withRows } from './request'

test('the query goes into rows and back', () => {
  expect(queryOf('/a?x=1&y=a%20b&z&q=%7B#top')).toEqual([pair('x', '1'), pair('y', 'a b'), pair('z'), pair('q', '{')])
  expect(withQuery('/a?old=1', [pair('x', 'a b&c'), pair('no', '1', false), pair('t', '{{token}}'), pair(), pair('at', '10:30')])).toBe('/a?x=a%20b%26c&t={{token}}&at=10:30')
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
  expect(addressOf(newRequest({ url: '{{base}}/x' }))).toBe('{{base}}/x')
  expect(hereOf('http://localhost:3000/a?b')).toEqual({ port: 3000, rest: '/a?b' })
  expect(hereOf('127.0.0.1')).toEqual({ port: 80, rest: '/' })
  expect(hereOf('http://localhost.example.com/')).toBeNull()
})

test('values fill in, but a secret one stays hidden', () => {
  const values = [{ name: 'id', value: '7', secret: false }, { name: 'token', value: '', secret: true }]
  expect(fill('/o/{{id}}?t={{ token }}&n={{no}}', values)).toBe('/o/7?t={{ token }}&n={{no}}')
  const r = newRequest({ url: '/{{id}}/{{no}}', headers: [pair('A', '{{off}}', false), pair('B', '{{token}}')] })
  expect(missingIn(r, values)).toEqual(['no'])
})

test('reads a line for curl', () => {
  const r = fromCurl(`curl -X PUT 'http://localhost:3000/a?b=1' \\\n  -H "Authorization: Bearer abc" -H 'Content-Type: application/json' -H 'X-A: it'\\''s' --data-raw '{"a":1}' --compressed`)!
  expect(r).toMatchObject({ method: 'PUT', url: 'http://localhost:3000/a?b=1', headers: [pair('X-A', "it's")], auth: { kind: 'token', token: 'abc' }, body: { kind: 'json', text: '{\n  "a": 1\n}' } })
  expect(fromCurl('curl example.com -d a=1 -d b=2')).toMatchObject({ method: 'POST', url: 'http://example.com', body: { kind: 'form', form: [pair('a', '1'), pair('b', '2')] } })
  expect(fromCurl('curl -XDELETE -u me:pass:word https://x.de/1')).toMatchObject({ method: 'DELETE', auth: { kind: 'basic', user: 'me', password: 'pass:word' } })
  expect(fromCurl('curl -G https://x.de/s -d q=a')).toMatchObject({ method: 'GET', url: 'https://x.de/s?q=a', body: { kind: 'none' } })
  expect(fromCurl('wget x')).toBeNull()
  expect(fromCurl('curl -s')).toBeNull()
})

test('writes a line for curl that it can read again', () => {
  const r = newRequest({ method: 'POST', url: 'https://x.de/a?b=1&c=2', headers: [pair('X-A', "it's"), pair('No', '1', false)], body: { kind: 'json', text: '{\n  "a": "$HOME"\n}', form: [], file: null }, auth: { kind: 'token', token: '{{t}}', user: '', password: '' } })
  const line = toCurl(r, [{ name: 't', value: 'abc', secret: false }])
  expect(line).toContain(`-H 'Authorization: Bearer abc'`)
  expect(line).not.toContain('No: 1')
  expect(fromCurl(line)).toMatchObject({ method: 'POST', url: r.url, headers: [pair('X-A', "it's")], body: { kind: 'json', text: r.body.text }, auth: { kind: 'token', token: 'abc' } })
})

test('puts JSON in order', () => {
  expect(tidy('{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}')
  expect(tidy('{a}')).toBeNull()
})

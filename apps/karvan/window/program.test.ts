import { expect, test, vi } from 'vitest'
import { followed, newRequest, pair } from './request'

vi.mock('kit', () => ({ PiError: class extends Error {}, pi: { device: { name: 'zero' }, kept: () => undefined } }))
const { fileNameOf, wishOf } = await import('./program')
const body = (more: object) => ({ kind: 'none' as const, text: '', form: [], file: null, ...more })

test('says to the program what to send', () => {
  const shop = { app: 'shop', port: 3000 }
  expect(wishOf(newRequest({ to: shop, url: '/a', headers: [pair(' X ', '1'), pair('No', '1', false), pair()], body: body({ kind: 'json', text: '{}' }) }), 'Shop')).toEqual({ wish: { method: 'GET', url: 'http://localhost:3000/a', headers: [['X', '1']], body: null, any_certificate: false, app: { name: 'shop', title: 'Shop' } } })
  const post = (more: object, headers = [pair('A', '1')]) => wishOf(newRequest({ method: 'POST', url: 'https://bücher.example:81/ö', headers, body: body(more) }), null)
  expect(post({ kind: 'json', text: '{}' }).wish).toMatchObject({ url: 'https://xn--bcher-kva.example:81/ö', body: '{}', headers: [['A', '1'], ['Content-Type', 'application/json']], app: null })
  expect(post({ kind: 'json', text: '{}' }, [pair('content-type', 'application/ld+json')]).wish).toMatchObject({ headers: [['content-type', 'application/ld+json']] })
  expect(post({ kind: 'form', form: [pair('a', 'x y&z+'), pair('off', '1', false)] }).wish).toMatchObject({ body: 'a=x+y%26z%2B' })
  expect(post({ kind: 'file', file: '/home/pi/a.JPG' })).toMatchObject({ file: '/home/pi/a.JPG', wish: { body: null, headers: [['A', '1'], ['Content-Type', 'image/jpeg']] } })
})

test('goes where an answer leads, and takes no keys to others', () => {
  const r = newRequest({ method: 'POST', to: { app: 'shop', port: 3000 }, url: '/a/b?c', headers: [pair('Authorization', 'x'), pair('X-Api-Key', 'x'), pair('Accept', '*/*')], body: body({ kind: 'json', text: '{}' }) })
  expect(followed(r, 303, '../z?q=1')).toMatchObject({ method: 'GET', to: { port: 3000 }, url: '/z?q=1', body: { kind: 'none', text: '{}' }, headers: r.headers })
  expect(followed(r, 307, 'http://localhost:3000/new')).toMatchObject({ method: 'POST', to: { port: 3000 }, url: '/new', body: { kind: 'json' } })
  expect(followed(r, 302, 'https://x.de/')).toMatchObject({ method: 'GET', to: null, url: 'https://x.de/', headers: [pair('Accept', '*/*')] })
  // The same place without https is another one.
  expect(followed(newRequest({ url: 'https://x.de/a', headers: r.headers }), 301, 'http://x.de/a').headers).toHaveLength(1)
})

test('finds a name for a saved answer', () => {
  const name = (url: string, ...headers: [string, string][]) => fileNameOf(newRequest({ url }), { headers } as never)
  expect(name('http://x/img/tea.png?s=1')).toBe('tea.png')
  expect(name('http://x/api/orders', ['Content-Type', 'application/json; charset=utf-8'])).toBe('orders.json')
  expect(name('http://x/', ['content-disposition', 'attachment; filename="a b.pdf"'])).toBe('a b.pdf')
  expect(name('http://x')).toBe('answer')
})

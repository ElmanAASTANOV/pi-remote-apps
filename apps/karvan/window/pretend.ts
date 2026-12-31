/** Stands in for the Pi while the design is looked at. The program in Rust takes its place. */
import { PiError } from 'kit'
import { addressOf, fill, hereOf, newRequest, pair, type Collection, type Req, type Value } from './request'

export interface App { name: string; title: string; port: number; running: boolean; address: string | null }
export interface Times { find: number; reach: number; safe: number; wait: number; load: number }
export interface Answer { status: number; headers: [string, string][]; text: string | null; image: string | null; bytes: number; times: Times }

export const APPS: App[] = [
  { name: 'shop', title: 'Shop', port: 3000, running: true, address: 'https://shop.local' },
  { name: 'weather', title: 'Weather station', port: 8000, running: true, address: 'http://weather.local' },
  { name: 'doorbell', title: 'Doorbell', port: 5050, running: true, address: null },
  { name: 'blog', title: 'Blog', port: 4321, running: false, address: 'https://blog.local' },
]
export const PORTS = [8095, 9090]

const json = (value: unknown) => JSON.stringify(value, null, 2)
const body = (kind: 'json' | 'form', text = '', form: Req['body']['form'] = []) => ({ kind, text, form, file: null })
const token = { kind: 'token' as const, token: '{{token}}', user: '', password: '' }
const shop = { app: 'shop', port: 3000 }, weather = { app: 'weather', port: 8000 }
export const SAMPLE: Collection[] = [
  { id: 'c1', name: 'Shop', values: [{ name: 'token', value: '', secret: true }, { name: 'customer', value: 'lena', secret: false }], requests: [
    newRequest({ id: 'orders', name: 'All orders', to: shop, url: '/api/orders?customer={{customer}}&limit=20', auth: token, headers: [pair('Accept', 'application/json')], off: [{ ...pair('status', 'open', false), at: 2 }] }),
    newRequest({ id: 'order', name: 'New order', method: 'POST', to: shop, url: '/api/orders', auth: token, body: body('json', json({ customer: '{{customer}}', items: [{ sku: 'tea-green', count: 2 }], gift: true })) }),
    newRequest({ id: 'price', name: 'Change a price', method: 'PATCH', to: shop, url: '/api/items/tea-green', auth: token, body: body('json', json({ price: 6.5 })) }),
    newRequest({ id: 'cancel', name: 'Cancel an order', method: 'DELETE', to: shop, url: '/api/orders/1042', auth: token }),
    newRequest({ id: 'picture', name: 'Picture of an item', to: shop, url: '/img/tea-green.svg' }),
  ] },
  { id: 'c2', name: 'Weather', values: [], requests: [
    newRequest({ id: 'now', name: 'Right now', to: weather, url: '/now' }),
    newRequest({ id: 'old', name: 'Old address', to: weather, url: '/v1/now' }),
    newRequest({ id: 'slow', name: 'Whole year', to: weather, url: '/history?days=365' }),
  ] },
  { id: 'c3', name: 'Outside', values: [], requests: [
    newRequest({ id: 'zen', name: 'A word from GitHub', url: 'https://api.github.com/zen' }),
    newRequest({ id: 'post', name: 'Blog posts', to: { app: 'blog', port: 4321 }, url: '/feed.json' }),
  ] },
]

const TEA = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><rect width="320" height="220" fill="#e9f3e2"/><path d="M90 80h120v50a50 50 0 0 1-50 50h-20a50 50 0 0 1-50-50z" fill="#fff"/><path d="M210 92h14a22 22 0 0 1 0 44h-16" fill="none" stroke="#fff" stroke-width="12"/><path d="M98 88h104v16H98z" fill="#8fbf5a"/><path d="M125 62c-8-12 8-16 0-30M150 62c-8-12 8-16 0-30M175 62c-8-12 8-16 0-30" fill="none" stroke="#b8d3a5" stroke-width="6" stroke-linecap="round"/></svg>`
const ORDERS = { total: 3, orders: [
  { id: 1044, customer: 'lena', paid: true, total: 23.5, items: [{ sku: 'tea-green', count: 2 }, { sku: 'cup-blue', count: 1 }], note: null },
  { id: 1043, customer: 'lena', paid: true, total: 6.5, items: [{ sku: 'tea-green', count: 1 }], note: 'Leave it at the door' },
  { id: 1042, customer: 'lena', paid: false, total: 41, items: [{ sku: 'pot-iron', count: 1 }], note: null },
] }

function answerTo(r: Req, values: Value[]): Answer {
  const url = fill(addressOf(r), values), here = hereOf(url)
  const far = !here, safe = url.startsWith('https:')
  const make = (status: number, type: string, text: string | null, more: [string, string][] = [], wait = 18): Answer => ({
    status, text, image: null, bytes: text ? new TextEncoder().encode(text).length : 0,
    headers: [...(type ? [['content-type', type] as [string, string]] : []), ['date', new Date().toUTCString()], ['server', far ? 'github.com' : 'node'], ...more],
    times: { find: far ? 21 : 0, reach: far ? 18 : 1, safe: safe ? 64 : 0, wait: wait + Math.round(Math.random() * 9), load: text && text.length > 400 ? 6 : 1 },
  })
  if (!here) {
    if (/github/.test(url)) return make(200, 'text/plain; charset=utf-8', 'Keep it logically awesome.', [['x-ratelimit-remaining', '58']], 96)
    throw new PiError('missing', `No server has the name ${url.split('/')[2] || 'you typed'}`)
  }
  const app = APPS.find((a) => a.port === here.port)
  if (!app?.running) throw new PiError('missing', `Nothing listens on port ${here.port}. Start ${app?.title ?? 'your app'} first`)
  const path = here.rest.split('?')[0]
  const as = (status: number, value: unknown, wait?: number) => make(status, 'application/json; charset=utf-8', json(value), [['cache-control', 'no-store']], wait)
  if (app.name === 'shop') {
    if (path === '/api/orders') return r.method === 'POST' ? as(201, { id: 1045, customer: 'lena', paid: false, total: 13, created: new Date().toISOString() }, 42) : as(200, ORDERS, 31)
    if (path?.startsWith('/api/orders/') && r.method === 'DELETE') return make(204, '', null)
    if (path?.startsWith('/api/items/')) return as(422, { error: 'price_too_low', message: 'The price has to be at least 7.00' })
    if (path?.endsWith('.svg')) return { ...make(200, 'image/svg+xml', null), image: `data:image/svg+xml,${encodeURIComponent(TEA)}`, bytes: TEA.length }
  }
  if (app.name === 'weather') {
    if (path === '/now') return as(200, { temperature: 21.4, humidity: 48, pressure: 1016.2, wind: { speed: 3.1, from: 'NW' }, rain: false }, 9)
    if (path === '/v1/now') return make(301, '', null, [['location', '/now']])
    if (path === '/history') return as(200, { days: 365, average: 11.8, warmest: { on: '2026-07-14', temperature: 34.9 }, coldest: { on: '2026-01-22', temperature: -8.3 } }, 5200)
  }
  return as(404, { error: 'not_found', path })
}
export async function send(r: Req, values: Value[]): Promise<Answer> {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  try {
    const answer = answerTo(r, values)
    // Long enough to see how it looks. The real one is as fast as the app.
    await wait(Math.max(700, answer.times.wait))
    return answer
  } catch (e) { await wait(700); throw e }
}

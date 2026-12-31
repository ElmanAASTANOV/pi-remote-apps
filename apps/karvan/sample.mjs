/** A few apps to send requests to, a Stoker and a Flue that know them, and some saved requests, for ./try. */
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'

// The path of a socket has to be short.
const ROOT = `/tmp/karvan-try-${process.getuid?.() ?? 0}`
export const env = { STOKER_ROOT: ROOT, FLUE_ROOT: ROOT }

const APPS = [['shop', 'Shop', 3070, true, 'home'], ['weather', 'Weather station', 8070, true, null], ['doorbell', 'Doorbell', 5070, true], ['blog', 'Blog', 4370, false, 'home']]
const TEA = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><rect width="320" height="220" fill="#e9f3e2"/><path d="M90 80h120v50a50 50 0 0 1-50 50h-20a50 50 0 0 1-50-50z" fill="#fff"/><path d="M210 92h14a22 22 0 0 1 0 44h-16" fill="none" stroke="#fff" stroke-width="12"/><path d="M98 88h104v16H98z" fill="#8fbf5a"/><path d="M125 62c-8-12 8-16 0-30M150 62c-8-12 8-16 0-30M175 62c-8-12 8-16 0-30" fill="none" stroke="#b8d3a5" stroke-width="6" stroke-linecap="round"/></svg>'
const ORDERS = { total: 3, orders: [
  { id: 1044, customer: 'lena', paid: true, total: 23.5, items: [{ sku: 'tea-green', count: 2 }, { sku: 'cup-blue', count: 1 }], note: null },
  { id: 1043, customer: 'lena', paid: true, total: 6.5, items: [{ sku: 'tea-green', count: 1 }], note: 'Leave it at the door' },
  { id: 1042, customer: 'lena', paid: false, total: 41, items: [{ sku: 'pot-iron', count: 1 }], note: null },
] }
const json = (status, value) => [status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(value)]
/** What each app answers, and after how many milliseconds. */
const ANSWERS = {
  shop: (method, url, body) => {
    if (url === '/api/orders') return method === 'POST' ? [42, json(201, { id: 1045, ...body, paid: false, created: new Date() })] : [31, json(200, ORDERS)]
    if (url.startsWith('/api/orders/') && method === 'DELETE') return [12, [204, {}, '']]
    if (url.startsWith('/api/items/')) return [18, json(422, { error: 'price_too_low', message: 'The price has to be at least 7.00' })]
    if (url === '/img/tea-green.svg') return [9, [200, { 'Content-Type': 'image/svg+xml' }, TEA]]
    if (url === '/film.mp4') return [9, [200, { 'Content-Type': 'video/mp4' }, Buffer.alloc(3_000_000)]]
    if (url === '/log') return [9, [200, { 'Content-Type': 'text/plain' }, 'A line of a long log, with a "quote"\n'.repeat(80_000)]]
  },
  weather: (_, url) => {
    if (url === '/now') return [9, json(200, { temperature: 21.4, humidity: 48, pressure: 1016.2, wind: { speed: 3.1, from: 'NW' }, rain: false })]
    if (url === '/v1/now') return [7, [301, { Location: '/now' }, '']]
    if (url === '/history') return [5200, json(200, { days: 365, average: 11.8, warmest: { on: '2026-07-14', temperature: 34.9 }, coldest: { on: '2026-01-22', temperature: -8.3 } })]
  },
}
const key = { name: 'Authorization', value: 'Bearer demo-3f9a1c' }
const body = (value) => ({ kind: 'json', text: JSON.stringify(value, null, 2) })
const [shop, weather, blog] = [{ app: 'shop', port: 3070 }, { app: 'weather', port: 8070 }, { app: 'blog', port: 4370 }]
const REQUESTS = { collections: [
  { id: 'c1', name: 'Shop', requests: [
    { id: 'orders', name: 'All orders', method: 'GET', to: shop, url: '/api/orders?customer=lena&limit=20', off: [{ name: 'status', value: 'open', at: 2 }], headers: [key, { name: 'Accept', value: 'application/json' }] },
    { id: 'order', name: 'New order', method: 'POST', to: shop, url: '/api/orders', headers: [key], body: body({ customer: 'lena', items: [{ sku: 'tea-green', count: 2 }], gift: true }) },
    { id: 'price', name: 'Change a price', method: 'PATCH', to: shop, url: '/api/items/tea-green', headers: [key], body: body({ price: 6.5 }) },
    { id: 'cancel', name: 'Cancel an order', method: 'DELETE', to: shop, url: '/api/orders/1042', headers: [key] },
    { id: 'picture', name: 'Picture of an item', method: 'GET', to: shop, url: '/img/tea-green.svg' },
  ] },
  { id: 'c2', name: 'Weather', requests: [
    { id: 'now', name: 'Right now', method: 'GET', to: weather, url: '/now' },
    { id: 'old', name: 'Old address', method: 'GET', to: weather, url: '/v1/now' },
    { id: 'slow', name: 'Whole year', method: 'GET', to: weather, url: '/history?days=365' },
  ] },
  { id: 'c3', name: 'Outside', requests: [
    { id: 'zen', name: 'A word from GitHub', method: 'GET', url: 'https://api.github.com/zen' },
    { id: 'post', name: 'Blog posts', method: 'GET', to: blog, url: '/feed.json' },
  ] },
] }

export function files(home) {
  for (const [name, , port, runs] of APPS) if (runs) http.createServer(async (request, response) => {
    let text = ''
    for await (const part of request) text += part
    const url = request.url.split('?')[0]
    let sent = {}
    try { sent = JSON.parse(text) } catch { /* it shows what it can */ }
    const [ms, [status, headers, says]] = ANSWERS[name]?.(request.method, url, sent) ?? [5, json(404, { error: 'not_found', path: url })]
    setTimeout(() => response.writeHead(status, { ...headers, 'Content-Length': Buffer.byteLength(says) }).end(says), ms)
  }).on('error', (e) => console.log(`${name} can't run: ${e.message}`)).listen(port, '127.0.0.1')
  fs.mkdirSync(`${ROOT}/run`, { recursive: true })
  fs.mkdirSync(`${ROOT}/var/lib/flue`, { recursive: true })
  fs.writeFileSync(`${ROOT}/var/lib/flue/addresses.json`, JSON.stringify({ http: 80, https: 443, site: APPS.filter((a) => a.length > 4).map(([app, , , , certificate]) => ({ host: `${app}.local`, app, certificate, route: [] })), forward: [] }))
  fs.rmSync(`${ROOT}/run/stoker.sock`, { force: true })
  net.createServer((line) => line.on('error', () => {}).once('data', () => line.end(`${JSON.stringify({ ok: { services: APPS.map(([name, title, port, runs]) => ({ name, title, phase: runs ? 'running' : 'stopped', ports: [port] })), broken: [] } })}\n`))).listen(`${ROOT}/run/stoker.sock`)
  fs.writeFileSync(path.join(home, 'Requests.json'), `${JSON.stringify(REQUESTS, null, 2)}\n`)
  fs.writeFileSync(path.join(home, 'door.jpg'), 'Not really a picture')
}

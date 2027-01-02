/** Some services to watch, and what they did until now, for ./try. */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const PORT = 8097
const SAMPLES = [
  ['Website', 'web', 'https://example.org', 64, [[212, 6, 'It did not answer in time']]],
  ['Photos', 'web', `http://localhost:${PORT}/photos`, 38, [[611, 9, 'It did not answer in time'], [139, 41, 'It is there, but nothing listens on this port'], [0.6, 4, 'It answered with 502']]],
  ['Door bell', 'web', `http://localhost:${PORT}/bell`, 22, [[803, 190, 'It did not answer in time'], [52, 75, 'There is no way to it in the network'], [0.2, null, 'It answered with 503']]],
  ['Home Assistant', 'web', `http://localhost:${PORT}/home`, 85],
  ['Weather station', 'web', `http://localhost:${PORT}/weather`, 1150],
  ['Shared files', 'port', `localhost:${PORT}`, 3],
  ['Router', 'ping', '127.0.0.1', 2],
  ['Old blog', 'web', 'https://example.net', 120, [[400, 2600, 'Its certificate is too old']]],
]
export function files(home) {
  http.createServer((request, response) => setTimeout(() => response.writeHead(request.url === '/bell' ? 503 : 200).end('Hello'), (request.url === '/weather' ? 700 : 15) + Math.random() * (request.url === '/weather' ? 1400 : 60))).on('error', () => {}).listen(PORT)
  const data = path.join(home, '../data')
  if (fs.existsSync(path.join(data, 'checks.json'))) return
  const now = Date.now()
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const HOUR = 3_600_000
  const history = {}
  const checks = SAMPLES.map(([name, kind, target, ms, outages = []], i) => {
    const id = i + 1
    const down = name === 'Door bell'
    const wave = (h) => ms * (1 + (ms > 1000 ? 0.6 : 0.35) * Math.sin(h / 3.8) + 0.3 * random())
    const falls = outages.map(([hours, minutes, why]) => [now - hours * HOUR, minutes === null ? null : now - hours * HOUR + minutes * 60_000, why])
    const missed = (from, to) => falls.reduce((sum, [a, b]) => sum + Math.max(0, Math.round((Math.min(to, b ?? now) - Math.max(from, a)) / 60_000)), 0)
    const off = new Date().getTimezoneOffset() * 60_000
    const span = (n, long, shift, h) => { const all = long / 60_000; const right = all - missed(n * long + shift, (n + 1) * long + shift); return [n, right, all, Math.round(right * wave(h))] }
    const hour = Math.floor(now / HOUR)
    const day = Math.floor((now - off) / (24 * HOUR))
    history[id] = {
      state: down ? 'down' : 'up', since: down ? falls.at(-1)[0] : now - 9 * 24 * HOUR, why: down ? falls.at(-1)[2] : null, cert: target.startsWith('https') ? Math.floor(now / 1000) + 61 * 86_400 : null,
      beats: Array.from({ length: 58 }, (_, n) => { const at = now - (58 - n) * 60_000; return [at, missed(at, at + 60_000) ? -1 : Math.max(1, Math.round(wave(n / 4)))] }),
      hours: Array.from({ length: 168 }, (_, n) => span(hour - 167 + n, HOUR, 0, n)), days: Array.from({ length: 365 }, (_, n) => span(day - 364 + n, 24 * HOUR, off, n)), falls,
    }
    return { id, name, kind, target, every: 60, tries: 2, paused: name === 'Old blog' }
  })
  fs.writeFileSync(path.join(data, 'checks.json'), JSON.stringify({ next: SAMPLES.length + 1, checks }))
  fs.writeFileSync(path.join(data, 'history.json'), JSON.stringify(history))
}

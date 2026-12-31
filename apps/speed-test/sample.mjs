/** Some earlier tests, for ./try: a Pi behind two walls, then next to the router. */
import fs from 'node:fs'
import path from 'node:path'

const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString()
const card = { at: '/', kind: 'card', name: 'SC32G', write: 17.6, read: 22.4, smallWrite: 612, smallRead: 1840 }
const TESTS = [
  { at: ago(2), note: 'Next to the router', internet: { download: 41, upload: 18, delay: 14, server: 'frankfurt' }, home: { speed: 38, delay: 3.1, way: 'wifi', busy: false }, wifi: { signal: -48, rate: 72 }, disks: [card] },
  { at: ago(3), note: 'In the cellar', internet: { download: 6.2, upload: 2.1, delay: 38, server: 'frankfurt' }, home: { speed: 5.8, delay: 12, way: 'wifi', busy: false }, wifi: { signal: -76, rate: 13 }, disks: [{ ...card, write: 17.1, read: 22.6, smallWrite: 598, smallRead: 1822 }] },
  { at: ago(26), note: 'Old card', disks: [{ at: '/', kind: 'card', name: 'SD04G', write: 6.4, read: 18.2, smallWrite: 88, smallRead: 1120 }] },
  { at: ago(75), note: '', internet: { download: 6.8, upload: 2.4, delay: 35, server: 'prague' }, home: { speed: 6.1, delay: 11, way: 'wifi', busy: false }, wifi: { signal: -75, rate: 13 } },
]
export function files(home) {
  fs.writeFileSync(path.join(home, 'Speed Tests.json'), `{\n  "tests": [${TESTS.map((t) => `\n    ${JSON.stringify(t)}`).join(',')}\n  ]\n}\n`)
}

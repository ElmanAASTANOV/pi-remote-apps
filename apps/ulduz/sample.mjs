/** A few films for ./try. They are only names and a length: there is nothing in them to play. */
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from '../../scripts/app.mjs'

const FILMS = [['Big Buck Bunny', 2008, 596, 'Animation'], ['Sintel', 2010, 888, 'Fantasy'], ['Tears of Steel', 2012, 734, 'Science fiction'], ['Cosmos Laundromat', 2015, 731, 'Animation'], ['Elephants Dream', 2006, 654, 'Animation'], ['The Gold Rush', 1925, 5700, 'Comedy'], ['Nosferatu', 1922, 5640, 'Horror'], ['A Trip to the Moon', 1902, 780, 'Fantasy']]
const part = (kind, ...body) => { const all = Buffer.concat(body); const head = Buffer.alloc(8); head.writeUInt32BE(all.length + 8); head.write(kind, 4); return Buffer.concat([head, all]) }
const number = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }

/** The window looks for ~/Films here, and not in your own home. */
export const env = { HOME: path.join(ROOT, 'dist/try/ulduz/home') }
export function files(home) {
  const folder = path.join(home, 'Films')
  if (fs.existsSync(folder)) return
  fs.mkdirSync(folder)
  for (const [title, year, seconds, genre] of FILMS) {
    const name = path.join(folder, `${title} (${year})`)
    fs.writeFileSync(`${name}.mp4`, Buffer.concat([part('ftyp', Buffer.from('isom0000')), part('moov', part('mvhd', Buffer.alloc(12), number(1000), number(seconds * 1000))), part('mdat', Buffer.alloc(200_000 + year * 40))]))
    fs.writeFileSync(`${name}.nfo`, `<movie><title>${title}</title><year>${year}</year><genre>${genre}</genre></movie>\n`)
  }
}

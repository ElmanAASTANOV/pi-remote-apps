/**
 * Makes the list that the Store reads: node scripts/sign.mjs <dist/apps.json> <catalog.json>
 *
 * STORE_KEY holds the private key, see ./make-key. The signature covers the whole list, and so the name, version and checksum
 * of each file. The number only goes up: Pi Remote takes no list that is older than one it has seen.
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import fs from 'node:fs'

const [from, to] = process.argv.slice(2)
if (!process.env.STORE_KEY) { console.error('STORE_KEY is not set'); process.exit(1) }
const key = createPrivateKey({ key: Buffer.from(process.env.STORE_KEY.trim(), 'base64'), format: 'der', type: 'pkcs8' })
if (key.asymmetricKeyType !== 'ed25519') { console.error('STORE_KEY is not a key of ours. Make one with ./make-key'); process.exit(1) }
const made = process.env.STORE_TIME ? new Date(Number(process.env.STORE_TIME) * 1000) : new Date()
const list = JSON.stringify({ format: 1, number: Math.floor(made / 1000), made: made.toISOString(), apps: JSON.parse(fs.readFileSync(from, 'utf8')) })
const signature = sign(null, Buffer.from(list), key).toString('base64')
const known = createPublicKey(key)
if (!verify(null, Buffer.from(list), known, Buffer.from(signature, 'base64'))) throw new Error('the signature does not fit')
const shown = known.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
// The key that Pi Remote knows. A list signed with another one would be of no use to anybody.
if (!process.env.STORE_TEST) {
  const expected = fs.readFileSync(new URL('../store.pub', import.meta.url), 'utf8').trim()
  if (shown !== expected) { console.error(`This key belongs to ${shown}, but store.pub says ${expected}`); process.exit(1) }
}
fs.writeFileSync(to, JSON.stringify({ list, signature }))
console.log(`Signed ${JSON.parse(list).apps.length} apps with the key ${shown}`)

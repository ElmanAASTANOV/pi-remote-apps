import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'

const speaking = async (language: string | null) => {
  vi.stubGlobal('window', { name: language === null ? '' : JSON.stringify({ kit: 1, language }) })
  return import('./language')
}
beforeEach(() => { vi.resetModules(); vi.unstubAllGlobals() })

const en = { files: { one: '{n} file in {where}', other: '{n} files in {where}' }, hello: 'Hello' } as const
const others = { de: { files: { one: '{n} Datei in {where}', other: '{n} Dateien in {where}' }, hello: 'Hallo' }, az: { files: '{where} qovluğunda {n} fayl', hello: 'Salam' } }

test('speaks the language of Pi Remote, and English if it says none', async () => {
  for (const [language, hello, one, many] of [['de', 'Hallo', '1 Datei in A', '1.200 Dateien in A'], ['az', 'Salam', 'A qovluğunda 1 fayl', 'A qovluğunda 1.200 fayl'], ['en', 'Hello', '1 file in A', '1,200 files in A'], ['fr', 'Hello', '1 file in A', '1,200 files in A'], [null, 'Hello', '1 file in A', '1,200 files in A']] as const) {
    vi.resetModules()
    const { say } = (await speaking(language)).speak(en, others)
    expect([say('hello'), say('files', { n: 1, where: 'A' }), say('files', { n: 1200, where: 'A' })]).toEqual([hello, one, many])
  }
})
test('writes numbers, lists and dates as the language does', async () => {
  const at = new Date(2026, 11, 3, 9, 5)
  const all = async (l: string) => { vi.resetModules(); const k = await speaking(l); return [k.digits(3.5, 1), k.bytes(3500), k.list(['a', 'b', 'c']), k.either(['a', 'b']), k.dates({ day: 'numeric', month: 'long', weekday: 'long' }).format(at), k.dates({ hour: '2-digit', minute: '2-digit' }).format(at)] }
  expect(await all('az')).toEqual(['3,5', '3,5 kB', 'a, b və c', 'a və ya b', '3 dekabr, cümə axşamı', '09:05'])
  expect(await all('de')).toEqual(['3,5', '3,5 kB', 'a, b und c', 'a oder b', 'Donnerstag, 3. Dezember', '09:05'])
})
test('translates what a program says, with the reason inside', async () => {
  const table = {
    'This device': { de: 'Dieses Gerät', az: 'Bu cihaz' },
    '{who} did not answer (port {port}): {why}': { de: '{who} hat nicht geantwortet (Port {port}): {why}', az: '{who} cavab vermədi ({port} portu): {why}' },
    '{who} did not answer': { de: '{who} hat nicht geantwortet', az: '{who} cavab vermədi' },
    'It hung up': { de: 'Es hat aufgelegt', az: 'Bağlantını kəsdi' },
  }
  const { learn, said } = await speaking('de')
  expect(said('It hung up')).toBe('It hung up')
  learn(table)
  expect(said('This device did not answer (port 25): It hung up')).toBe('Dieses Gerät hat nicht geantwortet (Port 25): Es hat aufgelegt')
  expect(said('It hung up. nas.local did not answer. os error 5')).toBe('Es hat aufgelegt. nas.local hat nicht geantwortet. os error 5')
  expect(said('Something new')).toBe('Something new')
})

// ---- the texts of all apps

const ROOT = path.dirname(import.meta.dirname)
const holes = (text: unknown) => [...new Set(JSON.stringify(text).match(/\{\w+\}/g) ?? [])].toSorted()
const marks = (text: unknown) => (typeof text === 'string' ? (text.match(/<\/?\w+>/g) ?? []).toSorted() : [])
const apps = fs.readdirSync(path.join(ROOT, 'apps')).filter((id) => fs.existsSync(path.join(ROOT, 'apps', id, 'window/texts')))

test.each(apps)('%s has each text in each language, with the same values', async (id) => {
  const [from, ...to] = await Promise.all(['en', 'de', 'az'].map(async (l) => (await import(path.join(ROOT, 'apps', id, `window/texts/${l}.ts`)))[l] as Record<string, unknown>))
  for (const other of to) {
    expect(Object.keys(other!)).toEqual(Object.keys(from!))
    for (const name of Object.keys(from!)) expect([name, holes(other![name]), marks(other![name])]).toEqual([name, holes(from![name]), marks(from![name])])
  }
})
/** The same sentence in Rust, where a value stands as {} or {name} and " as \". */
const bare = (text: string) => text.replaceAll('\\"', '"').replaceAll('\\n', '\n').replace(/\{[\w:.]*\}/g, '{}')
test.each(apps.flatMap((id) => ['window/texts/said.json', 'pi/src/said.json'].map((f) => [id, path.join(ROOT, 'apps', id, f)] as const)).filter(([, f]) => fs.existsSync(f)))('the sentences of %s stand in its program', (id, file) => {
  const from = path.join(ROOT, 'apps', id, 'pi/src')
  const source = bare(fs.readdirSync(from).filter((f) => f.endsWith('.rs')).map((f) => fs.readFileSync(path.join(from, f), 'utf8')).join('\n'))
  const sentences = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { de: string; az: string }>
  for (const [en, { de, az }] of Object.entries(sentences)) {
    expect([en, holes(de), holes(az)]).toEqual([en, holes(en), holes(en)])
    // A part of it may be put together. Then the program has the words before the first value and after the last one.
    const parts = source.includes(bare(en)) ? [] : en.replaceAll('TLS', 'https').split(/\{\w+\}| \(ports? \{\w+\}/).map((p) => p.trim()).filter((p) => p.length > 3)
    expect(parts.filter((p) => !source.includes(p)), en).toEqual([])
  }
})

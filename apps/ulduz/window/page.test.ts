/** The page for the browsers at home has its texts in pi/web/texts.js, beside the English that stands in the other files. */
import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

const PI = path.join(import.meta.dirname, '../pi')
const web = (name: string) => fs.readFileSync(path.join(PI, 'web', name), 'utf8')
const others = fs.readdirSync(path.join(PI, 'web')).filter((f) => f.endsWith('.js') && f !== 'texts.js').map(web).join('\n')
type Page = { TEXTS: Record<string, [string, string]>; tr: (text: string, values?: Record<string, unknown>) => string; told: (text: string) => string; genreOf: (typed: string) => string }
const speaking = (lang: string) => new Function('document', 'GENRES', 'sameName', `${web('texts.js')}\nreturn { TEXTS, tr, told, genreOf }`)({ documentElement: { lang } }, ['Comedy', 'War'], (a: string, b: string) => a.toLowerCase() === b.toLowerCase()) as Page
const { TEXTS } = speaking('en')

test('has each text of the page, and none that nobody needs', () => {
  const used = [...others.matchAll(/\btr\(((?:[^"()`]*\? )?"(?:[^"\\]|\\.)*"(?: : "(?:[^"\\]|\\.)*")?)/g)].flatMap(([, all]) => [...all!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!)).filter((t) => t !== 'director')
  expect(used.filter((t) => !TEXTS[t])).toEqual([])
  const rust = fs.readdirSync(path.join(PI, 'src')).map((f) => fs.readFileSync(path.join(PI, 'src', f), 'utf8')).join('\n').replace(/\{[\w:.]*\}/g, '{}')
  const html = web('index.html')
  expect(Object.keys(TEXTS).filter((t) => !used.includes(t) && !others.includes(`"${t}"`) && !html.includes(`"${t}"`) && !rust.includes(t.replace(/\{\w+\}/g, '{}')))).toEqual([])
})
test('speaks each language, with the same values', () => {
  const holes = (t: string) => [...new Set(t.match(/\{\w+\}/g) ?? [])].toSorted()
  for (const [en, both] of Object.entries(TEXTS)) expect([en, ...both.map(holes)]).toEqual([en, holes(en), holes(en)])
  const [en, de, az] = [speaking('en'), speaking('de'), speaking('az')]
  const films = (p: Page, n: number) => p.tr('{n} film // {n} films', { n })
  expect([films(en, 1), films(en, 2), films(de, 1), films(de, 2), films(az, 2)]).toEqual(['1 film', '2 films', '1 Film', '2 Filme', '2 film'])
  expect(de.told('This film is already in Ulduz, as “Aa”.')).toBe('Dieser Film ist schon in Ulduz, als „Aa“.')
  expect(de.told('The disk is full.')).toBe('Das Laufwerk ist voll.')
  expect(de.told('Something new')).toBe('Something new')
  expect([de.genreOf('komödie'), de.genreOf('Heist'), en.genreOf('comedy')]).toEqual(['Comedy', 'Heist', 'Comedy'])
})

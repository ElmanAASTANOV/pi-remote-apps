/**
 * The language of an app. It is the one that the user has in Pi Remote, so no app asks for it. Every text has a name, and
 * stands in one file for each language:
 *
 *   const { say } = speak(en, { de, az })
 *   say('files.moved', { n, name })
 *
 * A text may hold {values}, and forms for one and many: { one: '{n} file', other: '{n} files' }. `n` picks the form, and is
 * written as a number of this language. Always give a text the whole sentence, since the order of words differs.
 *
 * The language is known before any other file runs, so constants may hold texts. A new choice loads the window again.
 */
export const LANGUAGES = ['en', 'de', 'az'] as const
export type Language = (typeof LANGUAGES)[number]
export type Text = string | { one: string; other: string }
type Holes<S> = S extends `${string}{${infer H}}${infer Rest}` ? H | Holes<Rest> : never
type Said<T> = T extends string ? T : T extends { one: string; other: string } ? T['one' | 'other'] : never
/** Forms for one and many need the number, also if no form shows it. */
export type Wants<T> = Holes<Said<T>> | (T extends { one: string } ? 'n' : never)
export type Values<H extends string, V> = [H] extends [never] ? [] : [{ [K in H]: K extends 'n' ? number : V }]
/** The same names in another language. */
export type Same<T> = { [N in keyof T]: Text }

/** What Pi Remote wrote into the name of the frame. Before 0.26.0 it said no language, and then it is English. */
function chosen(): Language {
  try {
    const { language } = JSON.parse(window.name) as { language?: Language }
    return LANGUAGES.includes(language!) ? language! : 'en'
  } catch { return 'en' } // tests run without a page
}
export const LANGUAGE = chosen()
if (typeof document !== 'undefined') document.documentElement.lang = LANGUAGE

const LOCALES: Record<Language, string> = { en: 'en-GB', de: 'de-DE', az: 'az-Latn-AZ' }
/** For capital letters. Dates and numbers have functions below. */
export const LOCALE = LOCALES[LANGUAGE]
/** Chrome does not know Azerbaijani. It writes numbers as German does, and has the same forms for one and many. */
const NUMBERS = LANGUAGE === 'az' ? 'de-DE' : LOCALE
const forms = new Intl.PluralRules(NUMBERS)
const whole = new Intl.NumberFormat(NUMBERS)

/** 1,234 or 1.234. Not for ports and the like, which are names made of digits. */
export const count = (n: number) => whole.format(n)
/** With this many places after the point: 3.5 or 3,5. */
export const digits = (n: number, places: number) => n.toLocaleString(NUMBERS, { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false })
/** Such as "3.5 kB". */
export const bytes = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${digits(n / 1e3, n < 1e4 ? 1 : 0)} kB` : n < 1e9 ? `${digits(n / 1e6, n < 1e7 ? 1 : 0)} MB` : `${digits(n / 1e9, 1)} GB`)

const lists = { and: new Intl.ListFormat(LOCALE, { type: 'conjunction' }), or: new Intl.ListFormat(LOCALE, { type: 'disjunction' }) }
const join = (words: string[], how: 'and' | 'or') => (LANGUAGE !== 'az' ? lists[how].format(words) : words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${how === 'and' ? 'və' : 'və ya'} ${words.at(-1)}`)
/** "a", "a and b", "a, b and c" */
export const list = (words: string[]) => join(words, 'and')
/** "a", "a or b", "a, b or c" */
export const either = (words: string[]) => join(words, 'or')

/** Dates and times. The options are those of Intl.DateTimeFormat. */
export const dates = (options: Intl.DateTimeFormatOptions): { format: (at: number | Date) => string } => (LANGUAGE === 'az' ? azerbaijani(options) : new Intl.DateTimeFormat(LOCALE, options))

/** The text of this name as it stands in the file, with the form for `n`. */
export const finder = <T extends Record<string, Text>>(en: T, others: Record<Exclude<Language, 'en'>, Same<T>>) => {
  const texts: Same<T> = LANGUAGE === 'en' ? en : others[LANGUAGE]
  return (name: keyof T, n: unknown): string => {
    const text = texts[name] ?? en[name]!
    return typeof text === 'string' ? text : text[typeof n === 'number' && forms.select(n) === 'one' ? 'one' : 'other']
  }
}
export const fill = (values: Record<string, unknown>, hole: string) => (hole === 'n' && typeof values.n === 'number' ? count(values.n) : values[hole])
/** Gives the function that says the texts of an app. Those with elements in them need `speakRich` of kit/rich. */
export function speak<const T extends Record<string, Text>>(en: T, others: Record<Exclude<Language, 'en'>, Same<T>>) {
  const find = finder(en, others)
  return {
    say<N extends keyof T>(name: N, ...given: Values<Wants<T[N]>, string | number>): string {
      const values = (given[0] ?? {}) as Record<string, unknown>
      return find(name, values.n).replace(/\{(\w+)\}/g, (_, hole: string) => String(fill(values, hole)))
    },
  }
}

// ---- what the program of an app says

/** The sentences of a program, as they stand in its source: { "{host} has no name": { de, az } }. */
export type Sentences = Record<string, Record<Exclude<Language, 'en'>, string>>
let sentences: { is: RegExp; text: string }[] = []
/**
 * A program says everything in English, also in its logs. This teaches the window its sentences in the other languages. From
 * then on, errors of the program come in the language of the user. Other fields that hold a sentence go through `said`.
 */
export function learn(table: Sentences): void {
  if (LANGUAGE === 'en') return
  const bare = (s: string) => s.replace(/\{\w+\}/g, '').length
  // The one with the most words of its own first, so that {host} can't swallow a part of a longer sentence.
  sentences = Object.entries(table).toSorted(([a], [b]) => bare(b) - bare(a)).map(([en, others]) => ({
    is: new RegExp(`^${en.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>.+?)')}$`, 's'), text: others[LANGUAGE],
  }))
}
/** A sentence of the program in the language of the user, or as it is if nobody taught it. A value may be one too, such as the reason behind a colon. */
export function said(text: string): string {
  for (const { is, text: mine } of sentences) {
    const found = is.exec(text)
    if (found) return mine.replace(/\{(\w+)\}/g, (_, hole: string) => said(found.groups![hole]!))
  }
  return text.includes('. ') ? text.split('. ').map(said).join('. ') : text
}

// ---- Chrome and Android have no words for dates in Azerbaijani, and would show "2026 M12 31, Thu". Pi Remote makes them in the same way.

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avqust', 'sentyabr', 'oktyabr', 'noyabr', 'dekabr']
const SHORT_MONTHS = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avq', 'sen', 'okt', 'noy', 'dek']
const DAYS = ['bazar', 'bazar ertəsi', 'çərşənbə axşamı', 'çərşənbə', 'cümə axşamı', 'cümə', 'şənbə']
const SHORT_DAYS = ['B.', 'B.e.', 'Ç.a.', 'Ç.', 'C.a.', 'C.', 'Ş.']
export function azerbaijani({ dateStyle, timeStyle, ...rest }: Intl.DateTimeFormatOptions): { format: (at: number | Date) => string } {
  const o: Intl.DateTimeFormatOptions = {
    ...(dateStyle && { day: 'numeric', month: dateStyle === 'medium' ? 'short' : 'long', year: 'numeric' }), ...(dateStyle === 'full' && { weekday: 'long' }),
    ...(timeStyle && { hour: '2-digit', minute: '2-digit', ...(timeStyle !== 'short' && { second: '2-digit' }) }), ...rest,
  }
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: o.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  return {
    format(at) {
      const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value])) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', string>
      const month = +p.month - 1, weekday = new Date(Date.UTC(+p.year, month, +p.day)).getUTCDay()
      const inWords = o.month === 'long' || o.month === 'short'
      const date = [o.day && (o.day === '2-digit' || !inWords ? p.day : String(+p.day)), o.month && (inWords ? (o.month === 'long' ? MONTHS : SHORT_MONTHS)[month] : p.month), o.year && p.year].filter(Boolean).join(inWords ? ' ' : '.')
      const day = o.weekday && (o.weekday === 'long' ? DAYS : SHORT_DAYS)[weekday]
      const time = [o.hour && p.hour, o.minute && p.minute, o.second && p.second].filter(Boolean).join(':')
      return [[date, day].filter(Boolean).join(', '), time].filter(Boolean).join(' ')
    },
  }
}

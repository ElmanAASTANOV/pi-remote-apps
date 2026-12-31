import { createElement, Fragment, type ComponentChildren } from 'preact'
import { fill, finder, speak, type Language, type Same, type Text, type Values, type Wants } from './language'

/** The same as `speak`, and `rich` for texts with elements as values: rich('goes', { to: <b>{host}</b> }). A text may also hold <b>, <i>, <code> and <small> itself. */
export function speakRich<const T extends Record<string, Text>>(en: T, others: Record<Exclude<Language, 'en'>, Same<T>>) {
  const find = finder(en, others)
  return {
    ...speak(en, others),
    rich<N extends keyof T>(name: N, ...given: Values<Wants<T[N]>, ComponentChildren>): ComponentChildren {
      const values = (given[0] ?? {}) as Record<string, unknown>
      const put = (text: string) => text.split(/(\{\w+\})/).map((part) => (/^\{\w+\}$/.test(part) ? (fill(values, part.slice(1, -1)) as ComponentChildren) : part))
      const parts = find(name, values.n).split(/(<(?:b|i|code|small)>.*?<\/\w+>)/).map((part) => {
        const [, mark, inside] = /^<(\w+)>(.*)<\/\w+>$/.exec(part) ?? []
        return mark ? createElement(mark, null, ...put(inside!)) : createElement(Fragment, null, ...put(part))
      })
      return createElement(Fragment, null, ...parts)
    },
  }
}

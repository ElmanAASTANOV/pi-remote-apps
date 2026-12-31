/** Parts that more than one window uses: JSON to unfold, a copy button, and a few words. Only for windows with Preact. */
import { createElement, Fragment, type ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { pi } from './kit'
import { fill, finder, speak, type Language, type Same, type Text, type Values, type Wants } from './language'
import { az, de, en } from './texts'

const { say } = speak(en, { de, az })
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

const PATHS = {
  search: <path d="M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM12.800 12.800 16.500 16.500" />, close: <path d="m5.500 5.500 9 9M14.500 5.500l-9 9" />, copy: <path d="M7.500 7.500h8v8h-8zM12.500 7.500v-3h-8v8h3" />, check: <path d="m4.500 10.500 3.800 3.800 7.200-8" />,
  chevron: <path d="m8 5.500 4.500 4.500L8 14.500" />, down: <path d="M10 4v12M5.500 11.500 10 16l4.500-4.500" />, up: <path d="M10 16V4M5.500 8.500 10 4l4.500 4.500" />, refresh: <path d="M15.800 8.200A6.200 6.200 0 1 0 16 12M16 4v4.300h-4.300" />,
  table: <path d="M3.500 4.500h13v11h-13zM3.500 8.500h13M8.500 8.500v7" />, view: <path d="M2.500 10S5.500 5 10 5s7.500 5 7.500 5-3 5-7.500 5-7.500-5-7.500-5zM10 7.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400z" />, key: <path d="M7 8.500a3.200 3.200 0 1 0 0 .1M10 10h6.500v2.500M13.500 10v2" />,
  file: <path d="M5 3.500h6L15.500 8v8.500H5zM11 3.500V8h4.500" />, folder: <path d="M3 5.500h5l1.500 2H17v8.500H3z" />, warning: <path d="M10 3 2.500 16.500h15zM10 8.500v3.500M10 14.300v.1" />, shield: <path d="M10 3 4.500 5v4.500c0 3.500 2.300 6 5.500 7.500 3.200-1.500 5.500-4 5.500-7.500V5z" />,
  play: <path d="M6.500 4.500v11l9-5.500z" />, stop: <path d="M5.500 5.500h9v9h-9z" />, send: <path d="m3.500 9.500 13-6-5 13-2.500-5.500z" />, trash: <path d="M4 5.500h12M8 5.500V3.800h4v1.700M5.500 5.500l.8 11h7.400l.8-11" />, link: <path d="M8.500 11.500a3 3 0 0 0 4.200 0l2.500-2.500A3 3 0 0 0 11 4.800l-.8.800M11.500 8.500a3 3 0 0 0-4.200 0L4.800 11A3 3 0 0 0 9 15.200l.8-.8" />,
  filter: <path d="M3.500 5h13l-5 6v5l-3-1.500V11z" />, save: <path d="M10 3.500v9M6 9l4 4 4-4M4 14v2.500h12V14" />, code: <path d="m7 6-4 4 4 4M13 6l4 4-4 4" />, plus: <path d="M10 4v12M4 10h12" />, first: <path d="M14.500 5 9.500 10l5 5M5.500 5v10" />,
  clock: <path d="M10 3.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM10 6.500V10l2.500 1.500" />, dots: <path d="M4.500 10v.1M10 10v.1M15.500 10v.1" stroke-width={2.6} />, back: <path d="M12.500 4.500 7 10l5.500 5.500" />, eye: <path d="M2.500 10S5.500 5 10 5s7.500 5 7.500 5-3 5-7.500 5-7.500-5-7.500-5zM10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" />, globe: <path d="M10 3.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM3.500 10h13M10 3.500c4 4 4 9 0 13M10 3.500c-4 4-4 9 0 13" />, sort: <path d="M7 4v12M4.500 13.500 7 16l2.500-2.500M13 16V4M10.500 6.500 13 4l2.500 2.500" />,
}
export type IconName = keyof typeof PATHS
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))`, flex: 'none' }} viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width={1.7} stroke-linecap="round" stroke-linejoin="round">{PATHS[name]}</svg>
)

export { bytes, count } from './language'

/** The box has no clipboard of its own, but a marked text can still be copied after a click. */
export function copy(text: string): boolean {
  const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true })
  Object.assign(box.style, { position: 'fixed', opacity: '0', userSelect: 'text', webkitUserSelect: 'text' })
  const before = document.activeElement as HTMLElement | null
  document.body.append(box)
  box.select()
  const done = document.execCommand('copy')
  box.remove()
  before?.focus?.({ preventScroll: true })
  return done
}
export function CopyButton({ text, label = say('copy'), name = 'quiet' }: { text: string; label?: string; name?: string }) {
  const [done, setDone] = useState(false)
  const run = () => {
    if (!copy(text)) return pi.tell(say('notCopied'), { bad: true })
    pi.buzz()
    setDone(true)
    setTimeout(() => setDone(false), 1600)
  }
  return <button className={`${name} copy-button${done ? ' done' : ''}`} onClick={run} aria-label={done ? say('copied') : label}><Icon name={done ? 'check' : 'copy'} size={15} /><span>{done ? say('copied') : label}</span></button>
}

/** An object or a list in this text, or undefined. */
export function jsonIn(text: string): object | undefined {
  if (!/^\s*[[{]/.test(text)) return undefined
  try { return JSON.parse(text) } catch { return undefined }
}

/** JSON with colours. Each part can be folded. Only what is open is drawn. */
export const Json = ({ value }: { value: unknown }) => <div className="json"><Node value={value} deep={0} last /></div>
function Node({ name, value, deep, last }: { name?: string; value: unknown; deep: number; last: boolean }) {
  const [open, setOpen] = useState(deep < 3)
  const label = name !== undefined && <><span className="j-name">{name}</span>: </>
  const end = last ? '' : ','
  if (value === null || typeof value !== 'object') return <div className="j-row">{label}<span className={`j-${value === null ? 'null' : typeof value}`}>{JSON.stringify(value)}</span>{end}</div>
  const list = Array.isArray(value)
  const all = Object.entries(value)
  const [from, to] = list ? ['[', ']'] : ['{', '}']
  if (!all.length) return <div className="j-row">{label}{from}{to}{end}</div>
  return (
    <div className="j-part">
      <button className="j-row" aria-expanded={open} onClick={() => setOpen(!open)}><i className="j-turn"><Icon name="chevron" size={11} /></i>{label}{from}{!open && <><em>{say(list ? 'items' : 'fields', { n: all.length })}</em>{to}{end}</>}</button>
      {open && <><div className="j-in">{all.slice(0, 300).map(([k, v], i) => <Node key={k} {...(!list && { name: k })} value={v} deep={deep + 1} last={i === all.length - 1} />)}{all.length > 300 && <div className="j-row"><em>{say('more', { n: all.length - 300 })}</em></div>}</div><div className="j-row">{to}{end}</div></>}
    </div>
  )
}

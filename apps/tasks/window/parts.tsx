import type { ComponentChildren } from 'preact'
import type { Status } from './tickets'

const PATHS = {
  plus: <path d="M10 4v12M4 10h12" />,
  file: <path d="M5 3.5h6L15.5 8v8.5H5zM11 3.5V8h4.5" />,
  warning: <path d="M10 3 2.5 16.5h15zM10 8.5v3.5M10 14.3v.1" />,
  trash: <path d="M4 5.5h12M8 5.5V3.8h4v1.7M5.5 5.5l.8 11h7.4l.8-11M8.500 8.500v5M11.500 8.500v5" />,
  dots: <path d="M4.500 10v.1M10 10v.1M15.500 10v.1" strokeWidth={2.6} />,
}
export const Icon = ({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) => (
  <svg style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))`, flex: 'none' }} viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">{PATHS[name]}</svg>
)

/** An empty ring, a half full one, and a tick. */
export const Ring = ({ status, name }: { status: Status; name: string }) => (
  <svg className={`${name} ${status}`} viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="10.500" />{status === 'doing' && <path className="half" d="M13 6a7 7 0 0 1 0 14z" />}{status === 'done' && <path className="tick" d="m8.500 13.300 3.200 3.200 6-6.600" pathLength={1} />}</svg>
)

/** Colours that white letters can be read on. */
const COLOURS = [['#2f8f9d', '#1d6673'], ['#cf6f3a', '#a34d20'], ['#5b7bd0', '#3f59a3'], ['#3d9a6b', '#28714c'], ['#b45c86', '#883f62'], ['#8a7440', '#655428']] as const
/** A disc with the first letters of a name. The colour belongs to the name, as in Pi Remote. */
export function Avatar({ name, size }: { name: string; size: number }) {
  const words = name.split(/[\s_-]+/).filter(Boolean)
  const letters = (words.length > 1 ? words[0]![0]! + words.at(-1)![0]! : (words[0] ?? '?').slice(0, 1)).toUpperCase()
  const [top, low] = name === 'root' ? ['#5c6770', '#363f46'] : COLOURS[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % COLOURS.length]!
  return <span className="avatar" aria-hidden="true" style={{ width: `calc(${size} * var(--px))`, height: `calc(${size} * var(--px))`, fontSize: `calc(${size * 0.4} * var(--px))`, background: `linear-gradient(160deg, ${top}, ${low})` }}>{letters}</span>
}

export type Children = ComponentChildren

/** Give it as `ref`. A box like ours does not know the attribute for it. */
export const focus = (e: HTMLElement | null) => e?.focus({ preventScroll: true })

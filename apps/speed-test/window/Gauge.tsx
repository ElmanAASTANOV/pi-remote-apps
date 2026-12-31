import { useGlide } from './glide'

export interface Mark { at: number; name: string }
const SWEEP = 118 // degrees to each side of the top
const angle = (place: number) => (place * 2 - 1) * SWEEP
const spot = (place: number, r: number) => { const a = (angle(place) * Math.PI) / 180; return [Math.sin(a) * r, -Math.cos(a) * r].map((n) => Math.round(n * 100) / 100) as [number, number] }
const ARC = `M${spot(0, 80).join(' ')}A80 80 0 1 1 ${spot(1, 80).join(' ')}`
const TICKS = Array.from({ length: 49 }, (_, n) => n / 48)
const Line = ({ at, from, to, name }: { at: number; from: number; to: number; name: string }) => { const [[x, y], [u, v]] = [spot(at, from), spot(at, to)]; return <line className={name} x1={x} y1={y} x2={u} y2={v} /> }

interface Props {
  /** Between 0 and 1. Null if there is nothing to show yet. */
  place: number | null
  past?: number | undefined
  marks: Mark[]
  /** The one that shows a test while it runs. */
  large?: boolean
  /** It waits for a first number. */
  busy?: boolean
  /** Numbers come in, so light runs along. */
  flows?: boolean
  /** The needle goes all the way up once, as in a car that starts. */
  wakes?: boolean
  /** The result of this step is there. */
  arrived?: boolean
  /** Lets one after the other begin, in ms. */
  wait?: number
}
/** The numbers stand beside it as text, so a screen reader leaves it out. */
export function Gauge({ place, past, marks, large, busy, flows, wakes, arrived, wait }: Props) {
  const needle = useGlide(wakes ? 1 : (place ?? 0), 'spring', 1, wait)
  const at = Math.min(1.03, Math.max(-0.02, needle)), full = Math.min(1, Math.max(0, needle))
  const [x, y] = spot(full, 80)
  const shows = place !== null || wakes || full > 0.004
  const is = [large && 'large', busy && 'busy', flows && 'flows', arrived && 'arrived'].filter(Boolean).join(' ')
  return (
    <svg className={`gauge ${is}`} viewBox={large ? '-170 -112 340 166' : '-92 -92 184 134'} aria-hidden="true">
      {large && <defs><linearGradient id="heat" gradientUnits="userSpaceOnUse" x1="-80" x2="80"><stop className="cool" offset="0" /><stop className="hot" offset="1" /></linearGradient><radialGradient id="glow"><stop className="hot" offset="0" stop-opacity=".75" /><stop className="hot" offset="1" stop-opacity="0" /></radialGradient></defs>}
      {arrived && <path className="ring" d={ARC} />}
      <path className="groove" d={ARC} />
      {busy && <path className="comet" d={ARC} pathLength={100} />}
      {shows && <path className="fill" d={ARC} pathLength={100} style={{ strokeDasharray: `${full * 100} 200` }} />}
      {flows && full > 0.05 && [0, 1, 2].map((n) => <path key={n} className="stream" d={ARC} pathLength={100} style={{ '--to': -full * 100, animationDelay: `${n * -0.45}s` }} />)}
      {large && TICKS.map((t) => <Line key={t} at={t} from={62} to={67} name={shows && t <= full ? 'tick lit' : 'tick'} />)}
      {marks.map(({ at: m, name }) => {
        const [tx, ty] = spot(m, 97)
        return <g key={name} className={place !== null && full >= m ? 'reached' : ''}><Line at={m} from={73} to={87} name="mark" />{large && <text x={tx} y={ty + 4} textAnchor={tx < -12 ? 'end' : tx > 12 ? 'start' : 'middle'}>{name}</text>}</g>
      })}
      {past !== undefined && <Line at={past} from={70} to={90} name="past" />}
      {large && shows && <g opacity={Math.min(1, full * 8)}><circle className="glow" cx={x} cy={y} r="24" fill="url(#glow)" /></g>}
      <g className="needle" transform={`rotate(${angle(at)})`}><path d="M-4.5 0L-1 -58Q0 -60 1 -58L4.5 0Z" /><circle r="7" /></g>
    </svg>
  )
}

/** Runs up to its value. Words around it stay as they are. */
export function Count({ value, say, wait }: { value: number; say: (n: number) => string; wait?: number }) {
  const now = useGlide(value, 'run', Math.max(value, 1), wait)
  return <>{say(now)}</>
}

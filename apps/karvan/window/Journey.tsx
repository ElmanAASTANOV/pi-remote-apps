/**
 * The way of a request: this computer, the Pi, the address, and all the way back. The window knows when it sent something
 * and when the answer is here. So the light runs out, then the last stop waits, and once the answer is here it runs home.
 */
import { pi } from 'kit'
import { Icon } from 'kit/parts'
import { appOf, device, span, sumOf, type Karvan } from './data'
import { addressOf, type Req } from './request'

export const host = pi.device.phone ? 'Your phone' : /Mac/.test(navigator.userAgent) ? 'Your Mac' : 'Your computer'
/** What the last stop is called. */
export function farOf(r: Req): string | null {
  if (r.to) return appOf(r)?.title ?? (r.to.app || `Port ${r.to.port}`)
  return /^https?:\/\/(?:[^/@]*@)?([^/?#:]+)/i.exec(addressOf(r))?.[1] ?? null
}
const Host = () => <svg viewBox="0 0 24 24" aria-hidden="true">{pi.device.phone ? <path d="M8 3.500h8a1.500 1.500 0 0 1 1.500 1.500v14a1.500 1.500 0 0 1-1.500 1.500H8A1.500 1.500 0 0 1 6.500 19V5A1.500 1.500 0 0 1 8 3.500zM10.800 17.500h2.400" /> : <path d="M5.500 5h13A1.500 1.500 0 0 1 20 6.500V15H4V6.500A1.500 1.500 0 0 1 5.500 5zM2.500 18.500h19" />}</svg>
const Board = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.500 6h15A1.500 1.500 0 0 1 21 7.500v9a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 16.500v-9A1.500 1.500 0 0 1 4.500 6zM9 10h5v4.500H9zM6.500 8.700h11M17.500 12v3" /></svg>

/** It stands at the address bar, so it is always in view. */
export function Journey({ k }: { k: Karvan }) {
  const r = k.now, far = farOf(r), app = appOf(r)
  // An answer from one place says nothing about another. So a new address starts with a dark way.
  const trip = k.trip && farOf(k.trip.sent) === far ? k.trip : null
  const is = trip?.is ?? 'rest'
  const [first, second] = trip?.is === 'here' ? [`${pi.device.phone ? '' : 'SSH '}${span(trip.way)}`, span(sumOf(trip.answer))] : ['SSH', '']
  const broken = trip?.is === 'failed' ? trip.leg : 0
  const says = is === 'going' ? `${host} sent it to ${device}, and ${device} waits for ${far}` : is === 'here' ? `The answer came from ${far} to ${device}, and from there to ${host}` : broken ? `It did not get from ${broken === 1 ? `${host} to ${device}` : `${device} to ${far}`}` : `From ${host} to ${device}, and from there to ${far ?? 'the address'}`
  const leg = (n: 1 | 2, text: string) => <span className={`leg l${n}${broken === n ? ' broken' : ''}`}><i className="line"><i className="packet" /></i>{broken === n ? <i className="gap"><Icon name="close" size={12} /></i> : text && <small>{text}</small>}</span>
  // The light runs once. Who comes back to a request later sees where it stands, without the run.
  return (
    <div key={`${r.id} ${trip?.at}`} className={`journey is-${is}${trip && Date.now() - trip.at < 1500 ? ' fresh' : ''}`} role="img" aria-label={says}>
      <span className="stop s1"><i><Host /></i><b>{host}</b></span>{leg(1, first)}
      <span className="stop s2"><i><Board /></i><b>{device}</b></span>{leg(2, second)}
      <span className={`stop s3${far ? '' : ' open'}`}><i>{app ? app.title[0] : far ? <Icon name="globe" size={16} /> : '?'}</i><b title={far ?? undefined}>{far ?? 'Address'}</b>{r.to && !pi.device.phone && <code title={addressOf(r)}>{addressOf(r).replace('http://', '')}</code>}</span>
    </div>
  )
}

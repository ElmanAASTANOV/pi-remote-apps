/** The picture at the top: a caravan on a ridge. It walks while a request is on its way. By day in light, at night in dark. */
import type { Trip } from './data'

const CAMEL = 'M10 34C12 28 17 27 20 22c2-3.500 6-3.500 8 0 2 4 4 7 8 7 4 0 5-5 6-10 .5-3.500 3-5.500 6-5l6 2.500c2 1 1.500 3.500-.5 3.500h-5C47 26 46 36 39 38l1.200 15h-3.400L35 40h-2l-.8 13h-3.400L28.500 39.500H20L19.200 53h-3.400L15.500 41 13.700 53h-3.400L11 40c-1.500-2-1.500-4-1-6z'
const MAN = <><circle cx="0" cy="21.500" r="4.700" /><path d="M-5 28.500c-1 8-3 16-4.500 24.500h5.500L0 44.500l4 8.500h5.500C8 44.500 6 36 5 28.500c-1.500-2.500-8.500-2.500-10 0z" /></>
/** Four figures that stand on y = 53. They go right. */
export const Walkers = () => (
  <svg className="walkers" viewBox="-12 -4 192 60" aria-hidden="true" fill="currentColor">
    <g className="step s1">{MAN}</g>
    <g className="step s2"><path transform="translate(12)" d={CAMEL} /><path transform="translate(12)" d="M12 20.500 24 15l11.500 6L34 33H12.500z" /></g>
    <g className="step s3"><g transform="translate(76)"><path d={CAMEL} /><circle cx="22.500" cy="3.500" r="4.700" /><path d="M15 25c0-9 2-15.500 7.500-15.500 5 0 6 4.500 7 8l6 3.500-1.500 3-7.500-2.500-1 6z" /></g></g>
    <g className="step s4"><g transform="translate(152)">{MAN}<path d="M4 32l7-3.500M11.500 22v31" fill="none" stroke="currentColor" stroke-width="2.300" stroke-linecap="round" /></g></g>
  </svg>
)
export const Scene = ({ trip }: { trip: Trip | null }) => (
  <div className={`scene is-${trip?.is ?? 'rest'}`} aria-hidden="true">
    <i className="sun" /><i className="stars" />
    <svg className="far" viewBox="0 0 800 60" preserveAspectRatio="none"><path d="M0 34C120 8 260 4 400 22s280 22 400-4v42H0z" /></svg>
    <div className="way"><Walkers /></div>
    <svg className="near" viewBox="0 0 800 60" preserveAspectRatio="none"><path className="n1" d="M0 12c160-9 300-9 450-4s250 6 350-1v53H0z" /><path className="n2" d="M0 44c130-20 300-22 460-9s240 9 340-3v28H0z" /></svg>
  </div>
)

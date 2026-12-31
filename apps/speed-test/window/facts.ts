/** What the numbers of a test mean. All speeds are in Mbit/s, those of disks in MB/s, and all times in ms. */

export type Kind = 'card' | 'chip' | 'usb' | 'nvme' | 'disk'
export interface Internet { download: number; upload: number; delay: number; /** The id of the server. Speeds of two servers can't be compared. */ server?: string; /** The processor had no moment of rest, so the internet can do more. */ busy?: boolean }
export interface Home { speed: number; delay: number | null; /** cable, wifi, vpn or other */ way: string | null; /** The processor had no moment of rest, so the network can do more. */ busy: boolean }
export interface DiskResult { at: string; kind: Kind; name: string | null; write: number; read: number; /** Small files in a second. */ smallWrite: number; smallRead: number; /** How much of the time for small reads went to the processor, between 0 and 1. */ busy?: number }
export interface Wifi { /** In dBm. */ signal: number | null; /** What both sides agreed on. */ rate: number | null }
/** One test, as it stands in the file. A part that was not tested is not there. */
export interface Test { at: string; note: string; internet?: Internet; home?: Home; wifi?: Wifi; disks?: DiskResult[] }

/** What the Raspberry Pi makers ask of a memory card, and what a card with the sign A1 promises. */
export const NEEDS = { write: 10, smallWrite: 500, smallRead: 1500 }
/** From here on it is enough for this. */
export const ENOUGH = { music: 2, video: 8, fourK: 25, files: 100 }
const SIGNAL = { strong: -60, good: -70, weak: -78 }

export type Level = 'slow' | 'music' | 'video' | 'fourK' | 'files'
export const levelOf = (speed: number): Level => (speed < ENOUGH.music ? 'slow' : speed < ENOUGH.video ? 'music' : speed < ENOUGH.fourK ? 'video' : speed < ENOUGH.files ? 'fourK' : 'files')
export const signalOf = (dbm: number) => (dbm >= SIGNAL.strong ? 'strong' : dbm >= SIGNAL.good ? 'good' : dbm >= SIGNAL.weak ? 'weak' : 'poor') as 'strong' | 'good' | 'weak' | 'poor'

export type DiskLevel = 'good' | 'small' | 'slow'
/** What the disk alone would do. The processor of a Zero W needs half of the time for itself, and that is not the fault of the card. */
export const ownReads = (d: DiskResult) => d.smallRead / (1 - (typeof d.busy === 'number' ? Math.min(Math.max(d.busy, 0), 0.6) : 0))
/** `small` is good for large files alone, as disks that turn are. */
export function diskLevel(d: DiskResult): DiskLevel {
  const small = d.smallWrite >= NEEDS.smallWrite && ownReads(d) >= NEEDS.smallRead
  if (d.write >= NEEDS.write && small) return 'good'
  return d.write >= NEEDS.write && d.kind !== 'card' ? 'small' : 'slow'
}

/** Which part holds up the others. `at` is the place of a disk. */
export type Slow = { is: 'wifi' | 'internet' | 'home' } | { is: 'disk'; kind: Kind; at: string } | { is: 'nothing' }
export function slowPart({ internet, home, wifi, disks = [] }: Test): Slow {
  const slowNet = internet && !internet.busy && internet.download < ENOUGH.fourK
  const slowHome = home && home.speed < ENOUGH.fourK && !home.busy && home.way !== 'vpn'
  if (wifi && (slowNet || slowHome)) {
    const far = wifi.signal !== null && wifi.signal < SIGNAL.good
    // What comes from the internet goes through the Wi-Fi too. If the home network is hardly faster, the Wi-Fi is what limits both.
    const both = slowNet && slowHome && home!.way === 'wifi' && home!.speed < internet!.download * 1.3
    if (far || both || (slowHome && home!.way === 'wifi' && home!.speed < ENOUGH.video)) return { is: 'wifi' }
  }
  if (slowNet && internet.download < ENOUGH.video) return { is: 'internet' }
  if (slowHome && home!.speed < ENOUGH.video) return { is: 'home' }
  const disk = disks.find((d) => diskLevel(d) === 'slow')
  return disk ? { is: 'disk', kind: disk.kind, at: disk.at } : { is: 'nothing' }
}

/** Where the needle stands for a speed, between 0 and 1. Each step to the right is ten times as fast, or the slow ones would all look the same. */
const [LEAST, MOST] = [0.5, 2000]
export const placeOf = (speed: number) => Math.min(1, Math.max(0.012, Math.log(Math.max(speed, LEAST) / LEAST) / Math.log(MOST / LEAST)))
/** The same for small files in a second. */
export const placeOfSmall = (n: number) => Math.min(1, Math.max(0.012, Math.log(Math.max(n, 10) / 10) / Math.log(20_000 / 10)))
export const mbit = (megabytes: number) => megabytes * 8

/** The one in the middle, which a single odd one does not move. */
export const middle = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0
/** Enough places to compare two of them. */
export const rounded = (n: number) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n))

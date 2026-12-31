/** Flue gives names without a port, such as "http://picraft.local". */
export const isNamed = (address: string) => { try { return !new URL(address).port } catch { return false } }
/** The one to show: what the user chose, else an easy name, else the first. */
export const best = (addresses: string[], chosen: string | null) => (chosen && addresses.includes(chosen) ? chosen : addresses.find(isNamed) ?? addresses[0] ?? '')

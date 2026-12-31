/** The address somebody means. Without a beginning it is https, but http for what is at home, and a number alone is a port here. */
export function addressIn(text: string): URL | null {
  let t = text.trim()
  if (!t) return null
  if (/^\d{1,5}(\/|\?|$)/.test(t)) t = `localhost:${t}`
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(t)) t = `${/^(localhost|\[|[\d.]+(:|\/|$)|[^/]+\.(local|lan|home|internal)(:|\/|$)|[^/.]+(:\d+)?(\/|$))/i.test(t) ? 'http' : 'https'}://${t}`
  try {
    const url = new URL(t)
    url.hash = ''
    return /^https?:$/.test(url.protocol) && url.hostname && !url.username && !url.password ? url : null
  } catch { return null }
}
/** An address of the device itself. */
export const isHere = (url: URL) => /^(localhost|127\.[\d.]+|\[::1\])$/.test(url.hostname)
